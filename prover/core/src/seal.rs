//! Sealing the input to the maintainer, and the fixed journal layout (SPEC, "Changes after
//! review 1"):
//!
//!   shared  = ECDH(e, M).x
//!   enc_key = sha256("proofdesk/v1/enc" || k || shared)
//!   mac_key = sha256("proofdesk/v1/mac" || k || shared)
//!   C       = x XOR keystream, keystream block i = sha256(enc_key || i as u32 little endian)
//!   tag     = HMAC-SHA256(mac_key, H || E || M || challenge_sha256 || payee || C)
//!   H       = sha256(k)
//!
//! Opening needs both k (released by the payment) and the maintainer's private key.

use alloc::vec::Vec;
use hmac::{Hmac, Mac};
use k256::{elliptic_curve::sec1::ToEncodedPoint, PublicKey, SecretKey};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::INPUT_LEN;

const ENC_DOMAIN: &[u8] = b"proofdesk/v1/enc";
const MAC_DOMAIN: &[u8] = b"proofdesk/v1/mac";

pub fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

/// Compressed SEC1 public key for a secp256k1 secret. None if the secret is invalid.
pub fn public_key(secret: &[u8; 32]) -> Option<[u8; 33]> {
    let sk = SecretKey::from_slice(secret).ok()?;
    sk.public_key().to_encoded_point(true).as_bytes().try_into().ok()
}

/// True if the bytes are a valid compressed secp256k1 public key.
pub fn is_valid_public_key(sec1: &[u8]) -> bool {
    sec1.len() == 33 && (sec1[0] == 2 || sec1[0] == 3) && PublicKey::from_sec1_bytes(sec1).is_ok()
}

/// x-coordinate of secret * public (secp256k1 ECDH).
pub fn ecdh_x(secret: &[u8; 32], public_sec1: &[u8]) -> Option<[u8; 32]> {
    let sk = SecretKey::from_slice(secret).ok()?;
    let pk = PublicKey::from_sec1_bytes(public_sec1).ok()?;
    let shared = k256::ecdh::diffie_hellman(sk.to_nonzero_scalar(), pk.as_affine());
    Some((*shared.raw_secret_bytes()).into())
}

/// The two keys: one for the keystream, one for the tag. Both need k and the ECDH secret.
pub struct Keys {
    pub enc: [u8; 32],
    pub mac: [u8; 32],
}

pub fn derive_keys(k: &[u8; 32], shared_x: &[u8; 32]) -> Keys {
    let derive = |domain: &[u8]| -> [u8; 32] {
        Sha256::new().chain_update(domain).chain_update(k).chain_update(shared_x).finalize().into()
    };
    Keys { enc: derive(ENC_DOMAIN), mac: derive(MAC_DOMAIN) }
}

pub fn keystream_xor(enc_key: &[u8; 32], data: &mut [u8]) {
    for (i, chunk) in data.chunks_mut(32).enumerate() {
        let block = Sha256::new().chain_update(enc_key).chain_update((i as u32).to_le_bytes()).finalize();
        for (b, s) in chunk.iter_mut().zip(block) {
            *b ^= s;
        }
    }
}

pub const JOURNAL_LEN: usize = 32 + 33 + 33 + 32 + 33 + 32 + INPUT_LEN;

/// Public outputs of the proof, committed as fixed-layout bytes in this order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Journal {
    /// sha256(k): the payment hash of the offer's invoice.
    pub h: [u8; 32],
    /// Ephemeral public key e*G.
    pub e_pub: [u8; 33],
    /// The maintainer public key the input is sealed to.
    pub m_pub: [u8; 33],
    /// sha256 of the challenge file the proof was made for.
    pub challenge_sha256: [u8; 32],
    /// Fiber node pubkey of the seller that must receive the payment.
    pub payee: [u8; 33],
    pub tag: [u8; 32],
    pub ciphertext: [u8; INPUT_LEN],
}

/// HMAC-SHA256(mac_key, H || E || M || challenge_sha256 || payee || C).
pub fn tag(mac_key: &[u8; 32], j: &Journal) -> [u8; 32] {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(mac_key).expect("HMAC takes any key length");
    for part in [&j.h[..], &j.e_pub, &j.m_pub, &j.challenge_sha256, &j.payee, &j.ciphertext] {
        mac.update(part);
    }
    mac.finalize().into_bytes().into()
}

impl Journal {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut v = Vec::with_capacity(JOURNAL_LEN);
        v.extend_from_slice(&self.h);
        v.extend_from_slice(&self.e_pub);
        v.extend_from_slice(&self.m_pub);
        v.extend_from_slice(&self.challenge_sha256);
        v.extend_from_slice(&self.payee);
        v.extend_from_slice(&self.tag);
        v.extend_from_slice(&self.ciphertext);
        v
    }

    pub fn from_bytes(b: &[u8]) -> Option<Journal> {
        if b.len() != JOURNAL_LEN {
            return None;
        }
        Some(Journal {
            h: b[0..32].try_into().ok()?,
            e_pub: b[32..65].try_into().ok()?,
            m_pub: b[65..98].try_into().ok()?,
            challenge_sha256: b[98..130].try_into().ok()?,
            payee: b[130..163].try_into().ok()?,
            tag: b[163..195].try_into().ok()?,
            ciphertext: b[195..].try_into().ok()?,
        })
    }
}

/// Encrypts x to the maintainer and builds the journal. None if M or the payee is not a valid
/// compressed secp256k1 public key, or e is not a valid secret.
pub fn seal(
    x: &[u8; INPUT_LEN],
    k: &[u8; 32],
    e: &[u8; 32],
    m_pub: &[u8; 33],
    challenge_sha256: &[u8; 32],
    payee: &[u8; 33],
) -> Option<Journal> {
    if !is_valid_public_key(m_pub) || !is_valid_public_key(payee) {
        return None;
    }
    let shared = ecdh_x(e, m_pub)?;
    let keys = derive_keys(k, &shared);
    let mut ciphertext = *x;
    keystream_xor(&keys.enc, &mut ciphertext);
    let mut j = Journal {
        h: sha256(k),
        e_pub: public_key(e)?,
        m_pub: *m_pub,
        challenge_sha256: *challenge_sha256,
        payee: *payee,
        tag: [0; 32],
        ciphertext,
    };
    j.tag = tag(&keys.mac, &j);
    Some(j)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenError {
    /// sha256(k) is not H.
    WrongK,
    /// The private key is not a valid secp256k1 secret, or E is not a valid point.
    BadKey,
    /// The private key's public key is not M.
    WrongKey,
    /// The tag does not match: the journal was altered.
    TagMismatch,
}

impl core::fmt::Display for OpenError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(match self {
            OpenError::WrongK => "wrong k: sha256(k) is not the journal's H",
            OpenError::BadKey => "the maintainer private key is not a valid secp256k1 secret",
            OpenError::WrongKey => "wrong maintainer key: its public key is not the journal's M",
            OpenError::TagMismatch => "the integrity tag does not match: the journal was altered",
        })
    }
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.ct_eq(b).into()
}

/// Maintainer side: needs k (from the payment) and the maintainer private key.
pub fn open(j: &Journal, k: &[u8; 32], m_secret: &[u8; 32]) -> Result<[u8; INPUT_LEN], OpenError> {
    let m_pub = public_key(m_secret).ok_or(OpenError::BadKey)?;
    if !ct_eq(&m_pub, &j.m_pub) {
        return Err(OpenError::WrongKey);
    }
    let shared = ecdh_x(m_secret, &j.e_pub).ok_or(OpenError::BadKey)?;
    open_with_shared(j, k, &shared)
}

/// Decrypts with an explicit shared value (used to show that guesses fail). Checks H and the tag.
pub fn open_with_shared(j: &Journal, k: &[u8; 32], shared_x: &[u8; 32]) -> Result<[u8; INPUT_LEN], OpenError> {
    if !ct_eq(&sha256(k), &j.h) {
        return Err(OpenError::WrongK);
    }
    let keys = derive_keys(k, shared_x);
    if !ct_eq(&tag(&keys.mac, j), &j.tag) {
        return Err(OpenError::TagMismatch);
    }
    let mut x = j.ciphertext;
    keystream_xor(&keys.enc, &mut x);
    Ok(x)
}
