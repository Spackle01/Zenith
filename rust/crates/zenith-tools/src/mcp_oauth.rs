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
