//! Comprehensive integration & parity test suite for `zenith-vcs`.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zenith_vcs::{agents_md, changes, git, workspace_map};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "zenith-vcs-test-{}-{}-{n}",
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
fn agents_md_project_and_nested_notes() {
    let td = TempDir::new("agents-md");
    let global = td.path().join("global");
    let root = td.path().join("repo");
    let sub = root.join("packages/core");
    std::fs::create_dir_all(&global).expect("mkdir global");
    std::fs::create_dir_all(&sub).expect("mkdir sub");

    std::fs::write(global.join("AGENTS.md"), "Global rule: be concise.").expect("write global");
    std::fs::write(root.join("AGENTS.md"), "Repo rule: run clippy.").expect("write repo");
    std::fs::write(sub.join("AGENTS.md"), "Core rule: no unsafe.").expect("write sub");

    let proj = agents_md::project_notes(&global, Some(&root));
    assert!(proj.contains("Global rule"));
    assert!(proj.contains("Repo rule"));

    let mut seen = BTreeSet::new();
    let nested = agents_md::nested_notes(&root, &sub.join("lib.rs"), &mut seen);
    assert!(nested.contains("Core rule"));
    let second = agents_md::nested_notes(&root, &sub.join("other.rs"), &mut seen);
    assert_eq!(second, "");
}

#[test]
fn changes_diff_ops_unified_diff_and_turn_tracker() {
    let a = changes::lines_of("alpha\nbeta\ngamma\n");
    let b = changes::lines_of("alpha\nBETA\ngamma\ndelta\n");
    let ops = changes::diff_ops(&a, &b);
    let counts = changes::count_ops(&ops);
    assert_eq!(counts.add, 2);
    assert_eq!(counts.del, 1);

    let diff = changes::unified_diff(&ops, 1, 50);
    assert!(diff.contains("-beta"));
    assert!(diff.contains("+BETA"));
    assert!(diff.contains("+delta"));

    let td = TempDir::new("tracker");
    let file = td.path().join("demo.txt");
    std::fs::write(&file, "before\n").expect("write before");
    let baseline = changes::scan_dir(td.path(), 5_000);
    let mut tracker = changes::TurnTracker::new(Some(td.path().to_path_buf()));
    tracker.set_baseline(baseline);

    let before = changes::BeforeFile::read(&file);
    std::fs::write(&file, "before\nafter\n").expect("write after");
    tracker.record(file, Some(before));

    let summary = tracker.finish();
    assert_eq!(summary.files.len(), 1);
    assert_eq!(summary.files[0].add, Some(1));
}

#[test]
fn workspace_map_and_git_message_suggestion() {
    let td = TempDir::new("wsmap");
    std::fs::create_dir_all(td.path().join("src")).expect("mkdir");
    std::fs::write(
        td.path().join("package.json"),
        "{\"name\":\"sample-app\",\"scripts\":{\"test\":\"node --test\"}}",
    )
    .expect("write pkg");
    std::fs::write(td.path().join("src/index.js"), "console.log('hi');\n").expect("write js");

    let brief = workspace_map::project_brief(td.path());
    assert!(brief.contains("sample-app"));
    let map = workspace_map::workspace_map(td.path());
    assert!(map.contains("src"));

    let st = git::status(Some(td.path()));
    assert!(!st.is_repo);
}

#[test]
fn upgrade_turn_tracker_revert_and_agents_override_fallback() {
    use zenith_vcs::agents_md::note_of;
    use zenith_vcs::changes::TurnTracker;

    let tmp = std::env::temp_dir().join(format!("zenith-upg-vcs-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).expect("mkdir");

    // 1. AGENTS.override.md & CLAUDE.md precedence
    std::fs::write(tmp.join("CLAUDE.md"), "claude rules").expect("write claude");
    assert_eq!(note_of(&tmp).expect("claude").0, "CLAUDE.md");
    std::fs::write(tmp.join("AGENTS.md"), "agents rules").expect("write agents");
    assert_eq!(note_of(&tmp).expect("agents").0, "AGENTS.md");
    std::fs::write(tmp.join("AGENTS.override.md"), "override rules").expect("write override");
    assert_eq!(note_of(&tmp).expect("override").0, "AGENTS.override.md");

    // 2. TurnTracker revert_last_turn
    let existing = tmp.join("a.txt");
    let created = tmp.join("b.txt");
    std::fs::write(&existing, "before").expect("write before");
    let mut tracker = TurnTracker::new(Some(tmp.clone()));
    tracker.record(existing.clone(), None);
    tracker.record(created.clone(), None);
    std::fs::write(&existing, "after").expect("write after");
    std::fs::write(&created, "new file").expect("write created");
    let _summary = tracker.finish();
    let reverted = tracker.revert_last_turn(None).expect("revert");
    assert_eq!(reverted.len(), 2);
    assert_eq!(std::fs::read_to_string(&existing).expect("restored"), "before");
    assert!(!created.exists());

    let _ = std::fs::remove_dir_all(&tmp);
}
