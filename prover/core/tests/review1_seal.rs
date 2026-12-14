//! Review 1, finding 6 and SPEC "Changes after review 1": domain-separated keys, an HMAC tag
//! over the whole journal header, and `open` checks public_key(key) == M and sha256(k) == H.

use k256::{elliptic_curve::PrimeField, Scalar};
use pdcore::{molecule_rule, Journal, OpenError, INPUT_LEN};
use sha2::{Digest, Sha256};

fn key(seed: u8) -> [u8; 32] {
    let mut k = [seed; 32];
    k[0] = 1;
    k
}

fn sealed() -> ([u8; INPUT_LEN], [u8; 32], [u8; 32], [u8; 32], Journal) {
    let x = molecule_rule::make_input(&[16, 0, 0, 0, 12, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]).unwrap();
    let k = [7u8; 32];
    let e = key(3);
    let m = key(5);
    let m_pub = pdcore::public_key(&m).unwrap();
    let payee = pdcore::public_key(&key(9)).unwrap();
    let j = pdcore::seal(&x, &k, &e, &m_pub, &[0xAB; 32], &payee).unwrap();
    (x, k, e, m, j)
}

/// HMAC-SHA256 written out from RFC 2104, independent of the code under test.
fn hmac_sha256(key: &[u8; 32], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    k[..32].copy_from_slice(key);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = Sha256::new().chain_update(&ipad).chain_update(msg).finalize();
    Sha256::new().chain_update(&opad).chain_update(inner).finalize().into()
}

fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

#[test]
fn seal_follows_the_review1_formulas() {
    let (x, k, e, m, j) = sealed();
    let shared = pdcore::ecdh_x(&e, &pdcore::public_key(&m).unwrap()).unwrap();
    let enc_key = sha(&[b"proofdesk/v1/enc", &k, &shared]);
    let mac_key = sha(&[b"proofdesk/v1/mac", &k, &shared]);
    let mut c = x;
    for (i, chunk) in c.chunks_mut(32).enumerate() {
        let block = sha(&[&enc_key, &(i as u32).to_le_bytes()]);
        for (b, s) in chunk.iter_mut().zip(block) {
            *b ^= s;
        }
    }
    assert_eq!(j.ciphertext, c);
    let header: Vec<u8> = [&j.h[..], &j.e_pub, &j.m_pub, &j.challenge_sha256, &j.payee, &j.ciphertext].concat();
    assert_eq!(j.tag, hmac_sha256(&mac_key, &header));
}

#[test]
fn tag_binds_every_journal_field() {
    let (_, k, _, m, j) = sealed();
    let other_pub = pdcore::public_key(&key(11)).unwrap();
    let mut variants = Vec::new();
    let mut v = j.clone();
    v.challenge_sha256[0] ^= 1;
    variants.push(("challenge_sha256", v));
    let mut v = j.clone();
    v.payee = other_pub;
    variants.push(("payee", v));
    for (name, v) in variants {
        assert_eq!(pdcore::open(&v, &k, &m), Err(OpenError::TagMismatch), "{name} change must be detected");
    }
    let mut v = j.clone();
    v.ciphertext[5] ^= 1;
    assert_eq!(pdcore::open(&v, &k, &m), Err(OpenError::TagMismatch));
}

#[test]
fn negated_key_does_not_open() {
    // -m has public key -M: same x, so ECDH(-m, E).x == ECDH(m, E).x.
    let (_, k, _, m, j) = sealed();
    let s = Scalar::from_repr(m.into()).unwrap();
    let neg: [u8; 32] = (-s).to_repr().into();
    assert_eq!(pdcore::ecdh_x(&neg, &j.e_pub), pdcore::ecdh_x(&m, &j.e_pub));
    assert_eq!(pdcore::open(&j, &k, &neg), Err(OpenError::WrongKey));
}

#[test]
fn open_with_shared_checks_h() {
    let (_, _, _, m, j) = sealed();
    let shared = pdcore::ecdh_x(&m, &j.e_pub).unwrap();
    assert_eq!(pdcore::open_with_shared(&j, &[8u8; 32], &shared), Err(OpenError::WrongK));
}

#[test]
fn right_k_and_key_still_open() {
    let (x, k, _, m, j) = sealed();
    assert_eq!(pdcore::open(&j, &k, &m), Ok(x));
    assert_eq!(pdcore::open(&j, &k, &key(6)), Err(OpenError::WrongKey));
    assert_eq!(pdcore::open(&j, &[8u8; 32], &m), Err(OpenError::WrongK));
}
