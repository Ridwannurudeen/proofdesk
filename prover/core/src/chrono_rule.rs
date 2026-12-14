//! Challenge `chrono-1705`: parse, format, parse again returns the same value.
//! Old revision 3b4af71f, fixed revision 2e1cd2f5 (chrono PR 1705).
//!
//! Input layout: format F, NUL, text s, NUL, zero padding (F and s are UTF-8).

use alloc::string::String;
use core::fmt::Write;

use crate::{Replay, Verdict, Which};

/// Splits the padded input into (format, text). None if malformed, including any non-zero
/// byte after the text's NUL.
pub fn split_input(buf: &[u8]) -> Option<(&str, &str)> {
    let f_end = buf.iter().position(|&b| b == 0)?;
    let rest = &buf[f_end + 1..];
    let s_end = rest.iter().position(|&b| b == 0)?;
    if f_end == 0 || rest[s_end..].iter().any(|&b| b != 0) {
        return None;
    }
    let f = core::str::from_utf8(&buf[..f_end]).ok()?;
    let s = core::str::from_utf8(&rest[..s_end]).ok()?;
    Some((f, s))
}

/// Builds the padded input from a format and a text.
pub fn make_input(f: &str, s: &str) -> Option<[u8; crate::INPUT_LEN]> {
    if f.is_empty() || f.len() + s.len() + 2 > crate::INPUT_LEN || f.contains('\0') || s.contains('\0') {
        return None;
    }
    let mut x = [0u8; crate::INPUT_LEN];
    x[..f.len()].copy_from_slice(f.as_bytes());
    x[f.len() + 1..f.len() + 1 + s.len()].copy_from_slice(s.as_bytes());
    Some(x)
}

/// Formats the rule covers: %Y %m %d %H %M %S %.3f %.6f %.9f, anything else is a literal.
/// Each date or time field may appear at most once, and at most one fractional specifier
/// (chrono skips a fraction specifier when the text has no '.', but always prints it, so two
/// fractions break the round trip on the fixed revision too).
pub fn format_allowed(f: &str) -> bool {
    let b = f.as_bytes();
    // Bits: Y m d H M S, fraction.
    let mut seen = 0u8;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let bit = match &b[i + 1..] {
                [b'Y', ..] => 1,
                [b'm', ..] => 2,
                [b'd', ..] => 4,
                [b'H', ..] => 8,
                [b'M', ..] => 16,
                [b'S', ..] => 32,
                [b'.', b'3' | b'6' | b'9', b'f', ..] => 64,
                _ => return false,
            };
            if seen & bit != 0 {
                return false;
            }
            seen |= bit;
            i += if bit == 64 { 4 } else { 2 };
        } else {
            i += 1;
        }
    }
    true
}

/// What one chrono revision does with (F, s). `None` means that step failed.
#[derive(Debug)]
pub struct Trace {
    pub v: Option<String>,
    pub s2: Option<String>,
    pub v2: Option<String>,
    pub verdict: Verdict,
}

macro_rules! rule_for {
    ($chrono:ident) => {
        pub fn trace(f: &str, s: &str) -> crate::chrono_rule::Trace {
            use ::$chrono::NaiveDateTime;
            let mut t = crate::chrono_rule::Trace { v: None, s2: None, v2: None, verdict: crate::Verdict::Passes };
            if !crate::chrono_rule::format_allowed(f) {
                return t;
            }
            let Ok(v) = NaiveDateTime::parse_from_str(s, f) else { return t };
            t.v = Some(alloc::format!("{v:?}"));
            if !(0..=9999).contains(&::$chrono::Datelike::year(&v)) {
                return t;
            }
            let mut s2 = alloc::string::String::new();
            if core::fmt::Write::write_fmt(&mut s2, format_args!("{}", v.format(f))).is_err() {
                return t;
            }
            let back = NaiveDateTime::parse_from_str(&s2, f);
            t.s2 = Some(s2);
            t.v2 = back.ok().map(|b| alloc::format!("{b:?}"));
            if back != Ok(v) {
                t.verdict = crate::Verdict::Fails;
            }
            t
        }
    };
}

/// The rule against the old revision (the one that is proved).
pub mod old {
    rule_for!(chrono_old);
}

/// The same rule against the fixed revision (replay only, never proved).
#[cfg(feature = "chrono-fixed")]
pub mod fixed {
    rule_for!(chrono_fixed);
}

/// The proved check: the rule on the old revision. Malformed input passes.
pub fn check(buf: &[u8]) -> Verdict {
    match split_input(buf) {
        Some((f, s)) => old::trace(f, s).verdict,
        None => Verdict::Passes,
    }
}

fn describe(t: &Trace, f: &str, s: &str) -> String {
    let mut d = String::new();
    let _ = write!(d, "format {f:?}, text {s:?}: ");
    match (&t.v, &t.s2, &t.v2) {
        (None, ..) => d.push_str("the text does not parse (or is outside the rule's scope), so the rule does not apply"),
        (Some(v), None, _) => {
            let _ = write!(d, "parsed to {v}, outside the rule's scope");
        }
        (Some(v), Some(s2), v2) => {
            let _ = write!(d, "parsed to {v}, formatted as {s2:?}, parsing that again gives ");
            match v2 {
                Some(v2) => {
                    let _ = write!(d, "{v2}");
                }
                None => d.push_str("an error"),
            }
        }
    }
    d
}

/// Replays an input on one revision.
pub fn replay(x: &[u8], which: Which) -> Result<Replay, String> {
    let Some((f, s)) = split_input(x) else {
        return Ok(Replay {
            verdict: Verdict::Passes,
            detail: String::from("malformed input (not format NUL text NUL zero padding, in UTF-8): the rule does not apply"),
        });
    };
    let t = match which {
        Which::Old => old::trace(f, s),
        #[cfg(feature = "chrono-fixed")]
        Which::Fixed => fixed::trace(f, s),
        #[cfg(not(feature = "chrono-fixed"))]
        Which::Fixed => return Err(crate::unavailable(which)),
    };
    Ok(Replay { verdict: t.verdict, detail: describe(&t, f, s) })
}
