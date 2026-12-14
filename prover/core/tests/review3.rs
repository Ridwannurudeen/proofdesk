//! Review 3: public key checks in seal() (finding 4) and a molecule replay that runs exactly
//! the proved code (finding 5).

use pdcore::{molecule_rule, Rule, Verdict, Which, INPUT_LEN};

#[test]
fn seal_refuses_an_invalid_payee_or_maintainer_key() {
    let x = [0u8; INPUT_LEN];
    let m_pub = pdcore::public_key(&[0x33; 32]).unwrap();
    let payee = pdcore::public_key(&[0x44; 32]).unwrap();
    assert!(pdcore::seal(&x, &[1; 32], &[0x55; 32], &m_pub, &[0; 32], &payee).is_some());
    assert!(pdcore::seal(&x, &[1; 32], &[0x55; 32], &m_pub, &[0; 32], &[5u8; 33]).is_none(), "payee prefix");
    let mut not_on_curve = payee;
    not_on_curve[0] = 2;
    not_on_curve[1..].copy_from_slice(&[0xff; 32]); // x >= p
    assert!(pdcore::seal(&x, &[1; 32], &[0x55; 32], &m_pub, &[0; 32], &not_on_curve).is_none(), "payee not a point");
    let mut m_uncompressed_prefix = m_pub;
    m_uncompressed_prefix[0] = 4;
    assert!(pdcore::seal(&x, &[1; 32], &[0x55; 32], &m_uncompressed_prefix, &[0; 32], &payee).is_none(), "M prefix");
}

/// A BytesVec whose one item claims 0xFFFFFFFC bytes. The lazy reader (the proved code) keeps
/// the rule; molecule's standard reader computes 4 + 0xFFFFFFFC unchecked, which panics in a
/// 32-bit debug build (wasm32, rv32). Replay must run only the proved code, so it never panics.
#[test]
fn molecule_replay_runs_only_the_proved_code() {
    let mut buf = Vec::new();
    buf.extend_from_slice(&20u32.to_le_bytes()); // total size
    buf.extend_from_slice(&8u32.to_le_bytes()); // offset of item 0
    buf.extend_from_slice(&0xFFFF_FFFCu32.to_le_bytes()); // item 0: Bytes header
    buf.extend_from_slice(&[0u8; 8]);
    let x = molecule_rule::make_input(&buf).unwrap();
    let old = Rule::Molecule.replay(&x, Which::Old).unwrap();
    assert_eq!(old.verdict, Rule::Molecule.check(&x));
    assert_eq!(old.verdict, Verdict::Passes);
    let fixed = Rule::Molecule.replay(&x, Which::Fixed).unwrap();
    assert_eq!(fixed.verdict, Verdict::Passes);
}
