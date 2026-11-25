//! Diagram & chart DOM/SVG spec builders matching `app/renderer/md.js`.

use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::f64::consts::PI;
use std::fmt::Write as _;

use super::blocks::indent_of;

trait IntoAttr {
    fn into_attr(self) -> String;
}

impl IntoAttr for &str {
    fn into_attr(self) -> String {
        self.to_string()
    }
}

impl IntoAttr for String {
    fn into_attr(self) -> String {
        self
    }
}

impl IntoAttr for &String {
    fn into_attr(self) -> String {
        self.clone()
    }
}

impl IntoAttr for f64 {
    fn into_attr(self) -> String {
        self.to_string()
    }
}

impl IntoAttr for i64 {
    fn into_attr(self) -> String {
        self.to_string()
    }
}

impl IntoAttr for i32 {
    fn into_attr(self) -> String {
        self.to_string()
    }
}

impl IntoAttr for usize {
    fn into_attr(self) -> String {
        self.to_string()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DomSpec {
    pub t: &'static str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub svg: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub a: Vec<(&'static str, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub s: Vec<(&'static str, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub txt: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub c: Vec<DomSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag_id: Option<&'static str>,
}

impl DomSpec {
    fn html(tag: &'static str, cls: &str) -> Self {
        let mut a = Vec::new();
        if !cls.is_empty() {
            a.push(("class", cls.to_string()));
        }
        Self {
            t: tag,
            svg: false,
            a,
            s: Vec::new(),
            txt: None,
            c: Vec::new(),
            tag_id: None,
        }
    }

    fn svg_el(tag: &'static str) -> Self {
        Self {
            t: tag,
            svg: true,
            a: Vec::new(),
            s: Vec::new(),
            txt: None,
            c: Vec::new(),
            tag_id: None,
        }
    }

    fn attr(mut self, k: &'static str, v: impl IntoAttr) -> Self {
        self.a.push((k, v.into_attr()));
        self
    }

    fn style(mut self, k: &'static str, v: impl IntoAttr) -> Self {
        self.s.push((k, v.into_attr()));
        self
    }

    fn text(mut self, t: impl Into<String>) -> Self {
        self.txt = Some(t.into());
        self
    }

    fn push(&mut self, child: DomSpec) {
        self.c.push(child);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HoverSpec {
    Line {
        width: f64,
        pad_x: f64,
        pts: Vec<[f64; 2]>,
        tips: Vec<String>,
    },
    Donut {
        total: String,
        items: Vec<DonutHoverItem>,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct DonutHoverItem {
    pub pct: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiagramOut {
    pub root: DomSpec,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hover: Option<HoverSpec>,
}

#[allow(clippy::cast_precision_loss)]
fn u2f(n: usize) -> f64 {
    n as f64
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn f2u_floor(x: f64) -> usize {
    if x <= 0.0 { 0 } else { x.floor() as usize }
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn f2u_round(x: f64) -> usize {
    if x <= 0.0 { 0 } else { x.round() as usize }
}

#[allow(clippy::cast_possible_truncation)]
fn f2i_ceil(x: f64) -> i64 {
    x.ceil() as i64
}

fn clip(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let count = s.chars().count();
    if count <= max_chars {
        return s.to_string();
    }
    let keep = max_chars.saturating_sub(1).max(1);
    let head: String = chars.by_ref().take(keep).collect();
    format!("{head}\u{2026}")
}

fn measure(text: &str, bold: bool) -> f64 {
    u2f(text.encode_utf16().count()) * if bold { 7.1 } else { 6.5 }
}

fn fit_text(label: &str, natural: f64, room: f64) -> String {
    if natural <= room {
        return label.to_string();
    }
    let char_count = label.chars().count().max(1);
    let per = natural / u2f(char_count);
    let keep = f2u_floor(room / per).max(4);
    clip(label, keep)
}

fn wrap_label(label: &str, max_line_px: f64, max_lines: usize, bold: bool) -> Vec<String> {
    let normalized = label.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return vec![String::new()];
    }
    let full_w = measure(&normalized, bold);
    if full_w <= max_line_px || max_lines <= 1 {
        return vec![fit_text(&normalized, full_w, max_line_px)];
    }
    let mut tokens = Vec::new();
    for word in normalized.split(' ') {
        if measure(word, bold) <= max_line_px {
            tokens.push(word.to_string());
        } else {
            let mut start = 0;
            for (idx, ch) in word.char_indices() {
                if matches!(ch, '/' | '.' | '_' | '-') {
                    let end = idx + ch.len_utf8();
                    tokens.push(word[start..end].to_string());
                    start = end;
                }
            }
            if start < word.len() {
                tokens.push(word[start..].to_string());
            } else if start == 0 {
                tokens.push(word.to_string());
            }
        }
    }
    let mut lines = Vec::new();
    let mut cur = String::new();
    for (idx, tok) in tokens.iter().enumerate() {
        let joiner = if !cur.is_empty() && !cur.ends_with(['/', '.', '_', '-']) {
            " "
        } else {
            ""
        };
        let cand = format!("{cur}{joiner}{tok}");
        if cur.is_empty() || measure(&cand, bold) <= max_line_px {
            cur = cand;
            continue;
        }
        if lines.len() + 1 >= max_lines {
            let rest = format!("{cur}{joiner}{}", tokens[idx..].join(" "));
            let rw = measure(&rest, bold);
            lines.push(fit_text(&rest, rw, max_line_px));
            cur.clear();
            break;
        }
        lines.push(std::mem::replace(&mut cur, tok.clone()));
    }
    if !cur.is_empty() {
        let cw = measure(&cur, bold);
        lines.push(fit_text(&cur, cw, max_line_px));
    }
    lines.truncate(max_lines);
    lines
}

struct TreeRow {
    depth: usize,
    label: String,
}

fn tree_svg(rows: &[TreeRow], avail: f64) -> DomSpec {
    const ROW: f64 = 27.0;
    const PAD: f64 = 10.0;
    const INDENT: f64 = 17.0;
    const DOT: f64 = 3.0;
    let list = &rows[..rows.len().min(80)];
    let deepest = list.iter().map(|r| r.depth).max().unwrap_or(0);
    let room = avail.max(160.0) - PAD * 2.0 - u2f(deepest) * INDENT - 18.0;
    let total_w = (PAD * 2.0 + u2f(deepest) * INDENT + 18.0 + room)
        .min(760.0)
        .min(avail)
        .max(180.0);
    let total_h = PAD * 2.0 + u2f(list.len()) * ROW;
    let wi = f2i_ceil(total_w);
    let hi = f2i_ceil(total_h);
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", format!("0 0 {wi} {hi}"))
        .attr("width", wi)
        .attr("height", hi)
        .attr("class", "md-svg")
        .attr("role", "img");
    let mut lines = DomSpec::svg_el("g").attr("class", "md-dg-edges");
    let mut nodes = DomSpec::svg_el("g").attr("class", "md-dg-nodes");
    let mut parent_y: Vec<Option<f64>> = vec![None; deepest + 1];
    for (idx, row) in list.iter().enumerate() {
        let depth = row.depth.min(deepest);
        let pos_y = PAD + u2f(idx) * ROW + ROW / 2.0;
        let pos_x = PAD + u2f(depth) * INDENT;
        if depth > 0
            && let Some(py) = parent_y[depth - 1]
        {
            let px = PAD + u2f(depth - 1) * INDENT + DOT;
            let rad = ((pos_x - px) * 0.4).clamp(2.0, 5.0);
            let path_d = format!(
                "M {px} {py} V {} Q {px} {pos_y} {} {pos_y} H {}",
                pos_y - rad,
                px + rad,
                pos_x - DOT - 4.0
            );
            lines.push(
                DomSpec::svg_el("path")
                    .attr("d", path_d)
                    .attr("class", "md-edge"),
            );
        }
        parent_y[depth] = Some(pos_y);
        let mut group = DomSpec::svg_el("g").attr("class", format!("md-dg-node t{}", depth.min(5)));
        group.push(
            DomSpec::svg_el("circle")
                .attr("cx", pos_x - DOT - 2.0)
                .attr("cy", pos_y)
                .attr("r", DOT)
                .attr("class", "md-node-dot"),
        );
        let lbl_cls = if depth == 0 {
            "md-label root"
        } else {
            "md-label"
        };
        let txt = fit_text(
            &row.label,
            measure(&row.label, depth == 0),
            total_w - pos_x - PAD,
        );
        group.push(
            DomSpec::svg_el("text")
                .attr("x", pos_x)
                .attr("y", pos_y + 1.0)
                .attr("class", lbl_cls)
                .attr("dominant-baseline", "middle")
                .text(txt),
        );
        nodes.push(group);
    }
    svg.push(lines);
    svg.push(nodes);
    svg
}

#[derive(Default)]
struct MmRawNode {
    label: String,
    kids: Vec<usize>,
    d: usize,
    tw: f64,
    w: f64,
    x: f64,
    y: f64,
}

fn mindmap_walk(
    idx: usize,
    depth: usize,
    nodes: &mut [MmRawNode],
    levels: &mut Vec<Vec<usize>>,
    leaf: &mut usize,
) {
    const PAD: f64 = 12.0;
    const ROW: f64 = 34.0;
    const BH: f64 = 28.0;
    let tw = measure(&nodes[idx].label, depth == 0) + 18.0;
    let w = tw.clamp(46.0, 190.0);
    nodes[idx].d = depth;
    nodes[idx].tw = tw;
    nodes[idx].w = w;
    if levels.len() <= depth {
        levels.resize_with(depth + 1, Vec::new);
    }
    levels[depth].push(idx);
    let kids = nodes[idx].kids.clone();
    if kids.is_empty() {
        nodes[idx].y = PAD + u2f(*leaf) * ROW + BH / 2.0;
        *leaf += 1;
    } else {
        for &c in &kids {
            mindmap_walk(c, depth + 1, nodes, levels, leaf);
        }
        let first_y = nodes[kids[0]].y;
        let last_y = nodes[*kids.last().unwrap_or(&kids[0])].y;
        nodes[idx].y = f64::midpoint(first_y, last_y);
    }
}

#[allow(clippy::too_many_lines)]
fn mindmap_svg(src: &str, avail: f64) -> Option<DomSpec> {
    const PAD: f64 = 12.0;
    const ROW: f64 = 34.0;
    const BH: f64 = 28.0;
    const GAP: f64 = 20.0;
    let mut rows = Vec::new();
    for raw in src.split('\n') {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with("%%") || trimmed.starts_with("//") {
            continue;
        }
        let mut s = raw.trim_start_matches([' ', '\t']);
        if let Some(after) = s.strip_prefix(['-', '*', '+', '\u{2022}']) {
            let clean = after.trim_start_matches([' ', '\t']);
            if clean.len() < after.len() {
                s = clean;
            }
        }
        let text = s.trim();
        if !text.is_empty() {
            rows.push(TreeRow {
                depth: indent_of(raw).div_ceil(2),
                label: text.to_string(),
            });
        }
    }
    if rows.is_empty() {
        return None;
    }
    rows.truncate(160);
    let origin = rows.iter().map(|r| r.depth).min().unwrap_or(0);
    for r in &mut rows {
        r.depth = r.depth.saturating_sub(origin);
    }

    let mut nodes = vec![MmRawNode {
        label: rows[0].label.clone(),
        ..MmRawNode::default()
    }];
    let mut stack = vec![0usize];
    for r in &rows[1..] {
        let d = r.depth.min(stack.len());
        stack.truncate(d + 1);
        let parent_idx = *stack.last().unwrap_or(&0);
        let idx = nodes.len();
        nodes.push(MmRawNode {
            label: r.label.clone(),
            ..MmRawNode::default()
        });
        nodes[parent_idx].kids.push(idx);
        stack.push(idx);
    }

    let mut levels: Vec<Vec<usize>> = Vec::new();
    let mut leaf = 0usize;
    mindmap_walk(0, 0, &mut nodes, &mut levels, &mut leaf);

    let level_w: Vec<f64> = levels
        .iter()
        .map(|list| list.iter().map(|&i| nodes[i].w).fold(0.0, f64::max))
        .collect();
    let natural =
        PAD * 2.0 + level_w.iter().sum::<f64>() + GAP * u2f(levels.len().saturating_sub(1));
    if natural > avail * 1.02 {
        return Some(tree_svg(&rows, avail));
    }

    let mut xs = Vec::with_capacity(levels.len());
    let mut cursor = PAD;
    for w in &level_w {
        xs.push(cursor);
        cursor += w + GAP;
    }
    for n in &mut nodes {
        n.x = xs[n.d];
    }
    let w = cursor - GAP + PAD;
    let h = PAD * 2.0 + u2f(leaf.max(1)) * ROW - (ROW - BH);
    let wi = f2i_ceil(w);
    let hi = f2i_ceil(h);
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", format!("0 0 {wi} {hi}"))
        .attr("width", wi)
        .attr("height", hi)
        .attr("class", "md-svg")
        .attr("role", "img");
    let mut g_edges = DomSpec::svg_el("g").attr("class", "md-dg-edges");
    let mut g_nodes = DomSpec::svg_el("g").attr("class", "md-dg-nodes");
    for n in &nodes {
        for &ci in &n.kids {
            let c = &nodes[ci];
            let x1 = n.x + n.w;
            let y1 = n.y;
            let x2 = c.x;
            let y2 = c.y;
            let dx = ((x2 - x1) * 0.5).max(16.0);
            g_edges.push(
                DomSpec::svg_el("path")
                    .attr(
                        "d",
                        format!(
                            "M {x1} {y1} C {} {y1}, {} {y2}, {x2} {y2}",
                            x1 + dx,
                            x2 - dx
                        ),
                    )
                    .attr("class", "md-edge"),
            );
        }
    }
    for n in &nodes {
        let mut g = DomSpec::svg_el("g").attr("class", format!("md-dg-node d{}", n.d.min(5)));
        g.push(
            DomSpec::svg_el("rect")
                .attr("x", n.x)
                .attr("y", n.y - BH / 2.0)
                .attr("width", n.w)
                .attr("height", BH)
                .attr("rx", 8)
                .attr("class", "md-node"),
        );
        g.push(
            DomSpec::svg_el("text")
                .attr("x", n.x + 9.0)
                .attr("y", n.y + 1.0)
                .attr("class", "md-label")
                .attr("dominant-baseline", "middle")
                .text(fit_text(&n.label, n.tw - 18.0, n.w - 16.0)),
        );
        g_nodes.push(g);
    }
    svg.push(g_edges);
    svg.push(g_nodes);
    Some(svg)
}

fn split_top_level(s: &str, delim: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    let mut q: Option<char> = None;
    let mut prev = '\0';
    for ch in s.chars() {
        if let Some(qc) = q {
            cur.push(ch);
            if ch == qc && prev != '\\' {
                q = None;
            }
            prev = ch;
            continue;
        }
        if ch == '"' || ch == '\'' {
            q = Some(ch);
            cur.push(ch);
            prev = ch;
            continue;
        }
        if matches!(ch, '[' | '(' | '{') {
            depth += 1;
        } else if matches!(ch, ']' | ')' | '}') && depth > 0 {
            depth -= 1;
        } else if ch == delim && depth == 0 {
            if !cur.trim().is_empty() {
                out.push(cur.trim().to_string());
            }
            cur.clear();
            prev = ch;
            continue;
        }
        cur.push(ch);
        prev = ch;
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn match_flow_op(rest: &str) -> Option<(usize, String)> {
    // Handles:
    //   `-->|lbl|`, `==>|lbl|`, `-.->|lbl|`, `→|lbl|`
    //   `-- lbl -->`, `-. lbl .->`
    //   `-->`, `->`, `==>`, `=>`, `-.->`, `→`, `⟶`, ` --- `
    let try_pipe = |arrow_len: usize| -> Option<(usize, String)> {
        let after = &rest[arrow_len..];
        let trimmed = after.trim_start_matches([' ', '\t']);
        let ws = after.len() - trimmed.len();
        if let Some(inside) = trimmed.strip_prefix('|')
            && let Some(end) = inside.find(['|', '\n'])
            && inside.as_bytes().get(end) == Some(&b'|')
        {
            return Some((
                arrow_len + ws + 1 + end + 1,
                inside[..end].trim().to_string(),
            ));
        }
        None
    };

    // Dotted arrow `-.->` / `-..->`
    if let Some(after) = rest.strip_prefix("-.") {
        let mut dots = 0;
        let b = after.as_bytes();
        while dots < b.len() && b[dots] == b'.' {
            dots += 1;
        }
        if b.get(dots) == Some(&b'-') && b.get(dots + 1) == Some(&b'>') {
            let len = 2 + dots + 2;
            if let Some(p) = try_pipe(len) {
                return Some(p);
            }
            return Some((len, String::new()));
        }
        // Dotted labeled: `-. lbl .->`
        if let Some(space) = after.strip_prefix(' ').or_else(|| after.strip_prefix('\t')) {
            if let Some(rel) = space.find(".->").or_else(|| space.find("..->")) {
                let lbl = &space[..rel];
                if !lbl.contains(['|', '>', '\n']) && !lbl.trim().is_empty() {
                    let arrow_tail = if space[rel..].starts_with("..->") {
                        4
                    } else {
                        3
                    };
                    let ws_consumed = after.len() - space.len();
                    return Some((2 + ws_consumed + rel + arrow_tail, lbl.trim().to_string()));
                }
            }
        }
    }

    // Thick arrows `===>`, `==>`
    let eqs = rest.bytes().take_while(|&b| b == b'=').count();
    if eqs >= 2 && rest.as_bytes().get(eqs) == Some(&b'>') {
        let len = eqs + 1;
        if let Some(p) = try_pipe(len) {
            return Some(p);
        }
        return Some((len, String::new()));
    }

    // Dash arrows `--->`, `-->`, `->`
    let dashes = rest.bytes().take_while(|&b| b == b'-').count();
    if (1..=3).contains(&dashes) && rest.as_bytes().get(dashes) == Some(&b'>') {
        let len = dashes + 1;
        if let Some(p) = try_pipe(len) {
            return Some(p);
        }
        return Some((len, String::new()));
    }
    if dashes >= 2 && rest.as_bytes().get(dashes) == Some(&b'>') {
        return Some((dashes + 1, String::new()));
    }
    // `-- lbl -->`
    if let Some(after) = rest.strip_prefix("--")
        && let Some(first) = after.chars().next()
        && first.is_whitespace()
    {
        let body = after.trim_start();
        let ws = after.len() - body.len();
        if let Some(arrow_pos) = body.find("-->") {
            let lbl = &body[..arrow_pos];
            if !lbl.contains(['|', '>', '\n']) && !lbl.trim().is_empty() {
                return Some((2 + ws + arrow_pos + 3, lbl.trim().to_string()));
            }
        }
    }
    if let Some(after) = rest.strip_prefix("=>") {
        let _ = after;
        return Some((2, String::new()));
    }
    if rest.starts_with('\u{2192}') || rest.starts_with('\u{27F6}') {
        let alen = rest.chars().next().map_or(3, char::len_utf8);
        if let Some(p) = try_pipe(alen) {
            return Some(p);
        }
        return Some((alen, String::new()));
    }
    // `\s+---\s+`
    let trimmed = rest.trim_start_matches([' ', '\t']);
    let lead_ws = rest.len() - trimmed.len();
    if lead_ws > 0
        && let Some(after_dash) = trimmed.strip_prefix("---")
        && after_dash.chars().next().is_some_and(char::is_whitespace)
    {
        let after_ws = after_dash.trim_start_matches([' ', '\t']);
        let trail_ws = after_dash.len() - after_ws.len();
        return Some((lead_ws + 3 + trail_ws, String::new()));
    }
    None
}

fn split_flow_chain(stmt: &str) -> (Vec<String>, Vec<String>) {
    let mut parts = Vec::new();
    let mut labels = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    let mut q: Option<char> = None;
    let mut i = 0usize;
    let mut prev = '\0';
    while i < stmt.len() {
        let ch = stmt[i..].chars().next().unwrap_or('\0');
        let clen = ch.len_utf8();
        if let Some(qc) = q {
            cur.push(ch);
            if ch == qc && prev != '\\' {
                q = None;
            }
            prev = ch;
            i += clen;
            continue;
        }
        if ch == '"' || ch == '\'' {
            q = Some(ch);
            cur.push(ch);
            prev = ch;
            i += clen;
            continue;
        }
        if matches!(ch, '[' | '(' | '{') {
            depth += 1;
            cur.push(ch);
            prev = ch;
            i += clen;
            continue;
        }
        if matches!(ch, ']' | ')' | '}') && depth > 0 {
            depth -= 1;
            cur.push(ch);
            prev = ch;
            i += clen;
            continue;
        }
        if depth == 0
            && let Some((len, lbl)) = match_flow_op(&stmt[i..])
        {
            parts.push(cur.trim().to_string());
            labels.push(lbl);
            cur.clear();
            prev = '\0';
            i += len;
            continue;
        }
        cur.push(ch);
        prev = ch;
        i += clen;
    }
    if !cur.trim().is_empty() || !parts.is_empty() {
        parts.push(cur.trim().to_string());
    }
    (parts, labels)
}

#[derive(Clone)]
struct FlowNode {
    label: String,
    shape: &'static str,
    order: usize,
    lines: Vec<String>,
    w: f64,
    h: f64,
}

#[derive(Clone)]
struct FlowEdge {
    from: String,
    to: String,
    label: String,
}

#[derive(Clone)]
struct PlacedNode {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    lines: Vec<String>,
}

fn clean_flow_label(s: &str) -> String {
    let t = s.trim();
    if t.len() >= 2
        && ((t.starts_with('"') && t.ends_with('"')) || (t.starts_with('\'') && t.ends_with('\'')))
    {
        t[1..t.len() - 1].trim().to_string()
    } else {
        t.to_string()
    }
}

fn parse_node_token(raw: &str) -> Option<(String, String, &'static str, bool)> {
    let t = raw.trim().trim_end_matches(';').trim();
    if t.is_empty() {
        return None;
    }
    let idx = t.find(['[', '(', '{']);
    let Some(open_pos) = idx else {
        let id = clean_flow_label(t);
        return Some((id.clone(), id, "box", false));
    };
    let head = &t[..open_pos];
    if head.contains([']', ')', '}']) {
        let id = clean_flow_label(t);
        return Some((id.clone(), id, "box", false));
    }
    let tail = t[open_pos..].trim_end();
    let pairs: &[(&str, &str, &str)] = &[
        ("((", "))", "round"),
        ("([", "])", "round"),
        ("[[", "]]", "box"),
        ("[(", ")]", "box"),
        ("{{", "}}", "diamond"),
        ("[", "]", "box"),
        ("(", ")", "round"),
        ("{", "}", "diamond"),
    ];
    for &(op, cl, shape) in pairs {
        if let Some(inner) = tail.strip_prefix(op).and_then(|s| s.strip_suffix(cl)) {
            let id = clean_flow_label(head);
            let lbl = clean_flow_label(inner);
            let shown = if lbl.is_empty() { id.clone() } else { lbl };
            return Some((id, shown, shape, true));
        }
    }
    let id = clean_flow_label(t);
    Some((id.clone(), id, "box", false))
}

fn is_skip_flow_line(line: &str) -> bool {
    let low = line.to_ascii_lowercase();
    let word = low
        .split(|c: char| c.is_whitespace() || c == ':')
        .next()
        .unwrap_or("");
    matches!(
        word,
        "subgraph"
            | "end"
            | "classdef"
            | "class"
            | "style"
            | "linkstyle"
            | "click"
            | "acctitle"
            | "accdescr"
    )
}

fn flow_list_el(nodes: &HashMap<String, FlowNode>, ids: &[String], edges: &[FlowEdge]) -> DomSpec {
    let mut box_el = DomSpec::html("div", "md-edges");
    let label_of = |id: &str| {
        nodes
            .get(id)
            .map_or_else(|| id.to_string(), |n| n.label.clone())
    };
    let rows: Vec<FlowEdge> = if edges.is_empty() {
        ids.iter()
            .map(|id| FlowEdge {
                from: id.clone(),
                to: String::new(),
                label: String::new(),
            })
            .collect()
    } else {
        edges.to_vec()
    };
    for e in rows {
        let mut row = DomSpec::html("div", "md-edge-row");
        row.push(DomSpec::html("span", "md-edge-node").text(label_of(&e.from)));
        if !e.to.is_empty() {
            let arrow_txt = if e.label.is_empty() {
                "\u{2192}".to_string()
            } else {
                format!("\u{2014} {} \u{2192}", e.label)
            };
            row.push(DomSpec::html("span", "md-edge-arrow").text(arrow_txt));
            row.push(DomSpec::html("span", "md-edge-node").text(label_of(&e.to)));
        }
        box_el.push(row);
    }
    box_el
}

#[allow(
    clippy::too_many_arguments,
    clippy::too_many_lines,
    clippy::many_single_char_names
)]
fn draw_flow_svg(
    ids: &[String],
    nodes: &HashMap<String, FlowNode>,
    edges: &[FlowEdge],
    back_set: &HashSet<usize>,
    in_deg: &HashMap<String, usize>,
    pos: &HashMap<String, PlacedNode>,
    w: f64,
    h: f64,
    left_margin: f64,
    right_margin: f64,
    dir_horiz: bool,
    safe_avail: f64,
    uid: u64,
) -> DomSpec {
    let wi = f2i_ceil(w);
    let hi = f2i_ceil(h);
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", format!("0 0 {wi} {hi}"))
        .attr("width", wi)
        .attr("height", hi)
        .attr("class", "md-svg md-flow-svg")
        .attr("role", "img");
    if w > safe_avail {
        svg = svg
            .style("width", "100%")
            .style("maxWidth", format!("{wi}px"))
            .style("height", "auto");
    }
    let arr_id = format!("md-arr-{uid}");
    let mut defs = DomSpec::svg_el("defs");
    let mut marker = DomSpec::svg_el("marker")
        .attr("id", &arr_id)
        .attr("viewBox", "0 0 10 10")
        .attr("refX", "8.5")
        .attr("refY", 5)
        .attr("markerWidth", 6)
        .attr("markerHeight", 6)
        .attr("orient", "auto-start-reverse");
    marker.push(
        DomSpec::svg_el("path")
            .attr("d", "M 1 1.5 L 9 5 L 1 8.5 z")
            .attr("class", "md-arrow"),
    );
    defs.push(marker);
    svg.push(defs);

    let mut g_edges = DomSpec::svg_el("g").attr("class", "md-dg-edges");
    let mut back_left = 0usize;
    let mut back_right = 0usize;
    for (idx, e) in edges.iter().enumerate() {
        let (Some(a), Some(b)) = (pos.get(&e.from), pos.get(&e.to)) else {
            continue;
        };
        let mut is_back = false;
        let (d, lx, ly) = if e.from == e.to {
            is_back = true;
            let sx = a.x + a.w;
            let sy = a.y + a.h * 0.35;
            (
                format!(
                    "M {sx} {sy} C {} {}, {} {}, {} {}",
                    sx + 20.0,
                    sy - 14.0,
                    sx + 20.0,
                    sy + a.h * 0.55,
                    sx + 2.0,
                    a.y + a.h * 0.72
                ),
                sx + 14.0,
                a.y + a.h / 2.0,
            )
        } else if !back_set.contains(&idx) && (a.y - b.y).abs() < 4.0 {
            let go_right = b.x > a.x;
            let x1 = if go_right { a.x + a.w } else { a.x };
            let x2 = if go_right { b.x - 2.0 } else { b.x + b.w + 2.0 };
            let ym = a.y + a.h / 2.0;
            (
                format!("M {x1} {ym} H {x2}"),
                f64::midpoint(x1, x2),
                ym - 9.0,
            )
        } else if back_set.contains(&idx) || (!dir_horiz && a.y >= b.y) || (dir_horiz && a.x >= b.x)
        {
            is_back = true;
            let mid_canvas = f64::midpoint(left_margin, w - right_margin);
            let use_left = !dir_horiz && left_margin > 0.0 && (a.x + a.w / 2.0) <= mid_canvas;
            if use_left {
                let chan = (left_margin - 2.0 - u2f(back_left % 3) * 6.0).max(6.0);
                back_left += 1;
                let x1 = a.x;
                let y1 = a.y + a.h / 2.0;
                let x2 = b.x - 2.0;
                let y2 = b.y + b.h / 2.0;
                (
                    format!("M {x1} {y1} H {chan} V {y2} H {x2}"),
                    chan + 4.0,
                    f64::midpoint(y1, y2),
                )
            } else {
                let chan =
                    (w - (right_margin - 4.0).max(8.0) + u2f(back_right % 3) * 6.0).min(w - 6.0);
                back_right += 1;
                let x1 = a.x + a.w;
                let y1 = a.y + a.h / 2.0;
                let x2 = b.x + b.w + 2.0;
                let y2 = b.y + b.h / 2.0;
                (
                    format!("M {x1} {y1} H {chan} V {y2} H {x2}"),
                    chan - 4.0,
                    f64::midpoint(y1, y2),
                )
            }
        } else if dir_horiz {
            let x1 = a.x + a.w;
            let y1 = a.y + a.h / 2.0;
            let x2 = b.x - 2.0;
            let y2 = b.y + b.h / 2.0;
            let dx = ((x2 - x1).abs() * 0.5).max(12.0);
            (
                format!(
                    "M {x1} {y1} C {} {y1}, {} {y2}, {x2} {y2}",
                    x1 + dx,
                    x2 - dx
                ),
                f64::midpoint(x1, x2),
                f64::midpoint(y1, y2),
            )
        } else {
            let x1 = a.x + a.w / 2.0;
            let y1 = a.y + a.h;
            let x2 = b.x + b.w / 2.0;
            let y2 = b.y - 2.0;
            let d = if (x1 - x2).abs() < 1.0 {
                format!("M {x1} {y1} V {y2}")
            } else {
                let dy = ((y2 - y1).abs() * 0.5).max(14.0);
                format!(
                    "M {x1} {y1} C {x1} {}, {x2} {}, {x2} {y2}",
                    y1 + dy,
                    y2 - dy
                )
            };
            (d, f64::midpoint(x1, x2), f64::midpoint(y1, y2))
        };
        g_edges.push(
            DomSpec::svg_el("path")
                .attr("d", d)
                .attr(
                    "class",
                    if is_back {
                        "md-edge is-back"
                    } else {
                        "md-edge"
                    },
                )
                .attr("marker-end", format!("url(#{arr_id})")),
        );
        if !e.label.is_empty() {
            let lbl = clip(&e.label, 18);
            let tw = measure(&lbl, false) + 10.0;
            g_edges.push(
                DomSpec::svg_el("rect")
                    .attr("x", lx - tw / 2.0)
                    .attr("y", ly - 7.0)
                    .attr("width", tw)
                    .attr("height", 14)
                    .attr("rx", 4)
                    .attr("class", "md-edge-bg"),
            );
            g_edges.push(
                DomSpec::svg_el("text")
                    .attr("x", lx)
                    .attr("y", ly + 0.5)
                    .attr("class", "md-edge-label")
                    .attr("text-anchor", "middle")
                    .attr("dominant-baseline", "middle")
                    .text(lbl),
            );
        }
    }
    svg.push(g_edges);

    let mut g_nodes = DomSpec::svg_el("g").attr("class", "md-dg-nodes");
    for id in ids {
        let (Some(n), Some(p)) = (nodes.get(id), pos.get(id)) else {
            continue;
        };
        let is_root = in_deg.get(id).copied().unwrap_or(0) == 0 && ids.len() > 1;
        let mut g = DomSpec::svg_el("g").attr(
            "class",
            format!(
                "md-dg-node f-{}{}",
                n.shape,
                if is_root { " is-root" } else { "" }
            ),
        );
        if n.shape == "diamond" {
            let d = format!(
                "M {} {} L {} {} L {} {} L {} {} Z",
                p.x + p.w / 2.0,
                p.y,
                p.x + p.w,
                p.y + p.h / 2.0,
                p.x + p.w / 2.0,
                p.y + p.h,
                p.x,
                p.y + p.h / 2.0
            );
            g.push(
                DomSpec::svg_el("path")
                    .attr("d", d)
                    .attr("class", "md-node"),
            );
        } else {
            let rx = if n.shape == "round" { p.h / 2.0 } else { 9.0 };
            g.push(
                DomSpec::svg_el("rect")
                    .attr("x", p.x)
                    .attr("y", p.y)
                    .attr("width", p.w)
                    .attr("height", p.h)
                    .attr("rx", rx)
                    .attr("class", "md-node"),
            );
        }
        let mut t = DomSpec::svg_el("text")
            .attr("x", p.x + p.w / 2.0)
            .attr("y", p.y + p.h / 2.0 + 1.0)
            .attr("class", "md-label mid")
            .attr("text-anchor", "middle")
            .attr("dominant-baseline", "middle");
        if p.lines.len() <= 1 {
            t = t.text(p.lines.first().cloned().unwrap_or_else(|| n.label.clone()));
        } else {
            let line_h = 14.0;
            let start_dy = -u2f(p.lines.len() - 1) * line_h / 2.0;
            for (li, ln) in p.lines.iter().enumerate() {
                t.push(
                    DomSpec::svg_el("tspan")
                        .attr("x", p.x + p.w / 2.0)
                        .attr("dy", if li == 0 { start_dy } else { line_h })
                        .text(ln.clone()),
                );
            }
        }
        g.push(t);
        g_nodes.push(g);
    }
    svg.push(g_nodes);
    svg
}

fn flow_dfs(
    u: &str,
    adj: &HashMap<String, Vec<(String, usize)>>,
    state: &mut HashMap<String, u8>,
    back_set: &mut HashSet<usize>,
) {
    state.insert(u.to_string(), 1);
    if let Some(outs) = adj.get(u) {
        for (to, idx) in outs {
            if to == u {
                back_set.insert(*idx);
                continue;
            }
            match state.get(to).copied().unwrap_or(0) {
                1 => {
                    back_set.insert(*idx);
                }
                0 => flow_dfs(to, adj, state, back_set),
                _ => {}
            }
        }
    }
    state.insert(u.to_string(), 2);
}

#[allow(clippy::too_many_lines)]
fn flow_svg(src: &str, avail: f64, uid: u64) -> Option<DomSpec> {
    const PAD: f64 = 14.0;
    const VGAP: f64 = 30.0;
    const HGAP: f64 = 18.0;
    let mut nodes: HashMap<String, FlowNode> = HashMap::new();
    let mut ids: Vec<String> = Vec::new();
    let mut edges: Vec<FlowEdge> = Vec::new();
    let mut dir = "TD";

    let mut add_node = |token: &str| -> Option<String> {
        let (id, label, shape, explicit) = parse_node_token(token)?;
        if id.is_empty() {
            return None;
        }
        if let Some(existing) = nodes.get_mut(&id) {
            if explicit {
                existing.label = label;
                existing.shape = shape;
            }
        } else {
            let order = ids.len();
            ids.push(id.clone());
            nodes.insert(
                id.clone(),
                FlowNode {
                    label,
                    shape,
                    order,
                    lines: Vec::new(),
                    w: 0.0,
                    h: 0.0,
                },
            );
        }
        Some(id)
    };

    for raw in src.split('\n') {
        let base_line = raw.trim();
        if base_line.is_empty() || base_line.starts_with("%%") || base_line.starts_with("//") {
            continue;
        }
        for line in split_top_level(base_line, ';') {
            if line.is_empty() || line.starts_with("%%") || line.starts_with("//") {
                continue;
            }
            let low = line.to_ascii_lowercase();
            let mut toks = low.split_whitespace();
            if let (Some(w0), Some(w1)) = (toks.next(), toks.next())
                && matches!(w0, "flowchart" | "graph" | "direction")
                && matches!(w1, "td" | "tb" | "bt" | "lr" | "rl")
            {
                if w1 == "lr" {
                    dir = "LR";
                }
                continue;
            }
            if matches!(low.trim(), "flowchart" | "graph") || is_skip_flow_line(&line) {
                continue;
            }
            let (parts, labels) = split_flow_chain(&line);
            if parts.len() >= 2 {
                for k in 0..parts.len() - 1 {
                    let from_list: Vec<String> = split_top_level(&parts[k], '&')
                        .iter()
                        .filter_map(|s| add_node(s))
                        .collect();
                    let to_list: Vec<String> = split_top_level(&parts[k + 1], '&')
                        .iter()
                        .filter_map(|s| add_node(s))
                        .collect();
                    let lbl = labels.get(k).cloned().unwrap_or_default();
                    for f in &from_list {
                        for t in &to_list {
                            edges.push(FlowEdge {
                                from: f.clone(),
                                to: t.clone(),
                                label: lbl.clone(),
                            });
                        }
                    }
                }
            } else if parts.len() == 1 && !parts[0].is_empty() {
                for item in split_top_level(&parts[0], '&') {
                    let _ = add_node(&item);
                }
            }
        }
    }

    if ids.is_empty() || ids.len() > 80 {
        return None;
    }

    let mut adj: HashMap<String, Vec<(String, usize)>> =
        ids.iter().map(|id| (id.clone(), Vec::new())).collect();
    let mut in_deg: HashMap<String, usize> = ids.iter().map(|id| (id.clone(), 0)).collect();
    for (idx, e) in edges.iter().enumerate() {
        if nodes.contains_key(&e.to)
            && let Some(list) = adj.get_mut(&e.from)
        {
            list.push((e.to.clone(), idx));
            if e.from != e.to
                && let Some(d) = in_deg.get_mut(&e.to)
            {
                *d += 1;
            }
        }
    }

    let mut state: HashMap<String, u8> = HashMap::new();
    let mut back_set: HashSet<usize> = HashSet::new();
    for id in &ids {
        if in_deg.get(id).copied().unwrap_or(0) == 0 && state.get(id).copied().unwrap_or(0) == 0 {
            flow_dfs(id, &adj, &mut state, &mut back_set);
        }
    }
    for id in &ids {
        if state.get(id).copied().unwrap_or(0) == 0 {
            flow_dfs(id, &adj, &mut state, &mut back_set);
        }
    }

    let mut layer: HashMap<String, usize> = ids.iter().map(|id| (id.clone(), 0)).collect();
    for _ in 0..=ids.len() {
        let mut moved = false;
        for (idx, e) in edges.iter().enumerate() {
            if back_set.contains(&idx) || e.from == e.to {
                continue;
            }
            let want = layer.get(&e.from).copied().unwrap_or(0) + 1;
            let cur = layer.get(&e.to).copied().unwrap_or(0);
            if cur < want {
                layer.insert(e.to.clone(), want);
                moved = true;
            }
        }
        if !moved {
            break;
        }
    }

    let used_layers: BTreeSet<usize> = ids.iter().filter_map(|id| layer.get(id).copied()).collect();
    let layer_idx: HashMap<usize, usize> = used_layers
        .iter()
        .enumerate()
        .map(|(k, &v)| (v, k))
        .collect();
    let mut lanes: Vec<Vec<String>> = vec![Vec::new(); used_layers.len().max(1)];
    for id in &ids {
        let l = layer_idx
            .get(&layer.get(id).copied().unwrap_or(0))
            .copied()
            .unwrap_or(0);
        lanes[l].push(id.clone());
    }

    let mut parents_of: HashMap<String, Vec<String>> =
        ids.iter().map(|id| (id.clone(), Vec::new())).collect();
    for (idx, e) in edges.iter().enumerate() {
        if !back_set.contains(&idx)
            && e.from != e.to
            && let Some(ps) = parents_of.get_mut(&e.to)
        {
            ps.push(e.from.clone());
        }
    }
    for l in 1..lanes.len() {
        let mut lane_ord = HashMap::new();
        for lane in &lanes[..l] {
            for (idx, nid) in lane.iter().enumerate() {
                lane_ord.insert(nid.clone(), idx);
            }
        }
        lanes[l].sort_by(|a, b| {
            let score = |id: &str| -> f64 {
                let ps: Vec<f64> = parents_of
                    .get(id)
                    .into_iter()
                    .flatten()
                    .filter_map(|p| lane_ord.get(p).copied().map(u2f))
                    .collect();
                if ps.is_empty() {
                    u2f(nodes.get(id).map_or(0, |n| n.order))
                } else {
                    ps.iter().sum::<f64>() / u2f(ps.len())
                }
            };
            score(a)
                .partial_cmp(&score(b))
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    nodes
                        .get(a)
                        .map_or(0, |n| n.order)
                        .cmp(&nodes.get(b).map_or(0, |n| n.order))
                })
        });
    }

    let is_linear_chain = lanes.len() >= 6
        && lanes.iter().all(|ln| ln.len() == 1)
        && back_set.is_empty()
        && !edges.iter().any(|e| !e.label.is_empty());
    let safe_avail = avail.max(200.0);

    if is_linear_chain {
        let chain: Vec<String> = lanes.into_iter().map(|mut ln| ln.remove(0)).collect();
        let cols = if safe_avail >= 420.0 { 3usize } else { 2usize };
        let pipe_gap = 24.0;
        let cell_w =
            ((safe_avail - PAD * 2.0 - pipe_gap * u2f(cols - 1)) / u2f(cols)).clamp(108.0, 168.0);
        let row_count = chain.len().div_ceil(cols);
        let mut row_h = vec![36.0_f64; row_count];
        let mut lines_by_id: HashMap<String, Vec<String>> = HashMap::new();
        for (idx, id) in chain.iter().enumerate() {
            let row_idx = idx / cols;
            if let Some(node) = nodes.get(id) {
                let pad_sides = if node.shape == "diamond" { 32.0 } else { 20.0 };
                let wrapped = wrap_label(&node.label, cell_w - pad_sides, 2, false);
                let need_h = if wrapped.len() > 1 { 46.0 } else { 36.0 }
                    + if node.shape == "diamond" { 8.0 } else { 0.0 };
                row_h[row_idx] = row_h[row_idx].max(need_h);
                lines_by_id.insert(id.clone(), wrapped);
            }
        }
        let mut cur_y = PAD;
        let mut row_y = Vec::with_capacity(row_count);
        for &rh in &row_h {
            row_y.push(cur_y);
            cur_y += rh + VGAP;
        }
        let total_w = u2f(cols) * cell_w + u2f(cols - 1) * pipe_gap + PAD * 2.0;
        let mut pos = HashMap::new();
        for (idx, id) in chain.into_iter().enumerate() {
            let row_idx = idx / cols;
            let c_raw = idx % cols;
            let col_idx = if row_idx % 2 == 1 {
                cols - 1 - c_raw
            } else {
                c_raw
            };
            let wrapped = lines_by_id.remove(&id).unwrap_or_default();
            pos.insert(
                id,
                PlacedNode {
                    x: PAD + u2f(col_idx) * (cell_w + pipe_gap),
                    y: row_y[row_idx],
                    w: cell_w,
                    h: row_h[row_idx],
                    lines: wrapped,
                },
            );
        }
        let total_h = cur_y - VGAP + PAD;
        return Some(draw_flow_svg(
            &ids, &nodes, &edges, &back_set, &in_deg, &pos, total_w, total_h, 0.0, 0.0, false,
            safe_avail, uid,
        ));
    }

    let widest = lanes.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let has_back = !back_set.is_empty();
    let back_left = if has_back && widest > 1 { 18.0 } else { 0.0 };
    let back_right = if has_back {
        20.0 + u2f(back_set.len().min(2)) * 6.0
    } else {
        0.0
    };
    let avail_boxes = safe_avail - back_left - back_right;
    let max_box =
        ((avail_boxes - PAD * 2.0 - HGAP * u2f(widest - 1)) / u2f(widest)).clamp(84.0, 184.0);

    for id in &ids {
        if let Some(n) = nodes.get_mut(id) {
            let pad_sides = if n.shape == "diamond" { 34.0 } else { 22.0 };
            let room = (max_box - pad_sides).max(58.0);
            n.lines = wrap_label(&n.label, room, 2, false);
            let line_w = n
                .lines
                .iter()
                .map(|ln| measure(ln, false))
                .fold(0.0, f64::max);
            n.w = (line_w + pad_sides).clamp(68.0, max_box);
            n.h = if n.lines.len() > 1 { 46.0 } else { 36.0 }
                + if n.shape == "diamond" { 8.0 } else { 0.0 };
        }
    }

    if dir == "LR" && lanes.len() <= 5 && widest <= 4 {
        let col_w: Vec<f64> = lanes
            .iter()
            .map(|ln| {
                ln.iter()
                    .filter_map(|id| nodes.get(id))
                    .map(|n| n.w)
                    .fold(68.0, f64::max)
            })
            .collect();
        let lr_w = col_w.iter().sum::<f64>()
            + u2f(lanes.len().saturating_sub(1)) * 26.0
            + PAD * 2.0
            + back_right;
        if lr_w <= safe_avail * 1.28 {
            let col_h: Vec<f64> = lanes
                .iter()
                .map(|ln| {
                    ln.iter()
                        .filter_map(|id| nodes.get(id))
                        .map(|n| n.h)
                        .sum::<f64>()
                        + u2f(ln.len().saturating_sub(1)) * 14.0
                })
                .collect();
            let lr_h = col_h.iter().copied().fold(100.0, f64::max) + PAD * 2.0;
            let mut pos = HashMap::new();
            let mut x = PAD;
            for (l, lane) in lanes.iter().enumerate() {
                let mut yy = (lr_h - col_h[l]) / 2.0;
                for id in lane {
                    if let Some(n) = nodes.get(id) {
                        pos.insert(
                            id.clone(),
                            PlacedNode {
                                x: x + (col_w[l] - n.w) / 2.0,
                                y: yy,
                                w: n.w,
                                h: n.h,
                                lines: n.lines.clone(),
                            },
                        );
                        yy += n.h + 14.0;
                    }
                }
                x += col_w[l] + 26.0;
            }
            return Some(draw_flow_svg(
                &ids, &nodes, &edges, &back_set, &in_deg, &pos, lr_w, lr_h, 0.0, back_right, true,
                safe_avail, uid,
            ));
        }
    }

    let lane_w: Vec<f64> = lanes
        .iter()
        .map(|ln| {
            ln.iter()
                .filter_map(|id| nodes.get(id))
                .map(|n| n.w)
                .sum::<f64>()
                + u2f(ln.len().saturating_sub(1)) * HGAP
        })
        .collect();
    let lane_h: Vec<f64> = lanes
        .iter()
        .map(|ln| {
            ln.iter()
                .filter_map(|id| nodes.get(id))
                .map(|n| n.h)
                .fold(36.0, f64::max)
        })
        .collect();
    let inner_w = lane_w.iter().copied().fold(0.0, f64::max).max(120.0);
    let w = inner_w + PAD * 2.0 + back_left + back_right;
    let h = lane_h.iter().sum::<f64>() + u2f(lanes.len().saturating_sub(1)) * VGAP + PAD * 2.0;
    if w > safe_avail * 1.42 {
        return Some(flow_list_el(&nodes, &ids, &edges));
    }

    let mut pos = HashMap::new();
    let mut y_cursor = PAD;
    for (l, lane) in lanes.iter().enumerate() {
        let mut x = back_left + PAD + (inner_w - lane_w[l]) / 2.0;
        let rh = lane_h[l];
        for id in lane {
            if let Some(n) = nodes.get(id) {
                pos.insert(
                    id.clone(),
                    PlacedNode {
                        x,
                        y: y_cursor + (rh - n.h) / 2.0,
                        w: n.w,
                        h: n.h,
                        lines: n.lines.clone(),
                    },
                );
                x += n.w + HGAP;
            }
        }
        y_cursor += rh + VGAP;
    }
    Some(draw_flow_svg(
        &ids, &nodes, &edges, &back_set, &in_deg, &pos, w, h, back_left, back_right, false,
        safe_avail, uid,
    ))
}

fn is_chart_type(t: &str) -> bool {
    matches!(
        t,
        "line"
            | "area"
            | "spark"
            | "columns"
            | "column"
            | "bars"
            | "bar"
            | "donut"
            | "pie"
            | "gauge"
            | "compare"
    )
}

fn parse_num_value(raw: &str) -> Option<(f64, String)> {
    let mut s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let mut unit = String::new();
    if let Some(first) = s.chars().next()
        && matches!(first, '$' | '\u{20AC}' | '\u{00A3}' | '\u{00A5}')
    {
        unit.push(first);
        s = s[first.len_utf8()..].trim();
    }
    let b = s.as_bytes();
    let mut i = 0usize;
    if i < b.len() && matches!(b[i], b'+' | b'-') {
        i += 1;
    }
    if i >= b.len() || !b[i].is_ascii_digit() {
        return None;
    }
    let mut split_at = i;
    while split_at < b.len()
        && (b[split_at].is_ascii_digit() || b[split_at] == b',' || b[split_at] == b'.')
    {
        split_at += 1;
    }
    let num_part = &s[..split_at];
    let rest = s[split_at..].trim();
    // Validate suffix characters (1..=8 chars from [a-zA-Z%/$€£¥])
    if !rest.is_empty()
        && (rest.chars().count() > 8
            || !rest.chars().all(|c| {
                c.is_ascii_alphabetic()
                    || matches!(c, '%' | '/' | '$' | '\u{20AC}' | '\u{00A3}' | '\u{00A5}')
            }))
    {
        return None;
    }
    // EU decimal `12,34` when there is a single comma and 1-2 digits after it (and no dot)
    let normalized = if !num_part.contains('.')
        && let Some((head, tail)) = num_part.split_once(',')
        && !tail.contains(',')
        && (1..=2).contains(&tail.len())
        && head.trim_start_matches(['+', '-']).len() <= 3
        && tail.bytes().all(|x| x.is_ascii_digit())
    {
        format!("{head}.{tail}")
    } else {
        num_part.replace(',', "")
    };
    let mut v: f64 = normalized.parse().ok()?;
    if !v.is_finite() {
        return None;
    }
    let mut suffix = rest;
    if suffix == "k" || suffix == "K" {
        v *= 1000.0;
        suffix = "";
    } else if suffix == "M" {
        v *= 1e6;
        suffix = "";
    }
    if unit.is_empty() && !suffix.is_empty() {
        unit = suffix.to_string();
    }
    Some((v, unit))
}

fn trim_dot0(s: &str) -> &str {
    s.strip_suffix(".0").unwrap_or(s)
}

fn fmt_val(v: f64, unit: &str) -> String {
    if !v.is_finite() {
        return String::new();
    }
    let a = v.abs();
    let s = if a >= 1e6 {
        let raw = format!("{:.1}", v / 1e6);
        format!("{}M", trim_dot0(&raw))
    } else if a >= 10000.0 {
        let raw = if a >= 100_000.0 {
            format!("{:.0}", v / 1000.0)
        } else {
            format!("{:.1}", v / 1000.0)
        };
        format!("{}k", trim_dot0(&raw))
    } else {
        let r = (v * 100.0).round() / 100.0;
        if (r - r.round()).abs() < 1e-9 {
            format!("{r:.0}")
        } else {
            let txt = format!("{r:.2}");
            txt.trim_end_matches('0').trim_end_matches('.').to_string()
        }
    };
    let u = unit.trim();
    if u.is_empty() {
        return s;
    }
    if u.chars().count() == 1
        && matches!(
            u.chars().next(),
            Some('$' | '\u{20AC}' | '\u{00A3}' | '\u{00A5}')
        )
    {
        return format!("{u}{s}");
    }
    if u == "%" {
        format!("{s}%")
    } else {
        format!("{s} {u}")
    }
}

fn pct_change(a: f64, b: f64) -> String {
    if a == 0.0 {
        return String::new();
    }
    let p = ((b - a) / a.abs()) * 100.0;
    let m = p.abs();
    let sign = if p >= 0.0 { "+" } else { "\u{2212}" };
    let num = if m < 10.0 {
        let raw = format!("{m:.1}");
        trim_dot0(&raw).to_string()
    } else {
        format!("{}", f2u_round(m))
    };
    format!("{sign}{num}%")
}

struct ChartRow {
    label: String,
    value: f64,
    active: bool,
}

struct ChartData {
    kind: String,
    title: String,
    unit: String,
    value: Option<f64>,
    rows: Vec<ChartRow>,
}

fn strip_list_prefix(s: &str) -> &str {
    let t = s.trim_start();
    if let Some(after) = t.strip_prefix(['-', '*', '+', '\u{2022}'])
        && after.starts_with(char::is_whitespace)
    {
        return after.trim_start();
    }
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    if digits > 0
        && let Some(&b) = t.as_bytes().get(digits)
        && matches!(b, b'.' | b')')
    {
        return t[digits + 1..].trim_start();
    }
    t
}

#[allow(clippy::too_many_lines)]
fn parse_chart(kind: &str, src: &str) -> ChartData {
    let mut ty = if kind == "chart" {
        String::new()
    } else {
        kind.to_string()
    };
    let mut title = String::new();
    let mut unit = String::new();
    let mut value: Option<f64> = None;
    let mut rows: Vec<ChartRow> = Vec::new();
    let trimmed = src.trim();
    if trimmed.starts_with('{')
        && let Ok(Value::Object(j)) = serde_json::from_str::<Value>(trimmed)
    {
        if let Some(t) = j.get("type").and_then(Value::as_str) {
            let low = t.to_ascii_lowercase();
            if is_chart_type(&low) {
                ty = low;
            }
        }
        if let Some(t) = j.get("title").and_then(Value::as_str) {
            title = t.trim().to_string();
        }
        if let Some(u) = j.get("unit").and_then(Value::as_str) {
            unit = u.trim().to_string();
        }
        if let Some(v) = j
            .get("value")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
        {
            value = Some(v);
        }
        if let (Some(Value::Array(lbls)), Some(Value::Array(vals))) =
            (j.get("labels"), j.get("values"))
        {
            for (idx, l) in lbls.iter().enumerate() {
                if let Some(v) = vals
                    .get(idx)
                    .and_then(Value::as_f64)
                    .filter(|v| v.is_finite())
                {
                    let label = match l {
                        Value::String(s) => s.clone(),
                        Value::Null => (idx + 1).to_string(),
                        other => other.to_string(),
                    };
                    rows.push(ChartRow {
                        label,
                        value: v,
                        active: false,
                    });
                }
            }
        } else if let Some(Value::Array(arr)) = j
            .get("data")
            .or_else(|| j.get("items"))
            .or_else(|| j.get("values"))
        {
            for (idx, it) in arr.iter().enumerate() {
                if let Some(v) = it.as_f64().filter(|v| v.is_finite()) {
                    rows.push(ChartRow {
                        label: (idx + 1).to_string(),
                        value: v,
                        active: false,
                    });
                } else if let Some(obj) = it.as_object() {
                    let v = ["value", "y", "v", "count", "amount", "score"]
                        .iter()
                        .find_map(|k| obj.get(*k).and_then(Value::as_f64))
                        .filter(|v| v.is_finite());
                    if let Some(val) = v {
                        let lbl = ["label", "name", "x", "title"]
                            .iter()
                            .find_map(|k| obj.get(*k))
                            .map_or_else(
                                || (idx + 1).to_string(),
                                |x| match x {
                                    Value::String(s) => s.clone(),
                                    Value::Null => (idx + 1).to_string(),
                                    o => o.to_string(),
                                },
                            );
                        let active = obj.get("active").and_then(Value::as_bool) == Some(true)
                            || obj.get("state").and_then(Value::as_str) == Some("active");
                        rows.push(ChartRow {
                            label: lbl,
                            value: val,
                            active,
                        });
                    }
                }
            }
        }
    }

    if rows.is_empty() && value.is_none() {
        let mut idx = 0usize;
        for raw in trimmed.split('\n') {
            let line = raw.trim();
            if line.is_empty()
                || line.starts_with("%%")
                || line.starts_with("//")
                || line.starts_with('#')
            {
                continue;
            }
            if let Some((k_raw, v_raw)) = line.split_once(':') {
                let k = k_raw.trim().to_ascii_lowercase();
                let v = v_raw.trim();
                match k.as_str() {
                    "type" | "chart" | "kind" => {
                        let t = v.to_ascii_lowercase();
                        if is_chart_type(&t) {
                            ty = t;
                        }
                        continue;
                    }
                    "title" => {
                        title = v.to_string();
                        continue;
                    }
                    "unit" => {
                        unit = v.to_string();
                        continue;
                    }
                    "value" => {
                        if let Some((nv, nu)) = parse_num_value(v) {
                            value = Some(nv);
                            if !nu.is_empty() && unit.is_empty() {
                                unit = nu;
                            }
                            continue;
                        }
                    }
                    _ => {}
                }
            }
            if let Some((lhs, rhs)) = line.split_once(':').or_else(|| line.split_once('=')) {
                let lhs_clean = strip_list_prefix(lhs).trim();
                if let Some((nv, nu)) = parse_num_value(rhs) {
                    if !nu.is_empty() && unit.is_empty() {
                        unit = nu;
                    }
                    rows.push(ChartRow {
                        label: lhs_clean.to_string(),
                        value: nv,
                        active: false,
                    });
                    idx += 1;
                }
                continue;
            }
            if let Some((nv, nu)) = parse_num_value(strip_list_prefix(line)) {
                if !nu.is_empty() && unit.is_empty() {
                    unit = nu;
                }
                idx += 1;
                rows.push(ChartRow {
                    label: idx.to_string(),
                    value: nv,
                    active: false,
                });
            }
        }
    }

    if ty.is_empty() {
        ty = if rows.len() > 8 {
            "line".to_string()
        } else {
            "columns".to_string()
        };
    }
    match ty.as_str() {
        "bar" => ty = "bars".to_string(),
        "column" => ty = "columns".to_string(),
        "pie" => ty = "donut".to_string(),
        _ => {}
    }
    rows.truncate(32);
    ChartData {
        kind: ty,
        title: clip(&title, 64),
        unit: clip(&unit, 10),
        value,
        rows,
    }
}

fn chart_head(title: &str, meta: &str) -> Option<DomSpec> {
    if title.is_empty() && meta.is_empty() {
        return None;
    }
    let mut h = DomSpec::html("div", "md-ch-head");
    h.push(DomSpec::html("span", "md-ch-title").text(title));
    h.push(DomSpec::html("span", "md-ch-meta").text(meta));
    Some(h)
}

fn bars_el(data: &ChartData) -> Option<DiagramOut> {
    if data.rows.is_empty() {
        return None;
    }
    let max = data.rows.iter().map(|r| r.value.abs()).fold(1.0, f64::max);
    let mut box_el = DomSpec::html("div", "md-bars");
    if let Some(h) = chart_head(&data.title, "") {
        box_el.push(h);
    }
    for r in &data.rows {
        let mut row = DomSpec::html("div", "md-bar-row");
        row.push(DomSpec::html("span", "md-bar-label").text(clip(&r.label, 40)));
        let mut track = DomSpec::html("span", "md-bar-track");
        let w = ((r.value.abs() / max) * 100.0).clamp(1.5, 100.0);
        track.push(DomSpec::html("i", "").style("width", format!("{w:.1}%")));
        let val_txt = if data.unit.is_empty() {
            r.value.to_string()
        } else {
            fmt_val(r.value, &data.unit)
        };
        row.push(track);
        row.push(DomSpec::html("span", "md-bar-val").text(val_txt));
        box_el.push(row);
    }
    Some(DiagramOut {
        root: box_el,
        hover: None,
    })
}

fn smooth_path(pts: &[[f64; 2]], lo: f64, hi: f64) -> String {
    let mut d = format!("M{:.1} {:.1}", pts[0][0], pts[0][1]);
    for i in 0..pts.len() - 1 {
        let p0 = if i == 0 { pts[0] } else { pts[i - 1] };
        let p1 = pts[i];
        let p2 = pts[i + 1];
        let p3 = pts.get(i + 2).copied().unwrap_or(p2);
        let c1x = p1[0] + (p2[0] - p0[0]) / 6.0;
        let c1y = (p1[1] + (p2[1] - p0[1]) / 6.0).clamp(lo, hi);
        let c2x = p2[0] - (p3[0] - p1[0]) / 6.0;
        let c2y = (p2[1] - (p3[1] - p1[1]) / 6.0).clamp(lo, hi);
        let _ = write!(
            d,
            " C{c1x:.1} {c1y:.1} {c2x:.1} {c2y:.1} {:.1} {:.1}",
            p2[0], p2[1]
        );
    }
    d
}

#[allow(clippy::many_single_char_names, clippy::too_many_lines)]
fn line_chart_el(data: &ChartData, avail: f64, uid: u64) -> Option<DiagramOut> {
    const PAD_X: f64 = 8.0;
    const PAD_T: f64 = 12.0;
    const PAD_B: f64 = 12.0;
    if data.rows.len() < 2 {
        return bars_el(data);
    }
    let w = avail.clamp(220.0, 420.0);
    let h = if data.kind == "spark" { 68.0 } else { 96.0 };
    let lo = data
        .rows
        .iter()
        .map(|r| r.value)
        .fold(f64::INFINITY, f64::min);
    let hi = data
        .rows
        .iter()
        .map(|r| r.value)
        .fold(f64::NEG_INFINITY, f64::max);
    let span = hi - lo;
    let mid_y = PAD_T + (h - PAD_T - PAD_B) / 2.0;
    let n = data.rows.len();
    let pts: Vec<[f64; 2]> = data
        .rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let x = PAD_X + (u2f(i) / u2f(n - 1)) * (w - PAD_X * 2.0);
            let y = if span == 0.0 {
                mid_y
            } else {
                h - PAD_B - ((r.value - lo) / span) * (h - PAD_T - PAD_B)
            };
            [x, y]
        })
        .collect();
    let mut wrap = DomSpec::html("div", "md-ch");
    let first_v = data.rows[0].value;
    let last_v = data.rows[n - 1].value;
    let delta = pct_change(first_v, last_v);
    let meta = if delta.is_empty() {
        fmt_val(last_v, &data.unit)
    } else {
        format!("{}  {delta}", fmt_val(last_v, &data.unit))
    };
    if let Some(ch_h) = chart_head(&data.title, &meta) {
        wrap.push(ch_h);
    }
    let mut stage = DomSpec::html("div", "md-ch-stage");
    stage.tag_id = Some("stage");
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", format!("0 0 {w} {h}"))
        .attr("class", "md-svg md-ch-svg")
        .attr("role", "img");
    svg.tag_id = Some("svg");
    let gid = format!("mdcg{uid}");
    let mut defs = DomSpec::svg_el("defs");
    let mut grad = DomSpec::svg_el("linearGradient")
        .attr("id", &gid)
        .attr("x1", 0)
        .attr("y1", 0)
        .attr("x2", 0)
        .attr("y2", 1);
    grad.push(
        DomSpec::svg_el("stop")
            .attr("offset", "0%")
            .attr("stop-color", "currentColor")
            .attr("stop-opacity", "0.2"),
    );
    grad.push(
        DomSpec::svg_el("stop")
            .attr("offset", "100%")
            .attr("stop-color", "currentColor")
            .attr("stop-opacity", "0"),
    );
    defs.push(grad);
    svg.push(defs);
    for y in [PAD_T, h - PAD_B] {
        svg.push(
            DomSpec::svg_el("line")
                .attr("x1", PAD_X)
                .attr("x2", w - PAD_X)
                .attr("y1", y)
                .attr("y2", y)
                .attr("class", "md-ch-grid"),
        );
    }
    let d = smooth_path(&pts, 4.0, h - 4.0);
    let area_d = format!("{d} L{:.1} {h} L{:.1} {h} Z", pts[n - 1][0], pts[0][0]);
    svg.push(
        DomSpec::svg_el("path")
            .attr("d", area_d)
            .attr("fill", format!("url(#{gid})")),
    );
    svg.push(
        DomSpec::svg_el("path")
            .attr("d", d)
            .attr("class", "md-ch-line"),
    );
    let last_pt = pts[n - 1];
    let mut cur = DomSpec::svg_el("line")
        .attr("y1", 4)
        .attr("y2", h - 4.0)
        .attr("class", "md-ch-cur")
        .style("opacity", 0);
    cur.tag_id = Some("cur");
    let mut halo = DomSpec::svg_el("circle")
        .attr("r", "5.5")
        .attr("cx", last_pt[0])
        .attr("cy", last_pt[1])
        .attr("class", "md-ch-halo");
    halo.tag_id = Some("halo");
    let mut dot = DomSpec::svg_el("circle")
        .attr("r", "2.8")
        .attr("cx", last_pt[0])
        .attr("cy", last_pt[1])
        .attr("class", "md-ch-dot");
    dot.tag_id = Some("dot");
    svg.push(cur);
    svg.push(halo);
    svg.push(dot);

    let mut tip = DomSpec::html("div", "md-ch-tip").style("opacity", 0);
    tip.tag_id = Some("tip");
    stage.push(svg);
    stage.push(DomSpec::html("span", "md-ch-y max").text(fmt_val(hi, &data.unit)));
    stage.push(DomSpec::html("span", "md-ch-y min").text(fmt_val(lo, &data.unit)));
    stage.push(tip);
    wrap.push(stage);

    let mut axis = DomSpec::html("div", "md-ch-axis");
    axis.push(DomSpec::html("span", "").text(clip(&data.rows[0].label, 18)));
    axis.push(DomSpec::html("span", "").text(clip(&data.rows[n - 1].label, 18)));
    wrap.push(axis);

    let tips = data
        .rows
        .iter()
        .map(|r| {
            format!(
                "{} \u{00B7} {}",
                clip(&r.label, 20),
                fmt_val(r.value, &data.unit)
            )
        })
        .collect();
    Some(DiagramOut {
        root: wrap,
        hover: Some(HoverSpec::Line {
            width: w,
            pad_x: PAD_X,
            pts,
            tips,
        }),
    })
}

fn columns_chart_el(data: &ChartData) -> Option<DiagramOut> {
    let rows = &data.rows[..data.rows.len().min(12)];
    if rows.is_empty() {
        return None;
    }
    let max = rows.iter().map(|r| r.value.max(0.0)).fold(1e-9, f64::max);
    let peak = rows.iter().position(|r| r.active).unwrap_or_else(|| {
        let mut best = 0usize;
        for (i, r) in rows.iter().enumerate() {
            if r.value > rows[best].value {
                best = i;
            }
        }
        best
    });
    let mut wrap = DomSpec::html("div", "md-ch");
    if let Some(h) = chart_head(&data.title, "") {
        wrap.push(h);
    }
    let mut grid = DomSpec::html("div", "md-cols");
    if rows.len() <= 6 {
        grid = grid.attr("data-all", "");
    }
    for (i, r) in rows.iter().enumerate() {
        let mut col = DomSpec::html("div", "md-col").attr(
            "title",
            format!("{}: {}", r.label, fmt_val(r.value, &data.unit)),
        );
        if i == peak {
            col = col.attr("data-hi", "");
        }
        let v = (r.value.max(0.0) / max).clamp(0.03, 1.0);
        let vs = format!("{v:.3}");
        let mut well = DomSpec::html("div", "md-col-well");
        well.push(DomSpec::html("i", "md-col-bar").style("--v", &vs));
        well.push(
            DomSpec::html("span", "md-col-val")
                .style("--v", &vs)
                .text(fmt_val(r.value, &data.unit)),
        );
        col.push(well);
        col.push(DomSpec::html("span", "md-col-lbl").text(clip(&r.label, 14)));
        grid.push(col);
    }
    wrap.push(grid);
    Some(DiagramOut {
        root: wrap,
        hover: None,
    })
}

fn donut_chart_el(data: &ChartData) -> Option<DiagramOut> {
    const TINT: [f64; 8] = [1.0, 0.68, 0.44, 0.28, 0.18, 0.12, 0.08, 0.05];
    let rows: Vec<&ChartRow> = data.rows.iter().filter(|r| r.value > 0.0).take(8).collect();
    if rows.is_empty() {
        return None;
    }
    let total = rows.iter().map(|r| r.value).sum::<f64>().max(1e-9);
    let mut wrap = DomSpec::html("div", "md-ch");
    if let Some(h) = chart_head(&data.title, "") {
        wrap.push(h);
    }
    let mut body = DomSpec::html("div", "md-donut");
    let mut ring_wrap = DomSpec::html("div", "md-donut-ring");
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", "0 0 100 100")
        .attr("class", "md-svg")
        .attr("role", "img");
    let r = 36.0;
    let c = 2.0 * PI * r;
    let mut offset = 0.0;
    let mut leg = DomSpec::html("div", "md-donut-leg");
    let mut items = Vec::with_capacity(rows.len());
    for (i, row_data) in rows.iter().enumerate() {
        let len = (row_data.value / total) * c;
        let op = TINT[i % TINT.len()];
        let mut arc = DomSpec::svg_el("circle")
            .attr("cx", 50)
            .attr("cy", 50)
            .attr("r", 36)
            .attr("fill", "none")
            .attr("stroke-width", 12)
            .attr("stroke-dasharray", format!("{len:.2} {c:.2}"))
            .attr("stroke-dashoffset", format!("{:.2}", -offset))
            .attr("transform", "rotate(-90 50 50)")
            .attr("class", "md-donut-arc")
            .style("opacity", op);
        arc.tag_id = Some("arc");
        svg.push(arc);
        offset += len;

        let pct = format!("{}%", f2u_round((row_data.value / total) * 100.0));
        let mut leg_row = DomSpec::html("div", "md-donut-row");
        leg_row.tag_id = Some("leg");
        leg_row.push(DomSpec::html("i", "").style("opacity", op));
        leg_row.push(DomSpec::html("span", "n").text(clip(&row_data.label, 22)));
        leg_row.push(DomSpec::html("span", "v").text(fmt_val(row_data.value, &data.unit)));
        leg_row.push(DomSpec::html("span", "p").text(&pct));
        leg.push(leg_row);
        items.push(DonutHoverItem {
            pct,
            label: clip(&row_data.label, 12),
        });
    }
    let total_text = fmt_val(total, &data.unit);
    let mut center = DomSpec::html("div", "md-donut-mid");
    let mut mid_v = DomSpec::html("span", "md-donut-v").text(&total_text);
    mid_v.tag_id = Some("midV");
    let mut mid_l = DomSpec::html("span", "md-donut-l").text("total");
    mid_l.tag_id = Some("midL");
    center.push(mid_v);
    center.push(mid_l);
    ring_wrap.push(svg);
    ring_wrap.push(center);
    body.push(ring_wrap);
    body.push(leg);
    wrap.push(body);
    Some(DiagramOut {
        root: wrap,
        hover: Some(HoverSpec::Donut {
            total: total_text,
            items,
        }),
    })
}

fn gauge_chart_el(data: &ChartData) -> Option<DiagramOut> {
    let mut raw = data.value;
    let mut label = data.title.clone();
    if raw.is_none()
        && let Some(first) = data.rows.first()
    {
        raw = Some(first.value);
        if label.is_empty() {
            label.clone_from(&first.label);
        }
    }
    let raw = raw?;
    let norm = if raw > 1.0 {
        (raw / 100.0).clamp(0.0, 1.0)
    } else {
        raw.clamp(0.0, 1.0)
    };
    let mut wrap = DomSpec::html("div", "md-ch md-gauge");
    let mut svg = DomSpec::svg_el("svg")
        .attr("viewBox", "0 0 120 66")
        .attr("class", "md-svg md-gauge-svg")
        .attr("role", "img");
    let arc = "M 14 60 A 46 46 0 0 1 106 60";
    svg.push(
        DomSpec::svg_el("path")
            .attr("d", arc)
            .attr("class", "md-gauge-trk"),
    );
    svg.push(
        DomSpec::svg_el("path")
            .attr("d", arc)
            .attr("class", "md-gauge-val")
            .attr("pathLength", 100)
            .style("--v", format!("{norm:.3}")),
    );
    let num_txt = if !data.unit.is_empty() && data.unit != "%" {
        fmt_val(raw, &data.unit)
    } else {
        format!("{}%", f2u_round(norm * 100.0))
    };
    wrap.push(svg);
    wrap.push(DomSpec::html("div", "md-gauge-num").text(num_txt));
    if !label.is_empty() {
        wrap.push(DomSpec::html("div", "md-gauge-lbl").text(label));
    }
    Some(DiagramOut {
        root: wrap,
        hover: None,
    })
}

fn compare_chart_el(data: &ChartData) -> Option<DiagramOut> {
    let rows = &data.rows[..data.rows.len().min(4)];
    if rows.len() < 2 {
        return bars_el(data);
    }
    let max = rows.iter().map(|r| r.value.abs()).fold(1e-9, f64::max);
    let mut wrap = DomSpec::html("div", "md-ch");
    let delta = pct_change(rows[0].value, rows[1].value);
    if let Some(h) = chart_head(&data.title, &delta) {
        wrap.push(h);
    }
    let mut list = DomSpec::html("div", "md-bars");
    for (i, r) in rows.iter().enumerate() {
        let mut row = DomSpec::html("div", "md-bar-row");
        row.push(DomSpec::html("span", "md-bar-label").text(clip(&r.label, 40)));
        let mut track = DomSpec::html("span", "md-bar-track");
        let w = ((r.value.abs() / max) * 100.0).clamp(1.5, 100.0);
        let mut fill = DomSpec::html("i", "").style("width", format!("{w:.1}%"));
        if i == 0 && rows.len() == 2 {
            fill = fill.style("opacity", "0.45");
        }
        track.push(fill);
        row.push(track);
        row.push(DomSpec::html("span", "md-bar-val").text(fmt_val(r.value, &data.unit)));
        list.push(row);
    }
    wrap.push(list);
    Some(DiagramOut {
        root: wrap,
        hover: None,
    })
}

fn choices_el(src: &str) -> Option<DiagramOut> {
    let mut items = Vec::new();
    for raw in src.split('\n') {
        let line = strip_list_prefix(raw).trim();
        if line.is_empty() {
            continue;
        }
        if let Some((lbl, det)) = line.split_once("::").or_else(|| line.split_once('|')) {
            items.push((lbl.trim().to_string(), det.trim().to_string()));
        } else {
            items.push((line.to_string(), String::new()));
        }
    }
    if items.is_empty() {
        return None;
    }
    let mut box_el = DomSpec::html("div", "md-choices");
    for (lbl, det) in items.into_iter().take(8) {
        let mut btn = DomSpec::html("button", "md-choice")
            .attr("type", "button")
            .attr("data-choice", &lbl);
        btn.push(DomSpec::html("span", "md-choice-lbl").text(lbl));
        if !det.is_empty() {
            btn.push(DomSpec::html("span", "md-choice-desc").text(det));
        }
        box_el.push(btn);
    }
    Some(DiagramOut {
        root: box_el,
        hover: None,
    })
}

/// Build a structured DOM/SVG specification and hover metadata for any diagram fence.
pub fn build_diagram(kind: &str, src: &str, avail: f64, uid: u64) -> Option<DiagramOut> {
    match kind {
        "mindmap" => mindmap_svg(src, avail).map(|root| DiagramOut { root, hover: None }),
        "flow" => flow_svg(src, avail, uid).map(|root| DiagramOut { root, hover: None }),
        "options" | "choices" => choices_el(src),
        _ => {
            let data = parse_chart(kind, src);
            match data.kind.as_str() {
                "line" | "area" | "spark" => line_chart_el(&data, avail, uid),
                "donut" => donut_chart_el(&data),
                "gauge" => gauge_chart_el(&data),
                "compare" => compare_chart_el(&data),
                "bars" => bars_el(&data),
                _ => columns_chart_el(&data),
            }
        }
    }
}
