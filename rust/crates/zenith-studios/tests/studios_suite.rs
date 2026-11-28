//! Comprehensive integration & parity test suite for `zenith-studios`.

use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_studios::{
    brand_engine, bridge, components, design_docs, designs, preview, prompt, registry, remotion,
    scaffolds, validate,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-studios-test-{}-{}-{n}",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create tempdir");
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn brand_engine_colors_contrast_and_artifacts() {
    let rgb = brand_engine::hex_to_rgb("#336699");
    assert_eq!(brand_engine::rgb_to_hex(rgb), "#336699");
    let hsl = brand_engine::rgb_to_hsl(rgb);
    let back = brand_engine::hsl_to_rgb(hsl);
    assert!((i16::from(rgb.r) - i16::from(back.r)).abs() <= 2);

    let cr = brand_engine::contrast_ratio("#000000", "#ffffff");
    assert!(cr > 20.0);
    let ladder = brand_engine::generate_ladder("#2563eb");
    assert_eq!(ladder.len(), 10);

    let scraped = brand_engine::scrape_css_and_html(
        "<style>:root{--brand:#2563eb;font-family:'Inter',sans-serif;}</style><h1>Acme</h1>",
        "https://acme.test",
    );
    let seed = brand_engine::build_seed(
        "Acme",
        "https://acme.test",
        "Modern SaaS",
        &scraped.colors,
        &scraped.fonts,
        Some("dark"),
        None,
        None,
        None,
        None,
        None,
    );
    let css = brand_engine::build_variables_css(&seed);
    assert!(css.contains(":root"));
    let md = brand_engine::build_design_md(&seed, &css);
    assert!(md.contains("Acme"));
    let kit = brand_engine::build_kit_html(&seed, &css);
    assert!(kit.contains("<html"));
    let tokens = brand_engine::build_tokens_json(&seed);
    assert!(tokens.contains("Acme") || tokens.contains('{'));
}

#[test]
fn design_docs_parsing_scaffolds_and_validation() {
    let md = "---\nname: Nordic\n---\n# Nordic\n\n## Palette\n- Primary: `#112233`\n\n## Do's and Don'ts\n- Don't use heavy drop shadows.\n- Do keep an 8px spacing grid.\n";
    let parsed = design_docs::parse(md);
    assert_eq!(parsed.front["name"], "Nordic");
    let outline = design_docs::outline(&parsed.body);
    assert!(outline.len() >= 2);
    let sec = design_docs::section(&parsed.body, "Palette").expect("Palette section");
    assert!(sec.contains("#112233"));
    let brief = design_docs::brief("Nordic", md, 400);
    assert!(brief.contains("Nordic"));

    let report = validate::validate_design_md(md);
    assert!(report.bytes > 0);

    let html = "<!doctype html><html><head><title>Deck</title></head><body><section class=\"slide\"><h1>Hello</h1></section></body></html>";
    let html_rep = validate::validate_html_artifact(html, "slides");
    assert_eq!(html_rep.kind, "slides");

    let bridged = bridge::inject_preview_bridge(html);
    assert!(bridged.contains("<script"));

    let opts = scaffolds::ScaffoldOptions::default();
    assert!(scaffolds::build_slides_scaffold(&opts, None).to_ascii_lowercase().contains("<!doctype html>"));
    assert!(scaffolds::build_website_scaffold(&opts, None).to_ascii_lowercase().contains("<!doctype html>"));
    assert!(scaffolds::build_document_scaffold(&opts).to_ascii_lowercase().contains("<!doctype html>"));
}

#[test]
fn registry_prompts_preview_and_components_storage() {
    assert_ne!(registry::list().len(), 0);
    assert_eq!(registry::get("design").id, "design");
    assert!(prompt::format_directive("slides").is_some());

    let td = TempDir::new("studio-comp");
    let lib_dir = td.path().join("lib");
    let ws_dir = td.path().join("ws");
    std::fs::create_dir_all(&ws_dir).expect("mkdir");
    std::fs::write(ws_dir.join("index.html"), "<html><body><h1>Demo</h1></body></html>")
        .expect("write html");

    let previews = preview::scan_workspace_previews(Some(&ws_dir));
    assert_eq!(previews.html_files.len(), 1);
    let insp = preview::inspect_html_file("<html><body><h1 data-od-id=\"hero\">Demo</h1></body></html>");
    assert_eq!(insp.targets.len(), 1);

    let comp: components::DesignComponent = serde_json::from_value(json!({
        "id": "hero-card",
        "name": "Hero Card",
        "category": "cards",
        "html": "<div class='card'>Hi</div>"
    }))
    .expect("comp");
    let (saved, _) = components::save_component(&lib_dir, comp, Some(&ws_dir)).expect("save_component");
    assert_eq!(saved.name, "Hero Card");
    let listed = components::list_components(&lib_dir, Some(&ws_dir));
    assert_eq!(listed.len(), 1);

    let stripped = designs::strip_frontmatter("---\nname: Test\n---\nHello");
    assert_eq!(stripped.trim(), "Hello");
    assert!(designs::wrap_html("<p>Hi</p>").contains("<!DOCTYPE html>") || designs::wrap_html("<p>Hi</p>").contains("<html"));
}

#[test]
fn remotion_scaffold_inspect_audit_and_cli_planning() {
    let td = TempDir::new("studio-remotion");
    let ws = td.path();

    let anim_html = scaffolds::build_animation_scaffold(&scaffolds::ScaffoldOptions::default(), Some(ws));
    assert!(anim_html.contains("interpolate"));
    assert!(anim_html.contains("Easing"));
    assert!(anim_html.contains("omSafeBtn"));
    let anim_rep = validate::validate_html_artifact(&anim_html, "animation");
    assert!(anim_rep.ok, "animation scaffold errors: {:?}", anim_rep.errors);

    let init = remotion::scaffold_remotion_project(
        ws,
        &remotion::RemotionInitOptions {
            project_dir: Some("video".to_string()),
            title: Some("Launch Film".to_string()),
            aspect: Some("16:9".to_string()),
            duration: Some(6.0),
            fps: Some(60),
            ..Default::default()
        },
    )
    .expect("scaffold remotion");
    assert!(init.ok);
    assert_eq!(init.composition_id, "LaunchFilm");
    assert_eq!(init.width, 1920);
    assert_eq!(init.height, 1080);
    assert_eq!(init.duration_in_frames, 360);
    assert!(init.written_files.iter().any(|f| f.ends_with("src/Root.tsx")));

    // Re-running without overwrite preserves user files.
    let init_preserve = remotion::scaffold_remotion_project(
        ws,
        &remotion::RemotionInitOptions {
            project_dir: Some("video".to_string()),
            ..Default::default()
        },
    )
    .expect("preserve");
    assert_eq!(init_preserve.written_files.len(), 0);
    assert_ne!(init_preserve.skipped_files.len(), 0);

    let st = remotion::inspect_remotion_project(Some(ws), None);
    assert!(st.found);
    assert_eq!(st.project_dir, "video");
    assert_eq!(st.compositions.len(), 2);
    assert_eq!(st.compositions[0].id, "LaunchFilm");
    assert_eq!(st.compositions[1].kind, "still");

    let audit_ok = remotion::audit_remotion_project(ws, Some("video"));
    assert!(audit_ok.ok, "unexpected errors: {:?}", audit_ok.errors);
    assert_eq!(audit_ok.files_scanned, 6);

    let bad_src = r#"
      export const Bad = () => {
        const x = Math.random();
        return <div style={{ transition: "opacity 0.3s" }}><img src="a.png" /></div>;
      };
    "#;
    let audit_bad = remotion::audit_remotion_source(bad_src, "Bad.tsx");
    assert!(!audit_bad.ok);
    assert!(audit_bad.errors.iter().any(|e| e.contains("Math.random")));
    assert!(audit_bad.errors.iter().any(|e| e.contains("transition")));
    assert!(audit_bad.warnings.iter().any(|w| w.contains("<img>")));

    let plan = remotion::plan_remotion_cli(
        "render",
        ws,
        &json!({ "codec": "h264", "crf": 18, "scale": 0.5, "props": { "title": "Hi" } }),
    )
    .expect("plan render");
    assert_eq!(plan.command, "npx");
    assert!(plan.args.contains(&"LaunchFilm".to_string()));
    assert!(plan.args.contains(&"--codec=h264".to_string()));
    assert!(plan.args.contains(&"--crf=18".to_string()));
    assert!(plan.props_json.is_some());

    let frames_plan = remotion::plan_remotion_cli(
        "frames",
        ws,
        &json!({ "frames": [0, 60, 120] }),
    )
    .expect("plan frames");
    assert!(frames_plan.args.contains(&"--frames=0,60,120".to_string()));
}
