use super::{agy_parse_line, codex_config_refused, one_line, parse_claude_line, parse_codex_line};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Provider {
    Claude,
    Codex,
    Agy,
}

impl Provider {
    fn name(&self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
            Self::Agy => "Antigravity",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliOutputConfig {
    provider: Provider,
    #[serde(default)]
    session_id: String,
    #[serde(default)]
    agent_keys: bool,
    input_chars: usize,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", content = "text", rename_all = "snake_case")]
enum Event {
    Text(String),
    Think,
}

#[derive(Debug, Default, Serialize)]
struct Update {
    events: Vec<Event>,
    done: bool,
    active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
struct TextFilter {
    step: Value,
    head: String,
    open: bool,
}

impl TextFilter {
    fn flush(&mut self, output: &mut Vec<(String, Value)>) {
        if self.open {
            self.open = false;
            let head = std::mem::take(&mut self.head);
            let stripped = strip_marker(&head);
            if !stripped.is_empty() {
                output.push((stripped.to_owned(), self.step.clone()));
            }
        }
    }

    fn push(&mut self, event: &Value) -> Vec<(String, Value)> {
        let mut output = Vec::new();
        if self.step != event["step"] {
            self.flush(&mut output);
            self.step = event["step"].clone();
            self.open = true;
        }
        let text = field(event, "text");
        let done = event["done"].as_bool() == Some(true);
        if self.open {
            self.head.push_str(text);
            if self.head.encode_utf16().count() >= 4 || done {
                self.flush(&mut output);
            }
        } else if !text.is_empty() {
            output.push((text.to_owned(), self.step.clone()));
        }
        if done {
            self.step = Value::Null;
        }
        output
    }

    fn end(&mut self) -> Vec<(String, Value)> {
        let mut output = Vec::new();
        self.flush(&mut output);
        self.step = Value::Null;
        output
    }
}

fn strip_marker(text: &str) -> &str {
    text.strip_prefix("[N]").map_or(text, str::trim_start)
}

/// Apply Antigravity's stream prefix filter to a single decoded event.
pub fn filter_agy_text(input: &Value) -> Value {
    let mut filter: TextFilter = serde_json::from_value(input["state"].clone()).unwrap_or_default();
    let pieces = if let Some(event) = input.get("event") {
        filter.push(event)
    } else {
        filter.end()
    };
    json!({ "state": filter, "pieces": pieces })
}

/// Incremental terminal output state, independent of the host that owns the process.
#[derive(Debug)]
pub struct CliOutput {
    config: CliOutputConfig,
    rest: String,
    text: String,
    got: bool,
    separator: bool,
    began: bool,
    failure: String,
    usage: Value,
    last_step: Value,
    filter: TextFilter,
}

fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "positive CLI token counts are rounded to an integer and saturate on overflow"
)]
fn token_count(value: &Value) -> u64 {
    value.as_u64().unwrap_or_else(|| {
        value
            .as_f64()
            .or_else(|| value.as_str()?.trim().parse::<f64>().ok())
            .filter(|n| n.is_finite() && *n > 0.0)
            .map_or(0, |n| n.round() as u64)
    })
}

impl CliOutput {
    pub fn new(config: CliOutputConfig) -> Self {
        Self {
            config,
            rest: String::new(),
            text: String::new(),
            got: false,
            separator: false,
            began: false,
            failure: String::new(),
            usage: Value::Null,
            last_step: Value::Null,
            filter: TextFilter::default(),
        }
    }

    /// Decode buffered subprocess lines and report events in stream order.
    pub fn push(&mut self, chunk: &str, eof: bool) -> impl Serialize + use<> {
        let mut update = Update::default();
        let mut buffer = std::mem::take(&mut self.rest);
        buffer.push_str(chunk);
        for line in buffer.split_inclusive('\n') {
            if line.len() > MAX_LINE_BYTES {
                update.error = Some("The CLI output exceeded the line limit.");
                break;
            }
            if !eof && !line.ends_with('\n') {
                self.rest.push_str(line);
                break;
            }
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            update.active = true;
            match self.config.provider {
                Provider::Claude => self.claude(&parse_claude_line(line), &mut update),
                Provider::Codex => self.codex(&parse_codex_line(line), &mut update),
                Provider::Agy => self.agy(&agy_parse_line(line), &mut update),
            }
            if update.done {
                break;
            }
        }
        update
    }

    fn emit(&mut self, text: &str, update: &mut Update) {
        self.text.push_str(text);
        update.events.push(Event::Text(text.to_owned()));
        self.got = true;
    }

    fn claude(&mut self, ev: &Value, update: &mut Update) {
        match field(ev, "kind") {
            "message_start" => self.separator = self.got,
            "text" => {
                if std::mem::take(&mut self.separator) {
                    self.emit("\n\n", update);
                }
                self.emit(field(ev, "text"), update);
            }
            "think" => update.events.push(Event::Think),
            "result" => {
                self.usage = ev["usage"].clone();
                let text = field(ev, "result");
                if ev["isError"].as_bool() == Some(true) {
                    field(ev, "error").clone_into(&mut self.failure);
                } else if !self.got && !text.is_empty() {
                    self.emit(text, update);
                }
                update.done = true;
            }
            _ => {}
        }
    }

    fn codex(&mut self, ev: &Value, update: &mut Update) {
        self.began |= !ev.is_null();
        match field(ev, "kind") {
            "thread" => field(ev, "threadId").clone_into(&mut self.config.session_id),
            "text" => {
                let text = field(ev, "text");
                let piece = if self.text.is_empty() {
                    text.to_owned()
                } else {
                    format!("\n\n{text}")
                };
                self.emit(&piece, update);
            }
            "think" => update.events.push(Event::Think),
            "failed" | "error" => {
                field(ev, "error").clone_into(&mut self.failure);
                update.done = field(ev, "kind") == "failed";
            }
            "completed" => {
                self.usage = ev["usage"].clone();
                update.done = true;
            }
            _ => {}
        }
    }

    fn agy(&mut self, ev: &Value, update: &mut Update) {
        match field(ev, "type") {
            "init" => {
                self.update_conversation(ev);
                update.events.push(Event::Think);
            }
            "text" => {
                let pieces = self.filter.push(ev);
                self.emit_steps(pieces, update);
            }
            "tool" if field(ev, "state") == "ACTIVE" => update.events.push(Event::Think),
            "result" => {
                let pieces = self.filter.end();
                self.emit_steps(pieces, update);
                self.update_conversation(ev);
                self.usage = ev["usage"].clone();
                let status = field(ev, "status");
                let response = field(ev, "response");
                if !self.got && status == "SUCCESS" && !response.is_empty() {
                    self.emit(strip_marker(response).trim(), update);
                }
                if !(status == "SUCCESS" || (self.got && status == "WAITING")) {
                    let error = field(ev, "error");
                    self.failure = if error.is_empty() {
                        let status = if status.is_empty() {
                            "unknown".into()
                        } else {
                            status.to_lowercase()
                        };
                        one_line(&format!("Antigravity ended with status {status}."), 240)
                    } else {
                        one_line(error, 240)
                    };
                }
                update.done = true;
            }
            _ => {}
        }
    }

    fn update_conversation(&mut self, ev: &Value) {
        let id = field(ev, "conversation");
        if !id.is_empty() {
            id.clone_into(&mut self.config.session_id);
        }
    }

    fn emit_steps(&mut self, pieces: Vec<(String, Value)>, update: &mut Update) {
        for (text, step) in pieces {
            if step != self.last_step {
                if self.got {
                    self.emit("\n\n", update);
                }
                self.last_step = step;
            }
            self.emit(&text, update);
        }
    }

    pub fn finish(mut self, status: &Value) -> Value {
        let mut update = Update::default();
        let pieces = self.filter.end();
        self.emit_steps(pieces, &mut update);
        let stderr = field(status, "stderr");
        let provider = &self.config.provider;
        let launch_error = field(status, "launchError");
        let code = status["code"]
            .as_str()
            .map_or_else(|| status["code"].to_string(), String::from);
        let failure = if !launch_error.is_empty() {
            launch_error.to_owned()
        } else if matches!(provider, Provider::Codex) && !self.text.is_empty() {
            String::new()
        } else if !self.failure.is_empty() {
            self.failure.clone()
        } else if !self.got {
            let message = one_line(stderr, 240);
            if message.is_empty() {
                format!("{} exited ({code}).", provider.name())
            } else {
                message
            }
        } else {
            String::new()
        };
        let config_refused = matches!(provider, Provider::Codex)
            && self.config.agent_keys
            && !self.began
            && codex_config_refused(stderr);
        let usage = self.token_usage(status["ms"].as_u64().unwrap_or_default());
        json!({
            "text": self.text,
            "error": failure,
            "configRefused": config_refused,
            "sessionId": self.config.session_id,
            "events": update.events,
            "usage": usage,
        })
    }

    fn token_usage(&self, ms: u64) -> Value {
        let u = &self.usage;
        let n = |key| token_count(&u[key]);
        let input = n("input_tokens");
        let output = n("output_tokens");
        let (input, cached) = match self.config.provider {
            Provider::Codex => (input, n("cached_input_tokens")),
            Provider::Claude => {
                let cached = n("cache_read_input_tokens");
                (
                    input
                        .saturating_add(cached)
                        .saturating_add(n("cache_creation_input_tokens")),
                    cached,
                )
            }
            Provider::Agy if n("total_tokens") > 0 => {
                let cached = n("cache_read_tokens");
                (input.saturating_add(cached), cached)
            }
            Provider::Agy => (0, 0),
        };
        let has_usage = !matches!(self.config.provider, Provider::Agy) || n("total_tokens") > 0;
        if has_usage && (input > 0 || output > 0) {
            json!({ "in": input, "out": output, "cached": cached.min(input), "exact": true, "ms": ms })
        } else {
            json!({ "in": self.config.input_chars.div_ceil(4), "out": self.text.encode_utf16().count().div_ceil(4) })
        }
    }
}
