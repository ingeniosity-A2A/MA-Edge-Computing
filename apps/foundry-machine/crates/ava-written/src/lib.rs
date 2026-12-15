//! ava-written: a small weighted semantic pointer memory.
//!
//! Lines are ingested as `FACT <subject>... => <target>...` or
//! `PAIR <key> <key> => <answer>...`. Concepts are interned once; facts and
//! pair answers become weighted rows. [`WspBuilder::finish`] freezes the
//! builder into a [`WrittenMemory`] that round-trips through JSON and
//! validates itself before use.
//!
//! Reconstruction note: the original crate image was deleted. The public
//! contract is pinned by `src/main.rs` and by the checked tests in this file;
//! this implementation is new code, not a recovery.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

/// Dense id handed out by interning a concept.
pub type ConceptId = u32;

/// Whether concepts are matched as written or case-folded.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PairMode {
    Exact,
    Folded,
}

/// One option's score.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Score {
    pub value: f64,
}

/// What the memory actually holds.
#[derive(Clone, Debug, Serialize)]
pub struct CollisionStats {
    pub concepts: usize,
    pub pairs: usize,
    pub lines: usize,
    pub collisions: u64,
}

/// The table's answer, with the numbers that produced it.
#[derive(Clone, Debug, Serialize)]
pub struct TableVerdict {
    pub decision: &'static str,
    pub best: usize,
    pub top: f64,
    pub margin: f64,
    pub margin_floor: f64,
    pub score_floor: f64,
}

/// A frozen, serializable memory.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WrittenMemory {
    pub height: usize,
    pub prime: u64,
    pub mode: PairMode,
    pub concepts: Vec<String>,
    pub facts: BTreeMap<ConceptId, BTreeMap<ConceptId, f64>>,
    pub pairs: BTreeMap<u64, BTreeMap<ConceptId, f64>>,
    pub lines: usize,
    pub collisions: u64,
}

/// Mutable builder. `mode` is public because the CLI sets it after `new`.
pub struct WspBuilder {
    pub mode: PairMode,
    height: usize,
    prime: u64,
    concepts: Vec<String>,
    index: HashMap<String, ConceptId>,
    facts: BTreeMap<ConceptId, BTreeMap<ConceptId, f64>>,
    pair_map: BTreeMap<u64, BTreeMap<ConceptId, f64>>,
    lines: usize,
    collisions: u64,
    slots: Vec<Option<ConceptId>>,
}

impl WspBuilder {
    /// A builder with `height` pointer slots and a mixing `prime`.
    pub fn new(height: usize, prime: u64) -> Result<Self, String> {
        if height == 0 {
            return Err("height must be > 0".into());
        }
        if height > 1 << 26 {
            return Err("height too large".into());
        }
        if prime < 2 {
            return Err("prime must be >= 2".into());
        }
        Ok(Self {
            mode: PairMode::Exact,
            height,
            prime,
            concepts: Vec::new(),
            index: HashMap::new(),
            facts: BTreeMap::new(),
            pair_map: BTreeMap::new(),
            lines: 0,
            collisions: 0,
            slots: vec![None; height],
        })
    }

    fn key(&self, w: &str) -> String {
        match self.mode {
            PairMode::Exact => w.to_string(),
            PairMode::Folded => w.to_lowercase(),
        }
    }

    fn intern(&mut self, w: &str) -> ConceptId {
        let k = self.key(w);
        if let Some(&id) = self.index.get(&k) {
            return id;
        }
        let id = self.concepts.len() as ConceptId;
        let slot = (fnv1a(&k) % self.height as u64) as usize;
        match self.slots[slot] {
            Some(other) if other != id => self.collisions += 1,
            _ => self.slots[slot] = Some(id),
        }
        self.concepts.push(k.clone());
        self.index.insert(k, id);
        id
    }

    /// Ingest one line. Blank lines and `#` comments are ignored.
    pub fn ingest_line(&mut self, line: &str) -> Result<(), String> {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            return Ok(());
        }
        let words = tokenize(line);
        if words.is_empty() {
            return Ok(());
        }
        let arrow = words.iter().position(|w| w.as_str() == "=>");
        match words[0].as_str() {
            "FACT" => {
                let arrow = arrow.ok_or("FACT missing =>")?;
                if arrow < 2 || arrow + 1 >= words.len() {
                    return Err("FACT needs a subject and a target".into());
                }
                let lhs: Vec<ConceptId> =
                    words[1..arrow].iter().map(|w| self.intern(w)).collect();
                let rhs: Vec<ConceptId> =
                    words[arrow + 1..].iter().map(|w| self.intern(w)).collect();
                for &a in &lhs {
                    let row = self.facts.entry(a).or_default();
                    for &b in &rhs {
                        *row.entry(b).or_insert(0.0) += 1.0;
                    }
                }
            }
            "PAIR" => {
                let arrow = arrow.ok_or("PAIR missing =>")?;
                if arrow < 3 || arrow + 1 >= words.len() {
                    return Err("PAIR needs two keys and answers".into());
                }
                // Intern every answer BEFORE taking the mutable row borrow.
                let a = self.intern(&words[1]);
                let b = self.intern(&words[2]);
                let answers: Vec<ConceptId> =
                    words[arrow + 1..].iter().map(|w| self.intern(w)).collect();
                let key = canon_pair(a, b);
                let block = self.pair_map.entry(key).or_default();
                for c in answers {
                    *block.entry(c).or_insert(0.0) += 1.0;
                }
            }
            other => return Err(format!("unknown directive {other}")),
        }
        self.lines += 1;
        Ok(())
    }

    /// Freeze and validate. An empty memory is refused.
    pub fn finish(self) -> Result<WrittenMemory, String> {
        if self.lines == 0 {
            return Err("nothing ingested".into());
        }
        let mem = WrittenMemory {
            height: self.height,
            prime: self.prime,
            mode: self.mode,
            concepts: self.concepts,
            facts: self.facts,
            pairs: self.pair_map,
            lines: self.lines,
            collisions: self.collisions,
        };
        mem.validate()?;
        Ok(mem)
    }
}

impl WrittenMemory {
    fn lookup(&self, w: &str) -> Option<ConceptId> {
        let k = match self.mode {
            PairMode::Exact => w.to_string(),
            PairMode::Folded => w.to_lowercase(),
        };
        self.concepts.iter().position(|c| *c == k).map(|i| i as ConceptId)
    }

    /// Score each option against the question. Deterministic, order-stable.
    pub fn score(&self, question: &str, options: &[&str]) -> Vec<Score> {
        let q: Vec<ConceptId> = tokenize(question)
            .iter()
            .filter_map(|w| self.lookup(w))
            .collect();
        options
            .iter()
            .map(|opt| {
                let toks: Vec<ConceptId> = tokenize(opt)
                    .iter()
                    .filter_map(|w| self.lookup(w))
                    .collect();
                let mut value = 0.0;
                for &t in &toks {
                    for &qi in &q {
                        if t == qi {
                            value += 0.25;
                        }
                        if let Some(row) = self.facts.get(&qi) {
                            value += 0.5 * row.get(&t).copied().unwrap_or(0.0);
                        }
                        if let Some(row) = self.facts.get(&t) {
                            value += 0.5 * row.get(&qi).copied().unwrap_or(0.0);
                        }
                    }
                    for i in 0..q.len() {
                        for j in (i + 1)..q.len() {
                            if let Some(ans) = self.pairs.get(&canon_pair(q[i], q[j])) {
                                value += ans.get(&t).copied().unwrap_or(0.0);
                            }
                        }
                    }
                }
                Score { value }
            })
            .collect()
    }

    /// Top score minus the runner-up. A single option's margin is its score.
    pub fn margin(scores: &[Score]) -> f64 {
        if scores.is_empty() {
            return 0.0;
        }
        let mut top = f64::NEG_INFINITY;
        let mut second = f64::NEG_INFINITY;
        for s in scores {
            if s.value > top {
                second = top;
                top = s.value;
            } else if s.value > second {
                second = s.value;
            }
        }
        if second == f64::NEG_INFINITY {
            top
        } else {
            top - second
        }
    }

    /// Decide whether the table may answer at all.
    pub fn table_verdict(
        &self,
        question: &str,
        options: &[&str],
        margin_floor: f64,
        score_floor: f64,
    ) -> TableVerdict {
        let scores = self.score(question, options);
        let best = best_index(&scores);
        let top = scores.get(best).map(|s| s.value).unwrap_or(0.0);
        let margin = Self::margin(&scores);
        let decision = if scores.is_empty() {
            "empty"
        } else if top < score_floor {
            "insufficient"
        } else if margin < margin_floor {
            "ambiguous"
        } else {
            "answer"
        };
        TableVerdict {
            decision,
            best,
            top,
            margin,
            margin_floor,
            score_floor,
        }
    }

    pub fn collision_stats(&self) -> CollisionStats {
        CollisionStats {
            concepts: self.concepts.len(),
            pairs: self.pairs.len(),
            lines: self.lines,
            collisions: self.collisions,
        }
    }

    /// Structural invariants. Called by `finish` and by the CLI before scoring.
    pub fn validate(&self) -> Result<(), String> {
        if self.height == 0 {
            return Err("height must be > 0".into());
        }
        if self.prime < 2 {
            return Err("prime must be >= 2".into());
        }
        if self.concepts.is_empty() {
            return Err("no concepts".into());
        }
        if self.lines == 0 {
            return Err("no lines".into());
        }
        let n = self.concepts.len() as ConceptId;
        for (&a, row) in &self.facts {
            if a >= n {
                return Err(format!("fact key {a} out of range"));
            }
            for (&b, &w) in row {
                if b >= n {
                    return Err(format!("fact target {b} out of range"));
                }
                if !w.is_finite() || w < 0.0 {
                    return Err("fact weight must be finite and >= 0".into());
                }
            }
        }
        for (&key, row) in &self.pairs {
            let lo = (key >> 32) as ConceptId;
            let hi = (key & 0xffff_ffff) as ConceptId;
            if lo >= n || hi >= n {
                return Err("pair key out of range".into());
            }
            if row.is_empty() {
                return Err("pair row is empty".into());
            }
            for (&c, &w) in row {
                if c >= n {
                    return Err(format!("pair answer {c} out of range"));
                }
                if !w.is_finite() || w < 0.0 {
                    return Err("pair weight must be finite and >= 0".into());
                }
            }
        }
        Ok(())
    }
}

/// Canonical unordered pair key. Two 32-bit ids packed into one 64-bit key.
pub fn canon_pair(a: ConceptId, b: ConceptId) -> u64 {
    let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
    ((lo as u64) << 32) | hi as u64
}

/// First strictly-highest index. Ties go to the earliest option; an all-zero
/// vector picks option 0, never the last option.
pub fn best_index(scores: &[Score]) -> usize {
    let mut best = 0usize;
    for i in 1..scores.len() {
        if scores[i].value > scores[best].value {
            best = i;
        }
    }
    best
}

fn tokenize(s: &str) -> Vec<String> {
    s.split_whitespace()
        .map(|w| {
            w.trim_matches(|c: char| {
                matches!(
                    c,
                    '.' | ',' | '?' | '!' | ';' | ':' | '(' | ')' | '[' | ']' | '{' | '}' | '"' | '\''
                )
            })
        })
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

fn fnv1a(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> WrittenMemory {
        let mut b = WspBuilder::new(1024, 1_000_003).unwrap();
        b.ingest_line("FACT bird hollow => fly").unwrap();
        b.ingest_line("PAIR adaptation fly => hollow bones").unwrap();
        b.finish().unwrap()
    }

    #[test]
    fn pair_ingest_scores_the_paired_answer() {
        let m = memory();
        let scores = m.score(
            "Which adaptation helps a bird fly?",
            &["larger feet", "bigger eyes", "longer beaks", "hollow bones"],
        );
        assert_eq!(best_index(&scores), 3);
        assert!(scores[3].value > scores[0].value);
    }

    #[test]
    fn best_index_is_the_first_maximum() {
        let tied = [Score { value: 5.0 }, Score { value: 5.0 }, Score { value: 5.0 }];
        assert_eq!(best_index(&tied), 0);
        let zeros = [Score { value: 0.0 }; 4];
        assert_eq!(best_index(&zeros), 0);
        let third = [
            Score { value: 0.0 },
            Score { value: 0.0 },
            Score { value: 0.0 },
            Score { value: 9.0 },
        ];
        assert_eq!(best_index(&third), 3);
    }

    #[test]
    fn margin_is_top_minus_second() {
        let s = [Score { value: 2.5 }, Score { value: 0.5 }, Score { value: 0.0 }];
        assert_eq!(WrittenMemory::margin(&s), 2.0);
        assert_eq!(WrittenMemory::margin(&[Score { value: 3.0 }]), 3.0);
        assert_eq!(WrittenMemory::margin(&[]), 0.0);
    }

    #[test]
    fn memory_round_trips_through_json() {
        let m = memory();
        let text = serde_json::to_string(&m).unwrap();
        let back: WrittenMemory = serde_json::from_str(&text).unwrap();
        back.validate().unwrap();
        let q = "Which adaptation helps a bird fly?";
        let opts = ["larger feet", "hollow bones"];
        assert_eq!(m.score(q, &opts), back.score(q, &opts));
    }

    #[test]
    fn folded_mode_matches_case_insensitively() {
        let mut b = WspBuilder::new(64, 1_000_003).unwrap();
        b.mode = PairMode::Folded;
        b.ingest_line("FACT Bird => Fly").unwrap();
        let m = b.finish().unwrap();
        assert_eq!(m.lookup("bird"), m.lookup("BIRD"));
        assert!(m.score("bird", &["fly"])[0].value > 0.0);
    }

    #[test]
    fn empty_memory_is_refused() {
        let b = WspBuilder::new(16, 7).unwrap();
        assert!(b.finish().is_err());
    }

    #[test]
    fn bad_dimensions_are_refused() {
        assert!(WspBuilder::new(0, 7).is_err());
        assert!(WspBuilder::new(16, 1).is_err());
    }
}
