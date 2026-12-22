// SmartFile content search — reading the text of a file.
//
// Plain text is read in this process. PDF and Office files come from anywhere
// and their parsers can crash or run away (13 of 1,041 real PDFs crashed one),
// so each is read by a child process with a time and memory limit.

mod office;
mod pdf;
mod text;
mod worker;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

pub use worker::{run_child, CHILD_FLAG};

/// Groups of files the user can switch on and off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Pdf,
    Office,
    /// Word 97 and RTF: only readable with the tools macOS brings along.
    OldOffice,
    Text,
    Code,
    Data,
}

impl Kind {
    pub const ALL: [Kind; 6] = [
        Kind::Pdf,
        Kind::Office,
        Kind::OldOffice,
        Kind::Text,
        Kind::Code,
        Kind::Data,
    ];

    /// By extension (lowercase, without the dot).
    pub fn of(ext: &str) -> Option<Kind> {
        Some(match ext {
            "pdf" => Kind::Pdf,
            "docx" | "docm" | "dotx" | "xlsx" | "xlsm" | "pptx" | "pptm" | "ppsx" => Kind::Office,
            "doc" | "rtf" | "xls" | "ppt" => Kind::OldOffice,
            "txt" | "text" | "md" | "markdown" | "log" | "csv" | "tsv" | "tex" | "bib" | "org"
            | "rst" | "adoc" | "srt" | "vtt" => Kind::Text,
            "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "py" | "java" | "kt" | "kts"
            | "scala" | "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "cs" | "go" | "rb" | "php"
            | "swift" | "m" | "mm" | "sh" | "bash" | "zsh" | "fish" | "ps1" | "bat" | "cmd"
            | "sql" | "css" | "scss" | "less" | "vue" | "svelte" | "lua" | "r" | "jl" | "pl"
            | "dart" | "gradle" | "cmake" | "proto" => Kind::Code,
            "json" | "jsonl" | "xml" | "yaml" | "yml" | "toml" | "ini" | "cfg" | "conf"
            | "properties" | "html" | "htm" | "ipynb" | "plist" => Kind::Data,
            _ => return None,
        })
    }

    /// The text is kept in the index, because reading the file again for an
    /// excerpt takes too long.
    pub fn keeps_text(self) -> bool {
        matches!(self, Kind::Pdf | Kind::Office | Kind::OldOffice)
    }

    pub(super) fn id(self) -> i64 {
        Kind::ALL.iter().position(|k| *k == self).unwrap_or(0) as i64
    }

    pub(super) fn from_id(id: i64) -> Option<Kind> {
        Kind::ALL.get(usize::try_from(id).ok()?).copied()
    }
}

/// Why a file has no text in the index.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// A PDF made of pictures only, usually a scan.
    NoText,
    /// Protected by a password.
    Locked,
    Damaged,
    /// Larger than the limit in the settings.
    TooLarge,
    Unsupported,
    /// Named like a text file, but binary.
    NotText,
    /// The reader took too long or too much memory.
    LimitReached,
    /// The reader crashed.
    Crashed,
    /// No permission, or an input/output error.
    Unreadable,
}

impl Problem {
    pub const ALL: [Problem; 9] = [
        Problem::NoText,
        Problem::Locked,
        Problem::Damaged,
        Problem::TooLarge,
        Problem::Unsupported,
        Problem::NotText,
        Problem::LimitReached,
        Problem::Crashed,
        Problem::Unreadable,
    ];

    /// 1-based; 0 means "no problem" in the database and as an exit code.
    pub(super) fn id(self) -> i64 {
        Problem::ALL.iter().position(|p| *p == self).unwrap_or(0) as i64 + 1
    }

    pub(super) fn from_id(id: i64) -> Option<Problem> {
        Problem::ALL
            .get(usize::try_from(id).ok()?.checked_sub(1)?)
            .copied()
    }
}

impl From<std::io::Error> for Problem {
    fn from(_: std::io::Error) -> Self {
        Problem::Unreadable
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Extracted {
    pub text: String,
    /// The file has more text than was asked for.
    pub truncated: bool,
}

pub type Extraction = Result<Extracted, Problem>;

impl Extracted {
    /// Keep at most `max` bytes, cut between characters.
    fn cut(mut text: String, max: usize) -> Self {
        let truncated = text.len() > max;
        if truncated {
            let mut end = max;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
        }
        Extracted { text, truncated }
    }
}

/// Reads files, with a child process where that is safer.
#[derive(Clone)]
pub struct Reader {
    /// Program that handles `CHILD_FLAG`: this app itself.
    program: PathBuf,
    /// Set to stop the file being read.
    pub cancel: Arc<AtomicBool>,
}

impl Reader {
    pub fn new() -> Self {
        Self::with_program(std::env::current_exe().unwrap_or_default())
    }

    pub fn with_program(program: PathBuf) -> Self {
        Self {
            program,
            cancel: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Read at most `max` bytes of text.
    pub fn read(&self, path: &Path, kind: Kind, max: usize) -> Extraction {
        match kind {
            Kind::Pdf | Kind::Office => worker::read(&self.program, path, max, &self.cancel),
            Kind::OldOffice => worker::read_old_office(path, max, &self.cancel),
            Kind::Text | Kind::Code | Kind::Data => text::read(path, max),
        }
    }
}

impl Default for Reader {
    fn default() -> Self {
        Self::new()
    }
}

fn extension(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// Read a PDF or Office file in this process.
pub fn read_document(path: &Path, max: usize) -> Extraction {
    match Kind::of(&extension(path)) {
        Some(Kind::Pdf) => pdf::read(path, max),
        Some(Kind::Office) => office::read(path, max),
        _ => Err(Problem::Unsupported),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_stable_and_reversible() {
        // Stored in the database: changing one needs a new schema version.
        assert_eq!(Kind::Pdf.id(), 0);
        assert_eq!(Kind::Data.id(), 5);
        assert_eq!(Problem::NoText.id(), 1);
        assert_eq!(Problem::Unreadable.id(), 9);
        for k in Kind::ALL {
            assert_eq!(Kind::from_id(k.id()), Some(k));
        }
        for p in Problem::ALL {
            assert_eq!(Problem::from_id(p.id()), Some(p));
        }
        assert_eq!(Problem::from_id(0), None);
        assert_eq!(Problem::from_id(99), None);
    }

    #[test]
    fn cuts_between_characters() {
        let e = Extracted::cut("aé".into(), 2);
        assert_eq!((e.text.as_str(), e.truncated), ("a", true));
        let e = Extracted::cut("aé".into(), 3);
        assert_eq!((e.text.as_str(), e.truncated), ("aé", false));
    }
}
