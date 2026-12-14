//! The functions the browser calls (docs/SPEC.md, "WASM interface", "Changes after review 3"
//! and "Version 2").

use pdcore::{Journal, Which, INPUT_LEN};
use pdverify::{decode_hex_array, encode_hex};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

/// The journal as hex strings, the shape `verify_receipt` returns and `open_report` takes.
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct JournalJson {
    #[serde(rename = "H")]
    pub h: String,
    #[serde(rename = "E")]
    pub e: String,
    #[serde(rename = "M")]
    pub m: String,
    pub challenge_sha256: String,
    pub payee: String,
    pub tag: String,
    #[serde(rename = "C")]
    pub c: String,
}

impl From<&Journal> for JournalJson {
    fn from(j: &Journal) -> Self {
        JournalJson {
            h: encode_hex(&j.h),
            e: encode_hex(&j.e_pub),
            m: encode_hex(&j.m_pub),
            challenge_sha256: encode_hex(&j.challenge_sha256),
            payee: encode_hex(&j.payee),
            tag: encode_hex(&j.tag),
            c: encode_hex(&j.ciphertext),
        }
    }
}

impl JournalJson {
    pub fn to_journal(&self) -> Result<Journal, String> {
        let j = self;
        let strip = |s: &str| s.trim().trim_start_matches("0x").to_string();
        Ok(Journal {
            h: decode_hex_array(&strip(&j.h), "H")?,
            e_pub: decode_hex_array(&strip(&j.e), "E")?,
            m_pub: decode_hex_array(&strip(&j.m), "M")?,
            challenge_sha256: decode_hex_array(&strip(&j.challenge_sha256), "challenge_sha256")?,
            payee: decode_hex_array(&strip(&j.payee), "payee")?,
            tag: decode_hex_array(&strip(&j.tag), "tag")?,
            ciphertext: decode_hex_array::<INPUT_LEN>(&strip(&j.c), "C")?,
        })
    }
}

#[derive(Serialize)]
struct ReplayJson<'a> {
    verdict: &'a str,
    detail: String,
}

/// Native-testable core of `verify_receipt`.
pub fn verify_receipt_impl(receipt: &[u8], image_id_hex: &str) -> Result<String, String> {
    let id = pdverify::parse_image_id(image_id_hex.trim().trim_start_matches("0x"))?;
    let journal = pdverify::verify_receipt_bytes(receipt, &id)?;
    serde_json::to_string(&JournalJson::from(&journal)).map_err(|e| e.to_string())
}

/// Native-testable core of `open_report`.
pub fn open_report_impl(journal_json: &str, k_hex: &str, maintainer_privkey_hex: &str) -> Result<Vec<u8>, String> {
    let jj: JournalJson = serde_json::from_str(journal_json).map_err(|e| format!("journal JSON: {e}"))?;
    let journal = jj.to_journal()?;
    let k: [u8; 32] = decode_hex_array(k_hex.trim().trim_start_matches("0x"), "k")?;
    let key: [u8; 32] = decode_hex_array(maintainer_privkey_hex.trim().trim_start_matches("0x"), "maintainer private key")?;
    pdcore::open(&journal, &k, &key).map(|x| x.to_vec()).map_err(|e| e.to_string())
}

/// Native-testable core of `replay`.
pub fn replay_impl(challenge_id: &str, x: &[u8], which: &str) -> Result<String, String> {
    let rule = pdverify::rule_for_id(challenge_id).ok_or_else(|| format!("unknown challenge {challenge_id:?}"))?;
    let which = Which::parse(which).ok_or_else(|| format!("which must be \"old\" or \"fixed\", got {which:?}"))?;
    let r = rule.replay(x, which)?;
    serde_json::to_string(&ReplayJson { verdict: r.verdict.as_str(), detail: r.detail }).map_err(|e| e.to_string())
}

/// Native-testable core of `verify_challenge_signature`.
pub fn verify_challenge_signature_impl(challenge: &[u8], signature_hex: &str, pubkey_hex: &str) -> Result<bool, String> {
    let sig: [u8; 64] = decode_hex_array(signature_hex.trim().trim_start_matches("0x"), "signature")?;
    let pubkey: [u8; 33] = decode_hex_array(pubkey_hex.trim().trim_start_matches("0x"), "public key")?;
    Ok(pdcore::verify_challenge_signature(challenge, &sig, &pubkey))
}

/// Checks the maintainer's signature on the exact challenge file bytes (SPEC, "Changes after
/// review 3"). Returns false for a wrong signature or key; throws on malformed hex.
#[wasm_bindgen]
pub fn verify_challenge_signature(challenge: &[u8], signature_hex: &str, pubkey_hex: &str) -> Result<bool, JsError> {
    verify_challenge_signature_impl(challenge, signature_hex, pubkey_hex).map_err(|e| JsError::new(&e))
}

/// Verifies a bincode-serialized succinct receipt against the challenge's image id.
/// Returns the journal as JSON {H, E, M, challenge_sha256, payee, tag, C} in hex. Throws on failure.
#[wasm_bindgen]
pub fn verify_receipt(receipt: &[u8], image_id_hex: &str) -> Result<String, JsError> {
    verify_receipt_impl(receipt, image_id_hex).map_err(|e| JsError::new(&e))
}

/// Decrypts the sealed input x with k (the payment preimage) and the maintainer private key.
/// Throws on wrong k, wrong key or bad tag.
#[wasm_bindgen]
pub fn open_report(journal_json: &str, k_hex: &str, maintainer_privkey_hex: &str) -> Result<Vec<u8>, JsError> {
    open_report_impl(journal_json, k_hex, maintainer_privkey_hex).map_err(|e| JsError::new(&e))
}

/// Replays the challenge's rule on x against the "old" or "fixed" revision.
/// Returns JSON {verdict: "fails" | "passes", detail}.
#[wasm_bindgen]
pub fn replay(challenge_id: &str, x: &[u8], which: &str) -> Result<String, JsError> {
    replay_impl(challenge_id, x, which).map_err(|e| JsError::new(&e))
}

fn privkey(hex: &str) -> Result<[u8; 32], String> {
    decode_hex_array(hex.trim().trim_start_matches("0x"), "private key")
}

/// Native-testable core of `maintainer_public_key`.
pub fn maintainer_public_key_impl(privkey_hex: &str) -> Result<String, String> {
    Ok(encode_hex(&pdverify::maintainer_public_key(&privkey(privkey_hex)?)?))
}

/// Native-testable core of `sign_challenge`.
pub fn sign_challenge_impl(challenge: &[u8], privkey_hex: &str) -> Result<String, String> {
    Ok(encode_hex(&pdverify::sign_challenge(challenge, &privkey(privkey_hex)?)?))
}

/// Native-testable core of `encode_input`.
pub fn encode_input_impl(program: &str, input_json: &str) -> Result<Vec<u8>, String> {
    pdverify::encode_input(program, input_json.as_bytes()).map(|x| x.to_vec())
}

/// Compressed public key (66 hex) of a maintainer private key (64 hex). Throws on an invalid key.
#[wasm_bindgen]
pub fn maintainer_public_key(privkey_hex: &str) -> Result<String, JsError> {
    maintainer_public_key_impl(privkey_hex).map_err(|e| JsError::new(&e))
}

/// Signs the exact challenge file bytes, same scheme as challenges/sign.mjs. Returns 128 hex.
#[wasm_bindgen]
pub fn sign_challenge(challenge: &[u8], privkey_hex: &str) -> Result<String, JsError> {
    sign_challenge_impl(challenge, privkey_hex).map_err(|e| JsError::new(&e))
}

/// The 1024-byte input x the CLI builds from the same JSON (program or challenge id).
#[wasm_bindgen]
pub fn encode_input(program: &str, input_json: &str) -> Result<Vec<u8>, JsError> {
    encode_input_impl(program, input_json).map_err(|e| JsError::new(&e))
}
