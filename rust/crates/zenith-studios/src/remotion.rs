//! Remotion project scaffolding, composition discovery, static best-practice auditing,
//! and safe CLI argument planning for Zenith Design Studio.
//!
//! Patterns adapted from `remotion-dev/skills` (v4.0.547) and `remotion-dev/remotion`.

use crate::scaffolds::{ActiveTokens, read_active_tokens};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

static COMP_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)<(Composition|Still)\b([^>]*)/?>").expect("comp tag"));
static ID_ATTR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bid\s*=\s*["']([^"']+)["']"#).expect("id attr"));
static NUM_ATTR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(width|height|fps|durationInFrames)\s*=\s*\{\s*(\d+)\s*\}").expect("num attr"));
static NON_INLINE_PROPS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\bdefaultProps\s*=\s*\{\s*[a-zA-Z_$][a-zA-Z0-9_$]*\s*\}").expect("non inline props"));
static PROPS_AS_ASSERT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\bdefaultProps\s*=\s*\{\{[\s\S]*?\}\s+as\s+").expect("props as"));
static CSS_TRANSITION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:transition|animation)\s*:\s*['\x22`][^'\x22`]+['\x22`]|@keyframes\b").expect("css anim")
});
static TW_ANIMATE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\banimate-(?:spin|ping|pulse|bounce|fade|slide)\b").expect("tw anim"));
static RAW_MEDIA_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<(?:img|video)\b").expect("raw media"));
static ADJACENT_TRANSITION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)<TransitionSeries\.(?:Transition|Overlay)\b[^>]*/?>\s*<TransitionSeries\.(?:Transition|Overlay)\b")
        .expect("adj transition")
});

/// Discovered `<Composition>` or `<Still>` entry parsed from `Root.tsx`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionComposition {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_in_frames: Option<u32>,
}

/// Workspace Remotion project status report.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionStatus {
    pub found: bool,
    pub project_dir: String,
    pub entry_point: String,
    pub root_file: String,
    pub remotion_version: Option<String>,
    pub has_node_modules: bool,
    pub compositions: Vec<RemotionComposition>,
}

/// Options for scaffolding a new Remotion project in the workspace.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionInitOptions {
    #[serde(default)]
    pub project_dir: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub composition_id: Option<String>,
    #[serde(default)]
    pub aspect: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub fps: Option<u32>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub overwrite: bool,
}

/// Result of scaffolding a Remotion project.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionInitReport {
    pub ok: bool,
    pub project_dir: String,
    pub composition_id: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub duration_in_frames: u32,
    pub written_files: Vec<String>,
    pub skipped_files: Vec<String>,
}

/// Static Remotion best-practice audit report.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionAuditReport {
    pub ok: bool,
    pub kind: String,
    pub project_dir: String,
    pub files_scanned: usize,
    pub compositions: Vec<RemotionComposition>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

/// Validated CLI execution plan returned to the thin Node runner.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotionCliPlan {
    pub cwd: String,
    pub project_dir: String,
    pub command: String,
    pub args: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out_rel: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out_abs: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub props_json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub composition_id: Option<String>,
}

fn safe_rel_inside(root: &Path, raw: &str) -> Option<(PathBuf, String)> {
    let trimmed = raw.trim().trim_start_matches(['/', '\\']).replace('\\', "/");
    if trimmed.is_empty() || trimmed == "." {
        return Some((root.to_path_buf(), ".".to_string()));
    }
    let mut joined = root.to_path_buf();
    for c in Path::new(&trimmed).components() {
        match c {
            Component::Normal(seg) => joined.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some((joined, trimmed))
}

fn clean_comp_id(raw: &str) -> String {
    let mut out = String::new();
    let mut cap_next = true;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            if cap_next {
                out.push(ch.to_ascii_uppercase());
                cap_next = false;
            } else {
                out.push(ch);
            }
        } else {
            cap_next = true;
        }
    }
    if out.is_empty() || !out.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
        "MainVideo".to_string()
    } else {
        out.chars().take(48).collect()
    }
}

fn escape_ts_str(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "")
}

fn has_remotion_pkg(dir: &Path) -> Option<String> {
    let raw = fs::read_to_string(dir.join("package.json")).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    for sec in ["dependencies", "devDependencies"] {
        if let Some(v) = val.get(sec).and_then(|d| d.get("remotion")).and_then(Value::as_str) {
            return Some(v.to_string());
        }
    }
    None
}

fn find_remotion_dir(root: &Path, requested: Option<&str>) -> Option<(PathBuf, String)> {
    if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        return safe_rel_inside(root, req);
    }
    let candidates = [".", "video", "remotion", "animation", "film"];
    for cand in candidates {
        if let Some((abs, rel)) = safe_rel_inside(root, cand)
            && (has_remotion_pkg(&abs).is_some()
                || abs.join("remotion.config.ts").is_file()
                || abs.join("remotion.config.mjs").is_file()
                || abs.join("src/Root.tsx").is_file())
        {
            return Some((abs, rel));
        }
    }
    None
}

/// Parse `<Composition>` and `<Still>` registrations from a `Root.tsx` source file.
pub fn parse_compositions(source: &str) -> Vec<RemotionComposition> {
    let mut out = Vec::new();
    for cap in COMP_TAG_RE.captures_iter(source) {
        let tag = cap.get(1).map_or("Composition", |m| m.as_str());
        let attrs = cap.get(2).map_or("", |m| m.as_str());
        let Some(id_cap) = ID_ATTR_RE.captures(attrs).and_then(|c| c.get(1)) else {
            continue;
        };
        let mut width = None;
        let mut height = None;
        let mut fps = None;
        let mut duration_in_frames = None;
        for ncap in NUM_ATTR_RE.captures_iter(attrs) {
            let key = ncap.get(1).map_or("", |m| m.as_str());
            let val = ncap.get(2).and_then(|m| m.as_str().parse::<u32>().ok());
            match key {
                "width" => width = val,
                "height" => height = val,
                "fps" => fps = val,
                "durationInFrames" => duration_in_frames = val,
                _ => {}
            }
        }
        out.push(RemotionComposition {
            id: id_cap.as_str().to_string(),
            kind: if tag == "Still" {
                "still".to_string()
            } else {
                "composition".to_string()
            },
            width,
            height,
            fps,
            duration_in_frames,
        });
    }
    out
}

/// Inspect the workspace for an existing Remotion project and its compositions.
pub fn inspect_remotion_project(root: Option<&Path>, project_dir: Option<&str>) -> RemotionStatus {
    let Some(base) = root else {
        return RemotionStatus {
            found: false,
            project_dir: String::new(),
            entry_point: String::new(),
            root_file: String::new(),
            remotion_version: None,
            has_node_modules: false,
            compositions: Vec::new(),
        };
    };
    let Some((dir, rel)) = find_remotion_dir(base, project_dir) else {
        return RemotionStatus {
            found: false,
            project_dir: project_dir.unwrap_or("video").to_string(),
            entry_point: String::new(),
            root_file: String::new(),
            remotion_version: None,
            has_node_modules: false,
            compositions: Vec::new(),
        };
    };
    let remotion_version = has_remotion_pkg(&dir);
    let entry_candidates = ["src/index.ts", "src/index.tsx", "src/index.js"];
    let entry_point = entry_candidates
        .iter()
        .find(|p| dir.join(p).is_file())
        .copied()
        .unwrap_or("src/index.ts")
        .to_string();
    let root_candidates = ["src/Root.tsx", "src/Root.jsx", "src/Root.ts"];
    let root_file = root_candidates
        .iter()
        .find(|p| dir.join(p).is_file())
        .copied()
        .unwrap_or("src/Root.tsx")
        .to_string();
    let compositions = fs::read_to_string(dir.join(&root_file))
        .map(|s| parse_compositions(&s))
        .unwrap_or_default();
    let found = remotion_version.is_some()
        || dir.join("remotion.config.ts").is_file()
        || dir.join(&root_file).is_file();
    RemotionStatus {
        found,
        project_dir: rel,
        entry_point,
        root_file,
        remotion_version,
        has_node_modules: dir.join("node_modules").join("remotion").is_dir(),
        compositions,
    }
}

fn write_project_file(
    base_dir: &Path,
    project_rel: &str,
    rel_file: &str,
    content: &str,
    overwrite: bool,
    written: &mut Vec<String>,
    skipped: &mut Vec<String>,
) -> Result<(), String> {
    let abs = base_dir.join(rel_file);
    let display = if project_rel == "." {
        rel_file.to_string()
    } else {
        format!("{project_rel}/{rel_file}")
    };
    if abs.exists() && !overwrite {
        skipped.push(display);
        return Ok(());
    }
    if let Some(parent) = abs.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating {}: {e}", parent.display()))?;
    }
    fs::write(&abs, content).map_err(|e| format!("Failed writing {display}: {e}"))?;
    written.push(display);
    Ok(())
}

/// Scaffold a runnable, DESIGN.md-token-synced Remotion 4 TypeScript project.
#[allow(clippy::too_many_lines)]
pub fn scaffold_remotion_project(
    root: &Path,
    opts: &RemotionInitOptions,
) -> Result<RemotionInitReport, String> {
    let raw_dir = opts
        .project_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("video");
    let (dir_abs, dir_rel) =
        safe_rel_inside(root, raw_dir).ok_or_else(|| "Invalid workspace-relative projectDir.".to_string())?;

    let tok: ActiveTokens = read_active_tokens(Some(root));
    let title = opts
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Zenith Motion");
    let comp_id = opts
        .composition_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| clean_comp_id(title), clean_comp_id);
    let aspect = opts.aspect.as_deref().unwrap_or("16:9");
    let (width, height): (u32, u32) = match aspect {
        "9:16" => (1080, 1920),
        "1:1" => (1080, 1080),
        _ => (1920, 1080),
    };
    let fps = opts.fps.filter(|&v| v > 0 && v <= 120).unwrap_or(60);
    let duration_sec = opts.duration.unwrap_or(8.0).clamp(2.0, 600.0);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let total_frames = ((duration_sec * f64::from(fps)).round() as u32).max(fps * 2);
    let transition_frames = (fps / 3).clamp(12, 30);
    let scene1_frames = total_frames.midpoint(transition_frames);
    let scene2_frames = total_frames + transition_frames - scene1_frames;
    let accent = opts
        .accent
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&tok.accent);
    let esc_title = escape_ts_str(title);
    let pkg_name = comp_id.to_ascii_lowercase();

    let package_json = serde_json::to_string_pretty(&json!({
        "name": format!("zenith-remotion-{pkg_name}"),
        "version": "1.0.0",
        "private": true,
        "description": format!("Remotion video project for {title} (Zenith Design Studio)"),
        "scripts": {
            "dev": "remotion studio",
            "studio": "remotion studio --no-open",
            "compositions": "remotion compositions src/index.ts",
            "render": format!("remotion render src/index.ts {comp_id} out/{pkg_name}.mp4"),
            "still": format!("remotion still src/index.ts {comp_id} out/poster.png --frame=30"),
            "typecheck": "tsc --noEmit"
        },
        "dependencies": {
            "@remotion/cli": "^4.0.0",
            "@remotion/transitions": "^4.0.0",
            "@remotion/zod-types": "^4.0.0",
            "react": "^19.0.0",
            "react-dom": "^19.0.0",
            "remotion": "^4.0.0",
            "zod": "^3.23.0"
        },
        "devDependencies": {
            "@types/react": "^19.0.0",
            "@types/web": "^0.0.166",
            "typescript": "^5.7.0"
        }
    }))
    .map_err(|e| e.to_string())?;

    let tsconfig_json = r#"{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src", "remotion.config.ts"]
}
"#;

    let remotion_config = r#"import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setOverwriteOutput(true);
"#;

    let index_ts = r#"import { registerRoot } from "remotion";
import { RemotionRoot } from "./Root";

registerRoot(RemotionRoot);
"#;

    let tokens_ts = format!(
        r#"// Synced from workspace DESIGN.md by Zenith Design Studio
export const TOKENS = {{
  bg: "{bg}",
  surface: "{surface}",
  fg: "{fg}",
  muted: "{muted}",
  border: "{border}",
  accent: "{accent}",
  fontDisplay: '"{fdisp}", system-ui, sans-serif',
  fontBody: '"{fbody}", system-ui, sans-serif',
  fontMono: '"{fmono}", ui-monospace, monospace',
  radius: {radius},
}} as const;

export const SAFE_AREA = {{
  x: Math.round(({w} / 1080) * 80),
  y: Math.round(({h} / 1080) * 100),
}} as const;
"#,
        bg = escape_ts_str(&tok.bg),
        surface = escape_ts_str(&tok.surface),
        fg = escape_ts_str(&tok.fg),
        muted = escape_ts_str(&tok.muted),
        border = escape_ts_str(&tok.border),
        accent = escape_ts_str(accent),
        fdisp = escape_ts_str(&tok.font_display),
        fbody = escape_ts_str(&tok.font_body),
        fmono = escape_ts_str(&tok.font_mono),
        radius = tok.radius,
        w = width,
        h = height,
    );

    let root_tsx = format!(
        r#"import React from "react";
import {{ Composition, Still }} from "remotion";
import {{ MainComposition, MainCompositionSchema }} from "./Composition";

export const RemotionRoot: React.FC = () => {{
  return (
    <>
      <Composition
        id="{comp_id}"
        component={{MainComposition}}
        durationInFrames={{{total_frames}}}
        fps={{{fps}}}
        width={{{width}}}
        height={{{height}}}
        schema={{MainCompositionSchema}}
        defaultProps={{{{
          title: "{esc_title}",
          kicker: "01 · DESIGN STUDIO MOTION",
          subtitle: "Frame-accurate choreography driven by spring physics and inline keyframes.",
          accent: "{accent}",
        }}}}
      />
      <Still
        id="{comp_id}Poster"
        component={{MainComposition}}
        width={{{width}}}
        height={{{height}}}
        schema={{MainCompositionSchema}}
        defaultProps={{{{
          title: "{esc_title}",
          kicker: "POSTER FRAME",
          subtitle: "Frame-accurate choreography driven by spring physics and inline keyframes.",
          accent: "{accent}",
        }}}}
      />
    </>
  );
}};
"#,
        comp_id = comp_id,
        total_frames = total_frames,
        fps = fps,
        width = width,
        height = height,
        esc_title = esc_title,
        accent = escape_ts_str(accent),
    );

    let composition_tsx = format!(
        r#"import React from "react";
import {{ AbsoluteFill }} from "remotion";
import {{ TransitionSeries, springTiming }} from "@remotion/transitions";
import {{ slide }} from "@remotion/transitions/slide";
import {{ z }} from "zod";
import {{ zColor }} from "@remotion/zod-types";
import {{ TOKENS }} from "./tokens";
import {{ OpeningScene }} from "./scenes/OpeningScene";
import {{ ShowcaseScene }} from "./scenes/ShowcaseScene";

export const MainCompositionSchema = z.object({{
  title: z.string(),
  kicker: z.string(),
  subtitle: z.string(),
  accent: zColor(),
}});

export type MainCompositionProps = z.infer<typeof MainCompositionSchema>;

export const MainComposition: React.FC<MainCompositionProps> = ({{
  title,
  kicker,
  subtitle,
  accent,
}}) => {{
  return (
    <AbsoluteFill style={{{{ backgroundColor: TOKENS.bg }}}}>
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={{{scene1_frames}}}>
          <OpeningScene title={{title}} kicker={{kicker}} subtitle={{subtitle}} accent={{accent}} />
        </TransitionSeries.Sequence>
        <TransitionSeries.Transition
          presentation={{slide({{ direction: "from-right" }})}}
          timing={{springTiming({{ config: {{ damping: 200 }}, durationInFrames: {transition_frames} }})}}
        />
        <TransitionSeries.Sequence durationInFrames={{{scene2_frames}}}>
          <ShowcaseScene title={{title}} accent={{accent}} />
        </TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
}};
"#
    );

    let opening_scene_tsx = r#"import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SAFE_AREA, TOKENS } from "../tokens";

type Props = {
  readonly title: string;
  readonly kicker: string;
  readonly subtitle: string;
  readonly accent: string;
};

const AnimatedHeadline: React.FC<{ title: string }> = ({ title }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <div style={{ overflow: "hidden" }}>
      <h1
        style={{
          margin: 0,
          fontFamily: TOKENS.fontDisplay,
          fontSize: 112,
          fontWeight: 700,
          lineHeight: 0.96,
          letterSpacing: "-0.04em",
          color: TOKENS.fg,
          maxWidth: "14ch",
          opacity: interpolate(frame, [0, 0.35 * fps], [0.85, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.bezier(0.16, 1, 0.3, 1),
          }),
          translate: interpolate(frame, [0, 0.55 * fps], ["0px 48px", "0px 0px"], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.spring({ damping: 200 }),
          }),
          scale: interpolate(frame, [0, 0.55 * fps], [0.96, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.spring({ damping: 200 }),
          }),
        }}
      >
        {title}
      </h1>
    </div>
  );
};

const SubtleGrid: React.FC<{ accent: string }> = ({ accent }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const shift = interpolate(frame, [0, durationInFrames], [0, 36], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        opacity: 0.16,
        backgroundImage: `linear-gradient(${accent}33 1px, transparent 1px), linear-gradient(90deg, ${accent}33 1px, transparent 1px)`,
        backgroundSize: "96px 96px",
        translate: `${shift.toFixed(1)}px ${(shift * 0.6).toFixed(1)}px`,
      }}
    />
  );
};

export const OpeningScene: React.FC<Props> = ({ title, kicker, subtitle, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 22% 18%, ${accent}2b, ${TOKENS.bg} 66%)`,
        padding: `${SAFE_AREA.y}px ${SAFE_AREA.x}px`,
        justifyContent: "center",
      }}
    >
      <SubtleGrid accent={accent} />
      <div style={{ position: "relative", zIndex: 2 }}>
        <div
          style={{
            fontFamily: TOKENS.fontMono,
            fontSize: 24,
            fontWeight: 500,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: accent,
            marginBottom: 24,
            opacity: interpolate(frame, [0, 0.3 * fps], [0.7, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
          }}
        >
          {kicker}
        </div>
        <AnimatedHeadline title={title} />
        <p
          style={{
            marginTop: 28,
            marginBottom: 0,
            maxWidth: "36ch",
            fontFamily: TOKENS.fontBody,
            fontSize: 44,
            lineHeight: 1.32,
            color: TOKENS.muted,
            opacity: interpolate(frame, [0.15 * fps, 0.6 * fps], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
              easing: Easing.bezier(0.16, 1, 0.3, 1),
            }),
            translate: interpolate(frame, [0.15 * fps, 0.6 * fps], ["0px 24px", "0px 0px"], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
              easing: Easing.bezier(0.16, 1, 0.3, 1),
            }),
          }}
        >
          {subtitle}
        </p>
      </div>
    </AbsoluteFill>
  );
};
"#;

    let showcase_scene_tsx = r#"import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { SAFE_AREA, TOKENS } from "../tokens";

type Props = {
  readonly title: string;
  readonly accent: string;
};

const ITEMS = [
  { label: "60 FPS", detail: "Frame-pure timeline math" },
  { label: "Spring", detail: "Critically damped motion" },
  { label: "MP4", detail: "Headless Chromium render" },
] as const;

const MetricCard: React.FC<{
  readonly label: string;
  readonly detail: string;
  readonly index: number;
  readonly accent: string;
}> = ({ label, detail, index, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const delay = index * 5;

  return (
    <div
      style={{
        flex: 1,
        padding: 40,
        borderRadius: TOKENS.radius + 6,
        backgroundColor: TOKENS.surface,
        border: `1px solid ${TOKENS.border}`,
        opacity: interpolate(frame, [delay, delay + 0.35 * fps], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        translate: interpolate(frame, [delay, delay + 0.45 * fps], ["0px 36px", "0px 0px"], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.spring({ damping: 200 }),
        }),
        scale: interpolate(frame, [delay, delay + 0.45 * fps], [0.94, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.spring({ damping: 200 }),
        }),
      }}
    >
      <div
        style={{
          fontFamily: TOKENS.fontDisplay,
          fontSize: 56,
          fontWeight: 700,
          color: accent,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {label}
      </div>
      <div
        style={{
          marginTop: 14,
          fontFamily: TOKENS.fontBody,
          fontSize: 30,
          lineHeight: 1.3,
          color: TOKENS.muted,
        }}
      >
        {detail}
      </div>
    </div>
  );
};

export const ShowcaseScene: React.FC<Props> = ({ title, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <AbsoluteFill
      style={{
        backgroundColor: TOKENS.bg,
        padding: `${SAFE_AREA.y}px ${SAFE_AREA.x}px`,
        justifyContent: "center",
      }}
    >
      <div
        style={{
          fontFamily: TOKENS.fontMono,
          fontSize: 22,
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          color: accent,
          marginBottom: 18,
        }}
      >
        02 · CHOREOGRAPHED SYSTEM
      </div>
      <h2
        style={{
          margin: "0 0 48px",
          fontFamily: TOKENS.fontDisplay,
          fontSize: 88,
          fontWeight: 700,
          letterSpacing: "-0.035em",
          color: TOKENS.fg,
          opacity: interpolate(frame, [0, 0.35 * fps], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      >
        {title}
      </h2>
      <div style={{ display: "flex", gap: 28 }}>
        {ITEMS.map((item, idx) => (
          <MetricCard
            key={item.label}
            label={item.label}
            detail={item.detail}
            index={idx}
            accent={accent}
          />
        ))}
      </div>
    </AbsoluteFill>
  );
};
"#;

    let motion_md = format!(
        r"# {title} — Motion Storyboard

- **Composition ID**: `{comp_id}`
- **Resolution**: `{width}×{height}` ({aspect})
- **Frame Rate**: `{fps} fps`
- **Duration**: `{duration_sec:.1}s` (`{total_frames}` frames)
- **Transition Overlap**: `{transition_frames}` frames (`slide` + `springTiming`)

## Shot Table
| Timecode | Frames | Scene | Focal Subject | Kinetic Verb | Continuity Bridge |
| --- | --- | --- | --- | --- | --- |
| `0.0s–{s1_end:.2}s` | `0–{scene1_frames}` | `OpeningScene` | Hero title + kicker | Masked rise + spring settle | Slide right into showcase grid |
| `{s2_start:.2}s–{duration_sec:.2}s` | `{s2_start_f}–{total_frames}` | `ShowcaseScene` | 3-card staggered system | 5f staggered spring rise | Hold with micro-motion |
",
        s1_end = f64::from(scene1_frames) / f64::from(fps),
        s2_start = f64::from(scene1_frames.saturating_sub(transition_frames)) / f64::from(fps),
        s2_start_f = scene1_frames.saturating_sub(transition_frames),
    );

    let mut written = Vec::new();
    let mut skipped = Vec::new();
    let files = [
        ("package.json", package_json.as_str()),
        ("tsconfig.json", tsconfig_json),
        ("remotion.config.ts", remotion_config),
        ("src/index.ts", index_ts),
        ("src/tokens.ts", tokens_ts.as_str()),
        ("src/Root.tsx", root_tsx.as_str()),
        ("src/Composition.tsx", composition_tsx.as_str()),
        ("src/scenes/OpeningScene.tsx", opening_scene_tsx),
        ("src/scenes/ShowcaseScene.tsx", showcase_scene_tsx),
        ("Motion.md", motion_md.as_str()),
    ];
    for (rel_file, content) in files {
        write_project_file(
            &dir_abs,
            &dir_rel,
            rel_file,
            content,
            opts.overwrite,
            &mut written,
            &mut skipped,
        )?;
    }

    Ok(RemotionInitReport {
        ok: true,
        project_dir: dir_rel,
        composition_id: comp_id,
        width,
        height,
        fps,
        duration_in_frames: total_frames,
        written_files: written,
        skipped_files: skipped,
    })
}

fn audit_source_rules(src: &str, label: &str, errors: &mut Vec<String>, warnings: &mut Vec<String>) {
    if src.contains("Math.random(") {
        errors.push(format!(
            "{label}: `Math.random()` breaks deterministic frame rendering; use `random(\"seed\")` from `remotion`."
        ));
    }
    if src.contains("Date.now(") || src.contains("new Date()") {
        errors.push(format!(
            "{label}: Wall-clock time (`Date.now()`/`new Date()`) breaks frame determinism; drive timing from `useCurrentFrame()` and `fps`."
        ));
    }
    if CSS_TRANSITION_RE.is_match(src) {
        errors.push(format!(
            "{label}: CSS `transition`, `animation`, or `@keyframes` will not render frame-accurately in Remotion; drive motion with `interpolate()`."
        ));
    }
    if TW_ANIMATE_RE.is_match(src) {
        errors.push(format!(
            "{label}: Tailwind `animate-*` utility detected; replace with `interpolate()` + `Easing.bezier()`/`Easing.spring()`."
        ));
    }
    if ADJACENT_TRANSITION_RE.is_match(src) {
        errors.push(format!(
            "{label}: Two `<TransitionSeries.Transition>`/`<TransitionSeries.Overlay>` elements cannot be adjacent; separate them with `<TransitionSeries.Sequence>`."
        ));
    }
    if RAW_MEDIA_TAG_RE.is_match(src) {
        warnings.push(format!(
            "{label}: Raw `<img>` or `<video>` tag detected; prefer `<Img>`/`<CanvasImage>` from `remotion` or `<Video>` from `@remotion/media` to prevent frame flicker."
        ));
    }
    if src.contains("interpolate(")
        && !src.contains("extrapolateRight")
        && !src.contains("extrapolateLeft")
    {
        warnings.push(format!(
            "{label}: `interpolate()` used without `extrapolateLeft`/`extrapolateRight: \"clamp\"`; clamp ranges to avoid overshoot outside keyframes."
        ));
    }
    if NON_INLINE_PROPS_RE.is_match(src) {
        warnings.push(format!(
            "{label}: Keep `defaultProps={{...}}` as an inline object literal on `<Composition>`/`<Still>` so Studio can save edits back."
        ));
    }
    if PROPS_AS_ASSERT_RE.is_match(src) {
        warnings.push(format!(
            "{label}: Avoid `as Props` type assertion on `defaultProps`; type the component props directly."
        ));
    }
}

/// Audit a single Remotion `.tsx`/`.ts` source file.
pub fn audit_remotion_source(source: &str, file_path: &str) -> RemotionAuditReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();
    let compositions = parse_compositions(source);
    audit_source_rules(source, file_path, &mut errors, &mut warnings);
    RemotionAuditReport {
        ok: errors.is_empty(),
        kind: "remotion".to_string(),
        project_dir: file_path.to_string(),
        files_scanned: 1,
        compositions,
        errors,
        warnings,
    }
}

fn collect_src_files(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 4 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if p.is_dir() {
            let name = ent.file_name().to_string_lossy().into_owned();
            if !matches!(name.as_str(), "node_modules" | ".git" | "out" | "dist") {
                collect_src_files(&p, out, depth + 1);
            }
        } else if p.is_file()
            && let Some(ext) = p.extension().and_then(|e| e.to_str())
            && matches!(ext.to_ascii_lowercase().as_str(), "ts" | "tsx" | "js" | "jsx")
        {
            out.push(p);
        }
    }
}

/// Audit an entire Remotion project directory against Remotion best-practice rules.
pub fn audit_remotion_project(root: &Path, project_dir: Option<&str>) -> RemotionAuditReport {
    let Some((dir, rel)) = find_remotion_dir(root, project_dir) else {
        return RemotionAuditReport {
            ok: false,
            kind: "remotion".to_string(),
            project_dir: project_dir.unwrap_or("video").to_string(),
            files_scanned: 0,
            compositions: Vec::new(),
            errors: vec!["No Remotion project found. Run `design_remotion { action: \"init\" }` first.".to_string()],
            warnings: Vec::new(),
        };
    };

    let mut errors = Vec::new();
    let mut warnings = Vec::new();
    let mut compositions = Vec::new();

    let root_tsx = dir.join("src/Root.tsx");
    if root_tsx.is_file() {
        if let Ok(raw) = fs::read_to_string(&root_tsx) {
            compositions = parse_compositions(&raw);
            if compositions.is_empty() {
                warnings.push("src/Root.tsx has no inline `<Composition id=\"...\" />` or `<Still id=\"...\" />` registrations.".to_string());
            }
        }
    } else {
        errors.push(format!("{rel}/src/Root.tsx is missing."));
    }

    let mut files = Vec::new();
    let src_dir = dir.join("src");
    if src_dir.is_dir() {
        collect_src_files(&src_dir, &mut files, 0);
    }
    files.sort();
    for f in &files {
        if let Ok(raw) = fs::read_to_string(f) {
            let label = f
                .strip_prefix(&dir)
                .unwrap_or(f)
                .to_string_lossy()
                .replace('\\', "/");
            audit_source_rules(&raw, &label, &mut errors, &mut warnings);
        }
    }

    RemotionAuditReport {
        ok: errors.is_empty(),
        kind: "remotion".to_string(),
        project_dir: rel,
        files_scanned: files.len(),
        compositions,
        errors,
        warnings,
    }
}

/// Build a safe, validated CLI execution plan for `design_remotion` (`render`, `still`, `frames`, `studio`, `compositions`, `install`).
#[allow(clippy::too_many_lines)]
pub fn plan_remotion_cli(
    action: &str,
    root: &Path,
    args: &Value,
) -> Result<RemotionCliPlan, String> {
    let requested_dir = args.get("projectDir").and_then(Value::as_str);
    let (dir_abs, dir_rel) = find_remotion_dir(root, requested_dir).ok_or_else(|| {
        "No Remotion project found in workspace. Run `design_remotion { action: \"init\" }` first."
            .to_string()
    })?;
    let status = inspect_remotion_project(Some(root), Some(&dir_rel));
    let entry = args
        .get("entryPoint")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if status.entry_point.is_empty() {
            "src/index.ts"
        } else {
            &status.entry_point
        });

    let resolve_comp_id = || -> Result<String, String> {
        if let Some(id) = args
            .get("compositionId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Ok(id.to_string());
        }
        if let Some(first) = status.compositions.first() {
            return Ok(first.id.clone());
        }
        Err("Provide `compositionId` (run `design_remotion { action: \"compositions\" }` to list IDs).".to_string())
    };

    let props_json = args
        .get("props")
        .filter(|v| v.is_object())
        .and_then(|v| serde_json::to_string(v).ok());

    match action {
        "install" => Ok(RemotionCliPlan {
            cwd: dir_abs.to_string_lossy().into_owned(),
            project_dir: dir_rel,
            command: "npm".to_string(),
            args: vec!["install".to_string()],
            out_rel: None,
            out_abs: None,
            props_json: None,
            port: None,
            composition_id: None,
        }),
        "compositions" => Ok(RemotionCliPlan {
            cwd: dir_abs.to_string_lossy().into_owned(),
            project_dir: dir_rel,
            command: "npx".to_string(),
            args: vec![
                "--no-install".to_string(),
                "remotion".to_string(),
                "compositions".to_string(),
                entry.to_string(),
                "--quiet".to_string(),
            ],
            out_rel: None,
            out_abs: None,
            props_json: None,
            port: None,
            composition_id: None,
        }),
        "studio" => {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let port = args
                .get("port")
                .and_then(Value::as_u64)
                .filter(|&p| (1024..=65535).contains(&p))
                .map_or(3000u16, |p| p as u16);
            let comp_id = args
                .get("compositionId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .or_else(|| status.compositions.first().map(|c| c.id.clone()));
            Ok(RemotionCliPlan {
                cwd: dir_abs.to_string_lossy().into_owned(),
                project_dir: dir_rel,
                command: "npx".to_string(),
                args: vec![
                    "--no-install".to_string(),
                    "remotion".to_string(),
                    "studio".to_string(),
                    entry.to_string(),
                    "--no-open".to_string(),
                    format!("--port={port}"),
                ],
                out_rel: None,
                out_abs: None,
                props_json: None,
                port: Some(port),
                composition_id: comp_id,
            })
        }
        "still" => {
            let comp_id = resolve_comp_id()?;
            let frame = args.get("frame").and_then(Value::as_u64).unwrap_or(0);
            let raw_out = args
                .get("outPath")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| format!("out/{comp_id}-f{frame}.png"), str::to_string);
            let (out_abs, out_rel) =
                safe_rel_inside(root, &raw_out).ok_or_else(|| "Invalid workspace-relative outPath.".to_string())?;
            let mut cli_args = vec![
                "--no-install".to_string(),
                "remotion".to_string(),
                "still".to_string(),
                entry.to_string(),
                comp_id.clone(),
                out_abs.to_string_lossy().into_owned(),
                format!("--frame={frame}"),
                "--is-production=false".to_string(),
            ];
            if let Some(scale) = args.get("scale").and_then(Value::as_f64).filter(|&s| s > 0.1 && s <= 4.0) {
                cli_args.push(format!("--scale={scale}"));
            }
            Ok(RemotionCliPlan {
                cwd: dir_abs.to_string_lossy().into_owned(),
                project_dir: dir_rel,
                command: "npx".to_string(),
                args: cli_args,
                out_rel: Some(out_rel),
                out_abs: Some(out_abs.to_string_lossy().into_owned()),
                props_json,
                port: None,
                composition_id: Some(comp_id),
            })
        }
        "frames" => {
            let comp_id = resolve_comp_id()?;
            let frame_list: Vec<u64> = args
                .get("frames")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_u64).collect())
                .filter(|v: &Vec<u64>| !v.is_empty())
                .unwrap_or_else(|| vec![0, 30, 60, 120]);
            let frames_arg = frame_list
                .iter()
                .map(u64::to_string)
                .collect::<Vec<_>>()
                .join(",");
            let raw_out = args
                .get("outPath")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| format!("out/{comp_id}-frames"), str::to_string);
            let (out_abs, out_rel) =
                safe_rel_inside(root, &raw_out).ok_or_else(|| "Invalid workspace-relative outPath.".to_string())?;
            let mut cli_args = vec![
                "--no-install".to_string(),
                "remotion".to_string(),
                "render".to_string(),
                entry.to_string(),
                comp_id.clone(),
                out_abs.to_string_lossy().into_owned(),
                format!("--frames={frames_arg}"),
                "--image-format=png".to_string(),
                "--is-production=false".to_string(),
            ];
            if let Some(scale) = args.get("scale").and_then(Value::as_f64).filter(|&s| s > 0.1 && s <= 4.0) {
                cli_args.push(format!("--scale={scale}"));
            }
            Ok(RemotionCliPlan {
                cwd: dir_abs.to_string_lossy().into_owned(),
                project_dir: dir_rel,
                command: "npx".to_string(),
                args: cli_args,
                out_rel: Some(out_rel),
                out_abs: Some(out_abs.to_string_lossy().into_owned()),
                props_json,
                port: None,
                composition_id: Some(comp_id),
            })
        }
        "render" => {
            let comp_id = resolve_comp_id()?;
            let codec = args
                .get("codec")
                .and_then(Value::as_str)
                .filter(|c| matches!(*c, "h264" | "h265" | "vp8" | "vp9" | "prores" | "gif"))
                .unwrap_or("h264");
            let ext = match codec {
                "vp8" | "vp9" => "webm",
                "prores" => "mov",
                "gif" => "gif",
                _ => "mp4",
            };
            let raw_out = args
                .get("outPath")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| format!("out/{comp_id}.{ext}"), str::to_string);
            let (out_abs, out_rel) =
                safe_rel_inside(root, &raw_out).ok_or_else(|| "Invalid workspace-relative outPath.".to_string())?;
            let mut cli_args = vec![
                "--no-install".to_string(),
                "remotion".to_string(),
                "render".to_string(),
                entry.to_string(),
                comp_id.clone(),
                out_abs.to_string_lossy().into_owned(),
                format!("--codec={codec}"),
                "--is-production=false".to_string(),
            ];
            if let Some(crf) = args.get("crf").and_then(Value::as_u64).filter(|&v| v <= 51) {
                cli_args.push(format!("--crf={crf}"));
            }
            if let Some(scale) = args.get("scale").and_then(Value::as_f64).filter(|&s| s > 0.1 && s <= 4.0) {
                cli_args.push(format!("--scale={scale}"));
            }
            if let Some(conc) = args.get("concurrency").and_then(Value::as_u64).filter(|&c| (1..=32).contains(&c)) {
                cli_args.push(format!("--concurrency={conc}"));
            }
            if let Some(px) = args
                .get("pixelFormat")
                .and_then(Value::as_str)
                .filter(|p| matches!(*p, "yuv420p" | "yuva420p" | "yuv444p" | "yuva444p10le"))
            {
                cli_args.push(format!("--pixel-format={px}"));
            }
            Ok(RemotionCliPlan {
                cwd: dir_abs.to_string_lossy().into_owned(),
                project_dir: dir_rel,
                command: "npx".to_string(),
                args: cli_args,
                out_rel: Some(out_rel),
                out_abs: Some(out_abs.to_string_lossy().into_owned()),
                props_json,
                port: None,
                composition_id: Some(comp_id),
            })
        }
        other => Err(format!("Unsupported Remotion CLI action: {other}")),
    }
}
