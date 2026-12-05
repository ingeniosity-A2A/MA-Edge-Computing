//! Generates the framework's app-less entry-point VCards — the same
//! artifacts the blueprint ships as `omnibus_widget.vcf` (cloud) and
//! `omnibus_termux_widget.vcf` (Termux loopback).
//!
//! ```text
//! cargo run --example generate_vcards
//! ```

use beeper::config::{NodeConfig, Target};
use beeper::dashboard;
use beeper::store::Stats;

fn main() {
    let cfg = NodeConfig::from_env();
    let stats = Stats::demo();

    for target in [Target::Cloud, Target::Termux] {
        let card = dashboard::build_dashboard_vcard(&cfg, &stats, target);
        let file = match target {
            Target::Cloud => "omnibus_widget.vcf",
            Target::Termux => "omnibus_termux_widget.vcf",
        };
        std::fs::write(file, card.render()).expect("write vcard");
        println!("[*] wrote {} ({} bytes) — import it into the contacts app", file, card.render().len());
    }
    println!("[*] cloud endpoints route to  http://{}:{}", cfg.tailscale_ip, cfg.port());
    println!("[*] termux loopback node is   http://{}", cfg.termux_addr);
}
