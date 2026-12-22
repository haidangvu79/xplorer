// Phase 2: Document text extraction for PDF, DOCX, XLSX, PPTX
// Extracts searchable text content from document formats using lightweight methods.

use regex::Regex;
use std::path::Path;

use crate::search::content::extract::{Kind, Problem, Reader};

/// Extract text from a document file based on its extension.
/// Supports: .pdf, .docx, .xlsx, .pptx and, by guessing, their older versions
pub fn extract_text(file_path: &str) -> Result<String, String> {
    let path = Path::new(file_path);
    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    match extension.as_str() {
        "pdf" => extract_modern(path, Kind::Pdf),
        "doc" => extract_doc_text(file_path),
        "xls" => extract_xls_text(file_path),
        "ppt" => extract_ppt_text(file_path),
        "docx" | "xlsx" | "pptx" => extract_modern(path, Kind::Office),
        "rtf" => extract_rtf_text(file_path),
        _ => Err(format!("Unsupported document format: .{}", extension)),
    }
}

/// PDF, Word, Excel and PowerPoint: the readers of the content index.
fn extract_modern(path: &Path, kind: Kind) -> Result<String, String> {
    const MAX_TEXT: usize = 32 << 20;
    match Reader::new().read(path, kind, MAX_TEXT) {
        Ok(e) => Ok(clean_extracted_text(&e.text)),
        // Scanned PDFs have no text; callers show that as an empty document
        Err(Problem::NoText) => Ok(String::new()),
        Err(problem) => Err(format!("Could not read the document: {problem:?}")),
    }
}

/// Extract text from legacy .doc (Word 97-2003 binary format).
/// Uses heuristic: scans the OLE2 binary for UTF-16LE and ASCII text runs.
fn extract_doc_text(file_path: &str) -> Result<String, String> {
    let bytes = std::fs::read(file_path).map_err(|e| format!("Failed to read .doc file: {}", e))?;

    // Check OLE2 magic number
    if bytes.len() < 8 || bytes[0..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Err("Not a valid .doc file (missing OLE2 signature)".to_string());
    }

    // Try UTF-16LE extraction (handles CJK/Unicode content in .doc files)
    let utf16_text = extract_utf16le_runs(&bytes);
    // Try ASCII extraction
    let ascii_text = extract_ascii_runs(&bytes);

    // Use whichever produced more meaningful content
    let text = if utf16_text.chars().count() >= ascii_text.chars().count() {
        utf16_text
    } else {
        ascii_text
    };

    if text.trim().is_empty() {
        Err(
            "Could not extract text from .doc file. File may be encrypted or image-only."
                .to_string(),
        )
    } else {
        Ok(clean_extracted_text(&text))
    }
}

/// Extract text from legacy .xls (Excel 97-2003 binary format).
fn extract_xls_text(file_path: &str) -> Result<String, String> {
    let bytes = std::fs::read(file_path).map_err(|e| format!("Failed to read .xls file: {}", e))?;

    if bytes.len() < 8 || bytes[0..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Err("Not a valid .xls file (missing OLE2 signature)".to_string());
    }

    let utf16_text = extract_utf16le_runs(&bytes);
    let ascii_text = extract_ascii_runs(&bytes);
    let text = if utf16_text.chars().count() >= ascii_text.chars().count() {
        utf16_text
    } else {
        ascii_text
    };

    if text.trim().is_empty() {
        Err("Could not extract text from .xls file.".to_string())
    } else {
        Ok(clean_extracted_text(&text))
    }
}

/// Extract text from legacy .ppt (PowerPoint 97-2003 binary format).
fn extract_ppt_text(file_path: &str) -> Result<String, String> {
    let bytes = std::fs::read(file_path).map_err(|e| format!("Failed to read .ppt file: {}", e))?;

    if bytes.len() < 8 || bytes[0..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] {
        return Err("Not a valid .ppt file (missing OLE2 signature)".to_string());
    }

    let utf16_text = extract_utf16le_runs(&bytes);
    let ascii_text = extract_ascii_runs(&bytes);
    let text = if utf16_text.chars().count() >= ascii_text.chars().count() {
        utf16_text
    } else {
        ascii_text
    };

    if text.trim().is_empty() {
        Err("Could not extract text from .ppt file.".to_string())
    } else {
        Ok(clean_extracted_text(&text))
    }
}

/// Extract text from RTF files by stripping control words.
fn extract_rtf_text(file_path: &str) -> Result<String, String> {
    let content = std::fs::read_to_string(file_path)
        .map_err(|e| format!("Failed to read .rtf file: {}", e))?;

    // Strip RTF control words and groups
    let mut result = String::new();
    let mut depth = 0i32;
    let mut chars = content.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '{' => depth += 1,
            '}' => depth -= 1,
            '\\' => {
                // Skip control word
                if let Some(&next) = chars.peek() {
                    if next == '\'' {
                        // Hex escape \'xx - skip 3 chars
                        chars.next();
                        chars.next();
                        chars.next();
                    } else if next.is_alphabetic() {
                        while chars.peek().is_some_and(|c| c.is_alphabetic()) {
                            chars.next();
                        }
                        // Skip optional numeric parameter
                        if chars.peek() == Some(&'-') {
                            chars.next();
                        }
                        while chars.peek().is_some_and(|c| c.is_ascii_digit()) {
                            chars.next();
                        }
                        // Skip trailing space
                        if chars.peek() == Some(&' ') {
                            chars.next();
                        }
                    } else {
                        chars.next(); // skip escaped char like \\ \{ \}
                    }
                }
            }
            '\r' | '\n' => {} // skip raw newlines
            _ if depth <= 1 => result.push(ch),
            _ => {}
        }
    }

    if result.trim().is_empty() {
        Err("Could not extract text from .rtf file.".to_string())
    } else {
        Ok(clean_extracted_text(&result))
    }
}

/// Scan binary data for contiguous runs of UTF-16LE text.
/// Returns extracted text with runs separated by newlines.
fn extract_utf16le_runs(bytes: &[u8]) -> String {
    let mut runs: Vec<String> = Vec::new();
    let mut current_run: Vec<char> = Vec::new();
    let min_run_length = 8; // minimum chars for a meaningful run

    let mut i = 0;
    while i + 1 < bytes.len() {
        let lo = bytes[i];
        let hi = bytes[i + 1];
        let code_unit = u16::from_le_bytes([lo, hi]);

        if let Some(ch) = char::from_u32(code_unit as u32) {
            let is_text = ch.is_alphanumeric()
                || ch.is_whitespace()
                || ch == '.' || ch == ',' || ch == ';' || ch == ':'
                || ch == '!' || ch == '?' || ch == '-' || ch == '_'
                || ch == '(' || ch == ')' || ch == '[' || ch == ']'
                || ch == '/' || ch == '\'' || ch == '"'
                || (0x2000..=0x9FFF).contains(&code_unit)   // CJK + symbols
                || (0xAC00..=0xD7AF).contains(&code_unit)   // Korean
                || (0x3000..=0x30FF).contains(&code_unit)   // CJK punctuation + Katakana
                || (0xFF00..=0xFFEF).contains(&code_unit); // Fullwidth forms

            if is_text && code_unit != 0 {
                current_run.push(ch);
            } else {
                if current_run.len() >= min_run_length {
                    let s: String = current_run.iter().collect();
                    // Filter out runs that are mostly whitespace/punctuation
                    let alpha_count = s.chars().filter(|c| c.is_alphanumeric()).count();
                    if alpha_count >= min_run_length / 2 {
                        runs.push(s);
                    }
                }
                current_run.clear();
            }
        } else {
            if current_run.len() >= min_run_length {
                let s: String = current_run.iter().collect();
                let alpha_count = s.chars().filter(|c| c.is_alphanumeric()).count();
                if alpha_count >= min_run_length / 2 {
                    runs.push(s);
                }
            }
            current_run.clear();
        }

        i += 2;
    }

    // Flush last run
    if current_run.len() >= min_run_length {
        let s: String = current_run.iter().collect();
        let alpha_count = s.chars().filter(|c| c.is_alphanumeric()).count();
        if alpha_count >= min_run_length / 2 {
            runs.push(s);
        }
    }

    runs.join("\n")
}

/// Scan binary data for contiguous runs of printable ASCII text.
fn extract_ascii_runs(bytes: &[u8]) -> String {
    let mut runs: Vec<String> = Vec::new();
    let mut current_run: Vec<u8> = Vec::new();
    let min_run_length = 12; // minimum bytes for a meaningful run

    for &b in bytes {
        if (0x20..=0x7E).contains(&b) || b == b'\t' || b == b'\n' || b == b'\r' {
            current_run.push(b);
        } else {
            if current_run.len() >= min_run_length {
                if let Ok(s) = String::from_utf8(current_run.clone()) {
                    let alpha_count = s.chars().filter(|c| c.is_alphanumeric()).count();
                    if alpha_count >= min_run_length / 3 {
                        runs.push(s);
                    }
                }
            }
            current_run.clear();
        }
    }

    if current_run.len() >= min_run_length {
        if let Ok(s) = String::from_utf8(current_run) {
            let alpha_count = s.chars().filter(|c| c.is_alphanumeric()).count();
            if alpha_count >= min_run_length / 3 {
                runs.push(s);
            }
        }
    }

    runs.join("\n")
}

/// Clean up extracted text: normalize whitespace, remove control chars
fn clean_extracted_text(text: &str) -> String {
    // Remove XML entities
    let text = text
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#xA;", "\n")
        .replace("&#xD;", "");

    // Normalize whitespace
    let whitespace_regex = Regex::new(r"\s+").unwrap();
    let cleaned = whitespace_regex.replace_all(&text, " ");

    cleaned.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clean_extracted_text() {
        let text = "  Hello   &amp;   World  \n\n  Test  ";
        let result = clean_extracted_text(text);
        assert_eq!(result, "Hello & World Test");
    }
}
