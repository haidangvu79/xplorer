// PDF files. macOS reads them with its own PDFKit: on 1,041 real files it
// found the text of 48 that `pdf-extract` could not read, missed none, and
// never crashed. Other systems have `pdf-extract` only.

use std::path::Path;

use super::{Extracted, Extraction, Problem};

/// Fewer letters than this in a whole PDF are page numbers or stamps on a scan.
const MIN_LETTERS: usize = 20;

pub fn read(path: &Path, max: usize) -> Extraction {
    // The readers below only say "failed" for a file they may not open
    std::fs::File::open(path)?;
    #[cfg(target_os = "macos")]
    let text = pdfkit::read(path, max).or_else(|problem| match problem {
        Problem::Damaged => portable(path),
        other => Err(other),
    })?;
    #[cfg(not(target_os = "macos"))]
    let text = portable(path)?;

    let letters = text.chars().filter(|c| c.is_alphanumeric());
    if letters.take(MIN_LETTERS).count() < MIN_LETTERS {
        return Err(Problem::NoText);
    }
    Ok(Extracted::cut(text, max))
}

fn portable(path: &Path) -> Result<String, Problem> {
    match std::panic::catch_unwind(|| pdf_extract::extract_text(path)) {
        Ok(Ok(text)) => Ok(text),
        Ok(Err(_)) if is_encrypted(path) => Err(Problem::Locked),
        Ok(Err(_)) => Err(Problem::Damaged),
        Err(_) => Err(Problem::Crashed),
    }
}

/// The trailer of a protected PDF refers to its encryption settings.
fn is_encrypted(path: &Path) -> bool {
    std::fs::read(path).is_ok_and(|bytes| memchr::memmem::rfind(&bytes, b"/Encrypt").is_some())
}

#[cfg(target_os = "macos")]
mod pdfkit {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::{c_char, CStr, CString};
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    use super::Problem;

    #[link(name = "PDFKit", kind = "framework")]
    extern "C" {}

    pub fn read(path: &Path, max: usize) -> Result<String, Problem> {
        let c_path = CString::new(path.as_os_str().as_bytes()).map_err(|_| Problem::Unreadable)?;
        autoreleasepool(|_| {
            // SAFETY: documented initializers and getters of NSString, NSURL
            // and PDFDocument, with the argument types they take. Results that
            // may be nil are `Option`.
            unsafe {
                let name: Option<Retained<AnyObject>> =
                    msg_send![class!(NSString), stringWithUTF8String: c_path.as_ptr()];
                let name = name.ok_or(Problem::Unreadable)?;
                let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*name];
                let allocated: *mut AnyObject = msg_send![class!(PDFDocument), alloc];
                let document: *mut AnyObject = msg_send![allocated, initWithURL: &*url];
                let document = Retained::from_raw(document).ok_or(Problem::Damaged)?;
                let locked: bool = msg_send![&*document, isLocked];
                if locked {
                    return Err(Problem::Locked);
                }
                let pages: usize = msg_send![&*document, pageCount];
                let mut out = String::new();
                for i in 0..pages {
                    if out.len() > max {
                        break;
                    }
                    // Pages are large: free each one before the next
                    autoreleasepool(|_| {
                        let page: Option<Retained<AnyObject>> =
                            msg_send![&*document, pageAtIndex: i];
                        let text: Option<Retained<AnyObject>> = match &page {
                            Some(page) => msg_send![&**page, string],
                            None => None,
                        };
                        if let Some(text) = text {
                            let bytes: *const c_char = msg_send![&*text, UTF8String];
                            if !bytes.is_null() {
                                out.push_str(&CStr::from_ptr(bytes).to_string_lossy());
                                out.push('\n');
                            }
                        }
                    });
                }
                Ok(out)
            }
        })
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A one-page PDF with this text (ASCII), or without any.
    pub fn sample(text: &str, extra_trailer: &str) -> Vec<u8> {
        let content = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R \
             /Resources << /Font << /F1 5 0 R >> >> >>"
                .to_string(),
            format!(
                "<< /Length {} >>\nstream\n{content}\nendstream",
                content.len()
            ),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
                .to_string(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, object) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.extend(format!("{} 0 obj\n{object}\nendobj\n", i + 1).bytes());
        }
        let start = out.len();
        out.extend(b"xref\n0 6\n0000000000 65535 f \n");
        for offset in offsets {
            out.extend(format!("{offset:010} 00000 n \n").bytes());
        }
        out.extend(
            format!(
                "trailer\n<< /Size 6 /Root 1 0 R {extra_trailer}>>\nstartxref\n{start}\n%%EOF\n"
            )
            .bytes(),
        );
        out
    }

    fn write(name: &str, bytes: &[u8]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        (dir, path)
    }

    #[test]
    fn reads_text_with_both_readers() {
        let (_dir, path) = write("a.pdf", &sample("Quarterly report for the board", ""));
        assert!(read(&path, 1000).unwrap().text.contains("Quarterly report"));
        assert!(portable(&path).unwrap().contains("Quarterly report"));
        let cut = read(&path, 9).unwrap();
        assert_eq!((cut.text.len(), cut.truncated), (9, true));
    }

    #[test]
    fn the_portable_reader_knows_vietnamese_and_passwords() {
        let fixture = |name: &str| {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/content")
                .join(name)
        };
        let text = portable(&fixture("vietnamese.pdf")).unwrap();
        assert!(text.contains("Hợp đồng thuê nhà"), "{text}");
        assert_eq!(portable(&fixture("locked.pdf")), Err(Problem::Locked));
    }

    #[test]
    fn tells_why_there_is_no_text() {
        let (_dir, path) = write("scan.pdf", &sample("", ""));
        assert_eq!(read(&path, 1000), Err(Problem::NoText));
        let (_dir, path) = write("bad.pdf", b"%PDF-1.4 nothing else");
        assert_eq!(read(&path, 1000), Err(Problem::Damaged));
        assert_eq!(read(Path::new("/no/such.pdf"), 9), Err(Problem::Unreadable));
    }
}
