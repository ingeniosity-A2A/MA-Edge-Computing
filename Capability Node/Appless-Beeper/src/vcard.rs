//! VCard 3.0 generation for the app-less entry-point layer.
//!
//! The 2nd Cybernetic Framework uses VCard (`.vcf`) contact files as the
//! native OS-facing entry point: a `.vcf` imported into the Android contacts
//! app exposes `URL` / `TEL` fields that, when tapped, launch the embedded
//! server-driven dashboard or dial the SIP bridge over the Tailscale
//! overlay — no dedicated app installation required.
//!
//! This module renders RFC 6350-style cards with:
//!
//! * CRLF line endings and folding of long lines into ≤75 octet physical
//!   lines (opt-in via [`VCard::folding`], because many on-device contact
//!   importers behave best with the single-line form used by the original
//!   framework artifacts),
//! * RFC 6350 §3.4 text-value escaping for `FN` / `ORG` / `TITLE` / `NOTE`,
//! * minimal percent-encoding for `data:text/html,...` URIs embedded in the
//!   `URL` property.

/// Percent-encode a payload for safe embedding inside a `data:text/html`
/// URI stored in a VCard `URL` property.
///
/// Keeps the payload readable (matching the framework's original artifacts)
/// while escaping the characters that would break a data URI or a contact
/// record: spaces, `"`, `#`, `%`, `<`, `>`, backslash, backtick, braces,
/// pipes, `^` and control characters.
pub fn encode_data_uri(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let keep = b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'_' | b'.' | b'~' | b'!' | b'$' | b'&' | b'\'' | b'(' | b')' | b'*'
                    | b'+' | b',' | b'/' | b':' | b';' | b'=' | b'?' | b'@' | b'[' | b']'
            );
        if keep {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(hex_digit(b >> 4));
            out.push(hex_digit(b & 0x0f));
        }
    }
    out
}

/// One uppercase hexadecimal digit for percent-encoding.
fn hex_digit(b: u8) -> char {
    match b {
        0..=9 => (b'0' + b) as char,
        _ => (b'A' + b - 10) as char,
    }
}

/// Escape a VCard *text* value per RFC 6350 §3.4: backslashes, semicolons,
/// commas and newlines must not appear raw in compound text properties.
pub fn escape_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c => out.push(c),
        }
    }
    out
}

/// Fold a single logical line into physical lines of at most 75 octets,
/// using the RFC 6350 §3.2 continuation form (CRLF + single space).
pub fn fold_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len() + 16);
    let mut count = 0usize;
    let mut wrapped = false;
    for ch in line.chars() {
        let len = ch.len_utf8();
        if count + len > 75 {
            out.push_str("\r\n ");
            count = 1; // The indentation space counts toward the limit.
            wrapped = true;
        }
        out.push(ch);
        count += len;
    }
    if !wrapped {
        // Return the line unchanged (caller adds its own line ending).
        return line.to_string();
    }
    out
}

/// Unfold a rendered VCard document back into logical lines (for tests and
/// import tooling): strips CRLF + space / tab continuations.
pub fn unfold_document(doc: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut current = String::new();
    for line in doc.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix(' ').or_else(|| line.strip_prefix('\t')) {
            current.push_str(rest);
        } else {
            if !current.is_empty() {
                lines.push(std::mem::take(&mut current));
            }
            current.push_str(line);
        }
    }
    if !current.is_empty() {
        lines.push(current);
    }
    lines
}

/// A single VCard property with optional type parameters.
#[derive(Debug, Clone, PartialEq)]
pub struct Property {
    /// Property name, e.g. `FN`, `URL`, `TEL`.
    pub name: String,
    /// Parameters, e.g. `[("TYPE", "WORK,VOICE")]`.
    pub params: Vec<(String, String)>,
    /// Raw (unescaped) property value.
    pub value: String,
}

/// Builder for a VCard 3.0 document.
#[derive(Debug, Clone, Default)]
pub struct VCard {
    props: Vec<Property>,
    folding: bool,
}

impl VCard {
    /// Start a new card with `BEGIN:VCARD` and `VERSION:3.0`.
    pub fn new() -> VCard {
        VCard {
            props: vec![
                Property {
                    name: "BEGIN".into(),
                    params: vec![],
                    value: "VCARD".into(),
                },
                Property {
                    name: "VERSION".into(),
                    params: vec![],
                    value: "3.0".into(),
                },
            ],
            folding: false,
        }
    }

    /// Enable RFC 6350 line folding (≤75 octets per physical line).
    pub fn folding(mut self, on: bool) -> VCard {
        self.folding = on;
        self
    }

    /// Push a raw property; the value is written as-is (no escaping).
    pub fn push_raw(mut self, name: &str, params: &[(&str, &str)], value: &str) -> VCard {
        self.props.push(Property {
            name: name.to_string(),
            params: params
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            value: value.to_string(),
        });
        self
    }

    /// Push a *text* property (`FN`, `ORG`, `TITLE`, `NOTE`, …), escaping
    /// the value per RFC 6350 §3.4.
    pub fn push_text(self, name: &str, params: &[(&str, &str)], value: &str) -> VCard {
        self.push_raw(name, params, &escape_text(value))
    }

    /// `FN` — formatted display name.
    pub fn full_name(self, value: &str) -> VCard {
        self.push_text("FN", &[], value)
    }

    /// `ORG` — organization name.
    pub fn org(self, value: &str) -> VCard {
        self.push_text("ORG", &[], value)
    }

    /// `TITLE` — job title / role description.
    pub fn title(self, value: &str) -> VCard {
        self.push_text("TITLE", &[], value)
    }

    /// `NOTE` — free-form note text.
    pub fn note(self, value: &str) -> VCard {
        self.push_text("NOTE", &[], value)
    }

    /// `TEL;TYPE=...` — telephone / SIP URI entry point.
    pub fn tel(self, types: &str, value: &str) -> VCard {
        self.push_raw("TEL", &[("TYPE", types)], value)
    }

    /// `URL;TYPE=...` — link entry point (works for `http(s):` and
    /// `data:text/html,...` URIs alike).
    pub fn url(self, kind: &str, value: &str) -> VCard {
        self.push_raw("URL", &[("TYPE", kind)], value)
    }

    /// Render the complete document, terminated with `END:VCARD`.
    pub fn render(&self) -> String {
        let mut doc = String::new();
        // The property list already opens with BEGIN/VERSION (see `new`).
        for prop in &self.props {
            let mut line = String::new();
            line.push_str(&prop.name);
            for (k, v) in &prop.params {
                line.push(';');
                line.push_str(k);
                line.push('=');
                line.push_str(v);
            }
            line.push(':');
            line.push_str(&prop.value);
            if self.folding {
                doc.push_str(&fold_line(&line));
            } else {
                doc.push_str(&line);
            }
            doc.push_str("\r\n");
        }
        doc.push_str("END:VCARD\r\n");
        doc
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_basic_card() {
        let card = VCard::new()
            .full_name("Omnibus Core Node")
            .org("2nd Cybernetic Framework")
            .title("System Command Interface")
            .tel("WORK,VOICE", "sip:control_plane@100.129.159.107")
            .render();
        assert!(card.starts_with("BEGIN:VCARD\r\nVERSION:3.0\r\n"));
        assert!(card.ends_with("END:VCARD\r\n"));
        assert!(card.contains("TEL;TYPE=WORK,VOICE:sip:control_plane@100.129.159.107\r\n"));
        assert!(card.contains("FN:Omnibus Core Node\r\n"));
    }

    #[test]
    fn escapes_text_values() {
        assert_eq!(escape_text("a,b;c\nd\\e"), "a\\,b\\;c\\nd\\\\e");
        let card = VCard::new().note("Hello, world; test").render();
        assert!(card.contains("NOTE:Hello\\, world\\; test"));
    }

    #[test]
    fn data_uri_encoding_is_browsable() {
        let html = r#"<a href="x y#z">A & B</a>"#;
        let encoded = encode_data_uri(html);
        assert!(!encoded.contains(' '), "spaces must be encoded");
        assert!(!encoded.contains('#'), "fragment markers must be encoded");
        assert!(!encoded.contains('"'), "quotes must be encoded");
        assert!(encoded.contains("%22x%20y%23z%22"));
        // A raw percent in the payload must become %25, never a bare escape.
        assert!(encode_data_uri("100% sure").contains("100%25%20sure"));
        // Delimiters that would break a data URI survive round-tripping.
        assert!(encode_data_uri("a<b>c").contains("a%3Cb%3Ec"));
    }

    #[test]
    fn folding_respects_75_octets_and_round_trips() {
        let long = "URL;TYPE=WORK:data:text/html;charset=utf-8,";
        let value = "x".repeat(300);
        let line = format!("{}{}", long, value);
        let folded = fold_line(&line);
        let physical: Vec<&str> = folded.split("\r\n ").collect();
        for p in &physical {
            assert!(p.len() <= 75, "physical line too long: {}", p.len());
        }
        let joined: String = physical.concat();
        assert_eq!(joined, line);

        let card = VCard::new()
            .folding(true)
            .url("WORK", &format!("{}{}", long, value))
            .render();
        for line in card.split("\r\n") {
            assert!(line.len() <= 75, "folded document has a long line");
        }
        let unfolded = unfold_document(&card);
        assert!(unfolded.iter().any(|l| l.starts_with("URL;TYPE=WORK:") && l.len() > 75));
    }
}
