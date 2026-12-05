//! Server-Driven UI (SDUI): the layout lives on the server as JSON, the
//! phone only renders it.
//!
//! The SDUI loop from the blueprint:
//!
//! ```text
//! [ VCard click / URL ]
//!    |  (Tailscale IP request)
//!    v
//! [ OCI server (SDUI engine) ] ---> returns JSON layout schema
//!    |  (pushed to the terminal browser)
//!    v
//! [ Universal renderer (HTML/Tailwind) ] ---> draws buttons, boxes, logs
//! ```
//!
//! [`SduiSchema`] is the component layout schema: it serializes to the JSON
//! shape the blueprint defines (`screen` + `components`), parses arbitrary
//! schemas back into components ([`Component::from_json`]) and renders to
//! a dark-theme HTML page with Tailwind classes — so the layout can be
//! changed on the server at any time and every device adapts instantly.

use crate::config::{NodeConfig, Target};
use crate::json::Value;
use crate::store::Stats;

/// One rendered component in a server-driven screen.
#[derive(Debug, Clone, PartialEq)]
pub enum Component {
    /// Bold screen heading.
    Header {
        text: String,
        /// Optional Tailwind color class (e.g. `text-emerald-400`).
        color: Option<String>,
    },
    /// Label/value status block (e.g. "Network Path: Tailscale link active").
    Status {
        label: String,
        value: String,
    },
    /// Telemetry box with a custom Tailwind style string.
    TelemetryBox {
        label: String,
        value: String,
        style: Option<String>,
    },
    /// Action button linking to a runtime endpoint.
    ActionButton {
        label: String,
        action_url: String,
        style: Option<String>,
    },
    /// File upload trigger that POSTs multipart data to the runtime.
    UploadWidget {
        label: String,
        upload_url: String,
    },
    /// Grid of stat tiles (label, big value).
    Stats {
        label: String,
        items: Vec<(String, String)>,
    },
}

impl Component {
    /// Rehydrate a component from its JSON form.
    pub fn from_json(v: &Value) -> Result<Component, String> {
        let ty = v
            .get("type")
            .and_then(|t| t.as_str())
            .ok_or_else(|| "component missing 'type'".to_string())?;
        let text = || {
            v.get("text")
                .and_then(|t| t.as_str())
                .unwrap_or_default()
                .to_string()
        };
        let label = || {
            v.get("label")
                .and_then(|t| t.as_str())
                .unwrap_or_default()
                .to_string()
        };
        let value = || {
            v.get("value")
                .and_then(|t| t.as_str())
                .unwrap_or_default()
                .to_string()
        };
        let style = || {
            v.get("style")
                .and_then(|t| t.as_str())
                .map(|s| s.to_string())
        };
        match ty {
            "header" => Ok(Component::Header {
                text: text(),
                color: v.get("color").and_then(|c| c.as_str()).map(|s| s.to_string()),
            }),
            "status" => Ok(Component::Status {
                label: label(),
                value: value(),
            }),
            "telemetry_box" => Ok(Component::TelemetryBox {
                label: label(),
                value: value(),
                style: style(),
            }),
            "action_button" => Ok(Component::ActionButton {
                label: v
                    .get("label")
                    .or_else(|| v.get("text"))
                    .and_then(|t| t.as_str())
                    .unwrap_or_default()
                    .to_string(),
                action_url: v
                    .get("action_url")
                    .or_else(|| v.get("target"))
                    .and_then(|t| t.as_str())
                    .unwrap_or_default()
                    .to_string(),
                style: style(),
            }),
            "upload_widget" => Ok(Component::UploadWidget {
                label: label(),
                upload_url: v
                    .get("upload_url")
                    .and_then(|t| t.as_str())
                    .unwrap_or_default()
                    .to_string(),
            }),
            "stats" => {
                let mut items = Vec::new();
                if let Some(arr) = v.get("items").and_then(|i| i.as_arr()) {
                    for item in arr {
                        items.push((
                            item.get("label")
                                .and_then(|t| t.as_str())
                                .unwrap_or_default()
                                .to_string(),
                            item.get("value")
                                .and_then(|t| t.as_str())
                                .unwrap_or_default()
                                .to_string(),
                        ));
                    }
                }
                Ok(Component::Stats {
                    label: label(),
                    items,
                })
            }
            other => Err(format!("unknown component type '{}'", other)),
        }
    }

    /// Serialize the component to its JSON form.
    pub fn to_json(&self) -> Value {
        let mut pairs: Vec<(String, Value)> = Vec::new();
        match self {
            Component::Header { text, color } => {
                pairs.push(("type".into(), Value::s("header")));
                pairs.push(("text".into(), Value::s(text.clone())));
                if let Some(c) = color {
                    pairs.push(("color".into(), Value::s(c.clone())));
                }
            }
            Component::Status { label, value } => {
                pairs.push(("type".into(), Value::s("status")));
                pairs.push(("label".into(), Value::s(label.clone())));
                pairs.push(("value".into(), Value::s(value.clone())));
            }
            Component::TelemetryBox { label, value, style } => {
                pairs.push(("type".into(), Value::s("telemetry_box")));
                pairs.push(("label".into(), Value::s(label.clone())));
                pairs.push(("value".into(), Value::s(value.clone())));
                if let Some(s) = style {
                    pairs.push(("style".into(), Value::s(s.clone())));
                }
            }
            Component::ActionButton {
                label,
                action_url,
                style,
            } => {
                pairs.push(("type".into(), Value::s("action_button")));
                pairs.push(("label".into(), Value::s(label.clone())));
                pairs.push(("action_url".into(), Value::s(action_url.clone())));
                if let Some(s) = style {
                    pairs.push(("style".into(), Value::s(s.clone())));
                }
            }
            Component::UploadWidget { label, upload_url } => {
                pairs.push(("type".into(), Value::s("upload_widget")));
                pairs.push(("label".into(), Value::s(label.clone())));
                pairs.push(("upload_url".into(), Value::s(upload_url.clone())));
            }
            Component::Stats { label, items } => {
                pairs.push(("type".into(), Value::s("stats")));
                pairs.push(("label".into(), Value::s(label.clone())));
                pairs.push((
                    "items".into(),
                    Value::arr(items.iter().map(|(l, v)| {
                        Value::obj(vec![
                            ("label".to_string(), Value::s(l.clone())),
                            ("value".to_string(), Value::s(v.clone())),
                        ])
                    })),
                ));
            }
        }
        Value::obj(pairs)
    }

    /// Render one component to HTML using the Tailwind design language.
    fn render_html(&self, out: &mut String) {
        match self {
            Component::Header { text, color } => {
                let color = color.clone().unwrap_or_else(|| "text-slate-200".into());
                out.push_str("<h1 class=\"");
                out.push_str(&color);
                out.push_str(" text-2xl font-black tracking-tight border-b border-slate-700 pb-2\">");
                out.push_str(&escape_html(text));
                out.push_str("</h1>");
            }
            Component::Status { label, value } => {
                out.push_str("<div class=\"bg-slate-800 p-4 rounded-lg border border-slate-700\">");
                out.push_str("<span class=\"text-xs text-slate-400 block uppercase tracking-wider\">");
                out.push_str(&escape_html(label));
                out.push_str("</span><span class=\"text-sm font-semibold text-emerald-400\">");
                out.push_str(&escape_html(value));
                out.push_str("</span></div>");
            }
            Component::TelemetryBox { label, value, style } => {
                let class = style
                    .clone()
                    .unwrap_or_else(|| "bg-slate-800 p-4 rounded-lg border border-slate-700".into());
                out.push_str("<div class=\"");
                out.push_str(&class);
                out.push_str("\"><span class=\"text-xs text-slate-400 block uppercase tracking-wider\">");
                out.push_str(&escape_html(label));
                out.push_str("</span><span class=\"text-sm font-semibold text-emerald-400\">");
                out.push_str(&escape_html(value));
                out.push_str("</span></div>");
            }
            Component::ActionButton {
                label,
                action_url,
                style,
            } => {
                let class = style.clone().unwrap_or_else(|| {
                    "block w-full bg-blue-600 hover:bg-blue-700 text-center font-bold p-3 rounded-lg shadow-md active:bg-blue-800 transition".into()
                });
                out.push_str("<a href=\"");
                out.push_str(&escape_html(action_url));
                out.push_str("\" class=\"");
                out.push_str(&class);
                out.push_str("\">");
                out.push_str(&escape_html(label));
                out.push_str("</a>");
            }
            Component::UploadWidget { label, upload_url } => {
                out.push_str("<label class=\"block w-full text-center bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-bold py-2.5 px-4 rounded-lg transition text-xs uppercase tracking-wider cursor-pointer shadow-sm\">");
                out.push_str("<input type=\"file\" accept=\"image/*\" class=\"hidden\" onchange=\"fetch('");
                out.push_str(&escape_js(upload_url));
                out.push_str("',{method:'POST',body:new FormData()}).catch(function(){})\">");
                out.push_str(&escape_html(label));
                out.push_str("</label>");
            }
            Component::Stats { label, items } => {
                out.push_str("<div class=\"bg-slate-800 p-4 rounded-lg border border-slate-700 space-y-3\">");
                out.push_str("<div class=\"text-xs text-slate-400 font-bold uppercase tracking-widest\">");
                out.push_str(&escape_html(label));
                out.push_str("</div><div class=\"grid grid-cols-2 gap-4\">");
                for (i, (l, v)) in items.iter().enumerate() {
                    if i > 0 {
                        out.push_str("<div class=\"border-l border-slate-700 pl-4\">");
                    } else {
                        out.push_str("<div>");
                    }
                    out.push_str("<div class=\"text-2xl font-black text-slate-200\">");
                    out.push_str(&escape_html(v));
                    out.push_str("</div><div class=\"text-[10px] text-slate-500 uppercase font-bold mt-1\">");
                    out.push_str(&escape_html(l));
                    out.push_str("</div></div>");
                }
                out.push_str("</div></div>");
            }
        }
    }
}

/// A complete server-driven screen.
#[derive(Debug, Clone, PartialEq)]
pub struct SduiSchema {
    pub screen: String,
    pub components: Vec<Component>,
}

impl SduiSchema {
    /// Serialize to the blueprint's JSON layout schema form.
    pub fn to_json(&self) -> Value {
        Value::obj(vec![
            ("screen".to_string(), Value::s(self.screen.clone())),
            (
                "components".to_string(),
                Value::arr(self.components.iter().map(|c| c.to_json())),
            ),
        ])
    }

    /// Parse a JSON layout schema into a screen definition.
    pub fn from_json(v: &Value) -> Result<SduiSchema, String> {
        let screen = v
            .get("screen")
            .or_else(|| v.get("title"))
            .and_then(|s| s.as_str())
            .ok_or_else(|| "schema missing 'screen'".to_string())?
            .to_string();
        let arr = v
            .get("components")
            .and_then(|c| c.as_arr())
            .ok_or_else(|| "schema missing 'components'".to_string())?;
        let mut components = Vec::new();
        for item in arr {
            components.push(Component::from_json(item)?);
        }
        Ok(SduiSchema { screen, components })
    }

    /// Build the "Omnibus Core Control" screen from live node state.
    pub fn omnibus(cfg: &NodeConfig, stats: &Stats) -> SduiSchema {
        SduiSchema {
            screen: "Omnibus Core Control".to_string(),
            components: vec![
                Component::Header {
                    text: "System Framework Status: ACTIVE".to_string(),
                    color: Some("text-emerald-400".to_string()),
                },
                Component::TelemetryBox {
                    label: "DuckDB Node Status".to_string(),
                    value: "Connected via Tailscale Overlay".to_string(),
                    style: Some("bg-slate-800 p-3 rounded mb-4 text-sm".to_string()),
                },
                Component::Status {
                    label: "Network Path".to_string(),
                    value: format!("Tailscale WireGuard Link Active ({})", cfg.tailscale_ip),
                },
                Component::Status {
                    label: "Node".to_string(),
                    value: cfg.node_name.clone(),
                },
                Component::Stats {
                    label: "Viewport Analytics".to_string(),
                    items: vec![
                        ("Call Logs".to_string(), stats.call_logs.to_string()),
                        (
                            "Text Stats".to_string(),
                            stats.text_dispatches.to_string(),
                        ),
                        ("Uploads".to_string(), stats.uploads.to_string()),
                        ("Visits".to_string(), stats.visits.to_string()),
                    ],
                },
                Component::ActionButton {
                    label: "Send Quick Lab Text".to_string(),
                    action_url: cfg.sms_url(
                        Target::Cloud,
                        &cfg.sms_demo_to,
                        "System Check: Hello from the 2nd Cybernetic Framework overlay via Wi-Fi.",
                    ),
                    style: Some(
                        "bg-blue-600 hover:bg-blue-700 text-white font-medium p-3 rounded text-center block"
                            .to_string(),
                    ),
                },
                Component::UploadWidget {
                    label: "Upload Picture".to_string(),
                    upload_url: cfg.upload_url(Target::Cloud),
                },
            ],
        }
    }

    /// Render through the universal HTML shell (Tailwind dark theme).
    pub fn render_html(&self) -> String {
        let mut out = String::with_capacity(4096);
        out.push_str("<!DOCTYPE html>\n<html>\n<head>\n");
        out.push_str("<script src=\"https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4\"></script>\n");
        out.push_str("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n");
        out.push_str("<title>");
        out.push_str(&escape_html(&self.screen));
        out.push_str("</title>\n</head>\n");
        out.push_str("<body class=\"bg-slate-900 text-slate-100 p-6 font-mono\">\n");
        out.push_str("<div class=\"max-w-md mx-auto space-y-4\">\n");
        for c in &self.components {
            c.render_html(&mut out);
            out.push('\n');
        }
        out.push_str("</div>\n</body>\n</html>\n");
        out
    }
}

/// Escape text for safe interpolation into HTML element content and
/// attribute values.
pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// Escape text for safe interpolation into a single-quoted JS string.
pub fn escape_js(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\'' => out.push_str("\\'"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            '<' => out.push_str("\\x3c"),
            '>' => out.push_str("\\x3e"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_blueprint_schema_example() {
        // The exact JSON example from the SDUI section of the blueprint.
        let src = r#"{
            "screen": "Omnibus Core Control",
            "components": [
                {"type": "header", "text": "System Framework Status: ACTIVE", "style": "text-emerald-400 font-bold text-xl mb-4"},
                {"type": "telemetry_box", "label": "DuckDB Node Status", "value": "Connected via Tailscale Overlay", "style": "bg-slate-800 p-3 rounded mb-4 text-sm"},
                {"type": "action_button", "label": "Send Quick Lab Text", "action_url": "http://100.129.159.107:8080/sms", "style": "bg-blue-600 hover:bg-blue-700 text-white font-medium p-3 rounded text-center block"}
            ]
        }"#;
        let schema = SduiSchema::from_json(&crate::json::parse(src).unwrap()).unwrap();
        assert_eq!(schema.screen, "Omnibus Core Control");
        assert_eq!(schema.components.len(), 3);
        assert!(matches!(&schema.components[0], Component::Header { text, .. } if text == "System Framework Status: ACTIVE"));
        let html = schema.render_html();
        assert!(html.contains("Omnibus Core Control"));
        assert!(html.contains("Send Quick Lab Text"));
        assert!(html.contains("http://100.129.159.107:8080/sms"));
        assert!(html.contains("cdn.jsdelivr.net"));
        assert!(html.contains("viewport"));
    }

    #[test]
    fn json_round_trip() {
        let cfg = NodeConfig::default();
        let schema = SduiSchema::omnibus(&cfg, &Stats::demo());
        let json = schema.to_json();
        let back = SduiSchema::from_json(&json).unwrap();
        assert_eq!(schema, back);
    }

    #[test]
    fn rejects_unknown_component_type() {
        let v = crate::json::parse(r#"{"type":"holo_deck"}"#).unwrap();
        assert!(Component::from_json(&v).is_err());
    }

    #[test]
    fn omnibus_screen_renders_endpoints() {
        let cfg = NodeConfig::default();
        let html = SduiSchema::omnibus(&cfg, &Stats::default()).render_html();
        assert!(html.contains("/sms?to=%2B14045550100"), "quick-action SMS URL missing: {}", html);
        assert!(html.contains("/upload"));
        assert!(html.contains("Tailscale"));
    }

    #[test]
    fn html_escaping() {
        assert_eq!(escape_html(r#"<a>&"'"#), "&lt;a&gt;&amp;&quot;&#39;");
        assert_eq!(escape_js(r#"'\x"#), "\\'\\\\x");
    }
}
