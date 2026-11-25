//! Conversation-to-Markdown exporter matching `app/renderer/transcript.js`.

use crate::secrets;
use serde_json::Value;
use std::collections::BTreeMap;

fn format_changed_section(group: &Value) -> String {
    let Some(files) = group.get("files").and_then(Value::as_array) else {
        return String::new();
    };
    if files.is_empty() {
        return String::new();
    }
    let mut out = vec!["_Files this turn changed:_".to_string(), String::new()];
    for f in files {
        let Some(fo) = f.as_object() else {
            continue;
        };
        let raw_path = fo.get("path").and_then(Value::as_str).unwrap_or("");
        let clean_path = raw_path.replace('`', "'");
        let status = match fo.get("status").and_then(Value::as_str).unwrap_or("") {
            "added" => "new",
            "deleted" => "deleted",
            _ => "changed",
        };
        let counts = if let (Some(add), Some(del)) = (
            fo.get("add").and_then(Value::as_i64),
            fo.get("del").and_then(Value::as_i64),
        ) {
            format!(", +{add} −{del}")
        } else {
            String::new()
        };
        out.push(format!("- `{clean_path}` ({status}{counts})"));
    }
    if let Some(more) = group.get("more").and_then(Value::as_u64)
        && more > 0
    {
        out.push(format!("- … and {more} more"));
    }
    out.join("\n")
}

pub fn to_markdown(messages: &[Value], opts: &Value) -> String {
    let apply_mask = opts
        .as_object()
        .and_then(|o| o.get("mask"))
        .and_then(Value::as_bool)
        == Some(true);

    let mut changed_by_idx: BTreeMap<usize, Vec<&Value>> = BTreeMap::new();
    if let Some(ch_arr) = opts
        .as_object()
        .and_then(|o| o.get("changed"))
        .and_then(Value::as_array)
    {
        for grp in ch_arr {
            if let Some(after) = grp
                .get("after")
                .and_then(Value::as_u64)
                .and_then(|n| usize::try_from(n).ok())
            {
                changed_by_idx.entry(after).or_default().push(grp);
            }
        }
    }

    let mut lines: Vec<String> = vec!["# Conversation".to_string()];
    for (idx, msg) in messages.iter().enumerate() {
        let Some(obj) = msg.as_object() else {
            continue;
        };
        let role = obj.get("role").and_then(Value::as_str).unwrap_or("");
        if role != "user" && role != "assistant" {
            continue;
        }
        lines.push(if role == "user" { "## You" } else { "## Zen" }.to_string());
        let raw_content = obj
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let content = if apply_mask {
            secrets::mask(raw_content)
        } else {
            raw_content.to_string()
        };
        if !content.is_empty() {
            lines.push(content);
        }
        if let Some(atts) = obj.get("attachments").and_then(Value::as_array)
            && !atts.is_empty()
        {
            let names: Vec<String> = atts
                .iter()
                .filter_map(|a| {
                    a.as_object()
                        .and_then(|o| o.get("name"))
                        .and_then(Value::as_str)
                        .or_else(|| a.as_str())
                })
                .filter(|s| !s.is_empty())
                .map(|s| s.replace('`', "'"))
                .collect();
            if !names.is_empty() {
                lines.push(format!("_Attached: {}_", names.join(", ")));
            }
        }
        if let Some(groups) = changed_by_idx.get(&idx) {
            for g in groups {
                let sec = format_changed_section(g);
                if !sec.is_empty() {
                    lines.push(sec);
                }
            }
        }
    }

    format!("{}\n", lines.join("\n\n"))
}
