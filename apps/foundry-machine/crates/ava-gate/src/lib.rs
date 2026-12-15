//! ava-gate: the smallest honest gate.
//!
//! Coverage is the only input. Below the threshold the answer is `Hold`;
//! at or above it the answer is `Pass`. Non-finite coverage always holds.

use serde::{Deserialize, Serialize};

/// A coverage gate with a threshold in `0..=1`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gate {
    pub threshold: f64,
}

/// The gate's answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Pass,
    Hold,
}

impl Gate {
    /// Build a gate. A threshold outside `0..=1` is refused, not clamped.
    pub fn new(threshold: f64) -> Result<Self, String> {
        if !threshold.is_finite() || !(0.0..=1.0).contains(&threshold) {
            return Err("threshold must be finite and within 0..=1".into());
        }
        Ok(Self { threshold })
    }

    /// Review a coverage fraction. `NaN` and infinities hold.
    pub fn review(&self, coverage: f64) -> Verdict {
        if coverage.is_finite() && coverage >= self.threshold {
            Verdict::Pass
        } else {
            Verdict::Hold
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn threshold_is_inclusive() {
        let g = Gate::new(0.62).unwrap();
        assert_eq!(g.review(0.619), Verdict::Hold);
        assert_eq!(g.review(0.62), Verdict::Pass);
        assert_eq!(g.review(1.0), Verdict::Pass);
    }

    #[test]
    fn non_finite_coverage_holds() {
        let g = Gate::new(0.0).unwrap();
        assert_eq!(g.review(f64::NAN), Verdict::Hold);
        assert_eq!(g.review(f64::INFINITY), Verdict::Hold);
    }

    #[test]
    fn bad_thresholds_are_refused() {
        assert!(Gate::new(-0.1).is_err());
        assert!(Gate::new(1.1).is_err());
        assert!(Gate::new(f64::NAN).is_err());
    }
}
