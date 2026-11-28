//! Image MIME sniffing, message content part formatting/budgeting, and vision capability
//! heuristics matching `app/vision.cjs`.

use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

pub const MAX_SIDE: usize = 1568;
pub const IMAGE_CHARS: usize = 6000;

static YES_MODEL_1: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[^a-z])(vl|vision|visual|omni|pixtral|llava|molmo|internvl|qvq|paligemma|smolvlm)(?:[^a-z]|$)")
        .expect("yes model 1")
});
static YES_MODEL_2: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)claude|gemini|gemma-?3|grok-?[2-9]|gpt-?4o|gpt-?4\.[15]|gpt-?4-turbo|gpt-?[5-9]|chatgpt|(?:^|[^a-z])o[134](?:[^a-z0-9]|$)|llama-?4|mistral-(?:medium|large|small-3)|nova-(?:pro|lite|premier)")
        .expect("yes model 2")
});
static NO_MODEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)deepseek|gpt-oss|codestral|devstral|coder|minimax|llama-?3(?:\.[123])?(?:-|$)|(?:^|[^a-z])r1(?:[^a-z0-9]|$)|sonar|phi-?[34]|command-?r|jamba|embed|whisper|tts")
        .expect("no model")
});
static REFUSAL_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    vec![
        Regex::new(r"(?i)^\W*(?:i(?:'m| am)\s+(?:sorry|unable|not able|afraid)|sorry\b|(?:i\s+)?apologi[sz]e|unfortunately)").expect("r1"),
        Regex::new(r"(?i)^\W*i\s+(?:can(?:no|')t|won't|will not|am not going to|'m not going to)\s+(?:help|assist|describe|provide|view|see|comply|process|continue|do that|fulfil|support|engage|look)").expect("r2"),
        Regex::new(r"(?i)\b(?:violates?|against)\s+(?:my|our|the)\s+(?:guidelines|polic(?:y|ies)|content|terms)").expect("r3"),
        Regex::new(r"(?i)\b(?:can(?:no|')t|unable to|not able to)\s+(?:assist|help)\s+with\s+(?:that|this|the request|describing)").expect("r4"),
        Regex::new(r"(?i)\b(?:no|didn't receive any|did not receive any|don't see any|do not see any)\s+(?:image|picture|photo|attachment)s?\s+(?:was|were|has been|have been|is|are|attached|provided|included|in)").expect("r5"),
        Regex::new(r"(?i)\b(?:can(?:no|')t|unable to|not able to|don't have the ability to|do not have the ability to)\s+(?:view|see|access|open)\s+(?:the |this |that |any )?(?:image|picture|file|photo)").expect("r6"),
    ]
});

/// Return MIME type for supported image filename extensions, or `""`.
pub fn mime_for_name(name: &str) -> &'static str {
    let ext = std::path::Path::new(name.trim())
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => "",
    }
}

/// Sniff MIME type from raw magic header bytes cleanly without panics.
pub fn sniff_bytes(buf: &[u8]) -> &'static str {
    if buf.len() < 12 {
        return "";
    }
    if buf[0] == 0x89 && buf[1] == 0x50 && buf[2] == 0x4e && buf[3] == 0x47 {
        return "image/png";
    }
    if buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff {
        return "image/jpeg";
    }
    if buf.starts_with(b"GIF8") {
        return "image/gif";
    }
    if buf.starts_with(b"RIFF") && &buf[8..12] == b"WEBP" {
        return "image/webp";
    }
    if buf[0] == 0x42 && buf[1] == 0x4d {
        return "image/bmp";
    }
    if &buf[4..12] == b"ftypavif" || &buf[4..12] == b"ftypavis" {
        return "image/avif";
    }
    if buf[0] == 0 && buf[1] == 0 && buf[2] == 1 && buf[3] == 0 {
        return "image/x-icon";
    }
    let head_len = buf.len().min(4096);
    let head = String::from_utf8_lossy(&buf[..head_len]).to_ascii_lowercase();
    if head.contains("<svg ") || head.contains("<svg>") {
        return "image/svg+xml";
    }
    ""
}

fn is_image_part(p: &Value) -> bool {
    p.as_object()
        .is_some_and(|o| o.get("type").and_then(Value::as_str) == Some("image_url"))
}

/// Flatten string or multipart content to plain text.
pub fn plain_content(content: &Value) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    let Some(arr) = content.as_array() else {
        return String::new();
    };
    arr.iter()
        .filter_map(|p| {
            let obj = p.as_object()?;
            if obj.get("type").and_then(Value::as_str) == Some("text") {
                Some(
                    obj.get("text")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                )
            } else {
                None
            }
        })
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Build OpenAI-style multimodal content array naming each picture before its data URL.
pub fn compose_parts(text: &str, images: &[Value]) -> Vec<Value> {
    let mut parts = vec![json!({ "type": "text", "text": text })];
    for img in images {
        let name = img["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("picture");
        let w = img["width"].as_u64().unwrap_or(0);
        let h = img["height"].as_u64().unwrap_or(0);
        let dims = if w > 0 {
            format!(", {w}×{h}")
        } else {
            String::new()
        };
        let mt = img["mediaType"].as_str().unwrap_or("image/png");
        let data = img["data"].as_str().unwrap_or("");
        parts.push(json!({ "type": "text", "text": format!("[image: {name}{dims}]") }));
        parts.push(json!({ "type": "image_url", "image_url": { "url": format!("data:{mt};base64,{data}") } }));
    }
    parts
}

/// Estimate content budget characters (each picture counts as `IMAGE_CHARS`).
pub fn content_size(content: &Value) -> usize {
    if let Some(s) = content.as_str() {
        return s.chars().count();
    }
    let Some(arr) = content.as_array() else {
        return 0;
    };
    arr.iter()
        .map(|p| {
            if is_image_part(p) {
                IMAGE_CHARS
            } else if let Some(t) = p.get("text").and_then(Value::as_str) {
                t.chars().count()
            } else {
                0
            }
        })
        .sum()
}

/// Replace multimodal content parts with text parts + optional explanation when blinding images.
pub fn strip_images(content: &Value, why: &str) -> Value {
    let Some(arr) = content.as_array() else {
        return content.clone();
    };
    let texts: Vec<&str> = arr
        .iter()
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|p| p.get("text").and_then(Value::as_str))
        .collect();
    let joined = texts.join("\n");
    if why.is_empty() {
        json!(joined)
    } else {
        json!(format!("{joined}\n{why}"))
    }
}

/// Guess vision capability (`"yes"`, `"no"`, `"maybe"`) from model ID.
pub fn guess_vision(id: &str) -> &'static str {
    if YES_MODEL_1.is_match(id) || YES_MODEL_2.is_match(id) {
        return "yes";
    }
    if NO_MODEL.is_match(id) {
        return "no";
    }
    "maybe"
}

/// Determine model vision capability combining learned, declared, group, and heuristic signals.
pub fn can_see(
    model: Option<&Value>,
    learned: Option<bool>,
    declared: Option<bool>,
) -> &'static str {
    let Some(m) = model else {
        return "maybe";
    };
    if let Some(l) = learned {
        return if l { "yes" } else { "no" };
    }
    if let Some(d) = declared {
        return if d { "yes" } else { "no" };
    }
    let g = guess_vision(m["id"].as_str().unwrap_or(""));
    if m["group"].as_str() == Some("subs") {
        return if g == "no" { "no" } else { "yes" };
    }
    g
}

/// Detect stock vision-model refusal messages (<900 chars matching refusal phrases).
pub fn is_refusal(text: &str) -> bool {
    let t = text.trim();
    t.is_empty() || (t.len() < 900 && REFUSAL_PATTERNS.iter().any(|re| re.is_match(t)))
}

const GLYPHS: [&str; 10] = [
    "01110 10001 10011 10101 11001 10001 01110",
    "00100 01100 00100 00100 00100 00100 01110",
    "01110 10001 00001 00010 00100 01000 11111",
    "11110 00001 00001 01110 00001 00001 11110",
    "00010 00110 01010 10010 11111 00010 00010",
    "11111 10000 11110 00001 00001 10001 01110",
    "00110 01000 10000 11110 10001 10001 01110",
    "11111 00001 00010 00100 01000 01000 01000",
    "01110 10001 10001 01110 10001 10001 01110",
    "01110 10001 10001 01111 00001 00010 01100",
];

fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffff_u32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

fn adler32_sum(data: &[u8]) -> u32 {
    const MOD: u32 = 65521;
    let (mut s1, mut s2) = (1u32, 0u32);
    for &b in data {
        s1 = (s1 + u32::from(b)) % MOD;
        s2 = (s2 + s1) % MOD;
    }
    (s2 << 16) | s1
}

fn push_png_chunk(out: &mut Vec<u8>, tag: [u8; 4], payload: &[u8]) {
    let len = u32::try_from(payload.len()).unwrap_or(0);
    out.extend_from_slice(&len.to_be_bytes());
    let start = out.len();
    out.extend_from_slice(&tag);
    out.extend_from_slice(payload);
    let crc = crc32_ieee(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

fn encode_base64(input: &[u8]) -> String {
    const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);
        out.push(B64[(b0 >> 2) as usize] as char);
        out.push(B64[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64[(b2 & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Render a high-contrast black-on-white verification PNG of `digits` (`{ name, mediaType, data, width, height }`).
pub fn check_picture_png(digits: &str) -> Value {
    let scale = 10usize;
    let count = digits.chars().count().max(1);
    let cols = 2 + count * 6 - 1 + 2;
    let rows = 11usize;
    let width = cols * scale;
    let height = rows * scale;
    let stride = 1 + width * 3;
    let mut raw = vec![255u8; stride * height];
    for y in 0..height {
        raw[y * stride] = 0;
    }
    for (idx, ch) in digits.chars().enumerate() {
        let Some(d) = ch.to_digit(10).and_then(|v| usize::try_from(v).ok()) else {
            continue;
        };
        let Some(glyph) = GLYPHS.get(d) else {
            continue;
        };
        for (gy, row_str) in glyph.split(' ').enumerate() {
            for (gx, bit) in row_str.bytes().enumerate() {
                if bit != b'1' {
                    continue;
                }
                for yy in 0..scale {
                    let py = (gy + 2) * scale + yy;
                    for xx in 0..scale {
                        let px = (2 + idx * 6 + gx) * scale + xx;
                        let off = py * stride + 1 + px * 3;
                        raw[off] = 0;
                        raw[off + 1] = 0;
                        raw[off + 2] = 0;
                    }
                }
            }
        }
    }
    let mut zlib = Vec::with_capacity(raw.len() + 32);
    zlib.extend_from_slice(&[0x78, 0x01]);
    let chunks: Vec<&[u8]> = raw.chunks(65535).collect();
    for (i, ch) in chunks.iter().enumerate() {
        let is_last = i + 1 == chunks.len();
        zlib.push(u8::from(is_last));
        let len = u16::try_from(ch.len()).unwrap_or(0);
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(ch);
    }
    zlib.extend_from_slice(&adler32_sum(&raw).to_be_bytes());

    let mut png = Vec::with_capacity(zlib.len() + 64);
    png.extend_from_slice(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&u32::try_from(width).unwrap_or(1).to_be_bytes());
    ihdr.extend_from_slice(&u32::try_from(height).unwrap_or(1).to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    push_png_chunk(&mut png, *b"IHDR", &ihdr);
    push_png_chunk(&mut png, *b"IDAT", &zlib);
    push_png_chunk(&mut png, *b"IEND", &[]);
    json!({
        "name": "check.png",
        "mediaType": "image/png",
        "data": encode_base64(&png),
        "width": width,
        "height": height,
    })
}

/// Rank candidate describer models (`yes` first, separated from `maybe` probe candidates).
pub fn plan_describers(
    models: &[Value],
    limited_providers: &[String],
    learned: &std::collections::BTreeMap<String, bool>,
    declared: &std::collections::BTreeMap<String, bool>,
) -> Value {
    let rank_level = |lvl: Option<&str>| match lvl {
        Some("low") => 0usize,
        Some("high") => 2usize,
        _ => 1usize,
    };
    let group_rank = |m: &Value| {
        if m["group"].as_str() == Some("api") {
            0usize
        } else if m["provider"].as_str() == Some("claude-code") {
            1usize
        } else {
            2usize
        }
    };
    let order = |m: &Value| group_rank(m) * 10 + rank_level(m["level"].as_str());

    let mut seeing = Vec::new();
    let mut probes = Vec::new();
    for m in models {
        let provider = m["provider"].as_str().unwrap_or("");
        if limited_providers.iter().any(|p| p == provider) {
            continue;
        }
        let id = m["id"].as_str().unwrap_or("");
        let key = format!("{provider}/{id}");
        let status = can_see(Some(m), learned.get(&key).copied(), declared.get(&key).copied());
        if status == "yes" {
            seeing.push(m.clone());
        } else if status == "maybe" && m["group"].as_str() == Some("api") {
            probes.push(m.clone());
        }
    }
    seeing.sort_by_key(order);
    seeing.truncate(3);
    probes.truncate(4);
    json!({ "seeing": seeing, "probes": probes })
}

/// Build the headless canvas rasterization expression for non-PNG/JPEG inputs.
#[must_use]
pub fn canvas_decode_script(
    data_url: &str,
    is_svg: bool,
    max_side: u32,
    max_data_chars: u32,
) -> String {
    let url_json = serde_json::to_string(data_url).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        "(async () => {{ try {{ const img = new Image(); img.src = {url_json}; await img.decode(); let w = img.naturalWidth, h = img.naturalHeight; const vector = {is_svg}; if (!w || !h) {{ w = 1024; h = 768; }} if (vector && Math.max(w, h) < 1024) {{ const k = 1024 / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }} const ow = w, oh = h; const k = Math.min(1, {max_side} / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k)); const c = document.createElement(\"canvas\"); c.width = w; c.height = h; const x = c.getContext(\"2d\"); x.fillStyle = \"#fff\"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h); let url = c.toDataURL(\"image/png\"); if (url.length > {max_data_chars}) url = c.toDataURL(\"image/jpeg\", 0.85); return {{ ok: true, url, w, h, ow, oh }}; }} catch (e) {{ return {{ ok: false, error: String((e && e.message) || e) }}; }} }})()"
    )
}

/// Format vision description & probe strings cleanly.
#[must_use]
pub fn vision_prompt_constants() -> Value {
    json!({
        "describeSys": "You are the eyes of an AI agent that cannot see pictures. Describe the picture so the agent can work from your words alone: what it is (screenshot, photo, diagram, mockup, chart), the layout and where things sit, every visible text transcribed exactly, colours (hex where you can tell), sizes and spacing in rough pixels or proportions, and anything that looks broken, cut off, overlapping, misaligned or hard to read. Answer the question you are given first, if there is one. Plain text, no preamble, at most 400 words per picture.",
        "checkSys": "You check whether you can see a picture. Answer with the digits written in it and nothing else; if there is no picture, answer NONE.",
    })
}

/// Parse `data:<mime>;base64,<payload>` into `{ mediaType, data }`, or `Value::Null`.
#[must_use]
pub fn parse_data_url(url: &str) -> Value {
    let Some(rest) = url.strip_prefix("data:") else {
        return Value::Null;
    };
    let Some((mt, data)) = rest.split_once(";base64,") else {
        return Value::Null;
    };
    if mt.is_empty() {
        return Value::Null;
    }
    json!({ "mediaType": mt, "data": data })
}

/// Format the prompt snippet telling a blind model what a picture shows.
#[must_use]
pub fn described_text(names: &str, body: &str) -> String {
    format!(
        "Zenith looked at {names} for you. This is what it shows:\n{body}\nAnswer from it as what the picture shows."
    )
}

/// Format the prompt snippet telling a blind model why a picture could not be viewed.
#[must_use]
pub fn undescribed_text(names: &str, why: &str) -> String {
    format!(
        "Zenith could not look at {names} ({why}). Do not guess what it shows and do not try other ways of reading it (OCR, scripts, pixel counting): tell the user that this picture could not be looked at, and why."
    )
}

/// Compute a deterministic cache key for `(image_data, question)`.
#[must_use]
pub fn picture_key(data: &str, question: &str) -> String {
    let head_end = data
        .char_indices()
        .nth(200)
        .map_or(data.len(), |(idx, _)| idx);
    let total_chars = data.chars().count();
    let tail_start = if total_chars > 200 {
        data.char_indices()
            .nth(total_chars - 200)
            .map_or(0, |(idx, _)| idx)
    } else {
        0
    };
    let mut hasher = 0xcbf2_9ce4_8422_2325_u64;
    let feed = |h: &mut u64, bytes: &[u8]| {
        for &b in bytes {
            *h ^= u64::from(b);
            *h = h.wrapping_mul(0x0100_0000_01b3);
        }
    };
    let len_str = data.len().to_string();
    let head = &data.as_bytes()[..head_end];
    let tail = &data.as_bytes()[tail_start..];
    feed(&mut hasher, len_str.as_bytes());
    feed(&mut hasher, b":");
    feed(&mut hasher, head);
    feed(&mut hasher, tail);
    feed(&mut hasher, b"|");
    feed(&mut hasher, question.as_bytes());
    let mut hasher2 = 0x8422_2325_cbf2_9ce4_u64;
    feed(&mut hasher2, question.as_bytes());
    feed(&mut hasher2, b"|");
    feed(&mut hasher2, len_str.as_bytes());
    feed(&mut hasher2, tail);
    feed(&mut hasher2, head);
    format!("{hasher:016x}{hasher2:016x}")
}

/// Format multi-image description outcomes into a single string (or `None` if none succeeded).
#[must_use]
pub fn format_describe_results(got: &[Value]) -> Option<String> {
    if got.is_empty()
        || !got
            .iter()
            .any(|g| g.get("text").and_then(Value::as_str).is_some_and(|s| !s.is_empty()))
    {
        return None;
    }
    if got.len() == 1 {
        return got[0]
            .get("text")
            .and_then(Value::as_str)
            .map(str::to_string);
    }
    let parts: Vec<String> = got
        .iter()
        .map(|g| {
            let name = g.get("name").and_then(Value::as_str).unwrap_or("picture");
            if let Some(text) = g.get("text").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                format!("[{name}] {text}")
            } else {
                let why = g.get("why").and_then(Value::as_str).unwrap_or("failed");
                format!("[{name}] NOT DESCRIBED: {why}. Do not guess what it shows.")
            }
        })
        .collect();
    Some(parts.join("\n\n"))
}

/// Stateful vision capability, per-caller image queue, and description cache.
#[derive(Debug, Default)]
pub struct VisionState {
    learned: std::collections::BTreeMap<String, bool>,
    declared: std::collections::BTreeMap<String, bool>,
    queues: std::collections::BTreeMap<String, Vec<Value>>,
    queue_order: std::collections::VecDeque<String>,
    cache: std::collections::BTreeMap<String, String>,
    cache_order: std::collections::VecDeque<String>,
}

impl VisionState {
    fn model_key(model: &Value) -> String {
        let p = model.get("provider").and_then(Value::as_str).unwrap_or("");
        let id = model.get("id").and_then(Value::as_str).unwrap_or("");
        format!("{p}/{id}")
    }

    pub fn declare_providers(&mut self, list: &[Value]) {
        for p in list {
            let pid = p.get("id").and_then(Value::as_str).unwrap_or("");
            if let Some(models) = p.get("models").and_then(Value::as_array) {
                for m in models {
                    if let Some(v) = m.get("vision").and_then(Value::as_bool) {
                        let mid = m.get("id").and_then(Value::as_str).unwrap_or("");
                        self.declared.insert(format!("{pid}/{mid}"), v);
                    }
                }
            }
        }
    }

    pub fn learn(&mut self, model: Option<&Value>, sees: bool) {
        if let Some(m) = model {
            self.learned.insert(Self::model_key(m), sees);
        }
    }

    #[must_use]
    pub fn learned_for(&self, model: Option<&Value>) -> Option<bool> {
        model.and_then(|m| self.learned.get(&Self::model_key(m)).copied())
    }

    #[must_use]
    pub fn can_see_model(&self, model: Option<&Value>) -> &'static str {
        let Some(m) = model else {
            return "maybe";
        };
        let k = Self::model_key(m);
        can_see(
            Some(m),
            self.learned.get(&k).copied(),
            self.declared.get(&k).copied(),
        )
    }

    #[must_use]
    pub fn plan_describers_state(&self, models: &[Value], limited: &[String]) -> Value {
        plan_describers(models, limited, &self.learned, &self.declared)
    }

    pub fn push_queue(&mut self, caller: &str, img: Value) {
        if !self.queues.contains_key(caller) {
            self.queue_order.push_back(caller.to_string());
        }
        let q = self.queues.entry(caller.to_string()).or_default();
        q.push(img);
        if q.len() > 8 {
            let drain = q.len() - 8;
            q.drain(0..drain);
        }
        while self.queues.len() > 64 {
            if let Some(old) = self.queue_order.pop_front() {
                self.queues.remove(&old);
            } else {
                break;
            }
        }
    }

    pub fn take_queue(&mut self, caller: &str) -> Vec<Value> {
        self.queue_order.retain(|k| k != caller);
        self.queues.remove(caller).unwrap_or_default()
    }

    pub fn forget_queue(&mut self, caller: &str) {
        self.queue_order.retain(|k| k != caller);
        self.queues.remove(caller);
    }

    #[must_use]
    pub fn cache_get(&self, key: &str) -> Option<String> {
        self.cache.get(key).cloned()
    }

    pub fn cache_set(&mut self, key: String, text: String) {
        if !self.cache.contains_key(&key) {
            self.cache_order.push_back(key.clone());
        }
        self.cache.insert(key, text);
        while self.cache.len() > 200 {
            if let Some(old) = self.cache_order.pop_front() {
                self.cache.remove(&old);
            } else {
                break;
            }
        }
    }
}

/// Find a nearest image file when a model misspells HTML entities or drops/changes the extension (`image-tools.cjs`).
#[must_use]
pub fn find_nearest_image(abs_str: &str) -> Value {
    let abs = std::path::Path::new(abs_str);
    let Some(dir) = abs.parent() else {
        return Value::Null;
    };
    let base = abs
        .file_name()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
    let decoded = base
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    if decoded != base {
        let cand = dir.join(&decoded);
        if std::fs::metadata(&cand).is_ok_and(|m| m.is_file()) {
            return json!({ "abs": cand.to_string_lossy().into_owned() });
        }
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Value::Null;
    };
    let mut names: Vec<String> = rd
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    let stem = |n: &str| -> String {
        match n.rfind('.') {
            Some(i) if i > 0 => n[..i].to_ascii_lowercase(),
            _ => n.to_ascii_lowercase(),
        }
    };
    let dec_stem = stem(&decoded);
    let same: Vec<&String> = names
        .iter()
        .filter(|n| !mime_for_name(n).is_empty() && stem(n) == dec_stem)
        .collect();
    if same.len() == 1 {
        return json!({ "abs": dir.join(same[0]).to_string_lossy().into_owned() });
    }
    let dec_pre: String = decoded.chars().take(6).collect::<String>().to_ascii_lowercase();
    let close: Vec<&str> = names
        .iter()
        .filter(|n| {
            !mime_for_name(n).is_empty()
                && n.chars()
                    .take(6)
                    .collect::<String>()
                    .to_ascii_lowercase()
                    == dec_pre
        })
        .take(3)
        .map(String::as_str)
        .collect();
    if close.is_empty() {
        Value::Null
    } else {
        json!({ "hint": format!(" Pictures there with a similar name: {}.", close.join(", ")) })
    }
}

#[cfg(test)]
mod vision_state_tests {
    use super::*;

    #[test]
    fn vision_state_queues_and_cache_eviction() {
        let mut st = VisionState::default();
        for i in 0..10 {
            st.push_queue("c1", json!({ "n": i }));
        }
        let got = st.take_queue("c1");
        assert_eq!(got.len(), 8);
        assert_eq!(got[0]["n"], 2);
        assert_eq!(st.take_queue("c1").len(), 0);

        st.declare_providers(&[json!({ "id": "openai", "models": [{ "id": "gpt-4o", "vision": true }] })]);
        assert_eq!(st.can_see_model(Some(&json!({ "provider": "openai", "id": "gpt-4o" }))), "yes");
        st.learn(Some(&json!({ "provider": "openai", "id": "gpt-4o" })), false);
        assert_eq!(st.can_see_model(Some(&json!({ "provider": "openai", "id": "gpt-4o" }))), "no");
    }

    #[test]
    fn parse_data_url_and_format_results() {
        let parsed = parse_data_url("data:image/png;base64,AAAA");
        assert_eq!(parsed["mediaType"], "image/png");
        assert_eq!(parsed["data"], "AAAA");
        assert!(parse_data_url("https://example.com").is_null());
        assert_eq!(
            format_describe_results(&[json!({ "name": "a.png", "text": "hello" })]),
            Some("hello".to_string())
        );
        assert_eq!(
            format_describe_results(&[json!({ "name": "a.png", "why": "no model" })]),
            None
        );
    }
}
