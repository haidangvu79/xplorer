// SmartFile Global Index — volume identity.
//
// A path such as /Volumes/USB does not say which disk is mounted there, and
// device numbers change on every mount. The volume UUID stays the same.

use serde::{Deserialize, Serialize};
use std::path::Path;

use super::store::Segment;

/// UUID of the volume that holds `path`, in the form `diskutil` prints.
/// `None` when the path is missing or the file system has no UUID.
#[cfg(target_os = "macos")]
pub fn volume_uuid(path: &Path) -> Option<String> {
    use std::os::unix::ffi::OsStrExt;

    // getattrlist(2): a u32 total length followed by the requested attribute.
    #[repr(C, packed(4))]
    struct Reply {
        length: u32,
        uuid: [u8; 16],
    }

    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: `attrlist` is plain integers, for which all zeroes is valid.
    let mut attrs: libc::attrlist = unsafe { std::mem::zeroed() };
    attrs.bitmapcount = libc::ATTR_BIT_MAP_COUNT;
    attrs.volattr = libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID;
    let mut reply = Reply {
        length: 0,
        uuid: [0; 16],
    };
    let size = std::mem::size_of::<Reply>();
    // SAFETY: all pointers are valid for the call, and the kernel writes at
    // most `size` bytes into `reply`.
    let rc = unsafe {
        libc::getattrlist(
            c_path.as_ptr(),
            (&mut attrs as *mut libc::attrlist).cast(),
            (&mut reply as *mut Reply).cast(),
            size,
            0,
        )
    };
    let (length, uuid) = (reply.length as usize, reply.uuid);
    if rc != 0 || length < size || uuid == [0; 16] {
        return None;
    }
    Some(format_uuid(&uuid))
}

#[cfg(not(target_os = "macos"))]
pub fn volume_uuid(_path: &Path) -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
fn format_uuid(bytes: &[u8; 16]) -> String {
    let mut out = String::with_capacity(36);
    for (i, b) in bytes.iter().enumerate() {
        if matches!(i, 4 | 6 | 8 | 10) {
            out.push('-');
        }
        out.push_str(&format!("{b:02X}"));
    }
    out
}

/// Device number of the file system holding `path`; differs between mounts.
#[cfg(unix)]
pub fn device_id(path: &Path) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(path).ok().map(|m| m.dev())
}

#[cfg(not(unix))]
pub fn device_id(_path: &Path) -> Option<u64> {
    None
}

/// Where the disk of an indexed root is now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Presence {
    /// The root exists, on the volume it was scanned on.
    Here,
    /// The root folder does not exist.
    Missing,
    /// Something else is at that path: another disk, or an empty folder left
    /// behind by the mount.
    OtherVolume,
    /// It cannot be told whether this is the same disk (no UUID known).
    Unknown,
}

pub fn presence(seg: &Segment) -> Presence {
    let root = Path::new(&seg.root);
    if !root.is_dir() {
        return Presence::Missing;
    }
    if seg.is_empty() {
        return Presence::Here; // no data that could be mixed up
    }
    match (&seg.volume_uuid, volume_uuid(root)) {
        (Some(id), now) if now.as_ref() == Some(id) => Presence::Here,
        (Some(_), _) => Presence::OtherVolume,
        (None, _) if !is_removable(&seg.root) => Presence::Here,
        // Scanned by this process from a disk without a UUID. A UUID now
        // means that the path belongs to another file system.
        (None, None) if seg.verified => Presence::Here,
        (None, Some(_)) if seg.verified => Presence::OtherVolume,
        (None, _) => Presence::Unknown,
    }
}

/// macOS mounts external disks and network shares under /Volumes.
fn is_removable(root: &str) -> bool {
    cfg!(target_os = "macos") && root.starts_with("/Volumes/")
}

/// One line of the mount table. The monitor compares these to see whether a disk
/// was swapped, so only what identifies the mount belongs here, not its free space.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mount {
    pub on: String,
    pub from: String,
    pub device: u64,
    pub local: bool,
    /// Shown to the user as a disk (not one of the system's own volumes).
    pub browsable: bool,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Space {
    pub total: u64,
    /// Free for this user, as Finder and `df` count it.
    pub free: u64,
}

/// Mounted file systems, from the kernel's cached table: this never waits for
/// a disk or a network share. Empty if it is not available.
#[cfg(target_os = "macos")]
pub fn mounts() -> Vec<Mount> {
    mounts_with_space().into_iter().map(|(m, _)| m).collect()
}

/// `mounts`, with the space on each disk from the same cached table.
#[cfg(target_os = "macos")]
pub fn mounts_with_space() -> Vec<(Mount, Space)> {
    let text = |raw: &[libc::c_char]| {
        let bytes: Vec<u8> = raw
            .iter()
            .take_while(|c| **c != 0)
            .map(|c| *c as u8)
            .collect();
        String::from_utf8_lossy(&bytes).to_string()
    };
    // SAFETY: a null buffer asks only for the number of mounts.
    let count = unsafe { libc::getfsstat(std::ptr::null_mut(), 0, libc::MNT_NOWAIT) };
    if count <= 0 {
        return Vec::new();
    }
    // Room for disks mounted between the two calls.
    let capacity = count as usize + 8;
    let mut table: Vec<libc::statfs> = Vec::with_capacity(capacity);
    let bytes = capacity * std::mem::size_of::<libc::statfs>();
    // SAFETY: the buffer holds `bytes` bytes, and the kernel fills the number
    // of entries it returns.
    unsafe {
        let n = libc::getfsstat(table.as_mut_ptr(), bytes as libc::c_int, libc::MNT_NOWAIT);
        table.set_len((n.max(0) as usize).min(capacity));
    }
    table
        .iter()
        .map(|m| {
            let mount = Mount {
                on: text(&m.f_mntonname),
                from: text(&m.f_mntfromname),
                // SAFETY: `fsid_t` is two 32-bit integers with private names.
                device: unsafe { std::mem::transmute::<libc::fsid_t, [u32; 2]>(m.f_fsid) }[0]
                    as u64,
                local: m.f_flags & libc::MNT_LOCAL as u32 != 0,
                browsable: m.f_flags & libc::MNT_DONTBROWSE as u32 == 0,
            };
            let space = Space {
                total: m.f_blocks * u64::from(m.f_bsize),
                free: m.f_bavail * u64::from(m.f_bsize),
            };
            (mount, space)
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
pub fn mounts() -> Vec<Mount> {
    Vec::new()
}

#[cfg(not(target_os = "macos"))]
pub fn mounts_with_space() -> Vec<(Mount, Space)> {
    Vec::new()
}

/// A connected disk that no indexed folder covers completely.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnindexedVolume {
    pub path: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub network: bool,
    /// Some folder on it is indexed, but not the whole disk.
    pub partly_indexed: bool,
}

/// Disks in `mounts` that could be added to `roots` (normalized). The startup
/// disk is left out: the home folder is what is worth indexing there.
pub fn unindexed(
    mounts: &[(Mount, Space)],
    roots: &[String],
    stay_on_volume: bool,
) -> Vec<UnindexedVolume> {
    let below =
        |path: &str, dir: &str| dir == "/" || super::store::strip_path_prefix(path, dir).is_some();
    mounts
        .iter()
        .filter(|(m, _)| m.browsable && is_removable(&m.on))
        .filter(|(m, _)| {
            // A root above the disk reaches it only if it may cross disks.
            !roots
                .iter()
                .any(|r| *r == m.on || (!stay_on_volume && below(&m.on, r)))
        })
        .map(|(m, space)| UnindexedVolume {
            path: m.on.clone(),
            total_bytes: space.total,
            used_bytes: space.total.saturating_sub(space.free),
            network: !m.local,
            partly_indexed: roots.iter().any(|r| below(r, &m.on)),
        })
        .collect()
}

/// The mount that holds `path`: the deepest mount point above it.
pub fn mount_of<'a>(mounts: &'a [Mount], path: &str) -> Option<&'a Mount> {
    mounts
        .iter()
        .filter(|m| m.on == "/" || super::store::strip_path_prefix(path, &m.on).is_some())
        .max_by_key(|m| m.on.len())
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn same_volume_same_uuid() {
        let tmp = tempfile::tempdir().unwrap();
        let id = volume_uuid(tmp.path()).expect("the startup disk has a UUID");
        assert_eq!(id.len(), 36);
        assert_eq!(id.matches('-').count(), 4);
        std::fs::write(tmp.path().join("f"), b"x").unwrap();
        assert_eq!(volume_uuid(&tmp.path().join("f")), Some(id));
    }

    #[test]
    fn mount_table_has_the_startup_disk_and_picks_the_deepest_mount() {
        let real = mounts();
        assert!(mount_of(&real, "/Applications").is_some_and(|m| m.local));
        assert!(mounts_with_space()
            .iter()
            .any(|(m, s)| m.on == "/" && s.free > 0 && s.free <= s.total));
        let m = |on: &str| Mount {
            on: on.into(),
            from: String::new(),
            device: 1,
            local: true,
            browsable: true,
        };
        let table = [m("/"), m("/Volumes/USB"), m("/Volumes/USB 2")];
        let at = |p: &str| mount_of(&table, p).unwrap().on.clone();
        assert_eq!(at("/Volumes/USB/Docs"), "/Volumes/USB");
        assert_eq!(at("/Volumes/USB 2"), "/Volumes/USB 2");
        assert_eq!(at("/Users/u"), "/");
    }

    #[test]
    fn offers_connected_disks_that_are_not_indexed() {
        let mount = |on: &str, local: bool, browsable: bool| {
            let m = Mount {
                on: on.into(),
                from: String::new(),
                device: 1,
                local,
                browsable,
            };
            (
                m,
                Space {
                    total: 100,
                    free: 40,
                },
            )
        };
        let table = [
            mount("/", true, true),
            mount("/System/Volumes/Data", true, false),
            mount("/Volumes/Hidden", true, false),
            mount("/Volumes/Done", true, true),
            mount("/Volumes/USB", true, true),
            mount("/Volumes/USB 2", true, true),
            mount("/Volumes/Share", false, true),
        ];
        let roots = ["/Users/u", "/Volumes/Done", "/Volumes/USB 2/Photos"].map(String::from);
        let found = unindexed(&table, &roots, true);
        let paths: Vec<&str> = found.iter().map(|v| v.path.as_str()).collect();
        assert_eq!(paths, ["/Volumes/USB", "/Volumes/USB 2", "/Volumes/Share"]);
        assert_eq!(found[0].used_bytes, 60);
        assert_eq!(
            found.iter().map(|v| v.partly_indexed).collect::<Vec<_>>(),
            [false, true, false]
        );
        assert!(found[2].network && !found[0].network);

        // "/" reaches other disks only when it may leave its own.
        let all = ["/".to_string()];
        assert_eq!(unindexed(&table, &all, true).len(), 4);
        assert!(unindexed(&table, &all, false).is_empty());
    }

    #[test]
    fn unknown_disk_is_trusted_only_where_disks_do_not_change() {
        use crate::search::global::store::{EntryKind, NO_PARENT};
        let seg = |root: &str| {
            let mut s = Segment::new(root);
            s.push(NO_PARENT, root, EntryKind::Dir, 0, 0, 0);
            s
        };
        assert_eq!(presence(&seg("/Applications")), Presence::Here);
        assert_eq!(presence(&seg("/no/such/path")), Presence::Missing);
        let mut s = seg("/Applications");
        s.volume_uuid = Some("another disk".into());
        assert_eq!(presence(&s), Presence::OtherVolume);

        // Every Mac has this link to the startup disk.
        let mut s = seg("/Volumes/Macintosh HD");
        if Path::new(&s.root).is_dir() {
            assert_eq!(presence(&s), Presence::Unknown);
            s.verified = true; // it had no UUID when it was scanned
            assert_eq!(presence(&s), Presence::OtherVolume);
            s.volume_uuid = volume_uuid(Path::new(&s.root));
            assert_eq!(presence(&s), Presence::Here);
        }
    }

    #[test]
    fn missing_path_has_no_uuid() {
        assert_eq!(volume_uuid(Path::new("/no/such/path")), None);
    }

    #[test]
    fn uuid_is_formatted_like_diskutil() {
        let b: [u8; 16] = std::array::from_fn(|i| (i * 17) as u8);
        assert_eq!(format_uuid(&b), "00112233-4455-6677-8899-AABBCCDDEEFF");
    }
}
