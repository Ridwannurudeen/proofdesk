//! Proving: runs the guest for the challenge's rule and writes the offer folder.

use std::{path::Path, time::Instant};

use anyhow::{bail, ensure, Context, Result};
use methods::{GUEST_CHRONO_ELF, GUEST_CHRONO_ID, GUEST_MOLECULE_ELF, GUEST_MOLECULE_ID};
use pdcore::{Rule, Verdict};
use rand::{rngs::OsRng, RngCore};
use risc0_zkvm::{default_prover, Digest, ExecutorEnv, InnerReceipt, ProverOpts};

use crate::{challenge::Loaded, offer::Meta};

pub fn guest(rule: Rule) -> (&'static [u8], Digest) {
    match rule {
        Rule::Chrono => (GUEST_CHRONO_ELF, Digest::from(GUEST_CHRONO_ID)),
        Rule::Molecule => (GUEST_MOLECULE_ELF, Digest::from(GUEST_MOLECULE_ID)),
    }
}

pub fn random_secret() -> [u8; 32] {
    loop {
        let mut s = [0u8; 32];
        OsRng.fill_bytes(&mut s);
        if pdcore::public_key(&s).is_some() {
            return s;
        }
    }
}

pub struct Opts<'a> {
    pub challenge_file: &'a Path,
    pub input_file: &'a Path,
    pub payee_hex: &'a str,
    pub out: &'a Path,
    /// Where k is written: outside `out`.
    pub secret_out: &'a Path,
    pub po2: u32,
    /// Researcher's fnn RPC URL. When set, the invoice is created and saved as invoice.txt.
    pub fiber_rpc: Option<&'a str>,
    pub invoice_expiry_secs: u64,
}

pub fn run(o: Opts) -> Result<()> {
    let Opts { challenge_file, input_file, payee_hex, out, secret_out, po2, fiber_rpc, invoice_expiry_secs } = o;
    let secret_out = crate::secrets::check_secret_dir(out, secret_out)?;
    for v in ["BONSAI_API_KEY", "BONSAI_API_URL", "RISC0_DEV_MODE"] {
        ensure!(std::env::var(v).is_err(), "{v} is set; unset it (local proving only)");
    }
    let challenge = Loaded::load(challenge_file)?;
    let rule = challenge.rule()?;
    let payee: [u8; 33] = pdverify::decode_hex_array(payee_hex, "--payee").map_err(anyhow::Error::msg)?;
    ensure!(pdcore::is_valid_public_key(&payee), "--payee is not a valid compressed secp256k1 public key");
    let m_pub = challenge.maintainer_key()?;
    // Proving for an unsigned or altered challenge would make an offer no buyer accepts.
    challenge.check_signature(None)?;
    challenge.check_not_expired()?;

    let (elf, built_id) = guest(rule);
    ensure!(
        challenge.image_id()? == built_id,
        "challenge image_id is {}, but this build's guest is {}",
        challenge.challenge.image_id,
        hex::encode(built_id.as_bytes())
    );

    let x = pdverify::encode_input(&challenge.challenge.id, &std::fs::read(input_file).with_context(|| format!("reading {}", input_file.display()))?)
        .map_err(anyhow::Error::msg)?;
    if rule.check(&x) != Verdict::Fails {
        bail!("this input does not break the rule on the old revision, so it cannot be proved");
    }

    let k = random_secret();
    let e = random_secret();
    let env = ExecutorEnv::builder()
        .write(&(x.to_vec(), k, e, m_pub.to_vec(), challenge.sha256, payee.to_vec()))?
        .segment_limit_po2(po2)
        .build()?;

    let prover = default_prover();
    eprintln!("proving with {} (po2 {po2})", prover.get_name());
    let t = Instant::now();
    let info = prover
        .prove_with_opts(env, elf, &ProverOpts::succinct())
        .context("proving failed")?;
    eprintln!("proved in {:.1}s, {} user cycles", t.elapsed().as_secs_f64(), info.stats.user_cycles);
    let receipt = info.receipt;
    ensure!(matches!(receipt.inner, InnerReceipt::Succinct(_)), "prover did not return a succinct receipt");
    let bytes = bincode::serialize(&receipt)?;

    // Check what we are about to publish exactly as a buyer would.
    let journal = pdverify::verify_receipt_bytes(&bytes, &built_id).map_err(anyhow::Error::msg)?;
    ensure!(journal.h == pdcore::sha256(&k), "journal H is not sha256(k)");
    ensure!(journal.challenge_sha256 == challenge.sha256 && journal.m_pub == m_pub && journal.payee == payee, "journal does not match the inputs");

    let offer_id = format!("{}-{}", challenge.challenge.id, hex::encode(&journal.h[..8]));
    let dir = out.join(&offer_id);
    ensure!(!dir.exists(), "{} already exists", dir.display());

    // k opens the report once paid. It goes to the secrets directory, never under the offers,
    // and is written first so a published offer always has its k.
    let k_path = secret_out.join(format!("{offer_id}.k.hex"));
    crate::secrets::write_new_secret(&k_path, hex::encode(k).as_bytes())?;

    // Assemble the offer in a hidden staging folder and rename it into place when complete,
    // so a server reading `out` never sees half an offer.
    let staging = out.join(format!(".staging-{offer_id}"));
    std::fs::create_dir_all(&staging)?;
    std::fs::write(staging.join("receipt.bin"), &bytes)?;
    let meta = Meta { challenge_id: challenge.challenge.id.clone(), payee: hex::encode(payee) };
    std::fs::write(staging.join("meta.json"), serde_json::to_vec_pretty(&meta)?)?;
    if let Some(url) = fiber_rpc {
        let desc = format!("proofdesk {offer_id}");
        let invoice = crate::fiber::new_invoice(
            url,
            &crate::fiber::InvoiceRequest {
                k: &k,
                amount_shannons: challenge.challenge.price_shannons,
                expiry_secs: invoice_expiry_secs,
                description: &desc,
                payee_hex: &hex::encode(payee),
            },
        )
            .with_context(|| format!("creating the invoice (k is saved in {}, the proof in {})", k_path.display(), staging.display()))?;
        std::fs::write(staging.join("invoice.txt"), format!("{invoice}\n"))?;
    }
    std::fs::rename(&staging, &dir)?;

    println!("offer:         {}", dir.display());
    println!("offer id:      {offer_id}");
    println!("H (payment hash for the invoice): {}", hex::encode(journal.h));
    println!("k (invoice preimage) written to:   {}", k_path.display());
    if fiber_rpc.is_some() {
        println!(
            "invoice:       {}/invoice.txt ({} shannons, expires in {invoice_expiry_secs} s)",
            dir.display(),
            challenge.challenge.price_shannons
        );
    } else {
        println!(
            "next: create the invoice on the payee node with payment_preimage = k, hash_algorithm sha256, amount {} shannons, and save it as {}/invoice.txt",
            challenge.challenge.price_shannons,
            dir.display()
        );
    }
    Ok(())
}
pub fn print_image_ids() {
    for (id, rule) in [("chrono-1705", Rule::Chrono), ("molecule-117", Rule::Molecule)] {
        println!("{id} {}", hex::encode(guest(rule).1.as_bytes()));
    }
}
