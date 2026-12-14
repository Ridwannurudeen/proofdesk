//! Verifies a published offer receipt. Used by the host CLI and by `verify-wasm`.

pub mod program;
pub use program::*;

use bincode::Options;
use pdcore::Journal;
use risc0_zkvm::{InnerReceipt, Receipt};
pub use risc0_zkvm::Digest;

/// Largest receipt accepted. A succinct receipt is about 230 KB; anything far above that is
/// refused before decoding, and decoding itself may not allocate more than this.
pub const MAX_RECEIPT_BYTES: usize = 1024 * 1024;

/// Parses a 32-byte image id from 64 hex characters.
pub fn parse_image_id(hex_str: &str) -> Result<Digest, String> {
    let bytes = decode_hex(hex_str.trim())?;
    Digest::try_from(bytes.as_slice()).map_err(|_| format!("image id must be 32 bytes, got {}", bytes.len()))
}

/// Decodes a receipt written by `bincode::serialize` (fixed-width integers), with a size cap.
pub fn decode_receipt(receipt: &[u8]) -> Result<Receipt, String> {
    if receipt.len() > MAX_RECEIPT_BYTES {
        return Err(format!("receipt is too large: {} bytes, the limit is {MAX_RECEIPT_BYTES}", receipt.len()));
    }
    bincode::DefaultOptions::new()
        .with_fixint_encoding()
        .with_little_endian()
        .reject_trailing_bytes()
        .with_limit(MAX_RECEIPT_BYTES as u64)
        .deserialize(receipt)
        .map_err(|e| format!("receipt does not decode: {e}"))
}

/// Verifies a bincode-serialized receipt against an image id and returns its journal.
///
/// Only succinct receipts are accepted: composite receipts leak the run length and
/// fake (dev mode) receipts prove nothing.
pub fn verify_receipt_bytes(receipt: &[u8], image_id: &Digest) -> Result<Journal, String> {
    let receipt = decode_receipt(receipt)?;
    match receipt.inner {
        InnerReceipt::Succinct(_) => {}
        InnerReceipt::Fake(_) => return Err("fake receipt (dev mode) rejected".into()),
        _ => return Err("only succinct receipts are accepted".into()),
    }
    receipt.verify(*image_id).map_err(|e| format!("receipt does not verify against the image id: {e}"))?;
    Journal::from_bytes(&receipt.journal.bytes)
        .ok_or_else(|| format!("journal has {} bytes, expected {}", receipt.journal.bytes.len(), pdcore::JOURNAL_LEN))
}

pub fn decode_hex(s: &str) -> Result<Vec<u8>, String> {
    if s.len() % 2 != 0 {
        return Err("hex string has an odd length".into());
    }
    s.as_bytes()
        .chunks(2)
        .map(|p| {
            let hi = (p[0] as char).to_digit(16);
            let lo = (p[1] as char).to_digit(16);
            match (hi, lo) {
                (Some(h), Some(l)) => Ok((h * 16 + l) as u8),
                _ => Err("not a hex string".to_string()),
            }
        })
        .collect()
}

pub fn encode_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn decode_hex_array<const N: usize>(s: &str, what: &str) -> Result<[u8; N], String> {
    let v = decode_hex(s.trim()).map_err(|e| format!("{what}: {e}"))?;
    v.try_into().map_err(|v: Vec<u8>| format!("{what}: expected {N} bytes, got {}", v.len()))
}
