// SmartFile Global Index — volume identity.
//
// A path such as /Volumes/USB does not say which disk is mounted there, and
// device numbers change on every mount. The volume UUID stays the same.

use std::path::Path;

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
    fn missing_path_has_no_uuid() {
        assert_eq!(volume_uuid(Path::new("/no/such/path")), None);
    }

    #[test]
    fn uuid_is_formatted_like_diskutil() {
        let b: [u8; 16] = std::array::from_fn(|i| (i * 17) as u8);
        assert_eq!(format_uuid(&b), "00112233-4455-6677-8899-AABBCCDDEEFF");
    }
}
