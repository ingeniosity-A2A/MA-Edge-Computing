//! Bring-Your-Own-Carrier (BYOC) SMS dispatch.
//!
//! The framework routes real-world text traffic over the working Wi-Fi
//! layer instead of the locked cellular baseband: an inbound `/sms`
//! request on the Omnibus runtime plane (VCard tap, dashboard action or
//! curl) is forwarded to a carrier API and delivered as a regular SMS to
//! any real destination phone.
//!
//! Three interchangeable providers implement [`SmsProvider`]:
//!
//! * [`DryRunProvider`] — the default: validates and records the
//!   dispatch in the ledger without touching the carrier network
//!   (lab-safe).
//! * [`WebhookGatewayProvider`] — POSTs the Telnyx-shaped JSON payload to
//!   any plain-HTTP gateway on the overlay: a Cloudflare Worker relay in
//!   front of the Telnyx Messages API, the Termux:API bridge on the phone
//!   itself, or any BYOC webhook.
//! * `TelnyxProvider` (behind the `telnyx` feature) — the direct HTTPS
//!   Telnyx v2 Messages client with bearer authentication.

use std::sync::atomic::{AtomicU64, Ordering};

use crate::json::Value;

/// A dispatch request: `from` is the provisioned DID of the node, `to`
/// the real destination phone, `text` the message body.
#[derive(Debug, Clone, PartialEq)]
pub struct SmsMessage {
    pub from: String,
    pub to: String,
    pub text: String,
}

impl SmsMessage {
    /// Build a message, normalizing the destination to E.164 (`+`
    /// followed by digits).
    pub fn new(from: &str, to: &str, text: &str) -> Result<SmsMessage, String> {
        let from = normalize_e164(from).ok_or_else(|| "invalid 'from' number".to_string())?;
        let to = normalize_e164(to).ok_or_else(|| "invalid 'to' number".to_string())?;
        let text = text.trim();
        if text.is_empty() {
            return Err("message text must not be empty".to_string());
        }
        if text.len() > 1600 {
            return Err("message text exceeds 1600 characters".to_string());
        }
        Ok(SmsMessage {
            from,
            to,
            text: text.to_string(),
        })
    }

    /// Serialize into the Telnyx Messages API payload shape.
    pub fn to_payload(&self) -> Value {
        Value::obj(vec![
            ("from".to_string(), Value::s(self.from.clone())),
            ("to".to_string(), Value::s(self.to.clone())),
            ("text".to_string(), Value::s(self.text.clone())),
        ])
    }
}

/// Normalize a phone number to E.164: strip formatting and keep only the
/// digits, anchored with a leading `+`.
pub fn normalize_e164(raw: &str) -> Option<String> {
    let digits: String = raw.trim().chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 8 || digits.len() > 15 {
        return None;
    }
    Some(format!("+{}", digits))
}

/// Proof of a successful dispatch.
#[derive(Debug, Clone, PartialEq)]
pub struct DispatchReceipt {
    /// Which provider handled the dispatch.
    pub provider: String,
    /// Carrier message id (or a locally minted id for gateway/dry-run).
    pub id: String,
    /// Human-readable status line.
    pub status: String,
}

impl DispatchReceipt {
    pub fn to_json(&self) -> Value {
        Value::obj(vec![
            ("provider".to_string(), Value::s(self.provider.clone())),
            ("id".to_string(), Value::s(self.id.clone())),
            ("status".to_string(), Value::s(self.status.clone())),
        ])
    }
}

/// A carrier-side SMS dispatch backend.
pub trait SmsProvider: Send + Sync {
    /// Provider name, recorded in receipts and the ledger.
    fn name(&self) -> &'static str;

    /// Dispatch one message.
    fn send(&self, message: &SmsMessage) -> Result<DispatchReceipt, String>;
}

static DISPATCH_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Mint a locally unique id (used by dry-run and gateway providers when
/// the upstream response carries no id).
fn mint_id(prefix: &str) -> String {
    let n = DISPATCH_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    format!("{}-{:x}{:04x}", prefix, nanos, n & 0xffff)
}

/// Lab-safe provider: validates and mints a receipt without sending
/// anything over the carrier network.
#[derive(Debug, Clone, Default)]
pub struct DryRunProvider;

impl SmsProvider for DryRunProvider {
    fn name(&self) -> &'static str {
        "dry-run"
    }

    fn send(&self, message: &SmsMessage) -> Result<DispatchReceipt, String> {
        Ok(DispatchReceipt {
            provider: self.name().to_string(),
            id: mint_id("dry"),
            status: format!(
                "Dry-run dispatch recorded ({} -> {}) — no carrier traffic generated",
                message.from, message.to
            ),
        })
    }
}

/// POSTs the message to a Telnyx-shaped webhook gateway over plain HTTP
/// (e.g. a Cloudflare Worker relay on the overlay, the Termux:API bridge,
/// or any BYOC webhook endpoint).
#[derive(Debug, Clone)]
pub struct WebhookGatewayProvider {
    /// Gateway URL, e.g. `http://100.129.159.107:9090/telnyx-relay`.
    pub endpoint: String,
    /// Optional bearer token for the gateway.
    pub token: Option<String>,
}

impl WebhookGatewayProvider {
    pub fn new(endpoint: &str, token: Option<&str>) -> WebhookGatewayProvider {
        WebhookGatewayProvider {
            endpoint: endpoint.to_string(),
            token: token.map(|t| t.to_string()),
        }
    }
}

impl SmsProvider for WebhookGatewayProvider {
    fn name(&self) -> &'static str {
        "webhook-gateway"
    }

    fn send(&self, message: &SmsMessage) -> Result<DispatchReceipt, String> {
        let body = message.to_payload().to_json();
        let (status, response) =
            crate::httpd::http_post_json(&self.endpoint, &body, self.token.as_deref())?;
        if !(200..300).contains(&status) {
            return Err(format!("gateway returned HTTP {}: {}", status, response));
        }
        let id = crate::json::parse(&response)
            .ok()
            .and_then(|v| v.get("id").and_then(|i| i.as_str().map(|s| s.to_string())))
            .unwrap_or_else(|| mint_id("gateway"));
        Ok(DispatchReceipt {
            provider: self.name().to_string(),
            id,
            status: "Dispatched via webhook gateway".to_string(),
        })
    }
}

/// Direct HTTPS Telnyx v2 Messages client.  Requires building with
/// `--features telnyx` (pulls in the `ureq` TLS stack); keeps the
/// default build dependency-free.
#[cfg(feature = "telnyx")]
#[derive(Debug, Clone)]
pub struct TelnyxProvider {
    /// Telnyx API v2 base (default `https://api.telnyx.com`).
    pub api_base: String,
    /// API key with Messaging permissions.
    pub api_key: String,
}

#[cfg(feature = "telnyx")]
impl TelnyxProvider {
    pub fn new(api_key: &str) -> TelnyxProvider {
        TelnyxProvider {
            api_base: "https://api.telnyx.com".to_string(),
            api_key: api_key.to_string(),
        }
    }

    pub fn with_api_base(mut self, base: &str) -> TelnyxProvider {
        self.api_base = base.to_string();
        self
    }
}

#[cfg(feature = "telnyx")]
impl SmsProvider for TelnyxProvider {
    fn name(&self) -> &'static str {
        "telnyx"
    }

    fn send(&self, message: &SmsMessage) -> Result<DispatchReceipt, String> {
        let url = format!("{}/v2/messages", self.api_base);
        let response = ureq::post(&url)
            .set("Authorization", &format!("Bearer {}", self.api_key))
            .set("Content-Type", "application/json")
            .send_string(&message.to_payload().to_json())
            .map_err(|e| format!("telnyx request failed: {}", e))?;
        let status = response.status();
        let body = response
            .into_string()
            .map_err(|e| format!("telnyx response read failed: {}", e))?;
        let parsed =
            crate::json::parse(&body).map_err(|e| format!("telnyx response not JSON: {}", e))?;
        let id = parsed
            .get("data")
            .and_then(|d| d.get("id"))
            .and_then(|i| i.as_str())
            .unwrap_or("unknown")
            .to_string();
        if status >= 400 {
            return Err(format!("telnyx returned HTTP {}: {}", status, body));
        }
        Ok(DispatchReceipt {
            provider: self.name().to_string(),
            id,
            status: "Dispatched via Tailscale Matrix to the carrier network".to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_numbers() {
        assert_eq!(
            normalize_e164("+1 (404) 555-0199"),
            Some("+14045550199".to_string())
        );
        assert_eq!(normalize_e164("4045550199"), Some("+4045550199".to_string()));
        assert_eq!(normalize_e164(""), None);
        assert_eq!(normalize_e164("123456"), None);
    }

    #[test]
    fn builds_valid_messages() {
        let msg = SmsMessage::new("+14045550199", "+1 (404) 555-0100", "  System Check: Hello  ")
            .unwrap();
        assert_eq!(msg.from, "+14045550199");
        assert_eq!(msg.to, "+14045550100");
        assert_eq!(msg.text, "System Check: Hello");
        assert!(SmsMessage::new("+14045550199", "+14045550100", "   ").is_err());
        assert!(SmsMessage::new("+14045550199", "abc", "hi").is_err());
    }

    #[test]
    fn payload_is_telnyx_shaped() {
        let msg = SmsMessage::new("+14045550199", "+14045550100", "Hello").unwrap();
        let payload = msg.to_payload().to_json();
        assert_eq!(
            payload,
            r#"{"from":"+14045550199","text":"Hello","to":"+14045550100"}"#
        );
    }

    #[test]
    fn dry_run_mints_receipts() {
        let msg = SmsMessage::new("+14045550199", "+14045550100", "Hello").unwrap();
        let provider = DryRunProvider;
        let receipt = provider.send(&msg).unwrap();
        assert_eq!(receipt.provider, "dry-run");
        assert!(receipt.id.starts_with("dry-"));
        assert!(receipt.status.contains("no carrier traffic"));
        let receipt2 = provider.send(&msg).unwrap();
        assert_ne!(receipt.id, receipt2.id);
    }
}
