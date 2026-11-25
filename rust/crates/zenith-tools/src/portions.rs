//! Item-portioning logic for bulk jobs matching `app/portions.cjs`:
//! path normalization, `{dir}/{stem}.{ext}` output template expansion & checking,
//! workspace status scan, balanced portion splitting, clamping, and worker brief builder.

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

pub const MAX_ITEMS: usize = 20_000;
pub const MIN_PER: usize = 1;
pub const MAX_PER: usize = 40;
pub const DEFAULT_PER: usize = 20;

static TEMPLATE_VAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{(?:stem|name|path)\}").expect("tpl var regex"));
static PARENT_SEG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(^|[\\/])\.\.([\\/]|$)").expect("parent seg regex"));
static GLOB_CHAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[*?\[{]").expect("glob char regex"));
static SKIP_FILE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:\.|thumbs\.db$|desktop\.ini$)").expect("skip file regex"));

#[must_use]
pub fn slash_path(p: &str) -> String {
    let s = p.replace('\\', "/");
    let no_dot = s.strip_prefix("./").unwrap_or(&s);
    no_dot.trim_end_matches('/').to_string()
}

fn is_skip_dir(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name,
            ".git" | "node_modules" | "dist" | ".zenith" | "__pycache__"
        )
}

fn lexical_abs(root: &Path, rel: &str) -> PathBuf {
    let mut out = if Path::new(rel).is_absolute() {
        PathBuf::new()
    } else {
        root.to_path_buf()
    };
    for comp in Path::new(rel).components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            c => out.push(c.as_os_str()),
        }
    }
    out
}

fn is_inside(root_abs: &Path, abs: &Path) -> bool {
    let a = abs.to_string_lossy().to_ascii_lowercase();
    let r = root_abs.to_string_lossy().to_ascii_lowercase();
    a == r || a.starts_with(&format!("{r}{}", std::path::MAIN_SEPARATOR))
}

fn natural_key(s: &str) -> Vec<(bool, u64, String)> {
    let mut out = Vec::new();
    let mut chars = s.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_ascii_digit() {
            let mut num = 0u64;
            while let Some(&d) = chars.peek() {
                if !d.is_ascii_digit() {
                    break;
                }
                num = num.saturating_mul(10).saturating_add(u64::from(d as u8 - b'0'));
                chars.next();
            }
            out.push((true, num, String::new()));
        } else {
            let mut text = String::new();
            while let Some(&ch) = chars.peek() {
                if ch.is_ascii_digit() {
                    break;
                }
                text.push(ch);
                chars.next();
            }
            out.push((false, 0, text.to_ascii_lowercase()));
        }
    }
    out
}

fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    natural_key(a)
        .cmp(&natural_key(b))
        .then_with(|| a.cmp(b))
}

fn build_glob_matcher(pattern: &str) -> Option<GlobSet> {
    let glob = GlobBuilder::new(pattern)
        .literal_separator(true)
        .case_insensitive(cfg!(windows))
        .build()
        .ok()?;
    let mut builder = GlobSetBuilder::new();
    builder.add(glob);
    builder.build().ok()
}

fn walk_files(
    dir: &Path,
    root_abs: &Path,
    found: &mut BTreeSet<String>,
    truncated: &mut bool,
    filter: Option<&GlobSet>,
) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if ft.is_dir() {
            if !is_skip_dir(&name) {
                walk_files(&path, root_abs, found, truncated, filter);
            }
        } else if ft.is_file()
            && !SKIP_FILE_RE.is_match(&name)
            && let Ok(rel) = path.strip_prefix(root_abs)
        {
            let rel_s = slash_path(&rel.to_string_lossy());
            if filter.is_none_or(|matcher| matcher.is_match(&rel_s)) {
                if found.len() >= MAX_ITEMS {
                    *truncated = true;
                } else {
                    found.insert(rel_s);
                }
            }
        }
    }
}

#[must_use]
pub fn expand(root: &str, patterns: &[String]) -> Value {
    let root_abs = lexical_abs(Path::new(root), ".");
    let mut found = BTreeSet::new();
    let mut missing = Vec::new();
    let mut outside = Vec::new();
    let mut truncated = false;

    for raw in patterns
        .iter()
        .map(|s| slash_path(s.trim()))
        .filter(|s| !s.is_empty())
    {
        let start = found.len();
        let raw_path = Path::new(&raw);
        let outside_check = if raw_path.is_absolute() {
            !is_inside(&root_abs, &lexical_abs(&root_abs, &raw))
        } else {
            PARENT_SEG_RE.is_match(&raw)
        };
        if outside_check {
            outside.push(raw);
            continue;
        }
        if GLOB_CHAR_RE.is_match(&raw) {
            let segs: Vec<&str> = raw.split('/').collect();
            let at = segs.iter().position(|s| GLOB_CHAR_RE.is_match(s)).unwrap_or(0);
            let base_rel = if at == 0 { ".".to_string() } else { segs[..at].join("/") };
            let base = lexical_abs(&root_abs, &base_rel);
            if let Some(matcher) = build_glob_matcher(&raw) {
                walk_files(&base, &root_abs, &mut found, &mut truncated, Some(&matcher));
            }
        } else {
            let abs = lexical_abs(&root_abs, &raw);
            if let Ok(meta) = fs::metadata(&abs) {
                if meta.is_dir() {
                    walk_files(&abs, &root_abs, &mut found, &mut truncated, None);
                } else if meta.is_file()
                    && let Ok(rel) = abs.strip_prefix(&root_abs)
                {
                    if found.len() >= MAX_ITEMS {
                        truncated = true;
                    } else {
                        found.insert(slash_path(&rel.to_string_lossy()));
                    }
                }
            }
        }
        if found.len() == start {
            missing.push(raw);
        }
    }

    let mut items: Vec<String> = found.into_iter().collect();
    items.sort_by(|a, b| natural_cmp(a, b));
    json!({
        "items": items,
        "missing": missing,
        "outside": outside,
        "truncated": truncated,
    })
}

#[must_use]
pub fn output_for(item: &str, template: &str) -> String {
    let p = slash_path(item);
    let (dir, name) = match p.rsplit_once('/') {
        Some((d, n)) => (d, n),
        None => ("", p.as_str()),
    };
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, e),
        _ => (name, ""),
    };
    let out = template
        .replace("{dir}", dir)
        .replace("{stem}", stem)
        .replace("{name}", name)
        .replace("{ext}", ext)
        .replace("{path}", &p);
    slash_path(&out).trim_start_matches('/').to_string()
}

#[must_use]
pub fn check_template(template: &str) -> Value {
    let t = template.trim();
    if t.is_empty() {
        return json!({ "ok": true, "template": "" });
    }
    if !TEMPLATE_VAR_RE.is_match(t) {
        return json!({
            "ok": false,
            "error": "output must hold {stem}, {name} or {path}, or every item would get the same file (for example \"{dir}/{stem}.txt\")."
        });
    }
    if PARENT_SEG_RE.is_match(t) || t.starts_with('/') || Path::new(t).is_absolute() {
        return json!({
            "ok": false,
            "error": "output must stay inside the workspace: no \"..\" and no absolute path."
        });
    }
    json!({ "ok": true, "template": slash_path(t) })
}

#[must_use]
pub fn status(root: &str, items: &[String], template: &str) -> Value {
    if template.is_empty() {
        return json!({ "todo": items, "done": Vec::<String>::new() });
    }
    let root_abs = lexical_abs(Path::new(root), ".");
    let mut todo = Vec::new();
    let mut done = Vec::new();
    for it in items {
        let abs = lexical_abs(&root_abs, &output_for(it, template));
        let ok = is_inside(&root_abs, &abs) && fs::metadata(&abs).is_ok_and(|m| m.len() > 0);
        if ok {
            done.push(it.clone());
        } else {
            todo.push(it.clone());
        }
    }
    json!({ "todo": todo, "done": done })
}

#[must_use]
pub fn split(list: &[Value], per: usize) -> Vec<Vec<Value>> {
    let n = list.len();
    if n == 0 {
        return Vec::new();
    }
    let step = per.max(MIN_PER);
    let k = n.div_ceil(step).max(1);
    let mut out = Vec::with_capacity(k);
    let mut at = 0;
    for i in 0..k {
        let size = (n / k) + usize::from(i < n % k);
        if size > 0 {
            out.push(list[at..at + size].to_vec());
            at += size;
        }
    }
    out
}

#[must_use]
pub fn clamp_per(v: Option<f64>) -> usize {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let rounded = v
        .filter(|x| x.is_finite())
        .map_or(DEFAULT_PER, |x| x.round().max(0.0) as usize);
    let base = if rounded == 0 { DEFAULT_PER } else { rounded };
    base.clamp(MIN_PER, MAX_PER)
}

#[must_use]
pub fn brief(task: &str, items: &[String], n: usize, of: usize, output: &str, goal: &str) -> String {
    let noun = if items.len() == 1 { "item" } else { "items" };
    let mut lines = vec![format!("# Your portion: {n} of {of} ({} {noun})", items.len())];
    if !goal.is_empty() {
        lines.push(String::new());
        lines.push(format!("The job: {goal}"));
    }
    lines.push(String::new());
    lines.push("What to do with each item:".to_string());
    lines.push(task.trim().to_string());
    lines.push(String::new());
    let out_clause = if output.is_empty() {
        String::new()
    } else {
        format!("write its output ({output}), ")
    };
    lines.push(format!(
        "How to work: take the items in the order below. For each one do the work, {out_clause}and go to the next. One item at a time, each on its own: what you learn from one is not a rule for the others. Do the work yourself, item by item; do not write scripts, measure, count or build a tool, list or system to do it for you. Follow the files the task names and do not change them. An item you cannot do (a picture that will not open, a refusal, a missing file): skip it, name it in your report with the reason, and never write an output you did not earn."
    ));
    lines.push(String::new());
    lines.push(format!(
        "When you are done, report in a few lines and nothing else: \"done X of {}\", then one line \"SKIPPED <item> - <reason>\" for each item you did not finish.",
        items.len()
    ));
    lines.push(String::new());
    lines.push("Your items:".to_string());
    for it in items {
        lines.push(format!("- {it}"));
    }
    lines.join("\n")
}
