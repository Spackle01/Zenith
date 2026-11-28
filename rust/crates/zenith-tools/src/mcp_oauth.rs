//! Pure OAuth 2.1 + PKCE helper logic for network MCP servers matching `app/mcp-oauth.cjs`.

use regex::Regex;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::LazyLock;

static BEARER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)^\s*Bearer\b\s*(.*)$").expect("bearer re"));
static PARAM_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"([A-Za-z_]+)="([^"]*)""#).expect("param re"));

#[must_use]
pub fn parse_challenge(header: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Some(cap) = BEARER_RE.captures(header) else {
        return out;
    };
    for p in PARAM_RE.captures_iter(&cap[1]) {
        out.insert(p[1].to_ascii_lowercase(), p[2].to_string());
    }
    out
}

/// Remove URL `#fragment` and trailing `/` for RFC 8707 `resource` identification.
#[must_use]
pub fn canonical_resource(url: &str) -> String {
    let no_frag = url.split('#').next().unwrap_or(url);
    no_frag.trim_end_matches('/').to_string()
}

/// Validate that a metadata/endpoint URL is HTTPS or loopback HTTP.
///
/// # Errors
/// Returns an error if the URL scheme/host is invalid.
pub fn check_endpoint(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("https://") {
        if s.len() <= 8 {
            return Err(format!("Not a valid URL: {raw}"));
        }
        return Ok(s.to_string());
    }
    if let Some(rest) = lower.strip_prefix("http://") {
        let host = rest.split('/').next().unwrap_or("");
        let hostname = host.split(':').next().unwrap_or("");
        if matches!(hostname, "127.0.0.1" | "localhost" | "[::1]") || host.starts_with("[::1]") {
            return Ok(s.to_string());
        }
        return Err("An MCP sign-in address must be https (or http on this computer).".to_string());
    }
    Err(format!("Not a valid URL: {raw}"))
}

#[must_use]
pub fn prm_urls(origin: &str, pathname: &str, resource_metadata: Option<&str>) -> Vec<String> {
    if let Some(u) = resource_metadata.filter(|s| !s.is_empty()) {
        return vec![u.to_string()];
    }
    let clean = if pathname == "/" {
        ""
    } else {
        pathname.trim_end_matches('/')
    };
    vec![
        format!("{origin}/.well-known/oauth-protected-resource{clean}"),
        format!("{origin}/.well-known/oauth-protected-resource"),
    ]
}

#[must_use]
pub fn auth_server_urls(origin: &str, pathname: &str) -> Vec<String> {
    let clean = if pathname == "/" {
        ""
    } else {
        pathname.trim_end_matches('/')
    };
    vec![
        format!("{origin}/.well-known/oauth-authorization-server{clean}"),
        format!("{origin}/.well-known/openid-configuration{clean}"),
        format!("{origin}{clean}/.well-known/openid-configuration"),
    ]
}

fn opt_str_field<'a>(v: Option<&'a Value>, k: &str) -> &'a str {
    v.and_then(|o| o.get(k))
        .and_then(Value::as_str)
        .unwrap_or("")
}

#[must_use]
pub fn record_of(payload: &Value, prev: Option<&Value>, extra: &Value, now_ms: i64) -> Value {
    let access = opt_str_field(Some(payload), "access_token");
    let refresh = payload
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|x| !x.is_empty())
        .or_else(|| prev.and_then(|p| p.get("refresh")).and_then(Value::as_str))
        .unwrap_or("");
    let exp_secs = payload.get("expires_in").and_then(Value::as_i64).unwrap_or(0);
    let expires_at = if exp_secs > 0 {
        now_ms + exp_secs * 1000
    } else {
        0
    };
    let pick = |k: &str| {
        let p = opt_str_field(prev, k);
        if p.is_empty() {
            opt_str_field(Some(extra), k)
        } else {
            p
        }
        .to_string()
    };
    json!({
        "access": access,
        "refresh": refresh,
        "expiresAt": expires_at,
        "clientId": pick("clientId"),
        "clientSecret": pick("clientSecret"),
        "tokenEndpoint": pick("tokenEndpoint"),
        "resource": pick("resource"),
    })
}

/// Validate OAuth authorization server metadata (`authorization_endpoint`, `token_endpoint`, PKCE S256).
pub fn validate_discovery_meta(p: &Value) -> Result<Value, String> {
    let meta = &p["meta"];
    for k in ["authorization_endpoint", "token_endpoint"] {
        let Some(url) = meta.get(k).and_then(Value::as_str) else {
            return Err(format!(
                "The sign-in server does not name its {}.",
                k.replace('_', " ")
            ));
        };
        crate::mcp::check_endpoint(url)?;
    }
    if let Some(reg) = meta
        .get("registration_endpoint")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        crate::mcp::check_endpoint(reg)?;
    }
    if let Some(methods) = meta
        .get("code_challenge_methods_supported")
        .and_then(Value::as_array)
        && !methods.iter().any(|v| v.as_str() == Some("S256"))
    {
        return Err("The sign-in server does not support PKCE (S256), which is required.".to_string());
    }
    let challenge_scope = p["challenge"]["scope"].as_str().unwrap_or("");
    let scope = if challenge_scope.is_empty() {
        p["prm"]["scopes_supported"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default()
    } else {
        challenge_scope.to_string()
    };
    Ok(json!({ "scope": scope }))
}

/// Build an OAuth callback HTML page (`mcp-oauth.cjs` `listenForCode`).
#[must_use]
pub fn callback_html(text: &str) -> String {
    format!(
        "<!doctype html><meta charset=\"utf-8\"><title>Zenith</title><body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh;color:#222\"><p>{text}</p>"
    )
}

/// Format an OAuth registration or token endpoint failure message.
#[must_use]
pub fn format_oauth_error(kind: &str, status: u16, body: &Value) -> String {
    let prefix = if kind == "register" {
        "The sign-in server refused the registration"
    } else {
        "The sign-in server did not give a token"
    };
    let detail = body
        .get("error_description")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| body.get("error").and_then(Value::as_str).filter(|s| !s.is_empty()));
    if let Some(d) = detail {
        format!("{prefix}: {d}.")
    } else {
        format!("{prefix} (HTTP {status}).")
    }
}

#[cfg(test)]
mod oauth_extra_tests {
    use super::*;

    #[test]
    fn oauth_meta_and_error_formatting() {
        let ok = validate_discovery_meta(&json!({
            "meta": {
                "authorization_endpoint": "https://auth.example.com/authorize",
                "token_endpoint": "https://auth.example.com/token",
                "code_challenge_methods_supported": ["S256"]
            },
            "challenge": {},
            "prm": { "scopes_supported": ["read", "write"] }
        }))
        .expect("valid meta");
        assert_eq!(ok["scope"], json!("read write"));
        assert_eq!(
            format_oauth_error("token", 400, &json!({ "error": "invalid_grant" })),
            "The sign-in server did not give a token: invalid_grant."
        );
    }
}
