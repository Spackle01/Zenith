//! Discovery and short-lived status commands for installed CLI providers.

use super::{
    binary_name, filter_candidates, known_paths, parse_codex_models, parse_logged_in, parse_version,
};
use crate::engine::agy_parse_models;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt as _;
use tokio::process::{Child, Command};
use tokio::sync::{Semaphore, watch};
use tokio::time::timeout;

const MAX_OUTPUT: usize = 2 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Probe {
    Find {
        id: String,
        #[serde(flatten)]
        locations: Locations,
    },
    Version {
        bin: String,
    },
    Login {
        id: String,
        bin: String,
    },
    Models {
        id: String,
        bin: String,
    },
    Update {
        bin: String,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Locations {
    home: String,
    app_data: String,
    local_app_data: String,
    tmp_dir: String,
    path_env: String,
    path_ext: String,
}

#[derive(Debug, Serialize)]
struct Installed {
    path: String,
    version: String,
}

#[derive(Debug)]
pub struct Probes {
    slots: Semaphore,
    shutdown: watch::Sender<bool>,
}

impl Default for Probes {
    fn default() -> Self {
        Self {
            slots: Semaphore::new(8),
            shutdown: watch::Sender::new(false),
        }
    }
}

impl Probes {
    pub fn shutdown(&self) {
        self.slots.close();
        self.shutdown.send_replace(true);
    }

    pub async fn call(&self, request: Probe) -> Option<Value> {
        let _slot = self.slots.acquire().await.ok()?;
        if *self.shutdown.borrow() {
            return None;
        }
        Some(match request {
            Probe::Find { id, locations } => json!(self.find(&id, &locations).await),
            Probe::Version { bin } => json!(self.version(&bin).await),
            Probe::Login { id, bin } => match id.as_str() {
                "claude-code" => {
                    json!({ "signedIn": self.has_login(&id, &bin, &["auth", "status", "--json"]).await })
                }
                "codex" => {
                    json!({ "signedIn": self.has_login(&id, &bin, &["login", "status"]).await })
                }
                "agy" => {
                    let models = self.models(&id, &bin).await;
                    json!({ "signedIn": !models.is_empty(), "models": models })
                }
                _ => json!({ "signedIn": false }),
            },
            Probe::Models { id, bin } => json!(self.models(&id, &bin).await),
            Probe::Update { bin } => json!(
                self.capture(&bin, &["update"], 600)
                    .await
                    .is_some_and(|r| r.code == 0)
            ),
        })
    }

    async fn find(&self, id: &str, locations: &Locations) -> Option<Installed> {
        let bin = binary_name(id)?;
        let known = known_paths(
            id,
            cfg!(windows),
            &locations.home,
            &locations.app_data,
            &locations.local_app_data,
        );
        let candidates = path_candidates(bin, &locations.path_env, &locations.path_ext);
        for path in filter_candidates(&known, &candidates, &locations.tmp_dir) {
            if let Some(version) = self.version(&path).await {
                return Some(Installed { path, version });
            }
        }
        None
    }

    async fn version(&self, bin: &str) -> Option<String> {
        let out = self.capture(bin, &["--version"], 20).await?;
        (out.code == 0).then(|| parse_version(&out.text)).flatten()
    }

    async fn has_login(&self, id: &str, bin: &str, args: &[&str]) -> bool {
        self.capture(bin, args, 20)
            .await
            .is_some_and(|out| parse_logged_in(id, out.code, &out.text))
    }

    async fn models(&self, id: &str, bin: &str) -> Vec<Value> {
        match id {
            "codex" => self
                .capture(bin, &["debug", "models"], 30)
                .await
                .map_or_else(Vec::new, |out| parse_codex_models(&out.text)),
            "agy" => self
                .capture(bin, &["models"], 45)
                .await
                .filter(|out| out.code == 0)
                .map_or_else(Vec::new, |out| agy_parse_models(&out.text)),
            _ => Vec::new(),
        }
    }

    async fn capture(&self, bin: &str, args: &[&str], seconds: u64) -> Option<Output> {
        let mut shutdown = self.shutdown.subscribe();
        if *shutdown.borrow() {
            return None;
        }
        let mut child = command(bin, args).ok()?.spawn().ok()?;
        let output = tokio::select! {
            biased;
            _ = shutdown.changed() => None,
            result = timeout(Duration::from_secs(seconds), collect(&mut child)) => result.ok().and_then(Result::ok),
        };
        if output.is_none() {
            stop(&mut child).await;
        }
        output
    }
}

#[cfg(windows)]
fn path_candidates(bin: &str, path_env: &str, path_ext: &str) -> Vec<String> {
    let extensions = if path_ext.is_empty() {
        ".EXE;.CMD"
    } else {
        path_ext
    };
    let names = extensions
        .split(';')
        .filter_map(|ext| {
            if ext.eq_ignore_ascii_case(".exe") || ext.eq_ignore_ascii_case(".cmd") {
                Some(format!("{bin}{}", ext.to_ascii_lowercase()))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    std::env::current_dir()
        .into_iter()
        .chain(std::env::split_paths(path_env))
        .flat_map(|dir| {
            names
                .iter()
                .map(move |name| dir.join(name).to_string_lossy().into_owned())
        })
        .collect()
}

#[cfg(not(windows))]
fn path_candidates(bin: &str, path_env: &str, _: &str) -> Vec<String> {
    std::env::split_paths(path_env)
        .map(|dir| dir.join(bin))
        .filter(|path| {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt as _;
                path.metadata()
                    .is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0)
            }
            #[cfg(not(unix))]
            path.is_file()
        })
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

#[derive(Debug)]
struct Output {
    code: i32,
    text: String,
}

fn command(bin: &str, args: &[&str]) -> io::Result<Command> {
    if bin.contains('\0') {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid CLI path",
        ));
    }
    let mut command = Command::new(bin);
    #[cfg(windows)]
    {
        use std::path::Path;
        if Path::new(bin)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
        {
            if bin.contains(['\r', '\n', '"']) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Invalid CLI shim path",
                ));
            }
            command = Command::new(
                std::env::var_os("ComSpec")
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "cmd.exe".into()),
            );
            // Expand the shim path once. Probe arguments are fixed command tokens.
            command
                .args(["/d", "/s", "/v:off", "/c"])
                .env("ZENITH_CLI_SHIM", bin)
                .raw_arg(format!("\"\"%ZENITH_CLI_SHIM%\" {}\"", args.join(" ")));
        } else {
            command.args(args);
        }
        command.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    command.args(args);
    command
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    Ok(command)
}

async fn collect(child: &mut Child) -> io::Result<Output> {
    let missing_pipe = || io::Error::other("Could not open CLI output");
    let mut stdout = child.stdout.take().ok_or_else(missing_pipe)?;
    let mut stderr = child.stderr.take().ok_or_else(missing_pipe)?;
    let mut out = Vec::new();
    let mut stdout_bytes = [0; 4096];
    let mut stderr_bytes = [0; 4096];
    let mut read_stdout = true;
    let mut read_stderr = true;
    while read_stdout || read_stderr {
        tokio::select! {
            size = stdout.read(&mut stdout_bytes), if read_stdout => {
                read_stdout = append(&stdout_bytes[..size?], &mut out);
            }
            size = stderr.read(&mut stderr_bytes), if read_stderr => {
                read_stderr = append(&stderr_bytes[..size?], &mut out);
            }
        }
    }
    let status = child.wait().await?;
    Ok(Output {
        code: status.code().unwrap_or(-1),
        text: String::from_utf8_lossy(&out).into_owned(),
    })
}

fn append(bytes: &[u8], out: &mut Vec<u8>) -> bool {
    out.extend_from_slice(&bytes[..bytes.len().min(MAX_OUTPUT - out.len())]);
    !bytes.is_empty()
}

async fn stop(child: &mut Child) {
    if !matches!(child.try_wait(), Ok(None)) {
        return;
    }
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let mut command = Command::new("taskkill");
        command
            .args(["/pid", &pid.to_string(), "/T", "/F"])
            .kill_on_drop(true)
            .creation_flags(0x0800_0000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _ = timeout(Duration::from_secs(2), command.status()).await;
    }
    let _ = child.kill().await;
}
