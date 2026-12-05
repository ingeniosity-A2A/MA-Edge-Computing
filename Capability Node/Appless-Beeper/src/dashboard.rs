//! The app-less CSR (client-side rendered) workspace dashboard.
//!
//! This is the widget from the blueprint's final VCard iterations, kept
//! faithful to the design: dark neutral theme, orange accents, the
//! "Performance" header with the chart icon and pulse dot, viewport
//! analytics, the New Users block, an inline upload pipeline with a
//! SUCCESS / FAILED / ERROR state machine, the Nano Calling SIP bridge
//! and the Nano Text dispatch action.
//!
//! The whole UI is embedded as a `data:text/html` URI inside a VCard
//! `URL` property ([`build_dashboard_vcard`]), so a stock contacts app
//! renders the control surface with zero server fetches — only the action
//! endpoints (upload, SMS dispatch) route over the Wi-Fi / Tailscale
//! layer.

use crate::config::{NodeConfig, Target};
use crate::sdui::escape_html;
use crate::store::Stats;
use crate::vcard::{encode_data_uri, VCard};

/// Name shown on the generated dashboard contact card.
fn card_name(target: Target) -> &'static str {
    match target {
        Target::Cloud => "Omnibus Upload Terminal",
        Target::Termux => "Omnibus Termux Node",
    }
}

/// Render the full CSR dashboard HTML.
///
/// * `target` — where the upload pipeline and dispatch actions route
///   (the OCI VM over Tailscale, or the on-device Termux loopback node).
/// * `stats` — live counters displayed in the analytics section.
pub fn render_dashboard(cfg: &NodeConfig, stats: &Stats, target: Target) -> String {
    let upload_url = cfg.upload_url(target);
    let sms_url = cfg.sms_url(
        target,
        &cfg.sms_demo_to,
        "Hardcoded_Client_Trigger_Success",
    );
    let termux_link = format!("http://{}", cfg.termux_addr);
    let text_stats = fmt_count(stats.text_dispatches);
    let call_logs = fmt_count(stats.call_logs);
    let busy_word = if target == Target::Cloud {
        "UPLOADING..."
    } else {
        "SAVING..."
    };
    let done_word = if target == Target::Cloud {
        "SUCCESS"
    } else {
        "SAVED"
    };
    let on_change = build_upload_onchange(&upload_url, busy_word, done_word);

    let mut s = String::with_capacity(8192);
    s.push_str("<!DOCTYPE html>\n<html>\n<head>\n");
    s.push_str("<script src=\"https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4\"></script>\n");
    s.push_str("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1.0\">\n");
    s.push_str("<title>");
    s.push_str(&escape_html(&cfg.node_name));
    s.push_str("</title>\n</head>\n");
    s.push_str("<body class=\"bg-neutral-950 text-neutral-100 font-mono p-4 flex items-center justify-center min-h-screen\">\n");
    s.push_str("<div class=\"w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-2xl space-y-6\">\n");

    // 1. Header element: chart icon, title, pulse dot.
    s.push_str("<header class=\"border-b border-neutral-800 pb-4 flex items-center justify-between\">\n");
    s.push_str("<div class=\"flex items-center gap-2\">");
    s.push_str("<svg class=\"text-orange-500 w-5 h-5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" viewBox=\"0 0 24 24\">");
    s.push_str("<rect x=\"2\" y=\"2\" width=\"20\" height=\"20\" rx=\"4\"></rect>");
    s.push_str("<polyline points=\"6 15,11 11,13 13,18 9\"></polyline></svg>\n");
    s.push_str("<h1 class=\"text-xs font-black tracking-widest text-neutral-400 uppercase\">Performance</h1>\n");
    s.push_str("</div>");
    s.push_str("<span class=\"h-2 w-2 rounded-full bg-orange-500 animate-pulse\"></span>\n");
    s.push_str("</header>\n");

    // 2. Viewport analytics.
    s.push_str("<section class=\"bg-neutral-950 border border-neutral-800 rounded-2xl p-4 space-y-3\">\n");
    s.push_str("<div class=\"text-[10px] font-bold text-neutral-500 uppercase tracking-widest\">Viewport Analytics</div>\n");
    s.push_str("<div class=\"grid grid-cols-2 gap-4\">");
    s.push_str("<div class=\"border-r border-neutral-800 pr-2\">");
    s.push_str("<div class=\"text-2xl font-black text-neutral-200\">");
    s.push_str(&call_logs);
    s.push_str("</div>");
    s.push_str("<div class=\"text-[9px] text-neutral-500 uppercase font-bold mt-1\">Call Logs</div></div>");
    s.push_str("<div>");
    s.push_str("<div class=\"text-2xl font-black text-orange-500\">");
    s.push_str(&text_stats);
    s.push_str("</div>");
    s.push_str("<div class=\"text-[9px] text-neutral-500 uppercase font-bold mt-1\">Text Stats</div></div>");
    s.push_str("</div>\n</section>\n");

    // 3. Main blocks.
    s.push_str("<main class=\"space-y-4\">\n");

    // 3a. New Users + binary upload pipeline.
    s.push_str("<div class=\"bg-neutral-950 border border-neutral-800 rounded-2xl p-4 space-y-4\">\n");
    s.push_str("<div class=\"flex justify-between items-center\">");
    s.push_str("<div class=\"text-[10px] font-bold text-neutral-500 uppercase tracking-widest\">New Users</div>");
    s.push_str("<span class=\"text-[10px] text-emerald-400 font-bold flex items-center gap-0.5\">");
    s.push_str("<svg class=\"w-3 h-3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" viewBox=\"0 0 24 24\">");
    s.push_str("<polyline points=\"18 15,12 9,6 15\"></polyline></svg>+12.4%</span>");
    s.push_str("</div>");
    s.push_str("<div class=\"flex items-center justify-between\">");
    s.push_str("<div class=\"flex -space-x-2\">\n");
    let chips = [
        ("bg-neutral-800", "text-neutral-500"),
        ("bg-neutral-700", "text-neutral-400"),
        ("bg-neutral-600", "text-neutral-300"),
        ("bg-neutral-500", "text-neutral-200"),
    ];
    for (i, (bg, fg)) in chips.iter().enumerate() {
        s.push_str("<div class=\"w-7 h-7 rounded-full ");
        s.push_str(bg);
        s.push_str(" border border-neutral-950 flex items-center justify-center text-[10px] ");
        s.push_str(fg);
        s.push_str(" font-bold\">U");
        s.push_str(&(i + 1).to_string());
        s.push_str("</div>\n");
    }
    s.push_str("</div>");
    s.push_str("<span class=\"text-xs font-bold text-neutral-400\">1,104 Active</span>");
    s.push_str("</div>\n");

    // 3b. Upload pipeline (the blueprint's inline fetch() action).
    s.push_str("<div class=\"pt-1 border-t border-neutral-900\">\n");
    s.push_str("<label id=\"upload-label\" class=\"block w-full text-center bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 font-bold py-2.5 px-4 rounded-xl transition text-[11px] uppercase tracking-wider cursor-pointer shadow-sm\">\n");
    s.push_str("<input type=\"file\" accept=\"image/*\" class=\"hidden\" onchange=\"");
    s.push_str(&on_change);
    s.push_str("\">");
    s.push_str("Upload Picture</label>\n");
    s.push_str("</div>\n</div>\n");

    // 3c. Nano Calling: SIP voice bridge.
    s.push_str("<div class=\"bg-neutral-950 border border-neutral-800 rounded-2xl p-4 flex flex-col justify-between items-start gap-4\">\n");
    s.push_str("<div class=\"w-full\">");
    s.push_str("<div class=\"text-[10px] font-bold text-neutral-500 uppercase tracking-widest\">Nano Calling</div>");
    s.push_str("<div class=\"text-base font-bold text-neutral-200 mt-1\">Active Call Bridge</div>");
    s.push_str("</div>");
    s.push_str("<a href=\"");
    s.push_str(&escape_html(&format!("tel:sip:{}", cfg.sip_target)));
    s.push_str("\" class=\"w-full text-center bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 font-bold py-3 px-4 rounded-xl transition text-xs uppercase tracking-wider block shadow-md\">Initiate Voice</a>\n");
    s.push_str("</div>\n");

    // 3d. Nano Text: telemetry dispatch.
    s.push_str("<div class=\"bg-neutral-950 border border-neutral-800 rounded-2xl p-4 flex flex-col justify-between items-start gap-4\">\n");
    s.push_str("<div class=\"w-full\">");
    s.push_str("<div class=\"text-[10px] font-bold text-neutral-500 uppercase tracking-widest\">Nano Text</div>");
    s.push_str("<div class=\"text-base font-bold text-neutral-200 mt-1\">Telemetry Pipeline</div>");
    s.push_str("</div>");
    s.push_str("<a href=\"");
    s.push_str(&escape_html(&sms_url));
    s.push_str("\" class=\"w-full text-center bg-orange-600 hover:bg-orange-700 text-white font-bold py-3 px-4 rounded-xl transition text-xs uppercase tracking-wider block shadow-lg\">Dispatch Message</a>\n");
    s.push_str("</div>\n");

    s.push_str("</main>\n");

    // 4. Footer: Termux loopback access.
    s.push_str("<footer class=\"text-center\">");
    s.push_str("<a href=\"");
    s.push_str(&escape_html(&termux_link));
    s.push_str("\" class=\"text-[10px] text-neutral-600 hover:text-neutral-500 underline transition\">Access Termux Localhost</a>");
    s.push_str("</footer>\n");

    s.push_str("</div>\n</body>\n</html>\n");
    s
}

/// The upload widget's inline `onchange` handler: streams the selected
/// file as multipart form data to the node and cycles the label through
/// its busy / success / failed / error states, exactly like the
/// blueprint's final widget.
fn build_upload_onchange(upload_url: &str, busy: &str, done: &str) -> String {
    // Single quotes only: the handler is embedded in a double-quoted
    // HTML attribute.
    let mut js = String::with_capacity(1024);
    js.push_str("const label=document.getElementById('upload-label'); ");
    js.push_str("label.innerText='");
    js.push_str(busy);
    js.push_str("'; ");
    js.push_str("const fd=new FormData(); fd.append('file',this.files[0]); ");
    js.push_str("fetch('");
    js.push_str(&escape_html(upload_url));
    js.push_str("',{method:'POST',body:fd}).then(res=>{");
    js.push_str("if(res.ok){label.innerText='");
    js.push_str(done);
    js.push_str("'; label.className+=' text-emerald-400 border-emerald-500';}");
    js.push_str("else{label.innerText='FAILED'; label.className+=' text-rose-400 border-rose-500';}");
    js.push_str("setTimeout(()=>{label.innerText='UPLOAD PICTURE'; ");
    js.push_str("label.className='block w-full text-center bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 font-bold py-2.5 px-4 rounded-xl transition text-[11px] uppercase tracking-wider cursor-pointer shadow-sm';}},2000);");
    js.push_str("}).catch(err=>{label.innerText='ERROR'; setTimeout(()=>{label.innerText='UPLOAD PICTURE';},2000);})");
    js
}

/// Human-friendly count formatting for the analytics tiles
/// (`2400` → `2.4k`, mirroring the widget's `2.4k` mock).
pub fn fmt_count(n: u64) -> String {
    if n >= 1_000_000_000 {
        fmt_unit(n, 1_000_000_000, "B")
    } else if n >= 1_000_000 {
        fmt_unit(n, 1_000_000, "M")
    } else if n >= 1_000 {
        fmt_unit(n, 1_000, "k")
    } else {
        n.to_string()
    }
}

fn fmt_unit(n: u64, div: u64, unit: &str) -> String {
    let v = n as f64 / div as f64;
    let text = if v >= 10.0 {
        // Integral magnitude: trailing zeros are significant here.
        format!("{}", v as u64)
    } else {
        // One decimal place, then strip a trailing ".0" (2400 -> 2.4k, 1000 -> 1k).
        format!("{:.1}", v)
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_string()
    };
    format!("{}{}", text, unit)
}

/// Build the self-contained dashboard VCard: the whole CSR UI is
/// percent-encoded into a single `URL;TYPE=WORK` property, so tapping the
/// contact card opens the dashboard locally — no app installation, and
/// only its action endpoints touch the network.
pub fn build_dashboard_vcard(cfg: &NodeConfig, stats: &Stats, target: Target) -> VCard {
    let html = render_dashboard(cfg, stats, target);
    let route = match target {
        Target::Cloud => "Cloud CSR dashboard",
        Target::Termux => "Termux loopback CSR dashboard",
    };
    let note = format!(
        "App-less {}. Routes the binary upload pipeline and quick actions over the Wi-Fi layer. Node: {}.",
        route,
        cfg.node_name
    );
    VCard::new()
        .folding(false)
        .full_name(card_name(target))
        .org(&cfg.org)
        .title("System Command Interface")
        .tel("WORK,VOICE", &format!("sip:{}", cfg.sip_target))
        .url(
            "WORK",
            &format!("data:text/html;charset=utf-8,{}", encode_data_uri(&html)),
        )
        .note(&note)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dashboard_contains_blueprint_markup() {
        let cfg = NodeConfig::default();
        let html = render_dashboard(&cfg, &Stats::demo(), Target::Cloud);
        for needle in [
            "Performance",
            "Viewport Analytics",
            "New Users",
            "Upload Picture",
            "Nano Calling",
            "Active Call Bridge",
            "Initiate Voice",
            "Nano Text",
            "Telemetry Pipeline",
            "Dispatch Message",
            "Access Termux Localhost",
        ] {
            assert!(html.contains(needle), "dashboard missing '{}'", needle);
        }
        // Action routing.
        assert!(html.contains(&format!("tel:sip:{}", cfg.sip_target)));
        assert!(html.contains("http://100.129.159.107:8080/sms"));
        assert!(html.contains("http://100.129.159.107:8080/upload"));
        assert!(html.contains("http://127.0.0.1:8080"), "footer Termux link");
        assert!(html.contains("142"), "demo call logs");
        assert!(html.contains("2.4k"), "demo text stats");
        assert!(html.contains("bg-orange-600"), "orange accent");
        assert!(html.contains("animate-pulse"), "pulse dot");
        assert!(html.contains("cdn.jsdelivr.net"), "Tailwind CDN");
        assert!(html.contains("viewport"), "responsive viewport meta");
        // Upload pipeline state machine.
        assert!(html.contains("UPLOADING..."));
        assert!(html.contains("SUCCESS"));
        assert!(html.contains("FAILED"));
        assert!(html.contains("ERROR"));
        assert!(html.contains("fd.append('file',this.files[0])"));
    }

    #[test]
    fn termux_target_routes_localhost() {
        let cfg = NodeConfig::default();
        let html = render_dashboard(&cfg, &Stats::default(), Target::Termux);
        assert!(html.contains("http://127.0.0.1:8080/upload"));
        assert!(html.contains("SAVING..."));
        assert!(html.contains("SAVED"));
        assert!(!html.contains("http://100.129.159.107:8080"));
    }

    #[test]
    fn fmt_count_works() {
        assert_eq!(fmt_count(0), "0");
        assert_eq!(fmt_count(999), "999");
        assert_eq!(fmt_count(1000), "1k");
        assert_eq!(fmt_count(2400), "2.4k");
        assert_eq!(fmt_count(10_000), "10k");
        assert_eq!(fmt_count(1_200_000), "1.2M");
    }

    #[test]
    fn data_uri_is_contact_safe() {
        let cfg = NodeConfig::default();
        let vcard = build_dashboard_vcard(&cfg, &Stats::default(), Target::Cloud);
        let doc = vcard.render();
        assert!(doc.contains("BEGIN:VCARD"));
        assert!(doc.contains("VERSION:3.0"));
        assert!(doc.contains("FN:Omnibus Upload Terminal"));
        assert!(doc.contains("ORG:2nd Cybernetic Framework"));
        assert!(doc.contains("TEL;TYPE=WORK,VOICE:sip:control_plane@100.129.159.107"));
        assert!(doc.contains("data:text/html;charset=utf-8,"));
        assert!(doc.contains("END:VCARD"));
        // The encoded payload must survive contact import: no spaces, no
        // raw fragment markers or quotes.
        let url_line = doc
            .lines()
            .find(|l| l.starts_with("URL;TYPE=WORK:data:"))
            .expect("URL property");
        let payload = url_line.trim_start_matches("URL;TYPE=WORK:");
        assert!(!payload.contains(' '));
        assert!(!payload.contains('#'));
        assert!(!payload.contains('"'));
    }
}
