//! Bounded JSON-RPC sessions over an owned MCP child process.

use super::{MAX_LINE, resolve_command};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{Semaphore, mpsc, oneshot, watch};
use tokio::time::timeout;

const CHANNEL_CAPACITY: usize = 32;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOptions {
    pub id: u64,
    name: String,
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: BTreeMap<String, String>,
    cwd: Option<std::path::PathBuf>,
    path_env: String,
    pathext_env: String,
    comspec: String,
}

impl LaunchOptions {
    fn spawn(&self) -> Result<Child, String> {
        let program = resolve_command(
            &self.command,
            &self.args,
            &self.path_env,
            &self.pathext_env,
            cfg!(windows),
            &self.comspec,
        )
        .map_err(|message| self.start_error(&message))?;
        let command = program["command"].as_str().unwrap_or_default();
        let args: Vec<_> = program["args"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let mut cmd = Command::new(command);
        #[cfg(windows)]
        {
            cmd.creation_flags(0x0800_0000);
            if program["verbatim"].as_bool() == Some(true) {
                // The resolver has already validated and quoted the batch invocation.
                for arg in args {
                    cmd.raw_arg(arg);
                }
            } else {
                cmd.args(args);
            }
        }
        #[cfg(not(windows))]
        cmd.args(args);
        if let Some(cwd) = &self.cwd {
            cmd.current_dir(cwd);
        }
        cmd.env_clear()
            .envs(&self.env)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        cmd.spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                self.start_error(&format!("the program \"{}\" was not found on this computer. Install the program that provides it, then turn the plugin off and on again.", self.command))
            } else {
                self.start_error(&error.to_string())
            }
        })
    }

    fn start_error(&self, message: &str) -> String {
        format!("MCP server \"{}\" could not start: {message}", self.name)
    }
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Value>>>;

// Hold only while updating the registry or reply map.
fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[derive(Debug)]
struct Session {
    next_id: AtomicU64,
    requests: mpsc::Sender<Vec<u8>>,
    pending: Arc<Pending>,
    stop: watch::Sender<bool>,
    ended: watch::Receiver<Option<String>>,
}

#[derive(Debug)]
struct Waiter<'a> {
    entries: &'a Pending,
    id: u64,
}

impl Drop for Waiter<'_> {
    fn drop(&mut self) {
        lock(self.entries).remove(&self.id);
    }
}

impl Session {
    fn closed(&self) -> String {
        self.ended
            .borrow()
            .clone()
            .unwrap_or_else(|| "MCP server closed.".to_owned())
    }

    async fn request(&self, method: &str, params: &Value, ms: u64) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, recv) = oneshot::channel();
        lock(&self.pending).insert(id, sender);
        let _waiter = Waiter {
            entries: &self.pending,
            id,
        };
        let message = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let result = timeout(Duration::from_millis(ms.max(1000)), async {
            self.send(message).await?;
            recv.await.map_err(|_| self.closed())
        })
        .await
        .map_err(|_| format!("MCP request \"{method}\" timed out."))??;
        if let Some(error) = result.get("error").filter(|error| !error.is_null()) {
            return Err(error["message"]
                .as_str()
                .filter(|text| !text.is_empty())
                .map_or_else(|| format!("MCP error {}", error["code"]), String::from));
        }
        Ok(result["result"].clone())
    }

    async fn send(&self, message: Value) -> Result<(), String> {
        let mut bytes = serde_json::to_vec(&message).map_err(|error| error.to_string())?;
        bytes.push(b'\n');
        if bytes.len() > MAX_LINE {
            return Err("MCP request exceeded the line limit.".to_owned());
        }
        self.requests.send(bytes).await.map_err(|_| self.closed())
    }
}

/// Owns the stdio connections associated with a single backend instance.
#[derive(Debug)]
pub struct StdioServers {
    sessions: Mutex<HashMap<u64, Arc<Session>>>,
    request_slots: Semaphore,
    closing: AtomicBool,
}

impl Default for StdioServers {
    fn default() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            // Leave RPC slots available for stopping the servers and unrelated operations.
            request_slots: Semaphore::new(CHANNEL_CAPACITY),
            closing: AtomicBool::new(false),
        }
    }
}

impl StdioServers {
    pub fn start(&self, options: &LaunchOptions) -> Result<Option<u32>, String> {
        let mut sessions = lock(&self.sessions);
        if self.closing.load(Ordering::Acquire) {
            return Err("The backend is shutting down.".to_owned());
        }
        sessions.retain(|_, session| session.ended.borrow().is_none());
        if sessions.contains_key(&options.id) {
            return Err("The MCP connection ID is already in use.".to_owned());
        }
        let mut child = options.spawn()?;
        let pid = child.id();
        let stdin = child.stdin.take().ok_or("Could not open MCP input.")?;
        let stdout = child.stdout.take().ok_or("Could not open MCP output.")?;
        let stderr = child
            .stderr
            .take()
            .ok_or("Could not open MCP diagnostics.")?;
        let (requests, input) = mpsc::channel(CHANNEL_CAPACITY);
        let (stop, stop_signal) = watch::channel(false);
        let (ended_signal, ended) = watch::channel(None);
        let pending = Arc::new(Pending::default());
        let tasks = ChildPipes {
            stdin,
            input,
            stdout,
            stderr,
        };
        let state = ChildState {
            stop: stop_signal,
            ended: ended_signal,
            pending: Arc::clone(&pending),
            name: options.name.clone(),
        };
        tokio::spawn(own_child(child, tasks, state));
        sessions.insert(
            options.id,
            Arc::new(Session {
                next_id: AtomicU64::new(1),
                requests,
                pending,
                stop,
                ended,
            }),
        );
        Ok(pid)
    }

    fn session(&self, id: u64) -> Result<Arc<Session>, String> {
        lock(&self.sessions)
            .get(&id)
            .cloned()
            .ok_or_else(|| "MCP server closed.".to_owned())
    }

    pub async fn request(
        &self,
        id: u64,
        method: &str,
        params: &Value,
        ms: u64,
    ) -> Result<Value, String> {
        let _permit = self
            .request_slots
            .try_acquire()
            .map_err(|_| "Too many MCP requests are in progress.")?;
        self.session(id)?.request(method, params, ms).await
    }

    pub async fn notify_ready(&self, id: u64) -> Result<(), String> {
        let session = self.session(id)?;
        timeout(
            Duration::from_secs(10),
            session.send(json!({
                "jsonrpc": "2.0", "method": "notifications/initialized",
            })),
        )
        .await
        .map_err(|_| "MCP initialization notification timed out.".to_owned())?
    }

    pub fn stop(&self, id: u64) {
        if let Some(session) = lock(&self.sessions).get(&id) {
            session.stop.send_replace(true);
        }
    }

    pub async fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        let sessions = std::mem::take(&mut *lock(&self.sessions));
        for session in sessions.values() {
            session.stop.send_replace(true);
        }
        for session in sessions.values() {
            let mut ended = session.ended.clone();
            let _ = ended.wait_for(Option::is_some).await;
        }
    }
}

struct ChildPipes {
    stdin: ChildStdin,
    input: mpsc::Receiver<Vec<u8>>,
    stdout: ChildStdout,
    stderr: tokio::process::ChildStderr,
}

struct ChildState {
    stop: watch::Receiver<bool>,
    ended: watch::Sender<Option<String>>,
    pending: Arc<Pending>,
    name: String,
}

async fn own_child(mut child: Child, pipes: ChildPipes, mut state: ChildState) {
    let mut errors = Vec::new();
    let reason = tokio::select! {
        biased;
        _ = state.stop.wait_for(|stop| *stop) => "MCP server closed.".to_owned(),
        result = read_stdout(pipes.stdout, &state.pending) => {
            let status = child.try_wait().ok().flatten().map(|status| status.to_string());
            result.err().unwrap_or_else(|| stopped(&state.name, status.as_deref(), &errors))
        }
        result = child.wait() => {
            let status = result.ok().map(|status| status.to_string());
            stopped(&state.name, status.as_deref(), &errors)
        }
        _ = write_stdin(pipes.stdin, pipes.input) => "MCP server closed its input.".to_owned(),
        () = read_stderr(pipes.stderr, &mut errors) => unreachable!("stderr stays pending after EOF"),
    };
    stop_child(&mut child).await;
    state.ended.send_replace(Some(reason));
    lock(&state.pending).clear();
}

fn stopped(name: &str, status: Option<&str>, errors: &[u8]) -> String {
    let detail = String::from_utf8_lossy(&errors[errors.len().saturating_sub(300)..]);
    let end = status.unwrap_or("stream closed");
    if detail.is_empty() {
        format!("MCP server \"{name}\" stopped ({end})")
    } else {
        format!("MCP server \"{name}\" stopped ({end}): {detail}")
    }
}

async fn write_stdin(
    mut stdout: ChildStdin,
    mut input: mpsc::Receiver<Vec<u8>>,
) -> std::io::Result<()> {
    while let Some(message) = input.recv().await {
        stdout.write_all(&message).await?;
    }
    Ok(())
}

async fn read_stderr(mut stderr: tokio::process::ChildStderr, errors: &mut Vec<u8>) {
    let mut chunk = [0; 2048];
    while let Ok(len @ 1..) = stderr.read(&mut chunk).await {
        errors.extend_from_slice(&chunk[..len]);
        errors.drain(..errors.len().saturating_sub(4096));
    }
    std::future::pending::<()>().await;
}

async fn read_stdout(stdout: ChildStdout, pending: &Pending) -> Result<(), String> {
    let mut reader = BufReader::new(stdout);
    let mut line = Vec::new();
    loop {
        line.clear();
        let count = (&mut reader)
            .take(MAX_LINE as u64 + 1)
            .read_until(b'\n', &mut line)
            .await
            .map_err(|err| err.to_string())?;
        if count == 0 {
            return Ok(());
        }
        if count > MAX_LINE {
            return Err("MCP server output exceeded line limit.".to_owned());
        }
        let text = String::from_utf8_lossy(&line);
        if let Ok(reply) = serde_json::from_str::<Value>(&text)
            && let Some(id) = reply["id"].as_u64()
            && let Some(sender) = lock(pending).remove(&id)
        {
            let _ = sender.send(reply);
        }
    }
}

async fn stop_child(child: &mut Child) {
    if !matches!(child.try_wait(), Ok(None)) {
        return;
    }
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/pid", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000)
            .kill_on_drop(true);
        let _ = timeout(Duration::from_secs(2), cmd.status()).await;
    }
    let _ = child.kill().await;
}
