//! A small, dependency-free threaded HTTP/1.1 server.
//!
//! This is the transport that replaces the blueprint's Flask listeners: it
//! runs identically on the OCI VM (anchored to the Tailscale interface)
//! and inside Termux on the phone's loopback.  It speaks just enough
//! HTTP for the framework's traffic — GET/POST with query strings,
//! JSON and HTML bodies, `multipart/form-data` uploads, CORS for the
//! `data:`-origin webviews the VCard dashboards run in, and `HEAD` /
//! `OPTIONS` support — while staying auditable in a single file.
//!
//! Concurrency model: one thread per connection, one request per
//! connection (`Connection: close`), so a request can never be starved
//! by another and no keep-alive state lingers on the overlay.

use std::io::{self, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

pub const MAX_HEADER_BYTES: usize = 32 * 1024;
pub const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;

/// A parsed inbound HTTP request.
#[derive(Debug, Clone)]
pub struct Request {
    /// Request method (`GET`, `POST`, …).
    pub method: String,
    /// Percent-decoded path (no query string).
    pub path: String,
    /// Decoded query parameters, in order of appearance.
    pub query: Vec<(String, String)>,
    /// Headers with lower-cased names.
    pub headers: Vec<(String, String)>,
    /// Raw body bytes.
    pub body: Vec<u8>,
}

impl Request {
    /// First value of a query parameter.
    pub fn query_param(&self, key: &str) -> Option<&str> {
        self.query
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    /// First value of a header (name is case-insensitive).
    pub fn header(&self, name: &str) -> Option<&str> {
        let lower = name.to_ascii_lowercase();
        self.headers
            .iter()
            .find(|(k, _)| *k == lower)
            .map(|(_, v)| v.as_str())
    }

    /// The body decoded as UTF-8 (lossily).
    pub fn body_str(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    /// Bearer token from the `Authorization` header or a `token` query
    /// parameter — the two channels the framework's entry tokens use.
    pub fn auth_token(&self) -> Option<String> {
        if let Some(auth) = self.header("authorization") {
            let auth = auth.trim();
            if let Some(rest) = auth
                .strip_prefix("Bearer ")
                .or_else(|| auth.strip_prefix("bearer "))
            {
                return Some(rest.trim().to_string());
            }
        }
        self.query_param("token").map(|t| t.to_string())
    }

    /// Parse an `application/x-www-form-urlencoded` body into pairs.
    pub fn form_params(&self) -> Vec<(String, String)> {
        parse_urlencoded(&self.body_str())
    }

    /// The effective method for routing: `HEAD` is served like `GET`.
    pub fn route_method(&self) -> &str {
        if self.method == "HEAD" {
            "GET"
        } else {
            self.method.as_str()
        }
    }
}

/// An outbound HTTP response.
#[derive(Debug, Clone)]
pub struct Response {
    /// HTTP status code.
    pub status: u16,
    /// Extra headers (already includes CORS and `Connection: close`).
    pub headers: Vec<(String, String)>,
    /// Body bytes.
    pub body: Vec<u8>,
}

impl Response {
    /// An empty response with the standard headers.
    pub fn new(status: u16) -> Response {
        Response {
            status,
            headers: vec![
                ("Access-Control-Allow-Origin".into(), "*".into()),
                (
                    "Access-Control-Allow-Methods".into(),
                    "GET, POST, OPTIONS".into(),
                ),
                (
                    "Access-Control-Allow-Headers".into(),
                    "Authorization, Content-Type".into(),
                ),
                ("Connection".into(), "close".into()),
                ("Server".into(), format!("beeper/{}", env!("CARGO_PKG_VERSION"))),
            ],
            body: Vec::new(),
        }
    }

    /// A JSON response.
    pub fn json(status: u16, value: &crate::json::Value) -> Response {
        Response::new(status).with_header("Content-Type", "application/json; charset=utf-8")
            .with_body(value.to_json().into_bytes())
    }

    /// An HTML response.
    pub fn html(status: u16, body: &str) -> Response {
        Response::new(status)
            .with_header("Content-Type", "text/html; charset=utf-8")
            .with_body(body.as_bytes().to_vec())
    }

    /// A plain-text response.
    pub fn text(status: u16, body: &str) -> Response {
        Response::new(status)
            .with_header("Content-Type", "text/plain; charset=utf-8")
            .with_body(body.as_bytes().to_vec())
    }

    /// Replace the response body.
    pub fn with_body(mut self, body: Vec<u8>) -> Response {
        self.body = body;
        self
    }

    /// Append a header.
    pub fn with_header(mut self, name: &str, value: &str) -> Response {
        self.headers.push((name.to_string(), value.to_string()));
        self
    }
}

/// A request handler: a thread-safe closure from `Request` to `Response`.
pub type Handler = Arc<dyn Fn(&Request) -> Response + Send + Sync + 'static>;

/// A bound TCP listener serving HTTP.
pub struct Server {
    listener: TcpListener,
}

impl Server {
    /// Bind to an address (`0.0.0.0:8080`, `127.0.0.1:8080`, or `127.0.0.1:0`
    /// for an ephemeral port in tests).
    pub fn bind(addr: &str) -> io::Result<Server> {
        Ok(Server {
            listener: TcpListener::bind(addr)?,
        })
    }

    /// The locally bound address.
    pub fn local_addr(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }

    /// Run the accept loop forever: one thread per connection.
    pub fn run(self, handler: Handler) -> io::Result<()> {
        eprintln!(
            "[*] Omnibus receiver plane listening on {}",
            self.listener.local_addr()?
        );
        for stream in self.listener.incoming() {
            match stream {
                Ok(stream) => {
                    let handler = handler.clone();
                    thread::spawn(move || {
                        handle_connection(stream, handler);
                    });
                }
                Err(e) => {
                    eprintln!("[!] accept error: {}", e);
                }
            }
        }
        Ok(())
    }
}

fn handle_connection(mut stream: TcpStream, handler: Handler) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let peer = stream
        .peer_addr()
        .map(|a| a.to_string())
        .unwrap_or_else(|_| "unknown".to_string());

    let request = match read_request(&mut stream) {
        Ok(Some(req)) => req,
        Ok(None) => return, // clean close before any bytes
        Err(e) => {
            let status = match e.kind() {
                io::ErrorKind::InvalidData => 400u16,
                io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => 408,
                io::ErrorKind::NotFound => 413,
                _ => 400,
            };
            eprintln!("[!] {} bad request: {}", peer, e);
            let resp = Response::text(status, &format!("bad request: {}\n", e));
            let _ = write_response(&mut stream, "GET", &resp);
            return;
        }
    };

    let started = std::time::Instant::now();
    let response = handler(&request);
    if let Err(e) = write_response(&mut stream, &request.method, &response) {
        eprintln!("[!] {} write error: {}", peer, e);
        return;
    }
    eprintln!(
        "[*] {} {} {} -> {} ({} bytes out, {} ms)",
        peer,
        request.method,
        request.path,
        response.status,
        response.body.len(),
        started.elapsed().as_millis()
    );
}

/// Read one full HTTP request.  Returns `Ok(None)` on a clean EOF before
/// the request line (client changed its mind).
fn read_request(stream: &mut TcpStream) -> io::Result<Option<Request>> {
    let mut reader = BufReader::new(stream.try_clone()?);

    let request_line = match read_line(&mut reader, 16 * 1024)? {
        Some(line) if line.is_empty() => return Err(io::Error::new(io::ErrorKind::InvalidData, "empty request line")),
        Some(line) => line,
        None => return Ok(None),
    };

    let mut parts = request_line.split_whitespace();
    let method = parts
        .next()
        .filter(|m| !m.is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing method"))?
        .to_ascii_uppercase();
    let target = parts
        .next()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing request target"))?
        .to_string();
    let version = parts.next().unwrap_or("HTTP/1.1");
    if !version.starts_with("HTTP/") {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "bad HTTP version"));
    }

    // Accept absolute-form targets (proxies) by stripping scheme + host.
    let target = match target.find("://") {
        Some(pos) => match target[pos + 3..].find('/') {
            Some(p) => target[pos + 3 + p..].to_string(),
            None => "/".to_string(),
        },
        None => target,
    };

    let mut headers: Vec<(String, String)> = Vec::new();
    let mut header_bytes = 0usize;
    loop {
        let line = match read_line(&mut reader, MAX_HEADER_BYTES)? {
            Some(line) => line,
            None => {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "connection closed inside headers",
                ))
            }
        };
        if line.is_empty() {
            break;
        }
        header_bytes += line.len();
        if header_bytes > MAX_HEADER_BYTES {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "headers too large"));
        }
        match line.split_once(':') {
            Some((name, value)) => headers.push((
                name.trim().to_ascii_lowercase(),
                value.trim().to_string(),
            )),
            None => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "malformed header line",
                ))
            }
        }
    }

    let body = read_body(&mut reader, &headers)?;

    // Split path from query string.
    let (raw_path, raw_query) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target.as_str(), ""),
    };
    let path = percent_decode(raw_path, false);
    let query = parse_urlencoded(raw_query);

    Ok(Some(Request {
        method,
        path,
        query,
        headers,
        body,
    }))
}

/// Read the request body, honoring `Content-Length` and
/// `Transfer-Encoding: chunked`.
fn read_body(reader: &mut BufReader<TcpStream>, headers: &[(String, String)]) -> io::Result<Vec<u8>> {
    let find_header = |name: &str| -> Option<&str> {
        headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    };

    if let Some(te) = find_header("transfer-encoding") {
        if te.to_ascii_lowercase().contains("chunked") {
            return read_chunked(reader);
        }
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unsupported transfer-encoding",
        ));
    }

    match find_header("content-length") {
        Some(cl) => {
            let len: usize = cl.trim().parse().map_err(|_| {
                io::Error::new(io::ErrorKind::InvalidData, "invalid content-length")
            })?;
            if len > MAX_BODY_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    "body exceeds size limit",
                ));
            }
            let mut body = vec![0u8; len];
            reader.read_exact(&mut body)?;
            Ok(body)
        }
        None => Ok(Vec::new()),
    }
}

fn read_chunked(reader: &mut BufReader<TcpStream>) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let size_line = read_line(reader, 1024)?
            .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "eof in chunked body"))?;
        let size_str = size_line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_str, 16).map_err(|_| {
            io::Error::new(io::ErrorKind::InvalidData, "invalid chunk size")
        })?;
        if body.len() + size > MAX_BODY_BYTES {
            return Err(io::Error::new(io::ErrorKind::NotFound, "body exceeds size limit"));
        }
        if size == 0 {
            // Trailer section: consume lines until the blank line.
            while let Some(line) = read_line(reader, 1024)? {
                if line.is_empty() {
                    break;
                }
            }
            return Ok(body);
        }
        let mut chunk = vec![0u8; size];
        reader.read_exact(&mut chunk)?;
        body.extend_from_slice(&chunk);
        // Consume the CRLF after each chunk.
        let _ = read_line(reader, 2)?;
    }
}

/// Read one CRLF- (or LF-) terminated line, returning `None` on EOF
/// before any byte.
fn read_line(reader: &mut BufReader<TcpStream>, max: usize) -> io::Result<Option<String>> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        let n = reader.read(&mut byte)?;
        if n == 0 {
            if line.is_empty() {
                return Ok(None);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "eof inside line",
            ));
        }
        if byte[0] == b'\n' {
            break;
        }
        if byte[0] != b'\r' {
            line.push(byte[0]);
        }
        if line.len() > max {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
        }
    }
    Ok(Some(String::from_utf8_lossy(&line).into_owned()))
}

fn write_response(stream: &mut TcpStream, method: &str, resp: &Response) -> io::Result<()> {
    let mut out = Vec::with_capacity(256 + resp.body.len());
    out.extend_from_slice(
        format!(
            "HTTP/1.1 {} {}\r\n",
            resp.status,
            status_text(resp.status)
        )
        .as_bytes(),
    );
    for (name, value) in &resp.headers {
        if name.eq_ignore_ascii_case("content-length") {
            continue; // computed below, exactly once
        }
        out.extend_from_slice(format!("{}: {}\r\n", name, value).as_bytes());
    }
    out.extend_from_slice(format!("Content-Length: {}\r\n", resp.body.len()).as_bytes());
    out.extend_from_slice(b"\r\n");
    if method != "HEAD" {
        out.extend_from_slice(&resp.body);
    }
    stream.write_all(&out)?;
    stream.flush()
}

/// Reason phrases for the status codes this server emits.
pub fn status_text(code: u16) -> &'static str {
    match code {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        301 => "Moved Permanently",
        302 => "Found",
        304 => "Not Modified",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        408 => "Request Timeout",
        411 => "Length Required",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        421 => "Misdirected Request",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        _ => "Response",
    }
}

/// Parse a URL-encoded string (`a=1&b=two+words`) into pairs.
pub fn parse_urlencoded(input: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for piece in input.split('&') {
        if piece.is_empty() {
            continue;
        }
        let (k, v) = match piece.split_once('=') {
            Some((k, v)) => (k, v),
            None => (piece, ""),
        };
        out.push((percent_decode(k, true), percent_decode(v, true)));
    }
    out
}

/// Percent-decode a string; `+` becomes a space when
/// `plus_as_space` (query-string and form semantics).
pub fn percent_decode(input: &str, plus_as_space: bool) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                // A valid escape needs two more bytes after the '%'.
                if i + 2 < bytes.len() {
                    let hi = hex_val(bytes[i + 1]);
                    let lo = hex_val(bytes[i + 2]);
                    if let (Some(h), Some(l)) = (hi, lo) {
                        out.push(h << 4 | l);
                        i += 3;
                        continue;
                    }
                }
                out.push(b'%');
                i += 1;
            }
            b'+' if plus_as_space => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Percent-encode a value destined for a URL query string: keep RFC 3986
/// unreserved characters only.
pub fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Minimal outbound HTTP/1.1 POST client for `http://` webhook gateways.
///
/// The framework routes outbound SMS through either the built-in HTTPS
/// Telnyx client (`--features telnyx`) or a plain-HTTP gateway on the
/// overlay (a Cloudflare Worker relay in front of Telnyx, the Termux:API
/// bridge, or any BYOC webhook).  This function covers the second case
/// without pulling a TLS stack into the default build.
pub fn http_post_json(
    url: &str,
    body: &str,
    bearer: Option<&str>,
) -> Result<(u16, String), String> {
    let rest = url
        .strip_prefix("http://")
        .ok_or_else(|| {
            "only http:// endpoints are supported by the built-in client; use --features telnyx for HTTPS".to_string()
        })?;
    let (authority, path) = match rest.find('/') {
        Some(p) => (&rest[..p], rest[p..].to_string()),
        None => (rest, "/".to_string()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (
            h.to_string(),
            p.parse::<u16>()
                .map_err(|_| "invalid port in gateway URL".to_string())?,
        ),
        None => (authority.to_string(), 80),
    };

    let mut stream = TcpStream::connect((host.as_str(), port))
        .map_err(|e| format!("gateway connect failed: {}", e))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .ok();
    stream
        .set_write_timeout(Some(Duration::from_secs(30)))
        .ok();

    let auth = bearer
        .map(|t| format!("Authorization: Bearer {}\r\n", t))
        .unwrap_or_default();
    let request = format!(
        "POST {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: beeper/{}\r\n{}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        path,
        authority,
        env!("CARGO_PKG_VERSION"),
        auth,
        body.len(),
        body
    );
    stream
        .write_all(request.as_bytes())
        .map_err(|e| format!("gateway write failed: {}", e))?;

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("gateway read failed: {}", e))?;

    let text = String::from_utf8_lossy(&raw).into_owned();
    let mut lines = text.split("\r\n");
    let status_line = lines.next().unwrap_or("");
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| "malformed gateway response".to_string())?;
    // Headers end at the first blank line; the body is whatever follows.
    let body = text
        .split("\r\n\r\n")
        .nth(1)
        .unwrap_or("")
        .to_string();
    Ok((status, body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_and_plus() {
        assert_eq!(percent_decode("Hello%20World%21", true), "Hello World!");
        assert_eq!(percent_decode("a+b", true), "a b");
        assert_eq!(percent_decode("a+b", false), "a+b");
        assert_eq!(percent_decode("100%", true), "100%");
        assert_eq!(percent_decode("%zz", true), "%zz");
        assert_eq!(percent_decode("%e2%82%ac", true), "€");
    }

    #[test]
    fn encodes_query_values() {
        assert_eq!(percent_encode_query("+14045550100"), "%2B14045550100");
        assert_eq!(percent_encode_query("Hello World"), "Hello%20World");
        assert_eq!(percent_encode_query("a-b_c.d~e"), "a-b_c.d~e");
    }

    #[test]
    fn parses_urlencoded() {
        let pairs = parse_urlencoded("to=%2B1&a=one+two&flag&b=");
        assert_eq!(pairs[0], ("to".to_string(), "+1".to_string()));
        assert_eq!(pairs[1], ("a".to_string(), "one two".to_string()));
        assert_eq!(pairs[2], ("flag".to_string(), "".to_string()));
        assert_eq!(pairs[3], ("b".to_string(), "".to_string()));
    }

    #[test]
    fn status_texts() {
        assert_eq!(status_text(200), "OK");
        assert_eq!(status_text(404), "Not Found");
        assert_eq!(status_text(999), "Response");
    }
}
