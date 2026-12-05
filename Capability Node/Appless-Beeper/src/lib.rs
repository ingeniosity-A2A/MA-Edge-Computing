//! # beeper — Omnibus node of the 2nd Cybernetic Framework
//!
//! An app-less, network-agnostic platform node in a single Rust crate:
//! the intelligence layer is decoupled from the restricted phone
//! hardware and served over Wi-Fi through VCard entry points, while
//! talk & text travel over a BYOC (Bring-Your-Own-Carrier) API instead
//! of the locked cellular baseband.
//!
//! ```text
//! [ S26 Ultra Terminal ]  (Wi-Fi transport layer)
//!    |
//!    v
//! [ Cloudflare Edge / WAF ]          (optional, in front of the OCI VM)
//!    |
//!    v
//! [ OCI Private VM "Exoskeleton" ]   (Tailscale overlay, 100.x.y.z)
//!    |--> Omnibus runtime plane      <- this crate (`beeper serve`)
//!    |--> short-term memory ring    <- `store::Ledger` (bounded ring)
//!    |--> long-term memory          <- `store::Ledger` (JSONL; DuckDB-friendly)
//!    |--> BYOC SMS dispatch         <- `sms::*` (Telnyx / gateway / dry-run)
//!    |--> app-less entry points     <- `vcard` + `dashboard` (embedded data: UI)
//! ```
//!
//! ## What runs where
//!
//! * **OCI VM (`beeper serve`)** — the receiver: serves the CSR dashboard,
//!   the SDUI schema and page, ingests multipart telemetry uploads and
//!   dispatches real SMS through a carrier provider.
//! * **Termux (`beeper serve --bind 127.0.0.1:8080`)** — the same binary
//!   as the on-device loopback node the dashboards fall back to.
//! * **Anywhere (`beeper vcard`)** — generates the `.vcf` contact files
//!   that carry the whole dashboard UI inside a single `URL` property.
//!
//! ## Example
//!
//! ```no_run
//! use std::sync::Arc;
//! use beeper::config::NodeConfig;
//! use beeper::sms::DryRunProvider;
//! use beeper::store::Ledger;
//! use beeper::App;
//!
//! let cfg = NodeConfig::from_env();
//! let provider = Arc::new(DryRunProvider);
//! let ledger = Ledger::open(&cfg.ledger_path).expect("ledger");
//! let app = Arc::new(App::new(cfg, provider, ledger));
//!
//! let handler: beeper::httpd::Handler = Arc::new(move |req| app.route(req));
//! beeper::httpd::Server::bind("0.0.0.0:8080")
//!     .expect("bind")
//!     .run(handler)
//!     .expect("serve");
//! ```

pub mod app;
pub mod config;
pub mod dashboard;
pub mod httpd;
pub mod json;
pub mod multipart;
pub mod sdui;
pub mod sms;
pub mod store;
pub mod vcard;

pub use app::App;
pub use config::{NodeConfig, Target};
pub use store::{Ledger, Stats};

/// Crate version (from `Cargo.toml`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
