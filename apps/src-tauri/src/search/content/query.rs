// SmartFile content search — answering queries.
//
// Vietnamese writes every syllable as a word, so files that merely contain
// all words of a query are mostly noise. Files with the whole phrase come
// first, then those with the words close together, then the rest.

use rayon::prelude::*;
use rusqlite::types::Value;
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use super::excerpt::{excerpt, terms, Excerpt, Term};
use super::extract::{Kind, Reader};
use super::manager::ContentIndex;
use super::store::{file_name, open_reader, unpack};
use crate::search::global::manager::{lock, read};
use crate::search::global::scanner::{is_dataless, mtime_secs};
use crate::search::global::store::{strip_path_prefix, RootState};

const DEFAULT_LIMIT: usize = 50;
const MAX_LIMIT: usize = 200;
/// Words may be this far apart to count as "close together".
const NEAR: usize = 10;
/// Excerpts not found by then are left out; `content_excerpt` gets them later.
const EXCERPT_TIME: Duration = Duration::from_millis(60);

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContentQuery {
    /// Words; in "double quotes" only the exact phrase counts.
    pub text: String,
    /// Allowed extensions (lowercase, no dot). Empty = any.
    pub extensions: Vec<String>,
    pub size_min: Option<u64>,
    pub size_max: Option<u64>,
    /// Unix seconds, inclusive.
    pub modified_after: Option<i64>,
    pub modified_before: Option<i64>,
    /// Only files below this absolute path.
    pub scope: Option<String>,
    pub limit: Option<usize>,
}

/// How well a file matches, best first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Match {
    Phrase,
    Near,
    Words,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentResult {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub size: u64,
    pub modified: i64,
    /// The disk holding this file is not connected.
    pub offline: bool,
    pub matched: Match,
    /// `None`: ask for it with `content_excerpt`
    pub excerpt: Option<Excerpt>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchResponse {
    pub results: Vec<ContentResult>,
    /// There are more files than `limit`.
    pub more: bool,
    /// A newer query took over; ignore this answer.
    pub cancelled: bool,
    pub elapsed_ms: f64,
}

struct Found {
    id: i64,
    result: ContentResult,
    /// Order within one kind of match
    rank: usize,
}

/// FTS5 expressions to try in turn.
fn expressions(query: &str, terms: &[Term]) -> Vec<(Match, String)> {
    if terms.is_empty() {
        return Vec::new();
    }
    let word = |t: &Term| format!("\"{}\"{}", t.folded, if t.prefix { "*" } else { "" });
    let phrase = {
        let words: Vec<&str> = terms.iter().map(|t| t.folded.as_str()).collect();
        let prefix = terms.last().is_some_and(|t| t.prefix);
        format!("\"{}\"{}", words.join(" "), if prefix { "*" } else { "" })
    };
    let mut out = vec![(Match::Phrase, phrase)];
    if terms.len() > 1 && !is_quoted(query) {
        let words: Vec<String> = terms.iter().map(word).collect();
        out.push((Match::Near, format!("NEAR({}, {NEAR})", words.join(" "))));
        out.push((Match::Words, words.join(" AND ")));
    }
    out
}

fn is_quoted(query: &str) -> bool {
    let q = query.trim();
    q.len() > 2 && q.starts_with('"') && q.ends_with('"')
}

/// First string after all paths below `folder`: its last character plus one.
fn below(folder: &str) -> (String, String) {
    let folder = folder.trim_end_matches(['/', std::path::MAIN_SEPARATOR]);
    let separator = std::path::MAIN_SEPARATOR;
    let next = char::from_u32(separator as u32 + 1).unwrap_or('\u{10FFFF}');
    (format!("{folder}{separator}"), format!("{folder}{next}"))
}

fn run(
    db: &Connection,
    q: &ContentQuery,
    expression: &str,
    matched: Match,
    limit: usize,
) -> rusqlite::Result<Vec<Found>> {
    let mut sql = String::from(
        "SELECT f.id, f.path, f.ext, f.size, f.mtime
         FROM body JOIN files f ON f.id = body.rowid WHERE body MATCH ?",
    );
    let mut values: Vec<Value> = vec![expression.to_string().into()];
    let mut add = |sql: &mut String, condition: &str, value: Value| {
        sql.push_str(condition);
        values.push(value);
    };
    if let Some(scope) = q.scope.as_deref().filter(|s| !s.is_empty()) {
        let (from, to) = below(scope);
        add(&mut sql, " AND f.path >= ?", from.into());
        add(&mut sql, " AND f.path < ?", to.into());
    }
    for (condition, value) in [
        (" AND f.size >= ?", q.size_min.map(|v| v as i64)),
        (" AND f.size <= ?", q.size_max.map(|v| v as i64)),
        (" AND f.mtime >= ?", q.modified_after),
        (" AND f.mtime <= ?", q.modified_before),
    ] {
        if let Some(value) = value {
            add(&mut sql, condition, value.into());
        }
    }
    if !q.extensions.is_empty() {
        let marks = vec!["?"; q.extensions.len()].join(",");
        sql.push_str(&format!(" AND f.ext IN ({marks})"));
        for e in &q.extensions {
            values.push(e.trim_start_matches('.').to_lowercase().into());
        }
    }
    // Not `ORDER BY rank`: that keeps all matches with their positions in
    // memory (500 MB for a common word in 65,000 files).
    sql.push_str(&format!(" ORDER BY bm25(body), f.mtime DESC LIMIT {limit}"));

    let mut statement = db.prepare_cached(&sql)?;
    let rows = statement.query_map(params_from_iter(values), |r| {
        let path: String = r.get(1)?;
        Ok(ContentResult {
            name: file_name(&path).to_string(),
            path,
            extension: r.get(2)?,
            size: r.get::<_, i64>(3)? as u64,
            modified: r.get(4)?,
            offline: false,
            matched,
            excerpt: None,
        })
        .and_then(|result| Ok((r.get(0)?, result)))
    })?;
    rows.enumerate()
        .map(|(rank, row)| row.map(|(id, result)| Found { id, result, rank }))
        .collect()
}

impl ContentIndex {
    /// Search the text of all files. A new call stops the one before it.
    pub fn search(&self, q: &ContentQuery) -> Result<ContentSearchResponse, String> {
        let start = Instant::now();
        let mut response = ContentSearchResponse::default();
        let number = self.search.latest.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(handle) = lock(&self.search.interrupt).as_ref() {
            handle.interrupt();
        }
        let mut terms = terms(&q.text);
        if is_quoted(&q.text) {
            terms.iter_mut().for_each(|t| t.prefix = false);
        }
        // One letter is in every file
        let letters: usize = terms.iter().map(|t| t.folded.chars().count()).sum();
        if letters < 2 || !self.settings().enabled {
            return Ok(response);
        }
        let limit = q.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);

        let texts;
        let mut found: Vec<Found> = Vec::new();
        {
            let mut connection = lock(&self.search.db);
            if connection.is_none() {
                *connection = open_reader(&self.db_path).map_err(|e| e.to_string())?;
                *lock(&self.search.interrupt) =
                    connection.as_ref().map(Connection::get_interrupt_handle);
            }
            let Some(db) = connection.as_ref() else {
                return Ok(response); // nothing indexed yet
            };
            let mut ids: HashSet<i64> = HashSet::new();
            let outcome = (|| {
                for (matched, expression) in expressions(&q.text, &terms) {
                    if self.search.latest.load(Ordering::SeqCst) != number {
                        return Err(cancelled());
                    }
                    // One more than wanted tells whether there are more. Files
                    // found before can be among them.
                    for f in run(db, q, &expression, matched, limit + 1 + ids.len())? {
                        if ids.insert(f.id) {
                            found.push(f);
                        }
                    }
                    if found.len() > limit {
                        break;
                    }
                }
                response.more = found.len() > limit;
                found.truncate(limit);
                stored_texts(db, &found)
            })();
            texts = match outcome {
                Ok(texts) => texts,
                Err(e) if is_cancelled(&e) => {
                    response.cancelled = true;
                    return Ok(response);
                }
                Err(e) => {
                    // The database may have been replaced: open it again
                    *lock(&self.search.interrupt) = None;
                    *connection = None;
                    return Err(format!("content search: {e}"));
                }
            };
        }

        let max = self.settings().max_text();
        let offline = self.offline_roots();
        let deadline = start.elapsed() + EXCERPT_TIME;
        found.par_iter_mut().zip(texts).for_each(|(f, stored)| {
            f.result.offline = offline
                .iter()
                .any(|root| strip_path_prefix(&f.result.path, root).is_some());
            let late = || start.elapsed() > deadline;
            if late() || self.search.latest.load(Ordering::SeqCst) != number {
                return;
            }
            let text = match stored {
                Some(packed) => unpack(&packed),
                None if f.result.offline => None,
                None => reread(&f.result, max),
            };
            if !late() {
                f.result.excerpt = text.and_then(|t| excerpt(&t, &terms));
            }
        });

        // Accents that were typed on purpose decide within each kind of match
        if terms.iter().any(|t| t.exact != t.folded) {
            found.sort_by_key(|f| {
                let exact = f.result.excerpt.as_ref().is_some_and(|e| e.exact);
                (f.result.matched, !exact, f.rank)
            });
        }
        response.results = found.into_iter().map(|f| f.result).collect();
        response.cancelled = self.search.latest.load(Ordering::SeqCst) != number;
        response.elapsed_ms = start.elapsed().as_secs_f64() * 1e3;
        Ok(response)
    }

    /// The matching passage of one file, however long it takes.
    pub fn excerpt(&self, path: &str, query: &str) -> Result<Option<Excerpt>, String> {
        if !self.settings().enabled {
            return Ok(None);
        }
        let Some(db) = open_reader(&self.db_path).map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        // Only files of the index: this must not become a way to read others
        let row = db.query_row(
            "SELECT size, mtime, text FROM files WHERE path = ?1 AND problem = 0",
            [path],
            |r| {
                Ok((
                    r.get::<_, i64>(0)? as u64,
                    r.get(1)?,
                    r.get::<_, Option<Vec<u8>>>(2)?,
                ))
            },
        );
        let (size, modified, stored) = match row {
            Ok(row) => row,
            Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        let text = match stored {
            Some(packed) => unpack(&packed),
            None => read_again(path, size, modified, self.settings().max_text()),
        };
        Ok(text.and_then(|t| excerpt(&t, &terms(query))))
    }

    fn offline_roots(&self) -> Vec<String> {
        self.names
            .snapshot()
            .iter()
            .filter_map(|s| {
                let s = read(s);
                (s.state == RootState::Offline).then(|| s.root.clone())
            })
            .collect()
    }
}

/// Texts kept in the index, in the order of `found`.
fn stored_texts(db: &Connection, found: &[Found]) -> rusqlite::Result<Vec<Option<Vec<u8>>>> {
    let mut statement = db.prepare_cached("SELECT text FROM files WHERE id = ?1")?;
    found
        .iter()
        .map(|f| statement.query_row([f.id], |r| r.get(0)))
        .collect()
}

fn reread(r: &ContentResult, max: usize) -> Option<String> {
    read_again(&r.path, r.size, r.modified, max)
}

/// Text files are not kept, so their excerpt comes from the file itself,
/// unless it has changed or has moved to the cloud since.
fn read_again(path: &str, size: u64, modified: i64, max: usize) -> Option<String> {
    let path = Path::new(path);
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || is_dataless(&meta) || meta.len() != size || mtime_secs(&meta) != modified
    {
        return None;
    }
    Reader::new()
        .read(path, Kind::Text, max)
        .ok()
        .map(|e| e.text)
}

fn cancelled() -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(
        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_INTERRUPT),
        None,
    )
}

fn is_cancelled(e: &rusqlite::Error) -> bool {
    e.sqlite_error_code() == Some(rusqlite::ErrorCode::OperationInterrupted)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expressions_from_strict_to_loose() {
        let of = |q: &str| -> Vec<String> {
            expressions(q, &terms(q))
                .into_iter()
                .map(|(_, e)| e)
                .collect()
        };
        assert_eq!(of("Hợp"), ["\"hop\"*"]);
        assert_eq!(
            of("hợp đồng "),
            [
                "\"hop dong\"",
                "NEAR(\"hop\" \"dong\", 10)",
                "\"hop\" AND \"dong\""
            ]
        );
        assert_eq!(
            of("a OR b*"),
            [
                "\"a or b\"",
                "NEAR(\"a\" \"or\" \"b\", 10)",
                "\"a\" AND \"or\" AND \"b\""
            ]
        );
        assert!(of("\" ' ; --").is_empty());
        assert_eq!(expressions("\"hop dong\"", &terms("\"hop dong\"")).len(), 1);
    }

    #[test]
    fn scope_bounds() {
        let sep = std::path::MAIN_SEPARATOR;
        let (from, to) = below(&format!("{sep}a{sep}b{sep}"));
        let inside = format!("{sep}a{sep}b{sep}\u{10FFFF}x");
        let beside = format!("{sep}a{sep}b-other{sep}x");
        assert!(from <= inside && inside < to);
        assert!(!(from <= beside && beside < to));
        assert!(below("/").0.len() == 1);
    }
}
