//! Model provider catalogue, capabilities detection, request metadata, and `/models` response parser.

use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::LazyLock;

static NOT_CHAT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(embed|embedding|whisper|tts|speech|audio|moderation|rerank|dall-?e|image|vision-ocr|guard|classif|bge|clip)")
        .expect("not chat regex")
});

static IMAGE_WORD_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)image").expect("image regex"));

struct ChatProviderDef {
    id: &'static str,
    name: &'static str,
    api: &'static str,
    base: &'static str,
    key: &'static str,
}

const CHAT_PROVIDERS: &[ChatProviderDef] = &[
    ChatProviderDef {
        id: "deepseek",
        name: "DeepSeek",
        api: "openai",
        base: "https://api.deepseek.com",
        key: "DEEPSEEK_API_KEY",
    },
    ChatProviderDef {
        id: "opencode-go",
        name: "OpenCode Go",
        api: "openai",
        base: "https://opencode.ai/zen/go/v1",
        key: "OPENCODE_API_KEY",
    },
    ChatProviderDef {
        id: "opencode",
        name: "OpenCode Zen",
        api: "openai",
        base: "https://opencode.ai/zen/v1",
        key: "OPENCODE_API_KEY",
    },
    ChatProviderDef {
        id: "anthropic",
        name: "Anthropic",
        api: "anthropic",
        base: "https://api.anthropic.com",
        key: "ANTHROPIC_API_KEY",
    },
    ChatProviderDef {
        id: "openai",
        name: "OpenAI",
        api: "openai",
        base: "https://api.openai.com/v1",
        key: "OPENAI_API_KEY",
    },
    ChatProviderDef {
        id: "google",
        name: "Google Gemini",
        api: "google",
        base: "https://generativelanguage.googleapis.com/v1beta",
        key: "GEMINI_API_KEY",
    },
    ChatProviderDef {
        id: "openrouter",
        name: "OpenRouter",
        api: "openai",
        base: "https://openrouter.ai/api/v1",
        key: "OPENROUTER_API_KEY",
    },
    ChatProviderDef {
        id: "xai",
        name: "xAI",
        api: "openai",
        base: "https://api.x.ai/v1",
        key: "XAI_API_KEY",
    },
    ChatProviderDef {
        id: "groq",
        name: "Groq",
        api: "openai",
        base: "https://api.groq.com/openai/v1",
        key: "GROQ_API_KEY",
    },
    ChatProviderDef {
        id: "cerebras",
        name: "Cerebras",
        api: "openai",
        base: "https://api.cerebras.ai/v1",
        key: "CEREBRAS_API_KEY",
    },
    ChatProviderDef {
        id: "mistral",
        name: "Mistral",
        api: "openai",
        base: "https://api.mistral.ai/v1",
        key: "MISTRAL_API_KEY",
    },
    ChatProviderDef {
        id: "together",
        name: "Together",
        api: "openai",
        base: "https://api.together.ai/v1",
        key: "TOGETHER_API_KEY",
    },
    ChatProviderDef {
        id: "fireworks",
        name: "Fireworks",
        api: "openai",
        base: "https://api.fireworks.ai/inference/v1",
        key: "FIREWORKS_API_KEY",
    },
    ChatProviderDef {
        id: "nvidia",
        name: "NVIDIA NIM",
        api: "openai",
        base: "https://integrate.api.nvidia.com/v1",
        key: "NVIDIA_API_KEY",
    },
    ChatProviderDef {
        id: "moonshot",
        name: "Moonshot",
        api: "openai",
        base: "https://api.moonshot.ai/v1",
        key: "MOONSHOT_API_KEY",
    },
    ChatProviderDef {
        id: "moonshot-cn",
        name: "Moonshot (China)",
        api: "openai",
        base: "https://api.moonshot.cn/v1",
        key: "MOONSHOT_API_KEY",
    },
    ChatProviderDef {
        id: "minimax",
        name: "MiniMax",
        api: "anthropic",
        base: "https://api.minimax.io/anthropic",
        key: "MINIMAX_API_KEY",
    },
    ChatProviderDef {
        id: "zai",
        name: "Z.ai",
        api: "openai",
        base: "https://api.z.ai/api/coding/paas/v4",
        key: "ZAI_API_KEY",
    },
    ChatProviderDef {
        id: "zai-cn",
        name: "Z.ai (China)",
        api: "openai",
        base: "https://open.bigmodel.cn/api/coding/paas/v4",
        key: "ZAI_CODING_CN_API_KEY",
    },
    ChatProviderDef {
        id: "qwen",
        name: "Qwen Token Plan",
        api: "openai",
        base: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
        key: "QWEN_TOKEN_PLAN_API_KEY",
    },
    ChatProviderDef {
        id: "qwen-cn",
        name: "Qwen Token Plan (Beijing)",
        api: "openai",
        base: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
        key: "QWEN_TOKEN_PLAN_CN_API_KEY",
    },
    ChatProviderDef {
        id: "xiaomi",
        name: "Xiaomi MiMo",
        api: "openai",
        base: "https://api.xiaomimimo.com/v1",
        key: "XIAOMI_API_KEY",
    },
    ChatProviderDef {
        id: "xiaomi-ams",
        name: "Xiaomi MiMo (Amsterdam)",
        api: "openai",
        base: "https://token-plan-ams.xiaomimimo.com/v1",
        key: "XIAOMI_TOKEN_PLAN_AMS_API_KEY",
    },
    ChatProviderDef {
        id: "xiaomi-cn",
        name: "Xiaomi MiMo (Beijing)",
        api: "openai",
        base: "https://token-plan-cn.xiaomimimo.com/v1",
        key: "XIAOMI_TOKEN_PLAN_CN_API_KEY",
    },
    ChatProviderDef {
        id: "xiaomi-sgp",
        name: "Xiaomi MiMo (Singapore)",
        api: "openai",
        base: "https://token-plan-sgp.xiaomimimo.com/v1",
        key: "XIAOMI_TOKEN_PLAN_SGP_API_KEY",
    },
    ChatProviderDef {
        id: "huggingface",
        name: "Hugging Face",
        api: "openai",
        base: "https://router.huggingface.co/v1",
        key: "HF_TOKEN",
    },
    ChatProviderDef {
        id: "vercel",
        name: "Vercel AI Gateway",
        api: "openai",
        base: "https://ai-gateway.vercel.sh/v1",
        key: "AI_GATEWAY_API_KEY",
    },
    ChatProviderDef {
        id: "baseten",
        name: "Baseten",
        api: "openai",
        base: "https://inference.baseten.co/v1",
        key: "BASETEN_API_KEY",
    },
    ChatProviderDef {
        id: "ant-ling",
        name: "Ant Ling",
        api: "openai",
        base: "https://api.ant-ling.com/v1",
        key: "ANT_LING_API_KEY",
    },
    ChatProviderDef {
        id: "meta",
        name: "Meta",
        api: "openai",
        base: "https://api.meta.ai/v1",
        key: "META_API_KEY",
    },
];

fn models_url_for(api: &str, base: &str) -> String {
    let b = base.trim_end_matches('/');
    match api {
        "anthropic" => format!("{b}/v1/models?limit=1000"),
        "google" => format!("{b}/models?pageSize=1000"),
        _ => format!("{b}/models"),
    }
}

fn chat_url_for(api: &str, base: &str) -> String {
    let b = base.trim_end_matches('/');
    match api {
        "anthropic" => format!("{b}/v1/messages"),
        "google" => b.to_string(),
        _ => format!("{b}/chat/completions"),
    }
}

fn find_provider(id: &str) -> Option<Value> {
    if id == "typesafe" {
        return Some(json!({
            "id": "typesafe",
            "kind": "decision",
            "api": "decision",
            "base": "",
            "name": "TypeSafe Jev",
            "key": "TYPESAFE_API_KEY",
            "modelsUrl": "https://api.typesafe.ai/v1/models",
            "chatUrl": "https://api.typesafe.ai/v1/systemone",
            "decisionUrl": "https://api.typesafe.ai/v1/systemone",
        }));
    }
    CHAT_PROVIDERS.iter().find(|p| p.id == id).map(|p| {
        let base = p.base.trim_end_matches('/');
        json!({
            "id": p.id,
            "kind": "chat",
            "api": p.api,
            "base": base,
            "name": p.name,
            "key": p.key,
            "modelsUrl": models_url_for(p.api, base),
            "chatUrl": chat_url_for(p.api, base),
        })
    })
}

/// Ordered provider catalogue metadata returned to Settings UI and chat targets.
pub fn catalog() -> Vec<Value> {
    let mut out: Vec<Value> = CHAT_PROVIDERS
        .iter()
        .filter_map(|p| find_provider(p.id))
        .collect();
    if let Some(ts) = find_provider("typesafe") {
        out.push(ts);
    }
    out
}

fn flag_bool(v: Option<&Value>) -> Option<bool> {
    let v = v?;
    if let Some(b) = v.as_bool() {
        return Some(b);
    }
    v.get("supported").and_then(Value::as_bool)
}

/// Determine whether a provider model descriptor accepts image inputs.
pub fn takes_pictures(m: &Value) -> Option<bool> {
    let obj = m.as_object()?;
    let lists: [Option<&Value>; 7] = [
        obj.get("modalities").and_then(|v| v.get("input")),
        obj.get("modalities").filter(|v| v.is_array()),
        obj.get("input_modalities"),
        obj.get("inputModalities"),
        obj.get("supported_input_modalities"),
        obj.get("architecture")
            .and_then(|v| v.get("input_modalities")),
        obj.get("capabilities")
            .and_then(|v| v.get("input_modalities")),
    ];
    for candidate in lists.into_iter().flatten() {
        if let Some(arr) = candidate.as_array()
            && !arr.is_empty()
        {
            return Some(
                arr.iter()
                    .any(|x| IMAGE_WORD_RE.is_match(x.as_str().unwrap_or(&x.to_string()))),
            );
        }
    }
    let modality = obj
        .get("architecture")
        .and_then(|v| v.get("modality"))
        .and_then(Value::as_str)
        .or_else(|| obj.get("modality").and_then(Value::as_str))
        .unwrap_or("");
    if !modality.is_empty() {
        let input_side = modality.split("->").next().unwrap_or("");
        return Some(IMAGE_WORD_RE.is_match(input_side));
    }
    let caps = obj.get("capabilities").and_then(Value::as_object);
    let checks = [
        caps.and_then(|c| c.get("vision")),
        caps.and_then(|c| c.get("image_input")),
        caps.and_then(|c| c.get("images")),
        caps.and_then(|c| c.get("image")),
        obj.get("supports_vision"),
        obj.get("supportsVision"),
        obj.get("vision"),
    ];
    for c in checks {
        if let Some(f) = flag_bool(c) {
            return Some(f);
        }
    }
    None
}

/// Build GET URL + HTTP auth headers for probing/listing a provider's `/models` endpoint.
pub fn models_request(id: &str, key: &str) -> Option<Value> {
    let p = find_provider(id)?;
    let url = p.get("modelsUrl").and_then(Value::as_str)?;
    let api = p.get("api").and_then(Value::as_str).unwrap_or("openai");
    let mut headers = serde_json::Map::new();
    headers.insert("Accept".to_string(), json!("application/json"));
    match api {
        "anthropic" => {
            headers.insert("x-api-key".to_string(), json!(key));
            headers.insert("anthropic-version".to_string(), json!("2023-06-01"));
        }
        "google" => {
            headers.insert("x-goog-api-key".to_string(), json!(key));
        }
        _ => {
            headers.insert("Authorization".to_string(), json!(format!("Bearer {key}")));
        }
    }
    Some(json!({ "url": url, "headers": Value::Object(headers) }))
}

/// Normalize raw JSON payload returned from any provider `/models` listing.
pub fn parse_models_response(body: &Value) -> Vec<Value> {
    let rows: Vec<Value> = if let Some(arr) = body.get("data").and_then(Value::as_array) {
        arr.clone()
    } else if let Some(arr) = body.get("models").and_then(Value::as_array) {
        arr.clone()
    } else if let Some(obj) = body.get("models").and_then(Value::as_object) {
        obj.values().cloned().collect()
    } else {
        Vec::new()
    };

    let mut models = Vec::new();
    let mut seen = HashSet::new();
    for m in rows {
        if m.is_null() || m == Value::Bool(false) {
            continue;
        }
        if let Some(mtype) = m.get("type").and_then(Value::as_str)
            && matches!(
                mtype.to_ascii_lowercase().as_str(),
                "decision" | "embedding" | "audio" | "image"
            )
        {
            continue;
        }
        if let Some(methods) = m
            .get("supportedGenerationMethods")
            .and_then(Value::as_array)
            && !methods
                .iter()
                .any(|x| x.as_str() == Some("generateContent"))
        {
            continue;
        }
        let raw = if let Some(s) = m.as_str() {
            s
        } else if let Some(s) = m.get("id").and_then(Value::as_str) {
            s
        } else if let Some(s) = m.get("name").and_then(Value::as_str) {
            s.strip_prefix("models/").unwrap_or(s)
        } else {
            ""
        };
        let model_id = raw.trim();
        if model_id.is_empty() || seen.contains(model_id) || NOT_CHAT_RE.is_match(model_id) {
            continue;
        }
        seen.insert(model_id.to_string());
        let label = m
            .get("display_name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                m.get("displayName")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| {
                m.get("name")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && !s.starts_with("models/"))
            })
            .unwrap_or(model_id);
        let mut entry = json!({ "id": model_id, "name": label });
        if let Some(v) = takes_pictures(&m) {
            entry["vision"] = json!(v);
        }
        models.push(entry);
    }
    models
}

/// Resolve endpoint descriptor for `id` (`"chat"` or `"decision"` kind).
pub fn target_meta(id: &str, kind: &str) -> Option<Value> {
    let mut p = find_provider(id)?;
    if p.get("kind").and_then(Value::as_str) != Some(kind) {
        return None;
    }
    let url = match kind {
        "decision" => p.get("decisionUrl").and_then(Value::as_str),
        _ => p.get("chatUrl").and_then(Value::as_str),
    }
    .map(str::to_string);
    if let (Some(u), Some(obj)) = (url, p.as_object_mut()) {
        obj.insert("url".to_string(), json!(u));
    }
    Some(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_meta_sets_url_for_chat_and_decision() {
        let oc = target_meta("opencode-go", "chat").expect("opencode-go chat target");
        assert_eq!(
            oc.get("url").and_then(Value::as_str),
            Some("https://opencode.ai/zen/go/v1/chat/completions")
        );
        assert_eq!(
            oc.get("chatUrl").and_then(Value::as_str),
            Some("https://opencode.ai/zen/go/v1/chat/completions")
        );

        let ts = target_meta("typesafe", "decision").expect("typesafe decision target");
        assert_eq!(
            ts.get("url").and_then(Value::as_str),
            Some("https://api.typesafe.ai/v1/systemone")
        );
    }

    #[test]
    fn parse_models_skips_decision_type() {
        let body = json!({
            "data": [
                { "id": "deepseek-v4.1-flash", "name": "DeepSeek V4.1 Flash", "type": "chat" },
                { "id": "jev-1.14", "name": "Jev 1.14", "type": "decision" },
                { "id": "gpt-6-luna-decision", "type": "decision" }
            ]
        });
        let parsed = parse_models_response(&body);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0]["id"], "deepseek-v4.1-flash");
    }
}
