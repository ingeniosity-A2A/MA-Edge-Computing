//! The `beeper` command-line binary.
//!
//! ```text
//! beeper 0.1.0 — Omnibus node of the 2nd Cybernetic Framework
//!
//! USAGE:
//!   beeper serve   [--bind ADDR] [--upload-dir DIR] [--ledger PATH] [--token T]
//!                  [--gateway URL | --telnyx | --dry-run]
//!   beeper vcard   [--target cloud|termux] [--out FILE] [--folding]
//!   beeper dashboard [--target cloud|termux] [--out FILE]
//!   beeper schema  [--pretty]
//!   beeper sms     --to NUMBER --msg TEXT [--gateway URL | --telnyx | --dry-run]
//!   beeper help | version
//! ```

use std::process::ExitCode;
use std::sync::Arc;

use beeper::config::{NodeConfig, Target};
use beeper::dashboard;
use beeper::httpd::{Handler, Server};
use beeper::sms::{DryRunProvider, SmsMessage, SmsProvider, WebhookGatewayProvider};
use beeper::sdui::SduiSchema;
use beeper::store::{Ledger, Stats};
use beeper::App;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(|s| s.as_str()) {
        Some("serve") => cmd_serve(&args[1..]),
        Some("vcard") => cmd_vcard(&args[1..]),
        Some("dashboard") => cmd_dashboard(&args[1..]),
        Some("schema") => cmd_schema(&args[1..]),
        Some("sms") => cmd_sms(&args[1..]),
        Some("help") | Some("--help") | Some("-h") | None => {
            print_usage();
            ExitCode::SUCCESS
        }
        Some("version") | Some("--version") | Some("-V") => {
            println!("beeper {}", beeper::VERSION);
            ExitCode::SUCCESS
        }
        Some(other) => {
            eprintln!("unknown command '{}'", other);
            print_usage();
            ExitCode::FAILURE
        }
    }
}

fn print_usage() {
    println!(
        "beeper {} — Omnibus node of the 2nd Cybernetic Framework

USAGE:
  beeper serve     Run the receiver plane (dashboard, SDUI, uploads, SMS dispatch)
                      --bind ADDR         listen address (default 0.0.0.0:8080)
                      --upload-dir DIR    telemetry vault (default omnibus_vault/incoming_images)
                      --ledger PATH       long-term JSONL ledger (default omnibus_ledger.jsonl)
                      --token T           require this entry token on /sms, /upload, /log
                      --gateway URL       dispatch SMS via an http:// webhook gateway
                      --telnyx           dispatch SMS via the Telnyx API (needs BEEPER_TELNYX_API_KEY,
                                          build with --features telnyx)
  beeper vcard     Generate the app-less dashboard contact card (.vcf)
                      --target cloud|termux   which endpoints the card's actions route to
                      --out FILE         output path ('-' for stdout)
                      --folding          fold lines to the RFC 6350 75-octet limit
  beeper dashboard Generate the standalone CSR dashboard HTML
                      --target cloud|termux
                      --out FILE         output path ('-' for stdout)
  beeper schema    Print the SDUI component layout schema (JSON)
                      --pretty           two-space indentation
  beeper sms       Dispatch one real SMS from the terminal
                      --to NUMBER        destination phone
                      --msg TEXT         message body
                      --gateway URL | --telnyx | --dry-run   dispatch backend

ENVIRONMENT:
  BEEPER_NODE_NAME, BEEPER_ORG, BEEPER_TAILSCALE_IP, BEEPER_BIND, BEEPER_TERMUX_ADDR,
  BEEPER_UPLOAD_DIR, BEEPER_LEDGER_PATH, BEEPER_SMS_FROM, BEEPER_SMS_DEMO_TO,
  BEEPER_SIP_TARGET, BEEPER_TOKEN, BEEPER_TELNYX_API_KEY",
        beeper::VERSION
    );
}

/// Read a `--flag value` argument.
fn flag_value(args: &[String], name: &str) -> Option<String> {
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == name {
            return it.next().cloned();
        }
        if let Some(rest) = a.strip_prefix(&format!("{}=", name)) {
            return Some(rest.to_string());
        }
    }
    None
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn default_vcard_name(target: Target) -> String {
    match target {
        Target::Cloud => "omnibus_widget.vcf".to_string(),
        Target::Termux => "omnibus_termux_widget.vcf".to_string(),
    }
}

/// Apply CLI overrides on top of the environment configuration.
fn config_with_overrides(args: &[String]) -> NodeConfig {
    let mut cfg = NodeConfig::from_env();
    if let Some(bind) = flag_value(args, "--bind") {
        cfg.bind_addr = bind;
    }
    if let Some(dir) = flag_value(args, "--upload-dir") {
        cfg.upload_dir = std::path::PathBuf::from(dir);
    }
    if let Some(path) = flag_value(args, "--ledger") {
        cfg.ledger_path = std::path::PathBuf::from(path);
    }
    if let Some(token) = flag_value(args, "--token") {
        cfg.auth_token = Some(token);
    }
    cfg
}

fn parse_target(args: &[String], default: Target) -> Result<Target, String> {
    match flag_value(args, "--target").as_deref() {
        None => Ok(default),
        Some(t) => Target::parse(t)
            .ok_or_else(|| format!("unknown target '{}' (use cloud or termux)", t)),
    }
}

/// Select the SMS dispatch backend from flags (and, for Telnyx, the
/// `BEEPER_TELNYX_API_KEY` environment variable).
fn provider_from_flags(args: &[String]) -> Result<Arc<dyn SmsProvider>, String> {
    if let Some(url) = flag_value(args, "--gateway") {
        let token = std::env::var("BEEPER_TOKEN").ok().or(flag_value(args, "--token"));
        return Ok(Arc::new(WebhookGatewayProvider::new(
            &url,
            token.as_deref(),
        )));
    }
    if has_flag(args, "--telnyx") {
        #[cfg(feature = "telnyx")]
        {
            let key = std::env::var("BEEPER_TELNYX_API_KEY")
                .map_err(|_| "BEEPER_TELNYX_API_KEY is not set".to_string())?;
            return Ok(Arc::new(beeper::sms::TelnyxProvider::new(&key)));
        }
        #[cfg(not(feature = "telnyx"))]
        {
            return Err(
                "the --telnyx backend needs a build with --features telnyx (or use --gateway)"
                    .to_string(),
            );
        }
    }
    Ok(Arc::new(DryRunProvider))
}

fn cmd_serve(args: &[String]) -> ExitCode {
    let cfg = config_with_overrides(args);
    let provider = match provider_from_flags(args) {
        Ok(p) => p,
        Err(e) => return fail(e),
    };
    let ledger = match Ledger::open(&cfg.ledger_path) {
        Ok(l) => l,
        Err(e) => {
            return fail(format!(
                "cannot open ledger {}: {}",
                cfg.ledger_path.display(),
                e
            ))
        }
    };

    let bind = cfg.bind_addr.clone();
    println!(
        "[*] Omnibus runtime plane starting on {} (upload dir: {}, ledger: {})",
        bind,
        cfg.upload_dir.display(),
        cfg.ledger_path.display()
    );
    println!(
        "[*] SMS provider: {} — entry token {}",
        provider.name(),
        if cfg.auth_token.is_some() {
            "REQUIRED"
        } else {
            "disabled"
        }
    );

    let app = Arc::new(App::new(cfg, provider, ledger));
    let handler: Handler = Arc::new(move |req| app.route(req));
    match Server::bind(&bind) {
        Ok(server) => match server.run(handler) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => fail(format!("server error: {}", e)),
        },
        Err(e) => fail(format!("cannot bind {}: {}", bind, e)),
    }
}

fn cmd_vcard(args: &[String]) -> ExitCode {
    let target = match parse_target(args, Target::Cloud) {
        Ok(t) => t,
        Err(e) => return fail(e),
    };
    let cfg = config_with_overrides(args);
    let stats = Stats::demo();
    let card =
        dashboard::build_dashboard_vcard(&cfg, &stats, target).folding(has_flag(args, "--folding"));
    let out = flag_value(args, "--out").unwrap_or_else(|| default_vcard_name(target));
    match write_out(&out, &card.render()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => fail(e),
    }
}

fn cmd_dashboard(args: &[String]) -> ExitCode {
    let target = match parse_target(args, Target::Cloud) {
        Ok(t) => t,
        Err(e) => return fail(e),
    };
    let cfg = config_with_overrides(args);
    let stats = Stats::demo();
    let html = dashboard::render_dashboard(&cfg, &stats, target);
    let out = flag_value(args, "--out").unwrap_or_else(|| match target {
        Target::Cloud => "omnibus_dashboard.html".to_string(),
        Target::Termux => "omnibus_termux_dashboard.html".to_string(),
    });
    match write_out(&out, &html) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => fail(e),
    }
}

fn cmd_schema(args: &[String]) -> ExitCode {
    let cfg = config_with_overrides(args);
    let schema = SduiSchema::omnibus(&cfg, &Stats::demo());
    let json = if has_flag(args, "--pretty") {
        schema.to_json().to_json_pretty()
    } else {
        schema.to_json().to_json()
    };
    println!("{}", json);
    ExitCode::SUCCESS
}

fn cmd_sms(args: &[String]) -> ExitCode {
    let to = match flag_value(args, "--to") {
        Some(t) => t,
        None => return fail("--to NUMBER is required".into()),
    };
    let msg = match flag_value(args, "--msg") {
        Some(m) => m,
        None => return fail("--msg TEXT is required".into()),
    };
    let cfg = config_with_overrides(args);
    let provider = match provider_from_flags(args) {
        Ok(p) => p,
        Err(e) => return fail(e),
    };
    let message = match SmsMessage::new(&cfg.sms_from, &to, &msg) {
        Ok(m) => m,
        Err(e) => return fail(e),
    };
    match provider.send(&message) {
        Ok(receipt) => {
            println!("{}", receipt.to_json().to_json_pretty());
            ExitCode::SUCCESS
        }
        Err(e) => fail(e),
    }
}

fn write_out(path: &str, content: &str) -> Result<(), String> {
    if path == "-" {
        print!("{}", content);
        return Ok(());
    }
    std::fs::write(path, content).map_err(|e| format!("cannot write {}: {}", path, e))?;
    println!("[*] wrote {}", path);
    Ok(())
}

fn fail(e: String) -> ExitCode {
    eprintln!("[!] {}", e);
    ExitCode::FAILURE
}
