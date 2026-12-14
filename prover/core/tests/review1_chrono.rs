//! Review 1, finding 5: the chrono rule's scope is each date or time field at most once and at
//! most one fractional specifier. Without that, valid inputs break the rule on the fixed
//! revision too (not a bug of PR 1705), so they must be out of scope and never provable.

use pdcore::{chrono_rule, Rule, Verdict, Which};

#[test]
fn two_fraction_specifiers_are_out_of_scope() {
    // Reviewer's input: breaks the round trip on both revisions.
    let x = chrono_rule::make_input("%Y-%m-%d %H:%M:%S%.9f%.3f", "2025-01-01 00:00:00.000000001").unwrap();
    assert_eq!(Rule::Chrono.check(&x), Verdict::Passes);
    assert_eq!(Rule::Chrono.replay(&x, Which::Fixed).unwrap().verdict, Verdict::Passes);
}

#[test]
fn format_scope_allows_each_field_once_and_one_fraction() {
    assert!(chrono_rule::format_allowed("%Y-%m-%dT%H:%M:%S%.3fZ"));
    assert!(chrono_rule::format_allowed("%S%.9f at %H:%M on %d/%m/%Y"));
    for f in ["%.9f%.3f", "%.3f%.3f", "%S%.6f%.9f", "%Y%Y", "%m-%m", "%d %d", "%H%H", "%M%M", "%S %S"] {
        assert!(!chrono_rule::format_allowed(f), "{f} must be out of scope");
    }
}

#[test]
fn repeated_field_is_out_of_scope_even_if_it_parses() {
    let x = chrono_rule::make_input("%Y %Y", "2025 2025").unwrap();
    assert_eq!(Rule::Chrono.check(&x), Verdict::Passes);
}

#[test]
fn the_pr_input_is_still_in_scope_and_breaks_old_only() {
    let x = chrono_rule::make_input("%Y-%m-%dT%H:%M:%S%.3fZ", "2025-06-03T13:48:36.1234Z").unwrap();
    assert_eq!(Rule::Chrono.check(&x), Verdict::Fails);
    assert_eq!(Rule::Chrono.replay(&x, Which::Fixed).unwrap().verdict, Verdict::Passes);
}

#[test]
fn non_zero_padding_is_malformed() {
    // Review 1, finding 9 (applied to both input layouts): bytes after the second NUL must be zero.
    let mut x = chrono_rule::make_input("%Y-%m-%dT%H:%M:%S%.3fZ", "2025-06-03T13:48:36.1234Z").unwrap();
    x[1000] = 1;
    assert_eq!(chrono_rule::split_input(&x), None);
    assert_eq!(Rule::Chrono.check(&x), Verdict::Passes);
}
