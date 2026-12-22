// SmartFile content search — deciding what to read.
//
// The name index knows which files exist, the database which have been read.
// Comparing the two covers every kind of change at once: new, changed, moved
// and deleted files, folders that were excluded, kinds that were switched off,
// and whatever happened while the app was closed.

use std::collections::{HashMap, HashSet};

use super::extract::{Kind, Problem};
use super::settings::ContentSettings;
use super::store::{file_name, Row};
use crate::search::global::store::strip_path_prefix;

/// Seconds a file must be left alone: modification times are whole seconds,
/// so a second change within the same one would go unnoticed.
const SETTLE: i64 = 2;
/// Seconds between two readings of the same file: files that are written all
/// the time (logs) would otherwise be read all the time.
const REST: u64 = 5;
const REST_LARGE: u64 = 300;
const LARGE: u64 = 1 << 20;

/// A file that should be in the index.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub path: String,
    pub kind: Kind,
    pub size: u64,
    pub mtime: i64,
    /// Its content is not on this disk. Reading it would download it, but
    /// what was read before stays valid.
    pub cloud: bool,
}

#[derive(Debug, Clone)]
pub struct Root {
    pub path: String,
    /// The name index is complete here: a file it does not know is gone. Not
    /// so while a disk is away or before the first scan.
    pub complete: bool,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// Files to read, the most interesting first
    pub read: Vec<Candidate>,
    /// Files known to be too large
    pub too_large: Vec<Candidate>,
    /// (row, new path)
    pub moved: Vec<(i64, String)>,
    pub removed: Vec<i64>,
    /// Files that changed but should rest, and when to look again (Unix time)
    pub resting: usize,
    pub look_again: Option<u64>,
    // -- what is in the database and up to date
    pub done: usize,
    pub problems: HashMap<Problem, usize>,
    /// Files in the cloud that were not read before
    pub cloud_only: usize,
    /// Files of disks that are not connected
    pub offline: usize,
}

pub struct Context<'a> {
    pub settings: &'a ContentSettings,
    pub roots: &'a [Root],
    /// Unix time
    pub now: u64,
    /// When the app started: files it could not open before get another chance
    pub started: u64,
}

pub fn plan(candidates: Vec<Candidate>, rows: &HashMap<String, Row>, cx: &Context) -> Plan {
    let mut plan = Plan::default();
    let mut known: HashSet<&str> = HashSet::with_capacity(candidates.len());
    let mut new: Vec<Candidate> = Vec::new();
    for c in candidates {
        let Some((path, row)) = rows.get_key_value(&c.path) else {
            new.push(c);
            continue;
        };
        known.insert(path);
        let too_large = cx.settings.too_large(c.kind, c.size);
        let same = row.size == c.size && row.mtime == c.mtime && row.kind == Some(c.kind);
        let retry = match row.problem {
            Some(Problem::TooLarge) => !too_large,
            Some(Problem::Unreadable) => row.indexed_at < cx.started,
            _ => too_large, // the limit was lowered
        };
        if same && (!retry || c.cloud) {
            plan.count(row);
        } else if c.cloud {
            plan.cloud_only += 1;
            plan.removed.push(row.id);
        } else if too_large {
            plan.too_large.push(c);
        } else {
            let rest = if c.size > LARGE { REST_LARGE } else { REST };
            let ready = if row.problem.is_some() {
                0
            } else {
                row.indexed_at + rest
            };
            plan.queue(c, ready, cx.now);
        }
    }

    // Rows without a file. Never drop what belongs to a disk that is away.
    let mut missing: Vec<(&String, &Row)> = Vec::new();
    for (path, row) in rows {
        if known.contains(path.as_str()) {
            continue;
        }
        let root = cx
            .roots
            .iter()
            .find(|r| strip_path_prefix(path, &r.path).is_some());
        if root.is_none_or(|r| r.complete) {
            missing.push((path, row));
        } else {
            plan.offline += 1;
        }
    }

    // A file that disappeared here and one that appeared there with the same
    // size, date and kind is the same file, if there is only one of each.
    type Identity<'a> = (u64, i64, Option<Kind>, &'a str);
    let mut by_identity: HashMap<Identity, Vec<&Row>> = HashMap::new();
    let mut arrivals: HashMap<Identity, usize> = HashMap::new();
    let extension = |path: &'_ str| -> usize {
        file_name(path)
            .rfind('.')
            .map_or(0, |i| path.len() - file_name(path).len() + i)
    };
    for (path, row) in &missing {
        let id = (row.size, row.mtime, row.kind, &path[extension(path)..]);
        by_identity.entry(id).or_default().push(row);
    }
    for c in &new {
        let id = (c.size, c.mtime, Some(c.kind), &c.path[extension(&c.path)..]);
        *arrivals.entry(id).or_default() += 1;
    }
    let mut moved: HashMap<String, &Row> = HashMap::new();
    for c in &new {
        let id = (c.size, c.mtime, Some(c.kind), &c.path[extension(&c.path)..]);
        if let Some([row]) = by_identity.get(&id).map(Vec::as_slice) {
            if c.size > 0 && arrivals[&id] == 1 {
                moved.insert(c.path.clone(), row);
            }
        }
    }
    let kept: HashSet<i64> = moved.values().map(|row| row.id).collect();
    plan.removed.extend(
        missing
            .iter()
            .map(|(_, row)| row.id)
            .filter(|id| !kept.contains(id)),
    );
    for c in new {
        if let Some(row) = moved.remove(&c.path) {
            plan.count(row);
            plan.moved.push((row.id, c.path));
        } else if c.cloud {
            plan.cloud_only += 1;
        } else if cx.settings.too_large(c.kind, c.size) {
            plan.too_large.push(c);
        } else {
            plan.queue(c, 0, cx.now);
        }
    }

    // Documents before notes before code, the newest first
    let order = |kind| Kind::ALL.iter().position(|k| *k == kind);
    plan.read
        .sort_by_key(|c| (order(c.kind), std::cmp::Reverse(c.mtime)));
    plan
}

impl Plan {
    /// A file that needs nothing.
    fn count(&mut self, row: &Row) {
        match row.problem {
            Some(p) => *self.problems.entry(p).or_default() += 1,
            None => self.done += 1,
        }
    }

    fn queue(&mut self, c: Candidate, ready: u64, now: u64) {
        // A date in the future is as settled as it will get
        let settled = if c.mtime > now as i64 {
            0
        } else {
            (c.mtime + SETTLE).max(0) as u64
        };
        let ready = ready.max(settled);
        if ready <= now {
            self.read.push(c);
        } else {
            self.resting += 1;
            self.look_again = Some(self.look_again.map_or(ready, |t| t.min(ready)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_000_000;

    fn file(path: &str, kind: Kind, size: u64, mtime: i64) -> Candidate {
        Candidate {
            path: path.into(),
            kind,
            size,
            mtime,
            cloud: false,
        }
    }

    fn rows(files: &[(&str, Kind, u64, i64)]) -> HashMap<String, Row> {
        files
            .iter()
            .enumerate()
            .map(|(i, (path, kind, size, mtime))| {
                let row = Row {
                    id: i as i64 + 1,
                    kind: Some(*kind),
                    size: *size,
                    mtime: *mtime,
                    problem: None,
                    indexed_at: 500,
                };
                (path.to_string(), row)
            })
            .collect()
    }

    fn go(files: Vec<Candidate>, rows: &HashMap<String, Row>, complete: bool) -> Plan {
        let settings = ContentSettings::default();
        let roots = [Root {
            path: "/home".into(),
            complete,
        }];
        let cx = Context {
            settings: &settings,
            roots: &roots,
            now: NOW,
            started: 900,
        };
        plan(files, rows, &cx)
    }

    fn paths(files: &[Candidate]) -> Vec<&str> {
        files.iter().map(|c| c.path.as_str()).collect()
    }

    #[test]
    fn reads_new_and_changed_files_in_a_useful_order() {
        let known = rows(&[
            ("/home/same.pdf", Kind::Pdf, 5, 10),
            ("/home/changed.txt", Kind::Text, 5, 10),
        ]);
        let p = go(
            vec![
                file("/home/same.pdf", Kind::Pdf, 5, 10),
                file("/home/changed.txt", Kind::Text, 5, 11),
                file("/home/old.pdf", Kind::Pdf, 1, 1),
                file("/home/new.pdf", Kind::Pdf, 1, 99),
                file("/home/a.rs", Kind::Code, 1, 100),
            ],
            &known,
            true,
        );
        assert_eq!(
            paths(&p.read),
            [
                "/home/new.pdf",
                "/home/old.pdf",
                "/home/changed.txt",
                "/home/a.rs"
            ]
        );
        assert_eq!(
            (p.done, p.resting, p.removed.len(), p.moved.len()),
            (1, 0, 0, 0)
        );
    }

    #[test]
    fn drops_deleted_files_but_not_those_of_an_absent_disk() {
        let known = rows(&[
            ("/home/gone.pdf", Kind::Pdf, 5, 10),
            ("/elsewhere/x.pdf", Kind::Pdf, 5, 11),
        ]);
        let p = go(vec![], &known, true);
        assert_eq!(p.removed.len(), 2);
        // Incomplete: keep. A folder that is no longer indexed at all: drop.
        let p = go(vec![], &known, false);
        assert_eq!(
            (p.removed, p.offline),
            (vec![known["/elsewhere/x.pdf"].id], 1)
        );
    }

    #[test]
    fn follows_moved_and_renamed_files() {
        let known = rows(&[
            ("/home/a/report.pdf", Kind::Pdf, 5, 10),
            ("/home/a/twin1.pdf", Kind::Pdf, 7, 20),
            ("/home/a/twin2.pdf", Kind::Pdf, 7, 20),
            ("/home/a/empty.txt", Kind::Text, 0, 30),
        ]);
        let p = go(
            vec![
                file("/home/b/Renamed.pdf", Kind::Pdf, 5, 10),
                // Which twin is which cannot be told: read them again
                file("/home/b/twin1.pdf", Kind::Pdf, 7, 20),
                file("/home/b/twin2.pdf", Kind::Pdf, 7, 20),
                file("/home/b/empty.txt", Kind::Text, 0, 30),
            ],
            &known,
            true,
        );
        assert_eq!(
            p.moved,
            [(
                known["/home/a/report.pdf"].id,
                "/home/b/Renamed.pdf".to_string()
            )]
        );
        assert_eq!((p.read.len(), p.removed.len()), (3, 3));
        // A copy is not a move
        let p = go(
            vec![
                file("/home/a/report.pdf", Kind::Pdf, 5, 10),
                file("/home/copy.pdf", Kind::Pdf, 5, 10),
            ],
            &known,
            true,
        );
        assert_eq!((p.moved.len(), paths(&p.read)), (0, vec!["/home/copy.pdf"]));
    }

    #[test]
    fn files_in_the_cloud_are_never_read_but_not_forgotten() {
        let known = rows(&[
            ("/home/evicted.pdf", Kind::Pdf, 5, 10),
            ("/home/changed.pdf", Kind::Pdf, 5, 10),
        ]);
        let cloud = |path: &str, mtime| Candidate {
            cloud: true,
            ..file(path, Kind::Pdf, 5, mtime)
        };
        let p = go(
            vec![
                cloud("/home/evicted.pdf", 10),
                cloud("/home/changed.pdf", 11),
                cloud("/home/new.pdf", 12),
            ],
            &known,
            true,
        );
        assert_eq!((p.read.len(), p.done, p.cloud_only), (0, 1, 2));
        assert_eq!(p.removed, [known["/home/changed.pdf"].id]);
    }

    #[test]
    fn files_being_written_rest_first() {
        let mut known = rows(&[
            ("/home/big.log", Kind::Text, 5, 10),
            ("/home/note.txt", Kind::Text, 5, 10),
        ]);
        for row in known.values_mut() {
            row.indexed_at = NOW - 10;
        }
        let now = NOW as i64;
        let p = go(
            vec![
                file("/home/just-now.txt", Kind::Text, 5, now - 1),
                file("/home/big.log", Kind::Text, 2 << 20, now - 5),
                file("/home/note.txt", Kind::Text, 6, now - 5),
                file("/home/future.txt", Kind::Text, 6, now + 9999),
            ],
            &known,
            true,
        );
        assert_eq!(paths(&p.read), ["/home/future.txt", "/home/note.txt"]);
        assert_eq!((p.resting, p.look_again), (2, Some(NOW + 1)));
    }

    #[test]
    fn problems_are_tried_again_only_when_that_can_help() {
        let mut known = rows(&[
            ("/home/scan.pdf", Kind::Pdf, 5, 10),
            ("/home/denied.pdf", Kind::Pdf, 5, 10),
            ("/home/huge.pdf", Kind::Pdf, 200 << 20, 10),
            ("/home/was-huge.pdf", Kind::Pdf, 5, 10),
        ]);
        let mut set = |path: &str, problem| known.get_mut(path).unwrap().problem = Some(problem);
        set("/home/scan.pdf", Problem::NoText);
        set("/home/denied.pdf", Problem::Unreadable);
        set("/home/huge.pdf", Problem::TooLarge);
        set("/home/was-huge.pdf", Problem::TooLarge);
        let files: Vec<_> = known
            .iter()
            .map(|(p, r)| file(p, Kind::Pdf, r.size, r.mtime))
            .chain([file("/home/new-huge.pdf", Kind::Pdf, 300 << 20, 10)])
            .collect();
        let p = go(files, &known, true);
        let mut read = paths(&p.read);
        read.sort_unstable();
        assert_eq!(read, ["/home/denied.pdf", "/home/was-huge.pdf"]);
        assert_eq!(paths(&p.too_large), ["/home/new-huge.pdf"]);
        assert_eq!(
            p.problems,
            HashMap::from([(Problem::NoText, 1), (Problem::TooLarge, 1)])
        );
    }
}
