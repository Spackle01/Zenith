//! HTTP Retry-After header parsing & deterministic jittered backoff policy
//! adapted from `openai/codex` (`responses_retry.rs`).

use chrono::{DateTime, Utc};

const MAX_RETRY_DELAY_MS: u64 = 60_000;

/// Parse HTTP `Retry-After` header (integer/float seconds or RFC-2822 / HTTP date) into milliseconds, capped at 60s.
pub fn parse_retry_after_ms(header: Option<&str>, now_ms: i64) -> u64 {
    let Some(raw) = header.map(str::trim).filter(|s| !s.is_empty()) else {
        return 0;
    };
    if let Ok(secs) = raw.parse::<f64>()
        && secs.is_finite()
        && secs >= 0.0
    {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let ms = (secs * 1000.0).round() as u64;
        return ms.min(MAX_RETRY_DELAY_MS);
    }
    if let Ok(dt) = DateTime::parse_from_rfc2822(raw) {
        let target_ms = dt.with_timezone(&Utc).timestamp_millis();
        let diff = target_ms.saturating_sub(now_ms);
        return u64::try_from(diff.max(0))
            .unwrap_or(0)
            .min(MAX_RETRY_DELAY_MS);
    }
    0
}

/// Compute bounded wait delay honoring both `retry_after_ms` and deterministic ±15% jitter factor `[0.0..=1.0]`.
pub fn compute_retry_wait_ms(base_ms: u64, retry_after_ms: u64, jitter_unit: f64) -> u64 {
    let factor = 0.85 + jitter_unit.clamp(0.0, 1.0) * 0.30;
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss
    )]
    let jittered = (base_ms as f64 * factor).round() as u64;
    jittered.max(retry_after_ms).min(MAX_RETRY_DELAY_MS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_seconds_and_rfc2822_retry_after() {
        assert_eq!(parse_retry_after_ms(Some("4.5"), 0), 4500);
        assert_eq!(parse_retry_after_ms(Some("999"), 0), 60_000);
        assert_eq!(compute_retry_wait_ms(1000, 3200, 0.5), 3200);
        assert_eq!(compute_retry_wait_ms(1000, 0, 0.0), 850);
    }
}
