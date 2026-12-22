// SmartFile Global Index — in-memory metadata store.
//
// One `Segment` per indexed root. Each segment is an append-only array of
// compact `Entry` records plus two string arenas (original names and folded
// names). Paths are not stored: an entry points to its parent, and the full
// path is rebuilt on demand. Children are always appended after their parent
// (`parent < id`), which lets queries propagate "an ancestor matched" in a
// single forward pass.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use super::fold::fold;

/// Sentinel parent id for the root entry of a segment.
pub const NO_PARENT: u32 = u32::MAX;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum EntryKind {
    File = 0,
    Dir = 1,
    Symlink = 2,
    Other = 3,
}

/// Bit flags stored in `Entry::flags`.
pub mod flags {
    /// macOS: file content is not on disk (iCloud / File Provider placeholder).
    pub const DATALESS: u8 = 1;
    /// Directory deliberately not descended into (package / other device).
    pub const NOT_DESCENDED: u8 = 2;
    /// Entry removed by an incremental update (tombstone until compaction).
    pub const DELETED: u8 = 4;
    /// Directory that could not be listed (e.g. macOS privacy protection), so
    /// its contents are unknown. Cleared by the next full scan.
    pub const UNREADABLE: u8 = 8;
}

/// One file-system object. ~40 bytes; no heap allocation of its own.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Entry {
    pub parent: u32,
    pub name_off: u32,
    pub folded_off: u32,
    pub name_len: u16,
    pub folded_len: u16,
    /// Index into `Segment::exts`; 0 means "no extension".
    pub ext: u16,
    pub kind: EntryKind,
    pub flags: u8,
    pub size: u64,
    /// Modification time, seconds since the Unix epoch (0 if unknown).
    pub mtime: i64,
}

/// Status of a root as last observed by the scanner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RootState {
    /// Never scanned.
    Pending,
    /// Last scan completed.
    Ready,
    /// Last scan was cancelled; data is from an earlier complete scan (if any).
    Partial,
    /// Root path was missing/unmounted at the last scan; data kept from before.
    Offline,
    /// Root itself could not be read (e.g. macOS privacy protection).
    Denied,
}

/// A problem met while scanning (kept so the UI can report coverage honestly).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanIssue {
    pub path: String,
    /// "permission_denied" | "not_found" | "io"
    pub kind: String,
    pub message: String,
}

/// Maximum number of issues kept per root (the total is still counted).
pub const MAX_ISSUES: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Segment {
    /// Absolute root path as indexed (canonicalized when possible).
    pub root: String,
    pub state: RootState,
    pub entries: Vec<Entry>,
    pub names: String,
    pub folded: String,
    /// Lowercase extensions; index 0 is "".
    pub exts: Vec<String>,
    /// Unix time (s) of the last completed scan, 0 if never.
    pub scanned_at: u64,
    pub scan_duration_ms: u64,
    pub issues: Vec<ScanIssue>,
    pub issue_count: u64,
    /// Entries skipped by exclusion rules or hidden-file policy.
    pub excluded_count: u64,
    /// Tombstoned entries (see `flags::DELETED`).
    pub deleted_count: u64,
    /// Device id of the root (to stay on one volume during incremental scans).
    pub root_dev: Option<u64>,
    /// Unix time (s) of the last incremental change applied, 0 if none.
    pub updated_at: u64,
    /// UUID of the volume the root was scanned on. `None`: unknown (the file
    /// system has none, or the index was written before this was recorded).
    pub volume_uuid: Option<String>,
    /// The volume was seen by this process (scan), so a missing UUID is fine
    /// until the disk goes away.
    #[serde(skip)]
    pub(crate) verified: bool,
    /// Why the root is offline, as of the last look at its disk.
    #[serde(skip)]
    pub(crate) offline_reason: Option<super::volume::Presence>,
    #[serde(skip)]
    ext_lookup: HashMap<String, u16>,
    /// Lazily built (parent, name) -> id lookup; see `update.rs`.
    #[serde(skip)]
    pub(crate) child_index: Option<super::update::ChildIndex>,
}

impl Segment {
    pub fn new(root: &str) -> Self {
        Self {
            root: root.to_string(),
            state: RootState::Pending,
            entries: Vec::new(),
            names: String::new(),
            folded: String::new(),
            exts: vec![String::new()],
            scanned_at: 0,
            scan_duration_ms: 0,
            issues: Vec::new(),
            issue_count: 0,
            excluded_count: 0,
            deleted_count: 0,
            root_dev: None,
            updated_at: 0,
            volume_uuid: None,
            verified: false,
            offline_reason: None,
            ext_lookup: HashMap::new(),
            child_index: None,
        }
    }

    /// Rebuild lookup tables that are not serialized. Call after deserializing.
    pub fn rebuild_lookups(&mut self) {
        self.ext_lookup = self
            .exts
            .iter()
            .enumerate()
            .map(|(i, e)| (e.clone(), i as u16))
            .collect();
    }

    /// Number of entry slots, including tombstones.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// Number of live (not deleted) entries.
    pub fn live_len(&self) -> usize {
        self.entries.len() - self.deleted_count as usize
    }

    #[inline]
    pub fn is_deleted(&self, id: u32) -> bool {
        self.entries[id as usize].flags & flags::DELETED != 0
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Append an entry and return its id. `parent` must already exist
    /// (or be `NO_PARENT` for the root entry, which must be pushed first).
    #[allow(clippy::too_many_arguments)]
    pub fn push(
        &mut self,
        parent: u32,
        name: &str,
        kind: EntryKind,
        size: u64,
        mtime: i64,
        flags: u8,
    ) -> u32 {
        debug_assert!(parent == NO_PARENT || (parent as usize) < self.entries.len());
        let id = self.entries.len() as u32;

        // File names are at most 255 bytes on APFS/NTFS; the root entry stores
        // the full root path, which is clamped (display only).
        let name = clamp_utf8(name, u16::MAX as usize);
        // The root entry keeps its full path as `name` (for path rebuilding),
        // but only its last component is searchable.
        let folded = if parent == NO_PARENT {
            fold(
                std::path::Path::new(name)
                    .file_name()
                    .map(|f| f.to_string_lossy())
                    .unwrap_or_default()
                    .as_ref(),
            )
        } else {
            fold(name)
        };
        let folded = clamp_utf8(&folded, u16::MAX as usize);

        let ext = if kind == EntryKind::File || kind == EntryKind::Symlink {
            self.intern_ext(extension_of(name))
        } else {
            0
        };

        let name_off = self.names.len() as u32;
        self.names.push_str(name);
        let folded_off = self.folded.len() as u32;
        self.folded.push_str(folded);

        if let Some(ci) = self.child_index.as_mut() {
            ci.insert(parent, name, id);
        }
        self.entries.push(Entry {
            parent,
            name_off,
            folded_off,
            name_len: name.len() as u16,
            folded_len: folded.len() as u16,
            ext,
            kind,
            flags,
            size,
            mtime,
        });
        id
    }

    fn intern_ext(&mut self, ext: &str) -> u16 {
        if ext.is_empty() {
            return 0;
        }
        let lower = ext.to_lowercase();
        if let Some(&i) = self.ext_lookup.get(&lower) {
            return i;
        }
        if self.exts.len() >= u16::MAX as usize {
            return 0; // pathological: too many distinct extensions
        }
        let i = self.exts.len() as u16;
        self.exts.push(lower.clone());
        self.ext_lookup.insert(lower, i);
        i
    }

    /// Id of an extension (lowercase, without dot), if present in this segment.
    pub fn ext_id(&self, ext: &str) -> Option<u16> {
        self.ext_lookup.get(&ext.to_lowercase()).copied()
    }

    #[inline]
    pub fn name(&self, id: u32) -> &str {
        let e = &self.entries[id as usize];
        &self.names[e.name_off as usize..e.name_off as usize + e.name_len as usize]
    }

    #[inline]
    pub fn folded_name(&self, id: u32) -> &str {
        let e = &self.entries[id as usize];
        &self.folded[e.folded_off as usize..e.folded_off as usize + e.folded_len as usize]
    }

    pub fn ext(&self, id: u32) -> &str {
        &self.exts[self.entries[id as usize].ext as usize]
    }

    /// Rebuild the absolute path of an entry.
    pub fn path(&self, id: u32) -> String {
        let mut parts: Vec<&str> = Vec::new();
        let mut cur = id;
        while cur != NO_PARENT {
            parts.push(self.name(cur));
            cur = self.entries[cur as usize].parent;
        }
        parts.reverse();
        let mut out = String::new();
        for (i, p) in parts.iter().enumerate() {
            if i > 0 && !out.ends_with(std::path::MAIN_SEPARATOR) {
                out.push(std::path::MAIN_SEPARATOR);
            }
            out.push_str(p);
        }
        out
    }

    /// Find the id of a live entry by absolute path, if indexed.
    /// Builds the (parent, name) lookup on first use.
    pub fn find_path(&mut self, path: &str) -> Option<u32> {
        self.resolve(path)
    }

    /// Like `find_path`, without building the lookup (linear per component).
    /// Used by queries, which only hold a shared reference.
    pub fn find_path_linear(&self, path: &str) -> Option<u32> {
        if self.entries.is_empty() {
            return None;
        }
        let root = self.name(0);
        let rest = strip_path_prefix(path, root)?;
        let mut cur: u32 = 0;
        for comp in rest
            .split(['/', std::path::MAIN_SEPARATOR])
            .filter(|c| !c.is_empty())
        {
            let next = self
                .entries
                .iter()
                .enumerate()
                .skip(cur as usize + 1)
                .find(|(i, e)| {
                    e.parent == cur && e.flags & flags::DELETED == 0 && self.name(*i as u32) == comp
                })
                .map(|(i, _)| i as u32)?;
            cur = next;
        }
        Some(cur)
    }

    pub fn record_issue(&mut self, issue: ScanIssue) {
        self.issue_count += 1;
        if self.issues.len() < MAX_ISSUES {
            self.issues.push(issue);
        }
    }

    /// Rough heap footprint, for status reporting.
    pub fn estimated_bytes(&self) -> usize {
        self.entries.len() * std::mem::size_of::<Entry>()
            + self.names.len()
            + self.folded.len()
            + self.exts.iter().map(|e| e.len() + 24).sum::<usize>()
    }
}

/// Return `path` relative to `root` if `path` is `root` or inside it.
pub fn strip_path_prefix<'a>(path: &'a str, root: &str) -> Option<&'a str> {
    let root_trim = root.trim_end_matches(['/', std::path::MAIN_SEPARATOR]);
    let rest = path.strip_prefix(root_trim)?;
    if rest.is_empty() {
        return Some("");
    }
    if rest.starts_with('/') || rest.starts_with(std::path::MAIN_SEPARATOR) {
        Some(rest)
    } else {
        None // e.g. root "/a/b", path "/a/bc"
    }
}

/// Extension of a file name: text after the last '.', excluding a leading dot.
pub fn extension_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(0) | None => "",
        Some(i) => &name[i + 1..],
    }
}

fn clamp_utf8(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Segment {
        let mut s = Segment::new("/r");
        let root = s.push(NO_PARENT, "/r", EntryKind::Dir, 0, 0, 0);
        let docs = s.push(root, "Docs", EntryKind::Dir, 0, 0, 0);
        s.push(docs, "Hợp đồng.PDF", EntryKind::File, 10, 5, 0);
        s.push(root, ".bashrc", EntryKind::File, 1, 1, 0);
        s
    }

    #[test]
    fn rebuilds_paths() {
        let s = sample();
        assert_eq!(s.path(0), "/r");
        assert_eq!(
            s.path(2),
            format!("/r{0}Docs{0}Hợp đồng.PDF", std::path::MAIN_SEPARATOR)
        );
    }

    #[test]
    fn interns_lowercase_extensions() {
        let s = sample();
        assert_eq!(s.ext(2), "pdf");
        assert_eq!(s.ext(3), ""); // dot-file has no extension
        assert_eq!(s.ext(1), ""); // directories have none
        assert!(s.ext_id("PDF").is_some());
    }

    #[test]
    fn folded_names_are_stored() {
        let s = sample();
        assert_eq!(s.folded_name(2), "hop dong.pdf");
    }

    #[test]
    fn finds_paths_and_rejects_sibling_prefixes() {
        let mut s = sample();
        assert_eq!(s.find_path_linear("/r/Docs"), Some(1));
        assert_eq!(s.find_path("/r"), Some(0));
        assert_eq!(s.find_path("/r/Docs"), Some(1));
        assert_eq!(s.find_path("/r/Docs/Hợp đồng.PDF"), Some(2));
        assert_eq!(s.find_path("/rx/Docs"), None);
        assert_eq!(s.find_path("/r/Nope"), None);
    }

    #[test]
    fn lookups_survive_serialization() {
        let s = sample();
        let bytes = bincode::serialize(&s).unwrap();
        let mut back: Segment = bincode::deserialize(&bytes).unwrap();
        back.rebuild_lookups();
        assert!(back.ext_id("pdf").is_some());
        assert_eq!(back.path(2), s.path(2));
    }

    #[test]
    fn issues_are_capped_but_counted() {
        let mut s = Segment::new("/r");
        for i in 0..(MAX_ISSUES + 5) {
            s.record_issue(ScanIssue {
                path: format!("/r/{i}"),
                kind: "io".into(),
                message: String::new(),
            });
        }
        assert_eq!(s.issues.len(), MAX_ISSUES);
        assert_eq!(s.issue_count as usize, MAX_ISSUES + 5);
    }
}
