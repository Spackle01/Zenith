//! Bounded workspace directory map and stack brief generator matching `app/workspace-map.cjs`.

use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

pub const MAX_ENTRIES: usize = 600;
pub const SCAN_MS: u64 = 120;
pub const MAX_LINES: usize = 28;
pub const PER_LINE: usize = 9;
pub const MAX_CHARS: usize = 2200;

static IGNORE: LazyLock<BTreeSet<&'static str>> = LazyLock::new(|| {
    [
        ".git",
        "node_modules",
        ".hg",
        ".svn",
        "__pycache__",
        ".venv",
        "venv",
        ".cache",
        ".next",
        ".nuxt",
        ".turbo",
        ".parcel-cache",
        "coverage",
        "dist",
        "build",
        "out",
        "target",
        "Brains",
        ".zenith",
        ".idea",
        ".vscode",
    ]
    .into_iter()
    .collect()
});

fn is_priority_file(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.starts_with("readme")
        || low == "package.json"
        || low.starts_with("index.")
        || low.starts_with("main.")
        || low.starts_with("app.")
        || low == "agent.md"
        || low == "agents.md"
        || low == "zenith.md"
        || low.starts_with("pyproject")
        || low.starts_with("requirements")
        || low == "cargo.toml"
        || low == "go.mod"
        || low.starts_with("tsconfig")
}

fn read_small(path: &Path, max: usize) -> String {
    let Ok(mut f) = fs::File::open(path) else {
        return String::new();
    };
    let mut buf = vec![0u8; max];
    let Ok(n) = f.read(&mut buf) else {
        return String::new();
    };
    String::from_utf8_lossy(&buf[..n]).into_owned()
}

/// Concise project tech-stack and git branch brief.
pub fn project_brief(root: &Path) -> String {
    let mut parts = Vec::new();
    let head = read_small(&root.join(".git").join("HEAD"), 512);
    let branch = head
        .trim()
        .strip_prefix("ref: refs/heads/")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let pkg_raw = read_small(&root.join("package.json"), 32_768);
    if !pkg_raw.is_empty()
        && let Ok(pkg) = serde_json::from_str::<Value>(&pkg_raw)
    {
        let mut meta = Vec::new();
        if let Some(name) = pkg.get("name").and_then(Value::as_str) {
            let ver = pkg.get("version").and_then(Value::as_str).unwrap_or("");
            meta.push(if ver.is_empty() {
                name.to_string()
            } else {
                format!("{name}@{ver}")
            });
        }
        if let Some(br) = &branch {
            meta.push(format!("branch {br}"));
        }
        if let Some(main) = pkg.get("main").and_then(Value::as_str) {
            meta.push(format!("main: {main}"));
        }
        let mut deps = Vec::new();
        for sec in ["dependencies", "devDependencies"] {
            if let Some(obj) = pkg.get(sec).and_then(Value::as_object) {
                for k in obj.keys() {
                    if !k.starts_with("@types/") && deps.len() < 12 && !deps.contains(k) {
                        deps.push(k.clone());
                    }
                }
            }
        }
        if !deps.is_empty() {
            meta.push(format!("deps: {}", deps.join(", ")));
        }
        if let Some(scripts) = pkg.get("scripts").and_then(Value::as_object) {
            let s_keys: Vec<_> = scripts.keys().take(10).cloned().collect();
            if !s_keys.is_empty() {
                meta.push(format!("scripts: {}", s_keys.join(", ")));
            }
        }
        if !meta.is_empty() {
            parts.push(format!("Project (package.json): {}", meta.join(" · ")));
        }
    } else {
        let cargo = read_small(&root.join("Cargo.toml"), 8192);
        let py = if cargo.is_empty() {
            read_small(&root.join("pyproject.toml"), 8192)
        } else {
            String::new()
        };
        let gomod = if cargo.is_empty() && py.is_empty() {
            read_small(&root.join("go.mod"), 4096)
        } else {
            String::new()
        };
        let br_suffix = branch
            .as_deref()
            .map_or(String::new(), |b| format!(" · branch {b}"));
        if !py.is_empty() {
            let name = extract_toml_name(&py).unwrap_or_else(|| {
                root.file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
            });
            parts.push(format!("Project (pyproject.toml): {name}{br_suffix}"));
        } else if !cargo.is_empty() {
            let name = extract_toml_name(&cargo).unwrap_or_else(|| {
                root.file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
            });
            parts.push(format!("Project (Cargo.toml): {name}{br_suffix}"));
        } else if !gomod.is_empty() {
            let module = gomod
                .lines()
                .find_map(|l| l.trim().strip_prefix("module ").map(str::trim))
                .unwrap_or("module");
            parts.push(format!("Project (go.mod): {module}{br_suffix}"));
        } else if let Some(b) = branch {
            parts.push(format!("Git branch: {b}"));
        }
    }
    parts.join("\n")
}

fn extract_toml_name(text: &str) -> Option<String> {
    text.lines().find_map(|l| {
        let trimmed = l.trim();
        let rest = trimmed.strip_prefix("name")?;
        let eq = rest.trim_start().strip_prefix('=')?;
        let val = eq.trim().strip_prefix('"')?.split('"').next()?;
        (!val.is_empty()).then(|| val.to_string())
    })
}

#[allow(clippy::too_many_arguments)]
fn visit_dir(
    dir: &Path,
    rel: &str,
    depth: usize,
    start: Instant,
    budget: Duration,
    seen: &mut usize,
    cut: &mut bool,
    lines: &mut Vec<String>,
) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    for ent in rd.flatten() {
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        let name = ent.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if !IGNORE.contains(name.as_str()) && !name.starts_with('.') {
                dirs.push(format!("{name}/"));
            }
        } else {
            files.push(name);
        }
    }
    files.sort_by(|a, b| {
        is_priority_file(b)
            .cmp(&is_priority_file(a))
            .then_with(|| a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase()))
    });
    dirs.sort();
    *seen += files.len() + dirs.len();

    let all: Vec<String> = files.into_iter().chain(dirs.iter().cloned()).collect();
    if all.is_empty() {
        return;
    }
    let shown: Vec<String> = all.iter().take(PER_LINE).cloned().collect();
    let rest = all.len().saturating_sub(shown.len());
    let pfx = if rel.is_empty() {
        String::new()
    } else {
        format!("{rel}/ — ")
    };
    let suffix = if rest > 0 {
        format!(", … (+{rest})")
    } else {
        String::new()
    };
    lines.push(format!("{pfx}{}{suffix}", shown.join(", ")));

    if depth >= 2 {
        return;
    }
    for d in dirs {
        if lines.len() >= MAX_LINES || *seen > MAX_ENTRIES || start.elapsed() > budget {
            *cut = true;
            return;
        }
        let raw = d.trim_end_matches('/');
        let sub = dir.join(raw);
        let sub_rel = if rel.is_empty() {
            raw.to_string()
        } else {
            format!("{rel}/{raw}")
        };
        visit_dir(&sub, &sub_rel, depth + 1, start, budget, seen, cut, lines);
    }
}

/// Build depth-2 bounded folder map of `root`.
pub fn workspace_map(root: &Path) -> String {
    if !root.is_dir() {
        return String::new();
    }
    let start = Instant::now();
    let budget = Duration::from_millis(SCAN_MS);
    let mut seen = 0usize;
    let mut cut = false;
    let mut lines = Vec::new();
    visit_dir(root, "", 0, start, budget, &mut seen, &mut cut, &mut lines);
    if lines.is_empty() {
        return "The workspace has no files yet.".to_string();
    }
    let mut text = lines.join("\n");
    if text.chars().count() > MAX_CHARS {
        let sliced: String = text.chars().take(MAX_CHARS).collect();
        text = match sliced.rfind('\n') {
            Some(pos) => sliced[..pos].to_string(),
            None => sliced,
        };
        cut = true;
    }
    if cut {
        text.push_str("\n… (more not shown; list or glob finds the rest)");
    }
    text
}
