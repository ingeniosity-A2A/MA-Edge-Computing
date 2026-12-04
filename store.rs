//! Storage rings: the two-tier memory of the framework node.
//!
//! The blueprint anchors a multi-tiered database setup on the OCI VM:
//! a lean, atomic short-term context store assigned to the core
//! processing runtime, and a persistent long-term data lake.  This module
//! implements the same shape with zero external dependencies:
//!
//! * [`Ledger`] — thread-safe, in-process ledger combining a bounded
//!   **short-term memory ring** (the last `RING_CAPACITY` events) with an
//!   **append-only long-term JSONL log** on disk.
//! * [`Stats`] — live counters (call logs, text dispatches, uploads,
//!   visits) the dashboards read from.
//!
//! The JSONL log is deliberately DuckDB-friendly: every line is one flat
//! JSON object, so `read_json_auto('omnibus_ledger.jsonl')` inside a
//! DuckDB session (local or served) mirrors the long-term context engine
//! from the blueprint.  Swap [`Ledger`] for a `duckdb`-backed store if the
//! node grows beyond single-file telemetry.

use std::collections::VecDeque;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::json::Value;

/// How many events the short-term memory ring keeps hot.
pub const RING_CAPACITY: usize = 64;

/// Live operational counters surfaced by dashboards and `/stats`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Stats {
    /// Voice/SIP bridge events ("call" or "voice" kind).
    pub call_logs: u64,
    /// SMS dispatches ("sms" kind).
    pub text_dispatches: u64,
    /// Ingested telemetry payloads ("upload" kind).
    pub uploads: u64,
    /// Dashboard visits ("visit" kind).
    pub visits: u64,
}

impl Stats {
    /// The demo counters shown in the original widget mock (142 call logs,
    /// 2.4k text stats).
    pub fn demo() -> Stats {
        Stats {
            call_logs: 142,
            text_dispatches: 2400,
            uploads: 0,
            visits: 0,
        }
    }

    /// Serialize to JSON.
    pub fn to_json(&self) -> Value {
        Value::obj(vec![
            ("call_logs", Value::n(self.call_logs as f64)),
            ("text_dispatches", Value::n(self.text_dispatches as f64)),
            ("uploads", Value::n(self.uploads as f64)),
            ("visits", Value::n(self.visits as f64)),
        ])
    }
}

struct LedgerInner {
    stats: Stats,
    ring: VecDeque<Value>,
    file: Option<std::fs::File>,
}

/// Two-tier event ledger: short-term ring + long-term append log.
pub struct Ledger {
    inner: Mutex<LedgerInner>,
}

impl Ledger {
    /// Open (or create) a ledger with a persistent JSONL long-term log.
    pub fn open(log_path: &Path) -> std::io::Result<Ledger> {
        if let Some(parent) = log_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let file = OpenOptions::new().create(true).append(true).open(log_path)?;
        Ok(Ledger {
            inner: Mutex::new(LedgerInner {
                stats: Stats::default(),
                ring: VecDeque::new(),
                file: Some(file),
            }),
        })
    }

    /// An in-memory-only ledger (no long-term log).
    pub fn in_memory() -> Ledger {
        Ledger {
            inner: Mutex::new(LedgerInner {
                stats: Stats::default(),
                ring: VecDeque::new(),
                file: None,
            }),
        }
    }

    /// Record an event: bump counters, push into the short-term ring and
    /// append a JSON line to the long-term log.  Returns the fresh stats.
    pub fn record(&self, kind: &str, fields: Vec<(String, Value)>) -> Stats {
        let mut obj = std::collections::BTreeMap::new();
        obj.insert("ts".to_string(), Value::s(iso8601_now()));
        obj.insert("kind".to_string(), Value::s(kind));
        for (k, v) in fields {
            obj.insert(k, v);
        }
        let value = Value::Obj(obj);

        let mut inner = self.inner.lock().expect("ledger poisoned");
        match kind {
            "call" | "voice" => inner.stats.call_logs += 1,
            "sms" => inner.stats.text_dispatches += 1,
            "upload" => inner.stats.uploads += 1,
            "visit" => inner.stats.visits += 1,
            _ => {}
        }
        inner.ring.push_back(value.clone());
        while inner.ring.len() > RING_CAPACITY {
            inner.ring.pop_front();
        }
        if let Some(file) = &mut inner.file {
            // The long-term log is best-effort: a full disk must not take
            // down the runtime plane.
            let _ = writeln!(file, "{}", value.to_json());
        }
        inner.stats
    }

    /// Current counters.
    pub fn stats(&self) -> Stats {
        self.inner.lock().expect("ledger poisoned").stats
    }

    /// The most recent events from the short-term ring (newest last).
    pub fn recent(&self, n: usize) -> Vec<Value> {
        let inner = self.inner.lock().expect("ledger poisoned");
        let skip = inner.ring.len().saturating_sub(n);
        inner.ring.iter().skip(skip).cloned().collect()
    }
}

/// Current UTC time as an ISO-8601 / RFC-3339 timestamp.
pub fn iso8601_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    iso8601(secs)
}

/// Convert Unix epoch seconds to `YYYY-MM-DDThh:mm:ssZ` (UTC).
pub fn iso8601(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        y,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Howard Hinnant's `civil_from_days`: day count to proleptic Gregorian date.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso8601_known_timestamps() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso8601(1_000_000_000), "2001-09-09T01:46:40Z");
        assert_eq!(iso8601(1_764_500_000), "2025-11-30T10:53:20Z");
        assert_eq!(iso8601(-1), "1969-12-31T23:59:59Z");
    }

    #[test]
    fn ledger_counts_and_ring() {
        let ledger = Ledger::in_memory();
        ledger.record("sms", vec![("to".into(), Value::s("+1555"))]);
        ledger.record("sms", vec![("to".into(), Value::s("+1556"))]);
        ledger.record("upload", vec![("file".into(), Value::s("a.jpg"))]);
        ledger.record("visit", vec![]);
        let stats = ledger.stats();
        assert_eq!(stats.text_dispatches, 2);
        assert_eq!(stats.uploads, 1);
        assert_eq!(stats.visits, 1);
        assert_eq!(stats.call_logs, 0);
        assert_eq!(ledger.recent(10).len(), 4);
        assert_eq!(ledger.recent(2).len(), 2);
    }

    #[test]
    fn ring_is_bounded() {
        let ledger = Ledger::in_memory();
        for i in 0..(RING_CAPACITY + 40) {
            ledger.record("visit", vec![("i".into(), Value::n(i as f64))]);
        }
        assert_eq!(ledger.recent(1000).len(), RING_CAPACITY);
        // Newest event is last in the ring.
        let last = ledger.recent(1)[0].clone();
        assert_eq!(
            last.get("i").and_then(|v| v.as_u64()),
            Some((RING_CAPACITY + 39) as u64)
        );
    }

    #[test]
    fn long_term_log_is_jsonl() {
        let dir = std::env::temp_dir().join(format!("beeper-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ledger.jsonl");
        let _ = std::fs::remove_file(&path);
        {
            let ledger = Ledger::open(&path).unwrap();
            ledger.record("sms", vec![("to".into(), Value::s("+1555"))]);
        }
        let content = std::fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = content.lines().collect();
        assert_eq!(lines.len(), 1);
        let parsed = crate::json::parse(lines[0]).unwrap();
        assert_eq!(parsed.get("kind").unwrap().as_str().unwrap(), "sms");
        assert!(parsed.get("ts").is_some());
        let _ = std::fs::remove_file(&path);
    }
}
