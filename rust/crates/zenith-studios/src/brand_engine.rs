//! `OpenDesign` Brand Engine ported from `app/studios/design/brand-engine.cjs`:
//! RGB/HSL math, WCAG contrast ratio, 10-step accent ramp, HTML/CSS palette scraper,
//! semantic CSS variables, 8-section DESIGN.md generator, and interactive kinetic kit.html.

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::LazyLock;
use zenith_core::textutil::slug;

static HEX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b").expect("hex regex"));
static TITLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<title[^>]*>([\s\S]*?)</title>").expect("title regex"));
static FONT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)font-family\s*:\s*([^;}{"'\n]+)"#).expect("font regex"));
static RAD_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)border-radius\s*:\s*([0-9.]+(?:px|rem))").expect("rad regex")
});

/// RGB color triplet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rgb {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

/// HSL color coordinates (`h` in `[0,360)`, `s` and `l` in `[0,100]`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hsl {
    pub h: f64,
    pub s: f64,
    pub l: f64,
}

/// Scraped brand metadata extracted from HTML/CSS text.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrapedBrand {
    pub title: String,
    pub description: String,
    pub url: String,
    pub colors: Vec<String>,
    pub fonts: Vec<String>,
    pub radii: Vec<String>,
}

/// Normalized design system seed produced by `build_seed`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrandSeed {
    pub name: String,
    pub slug: String,
    #[serde(default)]
    pub source_url: String,
    pub tagline: String,
    pub scheme: String,
    pub color_primary: String,
    pub color_bg: String,
    pub color_surface: String,
    pub color_fg: String,
    pub color_muted: String,
    pub color_border: String,
    pub ladder: Vec<String>,
    #[serde(default)]
    pub extra_colors: Vec<String>,
    pub font_display: String,
    pub font_body: String,
    pub font_mono: String,
    pub radius_base: u32,
    pub space_unit: u32,
}

/// Parse `#rgb` or `#rrggbb` into RGB, defaulting to `#1677ff` on malformed strings.
pub fn hex_to_rgb(hex: &str) -> Rgb {
    let clean = hex.trim().trim_start_matches('#');
    let full = if clean.len() == 3 {
        let mut s = String::with_capacity(6);
        for c in clean.chars() {
            s.push(c);
            s.push(c);
        }
        s
    } else {
        clean.chars().take(6).collect()
    };
    if full.len() == 6
        && full.bytes().all(|b| b.is_ascii_hexdigit())
        && let Ok(n) = u32::from_str_radix(&full, 16)
    {
        return Rgb {
            r: ((n >> 16) & 255) as u8,
            g: ((n >> 8) & 255) as u8,
            b: (n & 255) as u8,
        };
    }
    Rgb {
        r: 22,
        g: 119,
        b: 255,
    }
}

/// Format an RGB triplet as lowercase `#rrggbb`.
pub fn rgb_to_hex(rgb: Rgb) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb.r, rgb.g, rgb.b)
}

/// Convert RGB to HSL.
pub fn rgb_to_hsl(rgb: Rgb) -> Hsl {
    let red = f64::from(rgb.r) / 255.0;
    let green = f64::from(rgb.g) / 255.0;
    let blue = f64::from(rgb.b) / 255.0;
    let max_c = red.max(green).max(blue);
    let min_c = red.min(green).min(blue);
    let light = f64::midpoint(max_c, min_c);
    let mut hue = 0.0;
    let mut sat = 0.0;
    if (max_c - min_c).abs() > f64::EPSILON {
        let delta = max_c - min_c;
        sat = if light > 0.5 {
            delta / (2.0 - max_c - min_c)
        } else {
            delta / (max_c + min_c)
        };
        hue = if (max_c - red).abs() <= f64::EPSILON {
            ((green - blue) / delta + if green < blue { 6.0 } else { 0.0 }) * 60.0
        } else if (max_c - green).abs() <= f64::EPSILON {
            ((blue - red) / delta + 2.0) * 60.0
        } else {
            ((red - green) / delta + 4.0) * 60.0
        };
    }
    Hsl {
        h: hue,
        s: sat * 100.0,
        l: light * 100.0,
    }
}

/// Convert HSL back into RGB.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn hsl_to_rgb(hsl: Hsl) -> Rgb {
    let hue = ((hsl.h % 360.0) + 360.0) % 360.0;
    let sat = hsl.s.clamp(0.0, 100.0) / 100.0;
    let light = hsl.l.clamp(0.0, 100.0) / 100.0;
    let chroma = (1.0 - (2.0 * light - 1.0).abs()) * sat;
    let secondary = chroma * (1.0 - (((hue / 60.0) % 2.0) - 1.0).abs());
    let match_l = light - chroma / 2.0;
    let (red, green, blue) = if hue < 60.0 {
        (chroma, secondary, 0.0)
    } else if hue < 120.0 {
        (secondary, chroma, 0.0)
    } else if hue < 180.0 {
        (0.0, chroma, secondary)
    } else if hue < 240.0 {
        (0.0, secondary, chroma)
    } else if hue < 300.0 {
        (secondary, 0.0, chroma)
    } else {
        (chroma, 0.0, secondary)
    };
    Rgb {
        r: ((red + match_l) * 255.0).round().clamp(0.0, 255.0) as u8,
        g: ((green + match_l) * 255.0).round().clamp(0.0, 255.0) as u8,
        b: ((blue + match_l) * 255.0).round().clamp(0.0, 255.0) as u8,
    }
}

/// Relative WCAG luminance in `[0.0..=1.0]`.
pub fn luminance(hex: &str) -> f64 {
    let rgb = hex_to_rgb(hex);
    let lin = |c: u8| -> f64 {
        let v = f64::from(c) / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b)
}

/// WCAG contrast ratio between two hex colors (`>= 1.0`).
pub fn contrast_ratio(a: &str, b: &str) -> f64 {
    let la = luminance(a);
    let lb = luminance(b);
    (la.max(lb) + 0.05) / (la.min(lb) + 0.05)
}

fn js_clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.min(hi).max(lo)
}

/// Deterministically generate a 10-step accent ramp centered at index 5 (step 6).
pub fn generate_ladder(base_hex: &str) -> Vec<String> {
    let base = rgb_to_hsl(hex_to_rgb(base_hex));
    let mut steps = Vec::with_capacity(10);
    for i in 1..=10 {
        if i == 6 {
            steps.push(rgb_to_hex(hex_to_rgb(base_hex)));
            continue;
        }
        let dist = f64::from(i - 6);
        let hue_shift = if base.s < 8.0 {
            0.0
        } else {
            dist * if (60.0..=240.0).contains(&base.h) {
                -1.4
            } else {
                1.4
            }
        };
        let l = if dist < 0.0 {
            js_clamp(base.l + (-dist / 5.0) * (96.0 - base.l), base.l, 97.0)
        } else {
            js_clamp(base.l - (dist / 4.0) * (base.l - 12.0), 10.0, base.l)
        };
        let s = if base.s < 8.0 {
            base.s
        } else if dist < 0.0 {
            js_clamp(base.s * (1.0 - (-dist * 0.13)), 8.0, 96.0)
        } else {
            js_clamp(base.s * (1.0 + dist * 0.04), base.s, 96.0)
        };
        steps.push(rgb_to_hex(hsl_to_rgb(Hsl {
            h: base.h + hue_shift,
            s,
            l,
        })));
    }
    steps
}

/// Scrape hex colors, font families, border-radius samples, and `<title>` from HTML/CSS text.
pub fn scrape_css_and_html(src: &str, base_url: &str) -> ScrapedBrand {
    let title = TITLE_RE
        .captures(src)
        .and_then(|c| c.get(1))
        .map_or_else(String::new, |m| {
            m.as_str()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(80)
                .collect()
        });

    let mut hex_counts: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    for (idx, m) in HEX_RE.find_iter(src).enumerate() {
        let mut h = m.as_str().to_ascii_lowercase();
        if h.len() == 4 {
            let cs: Vec<char> = h.chars().collect();
            h = format!("#{}{}{}{}{}{}", cs[1], cs[1], cs[2], cs[2], cs[3], cs[3]);
        }
        let entry = hex_counts.entry(h).or_insert((0, idx));
        entry.0 += 1;
    }
    let mut ranked_colors: Vec<(String, usize, usize)> = hex_counts
        .into_iter()
        .map(|(k, (c, i))| (k, c, i))
        .collect();
    ranked_colors.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));

    let mut font_counts: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    for (idx, caps) in FONT_RE.captures_iter(src).enumerate() {
        if let Some(m) = caps.get(1) {
            let first = m
                .as_str()
                .split(',')
                .next()
                .unwrap_or("")
                .trim_matches(['"', '\'', ' ']);
            if !first.is_empty()
                && !matches!(
                    first.to_ascii_lowercase().as_str(),
                    "inherit"
                        | "initial"
                        | "unset"
                        | "sans-serif"
                        | "serif"
                        | "monospace"
                        | "system-ui"
                )
            {
                let entry = font_counts.entry(first.to_string()).or_insert((0, idx));
                entry.0 += 1;
            }
        }
    }
    let mut ranked_fonts: Vec<(String, usize, usize)> = font_counts
        .into_iter()
        .map(|(k, (c, i))| (k, c, i))
        .collect();
    ranked_fonts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));

    let radii: Vec<String> = RAD_RE
        .captures_iter(src)
        .filter_map(|c| c.get(1).map(|m| m.as_str().to_string()))
        .take(12)
        .collect();

    ScrapedBrand {
        title,
        description: String::new(),
        url: base_url.to_string(),
        colors: ranked_colors
            .into_iter()
            .take(12)
            .map(|(c, _, _)| c)
            .collect(),
        fonts: ranked_fonts
            .into_iter()
            .take(4)
            .map(|(f, _, _)| f)
            .collect(),
        radii,
    }
}

/// Normalize seed input options into a complete [`BrandSeed`].
#[allow(clippy::too_many_arguments)]
pub fn build_seed(
    name: &str,
    tagline: &str,
    url: &str,
    colors: &[String],
    fonts: &[String],
    accent: Option<&str>,
    background: Option<&str>,
    foreground: Option<&str>,
    scheme: Option<&str>,
    radius: Option<u32>,
    space_unit: Option<u32>,
) -> BrandSeed {
    let mut palette = Vec::new();
    for c in colors {
        let hex = rgb_to_hex(hex_to_rgb(c));
        palette.push(hex);
    }
    let accent_pick = accent
        .map(|s| rgb_to_hex(hex_to_rgb(s)))
        .or_else(|| {
            palette
                .iter()
                .find(|c| {
                    let hsl = rgb_to_hsl(hex_to_rgb(c));
                    hsl.s > 18.0 && hsl.l > 18.0 && hsl.l < 84.0
                })
                .cloned()
        })
        .or_else(|| palette.first().cloned())
        .unwrap_or_else(|| "#2563eb".to_string());

    let explicit_bg = background.map(|s| rgb_to_hex(hex_to_rgb(s)));
    let dark_bias = scheme.is_some_and(|s| s.eq_ignore_ascii_case("dark"))
        || explicit_bg.as_deref().is_some_and(|b| luminance(b) < 0.25);
    let bg = explicit_bg.unwrap_or_else(|| {
        if dark_bias {
            palette
                .iter()
                .find(|c| luminance(c) < 0.14)
                .cloned()
                .unwrap_or_else(|| "#0c0d10".to_string())
        } else {
            palette
                .iter()
                .find(|c| luminance(c) > 0.78)
                .cloned()
                .unwrap_or_else(|| "#fafaf9".to_string())
        }
    });
    let is_dark = luminance(&bg) < 0.3;
    let scheme_str = if is_dark { "dark" } else { "light" };

    let fg = foreground.map_or_else(
        || if is_dark { "#f4f4f5" } else { "#111214" }.to_string(),
        |s| rgb_to_hex(hex_to_rgb(s)),
    );
    let surface = if is_dark { "#15161a" } else { "#ffffff" }.to_string();
    let muted = if is_dark { "#8e929b" } else { "#656972" }.to_string();
    let border = if is_dark { "#262830" } else { "#e4e5e7" }.to_string();

    let raw_name = if name.trim().is_empty() {
        "Custom Brand System"
    } else {
        name.trim()
    };
    let clean_name: String = raw_name.chars().take(60).collect();
    let slug_src = if name.trim().is_empty() {
        "brand-system"
    } else {
        name.trim()
    };
    let mut clean_slug = slug(slug_src);
    if clean_slug.is_empty() {
        clean_slug = "brand-system".to_string();
    }
    clean_slug.truncate(48);

    let tagline_clean = if tagline.trim().is_empty() {
        "Precision design system with derived token ramps".to_string()
    } else {
        tagline.chars().take(200).collect()
    };

    BrandSeed {
        name: clean_name,
        slug: clean_slug,
        source_url: url.chars().take(300).collect(),
        tagline: tagline_clean,
        scheme: scheme_str.to_string(),
        color_primary: accent_pick.clone(),
        color_bg: bg,
        color_surface: surface,
        color_fg: fg,
        color_muted: muted,
        color_border: border,
        ladder: generate_ladder(&accent_pick),
        extra_colors: palette.into_iter().take(8).collect(),
        font_display: fonts
            .first()
            .cloned()
            .unwrap_or_else(|| "Space Grotesk".to_string()),
        font_body: fonts
            .get(1)
            .or_else(|| fonts.first())
            .cloned()
            .unwrap_or_else(|| "DM Sans".to_string()),
        font_mono: "IBM Plex Mono".to_string(),
        radius_base: radius.unwrap_or(10),
        space_unit: space_unit.unwrap_or(8),
    }
}

/// Build semantic light/dark `:root` CSS custom properties for `seed`.
pub fn build_variables_css(seed: &BrandSeed) -> String {
    let scale = seed
        .ladder
        .iter()
        .enumerate()
        .map(|(i, h)| format!("  --brand-accent-{}: {h};", i + 1))
        .collect::<Vec<_>>()
        .join("\n");
    let r_sm = seed.radius_base.saturating_sub(4).max(2);
    let r_md = seed.radius_base;
    let r_lg = seed.radius_base + 6;
    let dark_background = if seed.scheme == "dark" {
        &seed.color_bg
    } else {
        "#0b0c0e"
    };
    let dark_surface = if seed.scheme == "dark" {
        &seed.color_surface
    } else {
        "#141519"
    };
    let dark_foreground = if seed.scheme == "dark" {
        &seed.color_fg
    } else {
        "#f4f4f6"
    };
    format!(
        ":root {{\n  --bg: {};\n  --surface: {};\n  --fg: {};\n  --muted: {};\n  --border: {};\n  --accent: {};\n{scale}\n  --font-display: \"{}\", system-ui, sans-serif;\n  --font-body: \"{}\", system-ui, sans-serif;\n  --font-mono: \"{}\", ui-monospace, monospace;\n  --radius-sm: {r_sm}px;\n  --radius-md: {r_md}px;\n  --radius-lg: {r_lg}px;\n  --space-unit: {}px;\n}}\n\n.dark {{\n  --bg: {dark_background};\n  --surface: {dark_surface};\n  --fg: {dark_foreground};\n  --muted: #8c909c;\n  --border: #252730;\n}}\n",
        seed.color_bg,
        seed.color_surface,
        seed.color_fg,
        seed.color_muted,
        seed.color_border,
        seed.color_primary,
        seed.font_display,
        seed.font_body,
        seed.font_mono,
        seed.space_unit
    )
}

/// Build compliant 8-section DESIGN.md with YAML token frontmatter and component recipes.
pub fn build_design_md(seed: &BrandSeed, css_text: &str) -> String {
    let ratio = format!("{:.2}", contrast_ratio(&seed.color_bg, &seed.color_fg));
    let escaped_name = seed.name.replace('"', "\\\"");
    let source_note = if seed.source_url.is_empty() {
        String::new()
    } else {
        format!(" from {}", seed.source_url)
    };
    let posture = if seed.scheme == "dark" {
        "Dark precision surface with restrained ink hierarchy"
    } else {
        "Clean editorial light ground with crisp ink contrast"
    };
    let r_lg = seed.radius_base + 6;
    let r_md = seed.radius_base;
    let r_badge = seed.radius_base.saturating_sub(4).max(4);
    let trimmed_css = css_text.trim();
    format!(
        r#"---
name: "{escaped_name}"
category: Brand Systems
surface: web
colors:
  bg: "{bg}"
  surface: "{surface}"
  fg: "{fg}"
  muted: "{muted}"
  border: "{border}"
  accent: "{accent}"
---

# {name}

> Derived via OpenDesign Brand Engine{source_note}. Contrast ratio (fg/bg): {ratio}:1.

## Product & Context
- **Identity:** {name} — {tagline}
- **Surface posture:** {posture}
- **Target surfaces:** Product dashboards, interactive landing pages, and reusable component kits.

## Color Palette
| Token | Role | Hex | Ladder / Notes |
| --- | --- | --- | --- |
| `--bg` | Page ground | `{bg}` | Primary canvas backdrop |
| `--surface` | Elevated card / pane | `{surface}` | Secondary container layer |
| `--fg` | Primary ink | `{fg}` | Contrast {ratio}:1 against `--bg` |
| `--muted` | Secondary metadata | `{muted}` | Labels, timestamps, subtle captions |
| `--border` | Hairline divider | `{border}` | Structural edges only when needed |
| `--accent` | Primary action & focus | `{accent}` | 10-step ramp: {ladder} |

## Typography
- **Display:** `{fdisp}` (weight 600–700, tight tracking `-0.025em`, line-height `1.08`)
- **Body:** `{fbody}` (weight 400–500, size `14px–16px`, line-height `1.55`)
- **Mono:** `{fmono}` (`tabular-nums` on metrics, timestamps, and code tokens)

## Spacing & Layout Grid
- **Base unit:** `{space}px` rhythm (`4px`, `8px`, `16px`, `24px`, `40px`, `64px`)
- **Concentric radii:** outer `{r_lg}px`, control `{r_md}px`, inner badge `{r_badge}px`
- **Asymmetric restraint:** Prefer clean multi-column splits and generous breathing room over uniform 3-card grids.

## Components
```css
{trimmed_css}
.od-btn {{ display:inline-flex; align-items:center; gap:8px; height:36px; padding:0 16px; border:0; border-radius:var(--radius-md); font:500 13.5px/1 var(--font-body); background:var(--accent); color:#fff; cursor:pointer; }}
.od-card {{ background:var(--surface); border-radius:var(--radius-lg); padding:20px; color:var(--fg); }}
.od-badge {{ display:inline-flex; align-items:center; padding:4px 10px; border-radius:var(--radius-sm); background:var(--brand-accent-2); color:var(--brand-accent-9); font:500 11.5px/1 var(--font-mono); }}
```

## Motion & Interaction
- **Easing:** `cubic-bezier(0.22, 1, 0.36, 1)` on surface transitions (`160ms–240ms`).
- **Focus:** Clear `focus-visible` ring using `--accent`; never rely on hover-only affordances.

## Voice & Brand
- Direct, technical, and concrete. Use real domain numbers and crisp labels instead of filler copy.

## Anti-patterns
- Never hardcode hex values outside `:root` custom properties.
- Avoid purple neon glows, gratuitous drop shadows, Lorem Ipsum, and generic 3-card SaaS hero templates.
"#,
        escaped_name = escaped_name,
        bg = seed.color_bg,
        surface = seed.color_surface,
        fg = seed.color_fg,
        muted = seed.color_muted,
        border = seed.color_border,
        accent = seed.color_primary,
        name = seed.name,
        source_note = source_note,
        ratio = ratio,
        tagline = seed.tagline,
        posture = posture,
        ladder = seed.ladder.join(" "),
        fdisp = seed.font_display,
        fbody = seed.font_body,
        fmono = seed.font_mono,
        space = seed.space_unit,
        r_lg = r_lg,
        r_md = r_md,
        r_badge = r_badge,
        trimmed_css = trimmed_css,
    )
}

/// Build interactive Kinetic System Kit showcase HTML with live sliders & `/*EDITMODE*/` tweaks.
#[allow(clippy::too_many_lines)]
pub fn build_kit_html(seed: &BrandSeed, css_text: &str) -> String {
    use std::fmt::Write as _;
    let mut swatches_html = String::new();
    for (i, hex) in seed.ladder.iter().enumerate() {
        let _ = write!(
            swatches_html,
            r#"<button type="button" class="sw" data-od-id="swatch-{}" data-hex="{hex}" title="Activate {hex}"><span class="sw-box" style="background:{hex}"></span><span>{:02} · {hex}</span></button>"#,
            i + 1,
            i + 1
        );
    }
    let edit_defaults = serde_json::to_string_pretty(&serde_json::json!({
        "accent": seed.color_primary,
        "radius": seed.radius_base,
        "dark": seed.scheme == "dark",
    }))
    .unwrap_or_else(|_| "{}".to_string());
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{name} — Kinetic System Kit</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<style>
{css_text}
*{{box-sizing:border-box}}
html,body{{margin:0;background:var(--bg);color:var(--fg);font:400 15px/1.55 var(--font-body);overflow-x:clip;transition:background .2s ease,color .2s ease}}
.kit{{min-height:100dvh;display:flex;flex-direction:column}}
.top{{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;padding:18px 32px;border-bottom:1px solid var(--border)}}
.mark{{font:700 clamp(18px,2.2vw,22px)/1.1 var(--font-display),sans-serif;letter-spacing:-0.015em;white-space:nowrap}}
.top-acts{{display:flex;flex-wrap:wrap;align-items:center;gap:10px}}
.pill{{height:34px;padding:0 16px;border-radius:var(--radius-sm);border:0;background:var(--accent);color:var(--bg);font:600 12.5px/1 var(--font-body);cursor:pointer;transition:opacity 140ms ease,transform 140ms ease}}
.pill:hover{{opacity:0.9}}.pill:active{{transform:scale(0.97)}}
.frame-btn{{height:34px;padding:0 14px;border-radius:var(--radius-sm);border:1px solid var(--border);background:var(--surface);color:var(--fg);font:600 12.5px/1 var(--font-body);cursor:pointer;transition:border-color 140ms,background 140ms}}
.frame-btn:hover{{border-color:var(--fg)}}
.hero{{padding:48px 32px 36px;display:grid;grid-template-columns:1.25fr 0.75fr;gap:32px;align-items:end;border-bottom:1px solid var(--border)}}
h1{{margin:0;font-family:var(--font-display),sans-serif;font-weight:800;font-size:clamp(44px,7.5vw,108px);line-height:0.94;letter-spacing:-0.03em;color:var(--fg)}}
.sub{{margin:16px 0 0;max-width:48ch;color:var(--muted);font-size:15px}}
.meta-card{{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:20px;display:grid;gap:12px}}
.meta-row{{display:flex;justify-content:space-between;gap:12px;font:500 12.5px/1.3 var(--font-mono);color:var(--muted);border-bottom:1px solid var(--border);padding-bottom:8px}}
.meta-row:last-child{{border-bottom:0;padding-bottom:0}}
.meta-row strong{{color:var(--fg);font-weight:600}}
.specimen{{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:24px 32px;border-bottom:1px solid var(--border)}}
.tile{{height:180px;display:grid;place-items:center;border-radius:var(--radius);background:var(--fg);color:var(--bg);font-family:var(--font-display),sans-serif;font-weight:700;font-size:clamp(72px,9vw,128px);line-height:1;user-select:none;transition:background 180ms,color 180ms}}
.tile.alt{{background:var(--accent);color:var(--bg)}}
.tile.soft{{background:var(--surface);color:var(--fg);border:1px solid var(--border)}}
.tile span{{display:inline-block;transition:transform 80ms linear}}
.controls-bar{{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:18px;padding:18px 32px;border-bottom:1px solid var(--border)}}
.slider-grp{{display:flex;align-items:center;gap:10px;font:500 12.5px/1 var(--font-mono);color:var(--muted)}}
.slider-grp input[type="range"]{{width:136px;accent-color:var(--accent);cursor:pointer}}
.sample-input{{height:34px;padding:0 12px;border-radius:var(--radius-sm);border:1px solid var(--border);background:var(--surface);color:var(--fg);font:400 13px/1 var(--font-body);min-width:200px}}
.swatches{{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:8px;padding:20px 32px 36px}}
.sw{{background:transparent;border:0;padding:0;text-align:left;cursor:pointer;font:500 10.5px/1.2 var(--font-mono);color:var(--muted)}}
.sw-box{{display:block;height:40px;border-radius:var(--radius-sm);margin-bottom:5px;transition:transform 140ms ease}}
.sw:hover .sw-box{{transform:translateY(-2px)}}
@media(max-width:860px){{.hero{{grid-template-columns:1fr}}.specimen{{grid-template-columns:repeat(2,1fr)}}.swatches{{grid-template-columns:repeat(5,1fr)}}}}
@media(prefers-reduced-motion:reduce){{*{{transition:none!important}}}}
</style>
</head>
<body>
<main class="kit" data-od-id="kit-main">
  <header class="top" data-od-id="kit-header">
    <span class="mark" data-od-id="kit-brand">{name}</span>
    <div class="top-acts">
      <button type="button" class="frame-btn" id="kitReset" data-od-id="kit-reset">Reset</button>
      <button type="button" class="pill" id="kitInvert" data-od-id="kit-theme-toggle" onclick="document.body.classList.toggle('dark')">Toggle Polarity</button>
    </div>
  </header>

  <section class="hero" data-od-id="kit-hero">
    <div>
      <h1 id="kitTitle" contenteditable="true" spellcheck="false" data-od-id="kit-title">{name}</h1>
      <p class="sub" data-od-id="kit-subtitle">{tagline}</p>
    </div>
    <aside class="meta-card" data-od-id="kit-token-summary">
      <div class="meta-row"><span>Display</span><strong>var(--font-display)</strong></div>
      <div class="meta-row"><span>Body</span><strong>var(--font-body)</strong></div>
      <div class="meta-row"><span>Mono</span><strong>var(--font-mono)</strong></div>
      <div class="meta-row"><span>Accent</span><strong id="kitAccentVal">var(--accent)</strong></div>
    </aside>
  </section>

  <section class="specimen" id="kitSpecimen" data-od-id="kit-specimen">
    <div class="tile" data-od-id="spec-a"><span>Aa</span></div>
    <div class="tile alt" data-od-id="spec-b"><span>Bb</span></div>
    <div class="tile soft" data-od-id="spec-c"><span>&amp;</span></div>
    <div class="tile soft" data-od-id="spec-d"><span>09</span></div>
  </section>

  <section class="controls-bar" data-od-id="kit-controls">
    <label class="slider-grp">Weight <input id="slWeight" type="range" min="400" max="900" step="50" value="700" data-od-id="slider-weight"></label>
    <label class="slider-grp">Track <input id="slTrack" type="range" min="-6" max="12" step="1" value="0" data-od-id="slider-track"></label>
    <input class="sample-input" id="kitSampleIn" type="text" placeholder="Type to preview heading..." data-od-id="input-sample" />
    <button type="button" class="pill" data-od-id="btn-primary">Primary Action</button>
    <button type="button" class="frame-btn" data-od-id="btn-secondary">Secondary Action</button>
  </section>

  <section class="swatches" data-od-id="kit-palette">{swatches_html}</section>
</main>
<script>
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{edit_defaults}/*EDITMODE-END*/;
(() => {{
  const slW = document.getElementById('slWeight');
  const slT = document.getElementById('slTrack');
  const title = document.getElementById('kitTitle');
  const sampleIn = document.getElementById('kitSampleIn');
  const accentLbl = document.getElementById('kitAccentVal');
  const glyphs = [...document.querySelectorAll('#kitSpecimen .tile')];

  function applyType() {{
    const w = slW.value;
    const tr = (Number(slT.value) / 100).toFixed(2) + 'em';
    glyphs.forEach((g) => {{ g.style.fontWeight = w; }});
    if (title) {{ title.style.fontWeight = w; title.style.letterSpacing = tr; }}
  }}
  [slW, slT].forEach((el) => el && el.addEventListener('input', applyType));
  if (sampleIn && title) {{
    sampleIn.addEventListener('input', () => {{ title.textContent = sampleIn.value || '{name}'; }});
  }}
  document.getElementById('kitReset').addEventListener('click', () => {{
    slW.value = '700'; slT.value = '0';
    if (sampleIn) sampleIn.value = '';
    if (title) title.textContent = '{name}';
    applyType();
  }});
  document.querySelectorAll('.sw[data-hex]').forEach((b) => b.addEventListener('click', () => {{
    document.documentElement.style.setProperty('--accent', b.dataset.hex);
    if (accentLbl) accentLbl.textContent = b.dataset.hex;
  }}));
  applyType();
}})();
</script>
</body>
</html>"#,
        name = seed.name,
        tagline = seed.tagline,
        css_text = css_text,
        swatches_html = swatches_html,
        edit_defaults = edit_defaults
    )
}

/// Build serialized W3C-style `tokens.json` payload for a [`BrandSeed`].
pub fn build_tokens_json(seed: &BrandSeed) -> String {
    serde_json::to_string_pretty(&serde_json::json!({
        "name": seed.name,
        "scheme": seed.scheme,
        "colors": {
            "bg": seed.color_bg,
            "surface": seed.color_surface,
            "fg": seed.color_fg,
            "muted": seed.color_muted,
            "border": seed.color_border,
            "accent": seed.color_primary,
            "accentScale": seed.ladder,
        },
        "typography": {
            "display": seed.font_display,
            "body": seed.font_body,
            "mono": seed.font_mono,
        },
        "radius": {
            "sm": seed.radius_base.saturating_sub(4).max(2),
            "md": seed.radius_base,
            "lg": seed.radius_base + 6,
        },
        "spaceUnit": seed.space_unit,
    }))
    .unwrap_or_else(|_| "{}".to_string())
}

/// Generate a complete brand system (seed, variables.css, DESIGN.md, kit.html, tokens.json)
/// and optionally persist the four artifacts under `root/outDir`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn generate_brand_system(
    opts: &serde_json::Value,
    fetched_html: &str,
    root: Option<&std::path::Path>,
) -> serde_json::Value {
    let url = opts
        .get("url")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let mut scraped = scrape_css_and_html(fetched_html, url);
    let inline_html = opts
        .get("html")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let inline_css = opts
        .get("css")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    if !inline_html.is_empty() || !inline_css.is_empty() {
        let extra = scrape_css_and_html(&format!("{inline_html}\n{inline_css}"), url);
        scraped.colors.extend(extra.colors);
        scraped.fonts.extend(extra.fonts);
        if scraped.title.is_empty() {
            scraped.title = extra.title;
        }
        if scraped.description.is_empty() {
            scraped.description = extra.description;
        }
    }
    let mut colors: Vec<String> = opts
        .get("colors")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .map(str::to_string)
        .collect();
    colors.extend(scraped.colors);
    let mut fonts: Vec<String> = opts
        .get("fonts")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    fonts.extend(scraped.fonts);
    let name = opts
        .get("name")
        .and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| (!scraped.title.is_empty()).then_some(scraped.title.as_str()))
        .unwrap_or("Custom Design System");
    let tagline = opts
        .get("tagline")
        .or_else(|| opts.get("description"))
        .and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(&scraped.description);
    let radius = opts
        .get("radius")
        .and_then(serde_json::Value::as_u64)
        .and_then(|n| u32::try_from(n).ok());
    let space_unit = opts
        .get("spaceUnit")
        .and_then(serde_json::Value::as_u64)
        .and_then(|n| u32::try_from(n).ok());
    let mut seed = build_seed(
        name,
        tagline,
        url,
        &colors,
        &fonts,
        opts.get("accent").and_then(serde_json::Value::as_str),
        opts.get("background").and_then(serde_json::Value::as_str),
        opts.get("foreground").and_then(serde_json::Value::as_str),
        opts.get("scheme").and_then(serde_json::Value::as_str),
        radius,
        space_unit,
    );
    if let Some(s) = opts.get("surface").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()) {
        seed.color_surface = s.to_string();
    }
    if let Some(s) = opts.get("muted").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()) {
        seed.color_muted = s.to_string();
    }
    if let Some(s) = opts.get("border").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()) {
        seed.color_border = s.to_string();
    }
    if let Some(s) = opts.get("fontDisplay").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty())
        && fonts.is_empty()
    {
        seed.font_display = s.to_string();
    }
    if let Some(s) = opts.get("fontBody").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty())
        && fonts.is_empty()
    {
        seed.font_body = s.to_string();
    }
    if let Some(s) = opts.get("fontMono").and_then(serde_json::Value::as_str).filter(|s| !s.is_empty()) {
        seed.font_mono = s.to_string();
    }
    let variables_css = build_variables_css(&seed);
    let design_md = build_design_md(&seed, &variables_css);
    let kit_html = build_kit_html(&seed, &variables_css);
    let tokens_json = build_tokens_json(&seed);
    let mut written = Vec::new();
    if let Some(r) = root
        && opts.get("write").and_then(serde_json::Value::as_bool) != Some(false)
    {
        let raw_dir = opts
            .get("outDir")
            .and_then(serde_json::Value::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(|| format!("design/{}", seed.slug), str::to_string);
        let dir_rel = raw_dir.trim_start_matches(['/', '\\']).replace('\\', "/");
        if !dir_rel.contains("..") {
            let out_abs = r.join(&dir_rel);
            if std::fs::create_dir_all(&out_abs).is_ok() {
                for (fname, content) in [
                    ("DESIGN.md", design_md.as_str()),
                    ("variables.css", variables_css.as_str()),
                    ("tokens.json", tokens_json.as_str()),
                    ("kit.html", kit_html.as_str()),
                ] {
                    if std::fs::write(out_abs.join(fname), content).is_ok() {
                        written.push(format!("{dir_rel}/{fname}"));
                    }
                }
            }
        }
    }
    serde_json::json!({
        "ok": true,
        "seed": seed,
        "files": written,
        "variablesCss": variables_css,
        "designMd": design_md,
        "kitHtml": kit_html,
        "tokensJson": tokens_json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contrast_and_ladder_are_deterministic() {
        assert!(contrast_ratio("#000000", "#ffffff") > 20.9);
        let ladder = generate_ladder("#2563eb");
        assert_eq!(ladder.len(), 10);
        assert_eq!(ladder[5], "#2563eb");
    }
}
