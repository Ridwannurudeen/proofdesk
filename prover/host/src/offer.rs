//! An offer folder: `receipt.bin`, `invoice.txt` (added by the Fiber step), `meta.json`.

use std::path::{Path, PathBuf};

use anyhow::{bail, ensure, Context, Result};
use pdcore::Journal;
use serde::{Deserialize, Serialize};

use crate::challenge::{Loaded, SignedBy};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Meta {
    pub challenge_id: String,
    /// Fiber node pubkey of the seller, compressed secp256k1, hex.
    pub payee: String,
}

pub struct Checked {
    pub dir: PathBuf,
    pub meta: Meta,
    pub challenge: Loaded,
    pub journal: Journal,
    pub signed_by: SignedBy,
}

/// Everything a buyer can check from the offer alone, without the invoice: the challenge
/// file is signed by the maintainer (`expected_maintainer` if given), the receipt verifies
/// against the challenge's image id, and the journal names this exact challenge file, this
/// maintainer key and the payee in `meta.json`.
pub fn check(dir: &Path, challenge_file: Option<&Path>, expected_maintainer: Option<&[u8; 33]>) -> Result<Checked> {
    ensure!(dir.is_dir(), "{} is not an offer folder", dir.display());
    let meta_path = dir.join("meta.json");
    let meta: Meta = serde_json::from_slice(&std::fs::read(&meta_path).with_context(|| format!("reading {}", meta_path.display()))?)
        .context("meta.json")?;
    let payee: [u8; 33] = pdverify::decode_hex_array(&meta.payee, "meta.json payee").map_err(anyhow::Error::msg)?;
    ensure!(pdcore::is_valid_public_key(&payee), "meta.json payee is not a valid compressed secp256k1 key");

    let challenge = match challenge_file {
        Some(p) => Loaded::load(p)?,
        None => Loaded::find(&meta.challenge_id, Some(dir))?,
    };
    ensure!(
        challenge.challenge.id == meta.challenge_id,
        "offer is for challenge {:?}, but the challenge file is {:?}",
        meta.challenge_id,
        challenge.challenge.id
    );
    // First, so a swapped image id or price is caught before anything else is trusted.
    let signed_by = challenge.check_signature(expected_maintainer)?;

    let receipt = std::fs::read(dir.join("receipt.bin")).with_context(|| format!("reading {}/receipt.bin", dir.display()))?;
    let image_id = challenge.image_id()?;
    let journal = pdverify::verify_receipt_bytes(&receipt, &image_id).map_err(anyhow::Error::msg)?;

    if journal.challenge_sha256 != challenge.sha256 {
        bail!(
            "journal names challenge file sha256 {}, but {} hashes to {}",
            hex::encode(journal.challenge_sha256),
            challenge.path.display(),
            hex::encode(challenge.sha256)
        );
    }
    ensure!(
        journal.m_pub == challenge.maintainer_key()?,
        "journal is sealed to maintainer key {}, not the challenge's {}",
        hex::encode(journal.m_pub),
        challenge.challenge.maintainer_pubkey
    );
    ensure!(
        journal.payee == payee,
        "journal payee {} differs from meta.json payee {}",
        hex::encode(journal.payee),
        meta.payee
    );
    Ok(Checked { dir: dir.to_path_buf(), meta, challenge, journal, signed_by })
}
