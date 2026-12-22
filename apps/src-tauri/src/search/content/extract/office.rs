// Word, Excel and PowerPoint files (Office Open XML: XML parts in a zip).
//
// The parts are read with a small scanner instead of a full XML parser: only
// text and a few element names matter, and damaged files should still give
// what they can. Text runs are joined without a space, because Word splits
// words into runs wherever the formatting or the spelling state changes.

use std::fs::File;
use std::io::{Read, Seek};
use std::path::Path;
use zip::result::ZipError;
use zip::ZipArchive;

use super::{extension, Extracted, Extraction, Problem};

/// Largest XML part that is read, unpacked. Stops zip bombs.
const MAX_PART: u64 = 128 << 20;
/// First bytes of an OLE file: how Office stores documents with a password.
const OLE: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

pub fn read(path: &Path, max: usize) -> Extraction {
    let mut file = File::open(path)?;
    let mut magic = Vec::new();
    (&mut file).take(8).read_to_end(&mut magic)?;
    if magic == OLE {
        return Err(Problem::Locked);
    }
    file.rewind()?;
    let mut zip = Parts(ZipArchive::new(file).map_err(problem)?);
    let mut out = String::new();
    // A little more than asked for, so that `cut` can tell it was too much
    let limit = max + 1;
    match extension(path).as_bytes() {
        [b'x', ..] => workbook(&mut zip, &mut out, limit)?,
        [b'p', ..] => {
            for prefix in ["ppt/slides/slide", "ppt/notesSlides/notesSlide"] {
                paragraphs(&mut zip, prefix, &mut out, limit)?;
            }
        }
        _ => {
            for prefix in [
                "word/document",
                "word/footnotes",
                "word/endnotes",
                "word/comments",
                "word/header",
                "word/footer",
            ] {
                paragraphs(&mut zip, prefix, &mut out, limit)?;
            }
        }
    }
    Ok(Extracted::cut(out, max))
}

fn problem(e: ZipError) -> Problem {
    match e {
        ZipError::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Problem::Unreadable,
        ZipError::UnsupportedArchive(m) if m == ZipError::PASSWORD_REQUIRED => Problem::Locked,
        _ => Problem::Damaged,
    }
}

struct Parts(ZipArchive<File>);

impl Parts {
    /// Parts named `<prefix><number>.xml`, in the order of their numbers.
    fn numbered(&self, prefix: &str) -> Vec<String> {
        let mut found: Vec<(u32, String)> = self
            .0
            .file_names()
            .filter_map(|name| {
                let number = name.strip_prefix(prefix)?.strip_suffix(".xml")?;
                let number = if number.is_empty() {
                    0
                } else {
                    number.parse().ok()?
                };
                Some((number, name.to_string()))
            })
            .collect();
        found.sort();
        found.into_iter().map(|(_, name)| name).collect()
    }

    /// `None` if there is no such part.
    fn read(&mut self, name: &str) -> Result<Option<String>, Problem> {
        let part = match self.0.by_name(name) {
            Ok(part) => part,
            Err(ZipError::FileNotFound) => return Ok(None),
            Err(e) => return Err(problem(e)),
        };
        let mut bytes = Vec::new();
        // A damaged part still gives what could be unpacked
        let result = part.take(MAX_PART).read_to_end(&mut bytes);
        if bytes.is_empty() && result.is_err() {
            return Err(Problem::Damaged);
        }
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }
}

/// Text of Word and PowerPoint parts, one line per paragraph.
fn paragraphs(
    zip: &mut Parts,
    prefix: &str,
    out: &mut String,
    limit: usize,
) -> Result<(), Problem> {
    for name in zip.numbered(prefix) {
        if out.len() >= limit {
            break;
        }
        let Some(xml) = zip.read(&name)? else {
            continue;
        };
        let (mut in_text, mut fallback) = (false, false);
        for event in Xml(&xml) {
            match event {
                // The same text box again, for old versions of Office
                Event::Open("Fallback", _) => fallback = true,
                Event::Close("Fallback") => fallback = false,
                _ if fallback => {}
                Event::Open("t", _) => in_text = true,
                Event::Close("t") => in_text = false,
                Event::Text(t) if in_text => unescape(t, out),
                Event::Open("tab", _) => out.push('\t'),
                Event::Open("br" | "cr", _) | Event::Close("p") => out.push('\n'),
                Event::Open("noBreakHyphen", _) => out.push('-'),
                _ => {}
            }
            if out.len() >= limit {
                break;
            }
        }
    }
    Ok(())
}

/// Sheet names, then the cells of each sheet, one line per row.
fn workbook(zip: &mut Parts, out: &mut String, limit: usize) -> Result<(), Problem> {
    let mut shared: Vec<String> = Vec::new();
    if let Some(xml) = zip.read("xl/sharedStrings.xml")? {
        let (mut in_text, mut phonetic) = (false, false);
        for event in Xml(&xml) {
            match event {
                Event::Open("si", _) => shared.push(String::new()),
                Event::Open("rPh", _) => phonetic = true,
                Event::Close("rPh") => phonetic = false,
                Event::Open("t", _) => in_text = !phonetic,
                Event::Close("t") => in_text = false,
                Event::Text(t) if in_text => {
                    if let Some(s) = shared.last_mut() {
                        unescape(t, s);
                    }
                }
                _ => {}
            }
        }
    }
    if let Some(xml) = zip.read("xl/workbook.xml")? {
        for event in Xml(&xml) {
            if let Event::Open("sheet", attributes) = event {
                if let Some(name) = attribute(attributes, "name") {
                    unescape(name, out);
                    out.push('\n');
                }
            }
        }
    }
    for name in zip.numbered("xl/worksheets/sheet") {
        if out.len() >= limit {
            break;
        }
        let Some(xml) = zip.read(&name)? else {
            continue;
        };
        let (mut cell_type, mut in_value) = ("n", false);
        for event in Xml(&xml) {
            match event {
                Event::Open("c", attributes) => {
                    cell_type = attribute(attributes, "t").unwrap_or("n")
                }
                // "v" is the value, "t" the text of an inline string. Not "f",
                // the formula.
                Event::Open("v" | "t", _) => in_value = true,
                Event::Close("v" | "t") => in_value = false,
                Event::Text(t) if in_value => match cell_type {
                    "s" => {
                        let text = t.trim().parse().ok().and_then(|i: usize| shared.get(i));
                        out.push_str(text.map_or("", String::as_str));
                    }
                    "b" | "e" => {}
                    "n" => out.push_str(&number(t)),
                    _ => unescape(t, out),
                },
                Event::Close("c") => out.push('\t'),
                Event::Close("row") => out.push('\n'),
                _ => {}
            }
            if out.len() >= limit {
                break;
            }
        }
    }
    Ok(())
}

/// Excel stores 0.1 + 0.2 as 0.30000000000000004; nobody searches for that.
fn number(raw: &str) -> String {
    let raw = raw.trim();
    match raw.parse::<f64>() {
        Ok(n) if raw.len() > 12 || raw.contains(['e', 'E']) => {
            let fixed = format!("{n:.6}");
            fixed
                .trim_end_matches('0')
                .trim_end_matches('.')
                .to_string()
        }
        _ => raw.to_string(),
    }
}

enum Event<'a> {
    /// Name without namespace prefix, and the raw attributes. A self-closing
    /// element gives no `Close`.
    Open(&'a str, &'a str),
    Close(&'a str),
    Text(&'a str),
}

/// Tolerant scanner over the rest of a document.
struct Xml<'a>(&'a str);

impl<'a> Iterator for Xml<'a> {
    type Item = Event<'a>;

    fn next(&mut self) -> Option<Event<'a>> {
        loop {
            let s = self.0;
            if s.is_empty() {
                return None;
            }
            if !s.starts_with('<') {
                let (text, rest) = s.split_at(s.find('<').unwrap_or(s.len()));
                self.0 = rest;
                return Some(Event::Text(text));
            }
            if let Some(rest) = s.strip_prefix("<!--") {
                self.0 = rest.split_once("-->").map_or("", |(_, rest)| rest);
                continue;
            }
            // Tags end at the first '>' outside quotes
            let mut quote = None;
            let end = s.bytes().position(|b| match quote {
                Some(q) => {
                    if b == q {
                        quote = None;
                    }
                    false
                }
                None => {
                    if matches!(b, b'"' | b'\'') {
                        quote = Some(b);
                    }
                    b == b'>'
                }
            })?;
            let tag = &s[1..end];
            self.0 = &s[end + 1..];
            if tag.starts_with(['?', '!']) {
                continue;
            }
            let local = |name: &'a str| name.rsplit(':').next().unwrap_or(name);
            if let Some(name) = tag.strip_prefix('/') {
                return Some(Event::Close(local(name.trim_end())));
            }
            let empty = tag.ends_with('/');
            let tag = tag.trim_end_matches('/');
            let (name, attributes) = tag.split_once([' ', '\n', '\r', '\t']).unwrap_or((tag, ""));
            let name = local(name);
            // `<w:t/>` has no text and no end: it must not look like a start
            if empty && matches!(name, "t" | "v" | "Fallback" | "rPh") {
                continue;
            }
            return Some(Event::Open(name, attributes));
        }
    }
}

/// Raw value of an attribute without a namespace prefix.
fn attribute<'a>(attributes: &'a str, name: &str) -> Option<&'a str> {
    let mut rest = attributes;
    loop {
        let (key, after) = rest.split_once('=')?;
        let after = after.trim_start();
        let quote = after.chars().next().filter(|c| matches!(c, '"' | '\''))?;
        let (value, next) = after[1..].split_once(quote)?;
        if key.trim() == name {
            return Some(value);
        }
        rest = next;
    }
}

/// Append `s` with character references replaced.
fn unescape(s: &str, out: &mut String) {
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let known = rest.find(';').filter(|end| *end <= 10).and_then(|end| {
            let c = match &rest[1..end] {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                r => {
                    let r = r.strip_prefix('#')?;
                    let code = match r.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                        None => r.parse().ok()?,
                    };
                    char::from_u32(code)?
                }
            };
            Some((c, end + 1))
        });
        let (c, len) = known.unwrap_or(('&', 1));
        out.push(c);
        rest = &rest[len..];
    }
    out.push_str(rest);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::FileOptions;

    /// Write a zip with these parts and read it back.
    fn read_parts(name: &str, parts: &[(&str, &str)], max: usize) -> Extraction {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (part, xml) in parts {
            zip.start_file(*part, FileOptions::default()).unwrap();
            zip.write_all(xml.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        read(&path, max)
    }

    #[test]
    fn word_keeps_words_whole_and_paragraphs_apart() {
        let xml = r#"<?xml version="1.0"?><w:document><w:body>
            <w:p><w:r><w:t>H</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>ợp</w:t></w:r><w:r>
                <w:t xml:space="preserve"> đồng &amp; phụ lục&#x20;1</w:t></w:r></w:p>
            <w:p><w:r><w:t/><w:tab/><w:t>Bên A</w:t><w:br/><w:t>Bên B</w:t></w:r></w:p>
            <w:p><w:r><w:instrText>PAGE</w:instrText><w:delText>đã xóa</w:delText></w:r></w:p>
            <mc:AlternateContent><mc:Choice><w:t>hộp</w:t></mc:Choice>
                <mc:Fallback><w:t>hộp</w:t></mc:Fallback></mc:AlternateContent>
        </w:body></w:document>"#;
        let header = "<w:hdr><w:p><w:t>Mật</w:t></w:p></w:hdr>";
        let e = read_parts(
            "a.docx",
            &[("word/header1.xml", header), ("word/document.xml", xml)],
            1000,
        )
        .unwrap();
        assert_eq!(e.text, "Hợp đồng & phụ lục 1\n\tBên A\nBên B\n\nhộpMật\n");
        assert!(!e.truncated);
    }

    #[test]
    fn excel_reads_text_numbers_and_sheet_names() {
        let shared = "<sst><si><t>Doanh thu</t></si><si><r><t>Quý </t></r><r><t>1</t></r>\
                      <rPh><t>kana</t></rPh></si></sst>";
        let workbook =
            r#"<workbook><sheets><sheet name="Năm &lt;2024&gt;" sheetId="1"/></sheets></workbook>"#;
        let sheet = r#"<worksheet><sheetData>
            <row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c t="s"><v>99</v></c></row>
            <row><c><f>1+1</f><v>1500000</v></c><c><v>0.30000000000000004</v></c><c t="b"><v>1</v></c>
                <c t="inlineStr"><is><t>ghi chú</t></is></c><c t="str"><v>kết quả</v></c></row>
        </sheetData></worksheet>"#;
        let e = read_parts(
            "a.xlsx",
            &[
                ("xl/workbook.xml", workbook),
                ("xl/sharedStrings.xml", shared),
                ("xl/worksheets/sheet1.xml", sheet),
            ],
            1000,
        )
        .unwrap();
        assert_eq!(
            e.text,
            "Năm <2024>\nDoanh thu\tQuý 1\t\t\n1500000\t0.3\t\tghi chú\tkết quả\t\n"
        );
    }

    #[test]
    fn slides_come_in_order_with_their_notes() {
        let slide = |t: &str| format!("<p:sld><a:p><a:r><a:t>{t}</a:t></a:r></a:p></p:sld>");
        let (ten, two, note) = (slide("mười"), slide("hai"), slide("ghi chú"));
        let e = read_parts(
            "a.pptx",
            &[
                ("ppt/slides/slide10.xml", &ten),
                ("ppt/notesSlides/notesSlide2.xml", &note),
                ("ppt/slides/slide2.xml", &two),
                ("ppt/slides/_rels/slide2.xml.rels", "<x/>"),
            ],
            1000,
        )
        .unwrap();
        assert_eq!(e.text, "hai\nmười\nghi chú\n");
    }

    #[test]
    fn stops_at_the_limit() {
        let xml = format!("<w:p><w:t>{}</w:t></w:p>", "ab ".repeat(1000));
        let e = read_parts("a.docx", &[("word/document.xml", &xml)], 100).unwrap();
        assert_eq!((e.text.len(), e.truncated), (100, true));
    }

    #[test]
    fn tells_locked_and_damaged_files_apart() {
        let dir = tempfile::tempdir().unwrap();
        let locked = dir.path().join("locked.docx");
        std::fs::write(&locked, [&OLE[..], &[0; 100]].concat()).unwrap();
        assert_eq!(read(&locked, 100), Err(Problem::Locked));
        let damaged = dir.path().join("damaged.xlsx");
        std::fs::write(&damaged, b"PK\x03\x04 cut off").unwrap();
        assert_eq!(read(&damaged, 100), Err(Problem::Damaged));
        assert_eq!(
            read(&dir.path().join("none.pptx"), 9),
            Err(Problem::Unreadable)
        );
    }

    #[test]
    fn broken_xml_does_not_panic() {
        for xml in [
            "<",
            "<w:t",
            "<w:t>x",
            "<w:t>&#xFFFFFFFF;&;&amp</w:t>",
            "<!-- x",
            "</>",
            "<w:t>é<",
        ] {
            read_parts("a.docx", &[("word/document.xml", xml)], 100).unwrap();
        }
        assert_eq!(attribute(r#"a="1" t='s'"#, "t"), Some("s"));
        assert_eq!(attribute("t", "t"), None);
        assert_eq!(attribute("t=é", "t"), None);
    }
}
