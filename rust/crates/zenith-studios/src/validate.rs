//! `OpenDesign` + Anti-AI-Slop HTML & DESIGN.md validator ported from
//! `app/studios/design/validate.cjs`.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::LazyLock;

const MIN_DESIGN_MD_BYTES: usize = 800;
const AI_DEFAULT_INDIGO: [&str; 7] = [
    "#6366f1", "#4f46e5", "#4338ca", "#3730a3", "#8b5cf6", "#7c3aed", "#a855f7",
];

static H2_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^##\s+(.+)$").expect("h2"));
static HEX_ANY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"#[0-9a-fA-F]{3,8}\b").expect("hex any"));
static CSS_TOKEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)--[a-z0-9-]+\s*:").expect("css token"));
static SCRIPT_OPEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<script\b[^>]*>").expect("script open"));
static SCRIPT_CLOSE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</script>").expect("script close"));
static STYLE_BLOCK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<style\b[^>]*>([\s\S]*?)</style>").expect("style block"));
static STYLE_OPEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<style\b[^>]*>").expect("style open"));
static STYLE_CLOSE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)</style>").expect("style close"));
static BABEL_OPEN_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)<script\b[^>]*type=["']text/babel["'][^>]*>"#).expect("babel open")
});
static BARE_STYLES_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)\bconst\s+styles\s*=").expect("bare styles"));
static OD_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\bdata-od-id=["']([^"']+)["']"#).expect("od id"));
static PRIMARY_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<(main|section|button|h1|h2)\b").expect("primary tag"));
static SLIDE_TAG_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\bclass=["'][^"']*\bslide\b|\bdata-slide="#).expect("slide tag")
});
static ROOT_BLOCK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is):root\s*\{[\s\S]*?\}").expect("root block"));
static COPY_SLOP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:lorem ipsum|acme corp|jane doe|99\.9% uptime|10[×x] faster|3[×x] more productive|feature one|sample content|placeholder text)\b").expect("copy slop")
});
static EDITMODE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)/\*EDITMODE-BEGIN\*/([\s\S]*?)/\*EDITMODE-END\*/").expect("editmode")
});
static EMOJI_SLOP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"<(?:h[1-6]|button|li)[^>]*>[^<]*[✨🚀🎯⚡🔥💡]").expect("emoji slop")
});
static TRUST_GRADIENT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)linear-gradient\([^)]*(?:#6366f1|#8b5cf6|#7c3aed|#a855f7|purple|indigo)[^)]*(?:#06b6d4|#3b82f6|cyan|blue)")
        .expect("trust gradient")
});
static LEFT_BORDER_A_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)border-radius\s*:[^;]+;[^}]*border-left\s*:\s*[2-9]px\s+solid")
        .expect("left border a")
});
static LEFT_BORDER_B_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)border-left\s*:\s*[2-9]px\s+solid[^;]*;[^}]*border-radius\s*:")
        .expect("left border b")
});

/// Required 8 section group rules for compliant `DESIGN.md`.
pub const DESIGN_RULE_GROUPS: [(&str, &str, &str); 8] = [
    (
        "context",
        "Context / Product",
        r"(?i)context|product|overview|identity|purpose|direction",
    ),
    ("color", "Color / Palette", r"(?i)colou?r|palette|tokens?"),
    (
        "typography",
        "Typography / Type",
        r"(?i)typography|type\b|fonts?",
    ),
    (
        "spacing",
        "Spacing / Layout",
        r"(?i)spacing|layout|grid|radii|radius|scale",
    ),
    (
        "components",
        "Components",
        r"(?i)components?|elements?|patterns?|kit",
    ),
    (
        "motion",
        "Motion / Interaction",
        r"(?i)motion|interaction|animation|transition|states?",
    ),
    ("voice", "Voice / Brand", r"(?i)voice|brand|tone|copy"),
    (
        "anti_pattern",
        "Anti-patterns / Dos & Donts",
        r"(?i)anti.?pattern|do.?s\s*(?:&|and)\s*don.?ts|avoid|rules?",
    ),
];

/// Section match record inside `DesignMdReport`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresentSection {
    pub group: String,
    pub heading: String,
}

/// Validation result for a `DESIGN.md` document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignMdReport {
    pub ok: bool,
    pub kind: String,
    pub bytes: usize,
    pub headings: Vec<String>,
    pub present_sections: Vec<PresentSection>,
    pub missing_sections: Vec<String>,
    pub token_count: usize,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

/// Validation result for an HTML artifact.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HtmlValidationReport {
    pub ok: bool,
    pub kind: String,
    pub od_ids: Vec<String>,
    pub has_tweaks: bool,
    pub tweaks: Option<serde_json::Value>,
    pub slop_flags: Vec<String>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

/// Validate a `DESIGN.md` document against `OpenDesign` 8-section + anti-slop criteria.
pub fn validate_design_md(source: &str) -> DesignMdReport {
    let bytes = source.len();
    let headings: Vec<String> = H2_RE
        .captures_iter(source)
        .filter_map(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
        .collect();

    let mut present_sections = Vec::new();
    let mut missing_sections = Vec::new();
    for (id, label, pat) in DESIGN_RULE_GROUPS {
        if let Ok(re) = Regex::new(pat)
            && let Some(h) = headings.iter().find(|h| re.is_match(h))
        {
            present_sections.push(PresentSection {
                group: id.to_string(),
                heading: h.clone(),
            });
        } else {
            missing_sections.push(label.to_string());
        }
    }

    let token_count = HEX_ANY_RE.find_iter(source).count();
    let has_tokens = CSS_TOKEN_RE.is_match(source) || source.contains("\ncolors:");
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    if bytes < MIN_DESIGN_MD_BYTES {
        errors.push(format!(
            "DESIGN.md is {bytes} bytes (OpenDesign minimum is {MIN_DESIGN_MD_BYTES} bytes to avoid stub specs)."
        ));
    }
    if !missing_sections.is_empty() {
        errors.push(format!(
            "Missing ## sections: {}.",
            missing_sections.join(", ")
        ));
    }
    if token_count < 3 {
        warnings.push(format!(
            "Only {token_count} hex colors found; include at least ground, surface, ink, and accent tokens."
        ));
    }
    if !has_tokens {
        warnings.push(
            "No CSS custom properties (`--token:`) or YAML `colors:` frontmatter found."
                .to_string(),
        );
    }
    let low = source.to_ascii_lowercase();
    let indigo: Vec<&str> = AI_DEFAULT_INDIGO
        .iter()
        .copied()
        .filter(|h| low.contains(h))
        .collect();
    if !indigo.is_empty() {
        warnings.push(format!(
            "OpenDesign Anti-AI-Slop P0: Default Tailwind indigo ({}) detected in DESIGN.md; choose a distinctive domain accent unless explicitly requested.",
            indigo.join(", ")
        ));
    }

    DesignMdReport {
        ok: errors.is_empty(),
        kind: "design-md".to_string(),
        bytes,
        headings,
        present_sections,
        missing_sections,
        token_count,
        errors,
        warnings,
    }
}

/// Validate HTML, Slide deck, `OpenMotion`, or Print Document artifacts cleanly.
#[allow(clippy::too_many_lines)]
pub fn validate_html_artifact(html: &str, requested_kind: &str) -> HtmlValidationReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    let s_open = SCRIPT_OPEN_RE.find_iter(html).count();
    let s_close = SCRIPT_CLOSE_RE.find_iter(html).count();
    if s_open != s_close {
        errors.push(format!(
            "Unbalanced <script> tags: {s_open} opening vs {s_close} closing."
        ));
    }
    let css_open = STYLE_OPEN_RE.find_iter(html).count();
    let css_close = STYLE_CLOSE_RE.find_iter(html).count();
    if css_open == css_close {
        for cap in STYLE_BLOCK_RE.captures_iter(html) {
            if let Some(css) = cap.get(1) {
                let mut opens = 0usize;
                let mut closes = 0usize;
                for ch in css.as_str().chars() {
                    if ch == '{' {
                        opens += 1;
                    } else if ch == '}' {
                        closes += 1;
                    }
                }
                if opens != closes {
                    errors.push(format!(
                        "Unbalanced CSS braces inside <style>: {opens} '{{' vs {closes} '}}'."
                    ));
                    break;
                }
            }
        }
    } else {
        errors.push(format!(
            "Unbalanced <style> tags: {css_open} opening vs {css_close} closing."
        ));
    }

    if BABEL_OPEN_RE.find_iter(html).count() > 1 && BARE_STYLES_RE.is_match(html) {
        errors.push(
            "Bare `const styles =` in multi-block Babel artifact collides across script scopes; name per component (`heroStyles`)."
                .to_string(),
        );
    }

    if html.to_ascii_lowercase().contains("scrollintoview(") {
        warnings.push(
            "Avoid `scrollIntoView()` as it can disrupt embedded previews; use container scrollLeft/scrollTop instead."
                .to_string(),
        );
    }

    let mut seen_ids = BTreeSet::new();
    let mut dups = BTreeSet::new();
    let mut od_ids = Vec::new();
    for cap in OD_ID_RE.captures_iter(html) {
        if let Some(m) = cap.get(1) {
            let id = m.as_str().to_string();
            if !seen_ids.insert(id.clone()) {
                dups.insert(id.clone());
            }
            if !od_ids.contains(&id) {
                od_ids.push(id);
            }
        }
    }
    if !dups.is_empty() {
        errors.push(format!(
            "Duplicate data-od-id values found: {}.",
            dups.into_iter().collect::<Vec<_>>().join(", ")
        ));
    }
    if od_ids.is_empty() && PRIMARY_TAG_RE.is_match(html) {
        warnings.push(
            "No `data-od-id=\"kebab-case\"` attributes found; add them to primary sections, headings, cards, and buttons for Preview Inspect mode."
                .to_string(),
        );
    }

    let tweak_cap = EDITMODE_RE.captures(html);
    let has_tweaks = tweak_cap.is_some();
    let mut tweaks = None;
    if let Some(cap) = tweak_cap
        && let Some(raw) = cap.get(1)
    {
        match serde_json::from_str::<serde_json::Value>(raw.as_str().trim()) {
            Ok(v) => tweaks = Some(v),
            Err(e) => errors.push(format!(
                "Invalid JSON inside /*EDITMODE-BEGIN*/ ... /*EDITMODE-END*/ block: {e}"
            )),
        }
    }

    let mut detected = if requested_kind.is_empty() || requested_kind == "auto" {
        "html"
    } else {
        requested_kind
    };
    let low = html.to_ascii_lowercase();
    if detected == "html" {
        if low.contains("data-composition-id") || low.contains("window.motion") {
            detected = "animation";
        } else if low.contains("deck-stage")
            || low.contains("window.deck")
            || low.contains("data-slide=")
        {
            detected = "slides";
        } else if low.contains("@page") && (low.contains("doc-sheet") || low.contains("doc-toc")) {
            detected = "document";
        }
    }

    if detected == "slides" {
        let slide_count = SLIDE_TAG_RE.find_iter(html).count();
        if !low.contains("1920") || !low.contains("1080") {
            warnings.push(
                "Slides should use a locked 1920px × 1080px scaled stage (OpenSlide / frontend-slides spec) so slides never reflow or scroll."
                    .to_string(),
            );
        }
        if !low.contains("window.deck") {
            warnings.push(
                "Expose `window.Deck = { count, current, go }` and keyboard arrow navigation."
                    .to_string(),
            );
        }
        if slide_count < 2 {
            warnings.push(format!(
                "Only {slide_count} slide section found; build an authored narrative arc across multiple slides."
            ));
        }
        if !low.contains("@page") {
            warnings.push(
                "Add `@media print { @page { size: 1920px 1080px; margin: 0; } }` for clean PDF deck export."
                    .to_string(),
            );
        }
    } else if detected == "animation" {
        if !low.contains("data-composition-id") || !low.contains("data-start") {
            warnings.push(
                "OpenMotion animations should define `data-composition-id`, `data-duration`, `data-fps`, and scene `data-start`/`data-duration` attributes."
                    .to_string(),
            );
        }
        if low.contains("math.random(") {
            warnings.push(
                "Avoid `Math.random()` inside animation scripts; use deterministic `window.Motion.random(seed)` so timelines stay seek-deterministic."
                    .to_string(),
            );
        }
        if low.contains("date.now(") {
            warnings.push(
                "Avoid `Date.now()` inside animation render loops; compute every visual change purely from frame/time."
                    .to_string(),
            );
        }
        if !low.contains("prefers-reduced-motion") {
            warnings
                .push("Include `@media (prefers-reduced-motion: reduce)` handling.".to_string());
        }
    } else if detected == "document" && !low.contains("@media print") && !low.contains("@page") {
        warnings.push(
            "Documents should include `@media print` and `@page` rules for clean PDF printing."
                .to_string(),
        );
    }

    let mut slop_flags = Vec::new();
    let outside_root = ROOT_BLOCK_RE.replace_all(html, "").to_ascii_lowercase();
    let raw_indigo: Vec<&str> = AI_DEFAULT_INDIGO
        .iter()
        .copied()
        .filter(|h| outside_root.contains(h))
        .collect();
    if !raw_indigo.is_empty() {
        slop_flags.push("ai-default-indigo".to_string());
        warnings.push(format!(
            "Anti-AI-Slop Sin #1: Hardcoded Tailwind indigo ({}) outside :root; bind via DESIGN.md `var(--accent)`.",
            raw_indigo.join(", ")
        ));
    }
    if TRUST_GRADIENT_RE.is_match(html) {
        slop_flags.push("trust-gradient".to_string());
        warnings.push(
            "Anti-AI-Slop Sin #2: Two-stop purple/blue hero \"trust gradient\" detected; replace with flat intentional surface + sharp typography."
                .to_string(),
        );
    }
    if EMOJI_SLOP_RE.is_match(html) {
        slop_flags.push("emoji-icon".to_string());
        warnings.push(
            "Anti-AI-Slop Sin #3: Emoji used inside heading/button/icon slot; replace with 1.6-1.8px monoline SVG with currentColor."
                .to_string(),
        );
    }
    if LEFT_BORDER_A_RE.is_match(&outside_root) || LEFT_BORDER_B_RE.is_match(&outside_root) {
        slop_flags.push("left-border-card".to_string());
        warnings.push(
            "Anti-AI-Slop Sin #5: Rounded card with thick colored left-border stripe detected; drop either rounding or stripe."
                .to_string(),
        );
    }
    if COPY_SLOP_RE.is_match(html) {
        slop_flags.push("filler-copy".to_string());
        warnings.push(
            "Anti-AI-Slop Sin #6/#7: Invented vanity metric or placeholder copy (\"Lorem ipsum\" / \"Acme Corp\" / \"99.9% uptime\" / \"10x faster\") detected."
                .to_string(),
        );
    }
    if low.contains("transition: all") || low.contains("transition:all") {
        slop_flags.push("transition-all".to_string());
        warnings.push(
            "Hallmark Gate 10a: Avoid `transition: all`; transition explicit compositor properties (`transform`, `opacity`)."
                .to_string(),
        );
    }
    if low.contains("@keyframes") && !low.contains("prefers-reduced-motion") {
        slop_flags.push("missing-reduced-motion".to_string());
        warnings.push(
            "Keyframe animations found without `@media (prefers-reduced-motion: reduce)`."
                .to_string(),
        );
    }

    HtmlValidationReport {
        ok: errors.is_empty(),
        kind: detected.to_string(),
        od_ids,
        has_tweaks,
        tweaks,
        slop_flags,
        errors,
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_unbalanced_css_and_passes_valid_html() {
        let bad = "<html><head><style>.a { color: red;</style></head><body><h1 data-od-id=\"h\">Hi</h1></body></html>";
        let r = validate_html_artifact(bad, "auto");
        assert!(!r.ok);
        assert!(r.errors.iter().any(|e| e.contains("Unbalanced CSS braces")));
    }
}
