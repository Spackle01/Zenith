//! Comprehensive integration & parity test suite for `zenith-studios`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_studios::{brand_engine, design_docs, designs, preview, registry, validate};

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
fn design_docs_parsing_and_validation() {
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
}

#[test]
fn registry_preview_and_designs() {
    assert_ne!(registry::list().len(), 0);
    assert_eq!(registry::get("design").id, "design");

    let td = TempDir::new("studio-comp");
    let ws_dir = td.path().join("ws");
    std::fs::create_dir_all(&ws_dir).expect("mkdir");
    std::fs::write(ws_dir.join("index.html"), "<html><body><h1>Demo</h1></body></html>")
        .expect("write html");

    let previews = preview::scan_workspace_previews(Some(&ws_dir));
    assert_eq!(previews.html_files.len(), 1);

    let stripped = designs::strip_frontmatter("---\nname: Test\n---\nHello");
    assert_eq!(stripped.trim(), "Hello");
    assert!(designs::wrap_html("<p>Hi</p>").contains("<!DOCTYPE html>") || designs::wrap_html("<p>Hi</p>").contains("<html"));
}
