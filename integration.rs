//! End-to-end tests: a real server over a real TCP socket.
//!
//! These spin up `Server::bind("127.0.0.1:0")` (ephemeral port) with the
//! full `App` router and exercise every endpoint with raw HTTP requests,
//! the way the S26 terminal's browser or the data:-origin VCard webview
//! would.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

use beeper::config::NodeConfig;
use beeper::httpd::{Handler, Server};
use beeper::sms::DryRunProvider;
use beeper::store::Ledger;
use beeper::App;

struct TestNode {
    addr: std::net::SocketAddr,
    upload_dir: std::path::PathBuf,
}

impl Drop for TestNode {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.upload_dir);
    }
}

fn spawn_node() -> TestNode {
    spawn_node_with(|cfg| cfg)
}

fn spawn_node_with(mutate: impl FnOnce(NodeConfig) -> NodeConfig) -> TestNode {
    // Keep the blueprint's overlay addresses for the generated URLs; the
    // server below binds its own ephemeral port.
    let cfg = mutate(NodeConfig {
        upload_dir: std::env::temp_dir().join(format!(
            "beeper-it-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .subsec_nanos()
        )),
        auth_token: None,
        ..NodeConfig::default()
    });

    let upload_dir = cfg.upload_dir.clone();
    let app = Arc::new(App::new(cfg, Arc::new(DryRunProvider), Ledger::in_memory()));
    let handler: Handler = Arc::new(move |req| app.route(req));
    let server = Server::bind("127.0.0.1:0").expect("bind");
    let addr = server.local_addr().expect("local addr");
    std::thread::spawn(move || {
        let _ = server.run(handler);
    });

    TestNode { addr, upload_dir }
}

fn http_bytes(addr: &std::net::SocketAddr, request: &[u8]) -> (u16, Vec<u8>) {
    let mut stream = TcpStream::connect(addr).expect("connect");
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .expect("timeout");
    stream.write_all(request).expect("write");
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).expect("read");
    let text = String::from_utf8_lossy(&raw).into_owned();
    let status = text
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n");
    let body = match split {
        Some(p) => raw[p + 4..].to_vec(),
        None => Vec::new(),
    };
    (status, body)
}

fn http(addr: &std::net::SocketAddr, request: &str) -> (u16, String) {
    let (status, body) = http_bytes(addr, request.as_bytes());
    (status, String::from_utf8_lossy(&body).into_owned())
}

fn get(addr: &std::net::SocketAddr, target: &str) -> (u16, String) {
    http(addr, &format!("GET {} HTTP/1.1\r\nHost: node\r\nConnection: close\r\n\r\n", target))
}

fn post(addr: &std::net::SocketAddr, target: &str, content_type: &str, body: &str) -> (u16, String) {
    http(
        addr,
        &format!(
            "POST {} HTTP/1.1\r\nHost: node\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            target,
            content_type,
            body.len(),
            body
        ),
    )
}

#[test]
fn serves_the_csr_dashboard_over_http() {
    let node = spawn_node();
    let (status, body) = get(&node.addr, "/");
    assert_eq!(status, 200);
    assert!(body.contains("Performance"));
    assert!(body.contains("Dispatch Message"));
    assert!(body.contains("tel:sip:control_plane@100.129.159.107"));
    assert!(body.contains("http://100.129.159.107:8080/upload"));
}

#[test]
fn serves_sdui_schema_and_universal_renderer() {
    let node = spawn_node();
    let (status, body) = get(&node.addr, "/ui/schema");
    assert_eq!(status, 200);
    let parsed = beeper::json::parse(&body).expect("schema is JSON");
    assert_eq!(
        parsed.get("screen").unwrap().as_str().unwrap(),
        "Omnibus Core Control"
    );

    let (status, page) = get(&node.addr, "/ui/main");
    assert_eq!(status, 200);
    assert!(page.contains("System Framework Status: ACTIVE"));
    assert!(page.contains("viewport"));
}

#[test]
fn dispatches_and_records_sms() {
    let node = spawn_node();
    let (status, body) = get(
        &node.addr,
        "/sms?to=%2B14045550100&msg=System%20Check%3A%20Hello%20from%20the%20overlay",
    );
    assert_eq!(status, 200, "{}", body);
    let parsed = beeper::json::parse(&body).unwrap();
    assert_eq!(
        parsed.get("status").unwrap().as_str().unwrap(),
        "Dispatched via Tailscale Matrix"
    );
    assert!(parsed
        .get("telnyx_id")
        .unwrap()
        .as_str()
        .unwrap()
        .starts_with("dry-"));

    // POST form-encoded dispatch works as well.
    let (status, body) = post(
        &node.addr,
        "/sms",
        "application/x-www-form-urlencoded",
        "to=%2B14045550100&msg=Second+dispatch",
    );
    assert_eq!(status, 200, "{}", body);

    // The dispatches are visible in stats (short-term memory).
    let (_, stats_body) = get(&node.addr, "/stats");
    let stats = beeper::json::parse(&stats_body).unwrap();
    assert_eq!(
        stats.get("stats").unwrap().get("text_dispatches").unwrap().as_u64(),
        Some(2)
    );
}

#[test]
fn sms_with_missing_parameters_is_rejected() {
    let node = spawn_node();
    let (status, body) = get(&node.addr, "/sms?to=%2B14045550100");
    assert_eq!(status, 400);
    assert!(body.contains("Missing Parameters"));
}

#[test]
fn ingests_binary_uploads_into_the_vault() {
    let node = spawn_node();
    let boundary = "----IntegrationBoundary01";
    let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0xDE, 0xAD, 0xBE, 0xEF];
    let mut body_bytes = Vec::new();
    body_bytes.extend_from_slice(
        format!(
            "--{}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"telemetry shot.png\"\r\nContent-Type: image/png\r\n\r\n",
            boundary
        )
        .as_bytes(),
    );
    body_bytes.extend_from_slice(&png);
    body_bytes.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

    let mut request = format!(
        "POST /upload HTTP/1.1\r\nHost: node\r\nContent-Type: multipart/form-data; boundary={}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        boundary,
        body_bytes.len()
    )
    .into_bytes();
    request.extend_from_slice(&body_bytes);

    let (status, resp) = http_bytes(&node.addr, &request);
    assert_eq!(status, 200, "{}", String::from_utf8_lossy(&resp));
    let parsed = beeper::json::parse(&String::from_utf8_lossy(&resp)).unwrap();
    assert_eq!(parsed.get("status").unwrap().as_str().unwrap(), "Success");
    let saved = parsed.get("saved_path").unwrap().as_str().unwrap().to_string();
    assert!(saved.ends_with("telemetry_shot.png"), "sanitized name: {}", saved);
    assert_eq!(std::fs::read(&saved).unwrap(), png);
}

#[test]
fn upload_requires_multipart_body() {
    let node = spawn_node();
    let (status, body) = post(&node.addr, "/upload", "application/json", "{}");
    assert_eq!(status, 400);
    assert!(body.contains("multipart/form-data"));
}

#[test]
fn entry_token_gates_mutating_endpoints() {
    let node = spawn_node_with(|mut cfg| {
        cfg.auth_token = Some("omnibus-entry-token".to_string());
        cfg
    });
    let (status, _) = get(&node.addr, "/sms?to=%2B14045550100&msg=hi");
    assert_eq!(status, 401);

    let (status, _) = post(&node.addr, "/upload", "application/json", "{}");
    assert_eq!(status, 401);

    let (status, body) = get(
        &node.addr,
        "/sms?to=%2B14045550100&msg=hi&token=omnibus-entry-token",
    );
    assert_eq!(status, 200, "{}", body);

    // Read-only surfaces stay open.
    let (status, _) = get(&node.addr, "/health");
    assert_eq!(status, 200);
}

#[test]
fn vcard_endpoint_serves_importable_cards() {
    let node = spawn_node();
    let (status, body) = get(&node.addr, "/vcard?target=termux");
    assert_eq!(status, 200);
    assert!(body.contains("BEGIN:VCARD\r\nVERSION:3.0"));
    assert!(body.contains("FN:Omnibus Termux Node"));
    assert!(body.contains("URL;TYPE=WORK:data:text/html;charset=utf-8,"));
    assert!(body.ends_with("END:VCARD\r\n"));
    // The embedded UI must be contact-parser safe.
    for line in body.lines() {
        if line.starts_with("URL;TYPE=WORK:data:") {
            assert!(!line.contains(' '));
            assert!(!line.contains('#'));
        }
    }
}

#[test]
fn health_and_unknown_routes() {
    let node = spawn_node();
    let (status, body) = get(&node.addr, "/health");
    assert_eq!(status, 200);
    assert!(body.contains("\"status\":\"ok\""));

    let (status, _) = get(&node.addr, "/nonexistent");
    assert_eq!(status, 404);
}

#[test]
fn cors_headers_are_present_for_data_origin_webviews() {
    let node = spawn_node();
    let raw = http(
        &node.addr,
        "OPTIONS /upload HTTP/1.1\r\nHost: node\r\nOrigin: null\r\nConnection: close\r\n\r\n",
    );
    assert_eq!(raw.0, 204);
    // (Header assertions on the full text.)
    let mut stream = TcpStream::connect(node.addr).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    stream
        .write_all(b"GET /health HTTP/1.1\r\nHost: node\r\nConnection: close\r\n\r\n")
        .unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).unwrap();
    let text = String::from_utf8_lossy(&raw).into_owned();
    assert!(text.to_ascii_lowercase().contains("access-control-allow-origin: *"));
    assert!(text.to_ascii_lowercase().contains("content-length:"));
}
