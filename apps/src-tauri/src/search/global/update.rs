// SmartFile Global Index — incremental updates of a segment.
//
// Entries are never moved: removals set `flags::DELETED` (tombstones) and
// additions are appended, which keeps the "parent before child" invariant the
// query relies on. A moved/renamed directory is therefore removed at its old
// path and re-scanned at its new path. `compact` drops tombstones once they
// pile up.

use rustc_hash::{FxHashMap, FxHasher};
use std::hash::{Hash, Hasher};

use super::store::{flags, strip_path_prefix, Entry, EntryKind, Segment, NO_PARENT};

/// (parent id, name) -> entry id. Keys are 64-bit hashes; on a hash
/// collision the extra ids go to `overflow` and are checked by name.
#[derive(Debug, Default, Clone)]
pub struct ChildIndex {
    map: FxHashMap<u64, u32>,
    overflow: Vec<u32>,
}

fn key(parent: u32, name: &str) -> u64 {
    let mut h = FxHasher::default();
    parent.hash(&mut h);
    name.hash(&mut h);
    h.finish()
}

impl ChildIndex {
    pub(crate) fn insert(&mut self, parent: u32, name: &str, id: u32) {
        if parent == NO_PARENT {
            return;
        }
        let k = key(parent, name);
        if let Some(old) = self.map.insert(k, id) {
            // Either a real collision or a stale (deleted) id; keep the old one
            // reachable — lookups verify name, parent and liveness.
            if old != id {
                self.overflow.push(old);
            }
        }
    }

    fn remove(&mut self, parent: u32, name: &str, id: u32) {
        let k = key(parent, name);
        if self.map.get(&k) == Some(&id) {
            self.map.remove(&k);
        }
        self.overflow.retain(|&x| x != id);
    }
}

/// Outcome of applying one changed path.
#[derive(Debug, PartialEq, Eq)]
pub enum Applied {
    Nothing,
    Removed(usize),
    Updated,
    Added,
    /// A directory appeared (or replaced a file): the caller must scan it.
    NeedsSubtreeScan(u32),
    /// The parent folder is not indexed (excluded, package, or out of root).
    ParentUnknown,
}

/// Metadata of a path as observed on disk, in index terms.
#[derive(Debug, Clone, Copy)]
pub struct Observed {
    pub kind: EntryKind,
    pub size: u64,
    pub mtime: i64,
    pub flags: u8,
}

impl Segment {
    fn ensure_child_index(&mut self) {
        if self.child_index.is_some() {
            return;
        }
        let mut ci = ChildIndex::default();
        ci.map.reserve(self.entries.len());
        for (i, e) in self.entries.iter().enumerate() {
            if e.flags & flags::DELETED == 0 && e.parent != NO_PARENT {
                ci.insert(e.parent, self.name(i as u32), i as u32);
            }
        }
        self.child_index = Some(ci);
    }

    fn lookup_child(&self, ci: &ChildIndex, parent: u32, name: &str) -> Option<u32> {
        let ok = |id: u32| {
            let e: &Entry = &self.entries[id as usize];
            e.parent == parent && e.flags & flags::DELETED == 0 && self.name(id) == name
        };
        if let Some(&id) = ci.map.get(&key(parent, name)) {
            if ok(id) {
                return Some(id);
            }
        }
        ci.overflow.iter().copied().find(|&id| ok(id))
    }

    /// Resolve an absolute path to a live entry id (builds the lookup once).
    pub fn resolve(&mut self, path: &str) -> Option<u32> {
        self.ensure_child_index();
        self.resolve_shared(path)
    }

    /// Resolve without building the lookup: uses it when present, otherwise
    /// falls back to a linear search per path component.
    pub fn resolve_shared(&self, path: &str) -> Option<u32> {
        let Some(ci) = self.child_index.as_ref() else {
            return self.find_path_linear(path);
        };
        if self.entries.is_empty() {
            return None;
        }
        let rest = strip_path_prefix(path, self.name(0))?;
        let mut cur = 0u32;
        for comp in rest
            .split(['/', std::path::MAIN_SEPARATOR])
            .filter(|c| !c.is_empty())
        {
            cur = self.lookup_child(ci, cur, comp)?;
        }
        Some(cur)
    }

    fn tombstone(&mut self, id: u32) {
        let e = self.entries[id as usize];
        if e.flags & flags::DELETED != 0 {
            return;
        }
        if let Some(mut ci) = self.child_index.take() {
            ci.remove(e.parent, self.name(id), id);
            self.child_index = Some(ci);
        }
        self.entries[id as usize].flags |= flags::DELETED;
        self.deleted_count += 1;
    }

    /// Remove an entry and, for a directory, everything below it.
    /// Returns the number of entries removed. The root is never removed.
    pub fn remove_subtree(&mut self, id: u32) -> usize {
        if id == 0 || self.is_deleted(id) {
            return 0;
        }
        let before = self.deleted_count;
        let is_dir = self.entries[id as usize].kind == EntryKind::Dir;
        self.tombstone(id);
        if is_dir {
            // Descendants always come after their ancestor. A live entry whose
            // parent is now deleted belongs to the removed subtree (entries
            // under directories deleted earlier were already tombstoned).
            let mut removed = vec![false; self.entries.len()];
            removed[id as usize] = true;
            for i in (id as usize + 1)..self.entries.len() {
                let p = self.entries[i].parent;
                if p != NO_PARENT && removed[p as usize] && !self.is_deleted(i as u32) {
                    removed[i] = true;
                    self.tombstone(i as u32);
                }
            }
        }
        (self.deleted_count - before) as usize
    }

    /// Apply the on-disk state of one path. `observed` is `None` when the
    /// path no longer exists.
    pub fn apply_path(&mut self, path: &str, observed: Option<Observed>) -> Applied {
        self.ensure_child_index();
        let existing = self.resolve_shared(path);
        let Some(obs) = observed else {
            return match existing {
                Some(id) => Applied::Removed(self.remove_subtree(id)),
                None => Applied::Nothing,
            };
        };

        if let Some(id) = existing {
            let e = &mut self.entries[id as usize];
            let was_dir = e.kind == EntryKind::Dir;
            let is_dir = obs.kind == EntryKind::Dir;
            if was_dir == is_dir {
                let new_flags = (e.flags & !(flags::DATALESS)) | (obs.flags & flags::DATALESS);
                if e.kind == obs.kind
                    && e.size == obs.size
                    && e.mtime == obs.mtime
                    && e.flags == new_flags
                {
                    return Applied::Nothing; // event for a path whose metadata did not change
                }
                e.kind = obs.kind;
                e.size = obs.size;
                e.mtime = obs.mtime;
                e.flags = new_flags;
                return Applied::Updated;
            }
            // Type changed (file <-> folder): replace.
            self.remove_subtree(id);
        }

        let (parent_path, name) = match split_parent(path) {
            Some(x) => x,
            None => return Applied::ParentUnknown,
        };
        let Some(parent) = self.resolve_shared(parent_path) else {
            return Applied::ParentUnknown;
        };
        let pe = self.entries[parent as usize];
        if pe.kind != EntryKind::Dir || pe.flags & flags::NOT_DESCENDED != 0 {
            return Applied::ParentUnknown;
        }
        let id = self.push(parent, name, obs.kind, obs.size, obs.mtime, obs.flags);
        if obs.kind == EntryKind::Dir && obs.flags & flags::NOT_DESCENDED == 0 {
            Applied::NeedsSubtreeScan(id)
        } else {
            Applied::Added
        }
    }

    /// Live direct children of `dir` (linear scan; used for reconciliation).
    pub fn children_of(&self, dir: u32) -> Vec<u32> {
        self.entries
            .iter()
            .enumerate()
            .skip(dir as usize + 1)
            .filter(|(_, e)| e.parent == dir && e.flags & flags::DELETED == 0)
            .map(|(i, _)| i as u32)
            .collect()
    }

    /// True when tombstones are worth reclaiming.
    pub fn needs_compaction(&self) -> bool {
        self.deleted_count > 10_000 && self.deleted_count * 4 > self.entries.len() as u64
    }

    /// Rebuild without tombstones and without unused name bytes.
    /// Entry order is preserved, so parents still precede children.
    pub fn compact(&self) -> Segment {
        let mut out = Segment::new(&self.root);
        out.state = self.state;
        out.scanned_at = self.scanned_at;
        out.scan_duration_ms = self.scan_duration_ms;
        out.issues = self.issues.clone();
        out.issue_count = self.issue_count;
        out.excluded_count = self.excluded_count;
        out.root_dev = self.root_dev;
        out.updated_at = self.updated_at;
        out.volume_uuid = self.volume_uuid.clone();
        out.verified = self.verified;
        let mut remap = vec![NO_PARENT; self.entries.len()];
        for (i, e) in self.entries.iter().enumerate() {
            if e.flags & flags::DELETED != 0 {
                continue;
            }
            let parent = if e.parent == NO_PARENT {
                NO_PARENT
            } else {
                remap[e.parent as usize]
            };
            if e.parent != NO_PARENT && parent == NO_PARENT {
                continue; // orphan (should not happen)
            }
            remap[i] = out.push(
                parent,
                self.name(i as u32),
                e.kind,
                e.size,
                e.mtime,
                e.flags,
            );
        }
        out
    }
}

/// Split "/a/b/c" into ("/a/b", "c").
pub fn split_parent(path: &str) -> Option<(&str, &str)> {
    let trimmed = path.trim_end_matches(['/', std::path::MAIN_SEPARATOR]);
    let i = trimmed.rfind(['/', std::path::MAIN_SEPARATOR])?;
    let parent = if i == 0 { &trimmed[..1] } else { &trimmed[..i] };
    let name = &trimmed[i + 1..];
    if name.is_empty() {
        None
    } else {
        Some((parent, name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::global::query::{search, GlobalQuery};

    fn file(size: u64) -> Option<Observed> {
        Some(Observed {
            kind: EntryKind::File,
            size,
            mtime: 1,
            flags: 0,
        })
    }
    fn dir() -> Option<Observed> {
        Some(Observed {
            kind: EntryKind::Dir,
            size: 0,
            mtime: 1,
            flags: 0,
        })
    }

    fn sample() -> Segment {
        let mut s = Segment::new("/r");
        let root = s.push(NO_PARENT, "/r", EntryKind::Dir, 0, 0, 0);
        let a = s.push(root, "a", EntryKind::Dir, 0, 0, 0);
        let b = s.push(a, "b", EntryKind::Dir, 0, 0, 0);
        s.push(b, "deep.txt", EntryKind::File, 1, 0, 0);
        s.push(a, "x.pdf", EntryKind::File, 2, 0, 0);
        s.push(root, "top.md", EntryKind::File, 3, 0, 0);
        s
    }

    fn count(s: &Segment, text: &str) -> usize {
        search(
            &[s],
            &GlobalQuery {
                text: text.into(),
                ..Default::default()
            },
        )
        .total_matches
    }

    #[test]
    fn resolves_paths_with_and_without_index() {
        let mut s = sample();
        assert_eq!(s.resolve_shared("/r/a/b/deep.txt"), Some(3)); // linear
        assert_eq!(s.resolve("/r/a/b/deep.txt"), Some(3)); // indexed
        assert_eq!(s.resolve("/r/a/nope"), None);
        assert_eq!(s.resolve("/r"), Some(0));
    }

    #[test]
    fn new_file_is_added_and_searchable() {
        let mut s = sample();
        assert_eq!(
            s.apply_path("/r/a/new report.docx", file(9)),
            Applied::Added
        );
        assert_eq!(count(&s, "new report"), 1);
        assert_eq!(s.resolve("/r/a/new report.docx"), Some(6));
    }

    #[test]
    fn modified_file_is_updated_in_place() {
        let mut s = sample();
        assert_eq!(s.apply_path("/r/a/x.pdf", file(999)), Applied::Updated);
        assert_eq!(s.entries[4].size, 999);
        assert_eq!(s.len(), 6);
    }

    #[test]
    fn event_with_unchanged_metadata_is_a_no_op() {
        let mut s = sample();
        assert_eq!(s.apply_path("/r/a/x.pdf", file(999)), Applied::Updated);
        assert_eq!(s.apply_path("/r/a/x.pdf", file(999)), Applied::Nothing);
    }

    #[test]
    fn deleting_a_folder_removes_its_subtree() {
        let mut s = sample();
        assert_eq!(s.apply_path("/r/a", None), Applied::Removed(4));
        assert_eq!(count(&s, "deep"), 0);
        assert_eq!(count(&s, "x"), 0);
        assert_eq!(count(&s, "top"), 1);
        assert_eq!(s.live_len(), 2);
    }

    #[test]
    fn rename_is_remove_plus_add() {
        let mut s = sample();
        s.apply_path("/r/a/x.pdf", None);
        s.apply_path("/r/a/y.pdf", file(2));
        assert_eq!(count(&s, "x.pdf"), 0);
        assert_eq!(count(&s, "y.pdf"), 1);
    }

    #[test]
    fn new_folder_requests_a_subtree_scan() {
        let mut s = sample();
        match s.apply_path("/r/moved", dir()) {
            Applied::NeedsSubtreeScan(id) => assert_eq!(s.name(id), "moved"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn file_inside_unknown_folder_is_reported() {
        let mut s = sample();
        assert_eq!(
            s.apply_path("/r/ghost/f.txt", file(1)),
            Applied::ParentUnknown
        );
        assert_eq!(
            s.apply_path("/elsewhere/f.txt", file(1)),
            Applied::ParentUnknown
        );
    }

    #[test]
    fn file_replaced_by_folder() {
        let mut s = sample();
        assert!(matches!(
            s.apply_path("/r/top.md", dir()),
            Applied::NeedsSubtreeScan(_)
        ));
        assert_eq!(s.entries[5].flags & flags::DELETED, flags::DELETED);
    }

    #[test]
    fn re_adding_a_deleted_name_works() {
        let mut s = sample();
        s.apply_path("/r/top.md", None);
        assert_eq!(s.apply_path("/r/top.md", file(1)), Applied::Added);
        assert_eq!(count(&s, "top"), 1);
        assert!(s.resolve("/r/top.md").is_some());
    }

    #[test]
    fn root_is_never_removed() {
        let mut s = sample();
        assert_eq!(s.remove_subtree(0), 0);
    }

    #[test]
    fn compaction_keeps_live_entries_and_order() {
        let mut s = sample();
        s.apply_path("/r/a/b", None);
        s.apply_path("/r/a/z.txt", file(1));
        let c = s.compact();
        assert_eq!(c.deleted_count, 0);
        assert_eq!(c.len(), s.live_len());
        let mut paths: Vec<String> = (0..c.len() as u32).map(|i| c.path(i)).collect();
        paths.sort();
        let mut expect: Vec<String> = (0..s.len() as u32)
            .filter(|&i| !s.is_deleted(i))
            .map(|i| s.path(i))
            .collect();
        expect.sort();
        assert_eq!(paths, expect);
        for (i, e) in c.entries.iter().enumerate() {
            assert!(e.parent == NO_PARENT || (e.parent as usize) < i);
        }
    }

    #[test]
    fn scope_query_after_updates() {
        let mut s = sample();
        s.apply_path("/r/a/b/more.txt", file(1));
        let r = search(
            &[&s],
            &GlobalQuery {
                text: "txt".into(),
                scope: Some("/r/a/b".into()),
                ..Default::default()
            },
        );
        assert_eq!(r.total_matches, 2);
    }

    #[test]
    fn split_parent_cases() {
        assert_eq!(split_parent("/a/b/c"), Some(("/a/b", "c")));
        assert_eq!(split_parent("/a"), Some(("/", "a")));
        assert_eq!(split_parent("/a/b/"), Some(("/a", "b")));
        assert_eq!(split_parent("/"), None);
    }
}
