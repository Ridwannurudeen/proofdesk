//! Proofdesk shared core.
//!
//! The same code runs in the RISC Zero guest (proved), in the host CLI and in the
//! browser WASM (replay and open). Integer arithmetic is fixed width so the rv32
//! guest, x86_64 and wasm32 compute exactly the same thing.
#![no_std]
extern crate alloc;

pub mod seal;
pub use seal::*;
pub mod challenge_sig;
pub use challenge_sig::*;

#[cfg(feature = "chrono")]
pub mod chrono_rule;
#[cfg(feature = "molecule")]
pub mod molecule_rule;

use alloc::{format, string::String};

/// Size of the private input x, always padded to this length.
pub const INPUT_LEN: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// The rule holds on this input.
    Passes,
    /// The rule is broken by this input.
    Fails,
}

impl Verdict {
    pub fn as_str(&self) -> &'static str {
        match self {
            Verdict::Passes => "passes",
            Verdict::Fails => "fails",
        }
    }
}

/// Which revision of the code a replay runs against.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Which {
    Old,
    Fixed,
}

impl Which {
    pub fn parse(s: &str) -> Option<Which> {
        match s {
            "old" => Some(Which::Old),
            "fixed" => Some(Which::Fixed),
            _ => None,
        }
    }
}

/// The outcome of replaying an input on one revision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Replay {
    pub verdict: Verdict,
    pub detail: String,
}

/// A rule a challenge is about. The challenge `id` selects it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    #[cfg(feature = "molecule")]
    Molecule,
    #[cfg(feature = "chrono")]
    Chrono,
}

impl Rule {
    /// Maps a challenge id (`challenges/<id>.json`) to its rule.
    pub fn from_challenge_id(id: &str) -> Option<Rule> {
        match id {
            #[cfg(feature = "molecule")]
            "molecule-117" => Some(Rule::Molecule),
            #[cfg(feature = "chrono")]
            "chrono-1705" => Some(Rule::Chrono),
            _ => None,
        }
    }

    /// The check that is proved: the rule against the old revision.
    /// Malformed input counts as `Passes`, so it can never be proved.
    pub fn check(&self, x: &[u8]) -> Verdict {
        match self {
            #[cfg(feature = "molecule")]
            Rule::Molecule => molecule_rule::check(x),
            #[cfg(feature = "chrono")]
            Rule::Chrono => chrono_rule::check(x),
            #[allow(unreachable_patterns)]
            _ => unreachable!("no rule is compiled into this build"),
        }
    }

    /// Replays the rule on `which` revision and describes what happened.
    pub fn replay(&self, x: &[u8], which: Which) -> Result<Replay, String> {
        if x.len() != INPUT_LEN {
            return Err(format!("input must be {INPUT_LEN} bytes, got {}", x.len()));
        }
        match self {
            #[cfg(feature = "molecule")]
            Rule::Molecule => molecule_rule::replay(x, which),
            #[cfg(feature = "chrono")]
            Rule::Chrono => chrono_rule::replay(x, which),
            #[allow(unreachable_patterns)]
            _ => unreachable!("no rule is compiled into this build: {which:?}"),
        }
    }
}

#[allow(dead_code)]
pub(crate) fn unavailable(which: Which) -> String {
    format!("the {which:?} revision is not compiled into this build")
}
