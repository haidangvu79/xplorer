// Removable-volume tests on real (small) disk images. They need `hdiutil`
// (no admin rights) and take a few seconds, so they only run on request:
//   cargo test --lib volume_tests -- --ignored --test-threads=1

use super::live::ChangeBatch;
use super::manager::GlobalIndex;
use super::query::GlobalQuery;
use super::settings::GlobalIndexSettings;
use super::store::RootState;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

fn hdiutil(args: &[&str]) -> bool {
    Command::new("hdiutil")
        .args(args)
        .output()
        .is_ok_and(|o| o.status.success())
}

/// A disk image that is detached again when the test ends.
struct Disk {
    image: PathBuf,
    mounted_at: Option<PathBuf>,
}

impl Disk {
    fn new(dir: &Path, file: &str) -> Self {
        Self::with_fs(dir, file, "APFS")
    }
    fn with_fs(dir: &Path, file: &str, fs_name: &str) -> Self {
        let image = dir.join(file);
        let img = image.to_string_lossy().to_string();
        assert!(
            hdiutil(&[
                "create", "-quiet", "-size", "20m", "-fs", fs_name, "-volname", "SFTEST", &img
            ]),
            "hdiutil create failed"
        );
        Disk {
            image,
            mounted_at: None,
        }
    }
    fn attach(&mut self, at: &Path) {
        fs::create_dir_all(at).unwrap();
        let (img, mnt) = (self.image.to_string_lossy(), at.to_string_lossy());
        assert!(
            hdiutil(&["attach", "-quiet", "-nobrowse", "-mountpoint", &mnt, &img]),
            "hdiutil attach failed"
        );
        self.mounted_at = Some(at.to_path_buf());
    }
    fn detach(&mut self) {
        if let Some(at) = self.mounted_at.take() {
            let at = at.to_string_lossy();
            assert!(
                hdiutil(&["detach", "-quiet", &at]) || hdiutil(&["detach", "-force", &at]),
                "hdiutil detach failed"
            );
        }
    }
}

impl Drop for Disk {
    fn drop(&mut self) {
        if let Some(at) = self.mounted_at.take() {
            hdiutil(&["detach", "-force", &at.to_string_lossy()]);
        }
    }
}

fn write(p: &Path) {
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, b"x").unwrap();
}

/// One indexed disk with `Docs/kept.txt` on it.
struct Setup {
    // Declared before the folders, so it is detached before they are removed.
    disk: Disk,
    tmp: tempfile::TempDir,
    mnt: PathBuf,
    idx: Arc<GlobalIndex>,
}

fn new_index(root: &Path, tmp: &Path) -> Arc<GlobalIndex> {
    let s = GlobalIndexSettings {
        roots: vec![root.to_string_lossy().to_string()],
        ..Default::default()
    };
    Arc::new(GlobalIndex::new(s, tmp.join("idx.bin"), false))
}

impl Setup {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(tmp.path()).unwrap();
        let mnt = base.join("usb");
        let mut disk = Disk::new(&base, "a.dmg");
        disk.attach(&mnt);
        write(&mnt.join("Docs/kept.txt"));
        let idx = new_index(&mnt, &base);
        idx.run_scan(None);
        let s = Setup {
            disk,
            tmp,
            mnt,
            idx,
        };
        assert_eq!(hits(&s.idx, "kept"), 1);
        s
    }
    fn base(&self) -> PathBuf {
        fs::canonicalize(self.tmp.path()).unwrap()
    }
}

fn hits(idx: &GlobalIndex, text: &str) -> usize {
    idx.search(&GlobalQuery {
        text: text.into(),
        ..Default::default()
    })
    .total_matches
}

fn batch(idx: &Arc<GlobalIndex>, paths: &[PathBuf]) {
    idx.apply_batch(ChangeBatch {
        paths: paths.iter().cloned().collect(),
        ..Default::default()
    });
}

#[test]
#[ignore]
fn uuid_identifies_a_disk_across_remounts() {
    use super::volume::volume_uuid;
    let tmp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(tmp.path()).unwrap();
    let mnt = base.join("usb");
    let mut seen = vec![volume_uuid(&base).unwrap()];
    for (i, fs_name) in ["APFS", "ExFAT", "MS-DOS FAT16"].iter().enumerate() {
        let mut disk = Disk::with_fs(&base, &format!("{i}.dmg"), fs_name);
        disk.attach(&mnt);
        let id = volume_uuid(&mnt).expect(fs_name);
        assert!(!seen.contains(&id), "{fs_name}: not unique");
        disk.detach();
        disk.attach(&mnt);
        assert_eq!(volume_uuid(&mnt).as_ref(), Some(&id), "{fs_name}");
        disk.detach();
        seen.push(id);
    }
}

/// Not a check: prints what the OS watcher reports when a disk goes away.
#[test]
#[ignore]
fn probe_events_on_unmount() {
    use notify::{RecursiveMode, Watcher};
    let mut s = Setup::new();
    let (tx, rx) = std::sync::mpsc::channel();
    let mut w = notify::recommended_watcher(tx).unwrap();
    w.watch(&s.mnt, RecursiveMode::Recursive).unwrap();
    std::thread::sleep(Duration::from_millis(500));
    s.disk.detach();
    println!("-- detached");
    while let Ok(ev) = rx.recv_timeout(Duration::from_secs(3)) {
        println!("{ev:?}");
    }
}

// R1: events for paths on a disk that was just removed.
#[test]
#[ignore]
fn r1_unplugged_disk_keeps_its_entries() {
    let mut s = Setup::new();
    s.disk.detach();
    batch(&s.idx, &[s.mnt.join("Docs"), s.mnt.join("Docs/kept.txt")]);
    assert_eq!(hits(&s.idx, "kept"), 1);
    assert_eq!(s.idx.status().roots[0].state, RootState::Offline);
}

// R1/R3: the mount folder is still there, but empty.
#[test]
#[ignore]
fn r3_empty_mount_folder_does_not_wipe_the_index() {
    let mut s = Setup::new();
    s.disk.detach();
    // Give the leftover folder another mtime than the disk's root had.
    std::thread::sleep(Duration::from_millis(1100));
    fs::create_dir_all(s.mnt.join("tmp")).unwrap();
    fs::remove_dir(s.mnt.join("tmp")).unwrap();
    s.idx.reconcile_all();
    assert_eq!(hits(&s.idx, "kept"), 1, "after reconcile");
    s.idx.run_scan(None);
    assert_eq!(hits(&s.idx, "kept"), 1, "after scan");
}

// R3: another disk mounted at the same path.
#[test]
#[ignore]
fn r3_other_disk_at_the_same_path_does_not_replace_the_index() {
    let mut s = Setup::new();
    s.disk.detach();
    std::thread::sleep(Duration::from_millis(1100)); // mtimes are in seconds
    let mut other = Disk::new(&s.base(), "b.dmg");
    other.attach(&s.mnt);
    write(&s.mnt.join("Else/stranger.txt"));
    s.idx.reconcile_all();
    assert_eq!(hits(&s.idx, "kept"), 1, "after reconcile");
    assert_eq!(hits(&s.idx, "stranger"), 0, "after reconcile");
    s.idx.run_scan(None);
    assert_eq!(hits(&s.idx, "kept"), 1, "after scan");
    assert_eq!(hits(&s.idx, "stranger"), 0, "after scan");
    let reason = |idx: &GlobalIndex| idx.status().roots[0].offline_reason;
    assert_eq!(reason(&s.idx), Some(super::volume::Presence::OtherVolume));

    // The reason goes away with the problem.
    other.detach();
    s.disk.attach(&s.mnt);
    s.idx.reconcile_all();
    assert_eq!(reason(&s.idx), None);
}

// R2: the same disk comes back with another device number.
#[test]
#[ignore]
fn r2_new_folder_is_scanned_after_replugging() {
    use std::os::unix::fs::MetadataExt;
    let mut s = Setup::new();
    let before = fs::metadata(&s.mnt).unwrap().dev();
    s.disk.detach();
    // Take the freed device numbers so that the disk gets new ones.
    let mut filler = Disk::new(&s.base(), "b.dmg");
    filler.attach(&s.base().join("filler"));
    s.disk.attach(&s.mnt);
    let after = fs::metadata(&s.mnt).unwrap().dev();
    assert_ne!(before, after, "test needs a changed device number");
    write(&s.mnt.join("New/fresh.txt"));
    s.idx.reconcile_all();
    assert_eq!(hits(&s.idx, "fresh"), 1);
}

// R4: the app starts while the disk is unplugged.
#[test]
#[ignore]
fn r4_missing_disk_is_offline_at_startup() {
    let mut s = Setup::new();
    s.idx.save();
    s.disk.detach();
    let again = new_index(&s.mnt, &s.base());
    again.load_from_disk();
    again.reconcile_all();
    assert_eq!(hits(&again, "kept"), 1);
    assert_eq!(again.status().roots[0].state, RootState::Offline);
}

// R4: same, with a configured path that goes through a symlink.
#[test]
#[ignore]
fn r4_symlinked_root_survives_startup_without_the_disk() {
    let mut s = Setup::new();
    let link = s.base().join("link");
    std::os::unix::fs::symlink(&s.mnt, &link).unwrap();
    let idx = new_index(&link, &s.base());
    idx.run_scan(None);
    assert_eq!(hits(&idx, "kept"), 1);
    s.disk.detach();
    let _ = fs::remove_dir(&s.mnt); // macOS removes folders under /Volumes
    let again = new_index(&link, &s.base());
    again.load_from_disk();
    assert_eq!(hits(&again, "kept"), 1);
}

fn wait_until(what: &str, mut done: impl FnMut() -> bool) -> Duration {
    let start = std::time::Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(5), "too slow: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
    println!("{what}: {:.1} s", start.elapsed().as_secs_f64());
    start.elapsed()
}

/// An index of the disk and of a normal folder, watched like in the app.
fn live_index(s: &Setup) -> (Arc<GlobalIndex>, PathBuf) {
    let home = s.base().join("home");
    write(&home.join("own.txt"));
    let settings = GlobalIndexSettings {
        roots: [&home, &s.mnt]
            .map(|p| p.to_string_lossy().to_string())
            .to_vec(),
        ..Default::default()
    };
    let idx = GlobalIndex::new(settings, s.base().join("live.bin"), false);
    let idx = Arc::new(idx);
    idx.run_scan(None);
    idx.sync_live();
    idx.start_volume_monitor(idx.known_mounts());
    std::thread::sleep(Duration::from_millis(500)); // let the watchers settle
    (idx, home)
}

// The acceptance criteria of phase 3, end to end.
#[test]
#[ignore]
fn unplug_change_elsewhere_and_plug_in_again() {
    let mut s = Setup::new();
    write(&s.mnt.join("Docs/old name.txt"));
    write(&s.mnt.join("Docs/to delete.txt"));
    let (idx, home) = live_index(&s);
    let state = |i: usize| idx.status().roots[i].state;
    let entries = idx.status().roots[1].entries;

    s.disk.detach();
    wait_until("offline after unplugging", || {
        state(1) == RootState::Offline
    });
    let st = idx.status().roots;
    assert_eq!(st[1].entries, entries);
    assert_eq!(st[0].state, RootState::Ready);
    wait_until("watcher stopped", || !idx.status().roots[1].watching);
    assert!(idx.status().roots[0].watching);

    // "Another computer" changes the disk: mounted at a path we do not watch.
    std::thread::sleep(Duration::from_millis(1100)); // mtimes are in seconds
    let elsewhere = s.base().join("elsewhere");
    s.disk.attach(&elsewhere);
    write(&elsewhere.join("New/created.txt"));
    fs::remove_file(elsewhere.join("Docs/to delete.txt")).unwrap();
    fs::rename(
        elsewhere.join("Docs/old name.txt"),
        elsewhere.join("Docs/renamed.txt"),
    )
    .unwrap();
    s.disk.detach();

    // The other root misses nothing while disks come and go.
    s.disk.attach(&s.mnt);
    write(&home.join("meanwhile.txt"));
    wait_until("live after plugging in", || {
        let r = &idx.status().roots[1];
        r.state == RootState::Ready && r.watching && hits(&idx, "created") == 1
    });
    assert_eq!(hits(&idx, "to delete"), 0);
    assert_eq!(hits(&idx, "old name"), 0);
    assert_eq!(hits(&idx, "renamed"), 1);
    assert_eq!(hits(&idx, "kept"), 1);
    wait_until("change in the other root", || hits(&idx, "meanwhile") == 1);

    // The new watcher works.
    std::thread::sleep(Duration::from_millis(500));
    write(&s.mnt.join("New/after.txt"));
    wait_until("change on the disk", || hits(&idx, "after") == 1);
    idx.stop_live();
}

#[test]
#[ignore]
fn swapped_disk_stays_out_until_the_right_one_returns() {
    let mut s = Setup::new();
    let (idx, _home) = live_index(&s);
    s.disk.detach();
    let mut other = Disk::new(&s.base(), "b.dmg");
    other.attach(&s.mnt);
    write(&s.mnt.join("stranger.txt"));
    wait_until("offline after swapping", || {
        idx.status().roots[1].state == RootState::Offline
    });
    std::thread::sleep(Duration::from_secs(3)); // give it time to go wrong
    assert_eq!(idx.status().roots[1].state, RootState::Offline);
    assert_eq!(hits(&idx, "stranger"), 0);
    assert_eq!(hits(&idx, "kept"), 1);
    idx.run_scan(None);
    assert!(idx.status().last_error.unwrap().contains("different disk"));
    assert_eq!(hits(&idx, "kept"), 1);

    other.detach();
    s.disk.attach(&s.mnt);
    wait_until("live with the right disk", || {
        idx.status().roots[1].state == RootState::Ready
    });
    idx.stop_live();
}

// A disk pulled out in the middle of a scan must not leave half an index.
#[test]
#[ignore]
fn unplugged_while_scanning_keeps_the_old_index() {
    let mut s = Setup::new();
    for i in 0..2000 {
        write(&s.mnt.join(format!("Many/d{i}/f.txt")));
    }
    s.idx.run_scan(None);
    let before = s.idx.status().roots[0].entries;
    let scan = {
        let idx = Arc::clone(&s.idx);
        std::thread::spawn(move || idx.run_scan(None))
    };
    let scanned = || {
        s.idx
            .ctl
            .dirs_scanned
            .load(std::sync::atomic::Ordering::Relaxed)
    };
    while !(5..1000).contains(&scanned()) && !scan.is_finished() {
        std::hint::spin_loop();
    }
    s.idx.set_paused(true);
    std::thread::sleep(Duration::from_millis(200));
    assert!(!scan.is_finished(), "the scan was too fast for this test");
    s.disk.detach();
    s.idx.set_paused(false);
    scan.join().unwrap();
    let r = &s.idx.status().roots[0];
    assert_eq!((r.state, r.entries), (RootState::Offline, before));
}

// The disk is swapped between the check before a scan and its result.
#[test]
#[ignore]
fn scan_result_of_another_disk_is_not_published() {
    let mut s = Setup::new();
    s.disk.detach();
    let mut other = Disk::new(&s.base(), "b.dmg");
    other.attach(&s.mnt);
    write(&s.mnt.join("stranger.txt"));
    let opts = super::scanner::options_from(&s.idx.settings());
    let root = s.mnt.to_string_lossy().to_string();
    let ctl = super::scanner::ScanControl::default();
    let super::scanner::ScanOutcome::Completed(new) = super::scanner::scan_root(&root, &opts, &ctl)
    else {
        panic!("scan failed");
    };
    assert!(s.idx.would_replace_other_disk(&new));
    other.detach();
    s.disk.attach(&s.mnt);
    let super::scanner::ScanOutcome::Completed(same) =
        super::scanner::scan_root(&root, &opts, &ctl)
    else {
        panic!("scan failed");
    };
    assert!(!s.idx.would_replace_other_disk(&same));
}

// Scanned and unplugged before the first look at the mount table.
#[test]
#[ignore]
fn root_unplugged_before_the_first_poll_goes_offline() {
    let mut s = Setup::new();
    s.disk.detach();
    assert_eq!(s.idx.status().roots[0].state, RootState::Ready);
    s.idx.poll_volumes(&mut Default::default());
    assert_eq!(s.idx.status().roots[0].state, RootState::Offline);
}
