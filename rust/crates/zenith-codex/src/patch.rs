//! Multi-file `apply_patch` parser and 4-pass Unicode-normalized hunk applicator
//! adapted from `openai/codex` (`codex-apply-patch`) and Zenith `patch.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;
use zenith_core::{Result, ZenithError};

const BEGIN_PATCH: &str = "*** Begin Patch";
const END_PATCH: &str = "*** End Patch";

static HEREDOC_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^apply_patch\b.*<<-?\s*['"]?(\w+)['"]?\s*$"#).expect("valid heredoc regex")
});
static HEADER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\*\*\* (Add|Delete|Update) File: (.+)$").expect("header regex"));
static MOVE_TO_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\*\*\* Move to: (.+)$").expect("move_to regex"));

/// Line change kind inside a patch hunk.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HunkLineKind {
    /// Context line (` `) unchanged in target file.
    Context,
    /// Line removed (`-`) from target file.
    Remove,
    /// Line added (`+`) to target file.
    Add,
}

/// One line inside an update hunk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HunkLine {
    pub kind: HunkLineKind,
    pub text: String,
}

/// One `@@` hunk inside an update operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hunk {
    pub header: String,
    pub lines: Vec<HunkLine>,
    pub eof: bool,
}

/// Single parsed file operation inside an `apply_patch` payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PatchOp {
    Add {
        path: String,
        lines: Vec<String>,
    },
    Delete {
        path: String,
    },
    Update {
        path: String,
        move_to: Option<String>,
        hunks: Vec<Hunk>,
    },
}

/// Target file summary returned by [`patch_targets`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PatchTarget {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

/// Parse an `apply_patch` text envelope (including optional `apply_patch <<'EOF'` heredocs).
#[allow(clippy::too_many_lines)]
pub fn parse_patch(text: &str) -> Result<Vec<PatchOp>> {
    let normalized = text.replace("\r\n", "\n");
    let mut lines: Vec<&str> = normalized.split('\n').collect();
    trim_blank_edges(&mut lines);

    if let Some(&first) = lines.first()
        && let Some(caps) = HEREDOC_RE.captures(first)
    {
        let marker = caps.get(1).map_or("", |m| m.as_str());
        lines.remove(0);
        if lines.last().is_some_and(|l| *l == marker) {
            lines.pop();
        }
        trim_blank_edges(&mut lines);
    }

    if lines.first().copied() != Some(BEGIN_PATCH) {
        return Err(ZenithError::Patch(format!(
            "The patch must start with \"{BEGIN_PATCH}\"."
        )));
    }
    if lines.last().copied() != Some(END_PATCH) {
        return Err(ZenithError::Patch(format!(
            "The patch must end with \"{END_PATCH}\"."
        )));
    }

    let body = &lines[1..lines.len().saturating_sub(1)];
    let mut ops = Vec::new();
    let mut i = 0;

    while i < body.len() {
        let Some(caps) = HEADER_RE.captures(body[i]) else {
            return Err(ZenithError::Patch(format!(
                "Line {} of the patch is not a file header (*** Add File: path, *** Update File: path or *** Delete File: path): {}",
                i + 2,
                body[i].chars().take(80).collect::<String>()
            )));
        };
        let kind = caps.get(1).map_or("", |m| m.as_str());
        let file_path = caps.get(2).map_or("", |m| m.as_str()).trim().to_string();
        i += 1;

        match kind {
            "Delete" => ops.push(PatchOp::Delete { path: file_path }),
            "Add" => {
                let mut content = Vec::new();
                while i < body.len() && !HEADER_RE.is_match(body[i]) {
                    let row = body[i];
                    let Some(stripped) = row.strip_prefix('+') else {
                        return Err(ZenithError::Patch(format!(
                            "In \"Add File: {file_path}\" every line starts with \"+\": {}",
                            row.chars().take(80).collect::<String>()
                        )));
                    };
                    content.push(stripped.to_string());
                    i += 1;
                }
                ops.push(PatchOp::Add {
                    path: file_path,
                    lines: content,
                });
            }
            "Update" => {
                let mut move_to = None;
                if i < body.len()
                    && let Some(mv) = MOVE_TO_RE.captures(body[i])
                {
                    move_to = Some(mv.get(1).map_or("", |m| m.as_str()).trim().to_string());
                    i += 1;
                }

                let mut hunks: Vec<Hunk> = Vec::new();
                while i < body.len() && !HEADER_RE.is_match(body[i]) {
                    let row = body[i];
                    if let Some(after) = row.strip_prefix("@@") {
                        hunks.push(Hunk {
                            header: after.trim().to_string(),
                            lines: Vec::new(),
                            eof: false,
                        });
                        i += 1;
                        continue;
                    }
                    if row == "*** End of File" {
                        if let Some(cur) = hunks.last_mut() {
                            cur.eof = true;
                        }
                        i += 1;
                        continue;
                    }
                    let parsed_line = if row.is_empty() {
                        HunkLine {
                            kind: HunkLineKind::Context,
                            text: String::new(),
                        }
                    } else if let Some(rest) = row.strip_prefix(' ') {
                        HunkLine {
                            kind: HunkLineKind::Context,
                            text: rest.to_string(),
                        }
                    } else if let Some(rest) = row.strip_prefix('-') {
                        HunkLine {
                            kind: HunkLineKind::Remove,
                            text: rest.to_string(),
                        }
                    } else if let Some(rest) = row.strip_prefix('+') {
                        HunkLine {
                            kind: HunkLineKind::Add,
                            text: rest.to_string(),
                        }
                    } else {
                        return Err(ZenithError::Patch(format!(
                            "In \"Update File: {file_path}\" a line starts with something other than a space, \"-\", \"+\" or \"@@\": {}",
                            row.chars().take(80).collect::<String>()
                        )));
                    };

                    if hunks.is_empty() {
                        hunks.push(Hunk {
                            header: String::new(),
                            lines: Vec::new(),
                            eof: false,
                        });
                    }
                    if let Some(cur) = hunks.last_mut() {
                        cur.lines.push(parsed_line);
                    }
                    i += 1;
                }

                if hunks.is_empty() && move_to.is_none() {
                    return Err(ZenithError::Patch(format!(
                        "\"Update File: {file_path}\" changes nothing."
                    )));
                }
                ops.push(PatchOp::Update {
                    path: file_path,
                    move_to,
                    hunks,
                });
            }
            _ => {}
        }
    }

    if ops.is_empty() {
        return Err(ZenithError::Patch("The patch changes nothing.".to_string()));
    }
    Ok(ops)
}

fn trim_blank_edges(lines: &mut Vec<&str>) {
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
}

/// Normalize smart quotes, en/em dashes, and non-breaking spaces to ASCII equivalents
/// (Codex `codex-apply-patch/src/seek_sequence.rs` pass 4).
pub fn normalize_unicode_punctuation(input: &str) -> String {
    input
        .chars()
        .map(|c| match c {
            '\u{2010}'..='\u{2015}' | '\u{2212}' => '-',
            '\u{2018}'..='\u{201B}' => '\'',
            '\u{201C}'..='\u{201F}' => '"',
            '\u{00A0}' | '\u{2002}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}' => ' ',
            other => other,
        })
        .collect()
}

#[derive(Clone, Copy)]
enum MatchPass {
    Exact,
    TrimEnd,
    TrimBoth,
    UnicodeNormalized,
}

fn lines_equal(pass: MatchPass, a: &str, b: &str) -> bool {
    match pass {
        MatchPass::Exact => a == b,
        MatchPass::TrimEnd => a.trim_end() == b.trim_end(),
        MatchPass::TrimBoth => a.trim() == b.trim(),
        MatchPass::UnicodeNormalized => {
            normalize_unicode_punctuation(a.trim()) == normalize_unicode_punctuation(b.trim())
        }
    }
}

fn seek_sequence(src: &[&str], seq: &[String], from: usize, at_end: bool) -> Option<usize> {
    if seq.is_empty() {
        return Some(from);
    }
    if seq.len() > src.len() {
        return None;
    }
    let passes = [
        MatchPass::Exact,
        MatchPass::TrimEnd,
        MatchPass::TrimBoth,
        MatchPass::UnicodeNormalized,
    ];
    for pass in passes {
        if at_end
            && let Some(at) = src.len().checked_sub(seq.len())
            && at >= from
            && seq
                .iter()
                .enumerate()
                .all(|(k, s)| lines_equal(pass, src[at + k], s))
        {
            return Some(at);
        }
        let limit = src.len() - seq.len();
        for at in from..=limit {
            if seq
                .iter()
                .enumerate()
                .all(|(k, s)| lines_equal(pass, src[at + k], s))
            {
                return Some(at);
            }
        }
    }
    None
}

fn find_header_line(src: &[&str], needle: &str, from: usize) -> Option<usize> {
    let passes = [
        MatchPass::Exact,
        MatchPass::TrimEnd,
        MatchPass::TrimBoth,
        MatchPass::UnicodeNormalized,
    ];
    for pass in passes {
        for (idx, line) in src.iter().enumerate().skip(from) {
            if lines_equal(pass, line, needle) {
                return Some(idx);
            }
        }
    }
    None
}

/// Apply parsed update `hunks` to `text`, preserving existing line ending style (`\r\n` vs `\n`)
/// and whether the file ended with a trailing newline.
struct PendingEdit {
    at: usize,
    del: usize,
    ins: Vec<String>,
}

pub fn apply_hunks(text: &str, hunks: &[Hunk], label: &str) -> Result<String> {
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let normalized = text.replace("\r\n", "\n");
    let mut src: Vec<&str> = if text.is_empty() {
        Vec::new()
    } else {
        normalized.split('\n').collect()
    };
    let ends_with_newline = src.len() > 1 && src.last().is_some_and(|l| l.is_empty());
    if ends_with_newline {
        src.pop();
    }

    let mut edits = Vec::new();
    let mut cursor = 0;

    for (n, h) in hunks.iter().enumerate() {
        if !h.header.is_empty() {
            let Some(at) = find_header_line(&src, &h.header, cursor) else {
                return Err(ZenithError::Patch(format!(
                    "{label}: the line \"{}\" after \"@@\" is not in the file (from where the earlier part of the patch ended).",
                    h.header.chars().take(80).collect::<String>()
                )));
            };
            cursor = at + 1;
        }

        let before: Vec<String> = h
            .lines
            .iter()
            .filter(|l| l.kind != HunkLineKind::Add)
            .map(|l| l.text.clone())
            .collect();
        let after: Vec<String> = h
            .lines
            .iter()
            .filter(|l| l.kind != HunkLineKind::Remove)
            .map(|l| l.text.clone())
            .collect();

        if before.is_empty() {
            let at = if h.header.is_empty() {
                src.len()
            } else {
                cursor
            };
            edits.push(PendingEdit {
                at,
                del: 0,
                ins: after,
            });
            continue;
        }

        let Some(at) = seek_sequence(&src, &before, cursor, h.eof) else {
            let preview: Vec<String> = before
                .iter()
                .take(3)
                .map(|l| format!("\"{}\"", l.chars().take(60).collect::<String>()))
                .collect();
            return Err(ZenithError::Patch(format!(
                "{label}: part {} of {} does not match the file. Read the file again and write the patch from what it says now. The lines it looked for start with: {}",
                n + 1,
                hunks.len(),
                preview.join(", ")
            )));
        };

        edits.push(PendingEdit {
            at,
            del: before.len(),
            ins: after,
        });
        cursor = at + before.len();
    }

    let mut out: Vec<String> = src.into_iter().map(str::to_string).collect();
    for edit in edits.into_iter().rev() {
        out.splice(edit.at..edit.at + edit.del, edit.ins);
    }

    let joined = out.join(eol);
    if !out.is_empty() && (ends_with_newline || text.is_empty()) {
        Ok(format!("{joined}{eol}"))
    } else {
        Ok(joined)
    }
}

/// Extract touched file targets from raw patch text for pre-flight file ownership checks.
pub fn patch_targets(text: &str) -> Vec<PatchTarget> {
    let Ok(ops) = parse_patch(text) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for op in ops {
        match op {
            PatchOp::Add { path, lines } => out.push(PatchTarget {
                path,
                content: Some(lines.join("\n")),
            }),
            PatchOp::Delete { path } => out.push(PatchTarget {
                path,
                content: None,
            }),
            PatchOp::Update { path, move_to, .. } => {
                out.push(PatchTarget {
                    path,
                    content: None,
                });
                if let Some(dest) = move_to {
                    out.push(PatchTarget {
                        path: dest,
                        content: None,
                    });
                }
            }
        }
    }
    out
}

/// In-memory net turn diff tracker matching Codex `TurnDiffTracker` invariants.
#[derive(Debug, Default)]
pub struct TurnFileTracker {
    originals: BTreeMap<String, Option<String>>,
    latest: BTreeMap<String, Option<String>>,
}

impl TurnFileTracker {
    /// Record an atomic pre-write snapshot (preserving the very first content seen this turn).
    pub fn record_before(&mut self, path: &Path, existing: Option<String>) {
        let key = path.to_string_lossy().into_owned();
        self.originals.entry(key).or_insert(existing);
    }

    /// Record committed post-write state.
    pub fn record_after(&mut self, path: &Path, updated: Option<String>) {
        let key = path.to_string_lossy().into_owned();
        self.latest.insert(key, updated);
    }

    /// Return ordered paths whose final state differs from turn baseline.
    pub fn dirty_paths(&self) -> Vec<String> {
        self.latest
            .iter()
            .filter_map(|(path, after)| {
                let before = self.originals.get(path).and_then(Option::as_ref);
                if before == after.as_ref() {
                    None
                } else {
                    Some(path.clone())
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_applies_unicode_normalized_patch_preserving_crlf() {
        let patch = "*** Begin Patch\n*** Update File: foo.ts\n@@\n-const t = \u{201C}Zenith \u{2014} v2\u{201D};\n+const t = \"Zenith - Rust\";\n*** End Patch";
        let ops = parse_patch(patch).unwrap();
        let PatchOp::Update { hunks, .. } = &ops[0] else {
            panic!("expected update op");
        };
        let src = "const t = \"Zenith - v2\";\r\n";
        let updated = apply_hunks(src, hunks, "Update File: foo.ts").unwrap();
        assert_eq!(updated, "const t = \"Zenith - Rust\";\r\n");
    }

    #[test]
    fn parses_heredoc_and_eof_anchor() {
        let patch = "apply_patch <<'EOF'\n*** Begin Patch\n*** Add File: a.txt\n+hello\n*** Update File: b.txt\n-old\n+new\n*** End of File\n*** Delete File: c.txt\n*** End Patch\nEOF";
        let ops = parse_patch(patch).unwrap();
        assert_eq!(ops.len(), 3);
        let targets = patch_targets(patch);
        assert_eq!(targets[0].content.as_deref(), Some("hello"));
    }
}
