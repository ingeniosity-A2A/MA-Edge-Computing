//! Node configuration for the Omnibus runtime plane.
//!
//! Defaults mirror the reference blueprint: a Samsung Galaxy S26 Ultra
//! terminal on Wi-Fi, an OCI private VM (`bmccray02`) reachable at its
//! Tailscale overlay address, a Termux loopback node on the phone itself,
//! and a Telnyx BYOC number pair for talk & text.  Every field can be
//! overridden from the environment with a `BEEPER_*` variable so the same
//! binary runs unchanged on the cloud node, in Termux or on a dev box.

use std::env;
use std::path::PathBuf;

/// Where an app-less dashboard card routes its traffic.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    /// The OCI VM over the Tailscale overlay (100.x.y.z).
    Cloud,
    /// The on-device Termux loopback node (127.0.0.1).
    Termux,
}

impl Target {
    /// Parse a target name, as used on the command line.
    pub fn parse(s: &str) -> Option<Target> {
        match s.to_ascii_lowercase().as_str() {
            "cloud" | "oci" => Some(Target::Cloud),
            "termux" | "local" => Some(Target::Termux),
            _ => None,
        }
    }

    /// Lower-case name of the target.
    pub fn name(&self) -> &'static str {
        match self {
            Target::Cloud => "cloud",
            Target::Termux => "termux",
        }
    }
}

/// Full runtime configuration of one Omnibus node.
#[derive(Debug, Clone)]
pub struct NodeConfig {
    /// Display name of this node (used by the dashboard and VCards).
    pub node_name: String,
    /// Organization stamped onto generated VCards.
    pub org: String,
    /// Tailscale overlay IP of the OCI VM (100.x.y.z).
    pub tailscale_ip: String,
    /// Address the receiver server binds to.
    pub bind_addr: String,
    /// Address of the on-device Termux loopback node.
    pub termux_addr: String,
    /// Directory ingested telemetry payloads are stored in.
    pub upload_dir: PathBuf,
    /// Path of the append-only event ledger (long-term memory).
    pub ledger_path: PathBuf,
    /// Provisioned Telnyx DID the framework sends SMS from.
    pub sms_from: String,
    /// Demo destination number wired into dashboard quick actions.
    pub sms_demo_to: String,
    /// SIP bridge target dialled by the "Initiate Voice" action.
    pub sip_target: String,
    /// Optional bearer token; when set, mutating endpoints require it.
    pub auth_token: Option<String>,
}

impl Default for NodeConfig {
    fn default() -> Self {
        NodeConfig {
            node_name: "Omnibus Terminal Node-01".to_string(),
            org: "2nd Cybernetic Framework".to_string(),
            tailscale_ip: "100.129.159.107".to_string(),
            bind_addr: "0.0.0.0:8080".to_string(),
            termux_addr: "127.0.0.1:8080".to_string(),
            upload_dir: PathBuf::from("omnibus_vault/incoming_images"),
            ledger_path: PathBuf::from("omnibus_ledger.jsonl"),
            sms_from: "+14045550199".to_string(),
            sms_demo_to: "+14045550100".to_string(),
            sip_target: "control_plane@100.129.159.107".to_string(),
            auth_token: None,
        }
    }
}

impl NodeConfig {
    /// Build the configuration from `BEEPER_*` environment overrides.
    ///
    /// | variable | field |
    /// |---|---|
    /// | `BEEPER_NODE_NAME` | `node_name` |
    /// | `BEEPER_ORG` | `org` |
    /// | `BEEPER_TAILSCALE_IP` | `tailscale_ip` |
    /// | `BEEPER_BIND` | `bind_addr` |
    /// | `BEEPER_TERMUX_ADDR` | `termux_addr` |
    /// | `BEEPER_UPLOAD_DIR` | `upload_dir` |
    /// | `BEEPER_LEDGER_PATH` | `ledger_path` |
    /// | `BEEPER_SMS_FROM` | `sms_from` |
    /// | `BEEPER_SMS_DEMO_TO` | `sms_demo_to` |
    /// | `BEEPER_SIP_TARGET` | `sip_target` |
    /// | `BEEPER_TOKEN` | `auth_token` |
    pub fn from_env() -> NodeConfig {
        let mut cfg = NodeConfig::default();
        let s = |k: &str| env::var(k).ok().filter(|v| !v.is_empty());
        if let Some(v) = s("BEEPER_NODE_NAME") {
            cfg.node_name = v;
        }
        if let Some(v) = s("BEEPER_ORG") {
            cfg.org = v;
        }
        if let Some(v) = s("BEEPER_TAILSCALE_IP") {
            cfg.tailscale_ip = v;
        }
        if let Some(v) = s("BEEPER_BIND") {
            cfg.bind_addr = v;
        }
        if let Some(v) = s("BEEPER_TERMUX_ADDR") {
            cfg.termux_addr = v;
        }
        if let Some(v) = s("BEEPER_UPLOAD_DIR") {
            cfg.upload_dir = PathBuf::from(v);
        }
        if let Some(v) = s("BEEPER_LEDGER_PATH") {
            cfg.ledger_path = PathBuf::from(v);
        }
        if let Some(v) = s("BEEPER_SMS_FROM") {
            cfg.sms_from = v;
        }
        if let Some(v) = s("BEEPER_SMS_DEMO_TO") {
            cfg.sms_demo_to = v;
        }
        if let Some(v) = s("BEEPER_SIP_TARGET") {
            cfg.sip_target = v;
        }
        if let Some(v) = s("BEEPER_TOKEN") {
            cfg.auth_token = Some(v);
        }
        cfg
    }

    /// Base HTTP URL of this node for a given target.
    pub fn base_url(&self, target: Target) -> String {
        match target {
            Target::Cloud => format!("http://{}:{}", self.tailscale_ip, self.port()),
            Target::Termux => {
                let termux = self.termux_addr.replace("0.0.0.0", "127.0.0.1");
                format!("http://{}", termux)
            }
        }
    }

    /// Extract the numeric port from `bind_addr`.
    pub fn port(&self) -> u16 {
        self.bind_addr
            .rsplit(':')
            .next()
            .and_then(|p| p.parse().ok())
            .unwrap_or(8080)
    }

    /// SMS dispatch URL used by dashboard quick actions.
    pub fn sms_url(&self, target: Target, to: &str, msg: &str) -> String {
        let token = match &self.auth_token {
            Some(t) => format!("&token={}", crate::httpd::percent_encode_query(t)),
            None => String::new(),
        };
        format!(
            "{}/sms?to={}&msg={}{}",
            self.base_url(target),
            crate::httpd::percent_encode_query(to),
            crate::httpd::percent_encode_query(msg),
            token
        )
    }

    /// Telemetry upload URL used by the dashboard upload widget.
    pub fn upload_url(&self, target: Target) -> String {
        let token = match &self.auth_token {
            Some(t) => format!("?token={}", crate::httpd::percent_encode_query(t)),
            None => String::new(),
        };
        format!("{}/upload{}", self.base_url(target), token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_the_blueprint() {
        let cfg = NodeConfig::default();
        assert_eq!(cfg.tailscale_ip, "100.129.159.107");
        assert_eq!(cfg.bind_addr, "0.0.0.0:8080");
        assert_eq!(cfg.termux_addr, "127.0.0.1:8080");
        assert_eq!(cfg.sms_from, "+14045550199");
        assert_eq!(cfg.sms_demo_to, "+14045550100");
        assert_eq!(cfg.sip_target, "control_plane@100.129.159.107");
    }

    #[test]
    fn url_building() {
        let cfg = NodeConfig::default();
        assert_eq!(
            cfg.base_url(Target::Cloud),
            "http://100.129.159.107:8080"
        );
        assert_eq!(cfg.base_url(Target::Termux), "http://127.0.0.1:8080");
        let sms = cfg.sms_url(Target::Cloud, "+14045550100", "Hello World");
        assert!(
            sms.starts_with("http://100.129.159.107:8080/sms?to=%2B14045550100&msg=Hello%20World"),
            "unexpected sms url: {}",
            sms
        );
        assert_eq!(
            cfg.upload_url(Target::Termux),
            "http://127.0.0.1:8080/upload"
        );

        // Entry tokens are percent-encoded into URLs.
        let mut auth = NodeConfig::default();
        auth.auth_token = Some("t&ok en".to_string());
        assert!(
            auth.upload_url(Target::Cloud)
                .ends_with("/upload?token=t%26ok%20en")
        );
    }

    #[test]
    fn target_parsing() {
        assert_eq!(Target::parse("cloud"), Some(Target::Cloud));
        assert_eq!(Target::parse("TERMUX"), Some(Target::Termux));
        assert_eq!(Target::parse("local"), Some(Target::Termux));
        assert_eq!(Target::parse("mars"), None);
    }
}
