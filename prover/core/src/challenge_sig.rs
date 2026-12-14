//! Challenge file signatures (SPEC, "Changes after review 3").
//!
//!   message   = "proofdesk/v1/challenge-signature" || sha256(challenge file bytes)
//!   signature = ECDSA secp256k1 with SHA-256 over the message, 64 bytes r || s, low s
//!
//! The maintainer signs `challenges/<id>.json` (challenges/sign.mjs writes `<id>.sig`). A buyer
//! checks it against their own public key, so a server cannot swap the image id, the price or
//! anything else in the file. Verification is k256's ECDSA (no curve code here).

use alloc::vec::Vec;
use k256::ecdsa::{signature::Verifier, Signature, VerifyingKey};

pub const SIG_DOMAIN: &[u8] = b"proofdesk/v1/challenge-signature";

/// The signed message for a challenge file.
pub fn challenge_signing_message(file: &[u8]) -> Vec<u8> {
    let mut m = Vec::with_capacity(SIG_DOMAIN.len() + 32);
    m.extend_from_slice(SIG_DOMAIN);
    m.extend_from_slice(&crate::sha256(file));
    m
}

/// True if `sig` (r || s, low s) is the maintainer `pubkey`'s signature on this exact file.
pub fn verify_challenge_signature(file: &[u8], sig: &[u8; 64], pubkey: &[u8; 33]) -> bool {
    if !crate::is_valid_public_key(pubkey) {
        return false;
    }
    let (Ok(vk), Ok(sig)) = (VerifyingKey::from_sec1_bytes(pubkey), Signature::from_slice(sig)) else {
        return false;
    };
    vk.verify(&challenge_signing_message(file), &sig).is_ok()
}
