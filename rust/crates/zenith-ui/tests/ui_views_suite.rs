//! Comprehensive dispatch & view integration tests for `zenith-ui`.

use serde_json::json;
use zenith_ui::dispatch;

#[test]
fn css_html_studios_secrets_and_transcript_dispatch() {
    for page in ["index", "settings", "note", "mdview"] {
        let css = dispatch("ui.css.page", &json!({ "page": page })).expect("css");
        assert!(css.as_str().is_some_and(|s| !s.is_empty()), "css for {page}");
        let html = dispatch("ui.html.body", &json!({ "page": page })).expect("html");
        assert!(html.as_str().is_some_and(|s| !s.is_empty()), "html for {page}");
    }

    let studios = dispatch("ui.studios.list", &json!({})).expect("studios");
    assert!(studios.as_array().is_some_and(|a| a.len() >= 2));
    let design = dispatch("ui.studios.get", &json!({ "id": "design" })).expect("design studio");
    assert_eq!(design["id"], "design");
    let caps = dispatch("ui.studios.capabilities", &json!({ "id": "base" })).expect("caps");
    assert_eq!(caps["subagents"], true);

    let secret = "sk-proj-1234567890abcdefghijklmnopqrstuvwxyz1234";
    let found = dispatch("ui.secrets.find", &json!({ "text": format!("key={secret}") })).expect("find");
    assert!(found.as_array().is_some_and(|a| !a.is_empty()));
    let hidden = dispatch("ui.secrets.hide", &json!({ "secret": secret })).expect("hide");
    assert_ne!(hidden.as_str().unwrap_or(""), secret);
    let masked = dispatch("ui.secrets.mask", &json!({ "text": format!("key={secret}") })).expect("mask");
    assert!(!masked.as_str().unwrap_or("").contains(secret));

    let md = dispatch(
        "ui.transcript.to_markdown",
        &json!({
            "messages": [
                { "role": "user", "content": "Hello" },
                { "role": "assistant", "content": "Hi there!" }
            ],
            "opts": {}
        }),
    )
    .expect("transcript");
    let md_s = md.as_str().unwrap_or("");
    assert!(md_s.contains("Hello") && md_s.contains("Hi there!"));
}

#[test]
fn orb_melt_and_markdown_rendering_dispatch() {
    let geo = dispatch("ui.orb.geometry", &json!({})).expect("orb geometry");
    assert!(geo["dot_count"].as_u64().unwrap_or(0) > 100);
    assert!(geo["num_indices"].as_u64().unwrap_or(0) > 100);

    let shaders = dispatch("ui.orb.shaders", &json!({})).expect("orb shaders");
    assert!(shaders["dotVs"].as_str().is_some_and(|s| s.contains("morphAmp")));

    let persp = dispatch(
        "ui.orb.perspective",
        &json!({ "fov": 0.8, "aspect": 1.0, "near": 0.1, "far": 20.0 }),
    )
    .expect("persp");
    assert_eq!(persp.as_array().map(Vec::len), Some(16));

    let mv = dispatch(
        "ui.orb.model_view",
        &json!({ "rx": 0.2, "ry": -0.3, "rz": 0.0, "dist": 4.35 }),
    )
    .expect("mv");
    assert_eq!(mv["mv"].as_array().map(Vec::len), Some(16));
    assert_eq!(mv["nm"].as_array().map(Vec::len), Some(9));

    let p2d = dispatch(
        "ui.orb.paint2d",
        &json!({ "rx": 0.2, "ry": -0.3, "dotChroma": 0.5, "ink": false }),
    )
    .expect("paint2d");
    assert!(p2d["bins"].is_array());

    let melt = dispatch("ui.melt.frame", &json!({ "t": 1.25, "cx": 40.0, "cy": 40.0 })).expect("melt");
    assert!(melt.is_object());

    let rendered = dispatch(
        "ui.md.render",
        &json!({ "src": "# Title\n\n- [x] Done\n- [[WikiLink]]\n\n```rust\nfn main() {}\n```", "wiki": true, "obs": true }),
    )
    .expect("md render");
    let html = rendered.as_str().unwrap_or("");
    assert!(html.contains("Title"));
    assert!(html.contains("md-wikilink"));
    assert!(html.contains("md-task"));

    let split = dispatch("ui.md.split", &json!({ "src": "Para 1\n\nPara 2", "obs": true })).expect("split");
    assert!(split.as_array().is_some_and(|a| a.len() >= 2));
}

#[test]
fn orb_moves_to_music_and_settles_when_it_stops() {
    let input = |now: f64, audio: serde_json::Value, animate: bool| {
        json!({ "now": now, "x": 200.0, "y": 200.0, "scale": 1.0, "dpr": 1.0, "animate": animate, "growth": 1.0, "dotRadius": 8.0, "audio": audio })
    };
    let frame = |st: &serde_json::Value, inp: serde_json::Value| dispatch("ui.orb.frame", &json!({ "state": st, "input": inp })).expect("orb frame");
    let rest = json!({ "time": 3.1, "rotX": 0.24, "rotY": -0.32, "energy": 0.0, "pulse": 0.0, "dotChroma": 0.0, "ptr": [0.0, 0.0], "was": null, "wasIncognito": null, "last": 0.0, "stateKey": "", "style": "", "grown": "" });
    let level = |out: &serde_json::Value| -> Vec<f64> { out["draw"]["audio"].as_array().expect("drawn").iter().map(|v| v.as_f64().unwrap_or(-1.0)).collect() };

    // loud music with a beat: every envelope rises, frames come at full rate
    let mut st = frame(&rest, input(1000.0, json!(null), true))["state"].clone();
    let mut out = json!(null);
    for i in 1..=6 {
        out = frame(&st, input(1000.0 + 20.0 * f64::from(i), json!([0.9, 0.8, 0.6, 0.7, 1.0]), true));
        st = out["state"].clone();
    }
    assert!(level(&out).iter().all(|v| *v > 0.2), "{:?}", level(&out));

    // the music stops: it settles back to rest
    for i in 1..=120 {
        out = frame(&st, input(1120.0 + 50.0 * f64::from(i), json!(null), true));
        st = out["state"].clone();
    }
    assert!(level(&out).iter().all(|v| *v == 0.0), "{:?}", level(&out));

    // malformed levels never fail the frame; reduced motion keeps the orb still
    let odd = frame(&st, input(8000.0, json!(["loud", null, 2]), true));
    assert!(odd["state"].is_object());
    let still = frame(&rest, input(1000.0, json!([1.0, 1.0, 1.0, 1.0, 1.0]), false));
    assert!(level(&still).iter().all(|v| *v == 0.0));
}

#[test]
fn app_view_state_and_command_routing_dispatch() {
    let step = dispatch(
        "ui.app.state.orb_step",
        &json!({ "dt": 0.016, "solo": true, "brain": false, "stageView": "team", "orbMoving": true, "orbProgress": 0.0, "orbGrowth": 0.0, "orbSpeed": 0.0 }),
    )
    .expect("orb_step");
    assert_eq!(step["view"], "agent");
    assert_eq!(step["changed"], true);

    let bez = dispatch(
        "ui.app.state.bezier",
        &json!({ "x1": 0.77, "y1": 0.0, "x2": 0.175, "y2": 1.0, "t": 0.5 }),
    )
    .expect("bezier");
    let bv = bez.as_f64().unwrap_or(-1.0);
    assert!(bv > 0.0 && bv < 1.0);

    let send = dispatch(
        "ui.app.state.pb_send",
        &json!({ "value": "Hello world", "busy": false, "adding": false, "attachments": [], "effortIndex": 3 }),
    )
    .expect("pb_send");
    assert_eq!(send["action"], "send");
    assert_eq!(send["effort"], "Extra");

    let send_busy = dispatch(
        "ui.app.state.pb_send",
        &json!({ "value": "follow up", "busy": true, "adding": false, "attachments": [], "effortIndex": 2 }),
    )
    .expect("pb_send busy");
    assert_eq!(send_busy["action"], "note");

    let effort = dispatch("ui.app.state.pb_effort", &json!({ "index": 4 })).expect("pb_effort");
    assert_eq!(effort["label"], "Max");
    assert_eq!(effort["fill"], "100%");

    let toast = dispatch("ui.app.state.goal_toast", &json!({ "state": "complete", "round": 2 })).expect("goal_toast");
    assert!(toast.as_str().is_some_and(|s| s.contains("complete")));

    let wm = dispatch("ui.app.state.work_mode", &json!({ "mode": "subagents", "incognito": true })).expect("work_mode");
    assert_eq!(wm["active"], "agent");

    let gc = dispatch("ui.app.state.git_commit", &json!({ "ok": true, "hash": "abc1234", "message": "fix" })).expect("git_commit");
    assert_eq!(gc["ok"], true);
    assert!(gc["note"].as_str().is_some_and(|s| s.contains("abc1234")));

    let hm = dispatch(
        "ui.app.state.hm_filter",
        &json!({ "query": "rust", "items": [{ "id": "1", "title": "Rust port" }, { "id": "2", "title": "Other" }] }),
    )
    .expect("hm_filter");
    assert_eq!(hm["active"], true);
    assert_eq!(hm["ids"], json!(["1"]));

    let route = dispatch(
        "ui.app.cmd.route",
        &json!({ "text": "/help commit", "work": "subagents", "designs": [] }),
    )
    .expect("cmd route");
    assert_eq!(route["kind"], "help");
    assert_eq!(route["arg"], "commit");
}

#[test]
fn note_view_managers_news_brain_and_design_studio_dispatch() {
    let note_shell = dispatch("ui.note.shell", &json!({})).expect("note shell");
    assert!(note_shell["template"].is_string());

    let parsed = dispatch(
        "ui.note.parse",
        &json!({ "text": "# Heading\n\n- [ ] Task one\n- [x] Task two\n", "at": 2 }),
    )
    .expect("note parse");
    assert!(parsed["list"].as_array().is_some_and(|a| !a.is_empty()));

    let toggled = dispatch("ui.note.toggle_task", &json!({ "text": "- [ ] Buy milk", "nth": 0 }))
        .expect("toggle_task");
    assert_eq!(toggled, "- [x] Buy milk");

    let words = dispatch("ui.note.words_label", &json!({ "src": "one two three four" }))
        .expect("words_label");
    assert!(words.as_str().unwrap_or("").contains('4'));

    let resolved = dispatch(
        "ui.note.resolve_link",
        &json!({ "target": "Auth", "notes": [{ "path": "Decisions/Auth.md", "title": "Auth" }] }),
    )
    .expect("resolve_link");
    assert_eq!(resolved, "Decisions/Auth.md");

    let mgr_shell = dispatch("ui.mgr.shell", &json!({})).expect("mgr shell");
    assert!(mgr_shell["html"].is_string());

    let mgr_list = dispatch(
        "ui.mgr.list_html",
        &json!({
            "sections": [{ "id": "core", "title": "Core", "collapsed": false, "managerIds": ["dev"] }],
            "managers": [{ "id": "dev", "title": "Developer", "use": "Code", "sectionId": "core" }],
            "query": "dev"
        }),
    )
    .expect("mgr list_html");
    assert!(mgr_list["list_html"].is_string());

    let zoom = dispatch(
        "ui.mgr.wheel_zoom",
        &json!({ "pan": { "x": 0.0, "y": 0.0, "k": 1.0 }, "mx": 100.0, "my": 100.0, "deltaY": -120.0 }),
    )
    .expect("wheel_zoom");
    assert!(zoom["pan"]["k"].as_f64().unwrap_or(0.0) > 1.0);

    let chats_sb = dispatch(
        "ui.app.chats_sidebar",
        &json!({
            "projects": [{ "id": "p1", "name": "Zenith V2" }],
            "activeProject": "p1",
            "items": [{ "id": "c1", "title": "Build sidebar", "projectId": "p1", "updatedAt": 1_700_000_000_000u64 }],
            "matches": null,
            "closed": [],
            "chatId": "c1",
            "nowMs": 1_700_000_180_000u64
        }),
    )
    .expect("chats_sidebar");
    let sb_html = chats_sb["html"].as_str().unwrap_or("");
    assert!(sb_html.contains("Zenith V2"));
    assert!(sb_html.contains("Build sidebar"));
    assert!(sb_html.contains("3m"));

    let brain_shell = dispatch("ui.brain.shell", &json!({})).expect("brain shell");
    assert!(brain_shell["gv_html"].is_string());

    let brain_tree = dispatch(
        "ui.brain.tree_html",
        &json!({
            "projects": [{ "id": "p1", "name": "Zenith", "exists": true, "brains": [{ "id": "main", "name": "Main", "notes": 3 }] }],
            "active": "p1",
            "brain": "main",
            "closed": [],
            "seen": []
        }),
    )
    .expect("brain tree_html");
    assert!(brain_tree["html"].as_str().unwrap_or("").contains("Zenith"));

    let ds_shell = dispatch("ui.ds.shell", &json!({})).expect("ds shell");
    assert!(ds_shell["compBoard"].is_string());

    let ds_prompt = dispatch(
        "ui.ds.create_prompt",
        &json!({ "name": "Nordic", "instr": "Minimalist", "files": ["ref.png"] }),
    )
    .expect("ds create_prompt");
    assert!(ds_prompt["prompt"].as_str().unwrap_or("").contains("Nordic"));

    let panel_url = dispatch("ui.panel.github_url", &json!({ "value": "https://github.com/acme/plugin" }))
        .expect("github_url");
    assert!(panel_url.as_str().unwrap_or("").contains("github.com/acme/plugin"));

    let seg = dispatch("ui.panel.settings_seg_defaults", &json!({})).expect("seg defaults");
    assert!(seg.is_object());
}

#[test]
fn managers_note_brain_panel_and_design_studio_views_dispatch() {
    let mgr_shell = dispatch("ui.mgr.shell", &json!({})).expect("mgr shell");
    assert!(mgr_shell["html"].as_str().is_some_and(|s| !s.is_empty()));

    let mgr_zoom = dispatch(
        "ui.mgr.wheel_zoom",
        &json!({ "pan": { "x": 0, "y": 0, "k": 1 }, "mx": 200, "my": 150, "deltaY": -120 }),
    )
    .expect("mgr zoom");
    assert!(mgr_zoom["pan"]["k"].as_f64().unwrap_or(0.0) > 1.0);

    let note_shell = dispatch("ui.note.shell", &json!({})).expect("note shell");
    assert!(note_shell["template"].as_str().is_some_and(|s| !s.is_empty()));

    let toggled = dispatch("ui.note.toggle_task", &json!({ "text": "- [ ] Item", "nth": 0 })).expect("toggle_task");
    assert_eq!(toggled, "- [x] Item");

    let words = dispatch("ui.note.words_label", &json!({ "src": "one two three" })).expect("words");
    assert!(words.as_str().is_some_and(|s| s.contains('3')));

    let brain_shell = dispatch("ui.brain.shell", &json!({})).expect("brain shell");
    assert!(brain_shell["gv_html"].as_str().is_some_and(|s| !s.is_empty()));

    let ds_shell = dispatch("ui.ds.shell", &json!({})).expect("ds shell");
    assert!(ds_shell["compBoard"].as_str().is_some_and(|s| !s.is_empty()));

    let ds_prompt = dispatch(
        "ui.ds.create_prompt",
        &json!({ "name": "Nebula UI", "instr": "Clean glassmorphic kit", "files": ["tokens.css"] }),
    )
    .expect("ds create_prompt");
    assert!(ds_prompt["prompt"].as_str().is_some_and(|s| s.contains("Nebula UI")));

    let ds_list = dispatch(
        "ui.ds.mysystems_html",
        &json!({ "designs": [{ "id": "nebula", "name": "Nebula UI", "scheme": "dark" }], "editing": null }),
    )
    .expect("ds mysystems_html");
    assert!(ds_list["html"].as_str().is_some_and(|s| s.contains("Nebula UI")));

    let segs = dispatch("ui.panel.settings_seg_defaults", &json!({})).expect("seg defaults");
    assert!(segs.is_object());
}
