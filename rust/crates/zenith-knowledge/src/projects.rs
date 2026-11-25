//! Project folder registry and auto-creation logic matching `app/projects.cjs`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use zenith_core::fsutil::write_json;
use zenith_core::textutil::is_dir;

const MAX_NAME: usize = 60;

fn is_win_reserved(stem: &str) -> bool {
    let low = stem.to_ascii_lowercase();
    matches!(
        low.as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

/// Sanitize user-facing project name.
pub fn clean_name(raw: &str) -> Option<String> {
    let collapsed: String = raw
        .chars()
        .map(|c| if (c as u32) < 0x20 { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let trimmed: String = collapsed.chars().take(MAX_NAME).collect();
    let final_s = trimmed.trim().to_string();
    (!final_s.is_empty()).then_some(final_s)
}

/// Convert display name to safe folder segment on disk.
pub fn folder_name(name: &str) -> Option<String> {
    let replaced: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if (c as u32) < 0x20 => '-',
            c => c,
        })
        .collect();
    let collapsed = replaced
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_start_matches('.')
        .trim_end_matches(['.', ' '])
        .to_string();
    if collapsed.is_empty() {
        return None;
    }
    let first_seg = collapsed.split('.').next().unwrap_or("");
    if is_win_reserved(first_seg) {
        return None;
    }
    Some(collapsed.chars().take(MAX_NAME).collect())
}

/// Registered workspace project record.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectRecord {
    pub id: String,
    pub name: String,
    pub path: String,
}

/// Persisted projects state stored at `userData/projects.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProjectsState {
    #[serde(default)]
    pub projects: Vec<ProjectRecord>,
    #[serde(default)]
    pub active: String,
    #[serde(default)]
    pub brain: String,
    #[serde(default)]
    pub last: std::collections::BTreeMap<String, String>,
}

fn same_path(a: &str, b: &str) -> bool {
    let pa = fs::canonicalize(a).unwrap_or_else(|_| PathBuf::from(a));
    let pb = fs::canonicalize(b).unwrap_or_else(|_| PathBuf::from(b));
    let sa = pa.to_string_lossy().replace('\\', "/");
    let sb = pb.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        sa.eq_ignore_ascii_case(&sb)
    } else {
        sa == sb
    }
}

/// Load persisted projects state from `file`.
pub fn load_state(file: &Path) -> ProjectsState {
    let mut st: ProjectsState = fs::read_to_string(file)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if !st.projects.iter().any(|p| p.id == st.active) {
        st.active = st
            .projects
            .first()
            .map(|p| p.id.clone())
            .unwrap_or_default();
    }
    st
}

/// Save persisted projects state atomically.
pub fn save_state(file: &Path, state: &ProjectsState) -> Result<(), String> {
    let val = serde_json::to_value(state).map_err(|e| e.to_string())?;
    write_json(file, &val, true).map_err(|e| e.to_string())
}

/// Return active project when its directory exists on disk.
pub fn active_project(state: &ProjectsState) -> Option<&ProjectRecord> {
    state
        .projects
        .iter()
        .find(|p| p.id == state.active && is_dir(Path::new(&p.path)))
}

/// Ensure a project folder exists (only creating under `base_dir` if no project is active).
pub fn ensure_project(
    state_file: &Path,
    base_dir: &Path,
    suggested_name: &str,
    uid: &str,
) -> Result<(bool, ProjectRecord), String> {
    let mut st = load_state(state_file);
    if let Some(cur) = active_project(&st).cloned() {
        return Ok((false, cur));
    }
    let base_name = clean_name(suggested_name).unwrap_or_else(|| "Design System".to_string());
    for i in 1..100 {
        let cand = if i == 1 {
            base_name.clone()
        } else {
            let prefix: String = base_name.chars().take(MAX_NAME - 4).collect();
            format!("{} {i}", prefix.trim())
        };
        let Some(dir_seg) = folder_name(&cand) else {
            continue;
        };
        let target = base_dir.join(dir_seg);
        let target_str = target.to_string_lossy().into_owned();
        let name_used = st
            .projects
            .iter()
            .any(|p| p.name.eq_ignore_ascii_case(&cand));
        let path_used =
            st.projects.iter().any(|p| same_path(&p.path, &target_str)) || target.exists();
        if name_used || path_used {
            continue;
        }
        fs::create_dir_all(&target).map_err(|_| "The folder could not be made.".to_string())?;
        let rec = ProjectRecord {
            id: uid.to_string(),
            name: cand,
            path: target_str,
        };
        st.last.insert(st.active.clone(), st.brain.clone());
        st.active.clone_from(&rec.id);
        st.brain = st.last.get(&rec.id).cloned().unwrap_or_default();
        st.projects.push(rec.clone());
        save_state(state_file, &st)?;
        return Ok((true, rec));
    }
    Err("Could not create project folder.".to_string())
}

fn load_effective_state(file: &Path, legacy_path: Option<&Path>) -> ProjectsState {
    if let Ok(raw) = fs::read_to_string(file)
        && let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw)
        && val.get("projects").is_some_and(serde_json::Value::is_array)
    {
        return load_state(file);
    }
    let mut st = ProjectsState::default();
    if let Some(leg_p) = legacy_path
        && is_dir(leg_p)
    {
        let leg_str = leg_p.to_string_lossy().into_owned();
        let base = leg_p
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let name = clean_name(&base).unwrap_or_else(|| "Project".to_string());
        let rec = ProjectRecord {
            id: "plegacy".to_string(),
            name,
            path: leg_str,
        };
        st.active.clone_from(&rec.id);
        st.projects.push(rec);
    }
    st
}

fn activate_record(st: &mut ProjectsState, project_id: &str) {
    if st.active != project_id {
        st.last.insert(st.active.clone(), st.brain.clone());
        st.active = project_id.to_string();
        st.brain = st.last.get(project_id).cloned().unwrap_or_default();
    }
}

/// Dispatch full project registry CRUD matching `app/projects.cjs`.
#[allow(clippy::too_many_lines)]
pub fn projects_op(
    cmd: &str,
    state_file: &Path,
    legacy_path: Option<&Path>,
    base_dir: &Path,
    p: &serde_json::Value,
    uid: &str,
) -> serde_json::Value {
    use serde_json::json;
    let mut st = load_effective_state(state_file, legacy_path);
    match cmd {
        "list" => {
            let list: Vec<serde_json::Value> = st
                .projects
                .iter()
                .map(|pr| {
                    json!({
                        "id": pr.id,
                        "name": pr.name,
                        "path": pr.path,
                        "exists": is_dir(Path::new(&pr.path)),
                        "last": st.last.get(&pr.id).cloned().unwrap_or_default(),
                    })
                })
                .collect();
            json!({
                "active": st.active,
                "brain": st.brain,
                "base": base_dir.to_string_lossy().into_owned(),
                "projects": list,
            })
        }
        "active" => active_project(&st)
            .and_then(|pr| serde_json::to_value(pr).ok())
            .unwrap_or(serde_json::Value::Null),
        "activePath" => active_project(&st).map_or(serde_json::Value::Null, |pr| json!(pr.path)),
        "selectedBrain" => json!(st.brain),
        "find" => {
            let id = p.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
            st.projects
                .iter()
                .find(|pr| pr.id == id)
                .and_then(|pr| serde_json::to_value(pr).ok())
                .unwrap_or(serde_json::Value::Null)
        }
        "create" => {
            let raw = p.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
            let Some(clean) = clean_name(raw) else {
                return json!({ "ok": false, "error": "Give the project a name." });
            };
            let Some(dir_name) = folder_name(&clean) else {
                return json!({ "ok": false, "error": "Give the project a name." });
            };
            if st.projects.iter().any(|pr| pr.name.eq_ignore_ascii_case(&clean)) {
                return json!({ "ok": false, "error": "There is a project with that name already." });
            }
            let target = base_dir.join(dir_name);
            let target_str = target.to_string_lossy().into_owned();
            if st.projects.iter().any(|pr| same_path(&pr.path, &target_str)) {
                return json!({ "ok": false, "error": "There is a project in that folder already." });
            }
            if fs::create_dir_all(&target).is_err() {
                return json!({ "ok": false, "error": "The folder could not be made." });
            }
            let rec = ProjectRecord {
                id: uid.to_string(),
                name: clean,
                path: target_str,
            };
            st.projects.push(rec.clone());
            activate_record(&mut st, &rec.id);
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true, "project": rec })
        }
        "ensure" => {
            let name = p.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
            if let Some(cur) = active_project(&st).cloned() {
                return json!({ "ok": true, "created": false, "project": cur });
            }
            if !state_file.exists() && !st.projects.is_empty() {
                let _ = save_state(state_file, &st);
            }
            match ensure_project(state_file, base_dir, name, uid) {
                Ok((created, project)) => {
                    json!({ "ok": true, "created": created, "notify": created, "project": project })
                }
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        "add" => {
            let dir = p.get("dir").and_then(serde_json::Value::as_str).unwrap_or("");
            let name = p.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
            if dir.is_empty() || !is_dir(Path::new(dir)) {
                return json!({ "ok": false, "error": "That folder does not exist." });
            }
            if let Some(idx) = st.projects.iter().position(|pr| same_path(&pr.path, dir)) {
                if let Some(clean) = clean_name(name) {
                    st.projects[idx].name = clean;
                }
                let id = st.projects[idx].id.clone();
                activate_record(&mut st, &id);
                let _ = save_state(state_file, &st);
                return json!({ "ok": true, "notify": true, "project": st.projects[idx] });
            }
            let base = Path::new(dir)
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let mut clean = clean_name(name)
                .or_else(|| clean_name(&base))
                .unwrap_or_else(|| "Project".to_string());
            if st.projects.iter().any(|pr| pr.name.eq_ignore_ascii_case(&clean)) {
                let prefix: String = clean.chars().take(MAX_NAME - 3).collect();
                clean = format!("{prefix} 2");
            }
            let rec = ProjectRecord {
                id: uid.to_string(),
                name: clean,
                path: dir.to_string(),
            };
            st.projects.push(rec.clone());
            activate_record(&mut st, &rec.id);
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true, "project": rec })
        }
        "rename" => {
            let id = p.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
            let raw = p.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
            let clean = clean_name(raw);
            let Some(pos) = st.projects.iter().position(|pr| pr.id == id) else {
                return json!({ "ok": false, "error": "That project does not exist." });
            };
            let Some(clean) = clean else {
                return json!({ "ok": false, "error": "Give the project a name." });
            };
            if st.projects.iter().any(|pr| pr.id != id && pr.name.eq_ignore_ascii_case(&clean)) {
                return json!({ "ok": false, "error": "There is a project with that name already." });
            }
            st.projects[pos].name = clean;
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true })
        }
        "remove" => {
            let id = p.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
            let Some(at) = st.projects.iter().position(|pr| pr.id == id) else {
                return json!({ "ok": false, "error": "That project does not exist." });
            };
            st.projects.remove(at);
            st.last.remove(id);
            if st.active == id {
                st.active = st.projects.first().map(|pr| pr.id.clone()).unwrap_or_default();
                st.brain = if st.active.is_empty() {
                    String::new()
                } else {
                    st.last.get(&st.active).cloned().unwrap_or_default()
                };
            }
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true })
        }
        "select" => {
            let id = p.get("id").and_then(serde_json::Value::as_str).unwrap_or("");
            let Some(pr) = st.projects.iter().find(|pr| pr.id == id).cloned() else {
                return json!({ "ok": false, "error": "That project does not exist." });
            };
            if !is_dir(Path::new(&pr.path)) {
                return json!({ "ok": false, "error": "That project's folder is gone." });
            }
            activate_record(&mut st, &pr.id);
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true })
        }
        "pickBrain" => {
            let name = p.get("name").and_then(serde_json::Value::as_str).unwrap_or("");
            st.brain = name.to_string();
            if !st.active.is_empty() {
                st.last.insert(st.active.clone(), st.brain.clone());
            }
            let _ = save_state(state_file, &st);
            json!({ "ok": true, "notify": true })
        }
        _ => json!({ "ok": false, "error": "Unknown projects op." }),
    }
}
