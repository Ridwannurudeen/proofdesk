//! Rule and report-lock tests. Run: cargo test -p pdcore --features chrono-fixed,molecule-fixed

use pdcore::{chrono_rule, molecule_rule, OpenError, Rule, Verdict, Which, INPUT_LEN};

const CHRONO_F: &str = "%Y-%m-%dT%H:%M:%S%.3fZ";

/// The 16-byte buffer from molecule PR 117's test: item 0 spans bytes 12..100.
const MOL_BAD: [u8; 16] = [16, 0, 0, 0, 12, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0];
/// A valid two-item BytesVec: [[7], [9]].
const MOL_GOOD: [u8; 22] = [22, 0, 0, 0, 12, 0, 0, 0, 17, 0, 0, 0, 1, 0, 0, 0, 7, 1, 0, 0, 0, 9];
/// Molecule's standard reader rejects it; both lazy readers accept it and every item is in bounds.
const MOL_SHALLOW: [u8; 12] = [12, 0, 0, 0, 8, 0, 0, 0, 100, 0, 0, 0];

fn replay(rule: Rule, x: &[u8], which: Which) -> Verdict {
    rule.replay(x, which).unwrap().verdict
}

#[test]
fn challenge_ids() {
    assert_eq!(Rule::from_challenge_id("molecule-117"), Some(Rule::Molecule));
    assert_eq!(Rule::from_challenge_id("chrono-1705"), Some(Rule::Chrono));
    assert_eq!(Rule::from_challenge_id("other"), None);
}

#[test]
fn molecule_bad_input_breaks_old_only() {
    let x = molecule_rule::make_input(&MOL_BAD).unwrap();
    assert_eq!(Rule::Molecule.check(&x), Verdict::Fails);
    let old = Rule::Molecule.replay(&x, Which::Old).unwrap();
    assert_eq!(old.verdict, Verdict::Fails);
    assert!(old.detail.contains("past the 16-byte buffer"), "{}", old.detail);
    assert_eq!(replay(Rule::Molecule, &x, Which::Fixed), Verdict::Passes);
}

#[test]
fn molecule_good_shallow_and_malformed_inputs_cannot_be_proved() {
    for buf in [&MOL_GOOD[..], &MOL_SHALLOW[..], &[][..]] {
        let x = molecule_rule::make_input(buf).unwrap();
        assert_eq!(Rule::Molecule.check(&x), Verdict::Passes, "{buf:?}");
        assert_eq!(replay(Rule::Molecule, &x, Which::Fixed), Verdict::Passes, "{buf:?}");
    }
    let mut x = [0u8; INPUT_LEN];
    x[..2].copy_from_slice(&2000u16.to_le_bytes());
    assert_eq!(Rule::Molecule.check(&x), Verdict::Passes);
    assert_eq!(molecule_rule::make_input(&[0u8; INPUT_LEN - 1]), None);
}

#[test]
fn chrono_bad_input_breaks_old_only() {
    let x = chrono_rule::make_input(CHRONO_F, "2025-06-03T13:48:36.1234Z").unwrap();
    assert_eq!(Rule::Chrono.check(&x), Verdict::Fails);
    assert_eq!(replay(Rule::Chrono, &x, Which::Old), Verdict::Fails);
    assert_eq!(replay(Rule::Chrono, &x, Which::Fixed), Verdict::Passes);
}

#[test]
fn chrono_inputs_that_cannot_be_proved() {
    let cases = [
        (CHRONO_F, "2025-06-03T13:48:36.123Z"),   // good: round trip holds
        ("70,%P%s%d:T", "70,am2900731751 2:T"),  // other specifiers: out of scope
        ("%Y%M%d%H%m%Y", "+13493 44161311+13493"), // 5-digit year: out of scope
        (CHRONO_F, "not a date"),                // does not parse
    ];
    for (f, s) in cases {
        let x = chrono_rule::make_input(f, s).unwrap();
        assert_eq!(Rule::Chrono.check(&x), Verdict::Passes, "{f:?} {s:?}");
    }
    let mut x = chrono_rule::make_input(CHRONO_F, "2025-06-03T13:48:36.1234Z").unwrap();
    x[0] = 0xFF; // not UTF-8
    assert_eq!(Rule::Chrono.check(&x), Verdict::Passes);
    assert_eq!(chrono_rule::make_input("", "x"), None);
}

#[test]
fn chrono_format_scope() {
    assert!(chrono_rule::format_allowed("%Y-%m-%d %H:%M:%S%.9f"));
    assert!(chrono_rule::format_allowed("literal only"));
    assert!(!chrono_rule::format_allowed("%P"));
    assert!(!chrono_rule::format_allowed("%.4f"));
    assert!(!chrono_rule::format_allowed("trailing %"));
}

#[test]
fn replay_rejects_wrong_length() {
    assert!(Rule::Chrono.replay(&[0u8; 10], Which::Old).is_err());
    assert!(Rule::Molecule.replay(&[0u8; 1025], Which::Fixed).is_err());
}

fn key(seed: u8) -> [u8; 32] {
    let mut k = [seed; 32];
    k[0] = 1;
    k
}

fn sealed() -> ([u8; INPUT_LEN], [u8; 32], [u8; 32], pdcore::Journal) {
    let x = molecule_rule::make_input(&MOL_BAD).unwrap();
    let k = [7u8; 32];
    let e = key(3);
    let m = key(5);
    let m_pub = pdcore::public_key(&m).unwrap();
    let payee = pdcore::public_key(&key(9)).unwrap();
    let j = pdcore::seal(&x, &k, &e, &m_pub, &[0xAB; 32], &payee).unwrap();
    (x, k, m, j)
}

#[test]
fn seal_and_open_round_trip() {
    let (x, k, m, j) = sealed();
    assert_eq!(j.h, pdcore::sha256(&k));
    assert_ne!(&j.ciphertext[..], &x[..]);
    assert_eq!(pdcore::open(&j, &k, &m).unwrap(), x);
    assert_eq!(pdcore::Journal::from_bytes(&j.to_bytes()).unwrap(), j);
    assert_eq!(j.to_bytes().len(), pdcore::JOURNAL_LEN);
    assert!(pdcore::Journal::from_bytes(&j.to_bytes()[1..]).is_none());
}

#[test]
fn open_rejects_wrong_k_and_wrong_key() {
    let (_, k, m, j) = sealed();
    assert_eq!(pdcore::open(&j, &[8u8; 32], &m), Err(OpenError::WrongK));
    assert_eq!(pdcore::open(&j, &k, &key(6)), Err(OpenError::WrongKey));
    assert_eq!(pdcore::open(&j, &k, &[0u8; 32]), Err(OpenError::BadKey));
    // Guesses from public values do not open it.
    let m_x: [u8; 32] = j.m_pub[1..].try_into().unwrap();
    let e_x: [u8; 32] = j.e_pub[1..].try_into().unwrap();
    for guess in [m_x, e_x, [0u8; 32]] {
        assert_eq!(pdcore::open_with_shared(&j, &k, &guess), Err(OpenError::TagMismatch));
    }
    // Right shared secret but a wrong k: open_with_shared checks H too.
    let shared = pdcore::ecdh_x(&m, &j.e_pub).unwrap();
    assert_eq!(pdcore::open_with_shared(&j, &[8u8; 32], &shared), Err(OpenError::WrongK));
}

#[test]
fn open_rejects_tampered_ciphertext() {
    let (_, k, m, mut j) = sealed();
    j.ciphertext[0] ^= 1;
    assert_eq!(pdcore::open(&j, &k, &m), Err(OpenError::TagMismatch));
}
