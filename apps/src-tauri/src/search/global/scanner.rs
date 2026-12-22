// SmartFile Global Index — metadata scanner.
//
// Walks one root depth-first on the calling thread (bounded concurrency: one
// scan thread in total). Only directory listings and `lstat` metadata are
// read — file contents are never opened, so cloud placeholders (iCloud,
// File Provider) are not downloaded. Hidden and excluded folders are pruned
// (not descended), symlinks are recorded but not followed, and every read
// error is recorded instead of stopping the scan.

use std::collections::HashSet;
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use super::settings::ExcludeRule;
use super::store::{flags, EntryKind, RootState, ScanIssue, Segment, NO_PARENT};
use super::update::Observed;

/// Shared scan state: cancel/pause flags and live progress counters.
#[derive(Default)]
pub struct ScanControl {
    pub cancel: AtomicBool,
    pub pause: AtomicBool,
    pub dirs_scanned: AtomicU64,
    pub entries_found: AtomicU64,
    pub issues_found: AtomicU64,
    pub current_path: Mutex<String>,
}

impl ScanControl {
    pub fn reset_progress(&self) {
        self.cancel.store(false, Ordering::SeqCst);
        self.pause.store(false, Ordering::SeqCst);
        self.dirs_scanned.store(0, Ordering::Relaxed);
        self.entries_found.store(0, Ordering::Relaxed);
        self.issues_found.store(0, Ordering::Relaxed);
        if let Ok(mut p) = self.current_path.lock() {
            p.clear();
        }
    }

    /// Block while paused. Returns `false` if cancelled.
    fn checkpoint(&self) -> bool {
        while self.pause.load(Ordering::Relaxed) {
            if self.cancel.load(Ordering::Relaxed) {
                return false;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        !self.cancel.load(Ordering::Relaxed)
    }
}

pub struct ScanOptions {
    pub rules: Vec<ExcludeRule>,
    pub include_hidden: bool,
    pub package_exts: HashSet<String>,
    pub stay_on_volume: bool,
}

pub enum ScanOutcome {
    /// Full scan finished (the segment may still contain recorded issues).
    Completed(Segment),
    /// Cancelled before the root finished; partial data is discarded.
    Cancelled,
    /// Root does not exist (e.g. unmounted volume).
    Missing,
    /// Root exists but cannot be listed (e.g. macOS privacy protection).
    Denied(Segment),
}

pub fn issue_kind(e: &std::io::Error) -> &'static str {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => "permission_denied",
        std::io::ErrorKind::NotFound => "not_found",
        _ => "io",
    }
}

pub(crate) fn mtime_secs(m: &Metadata) -> i64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(target_os = "macos")]
pub(crate) fn is_dataless(m: &Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const SF_DATALESS: u32 = 0x4000_0000;
    m.st_flags() & SF_DATALESS != 0
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn is_dataless(_m: &Metadata) -> bool {
    false
}

#[cfg(unix)]
fn device_of(m: &Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    Some(m.dev())
}

#[cfg(not(unix))]
fn device_of(_m: &Metadata) -> Option<u64> {
    None
}

/// Scan `root` into a fresh segment.
pub fn scan_root(root: &str, opts: &ScanOptions, ctl: &ScanControl) -> ScanOutcome {
    let started = Instant::now();
    let root_path = PathBuf::from(root);
    let root_meta = match fs::metadata(&root_path) {
        Ok(m) if m.is_dir() => m,
        Ok(_) => return ScanOutcome::Missing, // not a directory any more
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return ScanOutcome::Missing,
        Err(e) => {
            let mut seg = Segment::new(root);
            seg.push(NO_PARENT, root, EntryKind::Dir, 0, 0, 0);
            seg.record_issue(ScanIssue {
                path: root.to_string(),
                kind: issue_kind(&e).into(),
                message: e.to_string(),
            });
            seg.state = RootState::Denied;
            return ScanOutcome::Denied(seg);
        }
    };
    let root_dev = device_of(&root_meta);

    let mut seg = Segment::new(root);
    seg.root_dev = root_dev;
    seg.volume_uuid = super::volume::volume_uuid(&root_path);
    seg.verified = true;
    let root_id = seg.push(
        NO_PARENT,
        root,
        EntryKind::Dir,
        0,
        mtime_secs(&root_meta),
        0,
    );

    match walk_into(&mut seg, root_path, root_id, opts, ctl) {
        WalkEnd::Completed => {}
        WalkEnd::Cancelled => return ScanOutcome::Cancelled,
        WalkEnd::StartUnreadable => {
            seg.state = RootState::Denied;
            return ScanOutcome::Denied(seg);
        }
    }

    seg.state = RootState::Ready;
    seg.scanned_at = crate::utils::now_secs();
    seg.scan_duration_ms = started.elapsed().as_millis() as u64;
    ScanOutcome::Completed(seg)
}

pub enum WalkEnd {
    Completed,
    Cancelled,
    /// The starting folder could not be listed (issue recorded).
    StartUnreadable,
}

/// What the index stores about one path, from its `lstat` metadata.
pub fn observe(
    name: &str,
    meta: Option<&Metadata>,
    opts: &ScanOptions,
    root_dev: Option<u64>,
) -> Observed {
    let kind = match meta.map(|m| m.file_type()) {
        Some(t) if t.is_symlink() => EntryKind::Symlink,
        Some(t) if t.is_dir() => EntryKind::Dir,
        Some(t) if t.is_file() => EntryKind::File,
        _ => EntryKind::Other,
    };
    let (size, mtime, mut fl) = match meta {
        Some(m) => (
            if kind == EntryKind::File { m.len() } else { 0 },
            mtime_secs(m),
            if is_dataless(m) { flags::DATALESS } else { 0 },
        ),
        None => (0, 0, 0),
    };
    if kind == EntryKind::Dir {
        let ext = super::store::extension_of(name).to_lowercase();
        let is_package = !ext.is_empty() && opts.package_exts.contains(&ext);
        let other_volume =
            opts.stay_on_volume && root_dev.is_some() && meta.and_then(device_of) != root_dev;
        if is_package || other_volume {
            fl |= flags::NOT_DESCENDED;
        }
    }
    Observed {
        kind,
        size,
        mtime,
        flags: fl,
    }
}

/// `lstat` a path for an incremental update. `None` = it no longer exists.
/// Other errors (e.g. permission) are reported as `Err`.
pub fn observe_path(
    path: &Path,
    opts: &ScanOptions,
    root_dev: Option<u64>,
) -> Result<Option<Observed>, std::io::Error> {
    match fs::symlink_metadata(path) {
        Ok(m) => {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            Ok(Some(observe(&name, Some(&m), opts, root_dev)))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// A folder marked as a cache by a `CACHEDIR.TAG` file (Cargo `target/`,
/// many build tools; see https://bford.info/cachedir/). Such folders churn on
/// every build and are not worth indexing. Only the tag's metadata is read
/// (never its content), so a cloud placeholder is never downloaded.
pub fn is_cache_dir(dir: &Path) -> bool {
    fs::symlink_metadata(dir.join("CACHEDIR.TAG")).is_ok_and(|m| m.is_file())
}

/// True when `path` (inside `root`) must not be indexed: a hidden component
/// (unless allowed), an exclusion rule matching the path or a component, or
/// a folder below the root tagged with `CACHEDIR.TAG`.
pub fn is_ignored(root: &str, path: &Path, opts: &ScanOptions) -> bool {
    let Some(rest) =
        super::store::strip_path_prefix(&path.to_string_lossy(), root).map(|r| r.to_string())
    else {
        return true; // outside the root
    };
    let mut cur = PathBuf::from(root);
    for comp in rest
        .split(['/', std::path::MAIN_SEPARATOR])
        .filter(|c| !c.is_empty())
    {
        cur.push(comp);
        if !opts.include_hidden && comp.starts_with('.') {
            return true;
        }
        if opts.rules.iter().any(|r| r.matches(&cur, comp)) {
            return true;
        }
    }
    // Checked last: it costs one lstat per component.
    let mut cur = PathBuf::from(root);
    for comp in rest
        .split(['/', std::path::MAIN_SEPARATOR])
        .filter(|c| !c.is_empty())
    {
        cur.push(comp);
        if is_cache_dir(&cur) {
            return true;
        }
    }
    false
}

/// Depth-first walk of `start` (already indexed as `start_id`), appending
/// every descendant to `seg`. A directory's entry is always pushed before
/// its children.
pub fn walk_into(
    seg: &mut Segment,
    start: PathBuf,
    start_id: u32,
    opts: &ScanOptions,
    ctl: &ScanControl,
) -> WalkEnd {
    let root_dev = seg.root_dev;
    let mut stack: Vec<(PathBuf, u32)> = vec![(start, start_id)];

    while let Some((dir, dir_id)) = stack.pop() {
        if !ctl.checkpoint() {
            return WalkEnd::Cancelled;
        }
        if let Ok(mut p) = ctl.current_path.lock() {
            *p = dir.to_string_lossy().to_string();
        }

        let read = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(e) => {
                ctl.issues_found.fetch_add(1, Ordering::Relaxed);
                seg.record_issue(ScanIssue {
                    path: dir.to_string_lossy().to_string(),
                    kind: issue_kind(&e).into(),
                    message: e.to_string(),
                });
                seg.entries[dir_id as usize].flags |= flags::UNREADABLE;
                if dir_id == start_id {
                    return WalkEnd::StartUnreadable;
                }
                continue;
            }
        };
        ctl.dirs_scanned.fetch_add(1, Ordering::Relaxed);

        for item in read {
            let item = match item {
                Ok(i) => i,
                Err(e) => {
                    ctl.issues_found.fetch_add(1, Ordering::Relaxed);
                    seg.entries[dir_id as usize].flags |= flags::UNREADABLE; // incomplete
                    seg.record_issue(ScanIssue {
                        path: dir.to_string_lossy().to_string(),
                        kind: issue_kind(&e).into(),
                        message: e.to_string(),
                    });
                    continue;
                }
            };
            let os_name = item.file_name();
            let name = os_name.to_string_lossy();
            let path = item.path();

            if !opts.include_hidden && name.starts_with('.') {
                seg.excluded_count += 1;
                continue;
            }
            if opts.rules.iter().any(|r| r.matches(&path, &name)) {
                seg.excluded_count += 1;
                continue;
            }

            // lstat: never follows symlinks, never reads content.
            let meta = match item.metadata() {
                Ok(m) => Some(m),
                Err(e) => {
                    ctl.issues_found.fetch_add(1, Ordering::Relaxed);
                    seg.record_issue(ScanIssue {
                        path: path.to_string_lossy().to_string(),
                        kind: issue_kind(&e).into(),
                        message: e.to_string(),
                    });
                    None
                }
            };
            let obs = observe(&name, meta.as_ref(), opts, root_dev);
            if obs.kind == EntryKind::Dir && is_cache_dir(&path) {
                seg.excluded_count += 1;
                continue;
            }
            let id = seg.push(dir_id, &name, obs.kind, obs.size, obs.mtime, obs.flags);
            ctl.entries_found.fetch_add(1, Ordering::Relaxed);
            if obs.kind == EntryKind::Dir && obs.flags & flags::NOT_DESCENDED == 0 {
                stack.push((path, id));
            }
        }
    }
    WalkEnd::Completed
}

/// Build scan options from settings.
pub fn options_from(settings: &super::settings::GlobalIndexSettings) -> ScanOptions {
    ScanOptions {
        rules: super::settings::compile_rules(&settings.excludes),
        include_hidden: settings.include_hidden,
        package_exts: settings
            .package_extensions
            .iter()
            .map(|e| e.trim_start_matches('.').to_lowercase())
            .collect(),
        stay_on_volume: settings.stay_on_volume,
    }
}

/// Convenience for tests and tools: scan with default options.
#[allow(dead_code)]
pub fn scan_path_default(root: &Path) -> ScanOutcome {
    let opts = options_from(&super::settings::GlobalIndexSettings::default());
    scan_root(&root.to_string_lossy(), &opts, &ScanControl::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::global::query::{search, GlobalQuery};

    fn opts(rules: &[&str]) -> ScanOptions {
        let s = super::super::settings::GlobalIndexSettings {
            excludes: rules.iter().map(|r| r.to_string()).collect(),
            ..Default::default()
        };
        options_from(&s)
    }

    fn write(p: &Path) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"x").unwrap();
    }

    fn completed(o: ScanOutcome) -> Segment {
        match o {
            ScanOutcome::Completed(s) => s,
            _ => panic!("scan did not complete"),
        }
    }

    fn all_paths(seg: &Segment) -> Vec<String> {
        (0..seg.len() as u32).map(|i| seg.path(i)).collect()
    }

    #[test]
    fn indexes_every_file_and_folder_by_name_including_binaries() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("Photos/IMG_0001.HEIC"));
        write(&t.path().join("Work/report.pdf"));
        write(&t.path().join("Work/tool.exe"));
        fs::create_dir_all(t.path().join("Empty Folder")).unwrap();
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        let p = all_paths(&seg);
        for n in [
            "IMG_0001.HEIC",
            "report.pdf",
            "tool.exe",
            "Empty Folder",
            "Photos",
            "Work",
        ] {
            assert!(p.iter().any(|x| x.ends_with(n)), "missing {n}");
        }
        assert_eq!(seg.state, RootState::Ready);
        #[cfg(target_os = "macos")]
        assert_eq!(
            seg.volume_uuid,
            crate::search::global::volume::volume_uuid(t.path())
        );
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_folder_is_not_reported_as_indexed() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("Locked/secret.txt"));
        write(&t.path().join("Open/a.txt"));
        let locked = t.path().join("Locked");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let indexed = |dir: &str| {
            let q = GlobalQuery {
                text: "secret".into(),
                scope: Some(t.path().join(dir).to_string_lossy().to_string()),
                ..Default::default()
            };
            search(&[&seg], &q).scope_indexed
        };
        assert!(indexed("Open"));
        assert!(!indexed("Locked"));
    }

    #[test]
    fn hidden_folders_are_pruned_not_just_skipped() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join(".git/objects/ab/HEAD"));
        write(&t.path().join("visible.txt"));
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        let p = all_paths(&seg);
        assert!(!p.iter().any(|x| x.contains(".git") || x.ends_with("HEAD")));
        assert!(p.iter().any(|x| x.ends_with("visible.txt")));
        assert!(seg.excluded_count >= 1);
    }

    #[test]
    fn cachedir_tagged_folders_are_pruned() {
        let t = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(t.path()).unwrap();
        write(&root.join("proj/target/CACHEDIR.TAG"));
        write(&root.join("proj/target/debug/app.o"));
        write(&root.join("proj/src/main.rs"));
        let o = opts(&[]);
        let r = root.to_string_lossy().to_string();
        let seg = completed(scan_root(&r, &o, &ScanControl::default()));
        let p = all_paths(&seg);
        assert!(!p.iter().any(|x| x.contains("target")));
        assert!(p.iter().any(|x| x.ends_with("main.rs")));
        assert!(is_ignored(&r, &root.join("proj/target/debug/app.o"), &o));
        assert!(is_ignored(&r, &root.join("proj/target"), &o));
        assert!(!is_ignored(&r, &root.join("proj/src/main.rs"), &o));
    }

    #[test]
    fn exclusion_rules_prune_by_name_glob_and_path() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("app/node_modules/lib/index.js"));
        write(&t.path().join("cache/Store.photoslibrary/db.sqlite"));
        write(&t.path().join("skipme/secret.txt"));
        write(&t.path().join("keep/me.txt"));
        let skip = t.path().join("skipme").to_string_lossy().to_string();
        // Roots are canonical in the app (settings::normalize_roots); on macOS the
        // temp dir is under the /var -> /private/var symlink, as is the parsed rule.
        let root = fs::canonicalize(t.path()).unwrap();
        let seg = completed(scan_root(
            &root.to_string_lossy(),
            &opts(&["node_modules", "*.photoslibrary", &skip]),
            &ScanControl::default(),
        ));
        let p = all_paths(&seg);
        assert!(!p.iter().any(|x| x.contains("node_modules")));
        assert!(!p.iter().any(|x| x.contains("photoslibrary")));
        assert!(!p.iter().any(|x| x.contains("skipme")));
        assert!(p.iter().any(|x| x.ends_with("me.txt")));
    }

    #[test]
    fn packages_are_indexed_but_not_descended() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("Calc.app/Contents/Info.plist"));
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        let p = all_paths(&seg);
        assert!(p.iter().any(|x| x.ends_with("Calc.app")));
        assert!(!p.iter().any(|x| x.contains("Contents")));
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_recorded_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write(&outside.path().join("outside.txt"));
        std::os::unix::fs::symlink(outside.path(), t.path().join("link")).unwrap();
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        let p = all_paths(&seg);
        assert!(p.iter().any(|x| x.ends_with("link")));
        assert!(!p.iter().any(|x| x.ends_with("outside.txt")));
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_folder_is_recorded_and_scan_continues() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("locked/inside.txt"));
        write(&t.path().join("open/ok.txt"));
        let locked = t.path().join("locked");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let readable_anyway = fs::read_dir(&locked).is_ok(); // true when running as root
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let p = all_paths(&seg);
        assert!(p.iter().any(|x| x.ends_with("ok.txt")));
        assert!(p.iter().any(|x| x.ends_with("locked")));
        if !readable_anyway {
            assert_eq!(seg.issue_count, 1);
            assert_eq!(seg.issues[0].kind, "permission_denied");
            assert!(!p.iter().any(|x| x.ends_with("inside.txt")));
        }
    }

    #[test]
    fn missing_root_is_reported_as_missing() {
        let t = tempfile::tempdir().unwrap();
        let gone = t.path().join("unmounted");
        let o = scan_root(&gone.to_string_lossy(), &opts(&[]), &ScanControl::default());
        assert!(matches!(o, ScanOutcome::Missing));
    }

    #[test]
    fn cancel_stops_the_scan() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("a/b.txt"));
        let ctl = ScanControl::default();
        ctl.cancel.store(true, Ordering::SeqCst);
        let o = scan_root(&t.path().to_string_lossy(), &opts(&[]), &ctl);
        assert!(matches!(o, ScanOutcome::Cancelled));
    }

    #[test]
    fn vietnamese_names_in_nfd_are_searchable() {
        let t = tempfile::tempdir().unwrap();
        // NFD spelling of "Hợp đồng.pdf" as macOS may store it.
        write(
            &t.path()
                .join("Ho\u{031B}\u{0323}p \u{0111}o\u{0302}\u{0300}ng.pdf"),
        );
        let seg = completed(scan_root(
            &t.path().to_string_lossy(),
            &opts(&[]),
            &ScanControl::default(),
        ));
        let segs = vec![&seg];
        for text in ["hợp đồng", "hop dong", "HỢP"] {
            let r = search(
                &segs,
                &GlobalQuery {
                    text: text.into(),
                    ..Default::default()
                },
            );
            assert_eq!(r.results.len(), 1, "query {text}");
        }
    }

    #[test]
    fn progress_counters_move() {
        let t = tempfile::tempdir().unwrap();
        write(&t.path().join("a/b/c.txt"));
        let ctl = ScanControl::default();
        let _ = completed(scan_root(&t.path().to_string_lossy(), &opts(&[]), &ctl));
        assert_eq!(ctl.dirs_scanned.load(Ordering::Relaxed), 3);
        assert_eq!(ctl.entries_found.load(Ordering::Relaxed), 3);
    }
}
