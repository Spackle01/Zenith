//! Background-capable cross-platform shell runner with ANSI cleaning, bounded output,
//! process-tree cleanup, interactive stdin writing, and lock-free async scheduling.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex as StdMutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;
use tokio::time::{Duration, timeout};
use zenith_codex::truncation::{clean_terminal, truncate_head_tail};

const MAX_MEM_BYTES: usize = 4 * 1024 * 1024;
const MAX_OUT_CHARS: usize = 30_000;
const HEAD_OUT_CHARS: usize = 8_000;
const TAIL_OUT_CHARS: usize = 22_000;

/// A dev server run in the foreground says it is ready and then runs until stopped: waiting for it to exit held
/// the agent for the whole timeout (two minutes by default). Output that reads like a ready server, then quiet for
/// `SERVER_QUIET` while the process lives on, makes it a job at once.
const SERVER_QUIET: Duration = Duration::from_millis(1500);
const WATCH_STEP: Duration = Duration::from_millis(200);
static SERVER_READY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\blistening (?:on|at)\b|\bserver (?:is )?(?:now )?(?:running|started|listening|ready)\b|\bready (?:in|on) \d|\blocal:\s+https?://|\bserving (?:http )?(?:on|at)\b|\brunning (?:on|at):? https?://|\bstarted (?:development |dev )?server\b|\bavailable on:|\bcompiled successfully\b|https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?",
    )
    .expect("server ready re")
});

const NON_INTERACTIVE: [(&str, &str); 8] = [
    ("npm_config_yes", "true"),
    ("npm_config_update_notifier", "false"),
    ("GIT_TERMINAL_PROMPT", "0"),
    ("GIT_PAGER", "cat"),
    ("PAGER", "cat"),
    ("PIP_NO_INPUT", "1"),
    ("DEBIAN_FRONTEND", "noninteractive"),
    ("HOMEBREW_NO_AUTO_UPDATE", "1"),
];

/// The same for a command that asks a question (stdin stays open for `job_input`, so it would wait out the timeout):
/// its last line reads like a prompt and nothing has come for `PROMPT_QUIET`.
const PROMPT_QUIET: Duration = Duration::from_millis(2500);
static ASKS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\(y/n\)|\[y/n\]|\(yes/no\)|\[yes/no\]|\bok to proceed\b|\bpress (?:any key|enter|return)\b|\b(?:password|passphrase|username)\b[^\n]*:\s*$|^\?\s+\S[^\n]*(?:›|»|:)|\?\s*(?:\([^)\n]*\)|›[^\n]*|»[^\n]*)?\s*$",
    )
    .expect("asks re")
});

fn last_line_asks(text: &str) -> Option<String> {
    let mut from = text.len().saturating_sub(600);
    while !text.is_char_boundary(from) {
        from += 1;
    }
    let tail = clean_terminal(&text[from..]);
    let last = tail.trim_end_matches(['\n', '\r', ' ']).rsplit('\n').next().unwrap_or("").trim().to_string();
    (!last.is_empty() && ASKS.is_match(&last)).then_some(last)
}

fn reads_like_ready_server(text: &str) -> bool {
    let mut from = text.len().saturating_sub(4000);
    while !text.is_char_boundary(from) {
        from += 1;
    }
    SERVER_READY.is_match(&text[from..])
}

enum Waited {
    Exited(std::io::Result<std::process::ExitStatus>),
    TimedOut,
    ServerReady,
    Asks(String),
}

/// Public snapshot of a tracked shell job.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellJobInfo {
    pub id: String,
    pub agent_id: String,
    pub command: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub started_at: u64,
}

#[derive(Debug, Default)]
struct JobOutput {
    base_offset: usize,
    buf: String,
}

impl JobOutput {
    fn append(&mut self, chunk: &str) {
        self.buf.push_str(chunk);
        if self.buf.len() > MAX_MEM_BYTES {
            let mut cut = self.buf.len() - MAX_MEM_BYTES;
            while cut < self.buf.len() && !self.buf.is_char_boundary(cut) {
                cut += 1;
            }
            self.buf.drain(..cut);
            self.base_offset = self.base_offset.saturating_add(cut);
        }
    }

    fn end_cursor(&self) -> usize {
        self.base_offset.saturating_add(self.buf.len())
    }

    fn read_since(&self, cursor: usize) -> (String, usize) {
        let mut rel = cursor.saturating_sub(self.base_offset).min(self.buf.len());
        while rel < self.buf.len() && !self.buf.is_char_boundary(rel) {
            rel += 1;
        }
        (self.buf[rel..].to_string(), self.end_cursor())
    }

    fn snapshot_all(&self) -> (String, usize) {
        (self.buf.clone(), self.end_cursor())
    }
}

#[derive(Debug)]
struct ShellJob {
    id: String,
    agent_id: String,
    command: String,
    started_at: u64,
    output: Arc<Mutex<JobOutput>>,
    read_cursor: usize,
    exit_code: Option<i32>,
    killed: bool,
    settled: bool,
    stdin: Option<ChildStdin>,
    child: Option<Child>,
}

#[derive(Debug, Default)]
struct ShellRegistry {
    seq: u64,
    jobs: BTreeMap<String, Arc<Mutex<ShellJob>>>,
    foreground_pids: BTreeMap<String, u32>,
}

/// Asynchronous shell job manager matching `shell`, `job_output`, `job_input`, and `job_kill`.
///
/// The internal registry mutex is never held across `.await` points so polling or killing one job
/// cannot block other concurrent shell invocations.
#[derive(Debug, Default)]
pub struct ShellManager {
    registry: StdMutex<ShellRegistry>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(0))
}

async fn kill_process_tree(child: &mut Child) {
    if cfg!(windows)
        && let Some(pid) = child.id()
    {
        let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
    }
    let _ = child.kill().await;
}

fn kill_pid_sync(pid: u32) {
    if cfg!(windows) {
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

fn spawn_stream_reader<R>(reader: Option<R>, out: Arc<Mutex<JobOutput>>) -> Option<tokio::task::JoinHandle<()>>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    let mut stream = reader?;
    Some(tokio::spawn(async move {
        let mut tmp = [0u8; 4096];
        while let Ok(n) = stream.read(&mut tmp).await {
            if n == 0 {
                break;
            }
            let chunk = String::from_utf8_lossy(&tmp[..n]);
            let mut guard = out.lock().await;
            guard.append(&chunk);
        }
    }))
}

impl ShellManager {
    fn next_job_id(&self) -> Result<String, String> {
        let mut reg = self
            .registry
            .lock()
            .map_err(|_| "Shell registry lock poisoned.".to_string())?;
        reg.seq += 1;
        Ok(format!("j{}", reg.seq))
    }

    fn get_job(&self, id: &str) -> Result<Arc<Mutex<ShellJob>>, String> {
        let reg = self
            .registry
            .lock()
            .map_err(|_| "Shell registry lock poisoned.".to_string())?;
        reg.jobs
            .get(id)
            .cloned()
            .ok_or_else(|| format!("Unknown job: {id}"))
    }

    fn insert_job(&self, job: ShellJob) -> Result<(), String> {
        let mut reg = self
            .registry
            .lock()
            .map_err(|_| "Shell registry lock poisoned.".to_string())?;
        reg.jobs.insert(job.id.clone(), Arc::new(Mutex::new(job)));
        Ok(())
    }

    fn track_fg(&self, key: String, pid: u32) {
        if let Ok(mut reg) = self.registry.lock() {
            reg.foreground_pids.insert(key, pid);
        }
    }

    fn untrack_fg(&self, key: &str) {
        if let Ok(mut reg) = self.registry.lock() {
            reg.foreground_pids.remove(key);
        }
    }

    /// Snapshot all tracked jobs for diagnostics and team save state.
    pub async fn jobs_snapshot(&self) -> Vec<ShellJobInfo> {
        let arcs: Vec<Arc<Mutex<ShellJob>>> = match self.registry.lock() {
            Ok(reg) => reg.jobs.values().cloned().collect(),
            Err(_) => Vec::new(),
        };
        let mut out = Vec::with_capacity(arcs.len());
        for job_arc in arcs {
            let job = job_arc.lock().await;
            let status = if !job.settled {
                "running".to_string()
            } else if job.killed {
                "killed".to_string()
            } else if job.exit_code.unwrap_or(0) != 0 {
                "failed".to_string()
            } else {
                "done".to_string()
            };
            out.push(ShellJobInfo {
                id: job.id.clone(),
                agent_id: job.agent_id.clone(),
                command: job.command.clone(),
                status,
                exit_code: job.exit_code,
                started_at: job.started_at,
            });
        }
        out
    }

    /// Kill every active background and foreground job belonging to `agent_id`.
    pub async fn kill_agent(&self, agent_id: &str) -> usize {
        let (jobs, fg_pids): (Vec<Arc<Mutex<ShellJob>>>, Vec<u32>) = match self.registry.lock() {
            Ok(mut reg) => {
                let prefix = format!("{agent_id}:");
                let matching_fg: Vec<String> = reg
                    .foreground_pids
                    .keys()
                    .filter(|k| k.starts_with(&prefix))
                    .cloned()
                    .collect();
                let pids: Vec<u32> = matching_fg
                    .iter()
                    .filter_map(|k| reg.foreground_pids.remove(k))
                    .collect();
                (reg.jobs.values().cloned().collect(), pids)
            }
            Err(_) => (Vec::new(), Vec::new()),
        };
        let mut killed = 0usize;
        for pid in fg_pids {
            kill_pid_sync(pid);
            killed += 1;
        }
        for job_arc in jobs {
            let mut job = job_arc.lock().await;
            if (job.agent_id == agent_id || agent_id == "main") && !job.settled {
                job.killed = true;
                job.settled = true;
                job.stdin.take();
                if let Some(mut ch) = job.child.take() {
                    kill_process_tree(&mut ch).await;
                    killed += 1;
                }
            }
        }
        killed
    }

    /// Kill and reap every registered job (called on daemon shutdown or `killAll`).
    pub async fn kill_all(&self) -> usize {
        let (jobs, fg_pids): (Vec<Arc<Mutex<ShellJob>>>, Vec<u32>) = match self.registry.lock() {
            Ok(mut reg) => (
                std::mem::take(&mut reg.jobs).into_values().collect(),
                std::mem::take(&mut reg.foreground_pids)
                    .into_values()
                    .collect(),
            ),
            Err(_) => (Vec::new(), Vec::new()),
        };
        let mut killed = 0usize;
        for pid in fg_pids {
            kill_pid_sync(pid);
            killed += 1;
        }
        for job_arc in jobs {
            let mut job = job_arc.lock().await;
            if !job.settled {
                job.killed = true;
                job.settled = true;
                job.stdin.take();
                if let Some(mut ch) = job.child.take() {
                    kill_process_tree(&mut ch).await;
                    killed += 1;
                }
            }
        }
        killed
    }

    /// Start a shell command in `cwd` without blocking on background output beyond `wait_ms`.
    pub async fn run_shell(
        &self,
        agent_id: &str,
        command: &str,
        cwd: &std::path::Path,
        timeout_ms: u64,
        background: bool,
    ) -> Result<String, String> {
        self.run_shell_with_spill(agent_id, command, cwd, timeout_ms, background, None)
            .await
    }

    /// Start a shell command in `cwd` with optional spill-to-disk directory for oversized output.
    #[allow(clippy::too_many_lines)]
    pub async fn run_shell_with_spill(
        &self,
        agent_id: &str,
        command: &str,
        cwd: &std::path::Path,
        timeout_ms: u64,
        background: bool,
        spill_dir: Option<&std::path::Path>,
    ) -> Result<String, String> {
        if command.trim().is_empty() {
            return Err("Missing command.".to_string());
        }
        if !cwd.is_dir() {
            return Err(format!("Workdir does not exist: {}", cwd.display()));
        }
        let id = self.next_job_id()?;
        let started_at = now_ms();

        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("powershell.exe");
            let full = format!(
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; {command}"
            );
            c.args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &full,
            ]);
            c
        } else {
            let mut c = Command::new("bash");
            c.args(["-lc", command]);
            c
        };
        // No one sits at this terminal: tools that would ask (npx's "Ok to proceed?", git's password prompt, pip,
        // apt) take their default or fail at once, and pagers print instead of waiting for a key.
        for (key, value) in NON_INTERACTIVE {
            if std::env::var_os(key).is_none() {
                cmd.env(key, value);
            }
        }
        cmd.current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start the command: {e}"))?;
        let pid = child.id();
        let stdin = child.stdin.take();
        let out_buf = Arc::new(Mutex::new(JobOutput::default()));
        let out_task = spawn_stream_reader(child.stdout.take(), Arc::clone(&out_buf));
        let err_task = spawn_stream_reader(child.stderr.take(), Arc::clone(&out_buf));

        if background {
            self.insert_job(ShellJob {
                id: id.clone(),
                agent_id: agent_id.to_string(),
                command: command.to_string(),
                started_at,
                output: out_buf,
                read_cursor: 0,
                exit_code: None,
                killed: false,
                settled: false,
                stdin,
                child: Some(child),
            })?;
            return Ok(format!("Started job {id}."));
        }

        let fg_key = format!("{agent_id}:{id}");
        if let Some(p) = pid {
            self.track_fg(fg_key.clone(), p);
        }
        let wait_dur = Duration::from_millis(timeout_ms.clamp(1, 600_000));
        let deadline = tokio::time::Instant::now() + wait_dur;
        let (mut seen, mut quiet_since) = (0usize, tokio::time::Instant::now());
        let outcome = loop {
            let step = WATCH_STEP.min(deadline.saturating_duration_since(tokio::time::Instant::now()));
            tokio::select! {
                r = child.wait() => break Waited::Exited(r),
                () = tokio::time::sleep(step) => {
                    let now = tokio::time::Instant::now();
                    if now >= deadline {
                        break Waited::TimedOut;
                    }
                    let out = out_buf.lock().await;
                    let end = out.end_cursor();
                    if end != seen {
                        (seen, quiet_since) = (end, now);
                    } else if end > 0 && now - quiet_since >= SERVER_QUIET {
                        if reads_like_ready_server(&out.buf) {
                            break Waited::ServerReady;
                        }
                        if now - quiet_since >= PROMPT_QUIET && let Some(q) = last_line_asks(&out.buf) {
                            break Waited::Asks(q);
                        }
                    }
                }
            }
        };
        self.untrack_fg(&fg_key);

        match outcome {
            Waited::Exited(Ok(status)) => {
                let drain = async {
                    if let Some(t) = out_task {
                        let _ = t.await;
                    }
                    if let Some(t) = err_task {
                        let _ = t.await;
                    }
                };
                let _ = timeout(Duration::from_millis(120), drain).await;
                let (text, _) = out_buf.lock().await.snapshot_all();
                let cleaned = format_output_with_spill(&text, spill_dir, &id);
                let code = status.code().unwrap_or(0);
                Ok(format!("Exit code {code}\n\n{cleaned}"))
            }
            Waited::Exited(Err(e)) => Err(format!("Command wait failed: {e}")),
            Waited::TimedOut | Waited::ServerReady | Waited::Asks(_) => {
                let ready = matches!(outcome, Waited::ServerReady);
                let asks = if let Waited::Asks(q) = &outcome { Some(zenith_core::textutil::clip(q, 200)) } else { None };
                let (text, read_cursor) = out_buf.lock().await.snapshot_all();
                let cleaned = format_output_with_spill(&text, spill_dir, &id);
                self.insert_job(ShellJob {
                    id: id.clone(),
                    agent_id: agent_id.to_string(),
                    command: command.to_string(),
                    started_at,
                    output: out_buf,
                    read_cursor,
                    exit_code: None,
                    killed: false,
                    settled: false,
                    stdin,
                    child: Some(child),
                })?;
                if let Some(q) = asks {
                    let secs = now_ms().saturating_sub(started_at).div_ceil(1000);
                    return Ok(format!(
                        "Waiting for input after {secs}s (it asks: {q}); it continues as job {id}. Answer with job_input (end with \\n), or job_kill it and run it with a flag that skips the question (--yes, -y, CI=1).\n\n{cleaned}"
                    ));
                }
                if ready {
                    let secs = now_ms().saturating_sub(started_at).div_ceil(1000);
                    return Ok(format!(
                        "Ready after {secs}s and still running (a server, by its output); it continues as job {id}. Use job_output to read it or job_kill to stop it.\n\n{cleaned}"
                    ));
                }
                Ok(format!(
                    "Still running after {}s; it continues as job {id}. Use job_output to collect it or job_kill to stop it.\n\n{cleaned}",
                    timeout_ms / 1000
                ))
            }
        }
    }

    /// Poll a job's output and completion state.
    pub async fn job_output(
        &self,
        agent_id: &str,
        id: &str,
        wait_ms: u64,
    ) -> Result<String, String> {
        self.poll_internal(agent_id, id, wait_ms.min(600_000)).await
    }

    /// Write stdin to an interactive running job and yield `wait_ms` for output.
    pub async fn job_input(
        &self,
        agent_id: &str,
        id: &str,
        chars: &str,
        wait_ms: u64,
    ) -> Result<String, String> {
        let job_arc = self.get_job(id)?;
        {
            let mut job = job_arc.lock().await;
            if job.agent_id != agent_id && agent_id != "main" {
                return Err(format!("Job {id} belongs to another agent."));
            }
            let Some(stdin) = job.stdin.as_mut() else {
                return Err(format!("Job {id} has no writable stdin."));
            };
            stdin
                .write_all(chars.as_bytes())
                .await
                .map_err(|e| format!("Could not write to stdin of job {id}: {e}"))?;
            let _ = stdin.flush().await;
        }
        self.poll_internal(agent_id, id, wait_ms.min(30_000)).await
    }

    /// Stop a background job cleanly.
    pub async fn job_kill(&self, agent_id: &str, id: &str) -> Result<String, String> {
        let job_arc = self.get_job(id)?;
        let mut job = job_arc.lock().await;
        if job.agent_id != agent_id && agent_id != "main" {
            return Err(format!("Job {id} belongs to another agent."));
        }
        if job.killed {
            return Ok(format!("Job {id} was already killed."));
        }
        if job.settled {
            return Ok(format!(
                "Job {id} had already finished (exit code {}).",
                job.exit_code.unwrap_or(0)
            ));
        }
        job.killed = true;
        job.settled = true;
        job.stdin.take();
        if let Some(mut ch) = job.child.take() {
            kill_process_tree(&mut ch).await;
        }
        Ok(format!("Killed job {id}."))
    }

    async fn poll_internal(
        &self,
        agent_id: &str,
        id: &str,
        wait_ms: u64,
    ) -> Result<String, String> {
        let job_arc = self.get_job(id)?;
        let mut job = job_arc.lock().await;
        if job.agent_id != agent_id && agent_id != "main" {
            return Err(format!("Job {id} belongs to another agent."));
        }
        if !job.settled
            && let Some(ch) = job.child.as_mut()
        {
            if wait_ms > 0 {
                if let Ok(Ok(st)) = timeout(Duration::from_millis(wait_ms), ch.wait()).await {
                    job.settled = true;
                    job.exit_code = st.code();
                    job.stdin.take();
                    job.child.take();
                }
            } else if let Ok(Some(st)) = ch.try_wait() {
                job.settled = true;
                job.exit_code = st.code();
                job.stdin.take();
                job.child.take();
            }
        }
        let cursor = job.read_cursor;
        let (delta, next_cursor) = job.output.lock().await.read_since(cursor);
        job.read_cursor = next_cursor;

        let status = if !job.settled {
            "running".to_string()
        } else if job.killed {
            "killed".to_string()
        } else {
            format!("exit code {}", job.exit_code.unwrap_or(0))
        };
        let body = if delta.is_empty() {
            "(no new output)".to_string()
        } else {
            format_output(&delta)
        };
        Ok(format!("Job {}: {status}\n\n{body}", job.id))
    }
}

fn format_output(raw: &str) -> String {
    format_output_with_spill(raw, None, "job")
}

// Head+tail truncation with spill-to-disk inspired by OpenCode `tool-output.ts` (MIT).
fn format_output_with_spill(raw: &str, spill_dir: Option<&std::path::Path>, job_id: &str) -> String {
    let cleaned = clean_terminal(raw);
    if cleaned.is_empty() {
        "(no output)".to_string()
    } else if cleaned.len() > MAX_OUT_CHARS {
        let total_lines = cleaned.lines().count();
        let total_bytes = cleaned.len();
        let spill_note = spill_dir
            .and_then(|dir| {
                std::fs::create_dir_all(dir).ok()?;
                let path = dir.join(format!("shell-{}-{job_id}.txt", now_ms()));
                std::fs::write(&path, cleaned.as_bytes()).ok()?;
                Some(format!("; full output saved to {}", path.display()))
            })
            .unwrap_or_default();
        let marker = format!(
            "\n\n[... output truncated: showing head+tail of {total_lines} lines ({total_bytes} bytes){spill_note} ...]\n\n"
        );
        truncate_head_tail(&cleaned, HEAD_OUT_CHARS, TAIL_OUT_CHARS, &marker)
    } else {
        cleaned
    }
}

#[cfg(all(test, unix))]
mod server_ready_tests {
    use super::{ShellManager, last_line_asks, reads_like_ready_server};
    use std::time::Instant;

    #[test]
    fn ready_lines_of_common_servers_are_recognised() {
        for line in [
            "  VITE v5.0.0  ready in 312 ms\n\n  ➜  Local:   http://localhost:5173/",
            "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...",
            "Server listening on port 3000",
            "webpack 5.0 compiled successfully in 812 ms",
            "Starting up http-server, serving ./\nAvailable on:\n  http://127.0.0.1:8080",
        ] {
            assert!(reads_like_ready_server(line), "{line}");
        }
        for line in ["Compiling zenith v0.1.0", "Running 42 tests", "npm install: added 120 packages"] {
            assert!(!reads_like_ready_server(line), "{line}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn commands_run_without_prompts_or_pagers() {
        let shell = ShellManager::default();
        let out = shell.run_shell("e", "echo \"[$npm_config_yes] [$GIT_TERMINAL_PROMPT] [$PAGER]\"", &std::env::temp_dir(), 10_000, false).await.expect("env");
        // a value the user set themselves is kept
        for (key, want) in [("npm_config_yes", "true"), ("GIT_TERMINAL_PROMPT", "0"), ("PAGER", "cat")] {
            let want = std::env::var(key).unwrap_or_else(|_| want.to_string());
            assert!(out.contains(&format!("[{want}]")), "{key}: {out}");
        }
    }

    #[test]
    fn questions_on_the_last_line_are_recognised() {
        for text in ["Need to install create-vite\nOk to proceed? (y) ", "Overwrite? [y/N] ", "? Project name: › my-app", "Password: ", "Continue (yes/no)? "] {
            assert!(last_line_asks(text).is_some(), "{text}");
        }
        for text in ["Compiling...\n", "Is it done? yes, it is\nBuilding", "watching for changes\n"] {
            assert!(last_line_asks(text).is_none(), "{text}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_question_becomes_a_job_that_job_input_answers() {
        let dir = std::env::temp_dir();
        let shell = ShellManager::default();
        let t0 = Instant::now();
        let out = shell.run_shell("q", "printf 'Ok to proceed? (y) '; read a; echo \"got $a\"", &dir, 20_000, false).await.expect("asks");
        assert!(out.starts_with("Waiting for input after") && out.contains("Ok to proceed? (y)") && out.contains("as job"), "{out}");
        assert!(t0.elapsed().as_millis() < 6_000, "took {:?}", t0.elapsed());
        let id = out.split("as job ").nth(1).and_then(|r| r.split('.').next()).expect("job id").to_string();
        let answered = shell.job_input("q", &id, "y\n", 1_000).await.expect("input");
        let all = format!("{answered}{}", shell.job_output("q", &id, 1_000).await.unwrap_or_default());
        assert!(all.contains("got y"), "{all}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_ready_server_becomes_a_job_and_a_quiet_build_is_waited_for() {
        let dir = std::env::temp_dir();
        let shell = ShellManager::default();
        let t0 = Instant::now();
        let out = shell
            .run_shell("t", "echo 'Server listening on http://localhost:4321'; sleep 30", &dir, 20_000, false)
            .await
            .expect("server");
        assert!(out.starts_with("Ready after") && out.contains("as job"), "{out}");
        assert!(t0.elapsed().as_millis() < 5_000, "took {:?}", t0.elapsed());
        assert!(shell.kill_agent("t").await >= 1);
        let t1 = Instant::now();
        let built = shell.run_shell("t", "echo building; sleep 2.5; echo built", &dir, 20_000, false).await.expect("build");
        assert!(built.starts_with("Exit code 0") && built.contains("built"), "{built}");
        assert!(t1.elapsed().as_millis() >= 2_400, "{:?}", t1.elapsed());
    }
}
