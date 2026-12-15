use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type ConceptId = u32;
pub type Weight = f32;
pub type PairKey = (ConceptId, ConceptId);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PairMode {
    /// Collision-safe default: a row may contain many pairs, but recall reads
    /// only the block whose stored key matches the requested pair.
    Exact,
    /// Paper-compatible folded interference: all pairs sharing a row are merged.
    /// This mode must pass collision-density gates before promotion.
    Folded,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SparseEntry {
    pub concept: ConceptId,
    pub weight: Weight,
    pub line: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairBlock {
    pub key: PairKey,
    pub entries: Vec<SparseEntry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PairRow {
    pub blocks: Vec<PairBlock>,
    pub folded: Vec<SparseEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairTrace {
    pub a: ConceptId,
    pub b: ConceptId,
    pub row: usize,
    pub coeff: Weight,
    pub matched: bool,
    pub row_collisions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Recall {
    pub r: Vec<Weight>,
    pub pairs: Vec<PairTrace>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Score {
    pub value: Weight,
    pub oov: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TableVerdict {
    Verified,
    Inconclusive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WrittenMemory {
    pub vocab: BTreeMap<String, ConceptId>,
    pub concept_prior: Vec<Weight>,
    pub a_rows: Vec<Vec<SparseEntry>>,
    pub pair_prime: u64,
    pub pair_height: usize,
    pub pair_rows: Vec<PairRow>,
    pub mu: Weight,
    pub j_top: usize,
    pub mode: PairMode,
    pub row_cap: usize,
    pub negations: Vec<String>,
    pub absolutes: Vec<String>,
    pub absolute_discount: Weight,
    pub lines: Vec<String>,
}

impl WrittenMemory {
    pub fn validate(&self) -> Result<(), String> {
        if self.pair_height == 0 {
            return Err("pair_height must be > 0".into());
        }
        if self.pair_prime < 2 {
            return Err("pair_prime must be >= 2".into());
        }
        if self.pair_rows.len() != self.pair_height {
            return Err("pair_rows length != pair_height".into());
        }
        if self.j_top < 2 {
            return Err("j_top must be >= 2".into());
        }
        if self.row_cap == 0 {
            return Err("row_cap must be > 0".into());
        }
        let n = self.concept_prior.len();
        if self.a_rows.len() != n {
            return Err("a_rows length != concept count".into());
        }
        if !self.mu.is_finite() || !self.absolute_discount.is_finite() {
            return Err("non-finite rule weight".into());
        }
        for w in &self.concept_prior {
            if !w.is_finite() || *w < 0.0 {
                return Err("invalid concept prior".into());
            }
        }
        for row in &self.a_rows {
            for e in row {
                if e.concept as usize >= n || !e.weight.is_finite() {
                    return Err("invalid first-order entry".into());
                }
            }
        }
        for row in &self.pair_rows {
            for block in &row.blocks {
                if block.key.0 as usize >= n || block.key.1 as usize >= n {
                    return Err("pair key out of range".into());
                }
                if block.key.0 >= block.key.1 {
                    return Err("pair key not canonical".into());
                }
                for e in &block.entries {
                    if e.concept as usize >= n || !e.weight.is_finite() {
                        return Err("invalid pair entry".into());
                    }
                }
            }
            for e in &row.folded {
                if e.concept as usize >= n || !e.weight.is_finite() {
                    return Err("invalid folded entry".into());
                }
            }
        }
        Ok(())
    }

    fn tokens(text: &str) -> impl Iterator<Item = String> + '_ {
        text.split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_lowercase())
    }

    /// Paper Eq. 4: repeated words count once. q_j = x_j * w_j.
    pub fn conceptize(&self, text: &str) -> Vec<Weight> {
        let mut mask = vec![false; self.concept_prior.len()];
        for tok in Self::tokens(text) {
            if let Some(&id) = self.vocab.get(&tok) {
                mask[id as usize] = true;
            }
        }
        mask.iter()
            .enumerate()
            .map(|(i, present)| if *present { self.concept_prior[i] } else { 0.0 })
            .collect()
    }

    /// o_c keeps only option concepts absent from the question.
    pub fn option_vector(&self, q: &[Weight], text: &str) -> Vec<Weight> {
        let mut mask = vec![false; self.concept_prior.len()];
        for tok in Self::tokens(text) {
            if let Some(&id) = self.vocab.get(&tok) {
                mask[id as usize] = true;
            }
        }
        mask.iter()
            .enumerate()
            .map(|(i, present)| {
                if *present && q[i] == 0.0 {
                    self.concept_prior[i]
                } else {
                    0.0
                }
            })
            .collect()
    }

    pub fn oov_ratio(&self, text: &str) -> f32 {
        let mut total = 0usize;
        let mut missing = 0usize;
        for tok in Self::tokens(text) {
            total += 1;
            if !self.vocab.contains_key(&tok) {
                missing += 1;
            }
        }
        if total == 0 {
            1.0
        } else {
            missing as f32 / total as f32
        }
    }

    pub fn top_j(&self, q: &[Weight]) -> Vec<ConceptId> {
        let mut ids: Vec<ConceptId> = (0..q.len() as ConceptId)
            .filter(|&i| q[i as usize] > 0.0)
            .collect();
        ids.sort_by(|&a, &b| q[b as usize].total_cmp(&q[a as usize]).then(a.cmp(&b)));
        ids.truncate(self.j_top);
        ids
    }

    pub fn pair_hash(&self, a: ConceptId, b: ConceptId) -> usize {
        let (x, y) = canon_pair(a, b);
        (((x as u128) * (self.pair_prime as u128) + (y as u128)) % (self.pair_height as u128))
            as usize
    }

    pub fn recall(&self, q: &[Weight]) -> Recall {
        let top = self.top_j(q);
        let mut r = vec![0.0; self.concept_prior.len()];
        let mut pairs = Vec::new();
        for i in 0..top.len() {
            for k in (i + 1)..top.len() {
                let (a, b) = canon_pair(top[i], top[k]);
                let row_id = self.pair_hash(a, b);
                let row = &self.pair_rows[row_id];
                let coeff = q[a as usize] * q[b as usize];
                let mut matched = false;
                match self.mode {
                    PairMode::Exact => {
                        if let Some(block) = row.blocks.iter().find(|bl| bl.key == (a, b)) {
                            matched = true;
                            for e in &block.entries {
                                r[e.concept as usize] += coeff * e.weight;
                            }
                        }
                    }
                    PairMode::Folded => {
                        matched = !row.folded.is_empty();
                        for e in &row.folded {
                            r[e.concept as usize] += coeff * e.weight;
                        }
                    }
                }
                pairs.push(PairTrace {
                    a,
                    b,
                    row: row_id,
                    coeff,
                    matched,
                    row_collisions: row.blocks.len(),
                });
            }
        }
        for (a, &qa) in q.iter().enumerate() {
            if qa == 0.0 {
                continue;
            }
            for e in &self.a_rows[a] {
                r[e.concept as usize] += self.mu * qa * e.weight;
            }
        }
        Recall { r, pairs }
    }

    pub fn score(&self, question: &str, options: &[&str]) -> Vec<Score> {
        let q = self.conceptize(question);
        let recall = self.recall(&q);
        let lower_q = question.to_lowercase();
        let negated = self.negations.iter().any(|n| lower_q.contains(n));
        options
            .iter()
            .map(|opt| {
                let o = self.option_vector(&q, opt);
                let mut value = dot(&o, &recall.r);
                let lower_o = opt.to_lowercase();
                if self.absolutes.iter().any(|a| lower_o.contains(a)) {
                    value *= self.absolute_discount;
                }
                if negated {
                    value = -value;
                }
                Score { value, oov: self.oov_ratio(opt) }
            })
            .collect()
    }

    pub fn margin(scores: &[Score]) -> Weight {
        let mut vals: Vec<Weight> = scores.iter().map(|s| s.value).collect();
        vals.sort_by(|a, b| b.total_cmp(a));
        if vals.len() < 2 {
            return Weight::INFINITY;
        }
        vals[0] - vals[1]
    }

    pub fn table_verdict(
        &self,
        question: &str,
        options: &[&str],
        margin_tau: Weight,
        oov_max: f32,
    ) -> TableVerdict {
        let scores = self.score(question, options);
        let margin = Self::margin(&scores);
        let q_oov = self.oov_ratio(question);
        let worst_oov = scores.iter().map(|s| s.oov).fold(q_oov, f32::max);
        if !margin.is_finite() || margin < margin_tau || worst_oov > oov_max {
            TableVerdict::Inconclusive
        } else {
            TableVerdict::Verified
        }
    }

    pub fn collision_stats(&self) -> CollisionStats {
        let mut max_collisions = 0usize;
        let mut nonzero = 0usize;
        let mut over_cap = 0usize;
        for row in &self.pair_rows {
            max_collisions = max_collisions.max(row.blocks.len());
            let slots: usize = row.blocks.iter().map(|b| b.entries.len()).sum();
            nonzero += slots;
            if row.blocks.iter().any(|b| b.entries.len() > self.row_cap) {
                over_cap += 1;
            }
        }
        let total_slots = self.pair_height.saturating_mul(self.row_cap);
        CollisionStats {
            max_collisions,
            nonzero,
            over_cap,
            density: if total_slots == 0 {
                0.0
            } else {
                nonzero as f32 / total_slots as f32
            },
        }
    }

    /// Rebuild without one source line. Used by the locality gate.
    pub fn without_line(&self, line_id: usize) -> Result<Self, String> {
        let mut b = WspBuilder::new(self.pair_height, self.pair_prime)?;
        b.mode = self.mode;
        b.row_cap = self.row_cap;
        b.mu = self.mu;
        b.j_top = self.j_top;
        b.negations = self.negations.clone();
        b.absolutes = self.absolutes.clone();
        b.absolute_discount = self.absolute_discount;
        for (i, line) in self.lines.iter().enumerate() {
            if i != line_id {
                b.ingest_line(line)?;
            }
        }
        b.finish()
    }

    pub fn locality_change(
        &self,
        line_id: usize,
        heldout: &[(String, Vec<String>)],
    ) -> Result<usize, String> {
        let edited = self.without_line(line_id)?;
        let mut changed = 0usize;
        for (q, opts) in heldout {
            let opt_refs: Vec<&str> = opts.iter().map(|s| s.as_str()).collect();
            let before = best_index(&self.score(q, &opt_refs));
            let after = best_index(&edited.score(q, &opt_refs));
            if before != after {
                changed += 1;
            }
        }
        Ok(changed)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CollisionStats {
    pub max_collisions: usize,
    pub nonzero: usize,
    pub over_cap: usize,
    pub density: f32,
}

fn canon_pair(a: ConceptId, b: ConceptId) -> PairKey {
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

fn dot(a: &[Weight], b: &[Weight]) -> Weight {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// First strictly-highest index. Ties go to the earliest option, so an
/// all-zero vector picks option 0 - never the last option.
pub fn best_index(scores: &[Score]) -> usize {
    let mut best = 0usize;
    for i in 1..scores.len() {
        if scores[i].value > scores[best].value {
            best = i;
        }
    }
    best
}

#[derive(Debug, Clone)]
pub struct WspBuilder {
    vocab: BTreeMap<String, ConceptId>,
    prior: Vec<Weight>,
    a_map: Vec<BTreeMap<ConceptId, (Weight, u32)>>,
    pair_map: BTreeMap<PairKey, BTreeMap<ConceptId, (Weight, u32)>>,
    pub pair_prime: u64,
    pub pair_height: usize,
    pub mu: Weight,
    pub j_top: usize,
    pub mode: PairMode,
    pub row_cap: usize,
    pub negations: Vec<String>,
    pub absolutes: Vec<String>,
    pub absolute_discount: Weight,
    lines: Vec<String>,
}

impl WspBuilder {
    pub fn new(pair_height: usize, pair_prime: u64) -> Result<Self, String> {
        if pair_height == 0 || pair_prime < 2 {
            return Err("invalid pair table parameters".into());
        }
        Ok(Self {
            vocab: BTreeMap::new(),
            prior: Vec::new(),
            a_map: Vec::new(),
            pair_map: BTreeMap::new(),
            pair_prime,
            pair_height,
            mu: 1.5,
            j_top: 16,
            mode: PairMode::Exact,
            row_cap: 40,
            negations: vec!["not".into(), "except".into(), "least".into()],
            absolutes: vec!["only".into(), "always".into(), "never".into()],
            absolute_discount: 0.9,
            lines: Vec::new(),
        })
    }

    fn intern(&mut self, word: &str) -> ConceptId {
        let w = word.to_lowercase();
        if let Some(&id) = self.vocab.get(&w) {
            return id;
        }
        let id = self.prior.len() as ConceptId;
        self.vocab.insert(w, id);
        self.prior.push(1.0);
        self.a_map.push(BTreeMap::new());
        id
    }

    pub fn ingest_line(&mut self, line: &str) -> Result<u32, String> {
        let line_id = self.lines.len() as u32;
        self.lines.push(line.to_string());
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.first().copied() {
            Some("FACT") => {
                let arrow = words
                    .iter()
                    .position(|&w| w == "=>")
                    .ok_or_else(|| "FACT missing =>".to_string())?;
                if arrow < 2 || arrow + 1 >= words.len() {
                    return Err("FACT needs cues and answers".into());
                }
                let cues: Vec<ConceptId> =
                    words[1..arrow].iter().map(|w| self.intern(w)).collect();
                let answers: Vec<ConceptId> =
                    words[arrow + 1..].iter().map(|w| self.intern(w)).collect();
                for &a in &cues {
                    for &b in &answers {
                        let e = self.a_map[a as usize].entry(b).or_insert((0.0, line_id));
                        e.0 += 1.0;
                        e.1 = line_id;
                    }
                }
            }
            Some("PAIR") => {
                let arrow = words
                    .iter()
                    .position(|&w| w == "=>")
                    .ok_or_else(|| "PAIR missing =>".to_string())?;
                if arrow < 3 || arrow + 1 >= words.len() {
                    return Err("PAIR needs two keys and answers".into());
                }
                // Intern every answer BEFORE taking the mutable row borrow.
                let a = self.intern(words[1]);
                let b = self.intern(words[2]);
                let answers: Vec<ConceptId> = words[arrow + 1..]
                    .iter()
                    .map(|w| self.intern(w))
                    .collect();
                let key = canon_pair(a, b);
                let block = self.pair_map.entry(key).or_default();
                for c in answers {
                    let e = block.entry(c).or_insert((0.0, line_id));
                    e.0 += 1.0;
                    e.1 = line_id;
                }
            }
            Some("#") | None => {}
            _ => return Err(format!("unknown line verb: {}", words[0])),
        }
        Ok(line_id)
    }

    pub fn finish(self) -> Result<WrittenMemory, String> {
        let n = self.prior.len();
        let mut a_rows = Vec::with_capacity(n);
        for map in &self.a_map {
            let mut row: Vec<SparseEntry> = map
                .iter()
                .map(|(&concept, &(weight, line))| SparseEntry { concept, weight, line })
                .collect();
            row.sort_by(|a, b| {
                b.weight
                    .abs()
                    .total_cmp(&a.weight.abs())
                    .then(a.concept.cmp(&b.concept))
            });
            row.truncate(self.row_cap);
            a_rows.push(row);
        }
        let mut pair_rows = vec![PairRow::default(); self.pair_height];
        let mut folded_maps: Vec<BTreeMap<ConceptId, (Weight, u32)>> =
            vec![BTreeMap::new(); self.pair_height];
        for (&key, map) in &self.pair_map {
            let h = (((key.0 as u128) * (self.pair_prime as u128) + (key.1 as u128))
                % (self.pair_height as u128)) as usize;
            let mut entries: Vec<SparseEntry> = map
                .iter()
                .map(|(&concept, &(weight, line))| SparseEntry { concept, weight, line })
                .collect();
            entries.sort_by(|a, b| {
                b.weight
                    .abs()
                    .total_cmp(&a.weight.abs())
                    .then(a.concept.cmp(&b.concept))
            });
            entries.truncate(self.row_cap);
            for e in &entries {
                let fe = folded_maps[h].entry(e.concept).or_insert((0.0, e.line));
                fe.0 += e.weight;
                fe.1 = e.line;
            }
            pair_rows[h].blocks.push(PairBlock { key, entries });
        }
        for (h, row) in pair_rows.iter_mut().enumerate() {
            row.blocks.sort_by(|a, b| a.key.cmp(&b.key));
            let mut folded: Vec<SparseEntry> = folded_maps[h]
                .iter()
                .map(|(&concept, &(weight, line))| SparseEntry { concept, weight, line })
                .collect();
            folded.sort_by(|a, b| {
                b.weight
                    .abs()
                    .total_cmp(&a.weight.abs())
                    .then(a.concept.cmp(&b.concept))
            });
            folded.truncate(self.row_cap);
            row.folded = folded;
        }
        let mem = WrittenMemory {
            vocab: self.vocab,
            concept_prior: self.prior,
            a_rows,
            pair_prime: self.pair_prime,
            pair_height: self.pair_height,
            pair_rows,
            mu: self.mu,
            j_top: self.j_top,
            mode: self.mode,
            row_cap: self.row_cap,
            negations: self.negations,
            absolutes: self.absolutes,
            absolute_discount: self.absolute_discount,
            lines: self.lines,
        };
        mem.validate()?;
        Ok(mem)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn toy() -> WrittenMemory {
        let mut b = WspBuilder::new(65_536, 1_000_003).unwrap();
        b.ingest_line("FACT bird hollow => fly").unwrap();
        b.ingest_line("PAIR adaptation fly => hollow bones").unwrap();
        b.finish().unwrap()
    }

    #[test]
    fn repeated_words_count_once() {
        let m = toy();
        let q1 = m.conceptize("bird bird bird");
        let q2 = m.conceptize("bird");
        assert_eq!(q1, q2);
    }

    #[test]
    fn pair_recall_scores_correct_option() {
        let m = toy();
        let scores = m.score(
            "Which adaptation helps a bird fly?",
            &["larger feet", "bigger eyes", "longer beaks", "hollow bones"],
        );
        assert_eq!(best_index(&scores), 3);
    }

    #[test]
    fn exact_mode_does_not_silently_merge_collisions() {
        let mut b = WspBuilder::new(1, 1_000_003).unwrap();
        b.mode = PairMode::Exact;
        b.ingest_line("PAIR a b => x").unwrap();
        b.ingest_line("PAIR c d => y").unwrap();
        let m = b.finish().unwrap();
        let mut q = vec![0.0; m.concept_prior.len()];
        let a = m.vocab["a"];
        let bb = m.vocab["b"];
        q[a as usize] = 1.0;
        q[bb as usize] = 1.0;
        let r = m.recall(&q).r;
        assert!(r[m.vocab["x"] as usize] > 0.0);
        assert_eq!(r[m.vocab["y"] as usize], 0.0);
    }

    #[test]
    fn folded_mode_merges_and_is_auditable() {
        let mut b = WspBuilder::new(1, 1_000_003).unwrap();
        b.mode = PairMode::Folded;
        b.ingest_line("PAIR a b => x").unwrap();
        b.ingest_line("PAIR c d => y").unwrap();
        let m = b.finish().unwrap();
        assert!(m.collision_stats().max_collisions >= 2);
        let mut q = vec![0.0; m.concept_prior.len()];
        let a = m.vocab["a"];
        let bb = m.vocab["b"];
        q[a as usize] = 1.0;
        q[bb as usize] = 1.0;
        let r = m.recall(&q).r;
        assert!(r[m.vocab["x"] as usize] > 0.0);
        assert!(r[m.vocab["y"] as usize] > 0.0);
    }

    #[test]
    fn locality_remove_pair_line() {
        let m = toy();
        let heldout = vec![(
            "Which adaptation helps a bird fly?".to_string(),
            vec![
                "larger feet".to_string(),
                "bigger eyes".to_string(),
                "longer beaks".to_string(),
                "hollow bones".to_string(),
            ],
        )];
        let changed = m.locality_change(1, &heldout).unwrap();
        assert_eq!(changed, 1);
    }

    #[test]
    fn low_margin_is_inconclusive() {
        let m = toy();
        let v = m.table_verdict("unknown words", &["a", "b"], 0.1, 0.2);
        assert_eq!(v, TableVerdict::Inconclusive);
    }
}
