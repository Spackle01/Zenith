//! Built-in `WebContentsView` browser scripts, URL normalization, snapshot formatting, and key mapping.

use regex::Regex;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::LazyLock;

static SCHEME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*://").expect("scheme re"));
static HTTP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(https?|file)://").expect("http/file re"));
static LOCALHOST_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(/.*)?$").expect("localhost re")
});
static DOMAIN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$").expect("domain re"));
static HTML_EXT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\.(html?|htm|svg|xhtml)$").expect("html ext re"));

pub const FIND_BY_IDX_HELPER: &str = r#"
  const findByIdx = (idx) => {
    const attr = '[data-zen-idx="' + idx + '"]';
    const hit = document.querySelector(attr);
    if (hit) return hit;
    const walk = (root) => {
      const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          const inner = all[i].shadowRoot.querySelector(attr);
          if (inner) return inner;
          const deep = walk(all[i].shadowRoot);
          if (deep) return deep;
        }
      }
      return null;
    };
    return walk(document);
  };
  const queryDeep = (sel) => {
    const hit = document.querySelector(sel);
    if (hit) return hit;
    const walk = (root) => {
      const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) {
          const inner = all[i].shadowRoot.querySelector(sel);
          if (inner) return inner;
          const deep = walk(all[i].shadowRoot);
          if (deep) return deep;
        }
      }
      return null;
    };
    return walk(document);
  };
"#;

pub const SNAPSHOT_SCRIPT: &str = r#"(() => {
  const MAX_ITEMS = 150;
  const SEL = 'a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="combobox"],[role="searchbox"],[role="textbox"],[contenteditable="true"],[tabindex]:not([tabindex="-1"]),[onclick]';
  const roots = [];
  const collectRoots = (root) => {
    roots.push(root);
    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (let i = 0; i < all.length; i++) if (all[i].shadowRoot) collectRoots(all[i].shadowRoot);
  };
  collectRoots(document);
  for (const r of roots) {
    const prev = r.querySelectorAll ? r.querySelectorAll('[data-zen-idx]') : [];
    for (let i = 0; i < prev.length; i++) prev[i].removeAttribute('data-zen-idx');
  }
  const seen = new Set();
  const candidates = [];
  for (const r of roots) {
    const found = r.querySelectorAll ? r.querySelectorAll(SEL) : [];
    for (let i = 0; i < found.length; i++) {
      const el = found[i];
      if (!seen.has(el)) { seen.add(el); candidates.push(el); }
    }
  }
  const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
  const vh = window.innerHeight || document.documentElement.clientHeight || 800;
  for (const r of roots) {
    const extras = r.querySelectorAll ? r.querySelectorAll('div,span,li,label,article') : [];
    for (let i = 0; i < extras.length && candidates.length < MAX_ITEMS * 2; i++) {
      const el = extras[i];
      if (seen.has(el) || el.childElementCount > 4) continue;
      const cs = getComputedStyle(el);
      if (cs.cursor !== 'pointer' || cs.pointerEvents === 'none') continue;
      if (el.closest && el.closest(SEL)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12 || rect.width > vw * 0.85 || rect.height > 140) continue;
      const txt = (el.innerText || '').trim();
      if (!txt || txt.length > 90) continue;
      seen.add(el);
      candidates.push(el);
    }
  }
  const items = [];
  let idx = 0;
  for (const el of candidates) {
    if (idx >= MAX_ITEMS) break;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none' || Number(cs.opacity) === 0) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    if (el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'hidden') continue;
    const inView = rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
    idx++;
    el.setAttribute('data-zen-idx', String(idx));
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || '';
    const type = tag === 'input' ? (el.type || 'text').toLowerCase() : '';
    const rawLabel = (el.getAttribute('aria-label') || el.innerText || el.textContent || el.getAttribute('title') || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
    const placeholder = (el.getAttribute('placeholder') || '').trim();
    let val = '';
    if (tag === 'input' || tag === 'textarea') val = type === 'password' ? (el.value ? '***' : '') : String(el.value || '');
    else if (tag === 'select') { const opt = el.options && el.options[el.selectedIndex]; val = opt ? opt.text : String(el.value || ''); }
    items.push({
      index: idx, tag, ...(role ? { role } : {}), ...(type ? { type } : {}),
      ...(rawLabel ? { label: rawLabel.slice(0, 90) } : {}),
      ...(placeholder ? { placeholder: placeholder.slice(0, 60) } : {}),
      ...(val ? { value: val.slice(0, 80) } : {}),
      ...(typeof el.checked === 'boolean' && (type === 'checkbox' || type === 'radio' || role === 'checkbox' || role === 'radio' || role === 'switch') ? { checked: el.checked } : {}),
      ...(tag === 'a' && el.getAttribute('href') ? { href: String(el.getAttribute('href')).slice(0, 120) } : {}),
      inView,
      box: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
    });
  }
  const docEl = document.scrollingElement || document.documentElement || document.body;
  const rawText = (document.body ? document.body.innerText || '' : '').replace(/\n{3,}/g, '\n\n').trim();
  return {
    url: location.href, title: document.title || '',
    scroll: { x: Math.round(window.scrollX || 0), y: Math.round(window.scrollY || 0), w: Math.round((docEl && docEl.scrollWidth) || vw), h: Math.round((docEl && docEl.scrollHeight) || vh), vw, vh },
    elements: items, text: rawText,
  };
})()"#;

fn clip_text(s: &str, n: usize) -> String {
    let normalized = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.chars().count() <= n {
        normalized
    } else {
        let head: String = normalized.chars().take(n.saturating_sub(1)).collect();
        format!("{head}\u{2026}")
    }
}

/// True when `raw` targets localhost, loopback, `file://`, or relative workspace files.
pub fn is_local_target(raw: &str) -> bool {
    let s = raw.trim();
    if s.is_empty()
        || !SCHEME_RE.is_match(s)
        || (s.len() >= 7 && s[..7].eq_ignore_ascii_case("file://"))
    {
        return true;
    }
    let after = s.split_once("://").map_or("", |x| x.1);
    let authority = after.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port
            .trim_start_matches('[')
            .split(']')
            .next()
            .unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    }
    .to_ascii_lowercase();
    host == "localhost" || host == "127.0.0.1" || host == "::1" || host.ends_with(".localhost")
}

fn format_element_line(el: &Value, detailed: bool) -> String {
    let tag = el.get("tag").and_then(Value::as_str).unwrap_or("");
    let mut attrs = Vec::new();
    if let Some(r) = el.get("role").and_then(Value::as_str).filter(|r| *r != tag) {
        attrs.push(format!("role={r}"));
    }
    if let Some(t) = el
        .get("type")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        attrs.push(format!("type={t}"));
    }
    if detailed
        && let Some(ph) = el
            .get("placeholder")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    {
        attrs.push(format!("placeholder=\"{ph}\""));
    }
    if let Some(v) = el
        .get("value")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        attrs.push(format!("value=\"{v}\""));
    }
    if detailed && let Some(chk) = el.get("checked").and_then(Value::as_bool) {
        attrs.push(if chk { "checked" } else { "unchecked" }.to_string());
    }
    if detailed
        && let Some(href) = el
            .get("href")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    {
        attrs.push(format!("href=\"{href}\""));
    }
    if el.get("inView").and_then(Value::as_bool) != Some(true) {
        attrs.push("offscreen".to_string());
    }
    let idx = el.get("index").and_then(Value::as_u64).unwrap_or(0);
    let lbl = el
        .get("label")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map_or_else(String::new, |s| format!(" \"{s}\""));
    let attr_line = if attrs.is_empty() {
        String::new()
    } else {
        format!(" {}", attrs.join(" "))
    };
    format!("[{idx}] <{tag}{attr_line}>{lbl}")
}

/// Format an interactive DOM snapshot into compact readable lines for agents.
pub fn format_snapshot(snap: &Value) -> Value {
    if snap.is_null() || snap.get("error").is_some() {
        return snap.clone();
    }
    let tab_id = snap.get("tabId").and_then(Value::as_str).unwrap_or("");
    let title = snap
        .get("title")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("(untitled)");
    let url = snap.get("url").and_then(Value::as_str).unwrap_or("");
    let mut lines = vec![format!("Tab: {tab_id} | Title: {title} | URL: {url}")];

    if let Some(sc) = snap.get("scroll").and_then(Value::as_object) {
        let g = |k: &str| sc.get(k).and_then(Value::as_i64).unwrap_or(0);
        lines.push(format!(
            "Scroll: ({}, {}) of {}x{} (viewport {}x{})",
            g("x"),
            g("y"),
            g("w"),
            g("h"),
            g("vw"),
            g("vh")
        ));
    }
    if let Some(tabs) = snap.get("tabs").and_then(Value::as_array)
        && tabs.len() > 1
    {
        let parts: Vec<String> = tabs
            .iter()
            .map(|t| {
                let id = t.get("id").and_then(Value::as_str).unwrap_or("");
                let tt = t.get("title").and_then(Value::as_str).unwrap_or("");
                let star = if id == tab_id { "*" } else { "" };
                format!("{star}{id} \"{}\"", clip_text(tt, 28))
            })
            .collect();
        lines.push(format!("Tabs: {}", parts.join(", ")));
    }
    if let Some(elems) = snap.get("interactive").and_then(Value::as_array)
        && !elems.is_empty()
    {
        lines.push(String::new());
        lines.push(format!("Interactive elements ({}):", elems.len()));
        for el in elems {
            lines.push(format_element_line(el, true));
        }
    } else {
        lines.push("\nInteractive elements: (none visible)".to_string());
    }
    if let Some(text) = snap
        .get("text")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        lines.push(String::new());
        lines.push("Page text:".to_string());
        lines.push(text.to_string());
        if let Some(off) = snap.get("moreTextAtOffset").and_then(Value::as_u64) {
            let tot = snap
                .get("totalTextLength")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            lines.push(format!("[... more text at offset {off} of {tot}]"));
        }
    }
    if let Some(errs) = snap.get("errors").and_then(Value::as_array)
        && !errs.is_empty()
    {
        lines.push(String::new());
        lines.push("Console / load errors:".to_string());
        for err in errs {
            lines.push(format!("- {}", err.as_str().unwrap_or("")));
        }
    }
    Value::String(lines.join("\n"))
}

/// Format compact element preview lines after click/type/scroll.
pub fn quick_elements_lines(elements: &[Value]) -> Vec<String> {
    elements
        .iter()
        .take(60)
        .map(|el| format_element_line(el, false))
        .collect()
}

/// Compute human-friendly browser tab title when raw title is missing or a raw file URL.
pub fn clean_title(raw_title: &str, display_url: &str, is_newtab: bool) -> String {
    if is_newtab {
        return "New Tab".to_string();
    }
    let t = raw_title.trim();
    if !t.is_empty()
        && t != display_url
        && !(t.len() >= 7 && t[..7].eq_ignore_ascii_case("file://"))
    {
        return t.to_string();
    }
    if display_url.is_empty() {
        return "Untitled".to_string();
    }
    if display_url.len() >= 7 && display_url[..7].eq_ignore_ascii_case("file://") {
        let clean = display_url.split(['?', '#']).next().unwrap_or("");
        if let Some(name) = Path::new(clean).file_name().and_then(|s| s.to_str())
            && !name.is_empty()
        {
            return name.to_string();
        }
    }
    if let Some(after) = display_url.split_once("://").map(|x| x.1) {
        let host = after.split('/').next().unwrap_or("");
        let rest = &after[host.len()..];
        let clean_host = host
            .strip_prefix("www.")
            .or_else(|| host.strip_prefix("WWW."))
            .unwrap_or(host);
        let path_part = if rest.is_empty() || rest == "/" {
            ""
        } else {
            rest
        };
        return format!("{clean_host}{path_part}");
    }
    display_url.to_string()
}

/// Classify raw URL/search bar or tool input before Node checks local file access.
pub fn classify_input(raw_url: &str, raw_path: &str) -> Value {
    let p = raw_path.trim();
    let u = raw_url.trim();
    if p.is_empty()
        && (u.is_empty()
            || u == "__zenith_newtab__"
            || u == "zenith://newtab"
            || u == "about:newtab")
    {
        return json!({ "kind": "newtab" });
    }
    let candidate = if p.is_empty() { u } else { p };
    if HTTP_RE.is_match(candidate) {
        return json!({ "kind": "url", "url": candidate, "isFile": candidate.len() >= 7 && candidate[..7].eq_ignore_ascii_case("file://") });
    }
    if LOCALHOST_RE.is_match(candidate) {
        return json!({ "kind": "direct", "url": format!("http://{candidate}") });
    }
    let base_no_q = candidate.split(['?', '#']).next().unwrap_or("").trim();
    let suffix = &candidate[base_no_q.len()..];
    if !p.is_empty() || Path::new(candidate).is_absolute() || HTML_EXT_RE.is_match(base_no_q) {
        return json!({ "kind": "file_candidate", "base": base_no_q, "suffix": suffix, "explicitPath": !p.is_empty() });
    }
    if !candidate.chars().any(char::is_whitespace) && DOMAIN_RE.is_match(candidate) {
        return json!({ "kind": "direct", "url": format!("https://{candidate}") });
    }
    json!({ "kind": "search", "query": candidate })
}

/// Normalize Electron `sendInputEvent` key code & modifiers from combo string (e.g. `"Control+A"`).
pub fn parse_key_combo(raw: &str, extra_mods: &[String]) -> Value {
    let parts: Vec<&str> = raw
        .split('+')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() {
        return json!({ "error": "Key name is required." });
    }
    let main_key = parts[parts.len() - 1];
    let mut mods = Vec::new();
    let push_mod = |m: &str, dst: &mut Vec<String>| match m.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => dst.push("control".to_string()),
        "alt" => dst.push("alt".to_string()),
        "shift" => dst.push("shift".to_string()),
        "meta" | "cmd" | "command" => dst.push("meta".to_string()),
        _ => {}
    };
    for m in extra_mods {
        push_mod(m, &mut mods);
    }
    for &p in &parts[..parts.len() - 1] {
        push_mod(p, &mut mods);
    }
    let key_code = match main_key.to_ascii_lowercase().as_str() {
        "enter" | "return" => "Return",
        "esc" | "escape" => "Escape",
        "space" | " " => "Space",
        "tab" => "Tab",
        "backspace" => "Backspace",
        "delete" => "Delete",
        "arrowup" | "up" => "Up",
        "arrowdown" | "down" => "Down",
        "arrowleft" | "left" => "Left",
        "arrowright" | "right" => "Right",
        "home" => "Home",
        "end" => "End",
        "pageup" => "PageUp",
        "pagedown" => "PageDown",
        _ => main_key,
    };
    json!({ "keyCode": key_code, "modifiers": mods })
}

fn idx_target_js(idx: Option<i64>, sel: Option<&str>, fallback: &str) -> String {
    if let Some(i) = idx {
        format!("findByIdx({i})")
    } else if let Some(s) = sel.filter(|s| !s.is_empty()) {
        format!(
            "queryDeep({})",
            serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
        )
    } else {
        fallback.to_string()
    }
}

#[must_use]
pub fn wait_for_script(needle: &str) -> String {
    let q = serde_json::to_string(needle).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        "(() => {{\n{FIND_BY_IDX_HELPER}\nconst q = {q};\ntry {{ if (queryDeep(q)) return true; }} catch (e) {{}}\nreturn (document.body ? document.body.innerText || '' : '').toLowerCase().includes(q.toLowerCase());\n}})()"
    )
}

#[must_use]
pub fn locate_scroll_script(idx: Option<i64>, sel: Option<&str>) -> String {
    let pick = idx_target_js(idx, sel, "null");
    let err = if idx.is_some() {
        format!(
            "'Element [{}] not found. Call browser_snapshot first.'",
            idx.unwrap_or(0)
        )
    } else {
        "'Element matching selector not found.'".to_string()
    };
    format!(
        "(() => {{\n{FIND_BY_IDX_HELPER}\nconst el = {pick};\nif (!el) return {{ error: {err} }};\nconst r0 = el.getBoundingClientRect();\nif (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {{\nel.scrollIntoView({{ block: 'center', inline: 'center', behavior: 'instant' }});\n}}\nconst r = el.getBoundingClientRect();\nconst vw = window.innerWidth || 1, vh = window.innerHeight || 1;\nconst x = Math.max(1, Math.min(vw - 2, Math.round(r.left + r.width / 2)));\nconst y = Math.max(1, Math.min(vh - 2, Math.round(r.top + r.height / 2)));\nreturn {{ ok: true, x, y, tag: el.tagName.toLowerCase(), label: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 60) }};\n}})()"
    )
}

#[must_use]
pub fn clear_input_script(idx: Option<i64>, sel: Option<&str>, clear: bool) -> String {
    let pick = idx_target_js(idx, sel, "document.activeElement");
    let clr = if clear {
        "if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') { const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; const d = Object.getOwnPropertyDescriptor(proto, 'value'); if (d && d.set) d.set.call(el, ''); else el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } else if (el.isContentEditable) { el.textContent = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }\n"
    } else {
        ""
    };
    format!(
        "(() => {{\n{FIND_BY_IDX_HELPER}\nconst el = {pick};\nif (!el) return {{ error: 'Target input element not found.' }};\nel.focus();\n{clr}return {{ ok: true, tag: el.tagName.toLowerCase() }};\n}})()"
    )
}

#[must_use]
pub fn scroll_script(idx: Option<i64>, dir: &str, amount: i64) -> String {
    let amt = amount.clamp(40, 5000);
    let body = if let Some(i) = idx {
        format!(
            "const el = findByIdx({i});\nif (!el) return {{ error: 'Element [{i}] not found.' }};\nel.scrollIntoView({{ block: 'center', inline: 'center', behavior: 'instant' }});\n"
        )
    } else {
        let step = match dir.to_ascii_lowercase().as_str() {
            "top" => "window.scrollTo(0, 0);".to_string(),
            "bottom" => "window.scrollTo(0, (document.scrollingElement || document.documentElement).scrollHeight);".to_string(),
            "up" => format!("window.scrollBy(0, -{amt});"),
            "left" => format!("window.scrollBy(-{amt}, 0);"),
            "right" => format!("window.scrollBy({amt}, 0);"),
            _ => format!("window.scrollBy(0, {amt});"),
        };
        format!("{step}\n")
    };
    format!(
        "(() => {{\n{FIND_BY_IDX_HELPER}\n{body}const docEl = document.scrollingElement || document.documentElement;\nreturn {{ ok: true, scrollX: Math.round(window.scrollX), scrollY: Math.round(window.scrollY), maxY: Math.round(Math.max(0, (docEl ? docEl.scrollHeight : 0) - window.innerHeight)) }};\n}})()"
    )
}

#[must_use]
pub fn select_option_script(
    idx: Option<i64>,
    sel: Option<&str>,
    want_val: Option<&str>,
    want_lbl: Option<&str>,
) -> String {
    let pick = idx_target_js(idx, sel, "null");
    let v_js = want_val.map_or_else(
        || "null".to_string(),
        |v| serde_json::to_string(v).unwrap_or_else(|_| "null".to_string()),
    );
    let l_js = want_lbl.map_or_else(
        || "null".to_string(),
        |l| serde_json::to_string(l).unwrap_or_else(|_| "null".to_string()),
    );
    format!(
        "(() => {{\n{FIND_BY_IDX_HELPER}\nconst el = {pick};\nif (!el || el.tagName !== 'SELECT') return {{ error: 'Select element not found.' }};\nconst wantVal = {v_js};\nconst wantLbl = {l_js};\nconst opt = [...el.options].find((o) => (wantVal != null && o.value === wantVal) || (wantLbl != null && o.text.trim().toLowerCase() === wantLbl.trim().toLowerCase()));\nif (!opt) return {{ error: 'Matching option not found.' }};\nel.value = opt.value;\nel.dispatchEvent(new Event('input', {{ bubbles: true }}));\nel.dispatchEvent(new Event('change', {{ bubbles: true }}));\nreturn {{ ok: true, value: el.value, label: opt.text }};\n}})()"
    )
}

#[must_use]
pub fn eval_wrap_script(expr: &str) -> String {
    format!(
        "(async () => {{ const __r = await (async () => {{ try {{ return ({expr}); }} catch (e) {{ return await (async () => {{ {expr} }})(); }} }})(); return __r === undefined ? null : __r; }})()"
    )
}

#[must_use]
pub fn theme_script(theme: &str) -> String {
    let t = if theme == "light" { "light" } else { "dark" };
    format!("document.documentElement.setAttribute('data-theme', \"{t}\")")
}

#[must_use]
pub fn clamp_bounds(rect: &Value) -> Value {
    let clamp = |k: &str| {
        rect.get(k)
            .and_then(Value::as_f64)
            .filter(|n| n.is_finite())
            .map_or(0, |n| {
                #[allow(clippy::cast_possible_truncation)]
                {
                    (n.max(0.0)) as i64
                }
            })
    };
    json!({
        "x": clamp("x"),
        "y": clamp("y"),
        "width": clamp("width"),
        "height": clamp("height"),
    })
}

fn field_str<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

/// Build the tab strip payload from browser host metadata.
pub fn browser_state(input: &Value) -> Value {
    let tabs: Vec<_> = input["tabs"].as_array().into_iter().flatten().map(|tab| {
        let newtab = tab["newtab"].as_bool().unwrap_or_default();
        let url = if newtab { "" } else { field_str(tab, "url") };
        json!({
            "id": tab["id"],
            "title": clean_title(field_str(tab, "title"), url, newtab),
            "url": url,
            "loading": tab["loading"].as_bool().unwrap_or_default(),
            "canGoBack": tab["canGoBack"].as_bool().unwrap_or_default(),
            "canGoForward": tab["canGoForward"].as_bool().unwrap_or_default(),
            "favicon": field_str(tab, "favicon"),
        })
    }).collect();
    json!({ "open": input["open"], "activeId": input["activeId"], "aiActive": input["aiActive"], "tabs": tabs })
}

/// Build the browser tool snapshot, including text pagination and recent errors.
pub fn snapshot_payload(input: &Value, offset: usize, max_chars: usize) -> Value {
    let data = &input["data"];
    let tab = &input["tab"];
    let mut payload = slice_snapshot_text(field_str(data, "text"), offset, max_chars);
    if payload["moreTextAtOffset"].is_null()
        && let Some(fields) = payload.as_object_mut()
    {
        fields.remove("totalTextLength");
    }
    payload["ok"] = json!(true);
    payload["tabId"] = tab["id"].clone();
    payload["url"] = data["url"].clone();
    payload["title"] = data["title"].clone();
    payload["loading"] = tab["loading"].clone();
    payload["scroll"] = data["scroll"].clone();
    payload["tabs"] = browser_state(&input["state"])["tabs"].take();
    payload["interactiveCount"] = json!(data["elements"].as_array().map_or(0, Vec::len));
    payload["interactive"] = data["elements"].clone();
    if let Some(errors) = tab["errors"].as_array().filter(|errors| !errors.is_empty()) {
        payload["errors"] = json!(&errors[errors.len().saturating_sub(10)..]);
    }
    payload
}

#[must_use]
pub fn slice_snapshot_text(full_text: &str, offset: usize, max_chars: usize) -> Value {
    let max_c = max_chars.clamp(500, 24_000);
    let chars: Vec<char> = full_text.chars().collect();
    let total = chars.len();
    let start = offset.min(total);
    let end = (start + max_c).min(total);
    let text: String = chars[start..end].iter().collect();
    let mut out = json!({
        "text": text,
        "totalTextLength": total,
    });
    if end < total {
        out["moreTextAtOffset"] = json!(end);
    }
    out
}

/// Maximum tabs kept open per browser controller session.
pub const MAX_TABS: usize = 16;
/// Maximum errors retained per tab.
pub const MAX_TAB_ERRORS: usize = 30;

/// Navigation history availability for a browser tab.
#[derive(Debug, Clone, Copy, Default)]
pub struct NavFlags {
    pub can_go_back: bool,
    pub can_go_forward: bool,
}

/// Metadata for a single browser tab tracked in Rust.
#[derive(Debug, Clone)]
pub struct BrowserTab {
    pub id: String,
    pub url: String,
    pub newtab: bool,
    pub title: String,
    pub loading: bool,
    pub nav: NavFlags,
    pub favicon: String,
    pub errors: Vec<String>,
}

/// Stateful browser tab-strip and bounds manager for one `createBrowserController` instance.
#[derive(Debug, Default)]
pub struct BrowserSession {
    pub open: bool,
    pub active_id: String,
    pub seq: u64,
    pub ai_depth: usize,
    pub bounds: (i64, i64, i64, i64),
    pub tabs: Vec<BrowserTab>,
}

impl BrowserSession {
    #[must_use]
    pub fn find_tab(&self, tab_id: Option<&str>) -> Option<&BrowserTab> {
        if let Some(id) = tab_id.filter(|s| !s.is_empty()) {
            self.tabs.iter().find(|t| t.id == id)
        } else {
            self.tabs
                .iter()
                .find(|t| t.id == self.active_id)
                .or_else(|| self.tabs.first())
        }
    }

    fn find_tab_mut(&mut self, tab_id: Option<&str>) -> Option<&mut BrowserTab> {
        let target = tab_id
            .filter(|s| !s.is_empty())
            .map(String::from)
            .or_else(|| {
                if self.active_id.is_empty() {
                    self.tabs.first().map(|t| t.id.clone())
                } else {
                    Some(self.active_id.clone())
                }
            })?;
        self.tabs.iter_mut().find(|t| t.id == target)
    }

    #[must_use]
    pub fn state_json(&self) -> Value {
        let tabs: Vec<Value> = self
            .tabs
            .iter()
            .map(|t| {
                let url = if t.newtab { "" } else { t.url.as_str() };
                json!({
                    "id": t.id,
                    "title": clean_title(&t.title, url, t.newtab),
                    "url": url,
                    "loading": t.loading,
                    "canGoBack": t.nav.can_go_back,
                    "canGoForward": t.nav.can_go_forward,
                    "favicon": t.favicon,
                })
            })
            .collect();
        json!({
            "open": self.open,
            "activeId": self.active_id,
            "aiActive": self.ai_depth > 0,
            "tabs": tabs,
        })
    }

    pub fn create_tab(&mut self, url: &str, newtab: bool) -> Value {
        self.seq += 1;
        let id = format!("tab-{}", self.seq);
        self.tabs.push(BrowserTab {
            id: id.clone(),
            url: url.to_string(),
            newtab,
            title: if newtab { "New Tab".to_string() } else { String::new() },
            loading: true,
            nav: NavFlags::default(),
            favicon: String::new(),
            errors: Vec::new(),
        });
        let evicted = if self.tabs.len() > MAX_TABS {
            let drop_id = self
                .tabs
                .iter()
                .find(|t| t.id != id && t.id != self.active_id)
                .or_else(|| self.tabs.first())
                .map(|t| t.id.clone());
            if let Some(ref did) = drop_id {
                self.destroy_tab(did);
            }
            drop_id
        } else {
            None
        };
        json!({ "id": id, "evicted": evicted })
    }

    pub fn destroy_tab(&mut self, tab_id: &str) -> Value {
        let Some(idx) = self.tabs.iter().position(|t| t.id == tab_id) else {
            return json!({ "ok": false, "open": self.open, "remaining": self.tabs.len() });
        };
        let removed = self.tabs.remove(idx);
        if self.active_id == removed.id {
            let fallback = if self.tabs.is_empty() {
                String::new()
            } else {
                self.tabs[idx.min(self.tabs.len() - 1)].id.clone()
            };
            self.active_id = fallback;
        }
        if self.tabs.is_empty() {
            self.open = false;
            self.bounds = (0, 0, 0, 0);
        }
        json!({
            "ok": true,
            "removedId": removed.id,
            "open": self.open,
            "activeId": self.active_id,
            "remaining": self.tabs.len(),
        })
    }

    pub fn close_all(&mut self) -> Value {
        let ids: Vec<String> = self.tabs.iter().map(|t| t.id.clone()).collect();
        self.tabs.clear();
        self.active_id.clear();
        self.open = false;
        self.bounds = (0, 0, 0, 0);
        json!({ "ok": true, "open": false, "remaining": 0, "removedIds": ids })
    }

    pub fn switch_tab(&mut self, tab_id: &str) -> Value {
        let Some(tab) = self.find_tab(Some(tab_id)).cloned() else {
            return json!({ "error": format!("Tab not found: {tab_id}") });
        };
        self.active_id.clone_from(&tab.id);
        self.open = true;
        let url = if tab.newtab { "" } else { tab.url.as_str() };
        json!({ "ok": true, "tabId": tab.id, "url": url, "title": tab.title })
    }

    pub fn update_tab(&mut self, tab_id: &str, p: &Value) -> Value {
        let Some(tab) = self.find_tab_mut(Some(tab_id)) else {
            return json!({ "ok": false });
        };
        if let Some(u) = p.get("url").and_then(Value::as_str) {
            tab.url = u.to_string();
        }
        if let Some(nt) = p.get("newtab").and_then(Value::as_bool) {
            tab.newtab = nt;
        }
        if let Some(title) = p.get("title").and_then(Value::as_str) {
            tab.title = title.chars().take(120).collect();
        }
        if let Some(loading) = p.get("loading").and_then(Value::as_bool) {
            tab.loading = loading;
        }
        if let Some(b) = p.get("canGoBack").and_then(Value::as_bool) {
            tab.nav.can_go_back = b;
        }
        if let Some(f) = p.get("canGoForward").and_then(Value::as_bool) {
            tab.nav.can_go_forward = f;
        }
        if let Some(fav) = p.get("favicon").and_then(Value::as_str) {
            tab.favicon = fav.to_string();
        }
        if p.get("clearErrors").and_then(Value::as_bool) == Some(true) {
            tab.errors.clear();
        }
        if let Some(err) = p.get("pushError").and_then(Value::as_str) {
            tab.errors.push(err.chars().take(300).collect());
            if tab.errors.len() > MAX_TAB_ERRORS {
                tab.errors.remove(0);
            }
        }
        json!({ "ok": true })
    }

    pub fn set_bounds(&mut self, rect: &Value) -> Value {
        let clamped = clamp_bounds(rect);
        self.bounds = (
            clamped["x"].as_i64().unwrap_or(0),
            clamped["y"].as_i64().unwrap_or(0),
            clamped["width"].as_i64().unwrap_or(0),
            clamped["height"].as_i64().unwrap_or(0),
        );
        clamped
    }

    pub fn set_open(&mut self, open: bool) -> Value {
        self.open = open;
        if !open {
            self.bounds = (0, 0, 0, 0);
        }
        self.state_json()
    }

    pub fn ai_delta(&mut self, delta: i32) -> Value {
        if delta > 0 {
            self.ai_depth += usize::try_from(delta).unwrap_or(0);
        } else {
            self.ai_depth = self
                .ai_depth
                .saturating_sub(usize::try_from(delta.unsigned_abs()).unwrap_or(0));
        }
        json!({ "aiDepth": self.ai_depth, "aiActive": self.ai_depth > 0 })
    }

    #[must_use]
    pub fn tab_info(&self, tab_id: Option<&str>) -> Value {
        let Some(t) = self.find_tab(tab_id) else {
            return Value::Null;
        };
        let url = if t.newtab { "" } else { t.url.as_str() };
        let recent_errors: Vec<&str> = t
            .errors
            .iter()
            .skip(t.errors.len().saturating_sub(5))
            .map(String::as_str)
            .collect();
        json!({
            "id": t.id,
            "url": url,
            "rawUrl": t.url,
            "newtab": t.newtab,
            "title": t.title,
            "cleanTitle": clean_title(&t.title, url, t.newtab),
            "loading": t.loading,
            "errors": t.errors,
            "recentErrors": recent_errors,
            "open": self.open,
            "activeId": self.active_id,
            "bounds": { "x": self.bounds.0, "y": self.bounds.1, "width": self.bounds.2, "height": self.bounds.3 },
        })
    }

    /// Dispatch a `tools.browser.session.*` op against this session.
    pub fn dispatch(&mut self, op: &str, p: &Value) -> Result<Value, String> {
        match op {
            "tools.browser.session.state" => Ok(self.state_json()),
            "tools.browser.session.create_tab" => {
                let url = field_str(p, "url");
                let newtab = p.get("newtab").and_then(Value::as_bool).unwrap_or(false);
                let activate = p.get("activate").and_then(Value::as_bool).unwrap_or(false);
                let res = self.create_tab(url, newtab);
                if activate && let Some(id) = res["id"].as_str() {
                    self.active_id = id.to_string();
                }
                Ok(res)
            }
            "tools.browser.session.destroy_tab" => Ok(self.destroy_tab(field_str(p, "tabId"))),
            "tools.browser.session.close_all" => Ok(self.close_all()),
            "tools.browser.session.switch_tab" => Ok(self.switch_tab(field_str(p, "tabId"))),
            "tools.browser.session.set_active" => {
                self.active_id = field_str(p, "tabId").to_string();
                Ok(json!({ "ok": true, "activeId": self.active_id }))
            }
            "tools.browser.session.update_tab" => Ok(self.update_tab(field_str(p, "tabId"), p)),
            "tools.browser.session.set_bounds" => Ok(self.set_bounds(p)),
            "tools.browser.session.set_open" => {
                let open = p.get("open").and_then(Value::as_bool).unwrap_or(false);
                Ok(self.set_open(open))
            }
            "tools.browser.session.ai_delta" => {
                let delta = i32::try_from(p.get("delta").and_then(Value::as_i64).unwrap_or(0))
                    .unwrap_or(0);
                Ok(self.ai_delta(delta))
            }
            "tools.browser.session.tab_info" => {
                Ok(self.tab_info(p.get("tabId").and_then(Value::as_str)))
            }
            "tools.browser.session.snapshot_payload" => {
                let tab_id = p.get("tabId").and_then(Value::as_str);
                let Some(t) = self.find_tab(tab_id).cloned() else {
                    return Ok(json!({ "error": "No browser tab is open." }));
                };
                let offset = usize::try_from(p.get("offset").and_then(Value::as_u64).unwrap_or(0))
                    .unwrap_or(0);
                let max_chars =
                    usize::try_from(p.get("maxChars").and_then(Value::as_u64).unwrap_or(6000))
                        .unwrap_or(6000);
                let state = self.state_json();
                let payload_in = json!({
                    "data": p["data"],
                    "state": {
                        "open": self.open,
                        "activeId": self.active_id,
                        "aiActive": self.ai_depth > 0,
                        "tabs": self.tabs.iter().map(|tb| json!({
                            "id": tb.id, "url": tb.url, "newtab": tb.newtab, "title": tb.title,
                            "loading": tb.loading, "canGoBack": tb.nav.can_go_back, "canGoForward": tb.nav.can_go_forward, "favicon": tb.favicon
                        })).collect::<Vec<_>>(),
                    },
                    "tab": { "id": t.id, "loading": t.loading, "errors": t.errors },
                });
                let _ = state;
                Ok(snapshot_payload(&payload_in, offset, max_chars))
            }
            _ => Err(format!("Unknown browser session op: {op}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_session_lifecycle() {
        let mut s = BrowserSession::default();
        let c1 = s.create_tab("https://example.com", false);
        let id1 = c1["id"].as_str().expect("tab id").to_string();
        s.active_id = id1.clone();
        s.set_open(true);
        s.update_tab(&id1, &json!({ "title": "Example", "loading": false, "pushError": "warn1" }));
        assert_eq!(s.state_json()["tabs"].as_array().map(Vec::len), Some(1));
        assert_eq!(s.tab_info(Some(&id1))["cleanTitle"], json!("Example"));
        let rm = s.destroy_tab(&id1);
        assert_eq!(rm["ok"], json!(true));
        assert_eq!(rm["remaining"], json!(0));
        assert!(!s.open);
    }
}
