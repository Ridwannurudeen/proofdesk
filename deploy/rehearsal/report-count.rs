//! Public practice example: choose an English label for a non-negative count.
//! No external crates, account, network access or file input.

pub fn original(count: u8) -> String {
    format!("{count} reports")
}

pub fn revised(count: u8) -> String {
    let noun = if count == 1 { "report" } else { "reports" };
    format!("{count} {noun}")
}

#[cfg(test)]
mod tests {
    use super::{original, revised};

    #[test]
    fn original_disagrees_only_on_the_singular_sample() {
        let cases = [(0, "0 reports"), (1, "1 report"), (2, "2 reports")];
        let mismatches: Vec<_> = cases
            .iter()
            .filter(|(count, expected)| original(*count) != *expected)
            .map(|(count, _)| *count)
            .collect();
        assert_eq!(mismatches, vec![1]);
        assert_eq!(original(1), "1 reports");
    }

    #[test]
    fn revised_matches_all_three_expected_labels() {
        for (count, expected) in [(0, "0 reports"), (1, "1 report"), (2, "2 reports")] {
            assert_eq!(revised(count), expected);
        }
    }

    #[test]
    fn all_other_byte_counts_keep_their_original_label() {
        for count in 0..=u8::MAX {
            assert_eq!(original(count) != revised(count), count == 1);
        }
    }
}
