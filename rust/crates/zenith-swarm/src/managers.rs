//! Manager Studio state, layout sections, ComfyUI-style node environment compiler,
//! and skill-doc adapter matching `app/managers.cjs`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;
use zenith_core::fsutil::write_atomic;
use zenith_core::textutil::decode_text;
use zenith_knowledge::library::{
    EFFORTS, LEVELS, PHASES, PresetDoc, SkillDoc, delete_preset, known_ids, load_presets,
    load_skills_with_extras, save_preset, save_skill,
};

const ENV_MARKER: &str = "\n\n<!-- zenith:env -->\n";
const SUBSKILL_MARKER: &str = "\n\n<!-- zenith:subskills -->\n";

#[derive(Debug, Clone)]
pub struct ManagerPaths<'a> {
    pub ext_dir: &'a Path,
    pub builtin_presets: &'a Path,
    pub builtin_skills: &'a Path,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub id: String,
    pub title: String,
    pub collapsed: bool,
    pub custom: bool,
    pub items: Vec<String>,
}

fn default_sections() -> [(&'static str, &'static str, &'static [&'static str]); 5] {
    [
        (
            "sec-concept",
            "Concept & Research",
            &["concept", "research"],
        ),
        ("sec-design", "Design & Writing", &["design"]),
        ("sec-build", "Build & Architecture", &["build", "compose"]),
        ("sec-review", "Quality & Review", &["review"]),
        ("sec-custom", "Custom Managers", &[]),
    ]
}

fn valid_id(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 40
        && b[0].is_ascii_alphanumeric()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn uid(prefix: &str) -> String {
    let short = &Uuid::new_v4().simple().to_string()[..6];
    format!("{prefix}-{short}")
}

fn presets_dir(p: &ManagerPaths<'_>) -> PathBuf {
    p.ext_dir.join("presets")
}

fn skills_dir(p: &ManagerPaths<'_>) -> PathBuf {
    p.ext_dir.join("skills")
}

fn state_dir(p: &ManagerPaths<'_>) -> PathBuf {
    p.ext_dir.join("managers")
}

fn layout_file(p: &ManagerPaths<'_>) -> PathBuf {
    state_dir(p).join("layout.json")
}

fn graph_file(p: &ManagerPaths<'_>, id: &str) -> Option<PathBuf> {
    valid_id(id).then(|| state_dir(p).join("graphs").join(format!("{id}.json")))
}

fn is_built_in(p: &ManagerPaths<'_>, id: &str) -> bool {
    p.builtin_presets.join(format!("{id}.md")).exists()
}

fn strip_env_section(body: &str) -> String {
    match body.find(ENV_MARKER) {
        Some(idx) => body[..idx].trim().to_string(),
        None => body.trim().to_string(),
    }
}

fn strip_subskill_section(body: &str) -> String {
    if let Some(idx) = body.find(SUBSKILL_MARKER) {
        return body[..idx].trim().to_string();
    }
    if let Some(idx) = body.find("\n\n## Sub-Skills (read matching sub-skill when needed)") {
        return body[..idx].trim().to_string();
    }
    body.trim().to_string()
}

fn slugify(name: &str, taken: &BTreeSet<String>) -> String {
    let mut base = String::new();
    let mut prev_dash = true;
    for ch in name.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            base.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            base.push('-');
            prev_dash = true;
        }
        if base.len() >= 32 {
            break;
        }
    }
    let clean = base.trim_matches('-');
    let head = if clean.is_empty() || !clean.as_bytes()[0].is_ascii_alphanumeric() {
        "manager"
    } else {
        clean
    };
    if !taken.contains(head) {
        return head.to_string();
    }
    let stem: String = head.chars().take(35).collect();
    for i in 2..1000 {
        let cand = format!("{stem}-{i}");
        if !taken.contains(&cand) {
            return cand;
        }
    }
    format!("{stem}-{}", &Uuid::new_v4().simple().to_string()[..6])
}

fn load_all(
    p: &ManagerPaths<'_>,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> (Vec<SkillDoc>, Vec<PresetDoc>) {
    let ext_sk = skills_dir(p);
    let ext_pr = presets_dir(p);
    let skills = load_skills_with_extras(p.builtin_skills, Some(&ext_sk), extra_skills);
    let presets = load_presets(p.builtin_presets, Some(&ext_pr), &skills, extra_presets);
    (skills, presets)
}

fn default_section_for(paths: &ManagerPaths<'_>, p: &PresetDoc) -> &'static str {
    if p.source == "extension" && !is_built_in(paths, &p.id) {
        return "sec-custom";
    }
    for (id, _title, phases) in default_sections() {
        if phases.contains(&p.phase.as_str()) {
            return id;
        }
    }
    "sec-build"
}

fn read_json_file(file: &Path) -> Option<Value> {
    let raw = fs::read_to_string(file).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_json_atomic(file: &Path, data: &Value) -> bool {
    if let Some(parent) = file.parent()
        && fs::create_dir_all(parent).is_err()
    {
        return false;
    }
    let serialized = serde_json::to_string_pretty(data).unwrap_or_default();
    write_atomic(file, serialized.as_bytes()).is_ok()
}

/// Inspect a file or directory path for preview metadata.
pub fn inspect_path(raw_path: &str) -> Value {
    let cleaned = raw_path.trim().trim_matches(|c| c == '"' || c == '\'');
    if cleaned.is_empty() {
        return json!({ "ok": false, "error": "Empty path." });
    }
    let p = Path::new(cleaned);
    let resolved = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let Ok(st) = fs::metadata(&resolved) else {
        return json!({ "ok": false, "error": format!("Path does not exist: {cleaned}") });
    };
    let disp_path = resolved
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string();
    let name = Path::new(&disp_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&disp_path)
        .to_string();
    if st.is_dir() {
        let mut entries = Vec::new();
        if let Ok(rd) = fs::read_dir(&resolved) {
            for ent in rd.flatten() {
                let n = ent.file_name().to_string_lossy().into_owned();
                if n.starts_with('.') {
                    continue;
                }
                let is_d = ent.file_type().is_ok_and(|ft| ft.is_dir());
                entries.push(if is_d { format!("{n}/") } else { n });
                if entries.len() >= 30 {
                    break;
                }
            }
        }
        return json!({
            "ok": true,
            "path": disp_path,
            "name": name,
            "isDir": true,
            "size": entries.len(),
            "preview": entries.join("\n"),
        });
    }
    if !st.is_file() {
        return json!({ "ok": false, "error": "Not a file or folder." });
    }
    let preview = match fs::read(&resolved) {
        Ok(bytes) => {
            let slice = &bytes[..bytes.len().min(4096)];
            decode_text(slice).unwrap_or_else(|| format!("[binary file, {} bytes]", st.len()))
        }
        Err(_) => String::new(),
    };
    json!({
        "ok": true,
        "path": disp_path,
        "name": name,
        "isDir": false,
        "size": st.len(),
        "preview": preview,
    })
}

/// Create a managed file under `<ext_dir>/files/<managerId>/` cleanly.
pub fn create_file(paths: &ManagerPaths<'_>, opts: &Value) -> Value {
    let mgr_raw = opts
        .get("managerId")
        .and_then(Value::as_str)
        .unwrap_or("shared")
        .trim()
        .to_ascii_lowercase();
    let mut mgr_clean = String::new();
    let mut prev_d = true;
    for c in mgr_raw.chars() {
        if c.is_ascii_alphanumeric() || c == '-' {
            mgr_clean.push(c);
            prev_d = false;
        } else if !prev_d {
            mgr_clean.push('-');
            prev_d = true;
        }
    }
    let mgr_id = mgr_clean.trim_matches('-');
    let mgr_final = if mgr_id.is_empty() { "shared" } else { mgr_id };

    let raw_name = opts
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let base_name = Path::new(raw_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .chars()
        .map(|c| {
            if "<>:\"/\\|?*".contains(c) || (c as u32) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect::<String>();
    let safe_name = if base_name.is_empty() || base_name == "." || base_name == ".." {
        "notes.md"
    } else {
        base_name.as_str()
    };
    let dir = paths.ext_dir.join("files").join(mgr_final);
    if fs::create_dir_all(&dir).is_err() {
        return json!({ "ok": false, "error": "Could not create manager files folder." });
    }
    let mut target = dir.join(safe_name);
    let overwrite = opts
        .get("overwrite")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if target.exists() && !overwrite {
        let p = Path::new(safe_name);
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| format!(".{s}"))
            .unwrap_or_default();
        let stem = safe_name.strip_suffix(&ext).unwrap_or(safe_name);
        let stem_clean = if stem.is_empty() { "file" } else { stem };
        let mut i = 2usize;
        while dir.join(format!("{stem_clean}-{i}{ext}")).exists() && i < 200 {
            i += 1;
        }
        target = dir.join(format!("{stem_clean}-{i}{ext}"));
    }
    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("notes");
    let body = opts
        .get("content")
        .and_then(Value::as_str)
        .map_or_else(|| format!("# {stem}\n\n"), str::to_string);
    if write_atomic(&target, body.as_bytes()).is_err() {
        return json!({ "ok": false, "error": "Could not write file." });
    }
    inspect_path(&target.to_string_lossy())
}

/// Read persisted section layout merged cleanly with available presets.
pub fn read_layout(paths: &ManagerPaths<'_>, presets: &[PresetDoc]) -> Vec<Section> {
    let by_id: BTreeMap<&str, &PresetDoc> = presets.iter().map(|p| (p.id.as_str(), p)).collect();
    let raw = read_json_file(&layout_file(paths));
    let defs = default_sections();
    let mut sections: Vec<Section> = Vec::new();
    let mut seen_sec = BTreeSet::new();
    let mut placed = BTreeSet::new();

    if let Some(arr) = raw
        .as_ref()
        .and_then(|v| v.get("sections"))
        .and_then(Value::as_array)
    {
        for s in arr {
            let Some(sid_raw) = s
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|x| !x.is_empty())
            else {
                continue;
            };
            if !seen_sec.insert(sid_raw.to_string()) {
                continue;
            }
            let mut items = Vec::new();
            if let Some(item_arr) = s.get("items").and_then(Value::as_array) {
                for idv in item_arr {
                    let k = idv.as_str().unwrap_or("").trim().to_ascii_lowercase();
                    if by_id.contains_key(k.as_str()) && placed.insert(k.clone()) {
                        items.push(k);
                    }
                }
            }
            let title_raw = s
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Section")
                .trim();
            let title: String = if title_raw.is_empty() {
                "Section".to_string()
            } else {
                title_raw.chars().take(60).collect()
            };
            let is_default = defs.iter().any(|(d, _, _)| *d == sid_raw);
            let custom = s.get("custom").and_then(Value::as_bool).unwrap_or(true) && !is_default;
            sections.push(Section {
                id: sid_raw.chars().take(60).collect(),
                title,
                collapsed: s.get("collapsed").and_then(Value::as_bool).unwrap_or(false),
                custom,
                items,
            });
        }
    }

    for (did, dtitle, _) in defs {
        if seen_sec.insert(did.to_string()) {
            sections.push(Section {
                id: did.to_string(),
                title: dtitle.to_string(),
                collapsed: false,
                custom: false,
                items: Vec::new(),
            });
        }
    }

    for p in presets {
        if placed.contains(&p.id) {
            continue;
        }
        let sec_id = default_section_for(paths, p);
        if let Some(sec) = sections.iter_mut().find(|s| s.id == sec_id) {
            sec.items.push(p.id.clone());
        } else if let Some(last) = sections.last_mut() {
            last.items.push(p.id.clone());
        }
        placed.insert(p.id.clone());
    }

    sections
}

fn save_layout(
    paths: &ManagerPaths<'_>,
    sections: &[Section],
    presets: &[PresetDoc],
) -> Vec<Section> {
    let clean: Vec<Section> = sections
        .iter()
        .map(|s| {
            let mut seen = BTreeSet::new();
            let items: Vec<String> = s
                .items
                .iter()
                .map(|x| x.trim().to_ascii_lowercase())
                .filter(|x| valid_id(x) && seen.insert(x.clone()))
                .collect();
            let t = s.title.trim();
            Section {
                id: s.id.chars().take(60).collect(),
                title: if t.is_empty() {
                    "Section".to_string()
                } else {
                    t.chars().take(60).collect()
                },
                collapsed: s.collapsed,
                custom: s.custom,
                items,
            }
        })
        .collect();
    let _ = write_json_atomic(&layout_file(paths), &json!({ "sections": clean }));
    read_layout(paths, presets)
}

/// Build default `ComfyUI` node environment graph for one manager preset.
pub fn build_default_graph(preset: &PresetDoc, skills: &[SkillDoc]) -> Value {
    let sk_map: BTreeMap<&str, &SkillDoc> = skills.iter().map(|s| (s.id.as_str(), s)).collect();
    let hub_id = "n-hub";
    let sys_id = "n-prompt";

    let mut nodes = vec![
        json!({
            "id": hub_id,
            "type": "manager",
            "x": 780,
            "y": 160,
            "title": if preset.title.is_empty() { &preset.id } else { &preset.title },
            "use": preset.use_for,
            "phase": preset.phase,
            "level": preset.level,
            "effort": preset.effort,
            "minutes": preset.minutes,
            "delegate": preset.delegate,
            "architect": preset.architect,
            "early": preset.early,
            "reopen": preset.reopen,
            "tests": preset.tests,
            "coach": preset.coach,
            "alone": preset.alone,
            "beside": preset.beside,
        }),
        json!({
            "id": sys_id,
            "type": "prompt",
            "x": 60,
            "y": 90,
            "title": "System Prompt",
            "text": strip_env_section(&preset.body),
        }),
    ];

    let mut edges = vec![json!({
        "id": uid("e"),
        "from": sys_id,
        "fromPort": "out",
        "to": hub_id,
        "toPort": "prompt",
    })];

    let mut spaces = vec![json!({
        "id": "sp-prompt",
        "title": "Instructions",
        "x": 36,
        "y": 42,
        "w": 332,
        "h": 318,
    })];

    let extra_worker: Vec<&String> = preset
        .worker_skills
        .iter()
        .filter(|s| !preset.skills.contains(s))
        .collect();
    let total = preset.skills.len() + extra_worker.len();
    if total > 0 {
        spaces.push(json!({
            "id": "sp-skills",
            "title": "Skills",
            "x": 410,
            "y": 42,
            "w": 296,
            "h": (total * 102 + 64).max(190),
        }));
    }

    let mut sy = 88usize;
    for (prefix, port, list) in [
        ("n-sk", "skills", preset.skills.iter().collect::<Vec<_>>()),
        ("n-wsk", "worker_skills", extra_worker),
    ] {
        for sid in list {
            let nid = uid(prefix);
            let sk = sk_map.get(sid.as_str()).copied();
            nodes.push(json!({
                "id": nid,
                "type": "skill",
                "x": 432,
                "y": sy,
                "skillId": sid,
                "title": sk.map_or(sid.as_str(), |k| k.title.as_str()),
                "use": sk.map_or("", |k| k.use_for.as_str()),
                "text": sk.map_or("", |k| k.body.as_str()),
            }));
            edges.push(json!({
                "id": uid("e"),
                "from": nid,
                "fromPort": "out",
                "to": hub_id,
                "toPort": port,
            }));
            sy += 102;
        }
    }

    json!({
        "id": preset.id,
        "pan": { "x": 0, "y": 0, "k": 1 },
        "spaces": spaces,
        "nodes": nodes,
        "edges": edges,
    })
}

/// Retrieve manager graph + preset cleanly.
pub fn get_graph(
    paths: &ManagerPaths<'_>,
    id: &str,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Option<Value> {
    let clean_id = id.trim().to_ascii_lowercase();
    let (skills, presets) = load_all(paths, extra_skills, extra_presets);
    let preset = presets.into_iter().find(|p| p.id == clean_id)?;
    if let Some(gf) = graph_file(paths, &clean_id)
        && let Some(saved) = read_json_file(&gf)
        && saved
            .get("nodes")
            .and_then(Value::as_array)
            .is_some_and(|arr| {
                arr.iter()
                    .any(|n| n.get("type").and_then(Value::as_str) == Some("manager"))
            })
    {
        return Some(json!({ "graph": saved, "hasSavedGraph": true, "preset": preset }));
    }
    let def = build_default_graph(&preset, &skills);
    Some(json!({ "graph": def, "hasSavedGraph": false, "preset": preset }))
}

fn round_i64(v: Option<&Value>, dflt: i64) -> i64 {
    v.and_then(|x| {
        x.as_i64().or_else(|| {
            x.as_f64()
                .filter(|f| f.is_finite())
                .and_then(|f| format!("{:.0}", f.round()).parse::<i64>().ok())
        })
    })
    .unwrap_or(dflt)
}

/// Normalize graph pan, spaces, nodes (manager/prompt/skill/subskill/file/folder), and edges.
#[allow(clippy::too_many_lines)]
pub fn normalize_graph(id: &str, raw: &Value) -> Value {
    let obj = raw.as_object();
    let pan = match obj.and_then(|o| o.get("pan")).and_then(Value::as_object) {
        Some(po) => json!({
            "x": po.get("x").and_then(Value::as_f64).filter(|f| f.is_finite()).unwrap_or(0.0),
            "y": po.get("y").and_then(Value::as_f64).filter(|f| f.is_finite()).unwrap_or(0.0),
            "k": po.get("k").and_then(Value::as_f64).filter(|f| f.is_finite() && *f != 0.0).unwrap_or(1.0).clamp(0.3, 2.0),
        }),
        None => json!({ "x": 0, "y": 0, "k": 1 }),
    };

    let spaces: Vec<Value> = obj
        .and_then(|o| o.get("spaces"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(40)
                .map(|s| {
                    let so = s.as_object();
                    let sid = so
                        .and_then(|m| m.get("id"))
                        .and_then(Value::as_str)
                        .filter(|st| !st.is_empty())
                        .map_or_else(|| uid("sp"), |st| st.chars().take(50).collect());
                    let title: String = so
                        .and_then(|m| m.get("title"))
                        .and_then(Value::as_str)
                        .unwrap_or("Space")
                        .chars()
                        .take(80)
                        .collect();
                    json!({
                        "id": sid,
                        "title": title,
                        "x": round_i64(so.and_then(|m| m.get("x")), 0),
                        "y": round_i64(so.and_then(|m| m.get("y")), 0),
                        "w": round_i64(so.and_then(|m| m.get("w")), 320).max(160),
                        "h": round_i64(so.and_then(|m| m.get("h")), 240).max(120),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut nodes: Vec<Value> = Vec::new();
    let mut node_ids = BTreeSet::new();
    if let Some(arr) = obj.and_then(|o| o.get("nodes")).and_then(Value::as_array) {
        for n in arr.iter().take(80) {
            let Some(no) = n.as_object() else {
                continue;
            };
            let raw_type = no.get("type").and_then(Value::as_str).unwrap_or("prompt");
            let typ = if matches!(
                raw_type,
                "manager" | "prompt" | "skill" | "subskill" | "file" | "folder"
            ) {
                raw_type
            } else {
                "prompt"
            };
            let nid: String = no
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map_or_else(|| uid("n"), |s| s.chars().take(50).collect());
            node_ids.insert(nid.clone());
            let mut base = Map::new();
            base.insert("id".to_string(), json!(nid));
            base.insert("type".to_string(), json!(typ));
            base.insert("x".to_string(), json!(round_i64(no.get("x"), 0)));
            base.insert("y".to_string(), json!(round_i64(no.get("y"), 0)));
            let w = round_i64(no.get("w"), 0);
            if w > 0 {
                base.insert("w".to_string(), json!(w.clamp(190, 760)));
            }
            let h = round_i64(no.get("h"), 0);
            if h > 0 {
                base.insert("h".to_string(), json!(h.clamp(90, 960)));
            }
            match typ {
                "manager" => {
                    let phase = no
                        .get("phase")
                        .and_then(Value::as_str)
                        .filter(|s| PHASES.contains(s))
                        .unwrap_or("build");
                    let level = no
                        .get("level")
                        .and_then(Value::as_str)
                        .filter(|s| LEVELS.contains(s))
                        .unwrap_or("medium");
                    let effort = no
                        .get("effort")
                        .and_then(Value::as_str)
                        .filter(|s| EFFORTS.contains(s))
                        .unwrap_or("medium");
                    let mins = round_i64(no.get("minutes"), 6);
                    let minutes = if mins > 0 && mins <= 120 { mins } else { 6 };
                    base.insert(
                        "title".to_string(),
                        json!(
                            no.get("title")
                                .and_then(Value::as_str)
                                .unwrap_or(id)
                                .chars()
                                .take(80)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "use".to_string(),
                        json!(
                            no.get("use")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(320)
                                .collect::<String>()
                        ),
                    );
                    base.insert("phase".to_string(), json!(phase));
                    base.insert("level".to_string(), json!(level));
                    base.insert("effort".to_string(), json!(effort));
                    base.insert("minutes".to_string(), json!(minutes));
                    base.insert(
                        "delegate".to_string(),
                        json!(no.get("delegate").and_then(Value::as_bool).unwrap_or(true)),
                    );
                    for k in [
                        "architect",
                        "early",
                        "reopen",
                        "tests",
                        "coach",
                        "alone",
                        "beside",
                    ] {
                        base.insert(
                            k.to_string(),
                            json!(no.get(k).and_then(Value::as_bool).unwrap_or(false)),
                        );
                    }
                }
                "prompt" => {
                    base.insert(
                        "title".to_string(),
                        json!(
                            no.get("title")
                                .and_then(Value::as_str)
                                .unwrap_or("System Prompt")
                                .chars()
                                .take(80)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "text".to_string(),
                        json!(
                            no.get("text")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(10_000)
                                .collect::<String>()
                        ),
                    );
                }
                "skill" | "subskill" => {
                    let fallback_t = if typ == "subskill" {
                        "Sub Skill"
                    } else {
                        "Skill"
                    };
                    base.insert(
                        "skillId".to_string(),
                        json!(
                            no.get("skillId")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_ascii_lowercase()
                                .chars()
                                .take(40)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "title".to_string(),
                        json!(
                            no.get("title")
                                .and_then(Value::as_str)
                                .unwrap_or(fallback_t)
                                .chars()
                                .take(80)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "use".to_string(),
                        json!(
                            no.get("use")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(280)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "text".to_string(),
                        json!(
                            no.get("text")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(24_000)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "dirty".to_string(),
                        json!(no.get("dirty").and_then(Value::as_bool).unwrap_or(false)),
                    );
                }
                _ => {
                    let fpath: String = no
                        .get("path")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .chars()
                        .take(600)
                        .collect();
                    let default_name = if fpath.is_empty() {
                        if typ == "folder" { "Folder" } else { "File" }
                    } else {
                        Path::new(&fpath)
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or(&fpath)
                    };
                    let name: String = no
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or(default_name)
                        .chars()
                        .take(120)
                        .collect();
                    base.insert("path".to_string(), json!(fpath));
                    base.insert("name".to_string(), json!(name));
                    base.insert(
                        "isDir".to_string(),
                        json!(
                            typ == "folder"
                                || no.get("isDir").and_then(Value::as_bool).unwrap_or(false)
                        ),
                    );
                    base.insert(
                        "preview".to_string(),
                        json!(
                            no.get("preview")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(4000)
                                .collect::<String>()
                        ),
                    );
                    base.insert(
                        "note".to_string(),
                        json!(
                            no.get("note")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .chars()
                                .take(400)
                                .collect::<String>()
                        ),
                    );
                }
            }
            nodes.push(Value::Object(base));
        }
    }

    let edges: Vec<Value> = obj
        .and_then(|o| o.get("edges"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .take(160)
                .filter_map(|e| {
                    let eo = e.as_object()?;
                    let from = eo.get("from").and_then(Value::as_str)?;
                    let to = eo.get("to").and_then(Value::as_str)?;
                    if !node_ids.contains(from) || !node_ids.contains(to) || from == to {
                        return None;
                    }
                    let eid: String = eo
                        .get("id")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map_or_else(|| uid("e"), |s| s.chars().take(50).collect());
                    Some(json!({
                        "id": eid,
                        "from": from,
                        "fromPort": eo.get("fromPort").and_then(Value::as_str).unwrap_or("out").chars().take(30).collect::<String>(),
                        "to": to,
                        "toPort": eo.get("toPort").and_then(Value::as_str).unwrap_or("prompt").chars().take(30).collect::<String>(),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();

    json!({
        "id": id,
        "pan": pan,
        "spaces": spaces,
        "nodes": nodes,
        "edges": edges,
    })
}

fn str_at<'a>(val: &'a Value, key: &str) -> &'a str {
    val.get(key).and_then(Value::as_str).unwrap_or("")
}

fn format_skill_files(files: &[&Value]) -> String {
    if files.is_empty() {
        return String::new();
    }
    let mut lines = vec!["## Attached Files & Folders".to_string()];
    for f in files {
        let is_dir = f.get("isDir").and_then(Value::as_bool).unwrap_or(false);
        let p = str_at(f, "path");
        let name = str_at(f, "name");
        let lbl = format!(
            "{}{}",
            if is_dir { "[Folder] " } else { "[File] " },
            if p.is_empty() { name } else { p }
        );
        let note = str_at(f, "note");
        if note.is_empty() {
            lines.push(format!("- {lbl}"));
        } else {
            lines.push(format!("- {lbl} — {note}"));
        }
        let preview = str_at(f, "preview");
        if !preview.is_empty() {
            let clean: String = preview.replace("\r\n", "\n").replace('\r', "\n");
            let chars_count = clean.chars().count();
            let snippet: String = clean.chars().take(800).collect();
            let tail = if chars_count > 800 {
                "\n...(read full path for more)"
            } else {
                ""
            };
            lines.push(format!("```\n{snippet}{tail}\n```"));
        }
    }
    lines.join("\n")
}

type IncomingFn<'a> = dyn Fn(&str, Option<&str>) -> Vec<(usize, &'a Value)> + 'a;

fn walk_prompt<'a>(
    idx: usize,
    nodes: &'a [Value],
    incoming: &IncomingFn<'a>,
    prompt_indices: &mut Vec<usize>,
    visited: &mut BTreeSet<String>,
    note_ctx: &mut dyn FnMut(usize, String),
) {
    let pn = &nodes[idx];
    if str_at(pn, "type") != "prompt" {
        return;
    }
    let pid = str_at(pn, "id").to_string();
    if !visited.insert(pid.clone()) {
        return;
    }
    prompt_indices.push(idx);
    let t = str_at(pn, "title");
    let lbl = format!("Prompt: {}", if t.is_empty() { "Instructions" } else { t });
    for (u_idx, up) in incoming(&pid, None) {
        let ut = str_at(up, "type");
        if ut == "file" || ut == "folder" {
            note_ctx(u_idx, lbl.clone());
        } else if ut == "prompt" {
            walk_prompt(u_idx, nodes, incoming, prompt_indices, visited, note_ctx);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn collect_skill_ctx<'a>(
    idx: usize,
    kind_lbl: &str,
    nodes: &'a [Value],
    incoming: &IncomingFn<'a>,
    seen: &mut BTreeSet<String>,
    prompt_indices: &mut Vec<usize>,
    visited_prompts: &mut BTreeSet<String>,
    note_ctx: &mut dyn FnMut(usize, String),
) -> Vec<usize> {
    let mut out = Vec::new();
    let sn = &nodes[idx];
    let sid = str_at(sn, "id").to_string();
    if !seen.insert(sid.clone()) {
        return out;
    }
    let st = str_at(sn, "title");
    let owner_lbl = format!("{kind_lbl}: {}", if st.is_empty() { "Skill" } else { st });
    for (u_idx, up) in incoming(&sid, None) {
        let ut = str_at(up, "type");
        if ut == "file" || ut == "folder" {
            note_ctx(u_idx, owner_lbl.clone());
            out.push(u_idx);
        } else if ut == "prompt" {
            walk_prompt(
                u_idx,
                nodes,
                incoming,
                prompt_indices,
                visited_prompts,
                note_ctx,
            );
        } else if ut == "subskill" || ut == "skill" {
            let sub_lbl = if ut == "subskill" {
                "Sub-Skill"
            } else {
                "Skill"
            };
            for sub_c in collect_skill_ctx(
                u_idx,
                sub_lbl,
                nodes,
                incoming,
                seen,
                prompt_indices,
                visited_prompts,
                note_ctx,
            ) {
                if !out.contains(&sub_c) {
                    out.push(sub_c);
                }
            }
        }
    }
    out
}

/// Compile and persist one Manager graph + compiled preset Markdown cleanly.
#[allow(clippy::too_many_lines)]
pub fn save_graph(
    paths: &ManagerPaths<'_>,
    id: &str,
    raw_graph: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let clean_id = id.trim().to_ascii_lowercase();
    if !valid_id(&clean_id) {
        return json!({ "error": "Invalid manager id." });
    }
    let mut graph = normalize_graph(&clean_id, raw_graph);
    let Some(hub_idx) = graph
        .get("nodes")
        .and_then(Value::as_array)
        .and_then(|arr| {
            arr.iter()
                .position(|n| n.get("type").and_then(Value::as_str) == Some("manager"))
        })
    else {
        return json!({ "error": "Manager graph must contain a Manager core node." });
    };

    // Refresh live File/Folder previews on disk inside normalized graph
    if let Some(nodes_arr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
        for n in nodes_arr.iter_mut() {
            let typ = str_at(n, "type").to_string();
            let fpath = str_at(n, "path").to_string();
            if (typ == "file" || typ == "folder") && !fpath.is_empty() {
                let live = inspect_path(&fpath);
                if live.get("ok").and_then(Value::as_bool) == Some(true)
                    && let Some(no) = n.as_object_mut()
                {
                    no.insert("path".to_string(), live["path"].clone());
                    no.insert("name".to_string(), live["name"].clone());
                    no.insert("isDir".to_string(), live["isDir"].clone());
                    no.insert("preview".to_string(), live["preview"].clone());
                }
            }
        }
    }

    let (skills_all, presets_all) = load_all(paths, extra_skills, extra_presets);
    let nodes: Vec<Value> = graph["nodes"].as_array().cloned().unwrap_or_default();
    let edges: Vec<Value> = graph["edges"].as_array().cloned().unwrap_or_default();
    let hub = &nodes[hub_idx];
    let hub_id = str_at(hub, "id").to_string();

    let node_by_id: BTreeMap<&str, (usize, &Value)> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (str_at(n, "id"), (i, n)))
        .collect();

    let incoming_to = |target_id: &str, port: Option<&str>| -> Vec<(usize, &Value)> {
        edges
            .iter()
            .filter(|e| {
                str_at(e, "to") == target_id && port.is_none_or(|p| str_at(e, "toPort") == p)
            })
            .filter_map(|e| node_by_id.get(str_at(e, "from")).copied())
            .collect()
    };

    let mut ctx_attached: BTreeMap<usize, BTreeSet<String>> = BTreeMap::new();
    let mut note_ctx = |idx: usize, owner_lbl: String| {
        let typ = str_at(&nodes[idx], "type");
        if typ == "file" || typ == "folder" {
            let set = ctx_attached.entry(idx).or_default();
            if !owner_lbl.is_empty() {
                set.insert(owner_lbl);
            }
        }
    };

    let mut prompt_indices: Vec<usize> = Vec::new();
    let mut visited_prompts: BTreeSet<String> = BTreeSet::new();

    for (p_idx, _) in incoming_to(&hub_id, Some("prompt")) {
        walk_prompt(
            p_idx,
            &nodes,
            &incoming_to,
            &mut prompt_indices,
            &mut visited_prompts,
            &mut note_ctx,
        );
    }
    let skill_nodes = incoming_to(&hub_id, Some("skills"));
    let worker_skill_nodes = incoming_to(&hub_id, Some("worker_skills"));
    for (c_idx, _) in incoming_to(&hub_id, Some("context")) {
        note_ctx(c_idx, "Manager".to_string());
    }

    let mut taken_skill_ids: BTreeSet<String> = skills_all.iter().map(|k| k.id.clone()).collect();
    let mut inline_skills: Vec<(String, String, String)> = Vec::new();
    let mut sub_skill_index: Vec<(String, String, String, String)> = Vec::new();
    let ext_sk = skills_dir(paths);

    // Track updated skillIds to stamp back onto normalized graph nodes
    let mut updated_skill_ids: Vec<(usize, String)> = Vec::new();
    let mut pending_ctx: Vec<(usize, String)> = Vec::new();

    let mut resolve_single_skill = |idx: usize,
                                    persist_base: &str,
                                    extra_sub: &str,
                                    pctx: &mut Vec<(usize, String)>|
     -> (String, String) {
        let sn = &nodes[idx];
        let raw_sid = str_at(sn, "skillId");
        let mut sid = if valid_id(raw_sid) {
            raw_sid.to_string()
        } else {
            String::new()
        };
        let mut cur_skills =
            load_skills_with_extras(p_builtin_sk(paths), Some(&ext_sk), extra_skills);
        let existing = if sid.is_empty() {
            None
        } else {
            cur_skills.iter().find(|k| k.id == sid).cloned()
        };
        let raw_own = strip_subskill_section(str_at(sn, "text"));
        let attached_indices: Vec<usize> = incoming_to(str_at(sn, "id"), Some("context"))
            .into_iter()
            .filter(|(_, u)| matches!(str_at(u, "type"), "file" | "folder"))
            .map(|(i, _)| i)
            .collect();
        let owner_kind = if str_at(sn, "type") == "subskill" {
            "Sub-Skill"
        } else {
            "Skill"
        };
        let label_title = {
            let t = str_at(sn, "title");
            if !t.is_empty() {
                t
            } else if !sid.is_empty() {
                &sid
            } else {
                "Skill"
            }
        };
        for &ai in &attached_indices {
            pctx.push((ai, format!("{owner_kind}: {label_title}")));
        }
        let file_refs: Vec<&Value> = attached_indices.iter().map(|&i| &nodes[i]).collect();
        let files_sec = format_skill_files(&file_refs);
        let body_base = if raw_own.is_empty() {
            existing
                .as_ref()
                .map(|e| strip_subskill_section(&e.body))
                .unwrap_or_default()
        } else {
            raw_own.clone()
        };
        let full_own = [&body_base, &files_sec]
            .into_iter()
            .filter(|s| !s.is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join("\n\n")
            .trim()
            .to_string();
        let compiled_body = if extra_sub.is_empty() {
            full_own.clone()
        } else if full_own.is_empty() {
            extra_sub.trim().to_string()
        } else {
            format!("{full_own}{SUBSKILL_MARKER}{extra_sub}")
        };

        if sid.is_empty()
            && !persist_base.is_empty()
            && (!full_own.is_empty() || !extra_sub.is_empty())
        {
            let title_part = {
                let t = str_at(sn, "title");
                if t.is_empty() { "skill" } else { t }
            };
            sid = slugify(&format!("{persist_base}-{title_part}"), &taken_skill_ids);
            taken_skill_ids.insert(sid.clone());
        }

        let dirty = sn.get("dirty").and_then(Value::as_bool).unwrap_or(false);
        let unchanged_existing = existing.as_ref().is_some_and(|ex| {
            !dirty
                && files_sec.is_empty()
                && extra_sub.is_empty()
                && (raw_own.is_empty() || raw_own == strip_subskill_section(&ex.body))
        });
        if unchanged_existing {
            return (sid, existing.map_or(compiled_body, |e| e.body));
        }

        let can_persist = !sid.is_empty()
            && (!compiled_body.is_empty() || existing.is_some())
            && existing.as_ref().is_none_or(|ex| {
                ex.source == "extension" || dirty || !files_sec.is_empty() || !extra_sub.is_empty()
            });
        if can_persist && !compiled_body.is_empty() {
            let safe_title: String = {
                let raw_t = {
                    let t = str_at(sn, "title");
                    if t.is_empty() { &sid } else { t }
                };
                let collapsed = raw_t.split_whitespace().collect::<Vec<_>>().join(" ");
                let clipped: String = collapsed.chars().take(60).collect();
                if clipped.is_empty() {
                    sid.chars().take(60).collect()
                } else {
                    clipped
                }
            };
            let raw_use = {
                let u = str_at(sn, "use");
                if !u.is_empty() {
                    u.to_string()
                } else if let Some(ref ex) = existing
                    && !ex.use_for.is_empty()
                {
                    ex.use_for.clone()
                } else {
                    format!("Read & apply for {safe_title}")
                }
            };
            let safe_use: String = raw_use
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(220)
                .collect();
            let res = save_skill(
                p_builtin_sk(paths),
                &ext_sk,
                extra_skills,
                &json!({
                    "id": sid,
                    "title": safe_title,
                    "use": safe_use,
                    "body": compiled_body,
                }),
                true,
            );
            if res.get("ok").and_then(Value::as_bool) == Some(true) {
                updated_skill_ids.push((idx, sid.clone()));
                cur_skills =
                    load_skills_with_extras(p_builtin_sk(paths), Some(&ext_sk), extra_skills);
                let _ = cur_skills;
                return (sid, compiled_body);
            }
        }
        let ret_sid = if existing.is_some() && !dirty && extra_sub.is_empty() {
            sid
        } else {
            String::new()
        };
        let ret_body = if compiled_body.is_empty() {
            full_own
        } else {
            compiled_body
        };
        (ret_sid, ret_body)
    };

    let mut resolve_skill_node = |idx: usize| -> String {
        let sn = &nodes[idx];
        let kind_lbl = if str_at(sn, "type") == "subskill" {
            "Sub-Skill"
        } else {
            "Skill"
        };
        let mut seen = BTreeSet::new();
        collect_skill_ctx(
            idx,
            kind_lbl,
            &nodes,
            &incoming_to,
            &mut seen,
            &mut prompt_indices,
            &mut visited_prompts,
            &mut note_ctx,
        );
        let child_subs: Vec<(usize, &Value)> = incoming_to(str_at(sn, "id"), Some("subskills"))
            .into_iter()
            .filter(|(_, x)| matches!(str_at(x, "type"), "subskill" | "skill"))
            .collect();
        let parent_part = {
            let sid = str_at(sn, "skillId");
            let t = str_at(sn, "title");
            if !sid.is_empty() {
                sid
            } else if !t.is_empty() {
                t
            } else {
                "sub"
            }
        };
        let sub_base = format!("{clean_id}-{parent_part}");
        let mut resolved_subs = Vec::new();
        for (c_idx, sub) in child_subs {
            let mut sub_seen = BTreeSet::new();
            collect_skill_ctx(
                c_idx,
                "Sub-Skill",
                &nodes,
                &incoming_to,
                &mut sub_seen,
                &mut prompt_indices,
                &mut visited_prompts,
                &mut note_ctx,
            );
            let (rsid, rbody) = resolve_single_skill(c_idx, &sub_base, "", &mut pending_ctx);
            for (ci, clbl) in pending_ctx.drain(..) {
                note_ctx(ci, clbl);
            }
            resolved_subs.push((sub, rsid, rbody));
        }

        let mut sub_appendix = String::new();
        if !resolved_subs.is_empty() {
            let mut lines =
                vec!["## Sub-Skills (read the matching sub-skill when needed)".to_string()];
            for (sub, rsid, rbody) in resolved_subs {
                let u = str_at(sub, "use").trim();
                let trigger = if u.is_empty() {
                    let st = str_at(sub, "title");
                    format!(
                        "When relevant to {}",
                        if st.is_empty() { "this topic" } else { st }
                    )
                } else {
                    u.to_string()
                };
                let st = if rsid.is_empty() {
                    let st = str_at(sub, "title");
                    let disp = if st.is_empty() { "Sub-Skill" } else { st };
                    lines.push(format!("- **{disp}**: {trigger}"));
                    if !rbody.is_empty() {
                        let pt = str_at(sn, "title");
                        sub_skill_index.push((
                            if pt.is_empty() { "Skill" } else { pt }.to_string(),
                            disp.to_string(),
                            trigger,
                            rbody,
                        ));
                    }
                    continue;
                } else {
                    str_at(sub, "title")
                };
                let disp = if st.is_empty() { rsid.as_str() } else { st };
                lines.push(format!(
                    "- **{disp}** — call `get_skill({{ id: \"{rsid}\" }})` when: {trigger}"
                ));
            }
            sub_appendix = lines.join("\n");
        }

        let (res_sid, res_body) =
            resolve_single_skill(idx, &clean_id, &sub_appendix, &mut pending_ctx);
        for (ci, clbl) in pending_ctx.drain(..) {
            note_ctx(ci, clbl);
        }
        if !res_sid.is_empty() {
            return res_sid;
        }
        let st = str_at(sn, "title");
        let su = str_at(sn, "use");
        if !res_body.is_empty() {
            inline_skills.push((
                if st.is_empty() { "Custom Skill" } else { st }.to_string(),
                su.to_string(),
                res_body,
            ));
        } else if !st.is_empty() || !su.is_empty() {
            inline_skills.push((
                if st.is_empty() { "Custom Skill" } else { st }.to_string(),
                su.to_string(),
                if su.is_empty() { st } else { su }.to_string(),
            ));
        }
        String::new()
    };

    let prev = presets_all.iter().find(|p| p.id == clean_id);
    let mut skills_out: Vec<String> = Vec::new();
    let mut seen_sk = BTreeSet::new();
    for (i, _) in skill_nodes {
        let sid = resolve_skill_node(i);
        if !sid.is_empty() && seen_sk.insert(sid.clone()) {
            skills_out.push(sid);
        }
    }
    let mut explicit_worker: Vec<String> = Vec::new();
    let mut worker_seen = BTreeSet::new();
    for (i, _) in worker_skill_nodes {
        let sid = resolve_skill_node(i);
        if !sid.is_empty() && worker_seen.insert(sid.clone()) {
            explicit_worker.push(sid);
        }
    }
    let mut worker_skills = explicit_worker;
    for sid in &skills_out {
        let is_new = prev.is_none_or(|pr| !pr.skills.contains(sid));
        let in_prev_w = prev.is_some_and(|pr| pr.worker_skills.contains(sid));
        if (is_new || in_prev_w) && !worker_skills.contains(sid) {
            worker_skills.push(sid.clone());
        }
    }

    let prompt_parts: Vec<String> = prompt_indices
        .iter()
        .filter_map(|&pi| {
            let p = &nodes[pi];
            let t = str_at(p, "text").trim();
            if t.is_empty() {
                return None;
            }
            let title = str_at(p, "title");
            if prompt_indices.len() > 1 && !title.is_empty() {
                Some(format!("### {title}\n{t}"))
            } else {
                Some(t.to_string())
            }
        })
        .collect();
    let fallback_body = if prompt_indices.is_empty()
        && let Some(pr) = prev
        && !strip_env_section(&pr.body).is_empty()
    {
        strip_env_section(&pr.body)
    } else {
        "Own this area cleanly: inspect relevant files first, verify your work, and report clearly."
            .to_string()
    };
    let base_body = if prompt_parts.is_empty() {
        fallback_body
    } else {
        prompt_parts.join("\n\n")
    };

    let mut env_blocks: Vec<String> = Vec::new();
    for (t, u, b) in inline_skills {
        let u_part = if u.is_empty() {
            String::new()
        } else {
            format!(" ({u})")
        };
        env_blocks.push(format!("## Connected Skill: {t}{u_part}\n{b}"));
    }
    for (parent, t, u, b) in sub_skill_index {
        if !b.is_empty() {
            env_blocks.push(format!(
                "## Connected Sub-Skill ({parent} -> {t})\n_When to read: {u}_\n\n{b}"
            ));
        }
    }
    let unique_ctx: Vec<(usize, &BTreeSet<String>)> = ctx_attached
        .iter()
        .filter(|(idx, _)| {
            let c = &nodes[**idx];
            !str_at(c, "path").is_empty()
                || !str_at(c, "preview").is_empty()
                || !str_at(c, "note").is_empty()
        })
        .map(|(i, s)| (*i, s))
        .collect();
    if !unique_ctx.is_empty() {
        let mut lines = vec!["## Connected Files & Folders (Engineered Environment)".to_string()];
        for (ci, scopes) in unique_ctx {
            let c = &nodes[ci];
            let is_dir = c.get("isDir").and_then(Value::as_bool).unwrap_or(false);
            let cp = str_at(c, "path");
            let cn = str_at(c, "name");
            let label = format!(
                "{}{}",
                if is_dir { "[Folder] " } else { "[File] " },
                if cp.is_empty() { cn } else { cp }
            );
            let scope_str = if scopes.is_empty() {
                String::new()
            } else {
                format!(
                    " [{}]",
                    scopes.iter().cloned().collect::<Vec<_>>().join(", ")
                )
            };
            let note = str_at(c, "note");
            let note_str = if note.is_empty() {
                String::new()
            } else {
                format!(" — {note}")
            };
            lines.push(format!("- {label}{scope_str}{note_str}"));
            let preview = str_at(c, "preview");
            if !preview.is_empty() {
                let clean = preview.replace("\r\n", "\n").replace('\r', "\n");
                let tail = if clean.chars().count() > 1400 {
                    "\n...(read full path for more)"
                } else {
                    ""
                };
                let snippet: String = clean.chars().take(1400).collect();
                lines.push(format!("```\n{snippet}{tail}\n```"));
            }
        }
        env_blocks.push(lines.join("\n"));
    }

    let full_body = if env_blocks.is_empty() {
        base_body
    } else {
        format!("{base_body}{ENV_MARKER}{}", env_blocks.join("\n\n"))
    };

    let spec = PresetDoc {
        id: clean_id.clone(),
        source: "extension".to_string(),
        title: {
            let t = str_at(hub, "title");
            if t.is_empty() {
                clean_id.clone()
            } else {
                t.to_string()
            }
        },
        use_for: {
            let u = str_at(hub, "use");
            if u.is_empty() {
                "Specialized manager configured by the user.".to_string()
            } else {
                u.to_string()
            }
        },
        phase: str_at(hub, "phase").to_string(),
        level: str_at(hub, "level").to_string(),
        effort: str_at(hub, "effort").to_string(),
        minutes: u32::try_from(hub.get("minutes").and_then(Value::as_u64).unwrap_or(6))
            .unwrap_or(6),
        delegate: hub.get("delegate").and_then(Value::as_bool).unwrap_or(true),
        architect: hub
            .get("architect")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        early: hub.get("early").and_then(Value::as_bool).unwrap_or(false),
        reopen: hub.get("reopen").and_then(Value::as_bool).unwrap_or(false),
        tests: hub.get("tests").and_then(Value::as_bool).unwrap_or(false),
        coach: hub.get("coach").and_then(Value::as_bool).unwrap_or(false),
        alone: hub.get("alone").and_then(Value::as_bool).unwrap_or(false),
        beside: hub.get("beside").and_then(Value::as_bool).unwrap_or(false),
        after: prev.map(|p| p.after.clone()).unwrap_or_default(),
        skills: skills_out,
        worker_skills,
        deep_skills: prev.map(|p| p.deep_skills.clone()).unwrap_or_default(),
        body: full_body,
        plugin: None,
    };

    if let Err(err) = save_preset(&presets_dir(paths), &spec) {
        return json!({ "error": err });
    }
    if let Some(nodes_arr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
        for (idx, new_sid) in updated_skill_ids {
            if let Some(obj) = nodes_arr.get_mut(idx).and_then(Value::as_object_mut) {
                obj.insert("skillId".to_string(), json!(new_sid));
            }
        }
    }
    if let Some(gf) = graph_file(paths, &clean_id) {
        let _ = write_json_atomic(&gf, &graph);
    }
    let (_s, refreshed) = load_all(paths, extra_skills, extra_presets);
    let saved_preset = refreshed.into_iter().find(|p| p.id == clean_id);
    json!({
        "ok": true,
        "id": clean_id,
        "graph": graph,
        "preset": saved_preset,
    })
}

fn p_builtin_sk<'a>(paths: &ManagerPaths<'a>) -> &'a Path {
    paths.builtin_skills
}

/// Create a new Manager preset + graph + section placement cleanly.
#[allow(clippy::too_many_lines)]
pub fn create_manager(
    paths: &ManagerPaths<'_>,
    input: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let raw = input.as_object();
    let (skills_all, presets_all) = load_all(paths, extra_skills, extra_presets);
    let existing: BTreeSet<String> = presets_all.iter().map(|p| p.id.clone()).collect();
    let want_id = raw
        .and_then(|m| m.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let raw_title = raw
        .and_then(|m| m.get("title").or_else(|| m.get("name")))
        .and_then(Value::as_str)
        .unwrap_or("");
    let id = if valid_id(&want_id) && !existing.contains(&want_id) {
        want_id
    } else {
        slugify(
            if raw_title.is_empty() {
                &want_id
            } else {
                raw_title
            },
            &existing,
        )
    };
    let title: String = if raw_title.trim().is_empty() {
        id.clone()
    } else {
        raw_title.trim().chars().take(80).collect()
    };
    let use_for: String = raw
        .and_then(|m| m.get("use").or_else(|| m.get("selectionHint")))
        .and_then(Value::as_str)
        .map_or_else(
            || format!("Use for {title} tasks."),
            |s| s.trim().chars().take(320).collect(),
        );
    let body = raw
        .and_then(|m| m.get("prompt").or_else(|| m.get("body")))
        .and_then(Value::as_str)
        .map_or_else(
            || format!("You are {title}. Inspect relevant files first, deliver accurate verified results, and keep your handoff concise."),
            |s| s.trim().to_string(),
        );
    let req_skills: Vec<String> = raw
        .and_then(|m| m.get("skills"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let skills = known_ids(&skills_all, &req_skills);
    let worker_skills = raw
        .and_then(|m| m.get("workerSkills"))
        .and_then(Value::as_array)
        .map_or_else(
            || skills.clone(),
            |a| {
                known_ids(
                    &skills_all,
                    &a.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect::<Vec<_>>(),
                )
            },
        );
    let phase_l = raw
        .and_then(|m| m.get("phase"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let phase = if PHASES.contains(&phase_l.as_str()) {
        phase_l
    } else {
        "build".to_string()
    };

    let spec = PresetDoc {
        id: id.clone(),
        source: "extension".to_string(),
        title,
        use_for,
        phase,
        skills,
        worker_skills,
        deep_skills: Vec::new(),
        level: raw
            .and_then(|m| m.get("level"))
            .and_then(Value::as_str)
            .unwrap_or("medium")
            .to_string(),
        effort: raw
            .and_then(|m| m.get("effort"))
            .and_then(Value::as_str)
            .unwrap_or("medium")
            .to_string(),
        minutes: u32::try_from(
            raw.and_then(|m| m.get("minutes"))
                .and_then(Value::as_u64)
                .unwrap_or(6),
        )
        .unwrap_or(6),
        delegate: raw
            .and_then(|m| m.get("delegate"))
            .and_then(Value::as_bool)
            .unwrap_or(true),
        architect: raw
            .and_then(|m| m.get("architect"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        early: raw
            .and_then(|m| m.get("early"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        reopen: raw
            .and_then(|m| m.get("reopen"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        tests: raw
            .and_then(|m| m.get("tests"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        coach: raw
            .and_then(|m| m.get("coach"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        alone: raw
            .and_then(|m| m.get("alone"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        beside: raw
            .and_then(|m| m.get("beside"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
        after: raw
            .and_then(|m| m.get("after"))
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default(),
        body,
        plugin: None,
    };

    if let Err(err) = save_preset(&presets_dir(paths), &spec) {
        return json!({ "error": err });
    }
    let mut graph = build_default_graph(&spec, &skills_all);
    let hub_id = "n-hub";
    if let Some(raw_files) = raw.and_then(|m| m.get("files")).and_then(Value::as_array) {
        let mut fy = 380i64;
        for fp in raw_files.iter().take(12) {
            let fpath_raw = fp
                .as_str()
                .or_else(|| fp.get("path").and_then(Value::as_str))
                .unwrap_or("");
            let fnote = fp.get("note").and_then(Value::as_str).unwrap_or("");
            let info = inspect_path(fpath_raw);
            let ok = info.get("ok").and_then(Value::as_bool) == Some(true);
            let is_dir = ok && info.get("isDir").and_then(Value::as_bool) == Some(true);
            let nid = uid("n-ctx");
            let disp_path = if ok {
                str_at(&info, "path").to_string()
            } else {
                fpath_raw.to_string()
            };
            let disp_name = if ok {
                str_at(&info, "name").to_string()
            } else {
                Path::new(fpath_raw)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("File")
                    .to_string()
            };
            if let Some(nodes) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
                nodes.push(json!({
                    "id": nid,
                    "type": if is_dir { "folder" } else { "file" },
                    "x": 60,
                    "y": fy,
                    "path": disp_path,
                    "name": disp_name,
                    "isDir": is_dir,
                    "preview": if ok { str_at(&info, "preview") } else { "" },
                    "note": fnote,
                }));
            }
            if let Some(edges) = graph.get_mut("edges").and_then(Value::as_array_mut) {
                edges.push(json!({
                    "id": uid("e"),
                    "from": nid,
                    "fromPort": "out",
                    "to": hub_id,
                    "toPort": "context",
                }));
            }
            fy += 130;
        }
    }

    let res = save_graph(paths, &id, &graph, extra_skills, extra_presets);
    if res.get("error").is_some() {
        return res;
    }

    let (_sk, refreshed_presets) = load_all(paths, extra_skills, extra_presets);
    let mut layout = read_layout(paths, &refreshed_presets);
    let req_sec = raw.and_then(|m| m.get("sectionId")).and_then(Value::as_str);
    let target_idx = req_sec
        .and_then(|sid| layout.iter().position(|s| s.id == sid))
        .or_else(|| layout.iter().position(|s| s.id == "sec-custom"))
        .or_else(|| (!layout.is_empty()).then_some(0));
    if let Some(ti) = target_idx {
        for s in &mut layout {
            s.items.retain(|x| x != &id);
        }
        layout[ti].items.insert(0, id.clone());
        layout[ti].collapsed = false;
        save_layout(paths, &layout, &refreshed_presets);
    }

    let got = get_graph(paths, &id, extra_skills, extra_presets);
    let preset_val = refreshed_presets.into_iter().find(|p| p.id == id);
    json!({
        "ok": true,
        "id": id,
        "preset": preset_val,
        "graph": got.and_then(|g| g.get("graph").cloned()).unwrap_or(Value::Null),
    })
}

/// Delete a custom manager preset/graph (or revert a customized built-in).
pub fn delete_manager(
    paths: &ManagerPaths<'_>,
    id: &str,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let clean_id = id.trim().to_ascii_lowercase();
    if !valid_id(&clean_id) {
        return json!({ "error": "Invalid manager id." });
    }
    let built_in = is_built_in(paths, &clean_id);
    if let Some(gf) = graph_file(paths, &clean_id) {
        let _ = fs::remove_file(gf);
    }
    let ext_sk = skills_dir(paths);
    if let Err(err) = delete_preset(
        paths.builtin_presets,
        &presets_dir(paths),
        paths.builtin_skills,
        Some(&ext_sk),
        &clean_id,
    ) {
        return json!({ "error": err });
    }
    if !built_in {
        let (_sk, presets) = load_all(paths, extra_skills, extra_presets);
        let mut layout = read_layout(paths, &presets);
        for s in &mut layout {
            s.items.retain(|x| x != &clean_id);
        }
        save_layout(paths, &layout, &presets);
    }
    json!({ "ok": true, "id": clean_id, "reverted": built_in })
}

/// Manage collapsible Manager Studio sidebar sections & card order.
#[allow(clippy::too_many_lines)]
pub fn manage_section(
    paths: &ManagerPaths<'_>,
    req: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let (_sk, presets) = load_all(paths, extra_skills, extra_presets);
    let mut layout = read_layout(paths, &presets);
    let action = str_at(req, "action");
    match action {
        "create" => {
            let raw_t = req
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("New Section")
                .trim();
            let title: String = if raw_t.is_empty() {
                "New Section".to_string()
            } else {
                raw_t.chars().take(60).collect()
            };
            let sec = Section {
                id: uid("sec"),
                title,
                collapsed: false,
                custom: true,
                items: Vec::new(),
            };
            layout.push(sec.clone());
            let saved = save_layout(paths, &layout, &presets);
            json!({ "ok": true, "section": sec, "layout": { "sections": saved } })
        }
        "rename" => {
            let sid = str_at(req, "id");
            let Some(sec) = layout.iter_mut().find(|s| s.id == sid) else {
                return json!({ "error": "Section not found." });
            };
            let title: String = str_at(req, "title").trim().chars().take(60).collect();
            if title.is_empty() {
                return json!({ "error": "Section title cannot be empty." });
            }
            sec.title = title;
            let saved = save_layout(paths, &layout, &presets);
            json!({ "ok": true, "layout": { "sections": saved } })
        }
        "toggle" => {
            let sid = str_at(req, "id");
            let Some(sec) = layout.iter_mut().find(|s| s.id == sid) else {
                return json!({ "error": "Section not found." });
            };
            sec.collapsed = req
                .get("collapsed")
                .and_then(Value::as_bool)
                .unwrap_or(!sec.collapsed);
            let saved = save_layout(paths, &layout, &presets);
            json!({ "ok": true, "layout": { "sections": saved } })
        }
        "delete" => {
            let sid = str_at(req, "id");
            let Some(idx) = layout.iter().position(|s| s.id == sid) else {
                return json!({ "error": "Section not found." });
            };
            let target_items = layout[idx].items.clone();
            let fallback_idx = layout
                .iter()
                .position(|s| s.id != sid && s.id == "sec-custom")
                .or_else(|| layout.iter().position(|s| s.id != sid));
            let Some(fi) = fallback_idx else {
                return json!({ "error": "Cannot delete the only section." });
            };
            layout[fi].items.extend(target_items);
            layout.remove(idx);
            let saved = save_layout(paths, &layout, &presets);
            json!({ "ok": true, "layout": { "sections": saved } })
        }
        "move_manager" => {
            let mid = str_at(req, "managerId").to_ascii_lowercase();
            let sid = str_at(req, "sectionId");
            if !presets.iter().any(|p| p.id == mid) || !layout.iter().any(|s| s.id == sid) {
                return json!({ "error": "Invalid manager or section." });
            }
            for s in &mut layout {
                s.items.retain(|x| x != &mid);
            }
            if let Some(sec) = layout.iter_mut().find(|s| s.id == sid) {
                let before = str_at(req, "beforeId").to_ascii_lowercase();
                if !before.is_empty() {
                    if let Some(bi) = sec.items.iter().position(|x| x == &before) {
                        sec.items.insert(bi, mid);
                    } else {
                        sec.items.push(mid);
                    }
                } else if let Some(idx) = req
                    .get("index")
                    .and_then(Value::as_u64)
                    .and_then(|u| usize::try_from(u).ok())
                    && idx <= sec.items.len()
                {
                    sec.items.insert(idx, mid);
                } else {
                    sec.items.push(mid);
                }
            }
            let saved = save_layout(paths, &layout, &presets);
            json!({ "ok": true, "layout": { "sections": saved } })
        }
        _ => json!({ "error": "Unknown section action." }),
    }
}

fn default_to_port(from_type: &str, target_type: Option<&str>, explicit: &str) -> String {
    if !explicit.is_empty() {
        return explicit.to_string();
    }
    match from_type {
        "subskill" | "skill" => {
            if target_type == Some("skill") {
                "subskills".to_string()
            } else {
                "skills".to_string()
            }
        }
        "prompt" => "prompt".to_string(),
        _ => "context".to_string(),
    }
}

fn is_managed_file(paths: &ManagerPaths<'_>, fp: &str) -> bool {
    if fp.is_empty() {
        return false;
    }
    let files_root = paths.ext_dir.join("files");
    let root_canon = fs::canonicalize(&files_root).unwrap_or(files_root);
    let fp_canon = fs::canonicalize(fp).unwrap_or_else(|_| PathBuf::from(fp));
    fp_canon.starts_with(&root_canon)
}

/// Mutate nodes, connections, or canvas spaces inside one manager's graph cleanly.
#[allow(clippy::too_many_lines)]
pub fn mutate_node(
    paths: &ManagerPaths<'_>,
    req: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let raw_id = req
        .get("managerId")
        .or_else(|| req.get("id"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let Some(got) = get_graph(paths, &raw_id, extra_skills, extra_presets) else {
        return json!({ "error": format!("Unknown manager \"{raw_id}\".") });
    };
    let mut graph = got["graph"].clone();
    let action = str_at(req, "action");
    let (skills_all, _) = load_all(paths, extra_skills, extra_presets);
    let hub_id = graph["nodes"]
        .as_array()
        .and_then(|arr| arr.iter().find(|n| str_at(n, "type") == "manager"))
        .map(|n| str_at(n, "id").to_string());

    match action {
        "add_node" => {
            let spec = req.get("node").filter(|v| v.is_object()).unwrap_or(req);
            let rtyp = str_at(spec, "type");
            let typ = if matches!(rtyp, "prompt" | "skill" | "subskill" | "file" | "folder") {
                rtyp
            } else {
                "prompt"
            };
            let nodes_len =
                i64::try_from(graph["nodes"].as_array().map_or(0, Vec::len)).unwrap_or(0);
            let spec_id = str_at(spec, "id");
            let nid = if !spec_id.is_empty()
                && graph["nodes"]
                    .as_array()
                    .is_some_and(|a| !a.iter().any(|n| str_at(n, "id") == spec_id))
            {
                spec_id.to_string()
            } else {
                uid(&format!("n-{}", &typ[..2]))
            };
            let mut node = Map::new();
            node.insert("id".to_string(), json!(nid));
            node.insert("type".to_string(), json!(typ));
            node.insert(
                "x".to_string(),
                json!(round_i64(spec.get("x"), 120 + (nodes_len % 4) * 70)),
            );
            node.insert(
                "y".to_string(),
                json!(round_i64(spec.get("y"), 100 + nodes_len * 60)),
            );
            let w = round_i64(spec.get("w"), 0);
            if w > 0 {
                node.insert("w".to_string(), json!(w));
            }
            let h = round_i64(spec.get("h"), 0);
            if h > 0 {
                node.insert("h".to_string(), json!(h));
            }
            if typ == "prompt" {
                let t = str_at(spec, "title");
                node.insert(
                    "title".to_string(),
                    json!(if t.is_empty() { "Custom Prompt" } else { t }),
                );
                node.insert("text".to_string(), json!(str_at(spec, "text")));
            } else if typ == "skill" || typ == "subskill" {
                let sid = str_at(spec, "skillId").trim().to_ascii_lowercase();
                let sk = if sid.is_empty() {
                    None
                } else {
                    skills_all.iter().find(|k| k.id == sid)
                };
                node.insert("skillId".to_string(), json!(sid));
                let st = spec
                    .get("title")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map_or_else(
                        || {
                            sk.map_or_else(
                                || {
                                    if !sid.is_empty() {
                                        sid.clone()
                                    } else if typ == "subskill" {
                                        "Sub Skill".to_string()
                                    } else {
                                        "Skill".to_string()
                                    }
                                },
                                |k| k.title.clone(),
                            )
                        },
                        str::to_string,
                    );
                let su = spec.get("use").and_then(Value::as_str).map_or_else(
                    || sk.map_or_else(String::new, |k| k.use_for.clone()),
                    str::to_string,
                );
                let stxt = spec.get("text").and_then(Value::as_str).map_or_else(
                    || sk.map_or_else(String::new, |k| k.body.clone()),
                    str::to_string,
                );
                node.insert("title".to_string(), json!(st));
                node.insert("use".to_string(), json!(su));
                node.insert("text".to_string(), json!(stxt));
                if sk.is_none()
                    || spec.get("title").is_some()
                    || spec.get("use").is_some()
                    || spec.get("text").is_some()
                {
                    node.insert(
                        "dirty".to_string(),
                        json!(
                            !str_at(spec, "title").is_empty()
                                || !str_at(spec, "use").is_empty()
                                || !str_at(spec, "text").is_empty()
                        ),
                    );
                }
            } else {
                let content = spec.get("content").or_else(|| spec.get("text"));
                let spath = str_at(spec, "path");
                let mut info = if spath.is_empty() {
                    json!({ "ok": false })
                } else {
                    inspect_path(spath)
                };
                if typ == "file"
                    && spath.is_empty()
                    && (content.is_some()
                        || !str_at(spec, "name").is_empty()
                        || !str_at(spec, "title").is_empty())
                {
                    let fname = if !str_at(spec, "name").is_empty() {
                        str_at(spec, "name")
                    } else if !str_at(spec, "title").is_empty() {
                        str_at(spec, "title")
                    } else {
                        "notes.md"
                    };
                    info = create_file(
                        paths,
                        &json!({ "managerId": raw_id, "name": fname, "content": content }),
                    );
                }
                let ok = info.get("ok").and_then(Value::as_bool) == Some(true);
                node.insert(
                    "path".to_string(),
                    json!(if ok { str_at(&info, "path") } else { spath }),
                );
                let dname = if !str_at(spec, "name").is_empty() {
                    str_at(spec, "name")
                } else if ok {
                    str_at(&info, "name")
                } else if !str_at(spec, "title").is_empty() {
                    str_at(spec, "title")
                } else if typ == "folder" {
                    "Folder"
                } else {
                    "File"
                };
                node.insert("name".to_string(), json!(dname));
                node.insert(
                    "isDir".to_string(),
                    json!(
                        typ == "folder"
                            || (ok && info.get("isDir").and_then(Value::as_bool) == Some(true))
                    ),
                );
                node.insert(
                    "preview".to_string(),
                    json!(if ok {
                        str_at(&info, "preview")
                    } else {
                        str_at(spec, "preview")
                    }),
                );
                node.insert("note".to_string(), json!(str_at(spec, "note")));
            }

            if let Some(arr) = graph["nodes"].as_array_mut() {
                arr.push(Value::Object(node));
            }
            if req.get("connect").and_then(Value::as_bool) != Some(false) {
                let explicit_to = str_at(req, "to");
                let explicit_port = str_at(req, "toPort");
                if !explicit_to.is_empty() {
                    let target_type = graph["nodes"]
                        .as_array()
                        .and_then(|a| a.iter().find(|n| str_at(n, "id") == explicit_to))
                        .map(|n| str_at(n, "type").to_string());
                    let Some(tt) = target_type else {
                        return json!({ "error": format!("Target node not found: {explicit_to}") });
                    };
                    let tp = default_to_port(typ, Some(&tt), explicit_port);
                    if let Some(earr) = graph["edges"].as_array_mut() {
                        earr.push(json!({
                            "id": uid("e"),
                            "from": nid,
                            "fromPort": "out",
                            "to": explicit_to,
                            "toPort": tp,
                        }));
                    }
                } else if let Some(hid) = hub_id
                    && typ != "subskill"
                {
                    let tp = default_to_port(typ, Some("manager"), explicit_port);
                    if let Some(earr) = graph["edges"].as_array_mut() {
                        earr.push(json!({
                            "id": uid("e"),
                            "from": nid,
                            "fromPort": "out",
                            "to": hid,
                            "toPort": tp,
                        }));
                    }
                }
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "nodeId": nid, "graph": res["graph"] })
            }
        }
        "update_node" => {
            let target_id = str_at(req, "nodeId");
            let Some(n) = graph["nodes"]
                .as_array_mut()
                .and_then(|arr| arr.iter_mut().find(|x| str_at(x, "id") == target_id))
            else {
                return json!({ "error": format!("Node not found: {target_id}") });
            };
            let ntyp = str_at(n, "type").to_string();
            let mut patch = req
                .get("patch")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            patch.remove("id");
            patch.remove("type");
            if (ntyp == "skill" || ntyp == "subskill")
                && let Some(next_sid_v) = patch.get("skillId").cloned()
            {
                let next_sid = next_sid_v
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                patch.insert("skillId".to_string(), json!(next_sid));
                if let Some(sk) = skills_all.iter().find(|k| k.id == next_sid)
                    && let Some(no) = n.as_object_mut()
                {
                    if !patch.contains_key("title") {
                        no.insert("title".to_string(), json!(sk.title));
                    }
                    if !patch.contains_key("use") {
                        no.insert("use".to_string(), json!(sk.use_for));
                    }
                    if !patch.contains_key("text") {
                        no.insert("text".to_string(), json!(sk.body));
                    }
                }
            }
            if let Some(no) = n.as_object_mut() {
                for (k, v) in &patch {
                    no.insert(k.clone(), v.clone());
                }
                if (ntyp == "skill" || ntyp == "subskill")
                    && (patch.contains_key("title")
                        || patch.contains_key("use")
                        || patch.contains_key("text"))
                {
                    no.insert("dirty".to_string(), json!(true));
                }
                if ntyp == "file" || ntyp == "folder" {
                    if let Some(pv) = patch.get("path") {
                        let ps = pv.as_str().unwrap_or("");
                        let info = if ps.is_empty() {
                            json!({ "ok": false })
                        } else {
                            inspect_path(ps)
                        };
                        let ok = info.get("ok").and_then(Value::as_bool) == Some(true);
                        let pfinal = if ok {
                            str_at(&info, "path").to_string()
                        } else {
                            ps.to_string()
                        };
                        no.insert("path".to_string(), json!(pfinal));
                        if !patch.contains_key("name") {
                            let dname = if ok {
                                str_at(&info, "name").to_string()
                            } else {
                                Path::new(&pfinal)
                                    .file_name()
                                    .and_then(|s| s.to_str())
                                    .unwrap_or(if ntyp == "folder" { "Folder" } else { "File" })
                                    .to_string()
                            };
                            no.insert("name".to_string(), json!(dname));
                        }
                        no.insert(
                            "isDir".to_string(),
                            json!(
                                ntyp == "folder"
                                    || (ok
                                        && info.get("isDir").and_then(Value::as_bool)
                                            == Some(true))
                            ),
                        );
                        no.insert(
                            "preview".to_string(),
                            json!(if ok { str_at(&info, "preview") } else { "" }),
                        );
                    }
                    let content_val = patch.get("content").or_else(|| patch.get("text"));
                    if ntyp == "file"
                        && let Some(cv) = content_val
                    {
                        let cur_path = no
                            .get("path")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let cur_name = no
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("notes.md")
                            .to_string();
                        if cur_path.is_empty() {
                            let pname = patch
                                .get("name")
                                .and_then(Value::as_str)
                                .unwrap_or(&cur_name);
                            let info = create_file(
                                paths,
                                &json!({ "managerId": raw_id, "name": pname, "content": cv }),
                            );
                            if info.get("ok").and_then(Value::as_bool) == Some(true) {
                                no.insert("path".to_string(), info["path"].clone());
                                no.insert("name".to_string(), info["name"].clone());
                                no.insert("preview".to_string(), info["preview"].clone());
                            }
                        } else if is_managed_file(paths, &cur_path) {
                            let body = cv.as_str().unwrap_or("");
                            let _ = write_atomic(Path::new(&cur_path), body.as_bytes());
                            let info = inspect_path(&cur_path);
                            if info.get("ok").and_then(Value::as_bool) == Some(true) {
                                no.insert("preview".to_string(), info["preview"].clone());
                            }
                        }
                    }
                }
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "nodeId": target_id, "graph": res["graph"] })
            }
        }
        "remove_node" => {
            let target_id = str_at(req, "nodeId");
            if hub_id.as_deref() == Some(target_id) {
                return json!({ "error": "Cannot remove the core Manager node." });
            }
            if !graph["nodes"]
                .as_array()
                .is_some_and(|arr| arr.iter().any(|x| str_at(x, "id") == target_id))
            {
                return json!({ "error": format!("Node not found: {target_id}") });
            }
            if let Some(arr) = graph["nodes"].as_array_mut() {
                arr.retain(|x| str_at(x, "id") != target_id);
            }
            if let Some(earr) = graph["edges"].as_array_mut() {
                earr.retain(|e| str_at(e, "from") != target_id && str_at(e, "to") != target_id);
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "graph": res["graph"] })
            }
        }
        "connect" => {
            let from = str_at(req, "from");
            let to = str_at(req, "to");
            let from_t = graph["nodes"]
                .as_array()
                .and_then(|a| a.iter().find(|n| str_at(n, "id") == from))
                .map(|n| str_at(n, "type").to_string());
            let to_t = graph["nodes"]
                .as_array()
                .and_then(|a| a.iter().find(|n| str_at(n, "id") == to))
                .map(|n| str_at(n, "type").to_string());
            let (Some(ft), Some(tt)) = (from_t, to_t) else {
                return json!({ "error": "Source or target node not found." });
            };
            if from == to {
                return json!({ "error": "Cannot connect a node to itself." });
            }
            let from_port = {
                let fp = str_at(req, "fromPort");
                if fp.is_empty() { "out" } else { fp }
            };
            let to_port = default_to_port(&ft, Some(&tt), str_at(req, "toPort"));
            if let Some(earr) = graph["edges"].as_array_mut()
                && !earr.iter().any(|e| {
                    str_at(e, "from") == from
                        && str_at(e, "to") == to
                        && str_at(e, "toPort") == to_port
                })
            {
                earr.push(json!({
                    "id": uid("e"),
                    "from": from,
                    "fromPort": from_port,
                    "to": to,
                    "toPort": to_port,
                }));
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "toPort": to_port, "graph": res["graph"] })
            }
        }
        "disconnect" => {
            let eid = str_at(req, "edgeId");
            let from = str_at(req, "from");
            let to = str_at(req, "to");
            let tp = str_at(req, "toPort");
            if let Some(earr) = graph["edges"].as_array_mut() {
                earr.retain(|e| {
                    if !eid.is_empty() {
                        return str_at(e, "id") != eid;
                    }
                    !(str_at(e, "from") == from
                        && str_at(e, "to") == to
                        && (tp.is_empty() || str_at(e, "toPort") == tp))
                });
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "graph": res["graph"] })
            }
        }
        "add_space" => {
            let sp = req.get("space").filter(|v| v.is_object()).unwrap_or(req);
            let space_id = uid("sp");
            let t = str_at(sp, "title");
            let w = round_i64(sp.get("w"), 340);
            let h = round_i64(sp.get("h"), 260);
            let space = json!({
                "id": space_id,
                "title": (if t.is_empty() { "Space" } else { t }).chars().take(80).collect::<String>(),
                "x": round_i64(sp.get("x"), 40),
                "y": round_i64(sp.get("y"), 40),
                "w": if w > 0 { w } else { 340 },
                "h": if h > 0 { h } else { 260 },
            });
            if let Some(sarr) = graph["spaces"].as_array_mut() {
                sarr.push(space);
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "spaceId": space_id, "graph": res["graph"] })
            }
        }
        "update_space" => {
            let space_id = str_at(req, "spaceId");
            let Some(sp) = graph["spaces"]
                .as_array_mut()
                .and_then(|arr| arr.iter_mut().find(|s| str_at(s, "id") == space_id))
            else {
                return json!({ "error": format!("Space not found: {space_id}") });
            };
            let patch = req.get("space").filter(|v| v.is_object()).unwrap_or(req);
            if let Some(so) = sp.as_object_mut() {
                if let Some(t) = patch.get("title").and_then(Value::as_str) {
                    so.insert(
                        "title".to_string(),
                        json!(
                            (if t.is_empty() { "Space" } else { t })
                                .chars()
                                .take(80)
                                .collect::<String>()
                        ),
                    );
                }
                if patch.get("x").and_then(Value::as_i64).is_some()
                    || patch.get("x").and_then(Value::as_f64).is_some()
                {
                    so.insert("x".to_string(), json!(round_i64(patch.get("x"), 0)));
                }
                if patch.get("y").and_then(Value::as_i64).is_some()
                    || patch.get("y").and_then(Value::as_f64).is_some()
                {
                    so.insert("y".to_string(), json!(round_i64(patch.get("y"), 0)));
                }
                let pw = round_i64(patch.get("w"), 0);
                if pw > 0 {
                    so.insert("w".to_string(), json!(pw));
                }
                let ph = round_i64(patch.get("h"), 0);
                if ph > 0 {
                    so.insert("h".to_string(), json!(ph));
                }
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "spaceId": space_id, "graph": res["graph"] })
            }
        }
        "remove_space" => {
            let space_id = str_at(req, "spaceId");
            if let Some(sarr) = graph["spaces"].as_array_mut() {
                sarr.retain(|s| str_at(s, "id") != space_id);
            }
            let res = save_graph(paths, &raw_id, &graph, extra_skills, extra_presets);
            if res.get("error").is_some() {
                res
            } else {
                json!({ "ok": true, "id": raw_id, "graph": res["graph"] })
            }
        }
        _ => json!({ "error": "Unknown node action." }),
    }
}

/// Build complete sidebar Manager Studio state cleanly.
pub fn list_state(
    paths: &ManagerPaths<'_>,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let (skills, presets) = load_all(paths, extra_skills, extra_presets);
    let sections = read_layout(paths, &presets);
    let managers: Vec<Value> = presets
        .iter()
        .map(|p| {
            let g = graph_file(paths, &p.id).and_then(|f| read_json_file(&f));
            let built_in = is_built_in(paths, &p.id);
            let nodes_opt = g
                .as_ref()
                .and_then(|v| v.get("nodes"))
                .and_then(Value::as_array);
            let file_nodes = nodes_opt.map_or(0, |arr| {
                arr.iter()
                    .filter(|n| matches!(str_at(n, "type"), "file" | "folder"))
                    .count()
            });
            let nodes_count = nodes_opt.map_or(2 + p.skills.len(), Vec::len);
            json!({
                "id": p.id,
                "title": p.title,
                "use": p.use_for,
                "phase": p.phase,
                "source": p.source,
                "builtIn": built_in,
                "customized": built_in && p.source == "extension",
                "level": p.level,
                "effort": p.effort,
                "minutes": p.minutes,
                "delegate": p.delegate,
                "skills": p.skills,
                "workerSkills": p.worker_skills,
                "nodesCount": nodes_count,
                "filesCount": file_nodes,
            })
        })
        .collect();
    let skill_list: Vec<Value> = skills
        .iter()
        .map(|k| {
            json!({
                "id": k.id,
                "title": k.title,
                "use": k.use_for,
                "source": k.source,
                "brain": k.brain,
                "body": k.body,
            })
        })
        .collect();
    json!({ "sections": sections, "managers": managers, "skills": skill_list })
}

struct SkillTree {
    skill_nodes: Vec<Value>,
    folder_for: BTreeMap<String, String>,
    parent_of: BTreeMap<String, String>,
    children_of: BTreeMap<String, Vec<String>>,
}

impl SkillTree {
    fn build(graph: &Value) -> Self {
        let skill_nodes: Vec<Value> = graph["nodes"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter(|n| matches!(str_at(n, "type"), "skill" | "subskill"))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        let ids: BTreeSet<&str> = skill_nodes.iter().map(|n| str_at(n, "id")).collect();
        let mut parent_of = BTreeMap::new();
        let mut children_of: BTreeMap<String, Vec<String>> = BTreeMap::new();
        if let Some(earr) = graph["edges"].as_array() {
            for e in earr {
                if str_at(e, "toPort") == "subskills" {
                    let from = str_at(e, "from");
                    let to = str_at(e, "to");
                    if ids.contains(from) && ids.contains(to) {
                        parent_of.insert(from.to_string(), to.to_string());
                        children_of
                            .entry(to.to_string())
                            .or_default()
                            .push(from.to_string());
                    }
                }
            }
        }
        let mut used_folders = BTreeSet::new();
        let mut folder_for = BTreeMap::new();
        for n in &skill_nodes {
            let nid = str_at(n, "id");
            if str_at(n, "type") == "skill" && children_of.get(nid).is_some_and(|v| !v.is_empty()) {
                let t = str_at(n, "title");
                let cleaned = t.replace(['/', '\\'], "-").trim().to_string();
                let base = if cleaned.is_empty() {
                    "Skill".to_string()
                } else {
                    cleaned
                };
                let mut name = base.clone();
                let mut i = 2usize;
                while !used_folders.insert(name.to_ascii_lowercase()) {
                    name = format!("{base} {i}");
                    i += 1;
                }
                folder_for.insert(nid.to_string(), name);
            }
        }
        Self {
            skill_nodes,
            folder_for,
            parent_of,
            children_of,
        }
    }

    fn path_of(&self, node: &Value) -> String {
        let nid = str_at(node, "id");
        if let Some(pid) = self.parent_of.get(nid)
            && let Some(folder) = self.folder_for.get(pid)
        {
            return format!("{folder}/{nid}");
        }
        if let Some(folder) = self.folder_for.get(nid) {
            return format!("{folder}/{nid}");
        }
        nid.to_string()
    }
}

fn doc_id_from_path(p: &str) -> &str {
    p.rsplit('/').next().unwrap_or(p)
}

/// Adapter: list Skill & Sub-Skill Markdown documents for one Manager.
pub fn skill_doc_list(
    paths: &ManagerPaths<'_>,
    manager_id: &str,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let Some(got) = get_graph(paths, manager_id, extra_skills, extra_presets) else {
        return json!({ "ok": false, "notes": [], "folders": [], "groups": [] });
    };
    let tree = SkillTree::build(&got["graph"]);
    let folders: Vec<String> = tree.folder_for.values().cloned().collect();
    let notes: Vec<Value> = tree
        .skill_nodes
        .iter()
        .map(|n| {
            let nid = str_at(n, "id");
            let typ = str_at(n, "type");
            let t = str_at(n, "title");
            let title = if typ == "skill" && tree.folder_for.contains_key(nid) {
                format!("{} (Main)", if t.is_empty() { "Skill" } else { t })
            } else if !t.is_empty() {
                t.to_string()
            } else if typ == "subskill" {
                "Sub Skill".to_string()
            } else {
                "Skill".to_string()
            };
            json!({
                "path": tree.path_of(n),
                "title": title,
                "summary": str_at(n, "use"),
                "color": "",
                "tags": [if typ == "subskill" { "sub-skill" } else { "skill" }],
                "links": [],
            })
        })
        .collect();
    json!({ "ok": true, "notes": notes, "folders": folders, "groups": [] })
}

/// Adapter: read one Skill / Sub-Skill note cleanly.
pub fn skill_doc_read(
    paths: &ManagerPaths<'_>,
    manager_id: &str,
    doc_path: &str,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let Some(got) = get_graph(paths, manager_id, extra_skills, extra_presets) else {
        return json!({ "ok": false, "error": "Unknown manager." });
    };
    let tree = SkillTree::build(&got["graph"]);
    let nid = doc_id_from_path(doc_path);
    let Some(node) = tree.skill_nodes.iter().find(|n| str_at(n, "id") == nid) else {
        return json!({ "ok": false, "error": "Skill not found." });
    };
    let (skills_all, _) = load_all(paths, extra_skills, extra_presets);
    let sid = str_at(node, "skillId");
    let lib_sk = if sid.is_empty() {
        None
    } else {
        skills_all.iter().find(|k| k.id == sid)
    };
    let own = str_at(node, "text");
    let body = if !own.is_empty() {
        own.to_string()
    } else if let Some(lk) = lib_sk {
        strip_subskill_section(&lk.body)
    } else {
        let t = str_at(node, "title");
        format!("# {}\n\n", if t.is_empty() { "Skill" } else { t })
    }
    .replace("\r\n", "\n")
    .replace('\r', "\n");
    let typ = str_at(node, "type");
    let mut tags = vec![if typ == "subskill" {
        "sub-skill".to_string()
    } else {
        "skill".to_string()
    }];
    if !sid.is_empty() {
        tags.push(sid.to_string());
    }
    json!({
        "ok": true,
        "path": tree.path_of(node),
        "nodeId": nid,
        "title": str_at(node, "title"),
        "summary": str_at(node, "use"),
        "tags": tags,
        "color": "",
        "body": body,
        "updated": "",
        "links": [],
    })
}

/// Adapter: save edits to a Skill / Sub-Skill document back into the Manager graph.
pub fn skill_doc_write(
    paths: &ManagerPaths<'_>,
    manager_id: &str,
    doc: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let Some(got) = get_graph(paths, manager_id, extra_skills, extra_presets) else {
        return json!({ "ok": false, "error": "Unknown manager." });
    };
    let mut graph = got["graph"].clone();
    let doc_ref = {
        let p = str_at(doc, "path");
        if p.is_empty() {
            str_at(doc, "nodeId")
        } else {
            p
        }
    };
    let nid = doc_id_from_path(doc_ref).to_string();
    let Some(node) = graph["nodes"].as_array_mut().and_then(|arr| {
        arr.iter_mut()
            .find(|n| str_at(n, "id") == nid && matches!(str_at(n, "type"), "skill" | "subskill"))
    }) else {
        return json!({ "ok": false, "error": "Skill not found." });
    };
    if let Some(no) = node.as_object_mut() {
        if let Some(t) = doc.get("title").and_then(Value::as_str) {
            let clean = t.trim().strip_suffix("(Main)").unwrap_or(t.trim()).trim();
            if !clean.is_empty() {
                no.insert(
                    "title".to_string(),
                    json!(clean.chars().take(80).collect::<String>()),
                );
            }
        }
        if let Some(b) = doc.get("body").and_then(Value::as_str) {
            no.insert(
                "text".to_string(),
                json!(b.chars().take(24_000).collect::<String>()),
            );
            no.insert("dirty".to_string(), json!(true));
        }
    }
    let saved = save_graph(paths, manager_id, &graph, extra_skills, extra_presets);
    if let Some(err) = saved.get("error") {
        return json!({ "ok": false, "error": err });
    }
    let fresh_tree = SkillTree::build(&saved["graph"]);
    let fresh_node = fresh_tree
        .skill_nodes
        .iter()
        .find(|n| str_at(n, "id") == nid);
    let path = fresh_node.map_or_else(|| nid.clone(), |n| fresh_tree.path_of(n));
    json!({
        "ok": true,
        "path": path,
        "title": fresh_node.map_or("", |n| str_at(n, "title")),
        "summary": fresh_node.map_or("", |n| str_at(n, "use")),
        "tags": [fresh_node.map_or("skill", |n| if str_at(n, "type") == "subskill" { "sub-skill" } else { "skill" })],
    })
}

/// Adapter: create a new Skill / Sub-Skill note wired cleanly into the Manager graph.
pub fn skill_doc_create(
    paths: &ManagerPaths<'_>,
    manager_id: &str,
    opts: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let Some(got) = get_graph(paths, manager_id, extra_skills, extra_presets) else {
        return json!({ "ok": false, "error": "Unknown manager." });
    };
    let mut graph = got["graph"].clone();
    let tree = SkillTree::build(&graph);
    let folder = str_at(opts, "folder").trim();
    let parent_skill_id = tree
        .folder_for
        .iter()
        .find(|(_, name)| name.eq_ignore_ascii_case(folder))
        .map(|(id, _)| id.clone());
    let typ = if parent_skill_id.is_some() {
        "subskill"
    } else {
        "skill"
    };
    let nid = uid(if typ == "subskill" { "n-sub" } else { "n-sk" });
    let raw_title = str_at(opts, "title").trim();
    let title: String = if !raw_title.is_empty() {
        raw_title.chars().take(80).collect()
    } else if typ == "subskill" {
        "Sub Skill".to_string()
    } else {
        "New Skill".to_string()
    };
    let parent_node = parent_skill_id
        .as_deref()
        .and_then(|pid| tree.skill_nodes.iter().find(|n| str_at(n, "id") == pid));
    let hub_id = graph["nodes"]
        .as_array()
        .and_then(|a| a.iter().find(|n| str_at(n, "type") == "manager"))
        .map(|n| str_at(n, "id").to_string());
    let x = parent_node.map_or(432, |pn| round_i64(pn.get("x"), 432) - 280);
    let y = if let (Some(pid), Some(pn)) = (parent_skill_id.as_deref(), parent_node) {
        let sibs = i64::try_from(tree.children_of.get(pid).map_or(0, Vec::len)).unwrap_or(0);
        round_i64(pn.get("y"), 88) + sibs * 110
    } else {
        let sk_count = i64::try_from(graph["nodes"].as_array().map_or(0, |a| {
            a.iter().filter(|n| str_at(n, "type") == "skill").count()
        }))
        .unwrap_or(0);
        88 + sk_count * 110
    };
    if let Some(arr) = graph["nodes"].as_array_mut() {
        arr.push(json!({
            "id": nid,
            "type": typ,
            "x": x,
            "y": y,
            "skillId": "",
            "title": title,
            "use": "",
            "text": format!("# {title}\n\n"),
            "dirty": true,
        }));
    }
    if let Some(pid) = parent_skill_id {
        if let Some(earr) = graph["edges"].as_array_mut() {
            earr.push(json!({
                "id": uid("e"),
                "from": nid,
                "fromPort": "out",
                "to": pid,
                "toPort": "subskills",
            }));
        }
    } else if let Some(hid) = hub_id
        && let Some(earr) = graph["edges"].as_array_mut()
    {
        earr.push(json!({
            "id": uid("e"),
            "from": nid,
            "fromPort": "out",
            "to": hid,
            "toPort": "skills",
        }));
    }
    let saved = save_graph(paths, manager_id, &graph, extra_skills, extra_presets);
    if let Some(err) = saved.get("error") {
        return json!({ "ok": false, "error": err });
    }
    let fresh = SkillTree::build(&saved["graph"]);
    let path = fresh
        .skill_nodes
        .iter()
        .find(|n| str_at(n, "id") == nid)
        .map_or_else(|| nid.clone(), |n| fresh.path_of(n));
    json!({ "ok": true, "path": path })
}

/// Adapter: remove a Skill / Sub-Skill note from the Manager graph cleanly.
pub fn skill_doc_remove(
    paths: &ManagerPaths<'_>,
    manager_id: &str,
    doc_path: &str,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
) -> Value {
    let Some(got) = get_graph(paths, manager_id, extra_skills, extra_presets) else {
        return json!({ "ok": false, "error": "Unknown manager." });
    };
    let mut graph = got["graph"].clone();
    let nid = doc_id_from_path(doc_path).to_string();
    let exists = graph["nodes"].as_array().is_some_and(|a| {
        a.iter()
            .any(|n| str_at(n, "id") == nid && matches!(str_at(n, "type"), "skill" | "subskill"))
    });
    if !exists {
        return json!({ "ok": false, "error": "Skill not found." });
    }
    if let Some(arr) = graph["nodes"].as_array_mut() {
        arr.retain(|n| str_at(n, "id") != nid);
    }
    if let Some(earr) = graph["edges"].as_array_mut() {
        earr.retain(|e| str_at(e, "from") != nid && str_at(e, "to") != nid);
    }
    let saved = save_graph(paths, manager_id, &graph, extra_skills, extra_presets);
    if let Some(err) = saved.get("error") {
        json!({ "ok": false, "error": err })
    } else {
        json!({ "ok": true })
    }
}

#[allow(clippy::too_many_lines)]
fn sync_hub_skill_port(
    graph: &mut Value,
    hub_id: Option<&str>,
    wanted_ids: &[String],
    to_port: &str,
    base_y: i64,
    all_skills: &[SkillDoc],
) {
    let valid_ids: BTreeSet<String> = all_skills.iter().map(|s| s.id.clone()).collect();
    let wanted: Vec<String> = {
        let mut out = Vec::new();
        let mut seen = BTreeSet::new();
        for sid in wanted_ids {
            if valid_ids.contains(sid) && seen.insert(sid.clone()) {
                out.push(sid.clone());
            }
        }
        out
    };
    let wanted_set: BTreeSet<String> = wanted.iter().cloned().collect();
    let mut by_sid: BTreeMap<String, Value> = BTreeMap::new();
    let mut prev_node_ids = BTreeSet::new();

    if let (Some(hid), Some(edges), Some(nodes)) = (
        hub_id,
        graph.get("edges").and_then(Value::as_array),
        graph.get("nodes").and_then(Value::as_array),
    ) {
        for e in edges {
            if str_at(e, "to") != hid || str_at(e, "toPort") != to_port {
                continue;
            }
            let from = str_at(e, "from");
            if let Some(node) = nodes
                .iter()
                .find(|n| str_at(n, "id") == from && str_at(n, "type") == "skill")
            {
                prev_node_ids.insert(from.to_string());
                let sid = str_at(node, "skillId");
                if !sid.is_empty() && !by_sid.contains_key(sid) {
                    by_sid.insert(sid.to_string(), node.clone());
                }
            }
        }
    }

    if let Some(hid) = hub_id {
        let node_snapshot = graph
            .get("nodes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Some(earr) = graph.get_mut("edges").and_then(Value::as_array_mut) {
            earr.retain(|e| {
                if str_at(e, "to") != hid || str_at(e, "toPort") != to_port {
                    return true;
                }
                let from = str_at(e, "from");
                let Some(n) = node_snapshot.iter().find(|n| str_at(n, "id") == from) else {
                    return true;
                };
                if str_at(n, "type") != "skill" {
                    return true;
                }
                let sid = str_at(n, "skillId");
                sid.is_empty() || wanted_set.contains(sid)
            });
        }
        let edges_snapshot = graph
            .get("edges")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
            narr.retain(|n| {
                let nid = str_at(n, "id");
                let sid = str_at(n, "skillId");
                if !prev_node_ids.contains(nid) || sid.is_empty() || wanted_set.contains(sid) {
                    return true;
                }
                edges_snapshot
                    .iter()
                    .any(|e| str_at(e, "from") == nid || str_at(e, "to") == nid)
            });
        }
    }

    let mut y = base_y;
    for sid in wanted {
        if let Some(existing_node) = by_sid.get(&sid) {
            let ex_id = str_at(existing_node, "id");
            if let Some(hid) = hub_id
                && let Some(earr) = graph.get_mut("edges").and_then(Value::as_array_mut)
                && !earr.iter().any(|e| {
                    str_at(e, "from") == ex_id
                        && str_at(e, "to") == hid
                        && str_at(e, "toPort") == to_port
                })
            {
                earr.push(json!({
                    "id": format!("e-{ex_id}"),
                    "from": ex_id,
                    "fromPort": "out",
                    "to": hid,
                    "toPort": to_port,
                }));
            }
            y = y.max(round_i64(existing_node.get("y"), 0) + 102);
            continue;
        }
        let sk = all_skills.iter().find(|k| k.id == sid);
        let prefix = if to_port == "worker_skills" {
            "n-wsk-"
        } else {
            "n-sk-"
        };
        let suffix = uid(&sid);
        let nid = format!("{prefix}{sid}-{}", &suffix[..suffix.len().min(4)]);
        if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
            narr.push(json!({
                "id": nid,
                "type": "skill",
                "x": 432,
                "y": y,
                "skillId": sid,
                "title": sk.map_or(sid.as_str(), |s| s.title.as_str()),
                "use": sk.map_or("", |s| s.use_for.as_str()),
                "text": sk.map_or("", |s| s.body.as_str()),
            }));
        }
        if let Some(hid) = hub_id
            && let Some(earr) = graph.get_mut("edges").and_then(Value::as_array_mut)
        {
            earr.push(json!({
                "id": format!("e-{nid}"),
                "from": nid,
                "fromPort": "out",
                "to": hid,
                "toPort": to_port,
            }));
        }
        y += 102;
    }
}

/// Dispatch AI manager tool calls (`manager_list`, `manager_get`, `manager_save`, `manager_node`,
/// `manager_section`, `manager_delete`, `manager_open`) cleanly in Rust.
#[allow(clippy::too_many_lines)]
pub fn manager_tool_call(
    paths: &ManagerPaths<'_>,
    name: &str,
    args: &Value,
    extra_skills: &[SkillDoc],
    extra_presets: &[PresetDoc],
    active_manager_id: Option<&str>,
) -> Value {
    match name {
        "manager_list" => {
            let st = list_state(paths, extra_skills, extra_presets);
            let filter = args["section"].as_str().unwrap_or("").to_ascii_lowercase();
            let mut sec_of: BTreeMap<String, (&str, &str, bool)> = BTreeMap::new();
            let sections = st["sections"].as_array().cloned().unwrap_or_default();
            for s in &sections {
                let sid = str_at(s, "id");
                let title = str_at(s, "title");
                let collapsed = s["collapsed"].as_bool().unwrap_or(false);
                if let Some(items) = s["items"].as_array() {
                    for it in items {
                        if let Some(mid) = it.as_str() {
                            sec_of.insert(mid.to_string(), (sid, title, collapsed));
                        }
                    }
                }
            }
            let rows: Vec<Value> = st["managers"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .map(|m| {
                            let mid = str_at(m, "id");
                            let (sid, stitle, _) =
                                sec_of.get(mid).copied().unwrap_or(("", "", false));
                            let built_in = m["builtIn"].as_bool().unwrap_or(false);
                            let customized = m["customized"].as_bool().unwrap_or(false);
                            let source = if built_in {
                                if customized {
                                    "built-in (edited)"
                                } else {
                                    "built-in"
                                }
                            } else {
                                "custom"
                            };
                            json!({
                                "id": mid,
                                "title": m["title"],
                                "use": m["use"],
                                "phase": m["phase"],
                                "level": m["level"],
                                "effort": m["effort"],
                                "delegate": m["delegate"],
                                "section": stitle,
                                "sectionId": sid,
                                "source": source,
                                "skills": m["skills"],
                                "nodes": m["nodesCount"],
                                "files": m["filesCount"],
                            })
                        })
                        .filter(|row| {
                            filter.is_empty()
                                || str_at(row, "sectionId").eq_ignore_ascii_case(&filter)
                                || str_at(row, "section")
                                    .to_ascii_lowercase()
                                    .contains(&filter)
                        })
                        .collect()
                })
                .unwrap_or_default();
            let sec_rows: Vec<Value> = sections
                .iter()
                .map(|s| {
                    json!({
                        "id": s["id"],
                        "title": s["title"],
                        "collapsed": s["collapsed"],
                        "count": s["items"].as_array().map_or(0, Vec::len),
                    })
                })
                .collect();
            let mut out = json!({
                "activeManagerId": active_manager_id.filter(|s| !s.is_empty()),
                "sections": sec_rows,
                "managers": rows,
            });
            if args["include_skills"].as_bool() == Some(true) {
                let sk_rows: Vec<Value> = st["skills"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .map(|k| json!({ "id": k["id"], "title": k["title"], "use": k["use"] }))
                            .collect()
                    })
                    .unwrap_or_default();
                if let Some(obj) = out.as_object_mut() {
                    obj.insert("skills".to_string(), Value::Array(sk_rows));
                }
            }
            json!({ "ok": true, "mutated": false, "result": out })
        }
        "manager_get" => {
            let id = str_at(args, "id");
            let Some(got) = get_graph(paths, id, extra_skills, extra_presets) else {
                return json!({
                    "ok": true,
                    "mutated": false,
                    "result": { "error": format!("Unknown manager \"{id}\". Call manager_list to see all available managers.") }
                });
            };
            let pr = &got["preset"];
            json!({
                "ok": true,
                "mutated": false,
                "result": {
                    "id": pr["id"],
                    "title": pr["title"],
                    "use": pr["use"],
                    "phase": pr["phase"],
                    "source": pr["source"],
                    "level": pr["level"],
                    "effort": pr["effort"],
                    "minutes": pr["minutes"],
                    "delegate": pr["delegate"],
                    "architect": pr["architect"],
                    "early": pr["early"],
                    "reopen": pr["reopen"],
                    "tests": pr["tests"],
                    "coach": pr["coach"],
                    "alone": pr["alone"],
                    "beside": pr["beside"],
                    "skills": pr["skills"],
                    "workerSkills": pr["workerSkills"],
                    "body": pr["body"],
                    "graph": got["graph"],
                }
            })
        }
        "manager_save" => {
            let clean_id = args["id"]
                .as_str()
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_default();
            let existing = if clean_id.is_empty() {
                None
            } else {
                get_graph(paths, &clean_id, extra_skills, extra_presets)
            };
            let Some(existing) = existing else {
                let mut input = json!({});
                if let Some(m) = input.as_object_mut() {
                    if !clean_id.is_empty() {
                        m.insert("id".to_string(), json!(clean_id));
                    }
                    for (ak, pk) in [
                        ("title", "title"),
                        ("use", "use"),
                        ("prompt", "prompt"),
                        ("phase", "phase"),
                        ("skills", "skills"),
                        ("worker_skills", "workerSkills"),
                        ("files", "files"),
                        ("level", "level"),
                        ("effort", "effort"),
                        ("minutes", "minutes"),
                        ("delegate", "delegate"),
                        ("architect", "architect"),
                        ("early", "early"),
                        ("reopen", "reopen"),
                        ("tests", "tests"),
                        ("coach", "coach"),
                        ("alone", "alone"),
                        ("beside", "beside"),
                        ("section_id", "sectionId"),
                    ] {
                        if let Some(v) = args.get(ak)
                            && !v.is_null()
                        {
                            m.insert(pk.to_string(), v.clone());
                        }
                    }
                }
                let created = create_manager(paths, &input, extra_skills, extra_presets);
                if created.get("error").is_some() {
                    return json!({ "ok": true, "mutated": false, "result": created });
                }
                return json!({
                    "ok": true,
                    "mutated": true,
                    "result": {
                        "saved": true,
                        "created": true,
                        "id": created["id"],
                        "title": created["preset"]["title"],
                        "use": created["preset"]["use"],
                    }
                });
            };

            let mut graph = existing["graph"].clone();
            let hub_id = graph["nodes"]
                .as_array()
                .and_then(|a| a.iter().find(|n| str_at(n, "type") == "manager"))
                .map(|n| str_at(n, "id").to_string());
            if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut)
                && let Some(hub) = narr.iter_mut().find(|n| str_at(n, "type") == "manager")
                && let Some(hm) = hub.as_object_mut()
            {
                for k in [
                    "title",
                    "use",
                    "phase",
                    "level",
                    "effort",
                    "minutes",
                    "delegate",
                    "architect",
                    "early",
                    "reopen",
                    "tests",
                    "coach",
                    "alone",
                    "beside",
                ] {
                    if let Some(v) = args.get(k)
                        && !v.is_null()
                    {
                        hm.insert(k.to_string(), v.clone());
                    }
                }
            }
            if let Some(prompt_val) = args.get("prompt").filter(|v| !v.is_null()) {
                let mut found_prompt = false;
                if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut)
                    && let Some(pnode) = narr.iter_mut().find(|n| str_at(n, "type") == "prompt")
                    && let Some(pm) = pnode.as_object_mut()
                {
                    pm.insert("text".to_string(), prompt_val.clone());
                    found_prompt = true;
                }
                if !found_prompt {
                    let pid = "n-prompt".to_string();
                    if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
                        narr.push(json!({
                            "id": pid,
                            "type": "prompt",
                            "x": 60,
                            "y": 90,
                            "title": "System Prompt",
                            "text": prompt_val,
                        }));
                    }
                    if let (Some(hid), Some(earr)) = (
                        hub_id.as_deref(),
                        graph.get_mut("edges").and_then(Value::as_array_mut),
                    ) {
                        earr.push(json!({
                            "id": format!("e-{}", uid("p")),
                            "from": pid,
                            "fromPort": "out",
                            "to": hid,
                            "toPort": "prompt",
                        }));
                    }
                }
            }
            let (all_skills, _) = load_all(paths, extra_skills, extra_presets);
            if let Some(sarr) = args.get("skills").and_then(Value::as_array) {
                let wanted: Vec<String> = sarr
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect();
                sync_hub_skill_port(
                    &mut graph,
                    hub_id.as_deref(),
                    &wanted,
                    "skills",
                    88,
                    &all_skills,
                );
            }
            if let Some(warr) = args.get("worker_skills").and_then(Value::as_array) {
                let wanted: Vec<String> = warr
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect();
                sync_hub_skill_port(
                    &mut graph,
                    hub_id.as_deref(),
                    &wanted,
                    "worker_skills",
                    380,
                    &all_skills,
                );
            }
            if let Some(files_arr) = args.get("files").and_then(Value::as_array) {
                let mut existing_paths: BTreeSet<String> = graph["nodes"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter(|n| matches!(str_at(n, "type"), "file" | "folder"))
                            .map(|n| str_at(n, "path").to_ascii_lowercase())
                            .collect()
                    })
                    .unwrap_or_default();
                let mut y = 380i64;
                for fval in files_arr {
                    let Some(fp) = fval.as_str() else {
                        continue;
                    };
                    let info = inspect_path(fp);
                    let ok = info["ok"].as_bool().unwrap_or(false);
                    let resolved = if ok {
                        str_at(&info, "path").to_string()
                    } else {
                        fp.to_string()
                    };
                    if resolved.is_empty() || !existing_paths.insert(resolved.to_ascii_lowercase())
                    {
                        continue;
                    }
                    let nid = format!("n-ctx-{}", &uid("c")[..6]);
                    let is_dir = ok && info["isDir"].as_bool().unwrap_or(false);
                    if let Some(narr) = graph.get_mut("nodes").and_then(Value::as_array_mut) {
                        narr.push(json!({
                            "id": nid,
                            "type": if is_dir { "folder" } else { "file" },
                            "x": 60,
                            "y": y,
                            "path": resolved,
                            "name": if ok { info["name"].clone() } else { json!(resolved) },
                            "isDir": is_dir,
                            "preview": if ok { info["preview"].clone() } else { json!("") },
                            "note": "",
                        }));
                    }
                    if let (Some(hid), Some(earr)) = (
                        hub_id.as_deref(),
                        graph.get_mut("edges").and_then(Value::as_array_mut),
                    ) {
                        earr.push(json!({
                            "id": format!("e-{nid}"),
                            "from": nid,
                            "fromPort": "out",
                            "to": hid,
                            "toPort": "context",
                        }));
                    }
                    y += 120;
                }
            }
            let saved = save_graph(paths, &clean_id, &graph, extra_skills, extra_presets);
            if saved.get("error").is_some() {
                return json!({ "ok": true, "mutated": false, "result": saved });
            }
            if let Some(sec_id) = args["section_id"].as_str().filter(|s| !s.is_empty()) {
                let _ = manage_section(
                    paths,
                    &json!({ "action": "move_manager", "managerId": clean_id, "sectionId": sec_id }),
                    extra_skills,
                    extra_presets,
                );
            }
            json!({
                "ok": true,
                "mutated": true,
                "result": {
                    "saved": true,
                    "updated": true,
                    "id": saved["id"],
                    "title": saved["preset"]["title"],
                    "use": saved["preset"]["use"],
                }
            })
        }
        "manager_node" => {
            let mut patch = serde_json::Map::new();
            for (ak, pk) in [
                ("title", "title"),
                ("name", "name"),
                ("use", "use"),
                ("text", "text"),
                ("skill_id", "skillId"),
                ("path", "path"),
                ("note", "note"),
                ("x", "x"),
                ("y", "y"),
                ("w", "w"),
                ("h", "h"),
                ("phase", "phase"),
                ("level", "level"),
                ("effort", "effort"),
                ("minutes", "minutes"),
                ("delegate", "delegate"),
            ] {
                if let Some(v) = args.get(ak)
                    && !v.is_null()
                {
                    patch.insert(pk.to_string(), v.clone());
                }
            }
            let req = json!({
                "managerId": args["id"],
                "action": args["action"],
                "nodeId": args["node_id"],
                "from": args["from"],
                "to": args["to"],
                "toPort": args["to_port"],
                "edgeId": args["edge_id"],
                "spaceId": args["space_id"],
                "connect": args["connect"],
                "node": {
                    "type": args["node_type"],
                    "title": args["title"],
                    "name": args["name"],
                    "use": args["use"],
                    "text": args["text"],
                    "skillId": args["skill_id"],
                    "path": args["path"],
                    "note": args["note"],
                    "x": args["x"],
                    "y": args["y"],
                    "w": args["w"],
                    "h": args["h"],
                },
                "patch": Value::Object(patch),
                "space": {
                    "title": args["title"],
                    "x": args["x"],
                    "y": args["y"],
                    "w": args["w"],
                    "h": args["h"],
                }
            });
            let res = mutate_node(paths, &req, extra_skills, extra_presets);
            let mutated = res.get("error").is_none();
            json!({ "ok": true, "mutated": mutated, "result": res })
        }
        "manager_section" => {
            let res = manage_section(
                paths,
                &json!({
                    "action": args["action"],
                    "id": args["section_id"],
                    "sectionId": args["section_id"],
                    "title": args["title"],
                    "collapsed": args["collapsed"],
                    "managerId": args["manager_id"],
                    "index": args["index"],
                }),
                extra_skills,
                extra_presets,
            );
            let mutated = res.get("error").is_none();
            json!({ "ok": true, "mutated": mutated, "result": res })
        }
        "manager_delete" => {
            let res = delete_manager(paths, str_at(args, "id"), extra_skills, extra_presets);
            let mutated = res.get("error").is_none();
            json!({ "ok": true, "mutated": mutated, "result": res })
        }
        "manager_open" => {
            let raw_id = args["id"]
                .as_str()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if !raw_id.is_empty()
                && get_graph(paths, &raw_id, extra_skills, extra_presets).is_none()
            {
                return json!({
                    "ok": true,
                    "mutated": false,
                    "result": { "error": format!("Unknown manager \"{}\".", args["id"].as_str().unwrap_or("")) }
                });
            }
            let node_id = args["node_id"].as_str().filter(|s| !s.is_empty());
            json!({
                "ok": true,
                "mutated": false,
                "open": true,
                "id": if raw_id.is_empty() { Value::Null } else { json!(raw_id) },
                "nodeId": node_id,
            })
        }
        _ => {
            json!({ "ok": true, "mutated": false, "result": { "error": "Unknown manager tool." } })
        }
    }
}
