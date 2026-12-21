// SmartFile Global Index — applying watcher batches and startup reconciliation.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tracing::info;

use super::live::{root_for, ChangeBatch};
use super::manager::{lock, read, GlobalIndex, SharedSegment};
use super::scanner::{self, is_ignored, observe_path, walk_into, ScanControl, ScanOptions};
use super::store::{flags, EntryKind, Segment};
use super::update::{split_parent, Applied};
use super::volume::{self, Presence};

/// Counts of what one batch did (for tests and logs).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct BatchReport {
    pub paths: usize,
    pub ignored: usize,
    pub deferred: usize,
    pub changed: usize,
    pub rescans: usize,
}

fn depth(p: &Path) -> usize {
    p.components().count()
}

/// Apply one path to a locked segment, scanning new folders. Returns true if
/// the index changed.
fn apply_one(seg: &mut Segment, path: &Path, opts: &ScanOptions) -> bool {
    let path_str = path.to_string_lossy().to_string();
    let observed = match observe_path(path, opts, seg.root_dev) {
        Ok(o) => o,
        Err(_) => return false, // unreadable right now; a later scan will report it
    };
    // Everything is "gone" once the disk is unplugged, and another disk may
    // take its place at any moment, so look again before believing it.
    if volume::presence(seg) != Presence::Here {
        return false;
    }
    match seg.apply_path(&path_str, observed) {
        Applied::Nothing => false,
        Applied::Removed(_) | Applied::Updated | Applied::Added => true,
        Applied::NeedsSubtreeScan(id) => {
            walk_into(seg, path.to_path_buf(), id, opts, &ScanControl::default());
            true
        }
        Applied::ParentUnknown => {
            // A new path under folders the index does not know yet: add the
            // highest missing ancestor (that scans everything below it).
            let mut cur = path.to_path_buf();
            let mut top_missing: Option<PathBuf> = None;
            while let Some((parent, _)) = split_parent(&cur.to_string_lossy()) {
                let parent = PathBuf::from(parent);
                if seg.resolve(&parent.to_string_lossy()).is_some() {
                    top_missing = Some(cur.clone());
                    break;
                }
                if super::store::strip_path_prefix(&parent.to_string_lossy(), &seg.root).is_none() {
                    break;
                }
                cur = parent;
            }
            match top_missing {
                Some(top) if top != path => apply_one(seg, &top, opts),
                _ => false, // parent exists but is not descended (package, other volume)
            }
        }
    }
}

impl GlobalIndex {
    /// Apply a batch of watcher events. Paths under a root that is being
    /// fully scanned are deferred and replayed after the scan.
    pub fn apply_batch(self: &Arc<Self>, batch: ChangeBatch) -> BatchReport {
        let mut report = BatchReport {
            paths: batch.paths.len(),
            ..Default::default()
        };

        if !batch.rescan_roots.is_empty() {
            report.rescans = batch.rescan_roots.len();
            info!(
                "[GlobalIndex] events were dropped; rescanning {:?}",
                batch.rescan_roots
            );
            let roots: Vec<String> = batch
                .rescan_roots
                .into_iter()
                .filter(|r| self.segment_for(r).is_none_or(|s| self.accepts_updates(&s)))
                .collect();
            if !roots.is_empty() && self.start_scan(Some(roots.clone())).is_err() {
                lock(&self.pending_rescan).extend(roots);
            }
        }

        let settings = self.settings();
        let opts = scanner::options_from(&settings);
        let data_dir = super::settings::data_dir();
        let roots: Vec<String> = self
            .snapshot()
            .iter()
            .map(|s| read(s).root.clone())
            .collect();
        let scanning_root = lock(&self.scanning_root).clone();

        let mut by_root: HashMap<String, Vec<PathBuf>> = HashMap::new();
        for p in batch.paths {
            if p.starts_with(&data_dir) {
                report.ignored += 1; // our own index/settings files
                continue;
            }
            let Some(root) = root_for(&roots, &p) else {
                report.ignored += 1;
                continue;
            };
            if is_ignored(root, &p, &opts) {
                report.ignored += 1;
                continue;
            }
            if scanning_root.as_deref() == Some(root) {
                lock(&self.deferred).push(p);
                report.deferred += 1;
                continue;
            }
            by_root.entry(root.to_string()).or_default().push(p);
        }

        for (root, mut paths) in by_root {
            let Some(seg_arc) = self.segment_for(&root) else {
                continue;
            };
            if !self.accepts_updates(&seg_arc) {
                report.ignored += paths.len();
                continue;
            }
            // Parents first, so a new folder is scanned once and its
            // descendants' events become no-ops.
            paths.sort_by_key(|p| depth(p));
            paths.dedup();
            let mut seg = seg_arc.write().unwrap_or_else(|e| e.into_inner());
            let mut changed = 0;
            for p in &paths {
                if apply_one(&mut seg, p, &opts) {
                    changed += 1;
                }
            }
            if changed > 0 {
                seg.updated_at = crate::utils::now_secs();
                if seg.needs_compaction() {
                    let compacted = seg.compact();
                    *seg = compacted;
                }
                report.changed += changed;
            }
        }

        if report.changed > 0 {
            self.dirty.store(true, Ordering::SeqCst);
            self.changes_applied
                .fetch_add(report.changed as u64, Ordering::Relaxed);
            self.last_change_at
                .store(crate::utils::now_secs(), Ordering::Relaxed);
        }
        report
    }

    /// Take the deferred events of one root; those of others stay.
    fn take_deferred(&self, root: &str) -> Vec<PathBuf> {
        let mut d = lock(&self.deferred);
        let (mine, rest): (Vec<_>, Vec<_>) = d
            .drain(..)
            .partition(|p| super::store::strip_path_prefix(&p.to_string_lossy(), root).is_some());
        *d = rest;
        mine
    }

    pub(crate) fn drop_deferred(&self, root: &str) {
        self.take_deferred(root);
    }

    /// Replay events that arrived while `root` was being fully scanned.
    pub(crate) fn replay_deferred(&self, root: &str) {
        let mut paths = self.take_deferred(root);
        if paths.is_empty() {
            return;
        }
        let Some(seg_arc) = self.segment_for(root) else {
            return;
        };
        if !self.accepts_updates(&seg_arc) {
            return;
        }
        let opts = scanner::options_from(&self.settings());
        let mut seg = seg_arc.write().unwrap_or_else(|e| e.into_inner());
        paths.sort_by_key(|p| depth(p));
        paths.dedup();
        let mut changed = 0;
        for p in &paths {
            if apply_one(&mut seg, p, &opts) {
                changed += 1;
            }
        }
        if changed > 0 {
            seg.updated_at = crate::utils::now_secs();
            self.dirty.store(true, Ordering::SeqCst);
        }
    }

    /// Startup reconciliation: catch files created, deleted or renamed while
    /// the app was closed, without a full rescan. Every indexed folder is
    /// stat-ed; only folders whose modification time changed are listed again.
    ///
    /// Limitation: a file whose *content* changed (same name, same folder)
    /// does not change its folder's mtime, so its size/date stay stale until
    /// the next full scan.
    pub fn reconcile_all(&self) -> usize {
        if self.is_scanning() {
            return 0;
        }
        self.snapshot()
            .iter()
            .map(|seg| self.reconcile_root(seg))
            .sum()
    }

    /// Reconcile one root. Does nothing when its disk is not connected.
    pub(crate) fn reconcile_root(&self, seg_arc: &SharedSegment) -> usize {
        let root = read(seg_arc).root.clone();
        if Self::is_on_network(Path::new(&root)) || self.check_root(seg_arc) != Presence::Here {
            return 0;
        }
        let opts = scanner::options_from(&self.settings());

        // 1. Collect folders (read lock), stat them (no lock).
        type Dirs = Vec<(String, i64, u8)>;
        let (root_dev, dirs): (Option<u64>, Dirs) = {
            let seg = read(seg_arc);
            let dirs = seg
                .entries
                .iter()
                .enumerate()
                .filter(|(_, e)| e.kind == EntryKind::Dir && e.flags & flags::DELETED == 0)
                .map(|(i, e)| (seg.path(i as u32), e.mtime, e.flags))
                .collect();
            (seg.root_dev, dirs)
        };
        let mut changed: Vec<(String, i64)> = Vec::new();
        let mut enter: Vec<String> = Vec::new();
        for (path, old, fl) in dirs {
            // Gone folders are found through their parent, which changed too.
            let Ok(Some(now)) = observe_path(Path::new(&path), &opts, root_dev) else {
                continue;
            };
            if fl & flags::NOT_DESCENDED != 0 {
                // Skipped earlier, but nothing speaks against it now. Older
                // versions skipped folders created after the disk had been
                // given a new device number.
                if now.kind == EntryKind::Dir && now.flags & flags::NOT_DESCENDED == 0 {
                    enter.push(path);
                }
            } else if now.mtime != old || fl & flags::UNREADABLE != 0 {
                changed.push((path, now.mtime));
            }
        }

        // 2. Apply differences (write lock). The watcher may have compacted the
        // segment meanwhile, so entries are looked up again by path.
        let write = || seg_arc.write().unwrap_or_else(|e| e.into_inner());
        let mut n = 0;
        for path in enter {
            // One lock per folder: these can be large.
            let mut seg = write();
            if volume::presence(&seg) != Presence::Here {
                break;
            }
            if let Some(id) = seg.resolve(&path) {
                seg.entries[id as usize].flags &= !flags::NOT_DESCENDED;
                walk_into(&mut seg, path.into(), id, &opts, &ScanControl::default());
                n += 1;
            }
        }
        for (path, mtime) in changed {
            let mut seg = write(); // released between folders, so searches go on
            let Some(id) = seg.resolve(&path) else {
                continue; // removed while handling an ancestor
            };
            match relist(&mut seg, &root, id, &path, &opts) {
                Relisted::Changes(k) => {
                    n += k;
                    let e = &mut seg.entries[id as usize];
                    e.mtime = mtime;
                    e.flags &= !flags::UNREADABLE;
                }
                Relisted::Unreadable => {}
                Relisted::DiskGone => break,
            }
        }
        if n > 0 {
            let mut seg = write();
            seg.updated_at = crate::utils::now_secs();
            if seg.needs_compaction() {
                let compacted = seg.compact();
                *seg = compacted;
            }
        }
        self.last_reconcile_at
            .store(crate::utils::now_secs(), Ordering::Relaxed);
        if n > 0 {
            info!("[GlobalIndex] {root}: reconciled {n} changes");
            self.dirty.store(true, Ordering::SeqCst);
            self.changes_applied.fetch_add(n as u64, Ordering::Relaxed);
        }
        n
    }
}

enum Relisted {
    Changes(usize),
    /// The folder could not be listed completely; nothing was changed.
    Unreadable,
    DiskGone,
}

/// List one indexed folder again and apply the differences.
fn relist(seg: &mut Segment, root: &str, id: u32, path: &str, opts: &ScanOptions) -> Relisted {
    // A partial listing would look like deleted files.
    let listing: std::io::Result<HashSet<String>> = std::fs::read_dir(path).and_then(|dir| {
        dir.map(|e| Ok(e?.file_name().to_string_lossy().to_string()))
            .collect()
    });
    let Ok(on_disk) = listing else {
        return Relisted::Unreadable;
    };
    // The listing may be that of an empty folder left behind by the disk.
    if volume::presence(seg) != Presence::Here {
        return Relisted::DiskGone;
    }
    let mut n = 0;
    for child in seg.children_of(id) {
        // Also drop children that are ignored now (e.g. a build folder that
        // got a CACHEDIR.TAG after it was indexed).
        if !on_disk.contains(seg.name(child)) || is_ignored(root, Path::new(&seg.path(child)), opts)
        {
            n += seg.remove_subtree(child);
        }
    }
    for name in &on_disk {
        let p = Path::new(path).join(name);
        if is_ignored(root, &p, opts) {
            continue;
        }
        let known = seg.resolve(&p.to_string_lossy()).is_some();
        if !known && apply_one(seg, &p, opts) {
            n += 1;
        }
    }
    Relisted::Changes(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::global::query::GlobalQuery;
    use crate::search::global::settings::GlobalIndexSettings;
    use std::fs;
    use std::time::{Duration, Instant};

    fn write(p: &Path) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"x").unwrap();
    }

    struct Fixture {
        _data: tempfile::TempDir,
        root_dir: tempfile::TempDir,
        idx: Arc<GlobalIndex>,
    }

    impl Fixture {
        fn new() -> Self {
            let data = tempfile::tempdir().unwrap();
            let root_dir = tempfile::tempdir().unwrap();
            write(&root_dir.path().join("Docs/a.txt"));
            write(&root_dir.path().join("Docs/Sub/deep.txt"));
            let s = GlobalIndexSettings {
                roots: vec![root_dir.path().to_string_lossy().to_string()],
                excludes: vec!["node_modules".into()],
                ..Default::default()
            };
            let idx = Arc::new(GlobalIndex::new(s, data.path().join("idx.bin"), false));
            idx.run_scan(None);
            Fixture {
                _data: data,
                root_dir,
                idx,
            }
        }
        fn root(&self) -> PathBuf {
            // Canonical, as stored in the index.
            fs::canonicalize(self.root_dir.path()).unwrap()
        }
        fn hits(&self, text: &str) -> usize {
            self.idx
                .search(&GlobalQuery {
                    text: text.into(),
                    ..Default::default()
                })
                .total_matches
        }
        fn batch(&self, paths: &[PathBuf]) -> BatchReport {
            self.idx.apply_batch(ChangeBatch {
                paths: paths.iter().cloned().collect(),
                rescan_roots: HashSet::new(),
            })
        }
    }

    #[test]
    fn create_modify_delete() {
        let f = Fixture::new();
        let p = f.root().join("Docs/new invoice.pdf");
        write(&p);
        assert_eq!(f.batch(std::slice::from_ref(&p)).changed, 1);
        assert_eq!(f.hits("new invoice"), 1);
        fs::remove_file(&p).unwrap();
        f.batch(std::slice::from_ref(&p));
        assert_eq!(f.hits("new invoice"), 0);
        assert!(f.idx.status().unsaved_changes);
    }

    #[test]
    fn duplicate_events_are_harmless() {
        let f = Fixture::new();
        let p = f.root().join("Docs/dup.txt");
        write(&p);
        f.batch(&[p.clone(), p.clone()]);
        f.batch(std::slice::from_ref(&p));
        assert_eq!(f.hits("dup"), 1);
    }

    #[test]
    fn folder_rename_moves_its_whole_subtree() {
        let f = Fixture::new();
        let from = f.root().join("Docs/Sub");
        let to = f.root().join("Docs/Renamed");
        fs::rename(&from, &to).unwrap();
        // FSEvents on macOS typically reports only the two folder paths.
        f.batch(&[from, to.clone()]);
        let r = f.idx.search(&GlobalQuery {
            text: "deep".into(),
            ..Default::default()
        });
        assert_eq!(r.total_matches, 1);
        assert!(r.results[0].path.contains("Renamed"));
    }

    #[test]
    fn folder_moved_in_from_outside_is_scanned() {
        let f = Fixture::new();
        let outside = tempfile::tempdir().unwrap();
        write(&outside.path().join("Album/photo_001.heic"));
        let dest = f.root().join("Album");
        // rename across temp dirs may fail across devices; copy as fallback
        if fs::rename(outside.path().join("Album"), &dest).is_err() {
            write(&dest.join("photo_001.heic"));
        }
        f.batch(&[dest]);
        assert_eq!(f.hits("photo_001"), 1);
    }

    #[test]
    fn event_for_file_in_new_nested_folders_adds_the_chain() {
        let f = Fixture::new();
        let p = f.root().join("New/Deeper/file.txt");
        write(&p);
        f.batch(&[p]); // no event for the folders themselves
        assert_eq!(f.hits("deeper"), 1);
        assert_eq!(f.hits("file.txt"), 1);
    }

    #[test]
    fn hidden_and_excluded_paths_are_ignored() {
        let f = Fixture::new();
        let a = f.root().join(".git/HEAD");
        let b = f.root().join("app/node_modules/x/index.js");
        write(&a);
        write(&b);
        let r = f.batch(&[a, b]);
        assert_eq!(r.ignored, 2);
        assert_eq!(f.hits("index.js"), 0);
    }

    #[test]
    fn events_during_a_full_scan_are_deferred_then_replayed() {
        let f = Fixture::new();
        let root = f.idx.normalized_roots()[0].clone();
        *lock(&f.idx.scanning_root) = Some(root.clone());
        let p = f.root().join("Docs/late.txt");
        write(&p);
        assert_eq!(f.batch(&[p]).deferred, 1);
        assert_eq!(f.hits("late"), 0);
        *lock(&f.idx.scanning_root) = None;
        f.idx.replay_deferred(&root);
        assert_eq!(f.hits("late"), 1);
    }

    #[test]
    fn rescan_flag_triggers_a_full_rescan_of_the_root() {
        let f = Fixture::new();
        write(&f.root().join("Docs/missed.txt")); // no event for it
        let root = f.idx.normalized_roots()[0].clone();
        let r = f.idx.apply_batch(ChangeBatch {
            paths: HashSet::new(),
            rescan_roots: [root].into_iter().collect(),
        });
        assert_eq!(r.rescans, 1);
        let deadline = Instant::now() + Duration::from_secs(10);
        while f.hits("missed") == 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(f.hits("missed"), 1);
    }

    #[test]
    fn reconcile_catches_changes_made_while_closed() {
        let f = Fixture::new();
        // Folder mtimes have 1 s resolution in the index: make sure they move.
        std::thread::sleep(Duration::from_millis(1100));
        write(&f.root().join("Docs/added while closed.txt"));
        fs::remove_file(f.root().join("Docs/a.txt")).unwrap();
        fs::rename(f.root().join("Docs/Sub"), f.root().join("Docs/Sub2")).unwrap();
        let n = f.idx.reconcile_all();
        assert!(n >= 3, "changes: {n}");
        assert_eq!(f.hits("added while closed"), 1);
        assert_eq!(f.hits("a.txt"), 0);
        let r = f.idx.search(&GlobalQuery {
            text: "deep".into(),
            ..Default::default()
        });
        assert_eq!(r.total_matches, 1);
        assert!(r.results[0].path.contains("Sub2"));
        // Nothing changed since: a second pass is a no-op.
        assert_eq!(f.idx.reconcile_all(), 0);
    }

    #[test]
    fn folder_skipped_by_an_outdated_device_number_is_picked_up() {
        let f = Fixture::new();
        let seg = f.idx.snapshot()[0].clone();
        seg.write().unwrap().root_dev = Some(1); // as after a remount
        let p = f.root().join("New/inside.txt");
        write(&p);
        // What older versions did: the folder is known but was not entered.
        let dir = f.root().join("New");
        let opts = scanner::options_from(&f.idx.settings());
        assert!(apply_one(&mut seg.write().unwrap(), &dir, &opts));
        assert_eq!(f.hits("inside"), 0);
        assert!(f.idx.reconcile_all() > 0);
        assert_eq!(f.hits("inside"), 1);
        assert_eq!(f.idx.reconcile_all(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_folder_keeps_its_entries_and_is_read_once_allowed() {
        use std::os::unix::fs::PermissionsExt;
        let f = Fixture::new();
        let docs = f.root().join("Docs");
        let mode = |m| fs::set_permissions(&docs, fs::Permissions::from_mode(m)).unwrap();
        std::thread::sleep(Duration::from_millis(1100));
        write(&docs.join("later.txt"));
        mode(0o000);
        f.idx.reconcile_all();
        assert_eq!(f.hits("a.txt"), 1); // cannot be listed: nothing removed

        // Never listed, and its mtime does not change when it is allowed.
        f.idx.run_scan(None);
        assert_eq!(f.hits("a.txt"), 0);
        mode(0o755);
        assert!(f.idx.reconcile_all() > 0);
        assert_eq!(f.hits("a.txt"), 1);
        assert_eq!(f.idx.reconcile_all(), 0);
    }

    #[test]
    fn incremental_changes_survive_restart() {
        let f = Fixture::new();
        let p = f.root().join("Docs/kept.txt");
        write(&p);
        f.batch(&[p]);
        f.idx.save_if_dirty();
        let again = GlobalIndex::new(f.idx.settings(), f._data.path().join("idx.bin"), false);
        again.load_from_disk();
        assert_eq!(
            again
                .search(&GlobalQuery {
                    text: "kept".into(),
                    ..Default::default()
                })
                .total_matches,
            1
        );
    }

    #[test]
    fn live_watcher_end_to_end() {
        let f = Fixture::new();
        f.idx.sync_live();
        assert!(f.idx.status().watching);
        std::thread::sleep(Duration::from_millis(300)); // let the watcher settle
        write(&f.root().join("Docs/watched file.md"));
        let deadline = Instant::now() + Duration::from_secs(10);
        while f.hits("watched file") == 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        f.idx.stop_live();
        assert_eq!(f.hits("watched file"), 1);
    }

    /// Cost of one watcher batch for a ~10k-file folder, using the events the
    /// real OS watcher (FSEvents on macOS) delivers. Not run by default:
    /// cargo test --release --lib measure_watcher_batch_10k -- --ignored --nocapture
    #[test]
    #[ignore]
    fn measure_watcher_batch_10k() {
        use crate::search::global::live::add_event;
        use notify::{RecursiveMode, Watcher};
        use std::sync::mpsc::{channel, Receiver};
        type Rx = Receiver<notify::Result<notify::Event>>;
        let ms = |t: Instant| t.elapsed().as_secs_f64() * 1000.0;

        let data = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let roots = vec![root.to_string_lossy().to_string()];
        let t = Instant::now();
        for d in 0..100 {
            for i in 0..100 {
                write(&root.join(format!("Big/d{d}/bigfile_{d}_{i}.txt")));
            }
        }
        for d in 0..400 {
            for i in 0..100 {
                write(&root.join(format!("Other/o{d}/other_{d}_{i}.txt")));
            }
        }
        println!("tree: 50k files created in {:.0} ms", ms(t));
        let s = GlobalIndexSettings {
            roots: roots.clone(),
            ..Default::default()
        };
        let idx = Arc::new(GlobalIndex::new(s, data.path().join("idx.bin"), false));
        let t = Instant::now();
        idx.run_scan(None);
        println!(
            "full scan: {} entries in {:.0} ms",
            idx.status().total_entries,
            ms(t)
        );
        let where_is = |text: &str| {
            let r = idx.search(&GlobalQuery {
                text: text.into(),
                ..Default::default()
            });
            let first = r
                .results
                .first()
                .map(|x| x.path.clone())
                .unwrap_or_default();
            (r.total_matches, first, r.elapsed_ms)
        };

        // Events as the live watcher would batch them (same filtering).
        let collect = |rx: &Rx| {
            let start = Instant::now();
            let mut b = ChangeBatch::default();
            let (mut n, mut last) = (0usize, start);
            loop {
                let wait = Duration::from_millis(if n == 0 { 10_000 } else { 1_000 });
                match rx.recv_timeout(wait) {
                    Ok(ev) => {
                        n += 1;
                        last = Instant::now();
                        add_event(&mut b, &roots, ev);
                    }
                    Err(_) => break,
                }
            }
            (b, n, (last - start).as_secs_f64() * 1000.0)
        };
        let apply = |label: &str, (b, n, span): (ChangeBatch, usize, f64)| {
            let (paths, rescan) = (b.paths.len(), !b.rescan_roots.is_empty());
            let t = Instant::now();
            let r = idx.apply_batch(b);
            let apply_ms = ms(t);
            while idx.is_scanning() {
                std::thread::sleep(Duration::from_millis(20));
            }
            println!(
                "{label}: {n} events / {paths} paths over {span:.0} ms, rescan={rescan} \
                 | apply_batch {apply_ms:.1} ms (changed {}, ignored {})",
                r.changed, r.ignored
            );
        };

        let (tx, rx) = channel();
        let mut w = notify::recommended_watcher(tx).unwrap();
        w.watch(&root, RecursiveMode::Recursive).unwrap();
        std::thread::sleep(Duration::from_millis(500));

        fs::rename(root.join("Big"), root.join("Big2")).unwrap();
        apply("rename folder (10k files)", collect(&rx));
        let (n, first, q) = where_is("bigfile");
        println!("  -> bigfile: {n} hits, first {first} ({q:.2} ms)");
        assert_eq!(n, 10_000);
        assert!(first.contains("/Big2/"));

        let t = Instant::now();
        for d in 0..100 {
            for i in 0..100 {
                let p = root.join(format!("Big2/d{d}/bigfile_{d}_{i}.txt"));
                fs::write(p, b"xy").unwrap();
            }
        }
        println!("  (rewrote 10k files in {:.0} ms)", ms(t));
        apply("modify 10k files", collect(&rx));

        fs::remove_dir_all(root.join("Big2/d0")).unwrap();
        apply("delete folder (100 files)", collect(&rx));
        assert_eq!(where_is("bigfile").0, 9_900);
        drop(w);

        // End to end through the app's watcher (batch window included).
        idx.sync_live();
        std::thread::sleep(Duration::from_millis(500));
        let t = Instant::now();
        fs::rename(root.join("Big2"), root.join("Big3")).unwrap();
        while !where_is("bigfile").1.contains("/Big3/") && t.elapsed() < Duration::from_secs(15) {
            std::thread::sleep(Duration::from_millis(10));
        }
        println!("live watcher, rename -> searchable: {:.0} ms", ms(t));
        idx.stop_live();
        assert_eq!(where_is("bigfile").0, 9_900);
        let st = idx.status();
        println!(
            "after: {} live entries, changes applied {}",
            st.total_entries, st.changes_applied
        );
    }
}
