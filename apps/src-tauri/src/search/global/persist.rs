// SmartFile Global Index — on-disk snapshot.
//
// Format: 8-byte magic, u32 version, then a bincode-encoded `Snapshot`.
// Written atomically (temp file + rename) so a crash never leaves a torn file.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

use super::store::{Entry, RootState, ScanIssue, Segment};

const MAGIC: &[u8; 8] = b"SMFIDX\0\0";
/// 2: tombstones, root_dev, updated_at. 3: volume_uuid.
pub const VERSION: u32 = 3;

#[derive(Serialize, Deserialize)]
pub struct Snapshot {
    pub segments: Vec<Segment>,
}

/// `Segment` as written by version 2. Bincode stores fields by position, so
/// this must keep the exact field order and types of that version.
#[derive(Deserialize)]
struct SegmentV2 {
    root: String,
    state: RootState,
    entries: Vec<Entry>,
    names: String,
    folded: String,
    exts: Vec<String>,
    scanned_at: u64,
    scan_duration_ms: u64,
    issues: Vec<ScanIssue>,
    issue_count: u64,
    excluded_count: u64,
    deleted_count: u64,
    root_dev: Option<u64>,
    updated_at: u64,
}

#[derive(Deserialize)]
struct SnapshotV2 {
    segments: Vec<SegmentV2>,
}

impl From<SegmentV2> for Segment {
    fn from(old: SegmentV2) -> Self {
        let mut s = Segment::new(&old.root);
        s.state = old.state;
        s.entries = old.entries;
        s.names = old.names;
        s.folded = old.folded;
        s.exts = old.exts;
        s.scanned_at = old.scanned_at;
        s.scan_duration_ms = old.scan_duration_ms;
        s.issues = old.issues;
        s.issue_count = old.issue_count;
        s.excluded_count = old.excluded_count;
        s.deleted_count = old.deleted_count;
        s.root_dev = old.root_dev;
        s.updated_at = old.updated_at;
        s
    }
}

pub fn index_path() -> PathBuf {
    super::settings::data_dir().join("global_index.bin")
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    let result = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("write {}: {e}", path.display()));
    }
    Ok(())
}

pub fn save(path: &Path, segments: &[&Segment]) -> Result<u64, String> {
    // Serialize borrowed segments without cloning them.
    #[derive(Serialize)]
    struct SnapshotRef<'a> {
        segments: &'a [&'a Segment],
    }
    let body = bincode::serialize(&SnapshotRef { segments }).map_err(|e| e.to_string())?;
    let mut bytes = Vec::with_capacity(body.len() + 12);
    bytes.extend_from_slice(MAGIC);
    bytes.extend_from_slice(&VERSION.to_le_bytes());
    bytes.extend_from_slice(&body);
    atomic_write(path, &bytes)?;
    Ok(bytes.len() as u64)
}

/// Decode what `bincode::serialize` wrote. Leftover bytes are an error: they
/// mean the body does not have the layout its version number promises.
fn decode<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, String> {
    use bincode::Options;
    bincode::DefaultOptions::new()
        .with_fixint_encoding()
        .deserialize(body)
        .map_err(|e| e.to_string())
}

/// Load a snapshot. Returns `Ok(None)` when there is no file, `Err` when the
/// file exists but is unreadable or from an unknown version (caller rescans).
/// Version 2 files are converted; their volume is not known yet.
pub fn load(path: &Path) -> Result<Option<Vec<Segment>>, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if bytes.len() < 12 || &bytes[..8] != MAGIC {
        return Err("not a SmartFile index file".into());
    }
    let version = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]);
    let body = &bytes[12..];
    let mut segments = match version {
        VERSION => decode::<Snapshot>(body)?.segments,
        2 => decode::<SnapshotV2>(body)?
            .segments
            .into_iter()
            .map(Segment::from)
            .collect(),
        _ => return Err(format!("index version {version}, expected {VERSION}")),
    };
    for s in &mut segments {
        s.rebuild_lookups();
    }
    Ok(Some(segments))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::global::store::{EntryKind, NO_PARENT};

    #[test]
    fn round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("idx.bin");
        let mut s = Segment::new("/r");
        let root = s.push(NO_PARENT, "/r", EntryKind::Dir, 0, 0, 0);
        s.push(root, "a.PDF", EntryKind::File, 3, 4, 0);
        save(&path, &[&s]).unwrap();
        let back = load(&path).unwrap().unwrap();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].path(1), s.path(1));
        assert!(back[0].ext_id("pdf").is_some());
    }

    #[test]
    fn volume_uuid_is_saved() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("idx.bin");
        let mut s = Segment::new("/r");
        s.push(NO_PARENT, "/r", EntryKind::Dir, 0, 0, 0);
        s.volume_uuid = Some("U-1".into());
        save(&path, &[&s.compact()]).unwrap();
        let back = load(&path).unwrap().unwrap();
        assert_eq!(back[0].volume_uuid.as_deref(), Some("U-1"));
    }

    // The file was written by the real version 2 code, not by this module.
    #[test]
    fn version_2_file_is_read_without_losing_anything() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("idx.bin");
        std::fs::write(&path, include_bytes!("testdata/index_v2.bin")).unwrap();
        let check = |s: &Segment| {
            assert_eq!((s.root.as_str(), s.state), ("/r", RootState::Ready));
            assert_eq!((s.len(), s.live_len()), (4, 3));
            assert_eq!(s.name(2), "Hợp đồng.PDF");
            assert_eq!(s.folded_name(2), "hop dong.pdf");
            assert_eq!(s.ext_id("pdf"), Some(s.entries[2].ext));
            assert_eq!((s.entries[2].size, s.entries[2].mtime), (3, 4));
            assert!(s.is_deleted(3));
            assert_eq!((s.scanned_at, s.scan_duration_ms), (1000, 7));
            assert_eq!((s.excluded_count, s.issue_count), (2, 1));
            assert_eq!(s.issues[0].path, "/r/x");
            assert_eq!((s.root_dev, s.updated_at), (Some(42), 2000));
            assert_eq!(s.volume_uuid, None);
        };
        let old = load(&path).unwrap().unwrap();
        check(&old[0]);
        // Saved again, it is a version 3 file with the same content.
        save(&path, &[&old[0]]).unwrap();
        assert_eq!(std::fs::read(&path).unwrap()[8], 3);
        check(&load(&path).unwrap().unwrap()[0]);
    }

    #[test]
    fn body_that_does_not_match_its_version_is_rejected() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("idx.bin");
        let mut s = Segment::new("/r");
        s.push(NO_PARENT, "/r", EntryKind::Dir, 0, 0, 0);
        s.volume_uuid = Some("U-1".into());
        save(&path, &[&s]).unwrap();
        let mut bytes = std::fs::read(&path).unwrap();
        bytes[8] = 2; // claims to be version 2
        std::fs::write(&path, bytes).unwrap();
        assert!(load(&path).is_err());
    }

    #[test]
    fn missing_file_is_none_and_garbage_is_error() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(load(&tmp.path().join("nope.bin")).unwrap().is_none());
        let bad = tmp.path().join("bad.bin");
        std::fs::write(&bad, b"hello world, not an index").unwrap();
        assert!(load(&bad).is_err());
    }

    #[test]
    fn other_version_is_rejected() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("v.bin");
        let mut bytes = MAGIC.to_vec();
        bytes.extend_from_slice(&(VERSION + 1).to_le_bytes());
        std::fs::write(&p, bytes).unwrap();
        assert!(load(&p).unwrap_err().contains("index version"));
    }
}
