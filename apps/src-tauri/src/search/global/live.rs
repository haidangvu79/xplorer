// SmartFile Global Index — live updates from the file system watcher.
//
// Uses `notify` directly (FSEvents on macOS, inotify on Linux,
// ReadDirectoryChangesW on Windows). `notify-debouncer-full` is deliberately
// not used: on macOS its file-id cache walks the whole watched tree at
// startup, which doubles the cost of watching a home folder.
//
// Events are not trusted for their meaning (rename pairing, kinds); each
// event only says "look at this path again". The batch handler stats every
// path and reconciles the index with what is on disk. Events flagged
// "rescan" (FSEvents dropped events / kernel queue overflow) trigger a full
// rescan of the affected root.

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};
use tracing::{info, warn};

use super::manager::GlobalIndex;

/// Quiet time that closes a batch.
const BATCH_QUIET: Duration = Duration::from_millis(300);
/// Upper bound for a batch while events keep arriving.
const BATCH_MAX: Duration = Duration::from_millis(1500);

/// What one batch of watcher events asks the index to do.
#[derive(Debug, Default)]
pub struct ChangeBatch {
    pub paths: HashSet<PathBuf>,
    /// Roots whose events were dropped: they need a full rescan.
    pub rescan_roots: HashSet<String>,
}

pub struct LiveWatcher {
    // Dropping the watcher closes the channel, which ends the thread.
    _watcher: RecommendedWatcher,
}

/// Root (from `roots`) that contains `path`, longest match first.
pub fn root_for<'a>(roots: &'a [String], path: &Path) -> Option<&'a str> {
    let p = path.to_string_lossy();
    roots
        .iter()
        .filter(|r| super::store::strip_path_prefix(&p, r).is_some())
        .max_by_key(|r| r.len())
        .map(|r| r.as_str())
}

/// Start watching `root` (canonical path) with a watcher of its own.
pub fn start(root: &str, index: Arc<GlobalIndex>) -> Result<LiveWatcher, String> {
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(move |res| {
        let _ = tx.send(res);
    })
    .map_err(|e| format!("cannot create file watcher: {e}"))?;
    watcher
        .watch(Path::new(root), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    let roots = vec![root.to_string()];
    // The thread must not keep the index alive.
    let index = Arc::downgrade(&index);
    std::thread::Builder::new()
        .name("global-index-live".into())
        .spawn(move || event_loop(rx, roots, index))
        .map_err(|e| format!("cannot start watcher thread: {e}"))?;

    info!("[GlobalIndex] watching {root}");
    Ok(LiveWatcher { _watcher: watcher })
}

pub(crate) fn add_event(
    batch: &mut ChangeBatch,
    roots: &[String],
    res: notify::Result<notify::Event>,
) {
    match res {
        Ok(ev) => {
            if ev.need_rescan() {
                if ev.paths.is_empty() {
                    batch.rescan_roots.extend(roots.iter().cloned());
                }
                for p in &ev.paths {
                    if let Some(r) = root_for(roots, p) {
                        batch.rescan_roots.insert(r.to_string());
                    }
                }
                return;
            }
            if matches!(ev.kind, notify::EventKind::Access(_)) {
                return;
            }
            batch.paths.extend(ev.paths);
        }
        Err(e) => {
            // Errors may mean lost events: rescan the roots they mention.
            warn!("[GlobalIndex] watcher error: {e}");
            for p in &e.paths {
                if let Some(r) = root_for(roots, p) {
                    batch.rescan_roots.insert(r.to_string());
                }
            }
        }
    }
}

fn event_loop(
    rx: mpsc::Receiver<notify::Result<notify::Event>>,
    roots: Vec<String>,
    index: Weak<GlobalIndex>,
) {
    let apply = |batch| {
        if let Some(index) = index.upgrade() {
            index.apply_batch(batch);
        }
    };
    loop {
        let first = match rx.recv() {
            Ok(ev) => ev,
            Err(_) => return, // watcher dropped
        };
        let mut batch = ChangeBatch::default();
        add_event(&mut batch, &roots, first);
        let started = Instant::now();
        loop {
            let left = BATCH_MAX.saturating_sub(started.elapsed());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(BATCH_QUIET.min(left)) {
                Ok(ev) => add_event(&mut batch, &roots, ev),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    apply(batch);
                    return;
                }
            }
        }
        apply(batch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn root_for_picks_longest_matching_root() {
        let roots = vec!["/a".to_string(), "/a/b".to_string(), "/c".to_string()];
        assert_eq!(root_for(&roots, Path::new("/a/b/x")), Some("/a/b"));
        assert_eq!(root_for(&roots, Path::new("/a/bx")), Some("/a"));
        assert_eq!(root_for(&roots, Path::new("/z")), None);
    }

    #[test]
    fn rescan_flag_marks_the_root() {
        let roots = vec!["/a".to_string()];
        let mut b = ChangeBatch::default();
        let ev = notify::Event::new(notify::EventKind::Other)
            .add_path(PathBuf::from("/a/x"))
            .set_flag(notify::event::Flag::Rescan);
        add_event(&mut b, &roots, Ok(ev));
        assert!(b.rescan_roots.contains("/a"));
        assert!(b.paths.is_empty());
    }

    #[test]
    fn access_events_are_ignored() {
        let roots = vec!["/a".to_string()];
        let mut b = ChangeBatch::default();
        let ev = notify::Event::new(notify::EventKind::Access(notify::event::AccessKind::Any))
            .add_path(PathBuf::from("/a/x"));
        add_event(&mut b, &roots, Ok(ev));
        assert!(b.paths.is_empty());
    }
}
