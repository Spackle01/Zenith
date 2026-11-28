//! Comprehensive integration & parity test suite for `zenith-core`.

use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_core::{app_meta, fsutil, providers, secrets, textutil, updater, vision};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-core-test-{}-{}-{n}",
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
fn textutil_clip_slug_and_whitespace_edge_cases() {
    let cases = [
        ("", 10, ""),
        ("hello", 10, "hello"),
        ("hello world", 5, "hello…"),
        ("日本語テスト", 4, "日本語テ…"),
        ("🚀✨🔥🎉", 3, "🚀✨🔥…"),
    ];
    for (input, max, expected) in cases {
        assert_eq!(textutil::clip(input, max), expected, "clip({input:?}, {max})");
    }

    assert_eq!(textutil::slug("Hello, World!"), "hello-world");
    assert_eq!(textutil::slug("  ___Foo__Bar___  "), "foo-bar");
    assert_eq!(textutil::slug("日本語"), "");
    assert_eq!(textutil::slug("my_plugin-v2.0"), "my-plugin-v2-0");

    assert_eq!(textutil::one_line("  a\r\n  b\t\tc  ", Some(50)), "a b c");
    assert_eq!(textutil::one_line("abcdef", Some(4)), "abc…");

    assert_eq!(textutil::squash("a\r\nb\r\n\r\n\r\nc", 200), "a b c");
    assert_eq!(textutil::name_of("a/b/c.md"), "c");
    assert_eq!(textutil::name_of("folder/notes.md"), "notes");
    assert_eq!(textutil::name_of(""), "");

    assert_eq!(textutil::shown_version("0.0.34-a"), "0.0.34a");
    assert_eq!(textutil::shown_version(""), "");
}

#[test]
fn textutil_safe_head_tail_and_decode_utf8_boundaries() {
    let s = "αβγδεζηθ";
    let head = textutil::safe_head(s, 5);
    assert!(head.len() <= 5);
    assert!(s.starts_with(head));

    let tail = textutil::safe_tail(s, 5);
    assert!(tail.len() <= 5);
    assert!(s.ends_with(tail));

    assert_eq!(textutil::safe_head("abc", 0), "");
    assert_eq!(textutil::safe_tail("abc", 0), "");
    assert_eq!(textutil::safe_head("abc", 100), "abc");
    assert_eq!(textutil::safe_tail("abc", 100), "abc");

    let utf8_bom = b"\xEF\xBB\xBFhello\r\nworld";
    assert_eq!(
        textutil::decode_text(utf8_bom).as_deref(),
        Some("hello\r\nworld")
    );

    let mut utf16_le = vec![0xFF, 0xFE];
    for u in "Hi!".encode_utf16() {
        utf16_le.extend_from_slice(&u.to_le_bytes());
    }
    assert_eq!(textutil::decode_text(&utf16_le).as_deref(), Some("Hi!"));
}

#[test]
fn secrets_detection_and_redaction_table() {
    let samples = [
        ("sk-proj-abcdefghijklmnopqrstuvwxyz1234567890", true),
        ("ghp_1234567890abcdefghijklmnopqrstuvwxyz12", true),
        ("AKIAIOSFODNN7EXAMPLE", true),
        ("hello world nothing secret here", false),
        ("const apiKey = process.env.OPENAI_API_KEY;", false),
    ];
    for (text, expect_secret) in samples {
        assert_eq!(
            secrets::contains_secret(text),
            expect_secret,
            "contains_secret({text:?})"
        );
        let redacted = secrets::redact_secrets(text);
        if expect_secret {
            assert_ne!(redacted, text);
            assert!(!secrets::contains_secret(&redacted));
        } else {
            assert_eq!(redacted, text);
        }
    }
}

#[test]
fn fsutil_atomic_write_and_json_roundtrip() {
    let td = TempDir::new("fsutil");
    let nested = td.path().join("a").join("b").join("file.txt");
    fsutil::write_atomic(&nested, b"hello\nworld").expect("write_atomic");
    assert_eq!(
        std::fs::read_to_string(&nested).expect("read"),
        "hello\nworld"
    );

    let jf = td.path().join("cfg.json");
    let val = json!({ "name": "Zenith", "count": 42, "tags": ["rust", "wasm"] });
    fsutil::write_json(&jf, &val, true).expect("write_json");
    let parsed: Value =
        serde_json::from_str(&std::fs::read_to_string(&jf).expect("read json")).expect("parse");
    assert_eq!(parsed, val);
}

#[test]
fn updater_version_comparison_release_selection_and_installer_verification() {
    let cmp_cases = [
        ("1.0.0", "0.9.9", 1),
        ("0.9.9", "1.0.0", -1),
        ("1.2.3", "1.2.3", 0),
        ("1.0.0", "1.0.0-alpha.1", 1),
        ("1.0.0-alpha.2", "1.0.0-alpha.1", 1),
        ("1.0.0-beta.1", "1.0.0-alpha.9", 1),
        ("0.0.34-a", "0.0.33-a", 1),
        ("0.0.34-a", "0.0.34-b", -1),
    ];
    for (a, b, exp) in cmp_cases {
        assert_eq!(updater::compare_versions(a, b), exp, "cmp({a}, {b})");
    }
    assert!(updater::parse_version("invalid").is_none());
    assert!(updater::parse_version("v1.2.3").is_some());

    let releases = vec![
        json!({
            "tag_name": "v0.0.33-a",
            "draft": false,
            "prerelease": false,
            "body": "older",
            "assets": [{ "name": "Zenith-Setup-0.0.33-a.exe", "size": 1000, "browser_download_url": "https://github.com/o/r/releases/download/v0.0.33-a/Zenith-Setup-0.0.33-a.exe" }]
        }),
        json!({
            "tag_name": "v0.0.35-a",
            "draft": false,
            "prerelease": false,
            "body": "newer",
            "assets": [
                { "name": "Zenith-Portable-0.0.35-a.exe", "size": 1000, "browser_download_url": "https://github.com/o/r/releases/download/v0.0.35-a/Zenith-Portable-0.0.35-a.exe" },
                { "name": "Zenith-Setup-0.0.35-a.exe", "size": 2000, "digest": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "browser_download_url": "https://github.com/o/r/releases/download/v0.0.35-a/Zenith-Setup-0.0.35-a.exe" }
            ]
        }),
    ];
    let picked = updater::pick_release(&releases).expect("pick_release");
    assert_eq!(picked["version"], "0.0.35-a");
    assert_eq!(picked["asset"]["name"], "Zenith-Setup-0.0.35-a.exe");

    let td = TempDir::new("updater");
    std::fs::write(td.path().join("Zenith-Setup-0.0.33.exe"), b"MZold").expect("write");
    std::fs::write(td.path().join("Zenith-Setup-0.0.34.exe.part"), b"MZpart").expect("write");
    std::fs::write(td.path().join("keep.txt"), b"keep").expect("write");
    assert_eq!(updater::clean_update_dir(td.path()), 2);
    assert!(td.path().join("keep.txt").exists());

    let part = td.path().join("Zenith-Setup-0.0.35.exe.part");
    let dest = td.path().join("Zenith-Setup-0.0.35.exe");
    std::fs::write(&part, b"NOPE").expect("write bad");
    assert!(updater::verify_installer(&part, &dest, 4, "", "").is_err());

    std::fs::write(&part, b"MZ123456").expect("write good");
    assert!(updater::verify_installer(&part, &dest, 99, "", "").is_err());
    assert!(updater::verify_installer(&part, &dest, 8, "abcd", "ffff").is_err());
    assert!(updater::verify_installer(&part, &dest, 8, "abcd", "ABCD").is_ok());
    assert!(dest.exists());
}

#[test]
fn vision_sniff_compose_state_and_describers() {
    assert_eq!(vision::mime_for_name("photo.PNG"), "image/png");
    assert_eq!(vision::mime_for_name("shot.jpeg"), "image/jpeg");
    assert_eq!(vision::mime_for_name("icon.svg"), "image/svg+xml");
    assert_eq!(vision::mime_for_name("notes.txt"), "");

    let png_sig = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
    assert_eq!(vision::sniff_bytes(&png_sig), "image/png");
    let jpg_sig = [0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0];
    assert_eq!(vision::sniff_bytes(&jpg_sig), "image/jpeg");
    assert_eq!(vision::sniff_bytes(b"GIF89a123456"), "image/gif");
    assert_eq!(vision::sniff_bytes(b"RIFF1234WEBP"), "image/webp");
    assert_eq!(vision::sniff_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "image/svg+xml");
    assert_eq!(vision::sniff_bytes(b"plain text file"), "");

    let parts = vision::compose_parts(
        "Look at this",
        &[json!({ "mediaType": "image/png", "data": "AAAA" })],
    );
    assert!(parts.len() >= 2);
    assert!(vision::plain_content(&Value::Array(parts.clone())).contains("Look at this"));
    assert!(vision::content_size(&Value::Array(parts.clone())) > 12);

    let stripped = vision::strip_images(&Value::Array(parts), "no vision");
    assert!(stripped.as_str().is_some_and(|s| s.contains("no vision")));

    assert!(vision::is_refusal("I cannot see images or view pictures."));
    assert!(!vision::is_refusal("A dark dashboard with 3 cards and a blue header."));

    let png = vision::check_picture_png("4829");
    assert_eq!(png["mediaType"], "image/png");
    assert!(png["data"].as_str().is_some_and(|s| s.len() > 100));

    let mut st = vision::VisionState::default();
    st.declare_providers(&[json!({
        "id": "openai",
        "models": [
            { "id": "gpt-4o", "vision": true },
            { "id": "text-only", "vision": false }
        ]
    })]);
    let models = vec![
        json!({ "group": "api", "provider": "openai", "id": "gpt-4o", "level": "high" }),
        json!({ "group": "api", "provider": "openai", "id": "text-only", "level": "low" }),
    ];
    let plan = st.plan_describers_state(&models, &[]);
    assert_eq!(plan["seeing"].as_array().map(Vec::len), Some(1));
    assert_eq!(plan["seeing"][0]["id"], "gpt-4o");

    let mut l_map = BTreeMap::new();
    l_map.insert("openai/gpt-4o".to_string(), false);
    let plan2 = vision::plan_describers(&models, &[], &l_map, &BTreeMap::new());
    assert_eq!(plan2["seeing"].as_array().map(Vec::len), Some(0));

    let k1 = vision::picture_key("abc", "q1");
    let k2 = vision::picture_key("abc", "q2");
    assert_ne!(k1, k2);
    assert!(vision::described_text("a.png", "box").contains("a.png"));
    assert!(vision::undescribed_text("a.png", "offline").contains("offline"));
}

#[test]
fn providers_and_app_meta_contracts() {
    let cat = providers::catalog();
    assert_ne!(cat.len(), 0);
    assert!(cat.iter().any(|p| p["id"] == "openai"));
    assert!(cat.iter().any(|p| p["id"] == "anthropic"));
    assert!(providers::models_request("openai", "sk-test").is_some());
    assert!(providers::models_request("unknown-provider", "k").is_none());

    assert_eq!(app_meta::mime_for_ext(".html"), "text/html; charset=utf-8");
    assert_eq!(app_meta::mime_for_ext(".PNG"), "image/png");
    assert_eq!(app_meta::mime_for_ext(".unknown"), "application/octet-stream");

    assert_eq!(app_meta::tray_automation_label(0), "0 automations on");
    assert_eq!(app_meta::tray_automation_label(1), "1 automation on");
    assert_eq!(app_meta::tray_automation_label(3), "3 automations on");

    let n_ok = app_meta::automation_notification("Daily", true, "All green");
    assert_eq!(n_ok["body"], "All green");
    let n_err = app_meta::automation_notification("Daily", false, "timeout");
    assert!(n_err["body"].as_str().is_some_and(|s| s.contains("timeout")));

    let conf = app_meta::updater_confirm_spec("0.0.34-a", "0.0.35-a", 10_485_760, "Bug fixes");
    assert!(conf["message"].as_str().is_some_and(|s| s.contains("0.0.35")));
    assert_eq!(conf["buttons"].as_array().map(Vec::len), Some(2));

    let td = TempDir::new("meta-studio");
    let root = std::fs::canonicalize(td.path()).unwrap_or_else(|_| td.path().to_path_buf());
    std::fs::create_dir_all(root.join("components")).expect("mkdir");
    let wr = app_meta::studio_file_op("write", &root, "components/btn.html", Some("<button/>"));
    assert_eq!(wr["ok"], true, "wr={wr}");
    assert_eq!(wr["isComponent"], true);
    let rd = app_meta::studio_file_op("read", &root, "components/btn.html", None);
    assert_eq!(rd["ok"], true);
    assert_eq!(rd["content"], "<button/>");
    let esc = app_meta::studio_file_op("read", &root, "../../etc/passwd", None);
    assert_eq!(esc["ok"], false);
}
