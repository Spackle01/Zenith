//! Staged Git acquisition and script-free npm installation.

use super::{check_deps_tree, clean_npm_env, parse_repository, pick_git_ref, remove_tree};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWriteExt as _};
use tokio::process::Command;
use tokio::time::timeout;

const COMMAND_TIMEOUT: Duration = Duration::from_secs(180);
const GIT_OUTPUT_LIMIT: u64 = 4 * 1024 * 1024;
const NPM_OUTPUT_LIMIT: u64 = 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkout {
    staging: PathBuf,
    slot: u8,
    #[serde(default)]
    url: String,
    #[serde(rename = "ref")]
    reference: Option<String>,
    clone_url: Option<String>,
}

impl Checkout {
    fn directory(&self) -> PathBuf {
        self.staging.join(format!("checkout{}", self.slot))
    }

    fn source(&self) -> Result<String, String> {
        if let Some(url) = self.clone_url.as_ref().filter(|url| !url.is_empty()) {
            return Ok(url.clone());
        }
        Ok(parse_repository(&self.url)?.url)
    }

    async fn git(&self) -> Result<Command, String> {
        let config = self.staging.join(".gitconfig-empty");
        tokio::fs::write(&config, "")
            .await
            .map_err(|err| format!("Could not prepare isolated Git config: {err}"))?;
        let mut cmd = subprocess("git", &self.staging);
        for (key, _) in std::env::vars_os() {
            if key
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("GIT_")
            {
                cmd.env_remove(key);
            }
        }
        cmd.env("GIT_CONFIG_GLOBAL", config).envs([
            ("GIT_CONFIG_NOSYSTEM", "1"),
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_ASKPASS", ""),
            ("GIT_SSH_COMMAND", "false"),
            ("GCM_INTERACTIVE", "never"),
        ]);
        let mut hooks = std::ffi::OsString::from("core.hooksPath=");
        hooks.push(self.staging.join(".git-no-hooks"));
        cmd.arg("-c").arg(hooks).args(["-c", "core.symlinks=false"]);
        Ok(cmd)
    }

    pub async fn resolve_ref(&self) -> Result<Value, String> {
        let Some(reference) = self.reference.as_deref().filter(|value| !value.is_empty()) else {
            return Ok(json!({ "ref": null, "subdir": "" }));
        };
        if !reference.contains('/') {
            return Ok(json!({ "ref": reference, "subdir": "" }));
        }
        let mut cmd = self.git().await?;
        cmd.args(["ls-remote", "--heads", "--tags", "--"])
            .arg(self.source()?);
        let output = capture(cmd, None, GIT_OUTPUT_LIMIT)
            .await
            .unwrap_or_default();
        Ok(pick_git_ref(&output, reference))
    }

    pub async fn clone_repository(&self) -> Result<Option<String>, String> {
        let mut cmd = self.git().await?;
        cmd.args([
            "clone",
            "--depth",
            "1",
            "--single-branch",
            "--no-tags",
            "--no-recurse-submodules",
            "--filter=blob:none",
            "--no-checkout",
        ]);
        if let Some(reference) = self
            .reference
            .as_ref()
            .filter(|reference| !reference.is_empty())
        {
            cmd.arg("--branch").arg(reference);
        }
        let dir = self.directory();
        cmd.arg("--").arg(self.source()?).arg(&dir);
        capture(cmd, None, GIT_OUTPUT_LIMIT).await?;
        let mut head = self.git().await?;
        head.arg("-C").arg(dir).args(["rev-parse", "HEAD"]);
        Ok(capture(head, None, GIT_OUTPUT_LIMIT).await.ok())
    }

    pub async fn checkout(&self, patterns: &[String]) -> Result<(), String> {
        let dir = self.directory();
        let mut sparse = self.git().await?;
        sparse
            .arg("-C")
            .arg(&dir)
            .args(["sparse-checkout", "set", "--no-cone", "--stdin"]);
        let input = format!("{}\n", patterns.join("\n"));
        capture(sparse, Some(input.as_bytes()), GIT_OUTPUT_LIMIT).await?;
        let mut checkout = self.git().await?;
        checkout.arg("-C").arg(dir).args(["checkout", "-q", "HEAD"]);
        capture(checkout, None, GIT_OUTPUT_LIMIT).await?;
        Ok(())
    }

    pub fn finish(&self) -> Result<(), String> {
        remove_tree(&self.directory().join(".git"))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyInstall {
    staging: PathBuf,
    destination: PathBuf,
    executable: PathBuf,
    is_electron: bool,
    dependencies: serde_json::Map<String, Value>,
}

impl DependencyInstall {
    pub async fn install(&self) -> Result<(), String> {
        if self.dependencies.is_empty() {
            return Ok(());
        }
        let Some(cli) = npm_cli(&self.executable) else {
            let names = self
                .dependencies
                .keys()
                .take(5)
                .cloned()
                .collect::<Vec<_>>()
                .join(", ");
            let more = if self.dependencies.len() > 5 {
                ", ..."
            } else {
                ""
            };
            return Err(format!(
                "This plugin declares runtime dependencies ({names}{more}) but Zenith could not find its bundled npm CLI. It was not installed; ask the plugin author for a dependency-free build."
            ));
        };
        let work = self.staging.join(".deps");
        let userconfig = work.join(".npmrc-user");
        let globalconfig = work.join(".npmrc-global");
        tokio::fs::create_dir_all(&work)
            .await
            .map_err(|err| err.to_string())?;
        let manifest = json!({
            "name": "zenith-plugin-deps", "version": "0.0.0", "private": true,
            "dependencies": self.dependencies,
        });
        tokio::fs::write(work.join("package.json"), manifest.to_string())
            .await
            .map_err(|err| err.to_string())?;
        for config in [&userconfig, &globalconfig] {
            tokio::fs::write(config, "")
                .await
                .map_err(|err| err.to_string())?;
        }
        let env = clean_npm_env(&self.staging, &userconfig, &globalconfig, self.is_electron);
        let mut cmd = subprocess(&self.executable, &work);
        cmd.env_clear().envs(
            env.as_object()
                .into_iter()
                .flatten()
                .filter_map(|(key, value)| value.as_str().map(|text| (key, text))),
        );
        cmd.arg(cli).args([
            "install",
            "--omit=dev",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--package-lock=false",
            "--no-save",
        ]);
        capture(cmd, None, NPM_OUTPUT_LIMIT)
            .await
            .map_err(|err| format!("Dependency installation failed: {err}"))?;
        install_modules(&work, &self.destination).await
    }
}

fn npm_cli(executable: &Path) -> Option<PathBuf> {
    let npm_env = std::env::var_os("npm_execpath")
        .map(PathBuf::from)
        .filter(|p| {
            p.extension().is_some_and(|ext| {
                ["js", "cjs", "mjs"]
                    .iter()
                    .any(|valid| ext.eq_ignore_ascii_case(valid))
            })
        });
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs = executable
        .parent()
        .map(Path::to_path_buf)
        .into_iter()
        .chain(std::env::split_paths(&path));
    npm_env
        .into_iter()
        .chain(dirs.filter(|dir| dir.is_absolute()).flat_map(|dir| {
            [
                dir.join("node_modules/npm/bin/npm-cli.js"),
                dir.join("../lib/node_modules/npm/bin/npm-cli.js"),
            ]
        }))
        .find(|p| std::fs::symlink_metadata(p).is_ok_and(|meta| meta.is_file()))
}

async fn install_modules(work: &Path, destination: &Path) -> Result<(), String> {
    let source = work.join("node_modules");
    let meta = tokio::fs::symlink_metadata(&source).await.map_err(|_| {
        "Dependency installation finished but no node_modules directory was produced.".to_owned()
    })?;
    if meta.file_type().is_symlink() {
        return Err("Dependency installation produced a symlink; refusing to use it.".to_owned());
    }
    if !meta.is_dir() {
        return Err(
            "Dependency installation finished but no node_modules directory was produced."
                .to_owned(),
        );
    }
    let target = destination.join("node_modules");
    if tokio::fs::symlink_metadata(&target).await.is_ok() {
        return Err("Plugin already contains node_modules; refusing to overwrite it.".to_owned());
    }
    tokio::fs::rename(&source, &target)
        .await
        .map_err(|err| err.to_string())?;
    tokio::task::spawn_blocking(move || check_deps_tree(&target))
        .await
        .map_err(|err| err.to_string())??;
    Ok(())
}

fn subprocess(program: impl AsRef<std::ffi::OsStr>, cwd: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.current_dir(cwd).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd
}

async fn capture(mut cmd: Command, input: Option<&[u8]>, limit: u64) -> Result<String, String> {
    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|err| err.to_string())?;
    let stdout = child.stdout.take().ok_or("Could not capture stdout.")?;
    let stderr = child.stderr.take().ok_or("Could not capture stderr.")?;
    let stdin = child.stdin.take();
    let send = async {
        if let (Some(mut stdin), Some(input)) = (stdin, input) {
            // If the process refuses its input, its exit status and stderr carry the reason.
            let _ = stdin.write_all(input).await;
        }
        Ok(())
    };
    let result = timeout(COMMAND_TIMEOUT, async {
        tokio::try_join!(
            read_capped(stdout, limit),
            read_capped(stderr, limit),
            child.wait(),
            send
        )
    })
    .await
    .map_err(|_| "The process timed out.".to_owned())?;
    let (out, err, status, ()) = result.map_err(|error| error.to_string())?;
    if !status.success() {
        let error = String::from_utf8_lossy(&err);
        let lines: Vec<_> = error.trim().lines().collect();
        let detail: String = lines[lines.len().saturating_sub(3)..]
            .join(" ")
            .chars()
            .take(400)
            .collect();
        return Err(if detail.is_empty() {
            format!("The process exited with {status}.")
        } else {
            detail
        });
    }
    Ok(String::from_utf8_lossy(&out).trim().to_owned())
}

async fn read_capped(reader: impl AsyncRead + Unpin, limit: u64) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    reader.take(limit + 1).read_to_end(&mut data).await?;
    if data.len() as u64 > limit {
        return Err(io::Error::other("The process exceeded its output limit."));
    }
    Ok(data)
}
