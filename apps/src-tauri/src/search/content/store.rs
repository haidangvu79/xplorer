// SmartFile content search — the database.
//
// SQLite with an FTS5 table that keeps only the index, not the text. The
// indexed text is folded like file names are, so accents do not matter. The
// text of PDF and Office files is kept next to it, compressed, for excerpts.
// Everything here can be read again from the files: a database that is damaged
// or from another version is replaced by an empty one.

use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tracing::warn;

use super::extract::{Extraction, Kind, Problem};
use crate::search::global::fold::fold;
use crate::search::global::store::extension_of;

/// Raise when the tables change, or when files should be read again because
/// the readers got better.
const VERSION: i64 = 1;

const SCHEMA: &str = "
    CREATE TABLE files(
        id INTEGER PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        ext TEXT NOT NULL,
        kind INTEGER NOT NULL,
        size INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        -- 0, or why there is no text (see Problem)
        problem INTEGER NOT NULL,
        truncated INTEGER NOT NULL,
        indexed_at INTEGER NOT NULL,
        text BLOB
    );
    CREATE INDEX files_problem ON files(problem) WHERE problem <> 0;
    CREATE VIRTUAL TABLE body USING fts5(text, content='', contentless_delete=1);
";

/// What the database knows about a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub id: i64,
    pub kind: Option<Kind>,
    pub size: u64,
    pub mtime: i64,
    pub problem: Option<Problem>,
    pub indexed_at: u64,
}

pub enum Change {
    Put {
        path: String,
        kind: Kind,
        size: u64,
        mtime: i64,
        result: Extraction,
    },
    /// The same file under another name
    Move {
        id: i64,
        path: String,
    },
    Remove {
        id: i64,
    },
}

pub struct Store {
    db: Connection,
    path: PathBuf,
}

type Result<T> = rusqlite::Result<T>;

impl Store {
    pub fn open(path: &Path) -> std::result::Result<Self, String> {
        match Self::try_open(path) {
            Ok(Some(store)) => return Ok(store),
            Ok(None) => {}
            // Someone else is writing: that database is fine
            Err(e) if is_busy(&e) => return Err(e.to_string()),
            Err(e) => warn!("[ContentIndex] starting over, the index cannot be read: {e}"),
        }
        remove_files(path)?;
        match Self::try_open(path) {
            Ok(Some(store)) => Ok(store),
            Ok(None) => Err("the new content index has a wrong version".into()),
            Err(e) => Err(format!("cannot create the content index: {e}")),
        }
    }

    /// `None`: written by another version.
    fn try_open(path: &Path) -> Result<Option<Self>> {
        make_private(path);
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        // Before the first table: it cannot be changed afterwards
        db.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.pragma_update(None, "cache_size", -16_000)?;
        db.pragma_update(None, "journal_size_limit", 16 << 20)?;
        let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get(0))?;
        if tables == 0 {
            db.execute_batch(&format!(
                "BEGIN; {SCHEMA} PRAGMA user_version = {VERSION}; COMMIT;"
            ))?;
        } else if version != VERSION {
            return Ok(None);
        }
        Ok(Some(Store {
            db,
            path: path.to_path_buf(),
        }))
    }

    pub fn rows(&self) -> Result<HashMap<String, Row>> {
        let mut statement = self
            .db
            .prepare("SELECT path, id, kind, size, mtime, problem, indexed_at FROM files")?;
        let rows = statement.query_map([], |r| {
            Ok((
                r.get(0)?,
                Row {
                    id: r.get(1)?,
                    kind: Kind::from_id(r.get(2)?),
                    size: r.get::<_, i64>(3)? as u64,
                    mtime: r.get(4)?,
                    problem: Problem::from_id(r.get(5)?),
                    indexed_at: r.get::<_, i64>(6)? as u64,
                },
            ))
        })?;
        rows.collect()
    }

    /// Apply all changes, or none of them.
    pub fn apply(&mut self, changes: &[Change], now: u64) -> Result<()> {
        let tx = self.db.transaction()?;
        for change in changes {
            match change {
                Change::Put {
                    path,
                    kind,
                    size,
                    mtime,
                    result,
                } => {
                    let old: Option<i64> = tx
                        .prepare_cached("SELECT id FROM files WHERE path = ?1")?
                        .query_row([path], |r| r.get(0))
                        .optional()?;
                    if let Some(id) = old {
                        remove(&tx, id)?;
                    }
                    let kept = match result {
                        Ok(e) if kind.keeps_text() => Some(pack(&e.text)),
                        _ => None,
                    };
                    tx.prepare_cached(
                        "INSERT INTO files(id, path, ext, kind, size, mtime, problem, truncated, indexed_at, text)
                         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    )?
                    .execute(params![
                        old,
                        path,
                        extension_of(file_name(path)).to_lowercase(),
                        kind.id(),
                        *size as i64,
                        mtime,
                        result.as_ref().err().map_or(0, |p| p.id()),
                        result.as_ref().is_ok_and(|e| e.truncated),
                        now as i64,
                        kept,
                    ])?;
                    if let Ok(e) = result {
                        tx.prepare_cached("INSERT INTO body(rowid, text) VALUES(?1, ?2)")?
                            .execute(params![tx.last_insert_rowid(), fold(&e.text)])?;
                    }
                }
                Change::Move { id, path } => {
                    // Something else may have been at the new place
                    let other: Option<i64> = tx
                        .prepare_cached("SELECT id FROM files WHERE path = ?1 AND id <> ?2")?
                        .query_row(params![path, id], |r| r.get(0))
                        .optional()?;
                    if let Some(other) = other {
                        remove(&tx, other)?;
                    }
                    tx.prepare_cached("UPDATE files SET path = ?1 WHERE id = ?2")?
                        .execute(params![path, id])?;
                }
                Change::Remove { id } => remove(&tx, *id)?,
            }
        }
        tx.commit()
    }

    /// Have files read again that were cut at the text limit.
    pub fn forget_truncated(&self) -> Result<usize> {
        self.db.execute(
            "UPDATE files SET mtime = -1, indexed_at = 0 WHERE truncated = 1",
            [],
        )
    }

    /// Bytes on disk, with what is not yet merged into the main file.
    pub fn size(&self) -> u64 {
        ["", "-wal"]
            .iter()
            .filter_map(|suffix| std::fs::metadata(beside(&self.path, suffix)).ok())
            .map(|m| m.len())
            .sum()
    }

    /// Give back space and speed after many changes. Quick when there is
    /// nothing to do.
    pub fn tidy(&self) -> Result<()> {
        self.db.execute_batch(
            "INSERT INTO body(body, rank) VALUES('merge', 200); PRAGMA incremental_vacuum(2000);",
        )?;
        // Answers with a row, which `execute_batch` does not mind either way
        self.db
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
    }

    /// Files without text and why, newest first.
    pub fn problems(&self, only: Option<Problem>, limit: usize) -> Result<Vec<(String, Problem)>> {
        let mut statement = self.db.prepare(
            "SELECT path, problem FROM files WHERE problem <> 0 AND (?1 = 0 OR problem = ?1)
             ORDER BY mtime DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![only.map_or(0, |p| p.id()), limit as i64], |r| {
            Ok((r.get(0)?, Problem::from_id(r.get(1)?)))
        })?;
        rows.filter_map(|r| match r {
            Ok((path, Some(problem))) => Some(Ok((path, problem))),
            Ok((_, None)) => None,
            Err(e) => Some(Err(e)),
        })
        .collect()
    }
}

fn remove(db: &Connection, id: i64) -> Result<()> {
    db.prepare_cached("DELETE FROM body WHERE rowid = ?1")?
        .execute([id])?;
    db.prepare_cached("DELETE FROM files WHERE id = ?1")?
        .execute([id])?;
    Ok(())
}

pub(super) fn is_busy(e: &rusqlite::Error) -> bool {
    matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
    )
}

/// Connection for searches; `None` if there is no index.
pub fn open_reader(path: &Path) -> Result<Option<Connection>> {
    if !path.exists() {
        return Ok(None);
    }
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(1))?;
    db.pragma_update(None, "query_only", true)?;
    db.pragma_update(None, "cache_size", -32_000)?;
    Ok(Some(db))
}

/// SQLite adds these endings to the full name of the database.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// Delete the database and what SQLite keeps next to it.
pub fn remove_files(path: &Path) -> std::result::Result<(), String> {
    for suffix in ["", "-wal", "-shm"] {
        match std::fs::remove_file(beside(path, suffix)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("cannot delete the content index: {e}"));
            }
            _ => {}
        }
    }
    Ok(())
}

/// The index holds what is written in private files: nobody else may read it.
/// SQLite gives its other files the same permissions.
fn make_private(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(path);
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = path; // the user's own data folder is private on Windows
}

pub(super) fn file_name(path: &str) -> &str {
    path.rsplit(['/', std::path::MAIN_SEPARATOR])
        .next()
        .unwrap_or(path)
}

fn pack(text: &str) -> Vec<u8> {
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    // Writing to memory does not fail
    let _ = z.write_all(text.as_bytes());
    z.finish().unwrap_or_default()
}

pub(super) fn unpack(bytes: &[u8]) -> Option<String> {
    let mut text = String::new();
    flate2::read::ZlibDecoder::new(bytes)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::super::extract::Extracted;
    use super::*;

    fn put(path: &str, kind: Kind, text: &str) -> Change {
        Change::Put {
            path: path.into(),
            kind,
            size: text.len() as u64,
            mtime: 7,
            result: Ok(Extracted {
                text: text.into(),
                truncated: false,
            }),
        }
    }

    fn matches(store: &Store, query: &str) -> Vec<String> {
        let mut s = store
            .db
            .prepare("SELECT path FROM body JOIN files ON files.id = body.rowid WHERE body MATCH ?1 ORDER BY path")
            .unwrap();
        let rows = s.query_map([query], |r| r.get(0)).unwrap();
        rows.map(rusqlite::Result::unwrap).collect()
    }

    fn open() -> (tempfile::TempDir, PathBuf, Store) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("content.db");
        let store = Store::open(&path).unwrap();
        (dir, path, store)
    }

    #[test]
    fn put_replace_move_remove() {
        let (_dir, path, mut s) = open();
        s.apply(
            &[
                put("/d/a.pdf", Kind::Pdf, "Hợp đồng thuê nhà"),
                put("/d/b.TXT", Kind::Text, "hợp đồng mua bán"),
            ],
            100,
        )
        .unwrap();
        assert_eq!(matches(&s, "hop dong"), ["/d/a.pdf", "/d/b.TXT"]);
        assert_eq!(matches(&s, "\"dong thue\""), ["/d/a.pdf"]);

        // Replacing a file takes its old words away
        s.apply(&[put("/d/a.pdf", Kind::Pdf, "Biên bản")], 101)
            .unwrap();
        assert_eq!(matches(&s, "hop"), ["/d/b.TXT"]);
        assert_eq!(matches(&s, "bien"), ["/d/a.pdf"]);

        let rows = s.rows().unwrap();
        assert_eq!(rows.len(), 2);
        let (a, b) = (rows["/d/a.pdf"].clone(), rows["/d/b.TXT"].clone());
        assert_eq!((a.kind, a.mtime, a.indexed_at), (Some(Kind::Pdf), 7, 101));

        // Moving onto another file replaces that one
        s.apply(
            &[Change::Move {
                id: a.id,
                path: "/d/b.TXT".into(),
            }],
            102,
        )
        .unwrap();
        assert_eq!(matches(&s, "bien"), ["/d/b.TXT"]);
        assert_eq!(matches(&s, "hop"), [""; 0]);
        assert!(!s.rows().unwrap().values().any(|r| r.id == b.id));

        s.apply(&[Change::Remove { id: a.id }], 103).unwrap();
        assert!(s.rows().unwrap().is_empty());
        assert_eq!(matches(&s, "bien"), [""; 0]);
        assert!(s.size() > 100, "counts what is not merged yet");
        s.tidy().unwrap();

        // Kept after closing
        s.apply(&[put("/d/c.md", Kind::Text, "giữ lại")], 104)
            .unwrap();
        drop(s);
        assert_eq!(
            matches(&Store::open(&path).unwrap(), "giu lai"),
            ["/d/c.md"]
        );
    }

    #[test]
    fn text_is_kept_only_where_reading_it_again_is_slow() {
        let (_dir, _path, mut s) = open();
        s.apply(
            &[
                put("/a.pdf", Kind::Pdf, "có dấu"),
                put("/b.txt", Kind::Text, "x"),
            ],
            1,
        )
        .unwrap();
        let blob = |path: &str| -> Option<Vec<u8>> {
            s.db.query_row("SELECT text FROM files WHERE path = ?1", [path], |r| {
                r.get(0)
            })
            .unwrap()
        };
        assert_eq!(unpack(&blob("/a.pdf").unwrap()).as_deref(), Some("có dấu"));
        assert_eq!(blob("/b.txt"), None);
        assert_eq!(unpack(b"broken"), None);
    }

    #[test]
    fn problems_are_listed_by_reason() {
        let (_dir, _path, mut s) = open();
        let bad = |path: &str, mtime, problem| Change::Put {
            path: path.into(),
            kind: Kind::Pdf,
            size: 1,
            mtime,
            result: Err(problem),
        };
        s.apply(
            &[
                bad("/scan.pdf", 1, Problem::NoText),
                bad("/new-scan.pdf", 2, Problem::NoText),
                bad("/secret.pdf", 3, Problem::Locked),
                put("/ok.txt", Kind::Text, "ok"),
            ],
            1,
        )
        .unwrap();
        assert_eq!(s.problems(None, 10).unwrap().len(), 3);
        assert_eq!(
            s.problems(Some(Problem::NoText), 1).unwrap(),
            [("/new-scan.pdf".to_string(), Problem::NoText)]
        );
        assert_eq!(
            s.rows().unwrap()["/secret.pdf"].problem,
            Some(Problem::Locked)
        );
    }

    #[test]
    fn a_failed_batch_changes_nothing() {
        let (_dir, _path, mut s) = open();
        s.apply(&[put("/a.txt", Kind::Text, "one")], 1).unwrap();
        s.db.execute_batch(
            "CREATE TEMP TRIGGER stop BEFORE INSERT ON files WHEN NEW.path = '/bad' BEGIN SELECT RAISE(ABORT, 'no'); END;",
        )
        .unwrap();
        assert!(s
            .apply(
                &[
                    put("/a.txt", Kind::Text, "two"),
                    put("/bad", Kind::Text, "x")
                ],
                2
            )
            .is_err());
        assert_eq!(matches(&s, "one"), ["/a.txt"]);
        assert_eq!(matches(&s, "two"), [""; 0]);
    }

    #[test]
    fn a_damaged_or_foreign_database_is_replaced() {
        let (_dir, path, mut s) = open();
        s.apply(&[put("/a.txt", Kind::Text, "one")], 1).unwrap();
        s.db.pragma_update(None, "user_version", 99).unwrap();
        drop(s);
        assert!(Store::open(&path).unwrap().rows().unwrap().is_empty());
        std::fs::write(&path, "this is not a database, not even close").unwrap();
        assert!(Store::open(&path).unwrap().rows().unwrap().is_empty());
        remove_files(&path).unwrap();
        remove_files(&path).unwrap();
        assert!(open_reader(&path).unwrap().is_none());
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_read_the_index() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, _path, mut s) = open();
        s.apply(&[put("/a.txt", Kind::Text, "one")], 1).unwrap();
        for file in std::fs::read_dir(dir.path()).unwrap() {
            let file = file.unwrap();
            let mode = file.metadata().unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0, "{:?}", file.file_name());
        }
    }
}
