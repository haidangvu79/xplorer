// SmartFile Global Index — lifecycle manager (singleton).
//
// Owns the segments (one `RwLock<Segment>` per root), settings, the scan
// thread, the live watcher and the background saver. Queries take short-lived
// read locks per segment; incremental updates take a write lock on one
// segment only; a full scan builds a new segment off-lock and swaps it in.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock, RwLockReadGuard};
use std::time::Duration;
use tracing::{info, warn};

use super::live::{self, LiveWatcher};
use super::persist;
use super::query::{self, GlobalQuery, GlobalSearchResponse};
use super::scanner::{self, ScanControl, ScanOutcome};
use super::settings::{self, GlobalIndexSettings};
use super::store::{RootState, ScanIssue, Segment};
use super::volume::{self, Presence, UnindexedVolume};

/// Issues returned per root in the status (the segment keeps up to MAX_ISSUES).
const STATUS_ISSUES_PER_ROOT: usize = 20;
/// Minimum time between two automatic saves of incremental changes. Each save
/// rewrites the whole snapshot (~15 MB for 200k entries), so it is kept long:
/// the app also saves on exit, and startup reconciliation recovers changes
/// lost to a crash from folder mtimes.
const SAVE_INTERVAL: Duration = Duration::from_secs(300);

pub(crate) type SharedSegment = Arc<RwLock<Segment>>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootStatus {
    pub path: String,
    pub state: RootState,
    pub entries: usize,
    pub scanned_at: u64,
    pub scan_duration_ms: u64,
    /// Last incremental change applied (0 = none since the last scan).
    pub updated_at: u64,
    /// The root is currently watched for changes.
    pub watching: bool,
    pub issue_count: u64,
    pub issues: Vec<ScanIssue>,
    pub excluded_count: u64,
    /// Set while the root is offline, once its disk has been looked at.
    pub offline_reason: Option<Presence>,
    /// On a network share: changes are not followed.
    pub network: bool,
    /// Why the root cannot be watched for changes.
    pub watch_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalIndexStatus {
    pub enabled: bool,
    /// The on-disk index has been loaded (or there was none).
    pub loaded: bool,
    pub scanning: bool,
    pub paused: bool,
    pub current_path: String,
    pub dirs_scanned: u64,
    pub entries_found: u64,
    pub issues_found: u64,
    pub total_entries: usize,
    pub estimated_memory_bytes: usize,
    pub roots: Vec<RootStatus>,
    /// Configured roots skipped because another root already contains them.
    pub covered_roots: Vec<String>,
    /// Connected disks that are not (completely) indexed.
    pub unindexed_volumes: Vec<UnindexedVolume>,
    pub last_error: Option<String>,
    pub index_file: String,
    /// Live updates
    pub watching: bool,
    pub changes_applied: u64,
    pub last_change_at: u64,
    pub last_reconcile_at: u64,
    pub unsaved_changes: bool,
}

pub struct GlobalIndex {
    pub(crate) segments: RwLock<Vec<SharedSegment>>,
    settings: Mutex<GlobalIndexSettings>,
    pub(crate) ctl: ScanControl,
    scanning: AtomicBool,
    loaded: AtomicBool,
    last_error: Mutex<Option<String>>,
    index_path: PathBuf,
    persist_settings: bool,
    // -- live updates
    /// One watcher per root, so that a disk coming or going does not
    /// interrupt the others.
    live: Mutex<HashMap<String, LiveWatcher>>,
    /// Roots whose watcher could not be started, and why.
    watch_errors: Mutex<HashMap<String, String>>,
    pub(crate) dirty: AtomicBool,
    pub(crate) changes_applied: AtomicU64,
    pub(crate) last_change_at: AtomicU64,
    pub(crate) last_reconcile_at: AtomicU64,
    /// Root being fully scanned right now (its events are deferred).
    pub(crate) scanning_root: Mutex<Option<String>>,
    pub(crate) deferred: Mutex<Vec<PathBuf>>,
    /// Roots that need a full rescan once the current scan ends.
    pub(crate) pending_rescan: Mutex<HashSet<String>>,
}

static INSTANCE: OnceLock<Arc<GlobalIndex>> = OnceLock::new();

/// The process-wide index.
pub fn global() -> Arc<GlobalIndex> {
    INSTANCE
        .get_or_init(|| {
            Arc::new(GlobalIndex::new(
                settings::load_settings(),
                persist::index_path(),
                true,
            ))
        })
        .clone()
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn read(seg: &SharedSegment) -> RwLockReadGuard<'_, Segment> {
    seg.read().unwrap_or_else(|e| e.into_inner())
}

impl GlobalIndex {
    pub fn new(settings: GlobalIndexSettings, index_path: PathBuf, persist_settings: bool) -> Self {
        Self {
            segments: RwLock::new(Vec::new()),
            settings: Mutex::new(settings),
            ctl: ScanControl::default(),
            scanning: AtomicBool::new(false),
            loaded: AtomicBool::new(false),
            last_error: Mutex::new(None),
            index_path,
            persist_settings,
            live: Mutex::new(HashMap::new()),
            watch_errors: Mutex::new(HashMap::new()),
            dirty: AtomicBool::new(false),
            changes_applied: AtomicU64::new(0),
            last_change_at: AtomicU64::new(0),
            last_reconcile_at: AtomicU64::new(0),
            scanning_root: Mutex::new(None),
            deferred: Mutex::new(Vec::new()),
            pending_rescan: Mutex::new(HashSet::new()),
        }
    }

    pub(crate) fn set_error(&self, e: Option<String>) {
        if let Some(ref msg) = e {
            warn!("[GlobalIndex] {msg}");
        }
        *lock(&self.last_error) = e;
    }

    pub(crate) fn snapshot(&self) -> Vec<SharedSegment> {
        self.segments
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub(crate) fn segment_for(&self, root: &str) -> Option<SharedSegment> {
        self.snapshot().into_iter().find(|s| read(s).root == root)
    }

    /// Startup: load the saved index, start watching, reconcile what changed
    /// while the app was closed, then keep saving changes in the background.
    /// Never starts a first full scan by itself (it may trigger macOS privacy
    /// prompts); the user does that from Settings.
    pub fn init_background(self: &Arc<Self>) {
        let me = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("global-index-init".into())
            .spawn(move || {
                me.load_from_disk();
                let mounts = me.known_mounts();
                me.sync_live();
                me.reconcile_all();
                me.start_volume_monitor(mounts);
                me.saver_loop();
            });
    }

    /// The saved index has been read (or there was none).
    pub(crate) fn is_loaded(&self) -> bool {
        self.loaded.load(Ordering::SeqCst)
    }

    pub fn load_from_disk(&self) {
        match persist::load(&self.index_path) {
            Ok(Some(segs)) => {
                let roots = self.normalized_roots();
                let kept: Vec<SharedSegment> = segs
                    .into_iter()
                    .filter(|s| roots.contains(&s.root))
                    .map(|s| Arc::new(RwLock::new(s)))
                    .collect();
                info!("[GlobalIndex] loaded {} roots", kept.len());
                for seg in &kept {
                    if !Self::is_on_network(std::path::Path::new(&read(seg).root)) {
                        self.check_root(seg);
                    }
                }
                *self.segments.write().unwrap_or_else(|e| e.into_inner()) = kept;
            }
            Ok(None) => {}
            Err(e) => self.set_error(Some(format!(
                "Saved index could not be read ({e}); run a scan to rebuild it"
            ))),
        }
        self.loaded.store(true, Ordering::SeqCst);
    }

    pub(crate) fn normalized_roots(&self) -> Vec<String> {
        settings::normalize_roots(&lock(&self.settings).roots).0
    }

    pub fn settings(&self) -> GlobalIndexSettings {
        lock(&self.settings).clone()
    }

    /// Replace settings. Segments of roots no longer configured are dropped
    /// and the watcher follows the new roots/rules.
    pub fn set_settings(self: &Arc<Self>, new: GlobalIndexSettings) -> Result<(), String> {
        if self.persist_settings {
            settings::save_settings(&new)?;
        }
        let watch_changed = {
            let mut cur = lock(&self.settings);
            let changed = cur.roots != new.roots || cur.enabled != new.enabled;
            *cur = new;
            changed
        };
        let roots = self.normalized_roots();
        let dropped = {
            let mut segs = self.segments.write().unwrap_or_else(|e| e.into_inner());
            let before = segs.len();
            segs.retain(|s| roots.contains(&read(s).root));
            segs.len() != before
        };
        if dropped {
            self.save();
        }
        if watch_changed {
            // Disks may have come and gone while the index was off.
            for seg in self.snapshot() {
                let root = read(&seg).root.clone();
                if !Self::is_on_network(std::path::Path::new(&root)) {
                    self.check_root(&seg);
                }
            }
            self.sync_live();
        }
        Ok(())
    }

    // ----- live watcher -------------------------------------------------

    /// Watch every indexed root that is connected, and only those. Watchers
    /// that are already running are left alone.
    pub fn sync_live(self: &Arc<Self>) {
        let mut wanted: Vec<String> = Vec::new();
        if lock(&self.settings).enabled {
            for seg in self.snapshot() {
                let s = read(&seg);
                if s.state != RootState::Offline && !s.is_empty() {
                    wanted.push(s.root.clone());
                }
            }
        }
        wanted.retain(|r| !Self::is_on_network(std::path::Path::new(r)));

        let mut failed = HashMap::new();
        {
            let mut live = lock(&self.live);
            live.retain(|root, _| wanted.contains(root));
            for root in wanted {
                if live.contains_key(&root) {
                    continue;
                }
                match live::start(&root, Arc::clone(self)) {
                    Ok(w) => {
                        live.insert(root, w);
                    }
                    Err(e) => {
                        warn!("[GlobalIndex] not watching {root}: {e}");
                        failed.insert(root, e);
                    }
                }
            }
        }
        *lock(&self.watch_errors) = failed;
    }

    pub(crate) fn unwatch(&self, root: &str) {
        lock(&self.live).remove(root);
        lock(&self.watch_errors).remove(root);
    }

    pub fn stop_live(&self) {
        lock(&self.live).clear();
    }

    pub(crate) fn watched_roots(&self) -> Vec<String> {
        lock(&self.live).keys().cloned().collect()
    }

    // ----- search -------------------------------------------------------

    pub fn search(&self, q: &GlobalQuery) -> GlobalSearchResponse {
        if !lock(&self.settings).enabled {
            return query::search(&[], q);
        }
        let segs = self.snapshot();
        let guards: Vec<_> = segs.iter().map(read).collect();
        let refs: Vec<&Segment> = guards.iter().map(|g| &**g).collect();
        query::search(&refs, q)
    }

    // ----- persistence --------------------------------------------------

    /// Save now (also called on app exit).
    pub fn save(&self) {
        let segs = self.snapshot();
        let guards: Vec<_> = segs.iter().map(read).collect();
        let refs: Vec<&Segment> = guards.iter().map(|g| &**g).collect();
        match persist::save(&self.index_path, &refs) {
            Ok(bytes) => {
                self.dirty.store(false, Ordering::SeqCst);
                info!("[GlobalIndex] saved index ({} KB)", bytes / 1024);
            }
            Err(e) => self.set_error(Some(format!("Could not save index: {e}"))),
        }
    }

    /// Save on exit only if something changed since the last save.
    pub fn save_if_dirty(&self) {
        if self.dirty.load(Ordering::SeqCst) {
            self.save();
        }
    }

    fn saver_loop(&self) {
        loop {
            std::thread::sleep(SAVE_INTERVAL);
            if self.dirty.load(Ordering::SeqCst) && !self.is_scanning() {
                self.save();
            }
        }
    }

    // ----- full scans ---------------------------------------------------

    pub(crate) fn publish(&self, seg: Segment) {
        let root = seg.root.clone();
        let seg = Arc::new(RwLock::new(seg));
        let roots = self.normalized_roots();
        let mut segs = self.segments.write().unwrap_or_else(|e| e.into_inner());
        match segs.iter().position(|s| read(s).root == root) {
            Some(i) => segs[i] = seg,
            None => segs.push(seg),
        }
        segs.sort_by_key(|s| {
            let r = read(s).root.clone();
            roots.iter().position(|x| *x == r).unwrap_or(usize::MAX)
        });
    }

    /// True when the index holds data for this root from another disk.
    pub(crate) fn would_replace_other_disk(&self, new: &Segment) -> bool {
        self.segment_for(&new.root).is_some_and(|old| {
            let old = read(&old);
            !old.is_empty() && old.volume_uuid.is_some() && old.volume_uuid != new.volume_uuid
        })
    }

    /// Change only the state of an existing segment (data is kept).
    pub(crate) fn mark(&self, root: &str, state: RootState) {
        if let Some(seg) = self.segment_for(root) {
            seg.write().unwrap_or_else(|e| e.into_inner()).state = state;
        } else if state == RootState::Offline {
            let mut s = Segment::new(root);
            s.state = state;
            self.segments
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .push(Arc::new(RwLock::new(s)));
        }
    }

    pub fn is_scanning(&self) -> bool {
        self.scanning.load(Ordering::SeqCst)
    }

    /// Start a scan of all configured roots, or only of `only`.
    /// Returns an error if a scan is already running.
    pub fn start_scan(self: &Arc<Self>, only: Option<Vec<String>>) -> Result<(), String> {
        if self
            .scanning
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("A scan is already running".into());
        }
        let me = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("global-index-scan".into())
            .spawn(move || {
                let mut only = only;
                loop {
                    me.run_scan(only.take());
                    // Rescans requested by the watcher while we were busy.
                    let pending: Vec<String> = lock(&me.pending_rescan).drain().collect();
                    if pending.is_empty() || me.ctl.cancel.load(Ordering::SeqCst) {
                        break;
                    }
                    only = Some(pending);
                }
                me.scanning.store(false, Ordering::SeqCst);
                me.sync_live(); // new roots may have become watchable
            });
        if let Err(e) = spawned {
            self.scanning.store(false, Ordering::SeqCst);
            return Err(format!("Could not start scan thread: {e}"));
        }
        Ok(())
    }

    /// Synchronous scan (used by the scan thread and by tests).
    pub fn run_scan(&self, only: Option<Vec<String>>) {
        self.ctl.reset_progress();
        self.set_error(None);
        let settings = self.settings();
        let opts = scanner::options_from(&settings);
        let mut roots = settings::normalize_roots(&settings.roots).0;
        if let Some(only) = only {
            let only = settings::normalize_roots(&only).0;
            roots.retain(|r| only.contains(r));
        }
        for root in roots {
            if self.ctl.cancel.load(Ordering::SeqCst) {
                break;
            }
            // Never replace the data of one disk by that of another.
            if let Some(seg) = self.segment_for(&root) {
                if self.check_root(&seg) == Presence::OtherVolume {
                    self.set_error(Some(format!(
                        "{root} is on a different disk now. Its index was kept; \
                         remove the folder from the list and add it again to index this disk."
                    )));
                    continue;
                }
            }
            info!("[GlobalIndex] scanning {root}");
            *lock(&self.scanning_root) = Some(root.clone());
            let outcome = match scanner::scan_root(&root, &opts, &self.ctl) {
                // Unplugged while scanning: what was read is not the whole disk.
                ScanOutcome::Completed(s) | ScanOutcome::Denied(s)
                    if volume::presence(&s) != Presence::Here =>
                {
                    ScanOutcome::Missing
                }
                // Swapped after the check above.
                ScanOutcome::Completed(s) | ScanOutcome::Denied(s)
                    if self.would_replace_other_disk(&s) =>
                {
                    ScanOutcome::Missing
                }
                other => other,
            };
            match outcome {
                ScanOutcome::Completed(seg) | ScanOutcome::Denied(seg) => {
                    info!(
                        "[GlobalIndex] {root}: {} entries, {} issues, {} ms",
                        seg.len(),
                        seg.issue_count,
                        seg.scan_duration_ms
                    );
                    self.publish(seg);
                    *lock(&self.scanning_root) = None;
                    self.replay_deferred(&root);
                    self.save(); // checkpoint after every root
                }
                ScanOutcome::Missing => {
                    *lock(&self.scanning_root) = None;
                    self.drop_deferred(&root);
                    self.mark(&root, RootState::Offline);
                    self.save();
                }
                ScanOutcome::Cancelled => {
                    *lock(&self.scanning_root) = None;
                    self.replay_deferred(&root);
                    self.mark(&root, RootState::Partial);
                    break;
                }
            }
        }
        *lock(&self.scanning_root) = None;
        if let Ok(mut p) = self.ctl.current_path.lock() {
            p.clear();
        }
    }

    pub fn cancel_scan(&self) {
        self.ctl.cancel.store(true, Ordering::SeqCst);
    }

    pub fn set_paused(&self, paused: bool) {
        self.ctl.pause.store(paused, Ordering::SeqCst);
    }

    // ----- status -------------------------------------------------------

    pub fn status(&self) -> GlobalIndexStatus {
        let settings = self.settings();
        let (roots, covered) = settings::normalize_roots(&settings.roots);
        let watched = self.watched_roots();
        let watch_errors = lock(&self.watch_errors).clone();
        let mounts = volume::mounts_with_space();
        let table: Vec<_> = mounts.iter().map(|(m, _)| m.clone()).collect();
        let on_network = |r: &str| volume::mount_of(&table, r).is_some_and(|m| !m.local);
        let segs = self.snapshot();
        let guards: Vec<_> = segs.iter().map(read).collect();
        let root_status = roots
            .iter()
            .map(|r| match guards.iter().find(|s| &s.root == r) {
                Some(s) => RootStatus {
                    path: r.clone(),
                    state: s.state,
                    entries: s.live_len(),
                    scanned_at: s.scanned_at,
                    scan_duration_ms: s.scan_duration_ms,
                    updated_at: s.updated_at,
                    watching: watched.contains(r),
                    issue_count: s.issue_count,
                    issues: s
                        .issues
                        .iter()
                        .take(STATUS_ISSUES_PER_ROOT)
                        .cloned()
                        .collect(),
                    excluded_count: s.excluded_count,
                    offline_reason: s.offline_reason,
                    network: on_network(r),
                    watch_error: watch_errors.get(r).cloned(),
                },
                None => RootStatus {
                    path: r.clone(),
                    state: RootState::Pending,
                    entries: 0,
                    scanned_at: 0,
                    scan_duration_ms: 0,
                    updated_at: 0,
                    watching: false,
                    issue_count: 0,
                    issues: Vec::new(),
                    excluded_count: 0,
                    offline_reason: None,
                    network: on_network(r),
                    watch_error: None,
                },
            })
            .collect();
        GlobalIndexStatus {
            enabled: settings.enabled,
            loaded: self.loaded.load(Ordering::SeqCst),
            scanning: self.is_scanning(),
            paused: self.ctl.pause.load(Ordering::SeqCst),
            current_path: lock(&self.ctl.current_path).clone(),
            dirs_scanned: self.ctl.dirs_scanned.load(Ordering::Relaxed),
            entries_found: self.ctl.entries_found.load(Ordering::Relaxed),
            issues_found: self.ctl.issues_found.load(Ordering::Relaxed),
            total_entries: guards.iter().map(|s| s.live_len()).sum(),
            estimated_memory_bytes: guards.iter().map(|s| s.estimated_bytes()).sum(),
            roots: root_status,
            covered_roots: covered,
            unindexed_volumes: volume::unindexed(&mounts, &roots, settings.stay_on_volume),
            last_error: lock(&self.last_error).clone(),
            index_file: self.index_path.to_string_lossy().to_string(),
            watching: !watched.is_empty(),
            changes_applied: self.changes_applied.load(Ordering::Relaxed),
            last_change_at: self.last_change_at.load(Ordering::Relaxed),
            last_reconcile_at: self.last_reconcile_at.load(Ordering::Relaxed),
            unsaved_changes: self.dirty.load(Ordering::SeqCst),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(p: &std::path::Path) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"x").unwrap();
    }

    fn setup() -> (tempfile::TempDir, tempfile::TempDir, Arc<GlobalIndex>) {
        let data = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        write(&root.path().join("Docs/contract_2024.pdf"));
        write(&root.path().join("Docs/notes.md"));
        let s = GlobalIndexSettings {
            roots: vec![root.path().to_string_lossy().to_string()],
            excludes: vec![],
            ..Default::default()
        };
        let idx = Arc::new(GlobalIndex::new(s, data.path().join("idx.bin"), false));
        (data, root, idx)
    }

    fn q(text: &str) -> GlobalQuery {
        GlobalQuery {
            text: text.into(),
            ..Default::default()
        }
    }

    #[test]
    fn scan_then_search() {
        let (_d, _r, idx) = setup();
        idx.run_scan(None);
        assert_eq!(idx.search(&q("contract")).results.len(), 1);
        let st = idx.status();
        assert_eq!(st.roots[0].state, RootState::Ready);
        assert_eq!(st.total_entries, 4); // root, Docs, 2 files
    }

    #[test]
    fn index_survives_restart() {
        let (d, _r, idx) = setup();
        idx.run_scan(None);
        let again = GlobalIndex::new(idx.settings(), d.path().join("idx.bin"), false);
        again.load_from_disk();
        assert_eq!(again.search(&q("contract")).results.len(), 1);
    }

    #[test]
    fn unmounted_root_keeps_its_data_and_is_marked_offline() {
        let (_d, r, idx) = setup();
        idx.run_scan(None);
        let root_path = r.path().to_path_buf();
        std::fs::rename(&root_path, root_path.with_extension("away")).unwrap();
        idx.run_scan(None);
        assert_eq!(idx.status().roots[0].state, RootState::Offline);
        assert_eq!(
            idx.status().roots[0].offline_reason,
            Some(Presence::Missing)
        );
        assert_eq!(idx.search(&q("contract")).results.len(), 1);
        std::fs::rename(root_path.with_extension("away"), &root_path).unwrap();
    }

    #[test]
    fn removing_a_root_drops_its_data() {
        let (_d, _r, idx) = setup();
        idx.run_scan(None);
        let mut s = idx.settings();
        s.roots.clear();
        idx.set_settings(s).unwrap();
        assert!(idx.search(&q("contract")).results.is_empty());
    }

    #[test]
    fn disabled_index_returns_nothing() {
        let (_d, _r, idx) = setup();
        idx.run_scan(None);
        let mut s = idx.settings();
        s.enabled = false;
        idx.set_settings(s).unwrap();
        assert!(idx.search(&q("contract")).results.is_empty());
    }

    #[test]
    fn cancelled_root_keeps_previous_data() {
        let (_d, _r, idx) = setup();
        idx.run_scan(None);
        let root = idx.normalized_roots()[0].clone();
        idx.mark(&root, RootState::Partial);
        assert_eq!(idx.search(&q("contract")).results.len(), 1);
        assert_eq!(idx.status().roots[0].state, RootState::Partial);
    }

    #[test]
    fn second_scan_is_rejected_while_running() {
        let (_d, _r, idx) = setup();
        idx.scanning.store(true, Ordering::SeqCst);
        assert!(idx.start_scan(None).is_err());
        idx.scanning.store(false, Ordering::SeqCst);
    }
}
