//! Proof statement for challenge molecule-117 (RISC Zero guest).
//!
//! Private input: x (1024 bytes), k, e (secp256k1 secret).
//! Public inputs: M (maintainer key), challenge_sha256, payee node key.
//! Journal: H = sha256(k), E = e*G, M, challenge_sha256, payee, tag, C.
//! The guest panics unless the rule is broken by x on the old revision.
use pdcore::{Rule, Verdict, INPUT_LEN};
use risc0_zkvm::guest::env;

fn main() {
    let (x, k, e, m_pub, challenge_sha256, payee): (Vec<u8>, [u8; 32], [u8; 32], Vec<u8>, [u8; 32], Vec<u8>) =
        env::read();
    let x: [u8; INPUT_LEN] = x.try_into().expect("input must be exactly 1024 bytes");
    let m_pub: [u8; 33] = m_pub.try_into().expect("maintainer key must be 33-byte SEC1");
    let payee: [u8; 33] = payee.try_into().expect("payee key must be 33-byte SEC1");
    assert!(pdcore::is_valid_public_key(&payee), "payee is not a valid secp256k1 public key");
    let rule = Rule::from_challenge_id("molecule-117").expect("rule is compiled in");
    if rule.check(&x) == Verdict::Passes {
        panic!("input does not break the rule");
    }
    let journal =
        pdcore::seal(&x, &k, &e, &m_pub, &challenge_sha256, &payee).expect("invalid key material");
    env::commit_slice(&journal.to_bytes());
}