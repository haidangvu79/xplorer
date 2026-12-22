// Plain text in the encodings that are common on this kind of disk.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use super::{Extracted, Extraction, Problem};

/// Read the beginning of a text file: UTF-8, UTF-16 with a byte order mark,
/// or else Windows-1252.
pub fn read(path: &Path, max: usize) -> Extraction {
    let file = File::open(path)?;
    // One byte more than needed tells whether there is more
    let mut bytes = Vec::new();
    file.take(max as u64 + 1).read_to_end(&mut bytes)?;
    let truncated = bytes.len() > max;
    bytes.truncate(max);
    let text = decode(&bytes, truncated).ok_or(Problem::NotText)?;
    Ok(Extracted { text, truncated })
}

fn decode(bytes: &[u8], truncated: bool) -> Option<String> {
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => return utf8(rest, truncated),
        [0xFF, 0xFE, rest @ ..] => return Some(utf16(rest, u16::from_le_bytes)),
        [0xFE, 0xFF, rest @ ..] => return Some(utf16(rest, u16::from_be_bytes)),
        _ => {}
    }
    if bytes.contains(&0) {
        return None;
    }
    utf8(bytes, truncated).or_else(|| {
        let controls = bytes
            .iter()
            .filter(|b| **b < 0x20 && !matches!(**b, b'\t' | b'\n' | b'\r' | 0x0C | 0x1B))
            .count();
        (controls * 100 <= bytes.len()).then(|| bytes.iter().map(|b| windows_1252(*b)).collect())
    })
}

fn utf8(bytes: &[u8], truncated: bool) -> Option<String> {
    match std::str::from_utf8(bytes) {
        Ok(s) => Some(s.to_string()),
        // Only the last character is incomplete: that is where we cut it
        Err(e) if truncated && e.error_len().is_none() => {
            Some(String::from_utf8_lossy(&bytes[..e.valid_up_to()]).into_owned())
        }
        Err(_) => None,
    }
}

fn utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> String {
    let units: Vec<u16> = bytes.chunks_exact(2).map(|b| unit([b[0], b[1]])).collect();
    String::from_utf16_lossy(&units)
}

fn windows_1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž',
        '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}',
        'ž', 'Ÿ',
    ];
    match byte {
        0x80..=0x9F => HIGH[byte as usize - 0x80],
        _ => byte as char,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_bytes(bytes: &[u8], max: usize) -> Extraction {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        std::fs::write(&path, bytes).unwrap();
        read(&path, max)
    }

    #[test]
    fn reads_the_usual_encodings() {
        let text = |b: &[u8]| read_bytes(b, 1000).unwrap().text;
        assert_eq!(text("Hợp đồng".as_bytes()), "Hợp đồng");
        assert_eq!(text(b"\xEF\xBB\xBFabc"), "abc");
        assert_eq!(text(b"\xFF\xFEa\0\xE3\x1E"), "aợ");
        assert_eq!(text(b"\xFE\xFF\0a\x1E\xE3"), "aợ");
        assert_eq!(text(b"caf\xE9 \x80 5"), "café € 5");
        assert_eq!(text(b""), "");
    }

    #[test]
    fn binary_files_are_not_text() {
        assert_eq!(read_bytes(b"PK\x03\x04\0\0", 100), Err(Problem::NotText));
        let noise: Vec<u8> = (1..=255).collect();
        assert_eq!(read_bytes(&noise, 1000), Err(Problem::NotText));
    }

    #[test]
    fn cuts_a_long_file_between_characters() {
        // "ợ" is three bytes long; byte 4 is inside it
        let e = read_bytes("abợcd".as_bytes(), 4).unwrap();
        assert_eq!((e.text.as_str(), e.truncated), ("ab", true));
        let e = read_bytes(b"abcd", 4).unwrap();
        assert_eq!((e.text.as_str(), e.truncated), ("abcd", false));
    }

    #[test]
    fn missing_file_is_unreadable() {
        let r = read(Path::new("/no/such/file.txt"), 10);
        assert_eq!(r, Err(Problem::Unreadable));
    }
}
