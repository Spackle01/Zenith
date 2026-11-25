//! Deterministic `OpenSlide`, `OpenMotion`, Kinetic Website, and Print Document HTML scaffolds
//! matching `app/studios/design/scaffolds.cjs`.

use crate::design_docs;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::Path;

/// Active theme tokens extracted from workspace `design/*/DESIGN.md` or defaults.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTokens {
    pub bg: String,
    pub surface: String,
    pub fg: String,
    pub muted: String,
    pub border: String,
    pub accent: String,
    pub font_display: String,
    pub font_body: String,
    pub font_mono: String,
    pub radius: u32,
}

impl Default for ActiveTokens {
    fn default() -> Self {
        Self {
            bg: "#0c0d10".to_string(),
            surface: "#14161b".to_string(),
            fg: "#f3f4f6".to_string(),
            muted: "#8c919c".to_string(),
            border: "#242731".to_string(),
            accent: "#ff7a1a".to_string(),
            font_display: "Space Grotesk".to_string(),
            font_body: "DM Sans".to_string(),
            font_mono: "IBM Plex Mono".to_string(),
            radius: 12,
        }
    }
}

/// Optional parameters for scaffold generation.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScaffoldOptions {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub aspect: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub fps: Option<u32>,
}

/// Scan `<root>/design/*/DESIGN.md` for color tokens or return defaults.
pub fn read_active_tokens(root: Option<&Path>) -> ActiveTokens {
    let mut out = ActiveTokens::default();
    let Some(base) = root else {
        return out;
    };
    let design_root = base.join("design");
    let Ok(rd) = fs::read_dir(design_root) else {
        return out;
    };
    let mut dirs: Vec<_> = rd.flatten().filter(|e| e.path().is_dir()).collect();
    dirs.sort_by_key(std::fs::DirEntry::file_name);
    for ent in dirs {
        let md_path = ent.path().join("DESIGN.md");
        if let Ok(raw) = fs::read_to_string(&md_path) {
            let parsed = design_docs::parse(&raw);
            if let Some(c) = parsed.front.get("colors").and_then(Value::as_object) {
                let take = |k: &str, dst: &mut String| {
                    if let Some(v) = c.get(k).and_then(Value::as_str)
                        && !v.trim().is_empty()
                    {
                        *dst = v.trim().to_string();
                    }
                };
                take("bg", &mut out.bg);
                take("surface", &mut out.surface);
                take("fg", &mut out.fg);
                take("muted", &mut out.muted);
                take("border", &mut out.border);
                take("accent", &mut out.accent);
                break;
            }
        }
    }
    out
}

fn esc_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn clean_slug(s: &str) -> String {
    let raw: String = s
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let trimmed = raw
        .split('-')
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let clipped: String = trimmed.chars().take(48).collect();
    if clipped.is_empty() {
        "composition".to_string()
    } else {
        clipped
    }
}

/// Build `OpenSlide` 1920x1080 vertically scrollable deck scaffold.
#[allow(clippy::too_many_lines)]
pub fn build_slides_scaffold(opts: &ScaffoldOptions, root: Option<&Path>) -> String {
    let tok = read_active_tokens(root);
    let title = opts
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Presentation Deck");
    let accent = opts
        .accent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&tok.accent);
    let edit_defaults = json!({
        "accent": accent,
        "radius": tok.radius,
        "dark": true,
    })
    .to_string();
    let esc_title = esc_html(title);
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc_title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">
<style>
  :root {{
    --bg: {bg};
    --surface: {surface};
    --fg: {fg};
    --muted: {muted};
    --border: {border};
    --accent: {accent};
    --radius-md: {radius}px;
    --font-display: "{fdisp}", system-ui, sans-serif;
    --font-body: "{fbody}", system-ui, sans-serif;
    --font-mono: "{fmono}", ui-monospace, monospace;
    --ease-expo: cubic-bezier(0.16, 1, 0.3, 1);
    --deck-scale: 1;
  }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; width: 100%; height: 100%; overflow: hidden; background: #07080b; color: var(--fg); font-family: var(--font-body); }}
  .deck-scroll {{
    width: 100%; height: 100%; overflow-y: auto; overflow-x: hidden;
    scroll-snap-type: y proximity; scroll-behavior: smooth;
    padding: 28px 24px 80px; display: flex; flex-direction: column; align-items: center; gap: 28px;
    scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.18) transparent;
  }}
  .slide-slot {{
    flex: none; position: relative; scroll-snap-align: center;
    width: calc(1920px * var(--deck-scale));
    height: calc(1080px * var(--deck-scale));
    border-radius: 12px; overflow: hidden;
    box-shadow: 0 24px 64px -24px rgba(0, 0, 0, 0.72);
  }}
  .deck-stage {{
    position: relative; width: 1920px; height: 1080px; overflow: hidden; background: var(--bg);
    transform: scale(var(--deck-scale)); transform-origin: top left;
  }}
  .slide {{
    position: relative; width: 1920px; height: 1080px; padding: 96px 120px;
    display: flex; flex-direction: column; justify-content: space-between; overflow: hidden;
  }}
  .slide .reveal {{
    opacity: 0; transform: translateY(20px);
    transition: opacity 520ms var(--ease-expo), transform 520ms var(--ease-expo);
  }}
  .slide[data-active="true"] .reveal {{ opacity: 1; transform: none; }}
  .slide[data-active="true"] .reveal:nth-child(2) {{ transition-delay: 70ms; }}
  .slide[data-active="true"] .reveal:nth-child(3) {{ transition-delay: 140ms; }}

  .s-meta {{ display: flex; justify-content: space-between; align-items: center; font: 500 20px/1 var(--font-mono); color: var(--muted); letter-spacing: 0.06em; text-transform: uppercase; }}
  .s-num {{ color: var(--accent); font-variant-numeric: tabular-nums; }}
  .s-title {{ margin: 0; max-width: 18ch; font: 700 104px/0.98 var(--font-display); letter-spacing: -0.035em; color: var(--fg); }}
  .s-lead {{ margin: 28px 0 0; max-width: 44ch; font: 400 34px/1.38 var(--font-body); color: var(--muted); }}
  .s-split {{ display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 72px; align-items: center; flex: 1; }}
  .s-card {{ background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 48px; }}
  .s-kpi {{ font: 700 144px/0.95 var(--font-display); letter-spacing: -0.04em; font-variant-numeric: tabular-nums; color: var(--accent); }}

  .deck-progress {{ position: fixed; left: 0; right: 0; top: 0; height: 3px; background: rgba(255,255,255,0.06); z-index: 30; pointer-events: none; }}
  .deck-progress > i {{ display: block; height: 100%; width: 0%; background: var(--accent); transition: width 280ms var(--ease-expo); }}
  .deck-hud {{
    position: fixed; right: 20px; bottom: 18px; z-index: 30; display: flex; align-items: center; gap: 6px;
    padding: 6px 10px; border-radius: 999px; background: rgba(16,17,22,0.82);
    -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
    font: 500 12px/1 var(--font-mono); color: var(--fg); font-variant-numeric: tabular-nums;
  }}
  .deck-nav-btn {{
    border: 0; background: rgba(255,255,255,0.08); color: var(--fg); width: 24px; height: 24px;
    border-radius: 50%; cursor: pointer; display: grid; place-items: center; font: 600 12px/1 var(--font-sans);
  }}
  .deck-nav-btn:hover {{ background: var(--accent); color: #fff; }}
  .deck-notes {{
    position: fixed; left: 20px; bottom: 18px; max-width: 480px; padding: 12px 16px; border-radius: 12px;
    background: rgba(12,13,16,0.92); color: var(--fg); font: 400 13px/1.5 var(--font-body); z-index: 40; display: none;
  }}
  .deck-notes[data-open="1"] {{ display: block; }}

  @media (prefers-reduced-motion: reduce) {{
    .deck-scroll {{ scroll-behavior: auto; }}
    .slide .reveal, .deck-progress > i {{ transition: none !important; opacity: 1 !important; transform: none !important; }}
  }}
  @media print {{
    @page {{ size: 1920px 1080px; margin: 0; }}
    html, body {{ width: 1920px; height: auto; overflow: visible; background: var(--bg); }}
    .deck-scroll {{ display: block; overflow: visible; padding: 0; gap: 0; }}
    .slide-slot {{ width: 1920px !important; height: 1080px !important; border-radius: 0; box-shadow: none; page-break-after: always; break-after: page; }}
    .slide-slot:last-child {{ page-break-after: auto; break-after: auto; }}
    .deck-stage {{ transform: none !important; }}
    .slide .reveal {{ opacity: 1 !important; transform: none !important; }}
    .deck-progress, .deck-hud, .deck-notes {{ display: none !important; }}
  }}
</style>
</head>
<body>
<div class="deck-progress"><i id="deckProg"></i></div>
<main class="deck-scroll" id="deckScroll" data-od-id="deck-stage">
  <!-- @slide-comment Slide 1 establishes the core assertion cleanly -->
  <div class="slide-slot">
    <div class="deck-stage">
      <section class="slide" data-slide="1" data-active="true" data-od-id="slide-01" data-notes="Open with the single core thesis in one crisp sentence.">
        <div class="s-meta reveal"><span class="s-num">01 / INTRO</span><span>{esc_title}</span></div>
        <div>
          <h1 class="s-title reveal" data-od-id="slide-01-title">{esc_title}</h1>
          <p class="s-lead reveal" data-od-id="slide-01-subtitle">Scroll smoothly up or down to browse every 1920×1080 frame, or press F for fullscreen.</p>
        </div>
        <div class="s-meta reveal"><span>Scroll ↓ / ↑ · Arrows</span><span>N Notes · PDF Print</span></div>
      </section>
    </div>
  </div>

  <div class="slide-slot">
    <div class="deck-stage">
      <section class="slide" data-slide="2" data-active="true" data-od-id="slide-02" data-notes="Replace placeholder comparison with concrete domain evidence or SVG diagram.">
        <div class="s-meta reveal"><span class="s-num">02 / EVIDENCE</span><span>Structural Split</span></div>
        <div class="s-split">
          <div>
            <h2 class="s-title reveal" style="font-size:76px;max-width:14ch;" data-od-id="slide-02-title">Precision outlasts decorative clutter</h2>
            <p class="s-lead reveal" style="font-size:30px;">Every slide commits to one visual focal point rather than bullet dumps.</p>
          </div>
          <div class="s-card reveal" data-od-id="slide-02-metric">
            <div class="s-kpi">1920×1080</div>
            <p class="s-lead" style="font-size:26px;margin-top:16px;">Vertically scrollable 16:9 canvas scales crisply across panes and exports clean 1-slide-per-page PDFs.</p>
          </div>
        </div>
        <div class="s-meta reveal"><span>Assertion-Evidence Frame</span><span>OpenSlide Vertical Scroll</span></div>
      </section>
    </div>
  </div>
</main>

<div class="deck-hud" id="deckHudBar">
  <button type="button" class="deck-nav-btn" id="deckPrevBtn" aria-label="Previous slide">↑</button>
  <span id="deckHud">1 / 2</span>
  <button type="button" class="deck-nav-btn" id="deckNextBtn" aria-label="Next slide">↓</button>
</div>
<aside class="deck-notes" id="deckNotes" aria-live="polite"></aside>

<script>
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{edit_defaults}/*EDITMODE-END*/;
(() => {{
  const scroller = document.getElementById('deckScroll');
  const slots = [...scroller.querySelectorAll('.slide-slot')];
  const slides = slots.map((s) => s.querySelector('.slide'));
  const prog = document.getElementById('deckProg');
  const hud = document.getElementById('deckHud');
  const notesEl = document.getElementById('deckNotes');
  let cur = Math.max(1, Math.min(slides.length, parseInt((location.hash || '').slice(1), 10) || 1));

  function fitStage() {{
    const padX = 48;
    const padY = 56;
    const scale = Math.max(0.15, Math.min((window.innerWidth - padX) / 1920, (window.innerHeight - padY) / 1080));
    document.documentElement.style.setProperty('--deck-scale', String(scale));
  }}
  function paintHud(n) {{
    cur = Math.max(1, Math.min(slides.length, n));
    slides.forEach((el, idx) => {{
      if (el) el.dataset.active = (idx + 1 === cur) ? 'true' : el.dataset.active || 'true';
    }});
    if (prog) prog.style.width = ((cur / Math.max(1, slides.length)) * 100) + '%';
    if (hud) hud.textContent = cur + ' / ' + slides.length;
    const note = slides[cur - 1] && slides[cur - 1].dataset.notes ? slides[cur - 1].dataset.notes : '';
    if (notesEl) notesEl.textContent = note || 'No speaker notes for this slide.';
    try {{ history.replaceState(null, '', '#' + cur); }} catch (e) {{}}
  }}
  function go(n) {{
    const target = Math.max(1, Math.min(slides.length, Number(n) || 1));
    const slot = slots[target - 1];
    if (slot) slot.scrollIntoView({{ behavior: 'smooth', block: 'center' }});
    paintHud(target);
  }}

  if (window.IntersectionObserver) {{
    const io = new IntersectionObserver((entries) => {{
      for (const e of entries) {{
        if (e.isIntersecting && e.intersectionRatio >= 0.45) {{
          const idx = slots.indexOf(e.target);
          if (idx >= 0) {{
            const sl = slides[idx];
            if (sl) sl.dataset.active = 'true';
            paintHud(idx + 1);
          }}
        }}
      }}
    }}, {{ root: scroller, threshold: [0.45, 0.7] }});
    slots.forEach((s) => io.observe(s));
  }}

  window.addEventListener('resize', fitStage);
  window.addEventListener('keydown', (e) => {{
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') {{ e.preventDefault(); go(cur + 1); }}
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {{ e.preventDefault(); go(cur - 1); }}
    else if (e.key === 'Home') {{ e.preventDefault(); go(1); }}
    else if (e.key === 'End') {{ e.preventDefault(); go(slides.length); }}
    else if (e.key === 'n' || e.key === 'N') {{ if (notesEl) notesEl.dataset.open = notesEl.dataset.open === '1' ? '0' : '1'; }}
    else if (e.key === 'f' || e.key === 'F') {{
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {{}});
      else if (document.exitFullscreen) document.exitFullscreen().catch(() => {{}});
    }}
  }});
  document.getElementById('deckPrevBtn').addEventListener('click', () => go(cur - 1));
  document.getElementById('deckNextBtn').addEventListener('click', () => go(cur + 1));

  window.Deck = {{
    count: () => slides.length,
    current: () => cur,
    go,
    next: () => go(cur + 1),
    prev: () => go(cur - 1),
  }};

  fitStage();
  paintHud(cur);
  if (cur > 1 && slots[cur - 1]) slots[cur - 1].scrollIntoView({{ behavior: 'auto', block: 'center' }});
}})();
</script>
</body>
</html>"#,
        esc_title = esc_title,
        bg = tok.bg,
        surface = tok.surface,
        fg = tok.fg,
        muted = tok.muted,
        border = tok.border,
        accent = accent,
        radius = tok.radius,
        fdisp = tok.font_display,
        fbody = tok.font_body,
        fmono = tok.font_mono,
        edit_defaults = edit_defaults
    )
}

/// Build `OpenMotion` seekable HTML animation scaffold.
#[allow(clippy::too_many_lines)]
pub fn build_animation_scaffold(opts: &ScaffoldOptions, root: Option<&Path>) -> String {
    let tok = read_active_tokens(root);
    let title = opts
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Kinetic Sequence");
    let aspect = opts.aspect.as_deref().unwrap_or("16:9");
    let (w, h): (u32, u32) = match aspect {
        "9:16" => (1080, 1920),
        "1:1" => (1080, 1080),
        _ => (1920, 1080),
    };
    let duration = opts.duration.unwrap_or(8.0).max(2.0);
    let fps = opts.fps.filter(|&v| v > 0).unwrap_or(60);
    let accent = opts
        .accent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&tok.accent);
    let edit_defaults = json!({
        "accent": accent,
        "duration": duration,
        "fps": fps,
    })
    .to_string();
    let esc_title = esc_html(title);
    let comp_id = clean_slug(title);
    let half_dur = format!("{:.2}", duration / 2.0);
    let y0 = (f64::from(h) * 0.82).round();
    let x1 = (f64::from(w) * 0.34).round();
    let y1 = (f64::from(h) * 0.2).round();
    let x2 = (f64::from(w) * 0.66).round();
    let y2 = (f64::from(h) * 0.86).round();
    let x3 = w.saturating_sub(120);
    let y3 = (f64::from(h) * 0.22).round();
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc_title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet">
<style>
  :root {{
    --bg: {bg};
    --surface: {surface};
    --fg: {fg};
    --muted: {muted};
    --accent: {accent};
    --font-display: "{fdisp}", system-ui, sans-serif;
    --font-body: "{fbody}", system-ui, sans-serif;
    --font-mono: "{fmono}", ui-monospace, monospace;
    --stage-scale: 1;
  }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; width: 100%; height: 100%; overflow: hidden; background: #050608; color: var(--fg); font-family: var(--font-body); }}
  .om-viewport {{ position: fixed; inset: 0; display: grid; place-items: center; overflow: hidden; }}
  #stage {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: radial-gradient(circle at 22% 20%, color-mix(in srgb, var(--accent) 18%, var(--bg)), var(--bg) 68%);
    transform: scale(var(--stage-scale)); transform-origin: center center;
  }}
  .scene {{
    position: absolute; inset: 0; padding: 96px; display: flex; flex-direction: column; justify-content: center;
    opacity: 0; pointer-events: none;
  }}
  .scene[data-active="1"] {{ pointer-events: auto; }}
  .om-grid {{
    position: absolute; inset: -10%; pointer-events: none; opacity: 0.16;
    background-image: linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px);
    background-size: 96px 96px;
  }}
  .om-trace {{ position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }}
  .om-kicker {{ font: 500 22px/1 var(--font-mono); letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); margin-bottom: 24px; }}
  .om-mask {{ overflow: hidden; display: block; }}
  .om-hero {{ font: 700 118px/0.96 var(--font-display); letter-spacing: -0.04em; margin: 0; max-width: 14ch; }}
  .om-sub {{ font: 400 34px/1.35 var(--font-body); color: var(--muted); margin: 28px 0 0; max-width: 38ch; }}
  .om-cards {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; margin-top: 44px; }}
  .om-card {{ padding: 34px; border-radius: 18px; background: var(--surface); border: 1px solid rgba(255,255,255,0.08); }}
  .om-card strong {{ display: block; font: 700 48px/1 var(--font-display); color: var(--fg); font-variant-numeric: tabular-nums; }}
  .om-card span {{ display: block; margin-top: 10px; font: 400 22px/1.3 var(--font-body); color: var(--muted); }}
  .om-bar {{
    position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 30;
    display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-radius: 999px;
    background: rgba(16, 17, 22, 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
    color: var(--fg); font: 500 12px/1 var(--font-mono); font-variant-numeric: tabular-nums;
  }}
  .om-btn {{ border: 0; background: var(--accent); color: #fff; border-radius: 999px; height: 26px; padding: 0 12px; font: 600 11.5px/1 var(--font-body); cursor: pointer; }}
  .om-rate {{ border: 0; background: rgba(255,255,255,0.08); color: var(--fg); border-radius: 999px; height: 26px; padding: 0 10px; font: 500 11px/1 var(--font-mono); cursor: pointer; }}
  .om-scrub {{ width: 170px; accent-color: var(--accent); cursor: pointer; }}
  @media (prefers-reduced-motion: reduce) {{ #stage * {{ transition: none !important; }} }}
</style>
</head>
<body>
<div class="om-viewport">
  <div id="stage" data-composition-id="{comp_id}" data-width="{w}" data-height="{h}" data-duration="{duration}" data-fps="{fps}" data-od-id="motion-stage">
    <div class="om-grid" id="omGrid" aria-hidden="true"></div>
    <svg class="om-trace" viewBox="0 0 {w} {h}" aria-hidden="true">
      <path id="omArc" d="M 120 {y0} C {x1} {y1}, {x2} {y2}, {x3} {y3}" fill="none" stroke="var(--accent)" stroke-opacity="0.32" stroke-width="3" stroke-linecap="round"/>
      <circle id="omOrb" cx="0" cy="0" r="10" fill="var(--accent)"/>
    </svg>

    <section class="scene" data-start="0" data-duration="{half_dur}" data-od-id="scene-01">
      <div class="om-kicker" data-anim="fade-up">01 · KINETIC OPENING</div>
      <span class="om-mask"><h1 class="om-hero" data-anim="clip-up" data-od-id="scene-01-title">{esc_title}</h1></span>
      <p class="om-sub" data-anim="fade-up">Multi-track choreography with masked typography, SVG path tracing, and spring follow-through.</p>
    </section>

    <section class="scene" data-start="{half_dur}" data-duration="{half_dur}" data-od-id="scene-02">
      <div class="om-kicker" data-anim="fade-up">02 · CHOREOGRAPHED GRID</div>
      <span class="om-mask"><h2 class="om-hero" style="font-size:88px" data-anim="clip-up" data-od-id="scene-02-title">Precision at {fps}fps</h2></span>
      <div class="om-cards">
        <div class="om-card" data-anim="stagger-0"><strong>60fps</strong><span>Locked temporal grid</span></div>
        <div class="om-card" data-anim="stagger-1"><strong>Spring</strong><span>Overshoot settle physics</span></div>
        <div class="om-card" data-anim="stagger-2"><strong>Seekable</strong><span>Zero wall-clock jitter</span></div>
      </div>
    </section>
  </div>
</div>

<div class="om-bar" id="omBar">
  <button type="button" class="om-btn" id="omPlayBtn">Pause</button>
  <input type="range" class="om-scrub" id="omScrub" min="0" max="{duration}" step="0.01" value="0" aria-label="Seek timeline">
  <span id="omClock">0.00s · F000</span>
  <button type="button" class="om-rate" id="omRateBtn">1x</button>
</div>

<script>
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{edit_defaults}/*EDITMODE-END*/;
(() => {{
  const stage = document.getElementById('stage');
  const grid = document.getElementById('omGrid');
  const arc = document.getElementById('omArc');
  const orb = document.getElementById('omOrb');
  const scenes = [...stage.querySelectorAll('[data-start][data-duration]')];
  const playBtn = document.getElementById('omPlayBtn');
  const rateBtn = document.getElementById('omRateBtn');
  const scrub = document.getElementById('omScrub');
  const clock = document.getElementById('omClock');
  const duration = Math.max(0.5, Number(stage.dataset.duration) || {duration});
  const fps = Number(stage.dataset.fps) || {fps};
  const W = Number(stage.dataset.width) || {w};
  const H = Number(stage.dataset.height) || {h};
  const arcLen = arc && arc.getTotalLength ? arc.getTotalLength() : 1000;
  if (arc) {{ arc.style.strokeDasharray = String(arcLen); arc.style.strokeDashoffset = String(arcLen); }}

  let curTime = 0, playing = true, rate = 1, lastTs = 0;

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const easeOutExpo = (x) => {{ const c = clamp01(x); return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c); }};
  const easeInOutQuart = (x) => {{ const c = clamp01(x); return c < 0.5 ? 8 * c * c * c * c : 1 - Math.pow(-2 * c + 2, 4) / 2; }};
  const springOut = (x) => {{
    const c = clamp01(x);
    if (c === 0 || c === 1) return c;
    return Math.pow(2, -10 * c) * Math.sin((c * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
  }};
  const stagger = (sec, index, step = 0.1, dur = 0.55) => easeOutExpo((sec - index * step) / dur);

  function fitStage() {{
    document.documentElement.style.setProperty('--stage-scale', String(Math.min(window.innerWidth / W, window.innerHeight / H)));
  }}

  function renderAt(t) {{
    curTime = ((Number(t) || 0) % duration + duration) % duration;
    const totalP = clamp01(curTime / duration);

    if (grid) {{
      const gx = Math.sin(totalP * Math.PI * 2) * 18;
      const gy = Math.cos(totalP * Math.PI * 2) * 12;
      grid.style.transform = 'translate3d(' + gx.toFixed(1) + 'px,' + gy.toFixed(1) + 'px,0)';
    }}
    if (arc && orb) {{
      const drawP = easeInOutQuart(totalP);
      arc.style.strokeDashoffset = (arcLen * (1 - drawP)).toFixed(1);
      const pt = arc.getPointAtLength(arcLen * drawP);
      orb.setAttribute('cx', pt.x.toFixed(1));
      orb.setAttribute('cy', pt.y.toFixed(1));
    }}

    for (const s of scenes) {{
      const start = Number(s.dataset.start) || 0;
      const len = Math.max(0.1, Number(s.dataset.duration) || 1);
      const local = curTime - start;
      const active = local >= 0 && local < len;
      s.dataset.active = active ? '1' : '0';
      if (!active) {{ s.style.opacity = '0'; continue; }}

      const p = clamp01(local / len);
      const exitOp = local > len - 0.35 ? clamp01((len - local) / 0.35) : 1;
      s.style.opacity = exitOp.toFixed(3);
      s.style.setProperty('--scene-t', p.toFixed(4));

      for (const el of s.querySelectorAll('[data-anim]')) {{
        const kind = el.dataset.anim;
        if (kind === 'clip-up') {{
          const k = springOut(Math.min(1, local / 0.8));
          el.style.transform = 'translateY(' + ((1 - k) * 90).toFixed(1) + '%)';
        }} else if (kind === 'fade-up') {{
          const k = easeOutExpo(Math.min(1, (local - 0.12) / 0.6));
          el.style.opacity = k.toFixed(3);
          el.style.transform = 'translateY(' + ((1 - k) * 24).toFixed(1) + 'px)';
        }} else if (kind.startsWith('stagger-')) {{
          const idx = Number(kind.split('-')[1]) || 0;
          const k = springOut(clamp01((local - (0.18 + idx * 0.11)) / 0.65));
          el.style.opacity = clamp01(k * 1.4).toFixed(3);
          el.style.transform = 'translateY(' + ((1 - k) * 38).toFixed(1) + 'px) scale(' + (0.94 + k * 0.06).toFixed(3) + ')';
        }}
      }}
    }}
    if (scrub) scrub.value = curTime.toFixed(2);
    if (clock) clock.textContent = curTime.toFixed(2) + 's · F' + String(Math.round(curTime * fps)).padStart(3, '0');
  }}

  function tick(ts) {{
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.1, ((ts - lastTs) / 1000) * rate);
    lastTs = ts;
    if (playing) renderAt(curTime + dt);
    requestAnimationFrame(tick);
  }}

  if (playBtn) playBtn.addEventListener('click', () => {{ playing = !playing; playBtn.textContent = playing ? 'Pause' : 'Play'; }});
  if (rateBtn) rateBtn.addEventListener('click', () => {{ rate = rate === 1 ? 0.5 : rate === 0.5 ? 2 : 1; rateBtn.textContent = rate + 'x'; }});
  if (scrub) scrub.addEventListener('input', () => {{ playing = false; if (playBtn) playBtn.textContent = 'Play'; renderAt(Number(scrub.value)); }});
  window.addEventListener('resize', fitStage);

  window.Motion = {{
    duration, fps,
    time: () => curTime,
    playing: () => playing,
    rate: () => rate,
    seek: (t) => {{ playing = false; if (playBtn) playBtn.textContent = 'Play'; renderAt(t); }},
    play: () => {{ playing = true; if (playBtn) playBtn.textContent = 'Pause'; }},
    pause: () => {{ playing = false; if (playBtn) playBtn.textContent = 'Play'; }},
    setRate: (r) => {{ rate = Math.max(0.25, Math.min(4, Number(r) || 1)); if (rateBtn) rateBtn.textContent = rate + 'x'; }},
    math: {{ clamp01, easeOutExpo, easeInOutQuart, springOut, stagger }},
  }};

  fitStage();
  renderAt(0);
  requestAnimationFrame(tick);
}})();
</script>
</body>
</html>"#,
        esc_title = esc_title,
        comp_id = comp_id,
        bg = tok.bg,
        surface = tok.surface,
        fg = tok.fg,
        muted = tok.muted,
        accent = accent,
        fdisp = tok.font_display,
        fbody = tok.font_body,
        fmono = tok.font_mono,
        w = w,
        h = h,
        duration = duration,
        fps = fps,
        half_dur = half_dur,
        y0 = y0,
        x1 = x1,
        y1 = y1,
        x2 = x2,
        y2 = y2,
        x3 = x3,
        y3 = y3,
        edit_defaults = edit_defaults
    )
}

/// Build Kinetic Poster Website scaffold.
#[allow(clippy::too_many_lines)]
pub fn build_website_scaffold(opts: &ScaffoldOptions, root: Option<&Path>) -> String {
    let tok = read_active_tokens(root);
    let title = opts
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Kinetic Studio");
    let accent = opts
        .accent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&tok.accent);
    let bg = if tok.bg == "#0c0d10" {
        "#1f1cd4"
    } else {
        &tok.bg
    };
    let fg = if tok.bg == "#0c0d10" {
        "#f5f6ff"
    } else {
        &tok.fg
    };
    let edit_defaults = json!({
        "accent": accent,
        "radius": tok.radius,
        "dark": true,
    })
    .to_string();
    let esc_title = esc_html(title);
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc_title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=DM+Sans:wght@400;500;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
  :root {{
    --bg: {bg};
    --surface: {surface};
    --fg: {fg};
    --muted: color-mix(in srgb, var(--fg) 70%, transparent);
    --border: color-mix(in srgb, var(--fg) 22%, transparent);
    --accent: {accent};
    --font-display: "Barlow Condensed", "{fdisp}", sans-serif;
    --font-body: "DM Sans", "{fbody}", sans-serif;
    --font-mono: "IBM Plex Mono", "{fmono}", monospace;
    --ease-expo: cubic-bezier(0.16, 1, 0.3, 1);
  }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; background: var(--bg); color: var(--fg); font: 400 16px/1.5 var(--font-body); overflow-x: clip; }}
  .poster-stage {{
    position: relative; min-height: 100dvh; display: flex; flex-direction: column; justify-content: space-between;
    padding: 28px 36px; overflow: hidden;
    background-image: linear-gradient(color-mix(in srgb, var(--fg) 7%, transparent) 1px, transparent 1px),
                      linear-gradient(90deg, color-mix(in srgb, var(--fg) 7%, transparent) 1px, transparent 1px);
    background-size: 48px 48px;
  }}
  .vf-corner {{ position: absolute; width: 18px; height: 18px; border-color: var(--accent); border-style: solid; pointer-events: none; z-index: 4; }}
  .vf-tl {{ top: 16px; left: 16px; border-width: 2px 0 0 2px; }} .vf-tr {{ top: 16px; right: 16px; border-width: 2px 2px 0 0; }}
  .vf-bl {{ bottom: 16px; left: 16px; border-width: 0 0 2px 2px; }} .vf-br {{ bottom: 16px; right: 16px; border-width: 0 2px 2px 0; }}
  .nav {{ position: relative; z-index: 3; display: flex; align-items: center; justify-content: space-between; padding-bottom: 18px; border-bottom: 1.5px solid var(--fg); }}
  .brand {{ font: 800 22px/1 var(--font-display); letter-spacing: 0.02em; text-transform: uppercase; color: var(--accent); }}
  .nav-links {{ display: flex; gap: 22px; font: 500 13px/1 var(--font-mono); text-transform: uppercase; }}
  .poster-grid {{ position: relative; z-index: 3; display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 36px; align-items: end; margin: auto 0; padding: 36px 0; }}
  .poster-h1 {{ margin: 0; font: 800 clamp(64px, 11vw, 152px)/0.86 var(--font-display); letter-spacing: -0.025em; text-transform: uppercase; color: var(--accent); }}
  .poster-wave {{ position: relative; z-index: 2; width: 100%; height: 320px; display: block; }}
  .poster-foot {{ position: relative; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px; }}
  .cta-pill {{
    display: inline-flex; align-items: center; gap: 10px; height: 46px; padding: 0 22px; border: 0; border-radius: 999px;
    background: var(--accent); color: #111318; font: 700 14px/1 var(--font-body); cursor: pointer;
    transition: transform 160ms var(--ease-expo);
  }}
  .cta-pill:hover {{ transform: translateY(-2px); }}
  .toy-bar {{ display: flex; align-items: center; gap: 16px; font: 500 12.5px/1 var(--font-mono); }}
  .toy-bar input[type="range"] {{ width: 130px; accent-color: var(--accent); cursor: pointer; }}
  .pager {{ display: inline-flex; align-items: center; gap: 12px; padding: 10px 16px; background: var(--bg); font: 600 14px/1 var(--font-mono); color: var(--accent); }}
  .pager button {{ border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; padding: 4px; }}
  @media (max-width: 820px) {{ .poster-grid {{ grid-template-columns: 1fr; }} }}
  @media (prefers-reduced-motion: reduce) {{ * {{ transition: none !important; }} }}
</style>
</head>
<body>
<main class="poster-stage" data-od-id="site-main">
  <span class="vf-corner vf-tl" aria-hidden="true"></span><span class="vf-corner vf-tr" aria-hidden="true"></span>
  <span class="vf-corner vf-bl" aria-hidden="true"></span><span class="vf-corner vf-br" aria-hidden="true"></span>

  <header class="nav" data-od-id="site-nav">
    <span class="brand" data-od-id="site-brand">{esc_title}</span>
    <div class="nav-links" data-od-id="site-nav-links"><span>Archive</span><span>Specimens</span></div>
  </header>

  <section class="poster-grid" data-od-id="site-hero">
    <h1 class="poster-h1" id="siteHeadline" data-od-id="site-hero-title">{esc_title}</h1>
    <svg class="poster-wave" id="siteWave" viewBox="0 0 600 320" aria-hidden="true"></svg>
  </section>

  <footer class="poster-foot" data-od-id="site-controls">
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <button type="button" class="cta-pill" id="sitePlayWave" data-od-id="site-primary-cta">▶ Bend Signal</button>
      <label class="toy-bar">Bend <input id="siteBend" type="range" min="15" max="125" value="76" data-od-id="site-bend-slider"></label>
    </div>
    <div class="pager" data-od-id="site-pager">
      <button type="button" id="sitePrev" aria-label="Previous mode">←</button>
      <span id="sitePageLbl">01 / 02</span>
      <button type="button" id="siteNext" aria-label="Next mode">→</button>
    </div>
  </footer>
</main>
<script>
const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{edit_defaults}/*EDITMODE-END*/;
(() => {{
  const svg = document.getElementById('siteWave');
  const bend = document.getElementById('siteBend');
  const lbl = document.getElementById('sitePageLbl');
  const h1 = document.getElementById('siteHeadline');
  let t = 0, running = true, frame = 1;

  function draw() {{
    if (!svg) return;
    const a = Number(bend.value) || 76;
    svg.innerHTML = [0, 0.55, 1.15].map((off, idx) => {{
      let d = '';
      for (let x = 0; x <= 600; x += 14) {{
        const env = Math.sin((x / 600) * Math.PI);
        const y = 160 + Math.sin(x * 0.015 + t + off + frame * 1.1) * a * env;
        d += (x === 0 ? 'M' : 'L') + x + ' ' + y.toFixed(1) + ' ';
      }}
      return '<path d="' + d + '" fill="none" stroke="var(--accent)" stroke-width="6.5" stroke-linecap="round" opacity="' + (1 - idx * 0.2) + '"/>';
    }}).join('');
  }}
  function switchFrame(n) {{
    frame = n === 2 ? 2 : 1;
    if (lbl) lbl.textContent = '0' + frame + ' / 02';
    if (h1) h1.style.transform = frame === 2 ? 'skewX(-4deg)' : 'none';
    draw();
  }}
  document.getElementById('sitePrev').addEventListener('click', () => switchFrame(frame === 1 ? 2 : 1));
  document.getElementById('siteNext').addEventListener('click', () => switchFrame(frame === 1 ? 2 : 1));
  document.getElementById('sitePlayWave').addEventListener('click', (e) => {{
    running = !running;
    e.currentTarget.textContent = running ? '❚❚ Freeze Wave' : '▶ Bend Signal';
  }});
  bend.addEventListener('input', draw);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tick() {{ if (running) {{ t += 0.036; draw(); }} if (!reduced) requestAnimationFrame(tick); }}
  draw();
  if (!reduced) requestAnimationFrame(tick);
}})();
</script>
</body>
</html>"#,
        esc_title = esc_title,
        bg = bg,
        surface = tok.surface,
        fg = fg,
        accent = accent,
        fdisp = tok.font_display,
        fbody = tok.font_body,
        fmono = tok.font_mono,
        edit_defaults = edit_defaults
    )
}

/// Build print-ready editorial report scaffold.
pub fn build_document_scaffold(opts: &ScaffoldOptions) -> String {
    let title = opts
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Editorial Brief");
    let accent = opts
        .accent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("#eab308");
    let edit_defaults = json!({ "accent": accent, "fontSize": 15 }).to_string();
    let esc_title = esc_html(title);
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc_title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,600&family=IBM+Plex+Mono:wght@400;500&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">
<style>
  :root {{
    --paper: #faf9f6;
    --ink: #141518;
    --muted: #5c606a;
    --rule: #e2dfd7;
    --accent: {accent};
    --font-display: "Space Grotesk", system-ui, sans-serif;
    --font-serif: "Newsreader", Georgia, serif;
    --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: #efede8; color: var(--ink); font: 400 16px/1.66 var(--font-serif); padding: 36px 20px; }}
  .sheet {{ max-width: 960px; margin: 0 auto; background: var(--paper); padding: 64px 72px; box-shadow: 0 20px 60px rgba(0,0,0,0.08); }}
  .doc-top {{ display: flex; justify-content: space-between; align-items: baseline; padding-bottom: 18px; border-bottom: 1px solid var(--rule); font: 500 11.5px/1 var(--font-mono); color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; }}
  .doc-print {{ border: 0; border-radius: 999px; background: var(--ink); color: var(--paper); height: 28px; padding: 0 12px; font: 500 11.5px/1 var(--font-display); cursor: pointer; }}
  .doc-h1 {{ margin: 32px 0 12px; font: 700 44px/1.06 var(--font-display); letter-spacing: -0.03em; }}
  .doc-summary {{ padding: 18px 22px; border-left: 3px solid var(--accent); background: rgba(0,0,0,0.025); margin: 24px 0 36px; font-size: 17px; }}
  .doc-grid {{ display: grid; grid-template-columns: 180px 1fr; gap: 36px; }}
  .doc-toc {{ position: sticky; top: 24px; align-self: start; font: 400 12px/1.8 var(--font-mono); color: var(--muted); }}
  .doc-body h2 {{ margin: 32px 0 10px; font: 700 20px/1.25 var(--font-display); letter-spacing: -0.015em; }}
  table {{ width: 100%; border-collapse: collapse; margin: 20px 0; font-family: var(--font-display); font-size: 13.5px; font-variant-numeric: tabular-nums; }}
  th, td {{ text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--rule); }}
  th {{ font-weight: 600; color: var(--muted); font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; }}
  @media (max-width: 780px) {{ .sheet {{ padding: 32px 24px; }} .doc-grid {{ grid-template-columns: 1fr; }} .doc-toc {{ position: static; }} }}
  @media print {{
    @page {{ size: A4; margin: 20mm 18mm; }}
    body {{ background: #fff; padding: 0; }}
    .sheet {{ box-shadow: none; padding: 0; max-width: none; }}
    .doc-print {{ display: none; }}
  }}
</style>
</head>
<body>
<article class="sheet" data-od-id="doc-sheet">
  <header class="doc-top" data-od-id="doc-header">
    <span>ZENITH EDITORIAL REPORT</span>
    <button type="button" class="doc-print" onclick="window.print()" data-od-id="doc-print-btn">Export PDF</button>
  </header>
  <h1 class="doc-h1" data-od-id="doc-title">{esc_title}</h1>
  <div class="doc-summary" data-od-id="doc-summary">Executive synthesis and verifiable numbers appear right up front before deep sections.</div>
  <div class="doc-grid">
    <nav class="doc-toc" data-od-id="doc-toc"><div>01 Summary</div><div>02 Key Metrics</div><div>03 Recommendations</div></nav>
    <div class="doc-body" data-od-id="doc-body">
      <h2>01 Summary</h2>
      <p>Authored editorial prose with clear 1.66 leading, crisp section hierarchy, and print-ready @page discipline.</p>
      <h2>02 Key Metrics</h2>
      <table><thead><tr><th>Metric</th><th>Baseline</th><th>Target</th></tr></thead><tbody><tr><td>Contrast</td><td>4.5:1</td><td>7.2:1</td></tr></tbody></table>
    </div>
  </div>
</article>
<script>const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{edit_defaults}/*EDITMODE-END*/;</script>
</body>
</html>"#
    )
}
