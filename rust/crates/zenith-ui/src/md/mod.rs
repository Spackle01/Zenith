//! Markdown, Obsidian, code highlighting, and diagram engine matching `app/renderer/md.js`.

pub mod blocks;
pub mod diagrams;
pub mod inline;

use blocks::{SplitBlock, blocks, split_blocks, tidy};
use diagrams::{DiagramOut, build_diagram};
use inline::inline;

pub use inline::InlineCtx;

/// Render full Markdown document to safe HTML `<div class="md">...</div>`.
pub fn render(src: &str, ctx: InlineCtx<'_>) -> String {
    let plain = src.replace("\r\n", "\n").replace('\r', "\n");
    let text = if ctx.obs || ctx.wiki {
        plain
    } else {
        tidy(&plain)
    };
    let lines: Vec<&str> = text.split('\n').collect();
    format!("<div class=\"md\">{}</div>", blocks(&lines, ctx))
}

/// Split document into block descriptors using UTF-16 code unit offsets.
pub fn split(src: &str, obsidian: bool) -> Vec<SplitBlock> {
    split_blocks(src, obsidian)
}

/// Render inline markdown string (chat status / headings / cards).
pub fn inline_html(src: &str, ctx: InlineCtx<'_>) -> String {
    inline(src, ctx)
}

/// Build structured diagram/chart specification for DOM mounting in `md.js`.
pub fn diagram(kind: &str, src: &str, avail: f64, uid: u64) -> Option<DiagramOut> {
    build_diagram(kind, src, avail, uid)
}

/// Build encoded `data:image/svg+xml` URL if raw snippet contains `<svg`.
pub fn svg_data_uri(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let is_svg_tag = bytes.windows(4).enumerate().any(|(i, w)| {
        w.eq_ignore_ascii_case(b"<svg")
            && bytes.get(i + 4).is_some_and(|&b| b.is_ascii_whitespace() || b == b'>')
    });
    if !is_svg_tag {
        return None;
    }
    let mut out = String::from("data:image/svg+xml;charset=utf-8,");
    for &b in bytes {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                out.push(char::from(b));
            }
            _ => {
                use std::fmt::Write as _;
                let _ = write!(out, "%{b:02X}");
            }
        }
    }
    Some(out)
}
