// SmartFile Global Index — lifecycle manager (singleton).
//
// Owns the segments, settings and the single scan thread. Queries clone the
// list of `Arc<Segment>` under a short read lock and then run without any
// lock, so a scan publishing a new segment never blocks searching.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use tracing::{info, warn};

use super::persist;
use super::query::{self, GlobalQuery, GlobalSearchResponse};
use super::scanner::{self, ScanControl, ScanOutcome};
use super::settings::{self, GlobalIndexSettings};
use super::store::{RootState, ScanIssue, Segment};

/// Issues returned per root in the status (the segment keeps up to MAX_ISSUES).
const STATUS_ISSUES_PER_ROOT: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootStatus {
    pub path: String,
    pub state: RootState,
    pub entries: usize,
    pub scanned_at: u64,
    pub scan_duration_ms: u64,
    pub issue_count: u64,
    pub issues: Vec<ScanIssue>,
    pub excluded_count: u64,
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
    pub last_error: Option<String>,
    pub index_file: String,
}

pub struct GlobalIndex {
    segments: RwLock<Vec<Arc<Segment>>>,
    settings: Mutex<GlobalIndexSettings>,
    ctl: ScanControl,
    scanning: AtomicBool,
    loaded: AtomicBool,
    last_error: Mutex<Option<String>>,
    index_path: PathBuf,
    persist_settings: bool,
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

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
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
        }
    }

    fn set_error(&self, e: Option<String>) {
        if let Some(ref msg) = e {
            warn!("[GlobalIndex] {msg}");
        }
        *lock(&self.last_error) = e;
    }

    fn snapshot(&self) -> Vec<Arc<Segment>> {
        self.segments
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Load the saved index in the background. Never scans by itself: the
    /// first scan is started by the user (it may trigger macOS privacy prompts).
    pub fn init_background(self: &Arc<Self>) {
        let me = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("global-index-load".into())
            .spawn(move || me.load_from_disk());
    }

    pub fn load_from_disk(&self) {
        match persist::load(&self.index_path) {
            Ok(Some(segs)) => {
                let roots = self.normalized_roots();
                let kept: Vec<Arc<Segment>> = segs
                    .into_iter()
                    .filter(|s| roots.contains(&s.root))
                    .map(Arc::new)
                    .collect();
                info!(
                    "[GlobalIndex] loaded {} entries in {} roots",
                    kept.iter().map(|s| s.len()).sum::<usize>(),
                    kept.len()
                );
                *self.segments.write().unwrap_or_else(|e| e.into_inner()) = kept;
            }
            Ok(None) => {}
            Err(e) => self.set_error(Some(format!(
                "Saved index could not be read ({e}); run a scan to rebuild it"
            ))),
        }
        self.loaded.store(true, Ordering::SeqCst);
    }

    fn normalized_roots(&self) -> Vec<String> {
        settings::normalize_roots(&lock(&self.settings).roots).0
    }

    pub fn settings(&self) -> GlobalIndexSettings {
        lock(&self.settings).clone()
    }

    /// Replace settings. Segments of roots no longer configured are dropped.
    pub fn set_settings(&self, new: GlobalIndexSettings) -> Result<(), String> {
        if self.persist_settings {
            settings::save_settings(&new)?;
        }
        *lock(&self.settings) = new;
        let roots = self.normalized_roots();
        let changed = {
            let mut segs = self.segments.write().unwrap_or_else(|e| e.into_inner());
            let before = segs.len();
            segs.retain(|s| roots.contains(&s.root));
            segs.len() != before
        };
        if changed {
            self.save();
        }
        Ok(())
    }

    pub fn search(&self, q: &GlobalQuery) -> GlobalSearchResponse {
        let segs = if lock(&self.settings).enabled {
            self.snapshot()
        } else {
            Vec::new()
        };
        query::search(&segs, q)
    }

    fn save(&self) {
        let segs = self.snapshot();
        let refs: Vec<&Segment> = segs.iter().map(|s| s.as_ref()).collect();
        match persist::save(&self.index_path, &refs) {
            Ok(bytes) => info!("[GlobalIndex] saved index ({} KB)", bytes / 1024),
            Err(e) => self.set_error(Some(format!("Could not save index: {e}"))),
        }
    }

    fn publish(&self, seg: Segment) {
        let seg = Arc::new(seg);
        let roots = self.normalized_roots();
        let mut segs = self.segments.write().unwrap_or_else(|e| e.into_inner());
        match segs.iter().position(|s| s.root == seg.root) {
            Some(i) => segs[i] = seg,
            None => segs.push(seg),
        }
        // Keep the configured order.
        segs.sort_by_key(|s| {
            roots
                .iter()
                .position(|r| r == &s.root)
                .unwrap_or(usize::MAX)
        });
    }

    /// Change only the state of an existing segment (data is kept).
    fn mark(&self, root: &str, state: RootState) {
        let mut segs = self.segments.write().unwrap_or_else(|e| e.into_inner());
        if let Some(i) = segs.iter().position(|s| s.root == root) {
            if segs[i].state != state {
                let mut s = (*segs[i]).clone();
                s.state = state;
                segs[i] = Arc::new(s);
            }
        } else if state == RootState::Offline {
            let mut s = Segment::new(root);
            s.state = state;
            segs.push(Arc::new(s));
        }
    }

    pub fn is_scanning(&self) -> bool {
        self.scanning.load(Ordering::SeqCst)
    }

    /// Start a scan of all configured roots, or only of `only` (which must be
    /// configured roots). Returns an error if a scan is already running.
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
                me.run_scan(only);
                me.scanning.store(false, Ordering::SeqCst);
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
            info!("[GlobalIndex] scanning {root}");
            match scanner::scan_root(&root, &opts, &self.ctl) {
                ScanOutcome::Completed(seg) => {
                    info!(
                        "[GlobalIndex] {root}: {} entries, {} issues, {} ms",
                        seg.len(),
                        seg.issue_count,
                        seg.scan_duration_ms
                    );
                    self.publish(seg);
                    self.save(); // checkpoint after every root
                }
                ScanOutcome::Denied(seg) => {
                    self.publish(seg);
                    self.save();
                }
                ScanOutcome::Missing => {
                    self.mark(&root, RootState::Offline);
                    self.save();
                }
                ScanOutcome::Cancelled => {
                    self.mark(&root, RootState::Partial);
                    break;
                }
            }
        }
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

    pub fn status(&self) -> GlobalIndexStatus {
        let settings = self.settings();
        let (roots, covered) = settings::normalize_roots(&settings.roots);
        let segs = self.snapshot();
        let root_status = roots
            .iter()
            .map(|r| match segs.iter().find(|s| &s.root == r) {
                Some(s) => RootStatus {
                    path: r.clone(),
                    state: s.state,
                    entries: s.len(),
                    scanned_at: s.scanned_at,
                    scan_duration_ms: s.scan_duration_ms,
                    issue_count: s.issue_count,
                    issues: s
                        .issues
                        .iter()
                        .take(STATUS_ISSUES_PER_ROOT)
                        .cloned()
                        .collect(),
                    excluded_count: s.excluded_count,
                },
                None => RootStatus {
                    path: r.clone(),
                    state: RootState::Pending,
                    entries: 0,
                    scanned_at: 0,
                    scan_duration_ms: 0,
                    issue_count: 0,
                    issues: Vec::new(),
                    excluded_count: 0,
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
            total_entries: segs.iter().map(|s| s.len()).sum(),
            estimated_memory_bytes: segs.iter().map(|s| s.estimated_bytes()).sum(),
            roots: root_status,
            covered_roots: covered,
            last_error: lock(&self.last_error).clone(),
            index_file: self.index_path.to_string_lossy().to_string(),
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

    fn setup() -> (tempfile::TempDir, tempfile::TempDir, GlobalIndex) {
        let data = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        write(&root.path().join("Docs/contract_2024.pdf"));
        write(&root.path().join("Docs/notes.md"));
        let s = GlobalIndexSettings {
            roots: vec![root.path().to_string_lossy().to_string()],
            excludes: vec![],
            ..Default::default()
        };
        let idx = GlobalIndex::new(s, data.path().join("idx.bin"), false);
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
        let r = idx.search(&q("contract"));
        assert_eq!(r.results.len(), 1);
        let st = idx.status();
        assert_eq!(st.roots[0].state, RootState::Ready);
        assert_eq!(st.total_entries, 4); // root, Docs, 2 files
    }

    #[test]
    fn index_survives_restart() {
        let (d, r, idx) = setup();
        idx.run_scan(None);
        let settings = idx.settings();
        drop(idx);
        let again = GlobalIndex::new(settings, d.path().join("idx.bin"), false);
        again.load_from_disk();
        assert_eq!(again.search(&q("contract")).results.len(), 1);
        drop(r);
    }

    #[test]
    fn unmounted_root_keeps_its_data_and_is_marked_offline() {
        let (_d, r, idx) = setup();
        idx.run_scan(None);
        let root_path = r.path().to_path_buf();
        // Simulate unmount: the folder disappears.
        std::fs::rename(&root_path, root_path.with_extension("away")).unwrap();
        idx.run_scan(None);
        assert_eq!(idx.status().roots.len(), 1);
        let segs = idx.snapshot();
        assert_eq!(segs[0].state, RootState::Offline);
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
    fn cancelled_scan_keeps_previous_data() {
        let (_d, _r, idx) = setup();
        idx.run_scan(None);
        idx.ctl.reset_progress();
        idx.ctl.cancel.store(true, Ordering::SeqCst);
        // run_scan resets flags, so cancel via a pre-set pause+cancel path:
        // call scan_root directly to emulate a cancel during the root.
        let opts = scanner::options_from(&idx.settings());
        let root = idx.normalized_roots()[0].clone();
        assert!(matches!(
            scanner::scan_root(&root, &opts, &idx.ctl),
            ScanOutcome::Cancelled
        ));
        idx.mark(&root, RootState::Partial);
        assert_eq!(idx.search(&q("contract")).results.len(), 1);
        assert_eq!(idx.status().roots[0].state, RootState::Partial);
    }

    #[test]
    fn second_scan_is_rejected_while_running() {
        let (_d, _r, idx) = setup();
        let idx = Arc::new(idx);
        idx.set_paused(true); // hold the scan at its first checkpoint
        idx.scanning.store(true, Ordering::SeqCst);
        assert!(idx.start_scan(None).is_err());
        idx.scanning.store(false, Ordering::SeqCst);
        idx.set_paused(false);
    }
}
