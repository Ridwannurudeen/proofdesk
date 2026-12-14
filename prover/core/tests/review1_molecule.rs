//! Review 1, finding 9 (molecule): non-zero padding and overflow-safe bounds.

use pdcore::{molecule_rule, Rule, Verdict};

const MOL_BAD: [u8; 16] = [16, 0, 0, 0, 12, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0];

#[test]
fn non_zero_padding_is_malformed() {
    let mut x = molecule_rule::make_input(&MOL_BAD).unwrap();
    assert_eq!(Rule::Molecule.check(&x), Verdict::Fails);
    x[1000] = 1;
    assert_eq!(molecule_rule::split_input(&x), None);
    assert_eq!(Rule::Molecule.check(&x), Verdict::Passes);
}

#[test]
fn bounds_check_does_not_overflow() {
    assert!(molecule_rule::item_in_bounds(12, 4, 16));
    assert!(!molecule_rule::item_in_bounds(12, 88, 16));
    // offset + size wraps around on a 32-bit usize (rv32 guest, wasm32) or 64-bit host alike.
    assert!(!molecule_rule::item_in_bounds(usize::MAX, 2, 16));
    assert!(!molecule_rule::item_in_bounds(2, usize::MAX, 16));
}

#[test]
fn proved_check_is_the_lazy_reader_trace() {
    // Review 3 removed the standard reader altogether (see review3.rs); the proved check and
    // replay are the same trace.
    let x = molecule_rule::make_input(&MOL_BAD).unwrap();
    assert_eq!(molecule_rule::old::trace(&MOL_BAD).verdict, Verdict::Fails);
    assert_eq!(Rule::Molecule.check(&x), Verdict::Fails);
}
