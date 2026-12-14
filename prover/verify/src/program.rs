//! Programs, visitor challenge ids, the input encoding and challenge signing (SPEC, "Version 2").
//!
//! None of this is compiled into the guests: the guests use pdcore only, so their image ids do
//! not depend on this file.

use k256::ecdsa::{signature::Signer, Signature, SigningKey};
use pdcore::{chrono_rule, molecule_rule, Rule, INPUT_LEN};
use serde::Deserialize;

/// The programs: one guest and one rule each.
pub const PROGRAMS: [&str; 2] = ["molecule-117", "chrono-1705"];

/// The program of a challenge id: the id itself for a stock challenge, or the id without its
/// `-u<16 lowercase hex>` suffix for a visitor challenge. None for anything else.
pub fn program_of(id: &str) -> Option<&'static str> {
    PROGRAMS.iter().copied().find(|p| {
        id == *p
            || id
                .strip_prefix(p)
                .and_then(|rest| rest.strip_prefix("-u"))
                .is_some_and(|h| h.len() == 16 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
    })
}

/// True for `<program>-u<16 hex>`.
pub fn is_visitor_id(id: &str) -> bool {
    program_of(id).is_some_and(|p| p != id)
}

/// The rule for a stock or visitor challenge id.
pub fn rule_for_id(id: &str) -> Option<Rule> {
    Rule::from_challenge_id(program_of(id)?)
}

#[derive(Deserialize)]
struct ChronoInput {
    format: String,
    text: String,
}

#[derive(Deserialize)]
struct MoleculeInput {
    buffer_hex: String,
}

/// Builds the padded 1024-byte input x from the researcher's JSON input (the CLI's `--input`
/// file). `program` may also be a challenge id.
///   chrono-1705:  {"format": "%Y-%m-%dT%H:%M:%S%.3fZ", "text": "2025-06-03T13:48:36.1234Z"}
///   molecule-117: {"buffer_hex": "10000000 0c000000 64000000 00000000"}  (whitespace allowed)
pub fn encode_input(program: &str, input_json: &[u8]) -> Result<[u8; INPUT_LEN], String> {
    let rule = rule_for_id(program).ok_or_else(|| format!("unknown program {program:?}"))?;
    match rule {
        Rule::Chrono => {
            let i: ChronoInput = serde_json::from_slice(input_json)
                .map_err(|e| format!("input must be JSON {{\"format\": ..., \"text\": ...}} ({e})"))?;
            chrono_rule::make_input(&i.format, &i.text).ok_or_else(|| {
                "the format must be non-empty, neither field may contain NUL, and both must fit in 1022 bytes together".to_string()
            })
        }
        Rule::Molecule => {
            let i: MoleculeInput = serde_json::from_slice(input_json)
                .map_err(|e| format!("input must be JSON {{\"buffer_hex\": ...}} ({e})"))?;
            let hex: String = i.buffer_hex.chars().filter(|c| !c.is_whitespace()).collect();
            let buf = crate::decode_hex(&hex).map_err(|e| format!("buffer_hex: {e}"))?;
            molecule_rule::make_input(&buf).ok_or_else(|| "buffer must be at most 1022 bytes".to_string())
        }
        #[allow(unreachable_patterns)]
        _ => Err(format!("unknown program {program:?}")),
    }
}

fn signing_key(privkey: &[u8; 32]) -> Result<SigningKey, String> {
    SigningKey::from_slice(privkey).map_err(|_| "the private key is not a valid secp256k1 secret".to_string())
}

/// Compressed public key of a maintainer private key.
pub fn maintainer_public_key(privkey: &[u8; 32]) -> Result<[u8; 33], String> {
    signing_key(privkey)?;
    pdcore::public_key(privkey).ok_or_else(|| "the private key is not a valid secp256k1 secret".to_string())
}

/// Signs a challenge file exactly as challenges/sign.mjs does: ECDSA secp256k1 with SHA-256
/// over "proofdesk/v1/challenge-signature" || sha256(file), 64 bytes r || s with low s.
/// (k256 signs deterministically, RFC 6979; sign.mjs uses a random nonce. Both verify alike.)
pub fn sign_challenge(file: &[u8], privkey: &[u8; 32]) -> Result<[u8; 64], String> {
    let sk = signing_key(privkey)?;
    let sig: Signature = sk.sign(&pdcore::challenge_signing_message(file));
    let sig = sig.normalize_s().unwrap_or(sig);
    Ok(sig.to_bytes().into())
}

/// Seconds since the Unix epoch for an ISO 8601 UTC time `YYYY-MM-DDTHH:MM:SS[.fraction]Z`
/// (what JavaScript's toISOString writes). None for anything else.
pub fn parse_utc(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || *b.last()? != b'Z' {
        return None;
    }
    let num = |r: core::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        if t.bytes().all(|c| c.is_ascii_digit()) { t.parse().ok() } else { None }
    };
    if b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let (y, mo, d, h, mi, se) = (num(0..4)?, num(5..7)?, num(8..10)?, num(11..13)?, num(14..16)?, num(17..19)?);
    let rest = &s[19..s.len() - 1];
    if !(rest.is_empty() || (rest.len() >= 2 && rest.starts_with('.') && rest[1..].bytes().all(|c| c.is_ascii_digit()))) {
        return None;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let mdays = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if !(1..=12).contains(&mo) || d < 1 || d > mdays[(mo - 1) as usize] || h > 23 || mi > 59 || se > 59 {
        return None;
    }
    // Days from civil (Howard Hinnant's algorithm).
    let (yy, mm) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * mm + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + se)
}
