//! `proofdesk`: the researcher's prover and the maintainer's offline verifier.

mod challenge;
#[cfg(feature = "prove")]
mod fiber;
mod offer;
#[cfg(feature = "prove")]
mod prove;
mod secrets;

use std::path::PathBuf;

use anyhow::{bail, ensure, Context, Result};
use clap::{Parser, Subcommand};
use pdcore::{Verdict, Which};

#[derive(Parser)]
#[command(name = "proofdesk", about = "Prove that an input breaks a published rule, without revealing it.")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Prove that INPUT breaks the challenge's rule on the old revision; writes an offer folder.
    Prove {
        #[arg(long)]
        challenge: PathBuf,
        /// Input file: JSON, see prover/README.md.
        #[arg(long)]
        input: PathBuf,
        /// Fiber node pubkey (compressed secp256k1, hex) that must receive the payment.
        #[arg(long)]
        payee: String,
        /// Offers directory: receives <offer-id>/ (receipt.bin, meta.json, invoice.txt).
        #[arg(long)]
        out: PathBuf,
        /// Secrets directory, outside --out: receives <offer-id>.k.hex.
        #[arg(long)]
        secret_out: PathBuf,
        /// Segment size. 19 fits an 8 GB GPU.
        #[arg(long, default_value_t = 19)]
        po2: u32,
        /// The researcher's fnn JSON-RPC URL; creates invoice.txt with payment_preimage = k.
        #[arg(long)]
        fiber_rpc: Option<String>,
        /// Invoice expiry in seconds. Unpaid offers are reused, so this is long.
        #[arg(long, default_value_t = 30 * 24 * 3600)]
        invoice_expiry_secs: u64,
    },
    /// Check an offer: challenge signature, receipt, image id, challenge hash, maintainer key and payee.
    Verify {
        offer: PathBuf,
        /// Challenge file. Default: challenges/<id>.json of the repository.
        #[arg(long)]
        challenge: Option<PathBuf>,
        /// Your maintainer public key (hex): the challenge must name it and be signed by it.
        /// Without it, the signature is checked against the key named in the file.
        #[arg(long)]
        maintainer_pubkey: Option<String>,
    },
    /// Decrypt an offer with k (from the payment) and the maintainer's key file, then replay it.
    Open {
        offer: PathBuf,
        /// File holding k (64 hex characters), or - to read it from stdin.
        k_file: String,
        /// File that holds the maintainer private key as hex.
        maintainer_key_file: PathBuf,
        #[arg(long)]
        challenge: Option<PathBuf>,
    },
    /// Write a new random secp256k1 key (hex) to FILE and print only its public key.
    Keygen { file: PathBuf },
    /// Print the image id of each guest built into this binary.
    ImageIds,
}

fn main() -> Result<()> {
    match Cli::parse().cmd {
        Cmd::Prove { challenge, input, payee, out, secret_out, po2, fiber_rpc, invoice_expiry_secs } => {
            prove_cmd(&challenge, &input, &payee, &out, &secret_out, po2, fiber_rpc.as_deref(), invoice_expiry_secs)
        }
        Cmd::Verify { offer, challenge, maintainer_pubkey } => verify_cmd(&offer, challenge.as_deref(), maintainer_pubkey.as_deref()),
        Cmd::Open { offer, k_file, maintainer_key_file, challenge } => {
            open_cmd(&offer, &k_file, &maintainer_key_file, challenge.as_deref())
        }
        Cmd::Keygen { file } => keygen_cmd(&file),
        Cmd::ImageIds => image_ids_cmd(),
    }
}

#[cfg(feature = "prove")]
#[allow(clippy::too_many_arguments)]
fn prove_cmd(
    challenge_file: &std::path::Path,
    input_file: &std::path::Path,
    payee_hex: &str,
    out: &std::path::Path,
    secret_out: &std::path::Path,
    po2: u32,
    fiber_rpc: Option<&str>,
    invoice_expiry_secs: u64,
) -> Result<()> {
    prove::run(prove::Opts { challenge_file, input_file, payee_hex, out, secret_out, po2, fiber_rpc, invoice_expiry_secs })
}

#[cfg(not(feature = "prove"))]
#[allow(clippy::too_many_arguments)]
fn prove_cmd(
    _: &std::path::Path,
    _: &std::path::Path,
    _: &str,
    _: &std::path::Path,
    _: &std::path::Path,
    _: u32,
    _: Option<&str>,
    _: u64,
) -> Result<()> {
    bail!("this binary was built without the `prove` feature (verify-only build); rebuild with default features")
}

#[cfg(feature = "prove")]
fn image_ids_cmd() -> Result<()> {
    prove::print_image_ids();
    Ok(())
}

#[cfg(not(feature = "prove"))]
fn image_ids_cmd() -> Result<()> {
    bail!("this binary was built without the `prove` feature (verify-only build)")
}

fn print_checked(c: &offer::Checked) {
    let j = &c.journal;
    println!("offer {}", c.dir.display());
    println!("  challenge        {} ({})", c.challenge.challenge.id, c.challenge.challenge.title);
    match c.signed_by {
        challenge::SignedBy::Expected(k) => println!("  signature        valid, by your key {}", hex::encode(k)),
        challenge::SignedBy::FileKey(k) => println!(
            "  signature        valid, by the key the file names {} (pass --maintainer-pubkey to pin your own)",
            hex::encode(k)
        ),
    }
    println!("  image id         {}  (receipt verifies against it)", c.challenge.challenge.image_id);
    if let Some(e) = &c.challenge.challenge.expires_at {
        println!("  expires at       {e}");
    }
    println!("  challenge sha256 {}  (matches {})", hex::encode(j.challenge_sha256), c.challenge.path.display());
    println!("  H                {}", hex::encode(j.h));
    println!("  E                {}", hex::encode(j.e_pub));
    println!("  M                {}  (maintainer key of the challenge)", hex::encode(j.m_pub));
    println!("  payee            {}  (matches meta.json of {})", hex::encode(j.payee), c.meta.challenge_id);
    println!("  tag              {}", hex::encode(j.tag));
    println!("  ciphertext       {} bytes", j.ciphertext.len());
}

fn verify_cmd(offer_dir: &std::path::Path, challenge: Option<&std::path::Path>, maintainer_pubkey: Option<&str>) -> Result<()> {
    let expected = match maintainer_pubkey {
        Some(h) => {
            let k: [u8; 33] = pdverify::decode_hex_array(h.trim().trim_start_matches("0x"), "--maintainer-pubkey").map_err(anyhow::Error::msg)?;
            ensure!(pdcore::is_valid_public_key(&k), "--maintainer-pubkey is not a valid compressed secp256k1 key");
            Some(k)
        }
        None => None,
    };
    let c = offer::check(offer_dir, challenge, expected.as_ref())?;
    print_checked(&c);
    // Buying is refused once a challenge has expired; `open` after a purchase still works.
    c.challenge.check_not_expired()?;
    println!("VERIFIED: a hidden {}-byte input breaks the rule of {} on revision {}.", pdcore::INPUT_LEN, c.challenge.challenge.id, c.challenge.challenge.old_rev);
    println!("          The invoice must have payment hash H and be payable to the payee above.");
    Ok(())
}


fn open_cmd(
    offer_dir: &std::path::Path,
    k_file: &str,
    key_file: &std::path::Path,
    challenge: Option<&std::path::Path>,
) -> Result<()> {
    ensure!(!(k_file == "-" && key_file.to_str() == Some("-")), "read k or the key from stdin, not both");
    let k = secrets::read_hex32(k_file, "k")?;
    let key = secrets::read_hex32(key_file.to_str().context("key file path is not UTF-8")?, "maintainer key file")?;
    // The challenge must be signed by the key that will open the report.
    let own = pdcore::public_key(&key).context("the maintainer key file is not a valid secp256k1 secret")?;
    let c = offer::check(offer_dir, challenge, Some(&own))?;
    let x = pdcore::open(&c.journal, &k, &key).map_err(|e| anyhow::anyhow!("{e}"))?;
    let rule = c.challenge.rule()?;
    println!("opened: input x ({} bytes) = {}", x.len(), hex::encode(x));
    let old = rule.replay(&x, Which::Old).map_err(anyhow::Error::msg)?;
    let fixed = rule.replay(&x, Which::Fixed).map_err(anyhow::Error::msg)?;
    println!("old   {}: {} - {}", c.challenge.challenge.old_rev, old.verdict.as_str(), old.detail);
    println!("fixed:            {} - {}", fixed.verdict.as_str(), fixed.detail);
    ensure!(old.verdict == Verdict::Fails, "replay on the old revision does not break the rule");
    if fixed.verdict != Verdict::Passes {
        bail!("the fixed revision also breaks the rule on this input");
    }
    println!("RESULT: the old revision breaks the rule, the fixed revision keeps it.");
    Ok(())
}

fn keygen_cmd(file: &std::path::Path) -> Result<()> {
    let secret = loop {
        let mut s = [0u8; 32];
        rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut s);
        if pdcore::public_key(&s).is_some() {
            break s;
        }
    };
    secrets::write_new_secret(file, hex::encode(secret).as_bytes())?;
    println!("{}", hex::encode(pdcore::public_key(&secret).context("bad key")?));
    Ok(())
}
