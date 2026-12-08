use super::sse_step;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Default, Serialize)]
struct ToolCall {
    id: String,
    name: String,
    args: String,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", content = "text", rename_all = "snake_case")]
enum OutputEvent {
    Text(String),
    Think,
    /// A tool call whose arguments are complete because the next call has begun (calls stream one after another
    /// on every wire), so a caller may start a side-effect-free one before the answer ends.
    Call { name: String, args: String },
}

#[derive(Debug, Default, Serialize)]
struct OutputChunk {
    events: Vec<OutputEvent>,
    stop: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Parser and response accumulator for one provider stream.
#[derive(Debug, Default)]
pub struct WireStream {
    wire: String,
    rest: String,
    text: String,
    reasoning: String,
    finish: String,
    usage: Value,
    calls: BTreeMap<usize, ToolCall>,
    blocks: BTreeMap<u64, usize>,
    next_call: usize,
    announced: usize,
}

fn str_field<'a>(value: &'a Value, field: &str) -> &'a str {
    value[field].as_str().unwrap_or_default()
}

impl WireStream {
    pub fn new(wire: String) -> Self {
        Self {
            wire,
            ..Self::default()
        }
    }

    /// Consume a decoded UTF-8 chunk and yield text/thinking events in provider order.
    pub fn push_chunk(&mut self, chunk: &str) -> impl Serialize + use<> {
        let mut out = OutputChunk::default();
        let mut buffer = std::mem::take(&mut self.rest);
        buffer.push_str(chunk);
        for line in buffer.split_inclusive('\n') {
            if line.len() > MAX_LINE_BYTES {
                out.error = Some("The provider's stream exceeded the line limit.".into());
                break;
            }
            if !line.ends_with('\n') {
                self.rest.push_str(line);
                break;
            }
            let Some(data) = line.trim().strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if data == "[DONE]" {
                out.stop = true;
                break;
            }
            if let Ok(event) = serde_json::from_str::<Value>(data) {
                self.apply(&sse_step(&self.wire, &event), &mut out);
                self.announce_complete(&mut out);
                if out.stop || out.error.is_some() {
                    break;
                }
            }
        }
        out
    }

    fn apply(&mut self, step: &Value, out: &mut OutputChunk) {
        let error = str_field(step, "error");
        if !error.is_empty() {
            out.error = Some(error.into());
            return;
        }
        if let Some(usage) = step
            .get("usageInit")
            .filter(|v| v.is_object())
            .or_else(|| step.get("usage").filter(|v| v.is_object()))
        {
            self.usage = usage.clone();
        }
        if let Some(tokens) = step["outTok"].as_u64() {
            if self.usage.is_null() {
                self.usage = json!({ "in": 0, "out": 0, "cached": 0 });
            }
            self.usage["out"] = json!(tokens);
        }
        let finish = str_field(step, "finish");
        if !finish.is_empty() {
            finish.clone_into(&mut self.finish);
        }
        let text = str_field(step, "text");
        if !text.is_empty() {
            self.text.push_str(text);
            out.events.push(OutputEvent::Text(text.into()));
        }
        if step["think"].as_bool() == Some(true) {
            self.reasoning.push(' ');
            out.events.push(OutputEvent::Think);
        }
        self.apply_calls(step);
        out.stop = !str_field(step, "stop").is_empty();
    }

    fn apply_calls(&mut self, step: &Value) {
        let block = &step["blockTool"];
        if let Some(index) = block["index"].as_u64() {
            self.blocks.insert(index, self.next_call);
            self.append_call(str_field(block, "id").into(), block, "");
        }
        let delta = &step["toolDelta"];
        if let Some(call) = delta["index"]
            .as_u64()
            .and_then(|index| self.blocks.get(&index))
            .and_then(|index| self.calls.get_mut(index))
        {
            call.args.push_str(str_field(delta, "args"));
        }
        for update in step["toolCalls"].as_array().into_iter().flatten() {
            let index = update["index"]
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .filter(|&n| n < u32::MAX as usize)
                .unwrap_or(self.next_call);
            self.next_call = self.next_call.max(index + 1);
            let call = self.calls.entry(index).or_default();
            let id = str_field(update, "id");
            if !id.is_empty() {
                id.clone_into(&mut call.id);
            }
            let function = &update["function"];
            call.name.push_str(str_field(function, "name"));
            call.args.push_str(str_field(function, "arguments"));
        }
        for update in step["googleCalls"].as_array().into_iter().flatten() {
            self.append_call(
                format!("call_{}", self.next_call),
                update,
                str_field(update, "args"),
            );
        }
    }

    fn announce_complete(&mut self, out: &mut OutputChunk) {
        let complete = self.next_call.saturating_sub(1);
        while self.announced < complete {
            if let Some(call) = self.calls.get(&self.announced).filter(|c| !c.name.is_empty()) {
                out.events.push(OutputEvent::Call {
                    name: call.name.clone(),
                    args: call.args.clone(),
                });
            }
            self.announced += 1;
        }
    }

    fn append_call(&mut self, id: String, update: &Value, args: &str) {
        self.calls.insert(
            self.next_call,
            ToolCall {
                id,
                name: str_field(update, "name").into(),
                args: args.into(),
            },
        );
        self.next_call += 1;
    }

    pub fn into_response(self) -> Value {
        let mut response = json!({
            "text": self.text,
            "reasoning": self.reasoning,
            "finish": self.finish,
            "calls": self.calls.into_values().filter(|c| !c.name.is_empty()).collect::<Vec<_>>(),
        });
        if ["in", "out"]
            .iter()
            .any(|key| self.usage[key].as_u64().unwrap_or_default() > 0)
        {
            response["usage"] = self.usage;
        }
        response
    }
}
