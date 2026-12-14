//! Challenge files: `challenges/<id>.json`.

use std::path::{Path, PathBuf};

use anyhow::{bail, ensure, Context, Result};
use pdcore::Rule;
use serde::Deserialize;
use sha2::{Digest as _, Sha256};

/// Fields the CLI does not read are kept because they are part of the published file.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct Challenge {
    pub id: String,
    pub title: String,
    pub repo: String,
    pub old_rev: String,
    pub rule: String,
    /// 32-byte RISC Zero image id of the guest, hex.
    pub image_id: String,
    pub price_shannons: u64,
    pub network: String,
    /// Compressed secp256k1 public key, hex.
    pub maintainer_pubkey: String,
    /// Visitor challenges only (SPEC, "Version 2"): ISO 8601 UTC expiry.
    #[serde(default)]
    pub expires_at: Option<String>,
}

/// A challenge file together with the hash of its exact bytes and its signature.
#[derive(Debug, Clone)]
pub struct Loaded {
    pub challenge: Challenge,
    /// sha256 of the file bytes: `challenge_sha256` in the journal.
    pub sha256: [u8; 32],
    pub path: PathBuf,
    /// The exact file bytes (what the signature covers).
    pub bytes: Vec<u8>,
    /// `<id>.sig` next to the file: the maintainer's signature, if present.
    pub signature: Option<[u8; 64]>,
}

/// Which key a challenge signature was checked against.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignedBy {
    /// The key the caller expects (--maintainer-pubkey, or the key of the private key file).
    Expected([u8; 33]),
    /// Only the key named inside the file: proves the file is unchanged since that key signed it.
    FileKey([u8; 33]),
}

impl Loaded {
    pub fn load(path: &Path) -> Result<Loaded> {
        let bytes = std::fs::read(path).with_context(|| format!("reading challenge {}", path.display()))?;
        let challenge: Challenge =
            serde_json::from_slice(&bytes).with_context(|| format!("parsing challenge {}", path.display()))?;
        ensure!(challenge.network == "testnet", "challenge network must be \"testnet\", got {:?}", challenge.network);
        // A stock challenge lives at challenges/<id>.json. A visitor challenge may be passed by any
        // path (the signature is then <path minus .json>.sig); its id is the one inside the signed file.
        let visitor = pdverify::is_visitor_id(&challenge.id);
        ensure!(
            visitor || path.file_stem().and_then(|s| s.to_str()) == Some(challenge.id.as_str()),
            "challenge file name must be <id>.json, id is {:?}",
            challenge.id
        );
        match (&challenge.expires_at, visitor) {
            (Some(e), _) => {
                pdverify::parse_utc(e).with_context(|| format!("expires_at {e:?} is not an ISO 8601 UTC time"))?;
            }
            (None, true) => bail!("visitor challenge {:?} has no expires_at", challenge.id),
            (None, false) => {}
        }
        let sig_path = path.with_extension("sig");
        let signature = if sig_path.is_file() {
            let text = std::fs::read_to_string(&sig_path).with_context(|| format!("reading {}", sig_path.display()))?;
            Some(pdverify::decode_hex_array::<64>(&text, "challenge signature").map_err(anyhow::Error::msg)?)
        } else {
            None
        };
        let l = Loaded { sha256: Sha256::digest(&bytes).into(), challenge, path: path.to_path_buf(), bytes, signature };
        l.maintainer_key()?;
        l.image_id()?;
        l.rule()?;
        Ok(l)
    }

    /// Finds `<id>.json` next to the repo root: first relative to the offer folder
    /// (`offers/<offer>/../../challenges`), then the source tree, then `./challenges`.
    pub fn find(id: &str, offer_dir: Option<&Path>) -> Result<Loaded> {
        ensure!(
            !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
            "unsafe challenge id {id:?}"
        );
        let mut dirs = Vec::new();
        if let Some(o) = offer_dir {
            if let Ok(o) = o.canonicalize() {
                if let Some(root) = o.parent().and_then(|p| p.parent()) {
                    dirs.push(root.join("challenges"));
                }
            }
        }
        dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../challenges"));
        dirs.push(PathBuf::from("challenges"));
        for d in &dirs {
            let p = d.join(format!("{id}.json"));
            if p.is_file() {
                return Loaded::load(&p);
            }
        }
        bail!("challenge {id}.json not found (pass --challenge <file>)")
    }

    pub fn rule(&self) -> Result<Rule> {
        pdverify::rule_for_id(&self.challenge.id).with_context(|| format!("unknown challenge id {:?}", self.challenge.id))
    }

    /// Refuses a challenge whose expires_at has passed (a buyer check; also checked before proving).
    pub fn check_not_expired(&self) -> Result<()> {
        if let Some(e) = &self.challenge.expires_at {
            let at = pdverify::parse_utc(e).context("expires_at")?;
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs() as i64;
            ensure!(now < at, "the challenge expired at {e}");
        }
        Ok(())
    }

    pub fn image_id(&self) -> Result<pdverify::Digest> {
        pdverify::parse_image_id(&self.challenge.image_id).map_err(anyhow::Error::msg)
    }

    /// Checks the maintainer's signature on the file. With `expected`, the file must name that
    /// key and be signed by it; without, it must be signed by the key it names.
    pub fn check_signature(&self, expected: Option<&[u8; 33]>) -> Result<SignedBy> {
        let file_key = self.maintainer_key()?;
        if let Some(e) = expected {
            ensure!(
                &file_key == e,
                "the challenge names maintainer key {}, not the expected {}",
                hex::encode(file_key),
                hex::encode(e)
            );
        }
        let sig = self.signature.with_context(|| {
            format!("the challenge is not signed: {} is missing", self.path.with_extension("sig").display())
        })?;
        ensure!(
            pdcore::verify_challenge_signature(&self.bytes, &sig, &file_key),
            "the challenge signature does not verify: {} was changed or signed by another key",
            self.path.display()
        );
        Ok(match expected {
            Some(e) => SignedBy::Expected(*e),
            None => SignedBy::FileKey(file_key),
        })
    }

    pub fn maintainer_key(&self) -> Result<[u8; 33]> {
        let k: [u8; 33] =
            pdverify::decode_hex_array(&self.challenge.maintainer_pubkey, "maintainer_pubkey").map_err(anyhow::Error::msg)?;
        ensure!(pdcore::is_valid_public_key(&k), "maintainer_pubkey is not a valid compressed secp256k1 key");
        Ok(k)
    }
}
