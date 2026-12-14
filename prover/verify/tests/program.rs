//! Version 2: programs, visitor ids, input encoding, challenge signing and expiry parsing.

use pdcore::{chrono_rule, molecule_rule, Rule, Verdict};

const VEC_PRIV: [u8; 32] = [0x11; 32];
// From challenges/sign.mjs with the same key (Node crypto, random nonce).
const VEC_PUB: &str = "034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa";
const VEC_FILE: &[u8] = b"{\"id\":\"vector\"}\n";
const VEC_SIG: &str = "e9feffe9189691e4db8c454ad6e8aea9ff4fa0b8dde6294749b2a28e0351ec5f48a34e4c43baec810ef682d10085f946eaa1495b43e0a1658752b54b9dba4cfd";

#[test]
fn program_of_stock_and_visitor_ids() {
    assert_eq!(pdverify::program_of("molecule-117"), Some("molecule-117"));
    assert_eq!(pdverify::program_of("chrono-1705"), Some("chrono-1705"));
    assert_eq!(pdverify::program_of("molecule-117-u0123456789abcdef"), Some("molecule-117"));
    assert_eq!(pdverify::program_of("chrono-1705-uffffffffffffffff"), Some("chrono-1705"));
    for bad in [
        "molecule-117-u0123456789ABCDEF", // upper case
        "molecule-117-u0123456789abcde",  // 15 hex
        "molecule-117-u0123456789abcdef0", // 17 hex
        "molecule-117-x0123456789abcdef",
        "molecule-117u0123456789abcdef",
        "molecule-117-u0123456789abcdeg",
        "molecule-11",
        "other-u0123456789abcdef",
        "",
    ] {
        assert_eq!(pdverify::program_of(bad), None, "{bad}");
    }
    assert!(pdverify::is_visitor_id("chrono-1705-u0123456789abcdef"));
    assert!(!pdverify::is_visitor_id("chrono-1705"));
    assert_eq!(pdverify::rule_for_id("chrono-1705-u0123456789abcdef"), Some(Rule::Chrono));
    assert_eq!(pdverify::rule_for_id("molecule-117-u0123456789abcdef"), Some(Rule::Molecule));
}

#[test]
fn encode_input_matches_the_rules_own_encoding() {
    let x = pdverify::encode_input("chrono-1705", br#"{"format": "%Y-%m-%dT%H:%M:%S%.3fZ", "text": "2025-06-03T13:48:36.1234Z"}"#).unwrap();
    assert_eq!(x, chrono_rule::make_input("%Y-%m-%dT%H:%M:%S%.3fZ", "2025-06-03T13:48:36.1234Z").unwrap());
    assert_eq!(Rule::Chrono.check(&x), Verdict::Fails);
    let x = pdverify::encode_input("molecule-117-u0123456789abcdef", br#"{"buffer_hex": "10000000 0c000000 64000000 00000000"}"#).unwrap();
    assert_eq!(x, molecule_rule::make_input(&[16, 0, 0, 0, 12, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]).unwrap());
    assert_eq!(Rule::Molecule.check(&x), Verdict::Fails);
    // The repository's example inputs encode.
    for (p, f) in [("chrono-1705", "chrono-1705.bad.json"), ("molecule-117", "molecule-117.bad.json")] {
        let bytes = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../inputs/").to_string() + f).unwrap();
        assert_eq!(pdverify::rule_for_id(p).unwrap().check(&pdverify::encode_input(p, &bytes).unwrap()), Verdict::Fails);
    }
}

#[test]
fn encode_input_errors() {
    assert!(pdverify::encode_input("nope", b"{}").is_err());
    assert!(pdverify::encode_input("chrono-1705", b"not json").is_err());
    assert!(pdverify::encode_input("chrono-1705", br#"{"format": ""}"#).is_err());
    assert!(pdverify::encode_input("chrono-1705", br#"{"format": "", "text": "x"}"#).is_err());
    assert!(pdverify::encode_input("molecule-117", br#"{"buffer_hex": "zz"}"#).is_err());
    assert!(pdverify::encode_input("molecule-117", br#"{"buffer_hex": "abc"}"#).is_err());
    let long = format!(r#"{{"buffer_hex": "{}"}}"#, "00".repeat(1023));
    assert!(pdverify::encode_input("molecule-117", long.as_bytes()).is_err());
}

fn unhex<const N: usize>(s: &str) -> [u8; N] {
    pdverify::decode_hex_array(s, "test").unwrap()
}

#[test]
fn signatures_are_interchangeable_with_sign_mjs() {
    assert_eq!(hex(&pdverify::maintainer_public_key(&VEC_PRIV).unwrap()), VEC_PUB);
    let pubkey = unhex::<33>(VEC_PUB);
    // sign.mjs's signature verifies here (already covered in pdcore), and ours verifies too.
    assert!(pdcore::verify_challenge_signature(VEC_FILE, &unhex::<64>(VEC_SIG), &pubkey));
    let ours = pdverify::sign_challenge(VEC_FILE, &VEC_PRIV).unwrap();
    assert!(pdcore::verify_challenge_signature(VEC_FILE, &ours, &pubkey));
    assert!(!pdcore::verify_challenge_signature(b"other", &ours, &pubkey));
    // Low s: s <= n/2.
    let half_n = unhex::<32>("7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0");
    assert!(ours[32..] <= half_n[..]);
}

#[test]
fn invalid_private_keys_are_refused() {
    assert!(pdverify::maintainer_public_key(&[0; 32]).is_err());
    assert!(pdverify::sign_challenge(b"x", &[0xff; 32]).is_err());
}

#[test]
fn parse_utc_reads_iso_times() {
    assert_eq!(pdverify::parse_utc("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(pdverify::parse_utc("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(pdverify::parse_utc("2000-03-01T00:00:00Z"), Some(951_868_800));
    assert_eq!(pdverify::parse_utc("2026-12-21T10:30:05.123Z"), Some(1_797_849_005));
    assert_eq!(pdverify::parse_utc("2028-02-29T00:00:00Z"), Some(1_835_395_200));
    for bad in ["2026-02-29T00:00:00Z", "2026-12-21T10:30:05", "2026-12-21 10:30:05Z", "2026-13-01T00:00:00Z", "2026-12-21T24:00:00Z", "2026-12-21T10:30:05.Z", "x"] {
        assert_eq!(pdverify::parse_utc(bad), None, "{bad}");
    }
}

fn hex(b: &[u8]) -> String {
    pdverify::encode_hex(b)
}
