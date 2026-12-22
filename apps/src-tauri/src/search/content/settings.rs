// SmartFile content search — settings.

use serde::{Deserialize, Serialize};
use std::path::Path;

use super::extract::Kind;
use crate::search::global::persist::atomic_write;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContentSettings {
    /// Off until the user asks for it: this reads private files.
    pub enabled: bool,
    /// PDF, Word, Excel, PowerPoint
    pub documents: bool,
    /// Plain text, Markdown, CSV, logs
    pub text: bool,
    pub code: bool,
    /// JSON, XML, HTML and the like
    pub data: bool,
    /// Text kept per file; the rest of a longer file is not searched.
    pub max_text_kb: u32,
    /// Larger PDF and Office files are not opened.
    pub max_file_mb: u32,
    /// Indexing stops when the index is this large.
    pub max_index_mb: u32,
}

impl Default for ContentSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            documents: true,
            text: true,
            code: false,
            data: false,
            max_text_kb: 1024,
            max_file_mb: 100,
            max_index_mb: 2048,
        }
    }
}

impl ContentSettings {
    pub fn includes(&self, kind: Kind) -> bool {
        match kind {
            Kind::Pdf | Kind::Office | Kind::OldOffice => self.documents,
            Kind::Text => self.text,
            Kind::Code => self.code,
            Kind::Data => self.data,
        }
    }

    pub fn max_text(&self) -> usize {
        (self.max_text_kb.clamp(16, 16 * 1024) as usize) << 10
    }

    /// Only the beginning of plain text is read, so its size does not matter.
    pub fn too_large(&self, kind: Kind, size: u64) -> bool {
        kind.keeps_text() && size > u64::from(self.max_file_mb) << 20
    }

    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        atomic_write(path, json.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_by_default_and_tolerant_of_old_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.json");
        assert!(!ContentSettings::load(&path).enabled);
        std::fs::write(&path, r#"{"enabled": true, "code": true, "unknown": 1}"#).unwrap();
        let s = ContentSettings::load(&path);
        assert!(s.enabled && s.code && s.documents);
        s.save(&path).unwrap();
        assert_eq!(ContentSettings::load(&path), s);
        std::fs::write(&path, "broken").unwrap();
        assert_eq!(ContentSettings::load(&path), ContentSettings::default());
    }

    #[test]
    fn limits() {
        let s = ContentSettings::default();
        assert!(s.too_large(Kind::Pdf, 101 << 20));
        assert!(!s.too_large(Kind::Pdf, 100 << 20));
        assert!(!s.too_large(Kind::Text, 5 << 30));
        assert!(s.includes(Kind::OldOffice) && !s.includes(Kind::Code));
        let odd = ContentSettings {
            max_text_kb: 0,
            ..s
        };
        assert_eq!(odd.max_text(), 16 << 10);
    }
}
