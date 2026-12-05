//! The Omnibus runtime plane: one node's full application surface.
//!
//! [`App`] wires the configuration, an [`SmsProvider`] and the storage
//! rings ([`Ledger`]) into a request router that serves every endpoint
//! the blueprint defines:
//!
//! | route | method | blueprint role |
//! |---|---|---|
//! | `/` | GET | CSR dashboard (the hardcoded core view) |
//! | `/ui/main` | GET | SDUI page, rendered server-side from the schema |
//! | `/ui/schema` | GET | the SDUI component layout schema (JSON) |
//! | `/vcard` | GET | generated `.vcf` (cloud or Termux variant) |
//! | `/sms` | GET, POST | dispatch real SMS via the BYOC provider |
//! | `/upload` | POST | multipart telemetry ingestion (binary pipeline) |
//! | `/log` | POST | record a generic event into the rings |
//! | `/stats` | GET | live counters + recent short-term memory |
//! | `/health` | GET | liveness probe |
//!
//! When `BEEPER_TOKEN` (or `--token`) is set, the mutating endpoints
//! (`/sms`, `/upload`, `/log`) additionally require the entry token via
//! `Authorization: Bearer …` or `?token=…`.

use std::io::Write;
use std::path::Path;
use std::sync::Arc;

use crate::config::{NodeConfig, Target};
use crate::dashboard;
use crate::httpd::{Request, Response};
use crate::json::Value;
use crate::multipart;
use crate::sdui::SduiSchema;
use crate::sms::{SmsMessage, SmsProvider};
use crate::store::Ledger;

/// A fully wired application node.
pub struct App {
    /// Node configuration.
    pub cfg: NodeConfig,
    /// Carrier dispatch backend.
    pub provider: Arc<dyn SmsProvider>,
    /// Storage rings: short-term ring + long-term JSONL ledger.
    pub ledger: Ledger,
}

impl App {
    /// Assemble a node.
    pub fn new(cfg: NodeConfig, provider: Arc<dyn SmsProvider>, ledger: Ledger) -> App {
        App {
            cfg,
            provider,
            ledger,
        }
    }

    /// Constant-time-ish entry-token comparison.
    fn token_eq(a: &str, b: &str) -> bool {
        if a.len() != b.len() {
            return false;
        }
        a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
    }

    /// Whether this request may touch mutating endpoints.
    fn authorized(&self, req: &Request) -> bool {
        match &self.cfg.auth_token {
            None => true,
            Some(expected) => match req.auth_token() {
                Some(got) => App::token_eq(&got, expected),
                None => false,
            },
        }
    }

    /// Resolve the dashboard target from a `?target=` override.
    fn target_of(&self, req: &Request, default: Target) -> Target {
        match req.query_param("target").and_then(Target::parse) {
            Some(t) => t,
            None => default,
        }
    }

    /// Route one request to a response.
    pub fn route(&self, req: &Request) -> Response {
        // CORS preflight for the data:-origin webviews.
        if req.method == "OPTIONS" {
            return Response::new(204);
        }

        let method = req.route_method();
        match (method, req.path.as_str()) {
            ("GET", "/") | ("GET", "/dashboard") => {
                self.ledger.record("visit", vec![]);
                let target = self.target_of(req, Target::Cloud);
                let stats = self.ledger.stats();
                Response::html(200, &dashboard::render_dashboard(&self.cfg, &stats, target))
            }
            ("GET", "/ui/main") => {
                self.ledger.record("visit", vec![]);
                let stats = self.ledger.stats();
                let schema = SduiSchema::omnibus(&self.cfg, &stats);
                Response::html(200, &schema.render_html())
            }
            ("GET", "/ui/schema") => {
                let stats = self.ledger.stats();
                Response::json(200, &SduiSchema::omnibus(&self.cfg, &stats).to_json())
            }
            ("GET", "/vcard") => {
                let target = self.target_of(req, Target::Cloud);
                let stats = self.ledger.stats();
                let card = dashboard::build_dashboard_vcard(&self.cfg, &stats, target);
                self.ledger.record(
                    "vcard",
                    vec![("target".to_string(), Value::s(target.name()))],
                );
                Response::text(200, &card.render())
                    .with_header("Content-Type", "text/vcard; charset=utf-8")
                    .with_header(
                        "Content-Disposition",
                        &format!(
                            "attachment; filename=\"omnibus_{}_widget.vcf\"",
                            target.name()
                        ),
                    )
            }
            ("GET", "/stats") => {
                let stats = self.ledger.stats();
                Response::json(
                    200,
                    &Value::obj(vec![
                        ("stats".to_string(), stats.to_json()),
                        (
                            "recent".to_string(),
                            Value::arr(self.ledger.recent(16)),
                        ),
                    ]),
                )
            }
            ("GET", "/health") => Response::json(
                200,
                &Value::obj(vec![
                    ("status".to_string(), Value::s("ok")),
                    ("node".to_string(), Value::s(self.cfg.node_name.clone())),
                ]),
            ),
            ("GET", "/sms") | ("POST", "/sms") => self.route_sms(req),
            ("POST", "/upload") => self.route_upload(req),
            ("POST", "/log") => self.route_log(req),
            ("GET", _) => Response::json(
                404,
                &Value::obj(vec![
                    ("error".to_string(), Value::s("not found")),
                    ("node".to_string(), Value::s(self.cfg.node_name.clone())),
                ]),
            ),
            _ => Response::json(
                405,
                &Value::obj(vec![(
                    "error".to_string(),
                    Value::s(format!("method {} not allowed", req.method)),
                )]),
            )
            .with_header("Allow", "GET, POST, OPTIONS"),
        }
    }

    /// Extract `to` / `msg` parameters from query string, form body or
    /// JSON body (whichever carries them).
    fn sms_params(req: &Request) -> (Option<String>, Option<String>) {
        let mut to = req.query_param("to").map(|s| s.to_string());
        let mut msg = req
            .query_param("msg")
            .or_else(|| req.query_param("text"))
            .map(|s| s.to_string());
        if to.is_none() || msg.is_none() {
            for (k, v) in req.form_params() {
                match k.as_str() {
                    "to" if to.is_none() => to = Some(v),
                    "msg" | "text" if msg.is_none() => msg = Some(v),
                    _ => {}
                }
            }
        }
        if to.is_none() || msg.is_none() {
            if let Ok(parsed) = crate::json::parse(&req.body_str()) {
                let get = |key: &str| {
                    parsed
                        .get(key)
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                };
                to = to.or_else(|| get("to"));
                msg = msg.or_else(|| get("text").or_else(|| get("msg")));
            }
        }
        (to, msg)
    }

    fn route_sms(&self, req: &Request) -> Response {
        if !self.authorized(req) {
            return Response::json(
                401,
                &Value::obj(vec![(
                    "error".to_string(),
                    Value::s("missing or invalid entry token"),
                )]),
            );
        }
        let (to, msg) = App::sms_params(req);
        let (to, msg) = match (to, msg) {
            (Some(t), Some(m)) => (t, m),
            _ => {
                return Response::json(
                    400,
                    &Value::obj(vec![(
                        "error".to_string(),
                        Value::s("Missing Parameters"),
                    )]),
                )
            }
        };

        let message = match SmsMessage::new(&self.cfg.sms_from, &to, &msg) {
            Ok(m) => m,
            Err(e) => {
                return Response::json(
                    400,
                    &Value::obj(vec![("error".to_string(), Value::s(e))]),
                )
            }
        };

        match self.provider.send(&message) {
            Ok(receipt) => {
                let stats = self.ledger.record(
                    "sms",
                    vec![
                        ("to".to_string(), Value::s(message.to.clone())),
                        ("text".to_string(), Value::s(message.text.clone())),
                        ("provider".to_string(), Value::s(receipt.provider.clone())),
                        ("id".to_string(), Value::s(receipt.id.clone())),
                    ],
                );
                Response::json(
                    200,
                    &Value::obj(vec![
                        (
                            "status".to_string(),
                            Value::s("Dispatched via Tailscale Matrix"),
                        ),
                        ("telnyx_id".to_string(), Value::s(receipt.id)),
                        ("provider".to_string(), Value::s(receipt.provider)),
                        ("to".to_string(), Value::s(message.to)),
                        ("text_dispatches".to_string(), Value::n(stats.text_dispatches as f64)),
                    ]),
                )
            }
            Err(e) => Response::json(
                502,
                &Value::obj(vec![
                    ("error".to_string(), Value::s(e)),
                    (
                        "status".to_string(),
                        Value::s("carrier dispatch failed"),
                    ),
                ]),
            ),
        }
    }

    fn route_upload(&self, req: &Request) -> Response {
        if !self.authorized(req) {
            return Response::json(
                401,
                &Value::obj(vec![(
                    "error".to_string(),
                    Value::s("missing or invalid entry token"),
                )]),
            );
        }
        let content_type = req
            .header("content-type")
            .unwrap_or_default()
            .to_string();
        let boundary = match multipart::boundary_from_content_type(&content_type) {
            Some(b) => b,
            None => {
                return Response::json(
                    400,
                    &Value::obj(vec![(
                        "error".to_string(),
                        Value::s("expected multipart/form-data with a boundary"),
                    )]),
                )
            }
        };

        let parts = match multipart::parse(&req.body, &boundary) {
            Ok(p) => p,
            Err(e) => {
                return Response::json(
                    400,
                    &Value::obj(vec![("error".to_string(), Value::s(e))]),
                )
            }
        };

        // Prefer the part carrying a filename (the binary payload), then
        // any part named "file".
        let part = parts
            .iter()
            .find(|p| p.filename.is_some())
            .or_else(|| parts.iter().find(|p| p.name == "file"));
        let part = match part {
            Some(p) => p,
            None => {
                return Response::json(
                    400,
                    &Value::obj(vec![(
                        "error".to_string(),
                        Value::s("No file stream payload detected"),
                    )]),
                )
            }
        };
        if part.data.is_empty() {
            return Response::json(
                400,
                &Value::obj(vec![(
                    "error".to_string(),
                    Value::s("Empty filename stream"),
                )]),
            );
        }

        let filename = multipart::sanitize_filename(
            part.filename.as_deref().unwrap_or("upload.bin"),
        );
        if let Err(e) = std::fs::create_dir_all(&self.cfg.upload_dir) {
            return Response::json(
                500,
                &Value::obj(vec![
                    ("error".to_string(), Value::s(format!("upload dir: {}", e))),
                ]),
            );
        }
        let saved_path = Path::new(&self.cfg.upload_dir).join(&filename);
        match std::fs::File::create(&saved_path).and_then(|mut f| f.write_all(&part.data)) {
            Ok(()) => {}
            Err(e) => {
                return Response::json(
                    500,
                    &Value::obj(vec![(
                        "error".to_string(),
                        Value::s(format!("write failed: {}", e)),
                    )]),
                )
            }
        }

        let stats = self.ledger.record(
            "upload",
            vec![
                ("file".to_string(), Value::s(filename.clone())),
                ("bytes".to_string(), Value::n(part.data.len() as f64)),
            ],
        );
        eprintln!(
            "[*] Telemetry payload ingested over the overlay: {} ({} bytes)",
            saved_path.display(),
            part.data.len()
        );
        Response::json(
            200,
            &Value::obj(vec![
                ("status".to_string(), Value::s("Success")),
                ("saved_path".to_string(), Value::s(saved_path.display().to_string())),
                ("uploads".to_string(), Value::n(stats.uploads as f64)),
            ]),
        )
    }

    fn route_log(&self, req: &Request) -> Response {
        if !self.authorized(req) {
            return Response::json(
                401,
                &Value::obj(vec![(
                    "error".to_string(),
                    Value::s("missing or invalid entry token"),
                )]),
            );
        }
        let parsed = match crate::json::parse(&req.body_str()) {
            Ok(v) => v,
            Err(e) => {
                return Response::json(
                    400,
                    &Value::obj(vec![("error".to_string(), Value::s(e.to_string()))]),
                )
            }
        };
        let kind = match parsed.get("kind").and_then(|k| k.as_str()) {
            Some(k) if !k.is_empty() => k.to_string(),
            _ => {
                return Response::json(
                    400,
                    &Value::obj(vec![(
                        "error".to_string(),
                        Value::s("event body must carry a non-empty 'kind'"),
                    )]),
                )
            }
        };
        let mut fields = Vec::new();
        if let Value::Obj(map) = parsed {
            for (k, v) in map {
                if k != "kind" {
                    fields.push((k, v));
                }
            }
        }
        let stats = self.ledger.record(&kind, fields);
        Response::json(
            200,
            &Value::obj(vec![
                ("status".to_string(), Value::s("recorded")),
                ("stats".to_string(), stats.to_json()),
            ]),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sms::DryRunProvider;

    fn app() -> App {
        let mut cfg = NodeConfig::default();
        cfg.upload_dir = std::env::temp_dir().join(format!("beeper-app-test-{}", std::process::id()));
        App::new(cfg, Arc::new(DryRunProvider), Ledger::in_memory())
    }

    fn get(app: &App, target: &str) -> Response {
        let req = Request {
            method: "GET".into(),
            path: target.split('?').next().unwrap_or(target).into(),
            query: crate::httpd::parse_urlencoded(
                target.split_once('?').map(|(_, q)| q).unwrap_or(""),
            ),
            headers: vec![],
            body: vec![],
        };
        app.route(&req)
    }

    fn post(app: &App, target: &str, body: Vec<u8>, content_type: &str) -> Response {
        let req = Request {
            method: "POST".into(),
            path: target.split('?').next().unwrap_or(target).into(),
            query: crate::httpd::parse_urlencoded(
                target.split_once('?').map(|(_, q)| q).unwrap_or(""),
            ),
            headers: vec![("content-type".into(), content_type.into())],
            body,
        };
        app.route(&req)
    }

    fn body_of(resp: &Response) -> String {
        String::from_utf8_lossy(&resp.body).into_owned()
    }

    #[test]
    fn serves_the_csr_dashboard_at_root() {
        let app = app();
        let resp = get(&app, "/");
        assert_eq!(resp.status, 200);
        let html = body_of(&resp);
        assert!(html.contains("Performance"));
        assert!(html.contains("Upload Picture"));
        assert_eq!(app.ledger.stats().visits, 1);
    }

    #[test]
    fn serves_sdui_schema_and_page() {
        let app = app();
        let schema = get(&app, "/ui/schema");
        assert_eq!(schema.status, 200);
        let parsed = crate::json::parse(&body_of(&schema)).unwrap();
        assert_eq!(
            parsed.get("screen").unwrap().as_str().unwrap(),
            "Omnibus Core Control"
        );
        assert!(parsed.get("components").unwrap().as_arr().unwrap().len() >= 5);

        let page = get(&app, "/ui/main");
        assert_eq!(page.status, 200);
        assert!(body_of(&page).contains("System Framework Status: ACTIVE"));
    }

    #[test]
    fn dispatches_sms_dry_run() {
        let app = app();
        let resp = get(&app, "/sms?to=%2B14045550100&msg=System%20Check");
        assert_eq!(resp.status, 200);
        let parsed = crate::json::parse(&body_of(&resp)).unwrap();
        assert_eq!(
            parsed.get("status").unwrap().as_str().unwrap(),
            "Dispatched via Tailscale Matrix"
        );
        assert!(parsed.get("telnyx_id").unwrap().as_str().unwrap().starts_with("dry-"));
        assert_eq!(app.ledger.stats().text_dispatches, 1);

        let missing = get(&app, "/sms?to=123456789");
        assert_eq!(missing.status, 400);
        assert!(body_of(&missing).contains("Missing Parameters"));
    }

    #[test]
    fn ingests_multipart_uploads() {
        let app = app();
        let boundary = "----BeepTestBoundary";
        let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
        let mut body = Vec::new();
        body.extend_from_slice(
            format!(
                "--{}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"shot.png\"\r\nContent-Type: image/png\r\n\r\n",
                boundary
            )
            .as_bytes(),
        );
        body.extend_from_slice(&png);
        body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

        let resp = post(
            &app,
            "/upload",
            body,
            &format!("multipart/form-data; boundary={}", boundary),
        );
        assert_eq!(resp.status, 200, "{}", body_of(&resp));
        let parsed = crate::json::parse(&body_of(&resp)).unwrap();
        assert_eq!(parsed.get("status").unwrap().as_str().unwrap(), "Success");
        let saved = parsed.get("saved_path").unwrap().as_str().unwrap().to_string();
        let on_disk = std::fs::read(&saved).unwrap();
        assert_eq!(on_disk, png);
        assert_eq!(app.ledger.stats().uploads, 1);
        let _ = std::fs::remove_file(&saved);
    }

    #[test]
    fn auth_token_gates_mutating_routes() {
        let mut cfg = NodeConfig::default();
        cfg.auth_token = Some("s3cret-entry-token".to_string());
        cfg.upload_dir = std::env::temp_dir().join(format!("beeper-auth-test-{}", std::process::id()));
        let app = App::new(cfg, Arc::new(DryRunProvider), Ledger::in_memory());

        let denied = get(&app, "/sms?to=%2B14045550100&msg=hi");
        assert_eq!(denied.status, 401);

        // With the token as a query parameter…
        let allowed = get(
            &app,
            "/sms?to=%2B14045550100&msg=hi&token=s3cret-entry-token",
        );
        assert_eq!(allowed.status, 200);

        // …or as a bearer header.
        let req = Request {
            method: "GET".into(),
            path: "/sms".into(),
            query: vec![
                ("to".into(), "+14045550100".into()),
                ("msg".into(), "hi".into()),
            ],
            headers: vec![(
                "authorization".into(),
                "Bearer s3cret-entry-token".into(),
            )],
            body: vec![],
        };
        assert_eq!(app.route(&req).status, 200);
    }

    #[test]
    fn records_generic_events() {
        let app = app();
        let body = br#"{"kind":"voice","peer":"sip:control_plane@100.129.159.107"}"#.to_vec();
        let resp = post(&app, "/log", body, "application/json");
        assert_eq!(resp.status, 200);
        assert_eq!(app.ledger.stats().call_logs, 1);
    }

    #[test]
    fn unknown_routes_404_and_wrong_methods_405() {
        let app = app();
        assert_eq!(get(&app, "/holodeck").status, 404);
        let resp = post(&app, "/health", vec![], "application/json");
        assert_eq!(resp.status, 405);
    }

    #[test]
    fn vcard_endpoint_serves_contact_files() {
        let app = app();
        let resp = get(&app, "/vcard");
        assert_eq!(resp.status, 200);
        let doc = body_of(&resp);
        assert!(doc.contains("BEGIN:VCARD"));
        assert!(doc.contains("data:text/html;charset=utf-8,"));

        let termux = get(&app, "/vcard?target=termux");
        assert!(body_of(&termux).contains("FN:Omnibus Termux Node"));
    }
}
