use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EvidenceStatus {
    Verified,
    Inconclusive,
    Contradicted,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Evidence {
    pub record_id: u64,
    pub source_span: Option<String>,
    pub support: f32,
    pub status: EvidenceStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Accepted,
    Fallback,
    Failed,
}

#[derive(Debug, Clone)]
pub struct SprGate {
    pub tau: f32,
}

impl SprGate {
    pub fn verdict(&self, ev: &[Evidence], weights: &[f32]) -> Verdict {
        if ev.is_empty() || ev.len() != weights.len() {
            return Verdict::Failed;
        }
        if ev.iter().any(|e| e.status == EvidenceStatus::Contradicted) {
            return Verdict::Failed;
        }
        if ev.iter().any(|e| e.status == EvidenceStatus::Inconclusive) {
            return Verdict::Fallback;
        }
        let wsum: f32 = weights.iter().sum();
        if !wsum.is_finite() || wsum <= 0.0 {
            return Verdict::Failed;
        }
        let mut weighted = 0.0f32;
        let mut weakest = f32::INFINITY;
        for (e, w) in ev.iter().zip(weights) {
            if !e.support.is_finite() || !w.is_finite() || *w < 0.0 {
                return Verdict::Failed;
            }
            let s = e.support.clamp(0.0, 1.0);
            weighted += s * w;
            weakest = weakest.min(s);
        }
        weighted /= wsum;
        if weighted.min(weakest) < self.tau {
            Verdict::Failed
        } else {
            Verdict::Accepted
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e(support: f32, status: EvidenceStatus) -> Evidence {
        Evidence {
            record_id: 1,
            source_span: Some("line:1".into()),
            support,
            status,
        }
    }

    #[test]
    fn weak_link_caps_strong_contributor() {
        let g = SprGate { tau: 0.8 };
        let ev = vec![e(1.0, EvidenceStatus::Verified), e(0.2, EvidenceStatus::Verified)];
        assert_eq!(g.verdict(&ev, &[1.0, 1.0]), Verdict::Failed);
    }

    #[test]
    fn inconclusive_forces_fallback() {
        let g = SprGate { tau: 0.1 };
        let ev = vec![e(1.0, EvidenceStatus::Verified), e(1.0, EvidenceStatus::Inconclusive)];
        assert_eq!(g.verdict(&ev, &[1.0, 1.0]), Verdict::Fallback);
    }

    #[test]
    fn empty_fails() {
        let g = SprGate { tau: 0.1 };
        assert_eq!(g.verdict(&[], &[]), Verdict::Failed);
    }
}
