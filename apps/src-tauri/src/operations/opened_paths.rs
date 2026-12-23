// Folders and files macOS asks the app to show: a folder dropped on the Dock icon,
// "Open in Xplorer" in the Services menu, and "Show in Finder" of other apps once
// this app stands in for the Finder. Often they come before the window has
// loaded, so they wait here until the frontend takes them.

use serde::Serialize;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Tells the frontend that paths are waiting.
const PATHS_OPENED_EVENT: &str = "paths-opened";

static WAITING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

#[derive(Debug, PartialEq, Serialize)]
pub struct OpenedPath {
    pub path: String,
    pub is_dir: bool,
}

/// Keeps the paths until `take_opened_paths`. Only the latest request counts:
/// the window can show one place at a time.
fn keep_opened_paths(paths: Vec<PathBuf>) {
    if !paths.is_empty() {
        *WAITING.lock().unwrap_or_else(|e| e.into_inner()) = paths;
    }
}

/// Shows the paths in the window, now or as soon as it has loaded.
pub fn show_opened_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    keep_opened_paths(paths);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
    }
    let _ = app.emit(PATHS_OPENED_EVENT, ());
}

/// The path as folder listings spell it, without a slash at the end. macOS sends
/// names with accents taken apart ("e" and its marks), which opens the same file
/// but is not equal to the name on disk.
fn as_on_disk(path: &Path) -> PathBuf {
    path.components().fold(PathBuf::new(), |dir, part| {
        let name = part.as_os_str();
        let spelled = (!name.as_encoded_bytes().is_ascii())
            .then(|| spelling_in(&dir, name))
            .flatten();
        dir.join(spelled.as_deref().unwrap_or(name))
    })
}

/// Another spelling of `name` in `dir`: the entry that is the same file.
#[cfg(unix)]
fn spelling_in(dir: &Path, name: &OsStr) -> Option<OsString> {
    use std::os::unix::fs::{DirEntryExt, MetadataExt};

    let inode = std::fs::symlink_metadata(dir.join(name)).ok()?.ino();
    let mut same_file = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        if entry.file_name() == name {
            return None;
        }
        if entry.ino() == inode {
            same_file = Some(entry.file_name());
        }
    }
    same_file
}

#[cfg(not(unix))]
fn spelling_in(_dir: &Path, _name: &OsStr) -> Option<OsString> {
    None
}

/// Hands over the waiting paths, once. Those that do not exist are left out.
#[tauri::command]
pub fn take_opened_paths() -> Vec<OpenedPath> {
    let paths = std::mem::take(&mut *WAITING.lock().unwrap_or_else(|e| e.into_inner()));
    paths
        .into_iter()
        .map(|path| as_on_disk(&path))
        .filter_map(|path| {
            let is_dir = std::fs::metadata(&path).ok()?.is_dir();
            Some(OpenedPath {
                path: path.to_string_lossy().into_owned(),
                is_dir,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    // One test: the waiting paths are shared by the whole process
    #[test]
    fn hands_over_the_latest_paths_once() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tệp số 2.txt");
        std::fs::write(&file, "x").unwrap();
        let slashed = PathBuf::from(format!("{}/", dir.path().display()));

        assert!(take_opened_paths().is_empty());

        keep_opened_paths(vec![dir.path().join("gone.txt")]);
        assert!(take_opened_paths().is_empty());

        keep_opened_paths(vec![file.clone()]);
        keep_opened_paths(vec![slashed, file.clone()]);
        keep_opened_paths(vec![]);
        let shown = |path: &std::path::Path, is_dir| OpenedPath {
            path: path.to_string_lossy().into_owned(),
            is_dir,
        };
        assert_eq!(
            take_opened_paths(),
            [shown(dir.path(), true), shown(&file, false)]
        );
        assert!(take_opened_paths().is_empty());

        keep_opened_paths(vec![PathBuf::from("/")]);
        assert_eq!(take_opened_paths()[0].path.len(), 1);
    }

    // Only macOS finds a file by either spelling
    #[cfg(target_os = "macos")]
    #[test]
    fn names_with_accents_are_spelled_as_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let on_disk = dir.path().join("T\u{00e0}i li\u{1ec7}u/t\u{1ec7}p.txt");
        std::fs::create_dir(on_disk.parent().unwrap()).unwrap();
        std::fs::write(&on_disk, "x").unwrap();
        let taken_apart = dir
            .path()
            .join("Ta\u{0300}i lie\u{0323}\u{0302}u/te\u{0323}\u{0302}p.txt");

        assert_ne!(taken_apart, on_disk);
        assert_eq!(as_on_disk(&taken_apart), on_disk);
        assert_eq!(as_on_disk(&on_disk), on_disk);

        // Nothing to find: the path stays as it came
        let gone = dir.path().join("kh\u{00f4}ng.txt");
        assert_eq!(as_on_disk(&gone), gone);
    }
}
