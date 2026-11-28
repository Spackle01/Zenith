//! GitHub repository URL parser, deterministic plugin ID hashing (FIPS 180-4 SHA-256),
//! and symlink/size tree inspector matching `app/plugin-store.cjs`.

use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

pub mod acquisition;

const MAX_FILES: usize = 5000;
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_MODULES: u64 = 512 * 1024 * 1024;

/// Load and sanitize the on-disk registry, preserving unreadable registries for recovery.
pub fn read_registry(root: &Path, timestamp: u64) -> Result<Value, String> {
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let file = root.join("registry.json");
    let loaded = match fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str::<Value>(&text).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e.to_string()),
    };
    match loaded {
        Ok(value) => {
            let records: Vec<_> = value["plugins"].as_array().into_iter().flatten()
                .filter_map(|raw| crate::inspect::sanitize_record(raw, root))
                .collect();
            Ok(json!({ "records": records }))
        }
        Err(error) => {
            let _ = fs::rename(file, root.join(format!("registry.json.corrupt-{timestamp}")));
            Ok(json!({ "records": [], "error": format!("Plugin registry could not be read: {error}") }))
        }
    }
}

static SEG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_.-]+$").expect("seg re"));

/// Parsed & validated GitHub repository coordinates.
#[derive(Debug, Clone, Serialize)]
pub struct ParsedRepo {
    pub owner: String,
    pub repo: String,
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    pub url: String,
}

/// Tree scan summary metrics.
#[derive(Debug, Clone, Serialize)]
pub struct TreeStats {
    pub files: usize,
    pub bytes: u64,
    #[serde(rename = "modulesBytes")]
    pub modules_bytes: u64,
}

/// Validate `https://github.com/<owner>/<repo>[.git][/tree/<ref>]` strictly.
pub fn parse_repository(input: &str) -> Result<ParsedRepo, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("Invalid repository URL: empty value".to_string());
    }
    if raw.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err(
            "Invalid repository URL: contains whitespace or control characters".to_string(),
        );
    }
    if raw.contains('\\') || raw.contains("..") {
        return Err("Invalid repository URL: contains a backslash or dot-dot path".to_string());
    }
    let Some(after_scheme) = raw.strip_prefix("https://") else {
        return Err("Invalid repository URL: only https:// GitHub URLs are accepted".to_string());
    };
    if after_scheme.contains('?') {
        return Err("Invalid repository URL: query strings are not accepted".to_string());
    }
    if after_scheme.contains('#') {
        return Err("Invalid repository URL: fragments are not accepted".to_string());
    }
    let Some((authority, rest)) = after_scheme.split_once('/') else {
        return Err(
            "Invalid repository URL: expected /owner/repo or /owner/repo/tree/<ref>".to_string(),
        );
    };
    if authority.contains('@') {
        return Err("Invalid repository URL: credentials must not be in the URL".to_string());
    }
    if !authority.eq_ignore_ascii_case("github.com") {
        return Err(
            "Invalid repository URL: only github.com on the default port is accepted".to_string(),
        );
    }
    let mut segs: Vec<&str> = rest.split('/').collect();
    if segs.len() > 1 && segs.last() == Some(&"") {
        segs.pop();
    }
    if segs.iter().any(|s| s.is_empty() || !SEG_RE.is_match(s)) {
        return Err("Invalid repository URL: path contains unsupported characters".to_string());
    }
    if segs.len() != 2 && !(segs.len() >= 4 && segs[2] == "tree") {
        return Err(
            "Invalid repository URL: expected /owner/repo or /owner/repo/tree/<ref>".to_string(),
        );
    }
    let owner = segs[0];
    let repo_raw = segs[1];
    let repo = repo_raw.strip_suffix(".git").unwrap_or(repo_raw);
    if owner.is_empty()
        || repo.is_empty()
        || owner == "."
        || owner == ".."
        || repo == "."
        || repo == ".."
    {
        return Err("Invalid repository URL: missing owner or repository".to_string());
    }
    if owner.len() > 100 || repo.len() > 100 || owner.starts_with('-') || repo.starts_with('-') {
        return Err("Invalid repository URL: unsafe owner or repository name".to_string());
    }
    let git_ref = if segs.len() > 2 {
        let joined = segs[3..].join("/");
        if joined.is_empty()
            || joined.len() > 200
            || joined.starts_with('-')
            || joined
                .split('/')
                .any(|s| s.is_empty() || s == "." || s == "..")
        {
            return Err("Invalid repository URL: unsafe git reference".to_string());
        }
        Some(joined)
    } else {
        None
    };
    Ok(ParsedRepo {
        owner: owner.to_string(),
        repo: repo.to_string(),
        git_ref,
        url: format!("https://github.com/{owner}/{repo}"),
    })
}

/// Generate canonical plugin identifier matching Node `idFor(repo, part)` bit-for-bit.
pub fn id_for(owner: &str, repo: &str, part: Option<&str>) -> String {
    let extra = part.map(str::to_ascii_lowercase).unwrap_or_default();
    let canonical = if extra.is_empty() {
        format!(
            "{}/{}",
            owner.to_ascii_lowercase(),
            repo.to_ascii_lowercase()
        )
    } else {
        format!(
            "{}/{}#{extra}",
            owner.to_ascii_lowercase(),
            repo.to_ascii_lowercase()
        )
    };
    let slug_src = if extra.is_empty() {
        format!("{owner}-{repo}")
    } else {
        format!("{owner}-{repo}-{extra}")
    };
    let lower = slug_src.to_ascii_lowercase();
    let mut base = String::with_capacity(60);
    let mut prev_dash = true;
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() {
            base.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            base.push('-');
            prev_dash = true;
        }
        if base.len() >= 60 {
            break;
        }
    }
    let clean_base = base.trim_matches('-');
    let head = if clean_base.is_empty() {
        "plugin"
    } else {
        clean_base
    };
    let digest = sha256_hex(canonical.as_bytes());
    format!("{head}-{}", &digest[..8])
}

/// Generate a sanitized `<slug>-<sha256[..8]>` identifier matching JS `idForPackage`/`idForCommand`/`idForRemote`.
pub fn prefixed_id(name: &str, fallback: &str, max_base: usize, seed: &str) -> String {
    let cap = max_base.min(80);
    let mut base = String::with_capacity(cap);
    let mut prev_dash = true;
    for ch in name.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            base.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            base.push('-');
            prev_dash = true;
        }
        if base.len() >= cap {
            break;
        }
    }
    let trimmed = base.trim_matches('-');
    let head = if trimmed.is_empty() {
        fallback
    } else {
        trimmed
    };
    let digest = sha256_hex(seed.as_bytes());
    format!("{head}-{}", &digest[..8])
}

/// Validate a safe relative path (no leading slashes, drives, `..`, backslashes, NUL).
pub fn safe_relative(p: &str) -> bool {
    if p.is_empty() || p.len() > 300 || p.starts_with(['/', '\\']) || p.contains(['\\', '\0']) {
        return false;
    }
    let bytes = p.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    p.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

/// Recursively inspect staged/installed plugin tree for safety, symlink confinement, file & byte caps.
pub fn inspect_tree(root: &Path, allow_modules: bool) -> Result<TreeStats, String> {
    let real_root =
        fs::canonicalize(root).map_err(|e| format!("Could not resolve plugin root: {e}"))?;
    let mut stats = TreeStats {
        files: 0,
        bytes: 0,
        modules_bytes: 0,
    };
    let mut seen_dirs = BTreeSet::new();
    walk_tree(
        root,
        &real_root,
        allow_modules,
        false,
        &mut stats,
        &mut seen_dirs,
    )?;
    Ok(stats)
}

fn walk_tree(
    dir: &Path,
    real_root: &Path,
    allow_modules: bool,
    in_modules: bool,
    stats: &mut TreeStats,
    seen_dirs: &mut BTreeSet<String>,
) -> Result<(), String> {
    let rd = fs::read_dir(dir).map_err(|e| format!("Failed to read plugin directory: {e}"))?;
    for ent in rd {
        let ent = ent.map_err(|e| format!("Failed reading entry: {e}"))?;
        let name = ent.file_name().to_string_lossy().into_owned();
        let full = ent.path();
        let lst = fs::symlink_metadata(&full)
            .map_err(|e| format!("Failed reading metadata for {name}: {e}"))?;
        if lst.file_type().is_symlink() {
            if !allow_modules || !in_modules {
                return Err(format!("Plugin contains a disallowed symlink: {name}"));
            }
            let target = fs::canonicalize(&full)
                .map_err(|_| format!("Broken symlink inside node_modules: {name}"))?;
            if !target.starts_with(real_root) {
                return Err(format!("Symlink escapes plugin root: {name}"));
            }
            continue;
        }
        if lst.is_dir() {
            let entering_modules = in_modules || name == "node_modules";
            if name == "node_modules" && !allow_modules {
                return Err("Staged plugin repository cannot ship node_modules".to_string());
            }
            let canon = fs::canonicalize(&full).unwrap_or_else(|_| full.clone());
            let key = canon.to_string_lossy().into_owned();
            if !seen_dirs.insert(key) {
                continue;
            }
            walk_tree(
                &full,
                real_root,
                allow_modules,
                entering_modules,
                stats,
                seen_dirs,
            )?;
        } else if lst.is_file() {
            let sz = lst.len();
            if in_modules {
                stats.modules_bytes = stats.modules_bytes.saturating_add(sz);
                if stats.modules_bytes > MAX_MODULES {
                    return Err("Plugin node_modules exceeds 512 MB limit".to_string());
                }
            } else {
                stats.files += 1;
                if stats.files > MAX_FILES {
                    return Err("Plugin exceeds 5000 file limit".to_string());
                }
                stats.bytes = stats.bytes.saturating_add(sz);
                if stats.bytes > MAX_BYTES {
                    return Err("Plugin exceeds 64 MB content limit".to_string());
                }
            }
        }
    }
    Ok(())
}

/// Compact FIPS 180-4 SHA-256 hex digest with zero external crate dependencies.
#[allow(clippy::many_single_char_names, clippy::too_many_lines)]
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a_2f98,
        0x7137_4491,
        0xb5c0_fbcf,
        0xe9b5_dba5,
        0x3956_c25b,
        0x59f1_11f1,
        0x923f_82a4,
        0xab1c_5ed5,
        0xd807_aa98,
        0x1283_5b01,
        0x2431_85be,
        0x550c_7dc3,
        0x72be_5d74,
        0x80de_b1fe,
        0x9bdc_06a7,
        0xc19b_f174,
        0xe49b_69c1,
        0xefbe_4786,
        0x0fc1_9dc6,
        0x240c_a1cc,
        0x2de9_2c6f,
        0x4a74_84aa,
        0x5cb0_a9dc,
        0x76f9_88da,
        0x983e_5152,
        0xa831_c66d,
        0xb003_27c8,
        0xbf59_7fc7,
        0xc6e0_0bf3,
        0xd5a7_9147,
        0x06ca_6351,
        0x1429_2967,
        0x27b7_0a85,
        0x2e1b_2138,
        0x4d2c_6dfc,
        0x5338_0d13,
        0x650a_7354,
        0x766a_0abb,
        0x81c2_c92e,
        0x9272_2c85,
        0xa2bf_e8a1,
        0xa81a_664b,
        0xc24b_8b70,
        0xc76c_51a3,
        0xd192_e819,
        0xd699_0624,
        0xf40e_3585,
        0x106a_a070,
        0x19a4_c116,
        0x1e37_6c08,
        0x2748_774c,
        0x34b0_bcb5,
        0x391c_0cb3,
        0x4ed8_aa4a,
        0x5b9c_ca4f,
        0x682e_6ff3,
        0x748f_82ee,
        0x78a5_636f,
        0x84c8_7814,
        0x8cc7_0208,
        0x90be_fffa,
        0xa450_6ceb,
        0xbef9_a3f7,
        0xc671_78f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09_e667,
        0xbb67_ae85,
        0x3c6e_f372,
        0xa54f_f53a,
        0x510e_527f,
        0x9b05_688c,
        0x1f83_d9ab,
        0x5be0_cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let b = &chunk[i * 4..i * 4 + 4];
            w[i] = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        let vals = [a, b, c, d, e, f, g, hh];
        for i in 0..8 {
            h[i] = h[i].wrapping_add(vals[i]);
        }
    }
    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write as _;
        let _ = write!(out, "{word:08x}");
    }
    out
}

/// Resolve branch/tag + subdir from `git ls-remote --heads --tags` output and a `tree/<ref>/<path>` string.
#[must_use]
pub fn pick_git_ref(ls_remote_raw: &str, ref_input: &str) -> Value {
    let parts: Vec<&str> = ref_input.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return json!({ "ref": Value::Null, "subdir": "" });
    }
    let mut refs = BTreeSet::new();
    for line in ls_remote_raw.lines() {
        if let Some((_, full)) = line.split_once('\t') {
            let trimmed = full.trim();
            if let Some(rest) = trimmed
                .strip_prefix("refs/heads/")
                .or_else(|| trimmed.strip_prefix("refs/tags/"))
            {
                let clean = rest.strip_suffix("^{}").unwrap_or(rest);
                refs.insert(clean.to_string());
            }
        }
    }
    for cut in (1..=parts.len()).rev() {
        let cand = parts[..cut].join("/");
        if refs.contains(&cand) {
            return json!({ "ref": cand, "subdir": parts[cut..].join("/") });
        }
    }
    json!({
        "ref": parts[0],
        "subdir": parts[1..].join("/"),
    })
}

/// Build the normalized manifest sparse-checkout patterns for a plugin subpath.
#[must_use]
pub fn sparse_manifest_lines(sub: &str) -> Vec<String> {
    let targets = [
        ("package.json", false),
        (".claude-plugin", true),
        (".mcp.json", false),
        ("SKILL.md", false),
    ];
    targets
        .into_iter()
        .map(|(p, dir)| {
            let full = if sub.is_empty() {
                p.to_string()
            } else {
                format!("{sub}/{p}")
            };
            crate::inspect::sparse_literal(&full, dir)
        })
        .collect()
}

/// Build finalized plugin `record` + user `infoForUser` prompt payload.
#[must_use]
pub fn build_install_payload(params: &Value) -> Value {
    let id = params.get("id").and_then(Value::as_str).unwrap_or("");
    let repo = params.get("repo").unwrap_or(&Value::Null);
    let repo_url = repo.get("url").and_then(Value::as_str).unwrap_or("");
    let commit = params.get("commit").cloned().unwrap_or(Value::Null);
    let target = params.get("target").and_then(Value::as_str).unwrap_or("");
    let info = params.get("info").unwrap_or(&Value::Null);
    let identity = params.get("identity").and_then(Value::as_str).unwrap_or("");
    let subdir = params.get("subdir").and_then(Value::as_str).unwrap_or("");
    let extra = params.get("extra").unwrap_or(&Value::Null);
    let warning = params.get("warning").and_then(Value::as_str).unwrap_or("");

    let manifest = info.get("manifest").unwrap_or(&Value::Null);
    let name = manifest
        .get("displayName")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| manifest.get("name").and_then(Value::as_str))
        .unwrap_or(id);
    let version = manifest.get("version").and_then(Value::as_str).unwrap_or("");
    let description = manifest
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("");
    let capabilities = info.get("capabilities").cloned().unwrap_or_else(|| json!([]));
    let kind = info.get("kind").and_then(Value::as_str).unwrap_or("zenith");
    let notes = info.get("notes").cloned().unwrap_or_else(|| json!([]));
    let deps = info
        .get("dependencies")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let req_deps = deps.as_object().is_some_and(|m| !m.is_empty());

    let from_owner = repo.get("owner").and_then(Value::as_str).unwrap_or("");
    let from_repo = repo.get("repo").and_then(Value::as_str).unwrap_or("");
    let from = if from_owner.is_empty() {
        String::new()
    } else {
        format!("{from_owner}/{from_repo}")
    };
    let source = json!({ "plugin": identity, "folder": subdir, "from": from });
    let extra_out = if !extra.is_null() && extra.to_string().len() <= 16_384 {
        extra.clone()
    } else {
        Value::Null
    };

    let record = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": repo_url,
        "commit": commit,
        "directory": target,
        "enabled": true,
        "status": "enabled",
        "error": Value::Null,
        "capabilities": capabilities,
        "manifest": manifest,
        "kind": kind,
        "notes": notes,
        "source": source,
        "extra": extra_out,
    });
    let info_for_user = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": repo_url,
        "commit": commit,
        "capabilities": capabilities,
        "manifest": manifest,
        "dependencies": deps,
        "requiresDependencies": req_deps,
        "warning": warning,
        "kind": kind,
        "notes": notes,
        "runsCode": info.get("runsCode").and_then(Value::as_bool) != Some(false),
        "servers": info.get("servers").cloned().unwrap_or_else(|| json!([])),
        "hooks": info.get("hooks").cloned().unwrap_or_else(|| json!([])),
        "counts": info.get("counts").cloned().unwrap_or_else(|| json!({})),
        "source": source,
    });
    json!({ "record": record, "infoForUser": info_for_user })
}

fn build_mcp_local(title: String, s: &Value) -> (String, String, String, Value, Value) {
    let cmd = s.get("command").and_then(Value::as_str).unwrap_or("");
    let args = s.get("args").cloned().unwrap_or_else(|| json!([]));
    let env = s.get("env").cloned().unwrap_or_else(|| json!({}));
    let cwd = s.get("cwd").and_then(Value::as_str).unwrap_or("");
    let cwd_base = Path::new(cwd)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let bin_base = Path::new(cmd)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let stripped = bin_base
        .strip_suffix(".exe")
        .or_else(|| bin_base.strip_suffix(".cmd"))
        .or_else(|| bin_base.strip_suffix(".bat"))
        .or_else(|| bin_base.strip_suffix(".EXE"))
        .or_else(|| bin_base.strip_suffix(".CMD"))
        .or_else(|| bin_base.strip_suffix(".BAT"))
        .unwrap_or(bin_base);
    let eff_name = if !title.is_empty() {
        title
    } else if !cwd_base.is_empty() {
        cwd_base.to_string()
    } else if !stripped.is_empty() {
        stripped.to_string()
    } else {
        "Local MCP server".to_string()
    };
    let arg_strs = args
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\0")
        })
        .unwrap_or_default();
    let seed = format!("{cmd}\0{arg_strs}");
    let id = prefixed_id(&eff_name, "mcp", 40, &seed);
    (
        id,
        eff_name,
        String::new(),
        json!({ "mcp": { "command": cmd, "args": args } }),
        json!({ "package": "", "version": "", "args": args, "command": cmd, "env": env, "cwd": cwd }),
    )
}

/// Build an MCP connection record + user approval prompt from validated local/npm MCP input.
#[must_use]
pub fn build_mcp_record(params: &Value) -> Value {
    let kind = params.get("kind").and_then(Value::as_str).unwrap_or("");
    let title = params
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect::<String>();
    let description = params
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(500)
        .collect::<String>();
    let warning = params.get("warning").and_then(Value::as_str).unwrap_or("");

    let (id, name, version, manifest, mcp) = match kind {
        "remote" => {
            let url = params.get("url").and_then(Value::as_str).unwrap_or("");
            let host = params.get("host").and_then(Value::as_str).unwrap_or("remote-mcp");
            let headers = params.get("headers").cloned().unwrap_or_else(|| json!({}));
            let eff_name = if title.is_empty() { host.to_string() } else { title };
            let id = prefixed_id(&eff_name, "remote-mcp", 40, url);
            (
                id,
                eff_name,
                String::new(),
                json!({ "mcp": { "url": url } }),
                json!({ "package": "", "version": "", "args": [], "command": "", "env": {}, "cwd": "", "url": url, "headers": headers }),
            )
        }
        "local" => build_mcp_local(title, params.get("server").unwrap_or(&Value::Null)),
        _ => {
            let parsed = params.get("parsed").unwrap_or(&Value::Null);
            let pkg = parsed.get("package").and_then(Value::as_str).unwrap_or("");
            let ver = parsed.get("version").and_then(Value::as_str).unwrap_or("");
            let args = parsed.get("args").cloned().unwrap_or_else(|| json!([]));
            let eff_name = if title.is_empty() {
                pkg.to_string()
            } else {
                title
            };
            let seed = if ver.is_empty() {
                pkg.to_string()
            } else {
                format!("{pkg}@{ver}")
            };
            let id = prefixed_id(pkg, "mcp", 40, &seed);
            (
                id,
                eff_name,
                ver.to_string(),
                json!({ "mcp": { "package": pkg, "version": ver, "args": args } }),
                json!({ "package": pkg, "version": ver, "args": args, "command": "", "env": {} }),
            )
        }
    };

    let record = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": "",
        "commit": Value::Null,
        "directory": Value::Null,
        "enabled": true,
        "status": "enabled",
        "error": Value::Null,
        "capabilities": ["mcp"],
        "manifest": manifest,
        "mcp": mcp,
    });
    let info_for_user = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": "",
        "commit": Value::Null,
        "capabilities": ["mcp"],
        "manifest": manifest,
        "dependencies": {},
        "requiresDependencies": false,
        "mcp": mcp,
        "warning": warning,
    });
    json!({ "record": record, "infoForUser": info_for_user })
}

#[allow(clippy::permissions_set_readonly_false)]
fn clear_readonly(path: &Path) {
    if let Ok(meta) = fs::symlink_metadata(path) {
        let mut perm = meta.permissions();
        if perm.readonly() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                perm.set_mode(perm.mode() | 0o200);
            }
            #[cfg(not(unix))]
            perm.set_readonly(false);
            let _ = fs::set_permissions(path, perm);
        }
    }
}

fn remove_tree_inner(target: &Path) -> Result<(), String> {
    let lst = match fs::symlink_metadata(target) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("Failed reading {}: {e}", target.display())),
    };
    if lst.file_type().is_symlink() {
        // Never follow links; Windows directory junctions need remove_dir when remove_file refuses.
        if let Err(err) = fs::remove_file(target) {
            if fs::remove_dir(target).is_err() {
                return Err(format!("Failed removing link {}: {err}", target.display()));
            }
        }
        return Ok(());
    }
    if lst.is_dir() {
        let rd = fs::read_dir(target)
            .map_err(|e| format!("Failed reading directory {}: {e}", target.display()))?;
        for ent in rd {
            let ent = ent.map_err(|e| format!("Failed reading entry: {e}"))?;
            remove_tree_inner(&ent.path())?;
        }
        clear_readonly(target);
        return match fs::remove_dir(target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Failed removing directory {}: {e}", target.display())),
        };
    }
    match fs::remove_file(target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => {
            clear_readonly(target);
            match fs::remove_file(target) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(format!("Failed removing file {}: {e}", target.display())),
            }
        }
    }
}

/// Recursively remove a directory tree without following symlinks, clearing read-only attributes as needed.
pub fn remove_tree(target: &Path) -> Result<(), String> {
    remove_tree_inner(target)
}

/// Build an isolated environment map for `npm install --ignore-scripts`.
#[must_use]
pub fn clean_npm_env(
    staging: &Path,
    userconfig: &Path,
    globalconfig: &Path,
    is_electron: bool,
) -> Value {
    let mut env = serde_json::Map::new();
    for (k, v) in std::env::vars() {
        let up = k.to_ascii_uppercase();
        let blocked = up.starts_with("GIT_")
            || up == "NODE_OPTIONS"
            || up == "NODE_PATH"
            || up == "NODE_EXTRA_CA_CERTS"
            || up.starts_with("NPM_CONFIG_");
        if !blocked {
            env.insert(k, Value::String(v));
        }
    }
    env.insert(
        "npm_config_userconfig".to_string(),
        Value::String(userconfig.to_string_lossy().into_owned()),
    );
    env.insert(
        "npm_config_globalconfig".to_string(),
        Value::String(globalconfig.to_string_lossy().into_owned()),
    );
    env.insert(
        "npm_config_registry".to_string(),
        Value::String("https://registry.npmjs.org/".to_string()),
    );
    env.insert(
        "npm_config_cache".to_string(),
        Value::String(staging.join(".npm-cache").to_string_lossy().into_owned()),
    );
    for (k, v) in [
        ("npm_config_audit", "false"),
        ("npm_config_fund", "false"),
        ("npm_config_update_notifier", "false"),
        ("npm_config_ignore_scripts", "true"),
        ("npm_config_omit", "dev"),
        ("npm_config_package_lock", "false"),
        ("NO_COLOR", "1"),
        ("CI", "1"),
    ] {
        env.insert(k.to_string(), Value::String(v.to_string()));
    }
    if is_electron {
        env.insert("ELECTRON_RUN_AS_NODE".to_string(), Value::String("1".to_string()));
    }
    Value::Object(env)
}

fn walk_deps(dir: &Path, real_root: &Path, bytes: &mut u64) -> Result<(), String> {
    let rd = fs::read_dir(dir).map_err(|e| format!("Failed reading node_modules: {e}"))?;
    for ent in rd {
        let ent = ent.map_err(|e| format!("Failed reading entry: {e}"))?;
        let full = ent.path();
        let lst = fs::symlink_metadata(&full)
            .map_err(|e| format!("Failed inspecting dependency entry: {e}"))?;
        if lst.file_type().is_symlink() {
            let real = fs::canonicalize(&full).map_err(|_| {
                "Installed dependency contains a broken link; refusing to use it.".to_string()
            })?;
            if !real.starts_with(real_root) {
                return Err(
                    "Installed dependency links outside the plugin folder; refusing to use it."
                        .to_string(),
                );
            }
            continue;
        }
        if lst.is_dir() {
            walk_deps(&full, real_root, bytes)?;
        } else {
            *bytes = bytes.saturating_add(lst.len());
            if *bytes > MAX_MODULES {
                return Err(format!(
                    "Installed dependencies are too large (limit {} MB).",
                    MAX_MODULES / (1024 * 1024)
                ));
            }
        }
    }
    Ok(())
}

/// Verify an installed `node_modules` tree has no escaping symlinks and fits within `MAX_MODULES`.
pub fn check_deps_tree(target: &Path) -> Result<u64, String> {
    let real_root = fs::canonicalize(target)
        .map_err(|e| format!("Failed to resolve installed dependencies: {e}"))?;
    let mut bytes = 0_u64;
    walk_deps(target, &real_root, &mut bytes)?;
    Ok(bytes)
}

/// Verify an on-disk plugin directory (non-symlink folder, tree scan, and package inspection).
pub fn verify_plugin_dir(dir: &Path, extra: Option<&Value>) -> Result<Value, String> {
    let lst = fs::symlink_metadata(dir).map_err(|_| "Plugin files are missing from disk.".to_string())?;
    if lst.file_type().is_symlink() || !lst.is_dir() {
        return Err("Plugin directory is not a real folder.".to_string());
    }
    inspect_tree(dir, true).map_err(|e| format!("Plugin files are invalid: {e}"))?;
    crate::inspect::inspect_package(dir, extra).map_err(|e| format!("Plugin files are invalid: {e}"))
}

/// Check if an ID is safe for plugin directory operations (`^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$`).
#[must_use]
pub fn is_safe_plugin_id(id: &str) -> bool {
    let b = id.as_bytes();
    if b.is_empty() || b.len() > 80 {
        return false;
    }
    let is_alnum = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    if !is_alnum(b[0]) || !is_alnum(b[b.len() - 1]) {
        return false;
    }
    b.iter().all(|&c| is_alnum(c) || c == b'-')
}

/// Check if an npm package name matches `^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$`.
#[must_use]
pub fn is_valid_npm_name(name: &str) -> bool {
    let seg_ok = |s: &str| {
        let b = s.as_bytes();
        !b.is_empty()
            && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
            && b.iter()
                .all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'~' | b'-'))
    };
    if let Some(rest) = name.strip_prefix('@') {
        let Some((scope, pkg)) = rest.split_once('/') else {
            return false;
        };
        seg_ok(scope) && seg_ok(pkg)
    } else {
        seg_ok(name)
    }
}

/// Build the record + approval payload for installing a registry-discovered MCP server.
#[must_use]
pub fn build_install_mcp_payload(p: &Value) -> Value {
    let id = p.get("id").and_then(Value::as_str).unwrap_or("");
    let repo_url = p["repo"]["url"].as_str().unwrap_or("");
    let mcp = &p["mcp"];
    let name = mcp.get("name").cloned().unwrap_or(Value::Null);
    let version = mcp.get("version").cloned().unwrap_or(Value::Null);
    let description = mcp.get("description").cloned().unwrap_or(Value::Null);
    let pkg = mcp.get("package").cloned().unwrap_or(Value::Null);
    let args = mcp.get("args").cloned().unwrap_or_else(|| json!([]));
    let warning = p.get("warning").and_then(Value::as_str).unwrap_or("");

    let manifest = json!({ "mcp": { "package": pkg, "version": version, "args": args } });
    let mcp_cfg = json!({ "package": pkg, "version": version, "args": args, "command": "", "env": {} });
    let record = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": repo_url,
        "commit": Value::Null,
        "directory": Value::Null,
        "enabled": true,
        "status": "enabled",
        "error": Value::Null,
        "capabilities": ["mcp"],
        "manifest": manifest,
        "mcp": mcp_cfg,
    });
    let info_for_user = json!({
        "id": id,
        "name": name,
        "version": version,
        "description": description,
        "repository": repo_url,
        "commit": Value::Null,
        "capabilities": ["mcp"],
        "manifest": manifest,
        "dependencies": {},
        "requiresDependencies": false,
        "mcp": mcp_cfg,
        "warning": warning,
    });
    json!({ "record": record, "infoForUser": info_for_user })
}

/// Plan marketplace selection during `acquire()` in `plugin-store.cjs`.
#[must_use]
pub fn plan_marketplace_pick(p: &Value) -> Value {
    let market = &p["market"];
    let want_plugin = p.get("wantPlugin").and_then(Value::as_str).unwrap_or("");
    let depth = usize::try_from(p.get("depth").and_then(Value::as_u64).unwrap_or(0)).unwrap_or(0);
    let sub = p.get("sub").and_then(Value::as_str).unwrap_or("");
    let plugins = market
        .get("plugins")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let market_name = market.get("name").and_then(Value::as_str).unwrap_or("");

    let name = if !want_plugin.is_empty() {
        want_plugin
    } else if plugins.len() == 1 {
        plugins[0].get("name").and_then(Value::as_str).unwrap_or("")
    } else {
        ""
    };
    if name.is_empty() {
        let choose: Vec<Value> = plugins
            .iter()
            .map(|pl| {
                let kind = pl["source"]["kind"].as_str().unwrap_or("");
                json!({
                    "name": pl["name"],
                    "description": pl["description"],
                    "version": pl["version"],
                    "category": pl["category"],
                    "ok": kind != "unsupported",
                    "why": pl["source"]["why"].as_str().unwrap_or(""),
                })
            })
            .collect();
        return json!({ "action": "choose", "choose": choose, "marketplace": market_name });
    }
    let Some(pick) = plugins
        .iter()
        .find(|pl| pl.get("name").and_then(Value::as_str) == Some(name))
    else {
        return json!({ "action": "error", "error": format!("The marketplace \"{market_name}\" has no plugin named \"{name}\".") });
    };
    let source_kind = pick["source"]["kind"].as_str().unwrap_or("");
    if source_kind == "unsupported" {
        let why = pick["source"]["why"].as_str().unwrap_or("");
        return json!({ "action": "error", "error": format!("\"{name}\" cannot be installed: {why}.") });
    }
    let extra = pick.get("entry").cloned().unwrap_or(Value::Null);
    let mut listed: Option<Vec<String>> = None;
    if extra.get("strict").and_then(Value::as_bool) == Some(false) {
        let mut paths = Vec::new();
        for k in ["skills", "commands", "agents"] {
            match extra.get(k) {
                Some(Value::String(s)) => paths.push(s.clone()),
                Some(Value::Array(arr)) => {
                    for v in arr {
                        if let Some(s) = v.as_str() {
                            paths.push(s.to_string());
                        }
                    }
                }
                _ => {}
            }
        }
        if !paths.is_empty() {
            listed = Some(paths);
        }
    }
    if source_kind == "github" {
        if depth > 0 {
            return json!({ "action": "error", "error": "A marketplace plugin that points at another marketplace is not followed." });
        }
        return json!({
            "action": "github",
            "identity": name,
            "extra": extra,
            "repo": pick["source"]["repo"].as_str().unwrap_or(""),
            "ref": pick["source"].get("ref").cloned().unwrap_or(Value::Null),
            "path": pick["source"]["path"].as_str().unwrap_or(""),
        });
    }
    let src_path = pick["source"]["path"].as_str().unwrap_or("");
    let next_sub = [sub, src_path]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    if !next_sub.is_empty() && !safe_relative(&next_sub) {
        return json!({ "action": "error", "error": "The plugin folder in the marketplace is not a safe path." });
    }
    json!({
        "action": "local",
        "identity": name,
        "extra": extra,
        "listed": listed,
        "sub": next_sub,
    })
}

/// Plan sparse-checkout fetch patterns and optional post-download pruning patterns.
#[must_use]
pub fn plan_sparse_fetch(p: &Value) -> Value {
    let sub = p.get("sub").and_then(Value::as_str).unwrap_or("");
    let pkg = p.get("pkg");
    let listed = p.get("listed").and_then(Value::as_array);
    let narrow: Option<Vec<String>> = pkg
        .filter(|v| v.is_object() && (v.get("zenith").is_some() || v.get("dsh").is_some()))
        .and_then(crate::inspect::package_patterns);
    let mut own = Vec::new();
    if let Some(arr) = listed {
        for item in arr {
            let Some(raw) = item.as_str() else { continue };
            let mut s = raw.trim();
            while let Some(rest) = s.strip_prefix("./") {
                s = rest.trim_start_matches('/');
            }
            let s = s.trim_end_matches('/');
            if !s.is_empty() && safe_relative(s) {
                let rel = if sub.is_empty() {
                    s.to_string()
                } else {
                    format!("{sub}/{s}")
                };
                own.push(crate::inspect::sparse_literal(&rel, false));
            }
        }
    }
    let patterns = if !own.is_empty() {
        own
    } else if let Some(ref n) = narrow {
        n.iter()
            .map(|l| if sub.is_empty() { l.clone() } else { format!("/{sub}{l}") })
            .collect()
    } else if !sub.is_empty() {
        vec![crate::inspect::sparse_literal(sub, true)]
    } else {
        vec!["/*".to_string()]
    };
    json!({ "patterns": patterns, "narrow": narrow })
}

#[cfg(test)]
mod store_plan_tests {
    use super::*;

    #[test]
    fn safe_plugin_id_and_npm_name() {
        assert!(is_safe_plugin_id("my-plugin-1"));
        assert!(!is_safe_plugin_id("../escape"));
        assert!(!is_safe_plugin_id("-bad"));
        assert!(is_valid_npm_name("@scope/pkg-name"));
        assert!(is_valid_npm_name("plain.pkg"));
        assert!(!is_valid_npm_name("BadName"));
    }

    #[test]
    fn marketplace_pick_handles_multi_and_local() {
        let market = json!({
            "name": "m",
            "plugins": [
                { "name": "a", "description": "d", "version": "1", "category": "c", "source": { "kind": "local", "path": "plugins/a" }, "entry": {} },
                { "name": "b", "description": "d2", "version": "1", "category": "c", "source": { "kind": "local", "path": "plugins/b" }, "entry": {} }
            ]
        });
        assert_eq!(plan_marketplace_pick(&json!({ "market": market, "wantPlugin": "", "depth": 0, "sub": "" }))["action"], json!("choose"));
        let local = plan_marketplace_pick(&json!({ "market": market, "wantPlugin": "a", "depth": 0, "sub": "" }));
        assert_eq!(local["action"], json!("local"));
        assert_eq!(local["sub"], json!("plugins/a"));
    }
}
