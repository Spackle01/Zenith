use crate::runtime_helpers::{
    link_presets, normalize_preset, normalize_skill, read_plugin_assets, scan_markdown_tree,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::path::Path;

fn paths(value: &Value) -> Vec<String> {
    match value {
        Value::String(path) => vec![path.as_str()],
        Value::Array(paths) => paths.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
    .into_iter()
    .map(str::trim)
    .filter(|path| !path.is_empty())
    .map(String::from)
    .collect()
}

fn strings(value: &Value) -> BTreeSet<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

fn skills_from_files(root: &Path, plugin: &str, files: &Value) -> Result<Vec<Value>, String> {
    let mut ids = BTreeSet::new();
    let mut skills = Vec::new();
    for item in scan_markdown_tree(root, &paths(files))? {
        let mut raw = json!(item.head);
        raw["body"] = json!(item.body);
        if let Some(mut skill) = normalize_skill(plugin, &raw, &item.fallback, &ids)? {
            if let Some(id) = skill["id"].as_str() {
                ids.insert(id.to_owned());
            }
            skill["file"] = json!(item.rel);
            skills.push(skill);
        }
    }
    Ok(skills)
}

fn presets_from_files(
    root: &Path,
    plugin: &str,
    files: &Value,
    skills: &[Value],
    options: &Value,
) -> Result<Vec<Value>, String> {
    let own_skills = skills
        .iter()
        .filter_map(|skill| skill["id"].as_str())
        .map(String::from)
        .collect();
    let builtins = strings(&options["builtinSkills"]);
    let mut ids = BTreeSet::new();
    let mut presets = Vec::new();
    for item in scan_markdown_tree(root, &paths(files))? {
        let mut raw = json!(item.head);
        raw["body"] = json!(item.body);
        if let Some(preset) =
            normalize_preset(plugin, &raw, &item.fallback, &own_skills, &builtins, &ids)?
        {
            if let Some(id) = preset["id"].as_str() {
                ids.insert(id.to_owned());
            }
            presets.push(preset);
        }
    }
    Ok(link_presets(
        plugin,
        &presets,
        &strings(&options["knownPresets"]),
    ))
}

/// Load declarative plugin contributions without invoking the plugin's JavaScript.
pub fn load(root: &Path, plugin: &str, options: &Value) -> Result<Value, String> {
    let manifest = &options["manifest"];
    let z = &manifest["z"];
    let pkg = &options["pkg"];
    let d = &pkg["dsh"];
    let mut notes = Vec::new();
    if truthy(&d["client"]) && !truthy(&z["renderer"]) {
        if truthy(&z["main"]) || truthy(&pkg["main"]) || d["bundle"].get("patch").is_some() {
            notes.push("Its browser UI (settings page, dashboard) is not shown in Zenith.");
        } else {
            return Err(format!(
                "Plugin \"{plugin}\" ships a React/Vue dsh.client UI, which Zenith does not render. Supply zenith.renderer (a function(api) UI script) or use a plugin without a client."
            ));
        }
    }
    let unsupported: Vec<_> = manifest["unsupportedInject"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if !unsupported.is_empty() {
        let services = unsupported.join(", ");
        return Err(format!(
            "Plugin \"{plugin}\" requires DeepSeek Harness service \"{services}\", not supported by Zenith."
        ));
    }
    let skills = skills_from_files(root, plugin, &z["skills"])?;
    let presets = presets_from_files(root, plugin, &z["presets"], &skills, options)?;
    let instructions = read_plugin_assets(root, &paths(&z["instructions"]), "instructions")?;
    let styles = read_plugin_assets(root, &paths(&z["styles"]), "styles")?;
    let mut script = String::new();
    if let Some(renderer) = z.get("renderer") {
        let renderer = renderer
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("Plugin \"{plugin}\" has an empty renderer."))?;
        script = read_plugin_assets(root, &[renderer.to_owned()], "renderer")?
            .into_iter()
            .next()
            .unwrap_or_default();
    }
    Ok(
        json!({ "skills": skills, "presets": presets, "instructions": instructions, "styles": styles, "script": script, "notes": notes }),
    )
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}
