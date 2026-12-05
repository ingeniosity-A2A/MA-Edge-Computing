//! `multipart/form-data` parsing for the telemetry upload pipeline.
//!
//! The app-less dashboard posts binary payloads (e.g. camera pictures) as
//! plain browser `FormData`, which arrives as `multipart/form-data`.  This
//! module implements just enough of RFC 7578 to extract every part —
//! header block, disposition params and raw bytes — without pulling in a
//! web framework.

/// One part of a multipart body.
#[derive(Debug, Clone, PartialEq)]
pub struct Part {
    /// The `name` disposition parameter.
    pub name: String,
    /// The `filename` disposition parameter, when present.
    pub filename: Option<String>,
    /// The part's `Content-Type`, when present.
    pub content_type: Option<String>,
    /// Raw part bytes (binary-safe).
    pub data: Vec<u8>,
}

impl Part {
    /// The part's data decoded as UTF-8, lossily.
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.data).into_owned()
    }
}

/// Extract the `boundary` parameter from a `Content-Type` header value.
pub fn boundary_from_content_type(content_type: &str) -> Option<String> {
    let lower = content_type.to_ascii_lowercase();
    if !lower.contains("multipart/form-data") {
        return None;
    }
    for piece in content_type.split(';').skip(1) {
        let piece = piece.trim();
        let (key, value) = match piece.split_once('=') {
            Some((k, v)) => (k.trim().to_ascii_lowercase(), v.trim()),
            None => continue,
        };
        if key == "boundary" {
            let value = value.trim_matches('"');
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

/// Parse a full `multipart/form-data` body given its boundary.
pub fn parse(body: &[u8], boundary: &str) -> Result<Vec<Part>, String> {
    let mut delimiter = Vec::with_capacity(boundary.len() + 2);
    delimiter.extend_from_slice(b"--");
    delimiter.extend_from_slice(boundary.as_bytes());

    // Locate the first delimiter (there may be a preamble).
    let mut idx = match find(body, &delimiter, 0) {
        Some(p) => p + delimiter.len(),
        None => return Err("boundary delimiter not found in body".into()),
    };

    let mut parts = Vec::new();
    loop {
        // After a delimiter comes either the closing `--` or a line break.
        if starts_with_at(body, idx, b"--") {
            break;
        }
        if starts_with_at(body, idx, b"\r\n") {
            idx += 2;
        } else if starts_with_at(body, idx, b"\n") {
            idx += 1;
        } else {
            return Err("malformed multipart body: junk after delimiter".into());
        }

        // The part ends where CRLF + delimiter begins.
        let (content_end, delim_start) = match find_part_end(body, idx, &delimiter) {
            Some(pair) => pair,
            None => return Err("unterminated part: no closing delimiter".into()),
        };
        let raw = &body[idx..content_end];

        let part = parse_part(raw)?;
        parts.push(part);

        idx = delim_start + delimiter.len();
    }
    Ok(parts)
}

/// Find the end of a part: the position where the part content ends and
/// the position where the next delimiter starts.  Per RFC 2046 the
/// delimiter is *preceded* by a CRLF, so payload bytes that merely look
/// like a bare `--boundary` never terminate a part.
fn find_part_end(body: &[u8], from: usize, delimiter: &[u8]) -> Option<(usize, usize)> {
    let mut needle = Vec::with_capacity(delimiter.len() + 2);
    needle.extend_from_slice(b"\r\n");
    needle.extend_from_slice(delimiter);
    match find(body, &needle, from) {
        Some(pos) => Some((pos, pos + 2)),
        None => None,
    }
}

/// Parse one part: header block, blank line, then content bytes.
fn parse_part(raw: &[u8]) -> Result<Part, String> {
    // Split headers from content at the first blank line.
    let (head, content) = if let Some(p) = find(raw, b"\r\n\r\n", 0) {
        (&raw[..p], &raw[p + 4..])
    } else if let Some(p) = find(raw, b"\n\n", 0) {
        (&raw[..p], &raw[p + 2..])
    } else {
        // Headerless part: treat the whole block as content with no
        // fields (rejected by callers that need a filename).
        (raw, [].as_slice())
    };

    let mut name = String::new();
    let mut filename = None;
    let mut content_type = None;

    for line in head.split(|&b| b == b'\n') {
        let line = strip_cr(line);
        if line.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(line).into_owned();
        let (hname, hvalue) = match line.split_once(':') {
            Some((n, v)) => (n.trim().to_ascii_lowercase(), v.trim().to_string()),
            None => continue,
        };
        match hname.as_str() {
            "content-disposition" => {
                for param in hvalue.split(';').skip(1) {
                    let param = param.trim();
                    let (k, v) = match param.split_once('=') {
                        Some((k, v)) => (k.trim(), v.trim()),
                        None => continue,
                    };
                    let v = v.trim_matches('"').to_string();
                    match k.to_ascii_lowercase().as_str() {
                        "name" => name = v,
                        "filename" => filename = Some(v),
                        _ => {}
                    }
                }
            }
            "content-type" => content_type = Some(hvalue),
            _ => {}
        }
    }

    Ok(Part {
        name,
        filename,
        content_type,
        data: content.to_vec(),
    })
}

/// Make an untrusted client-supplied filename safe to store on disk:
/// strip any path components, keep only conservative characters and cap
/// the length.  Path traversal (`../`) becomes harmless underscores.
pub fn sanitize_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim_matches('.');
    let mut out = String::with_capacity(base.len());
    for c in base.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
            out.push(c);
        } else {
            out.push('_');
        }
    }
    while out.starts_with('.') {
        out.remove(0);
    }
    let truncated: String = out.chars().take(120).collect();
    if truncated.is_empty() {
        "upload.bin".to_string()
    } else {
        truncated
    }
}

fn strip_cr(line: &[u8]) -> &[u8] {
    match line.last() {
        Some(b'\r') => &line[..line.len() - 1],
        _ => line,
    }
}

fn starts_with_at(hay: &[u8], at: usize, prefix: &[u8]) -> bool {
    hay.len() >= at + prefix.len() && &hay[at..at + prefix.len()] == prefix
}

/// Substring search for byte patterns.
pub(crate) fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() || from > hay.len() - needle.len() {
        return None;
    }
    let first = needle[0];
    let mut i = from;
    while i + needle.len() <= hay.len() {
        if hay[i] == first && &hay[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_body(boundary: &str, parts: &[(&str, Option<&str>, &str, &[u8])]) -> Vec<u8> {
        let mut body = Vec::new();
        for (name, filename, content_type, data) in parts {
            body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
            match filename {
                Some(f) => body.extend_from_slice(
                    format!(
                        "Content-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\n",
                        name, f
                    )
                    .as_bytes(),
                ),
                None => body.extend_from_slice(
                    format!("Content-Disposition: form-data; name=\"{}\"\r\n", name).as_bytes(),
                ),
            }
            body.extend_from_slice(format!("Content-Type: {}\r\n", content_type).as_bytes());
            body.extend_from_slice(b"\r\n");
            body.extend_from_slice(data);
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(format!("--{}--\r\n", boundary).as_bytes());
        body
    }

    #[test]
    fn extracts_boundary() {
        assert_eq!(
            boundary_from_content_type("multipart/form-data; boundary=abc123"),
            Some("abc123".into())
        );
        assert_eq!(
            boundary_from_content_type("multipart/form-data; boundary=\"quoted boundary\""),
            Some("quoted boundary".into())
        );
        assert_eq!(boundary_from_content_type("application/json"), None);
    }

    #[test]
    fn parses_file_upload() {
        let boundary = "----WebKitFormBoundaryOmniBus01";
        let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 1, 2, 3];
        let body = build_body(
            boundary,
            &[
                ("file", Some("telemetry.png"), "image/png", &png),
                ("note", None, "text/plain", b"hello"),
            ],
        );
        let parts = parse(&body, boundary).unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].name, "file");
        assert_eq!(parts[0].filename.as_deref(), Some("telemetry.png"));
        assert_eq!(parts[0].content_type.as_deref(), Some("image/png"));
        assert_eq!(parts[0].data, png);
        assert_eq!(parts[1].name, "note");
        assert_eq!(parts[1].filename, None);
        assert_eq!(parts[1].text(), "hello");
    }

    #[test]
    fn binary_payload_with_delimiter_like_bytes_survives() {
        let boundary = "bnd";
        let payload: Vec<u8> = vec![0x0A, b'-', b'-', b'b', b'n', b'd', 0xFF, 0xFE];
        let body = build_body(boundary, &[("file", Some("a.bin"), "application/octet-stream", &payload)]);
        let parts = parse(&body, boundary).unwrap();
        assert_eq!(parts[0].data, payload);
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse(b"not multipart", "missing").is_err());
        let bad: &[u8] = b"--missing\r\nno headers here";
        assert!(parse(bad, "missing").is_err());
    }

    #[test]
    fn sanitize_blocks_traversal() {
        assert_eq!(sanitize_filename("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_filename("C:\\temp\\photo.jpg"), "photo.jpg");
        assert_eq!(sanitize_filename("a b;rm -rf.png"), "a_b_rm_-rf.png");
        assert_eq!(sanitize_filename(""), "upload.bin");
        assert_eq!(sanitize_filename(".."), "upload.bin");
        assert_eq!(sanitize_filename(".hidden"), "hidden");
        assert_eq!(sanitize_filename("noext"), "noext");
        let long = "x".repeat(300);
        assert_eq!(sanitize_filename(&long).len(), 120);
    }
}
