//! Review 3, finding 1: challenge files are signed by the maintainer key.

// Made by challenges/sign.mjs (Node's crypto) with the secret key 0x11 * 32.
const VEC_PUB: &str = "034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa";
const VEC_FILE: &[u8] = b"{\"id\":\"vector\"}\n";
const VEC_SIG: &str = "e9feffe9189691e4db8c454ad6e8aea9ff4fa0b8dde6294749b2a28e0351ec5f48a34e4c43baec810ef682d10085f946eaa1495b43e0a1658752b54b9dba4cfd";

fn unhex<const N: usize>(s: &str) -> [u8; N] {
    let v: Vec<u8> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect();
    v.try_into().unwrap()
}

#[test]
fn challenge_signature_from_the_signing_tool_verifies() {
    assert!(pdcore::verify_challenge_signature(VEC_FILE, &unhex::<64>(VEC_SIG), &unhex::<33>(VEC_PUB)));
}

#[test]
fn challenge_signature_rejects_changes() {
    let sig = unhex::<64>(VEC_SIG);
    let pubkey = unhex::<33>(VEC_PUB);
    assert!(!pdcore::verify_challenge_signature(b"{\"id\":\"vectoR\"}\n", &sig, &pubkey), "other file");
    let other = pdcore::public_key(&[0x22; 32]).unwrap();
    assert!(!pdcore::verify_challenge_signature(VEC_FILE, &sig, &other), "other key");
    let mut bad = sig;
    bad[10] ^= 1;
    assert!(!pdcore::verify_challenge_signature(VEC_FILE, &bad, &pubkey), "altered signature");
    assert!(!pdcore::verify_challenge_signature(VEC_FILE, &[0u8; 64], &pubkey), "zero signature");
    assert!(!pdcore::verify_challenge_signature(VEC_FILE, &sig, &[5u8; 33]), "invalid key");
    // The same signature with s replaced by n - s (high s) is refused: one encoding only.
    let n = unhex::<32>("fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141");
    let mut high = sig;
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let d = n[i] as i16 - sig[32 + i] as i16 - borrow;
        high[32 + i] = d.rem_euclid(256) as u8;
        borrow = (d < 0) as i16;
    }
    assert!(!pdcore::verify_challenge_signature(VEC_FILE, &high, &pubkey), "high s");
}

#[test]
fn challenge_signature_message_has_the_domain_label() {
    use sha2::{Digest, Sha256};
    let mut m = b"proofdesk/v1/challenge-signature".to_vec();
    m.extend_from_slice(&Sha256::digest(VEC_FILE));
    assert_eq!(pdcore::challenge_signing_message(VEC_FILE), m);
}

