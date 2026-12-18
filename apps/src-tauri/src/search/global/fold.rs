// SmartFile Global Index — text folding.
//
// Names and queries are compared after folding: lowercase, Vietnamese/Latin
// diacritics removed, combining marks (U+0300..U+036F) dropped. Dropping the
// combining marks makes NFD file names (common on macOS: HFS+ and many
// Finder-created names) match NFC queries without a normalization crate.

/// Fold a string for case- and diacritic-insensitive matching.
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        // Combining diacritical marks block: drop.
        if ('\u{0300}'..='\u{036F}').contains(&c) {
            continue;
        }
        for lc in c.to_lowercase() {
            out.push(strip_accent(lc));
        }
    }
    out
}

/// Map a single lowercase precomposed letter to its base letter.
fn strip_accent(c: char) -> char {
    match c {
        'à' | 'á' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ằ' | 'ắ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ầ' | 'ấ' | 'ẩ'
        | 'ẫ' | 'ậ' | 'ä' | 'å' | 'ā' => 'a',
        'è' | 'é' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ề' | 'ế' | 'ể' | 'ễ' | 'ệ' | 'ë' | 'ē' => {
            'e'
        }
        'ì' | 'í' | 'ỉ' | 'ĩ' | 'ị' | 'î' | 'ï' | 'ī' => 'i',
        'ò' | 'ó' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ồ' | 'ố' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ờ' | 'ớ' | 'ở'
        | 'ỡ' | 'ợ' | 'ö' | 'ø' | 'ō' => 'o',
        'ù' | 'ú' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ừ' | 'ứ' | 'ử' | 'ữ' | 'ự' | 'û' | 'ü' | 'ū' => {
            'u'
        }
        'ỳ' | 'ý' | 'ỷ' | 'ỹ' | 'ỵ' | 'ÿ' => 'y',
        'đ' => 'd',
        'ç' => 'c',
        'ñ' => 'n',
        other => other,
    }
}

/// True when the byte before `idx` in `s` is not alphanumeric (word start).
pub fn is_word_start(s: &str, idx: usize) -> bool {
    if idx == 0 {
        return true;
    }
    let prev = s.as_bytes()[idx - 1];
    // Multi-byte UTF-8 continuation bytes count as letters.
    !(prev.is_ascii_alphanumeric() || prev >= 0x80)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_case_and_vietnamese_diacritics() {
        assert_eq!(fold("Hợp Đồng"), "hop dong");
        assert_eq!(fold("Bảng lương 2024.XLSX"), "bang luong 2024.xlsx");
        assert_eq!(fold("Ảnh gia đình"), "anh gia dinh");
    }

    #[test]
    fn nfd_and_nfc_fold_to_the_same_string() {
        // "hợp" in NFD: h, o, U+031B (horn), U+0323 (dot below), p
        let nfd = "ho\u{031B}\u{0323}p";
        assert_eq!(fold(nfd), "hop");
        assert_eq!(fold(nfd), fold("hợp"));
        // "Café" with combining acute
        assert_eq!(fold("Cafe\u{0301}"), "cafe");
    }

    #[test]
    fn word_start_detection() {
        let s = "my_report-final";
        assert!(is_word_start(s, 0));
        assert!(is_word_start(s, 3)); // after '_'
        assert!(!is_word_start(s, 4));
        assert!(is_word_start(s, 10)); // after '-'
    }
}
