// SmartFile Global Index — on-disk snapshot.
//
// Format: 8-byte magic, u32 version, then a bincode-encoded `Snapshot`.
// Written atomically (temp file + rename) so a crash never leaves a torn file.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

use super::store::Segment;

const MAGIC: &[u8; 8] = b"SMFIDX\0\0";
pub const VERSION: u32 = 2; // 2: tombstones, root_dev, updated_at

#[derive(Serialize, Deserialize)]
pub struct Snapshot {
    pub segments: Vec<Segment>,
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

/// Load a snapshot. Returns `Ok(None)` when there is no file, `Err` when the
/// file exists but is unreadable or from another version (caller rescans).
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
    if version != VERSION {
        return Err(format!("index version {version}, expected {VERSION}"));
    }
    let snap: Snapshot = bincode::deserialize(&bytes[12..]).map_err(|e| e.to_string())?;
    let mut segments = snap.segments;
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
        assert!(load(&p).is_err());
    }
}
