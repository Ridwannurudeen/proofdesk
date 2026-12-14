//! Review 1, finding 6 (verifier): receipt size cap before decoding, bounded allocation while
//! decoding, and dev mode disabled.

use risc0_zkvm::Digest;

fn id() -> Digest {
    Digest::from([1u32; 8])
}

#[test]
fn oversized_receipt_is_refused_before_decoding() {
    let big = vec![0u8; pdverify::MAX_RECEIPT_BYTES + 1];
    let err = pdverify::verify_receipt_bytes(&big, &id()).unwrap_err();
    assert!(err.contains("too large"), "{err}");
}

#[test]
fn huge_length_prefix_is_an_error_not_an_allocation() {
    // Bincode fixint: every Vec starts with a u64 length. Claim 2^62 bytes in a 64-byte buffer.
    let mut b = vec![0xffu8; 8];
    b[7] = 0x3f;
    b.extend_from_slice(&[0u8; 56]);
    let err = pdverify::verify_receipt_bytes(&b, &id()).unwrap_err();
    assert!(err.contains("does not decode"), "{err}");
}

#[test]
fn trailing_bytes_are_refused() {
    let err = pdverify::decode_receipt(&[0u8; 2]).unwrap_err();
    assert!(err.contains("does not decode"), "{err}");
}

#[test]
#[should_panic(expected = "dev mode has been disabled by feature flag")]
fn dev_mode_is_compiled_out() {
    // With risc0-zkvm's `disable-dev-mode` feature, turning dev mode on is refused.
    let _ = risc0_zkvm::VerifierContext::default().with_dev_mode(true);
}
