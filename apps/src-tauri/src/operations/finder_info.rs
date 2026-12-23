// What the Finder shows about a file next to its size: when it was added to its
// folder, and its kind in words ("PDF Document"). macOS only; `None` elsewhere.

use std::path::Path;

/// Seconds since 1970. A downloaded or moved file keeps its old modification
/// date, so this is often the only date that says when it arrived.
#[cfg(target_os = "macos")]
pub fn date_added(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;

    // getattrlist(2): a u32 total length followed by the requested attribute.
    #[repr(C, packed(4))]
    struct Reply {
        length: u32,
        added: libc::timespec,
    }

    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: both are plain integers, for which all zeroes is valid.
    let (mut attrs, mut reply): (libc::attrlist, Reply) = unsafe { std::mem::zeroed() };
    attrs.bitmapcount = libc::ATTR_BIT_MAP_COUNT;
    attrs.commonattr = libc::ATTR_CMN_ADDEDTIME;
    let size = std::mem::size_of::<Reply>();
    // SAFETY: all pointers are valid for the call, and the kernel writes at
    // most `size` bytes into `reply`.
    let rc = unsafe {
        libc::getattrlist(
            c_path.as_ptr(),
            (&mut attrs as *mut libc::attrlist).cast(),
            (&mut reply as *mut Reply).cast(),
            size,
            libc::FSOPT_NOFOLLOW,
        )
    };
    let (length, added) = (reply.length as usize, reply.added);
    // File systems without this date answer with an error or with zero
    if rc != 0 || length < size || added.tv_sec <= 0 {
        return None;
    }
    Some(added.tv_sec as u64)
}

#[cfg(not(target_os = "macos"))]
pub fn date_added(_path: &Path) -> Option<u64> {
    None
}

/// The kind of a file as the Finder calls it. Files with the same extension are
/// of the same kind, so the system is asked once for each. `None` without one.
#[cfg(target_os = "macos")]
pub fn kind(path: &Path, is_dir: bool) -> Option<String> {
    use std::collections::HashMap;
    use std::sync::{LazyLock, Mutex};

    type Kinds = HashMap<(String, bool), Option<String>>;
    static KNOWN: LazyLock<Mutex<Kinds>> = LazyLock::new(Mutex::default);

    let key = (path.extension()?.to_str()?.to_lowercase(), is_dir);
    let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(kind) = known.get(&key) {
        return kind.clone();
    }
    let kind = describe(path);
    known.insert(key, kind.clone());
    kind
}

#[cfg(not(target_os = "macos"))]
pub fn kind(_path: &Path, _is_dir: bool) -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
fn describe(path: &Path) -> Option<String> {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::{c_char, CStr, CString};
    use std::os::unix::ffi::OsStrExt;

    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    autoreleasepool(|_| {
        // SAFETY: documented constructors and getters of NSString, NSURL,
        // NSArray and NSDictionary, with the argument types they take. Results
        // that may be nil are `Option`, the error may be NULL, and the C string
        // is copied before the pool is drained.
        unsafe {
            let string = |s: &CStr| -> Option<Retained<AnyObject>> {
                msg_send![class!(NSString), stringWithUTF8String: s.as_ptr()]
            };
            let path = string(&path)?;
            let key = string(c"NSURLLocalizedTypeDescriptionKey")?;
            let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*path];
            let keys: Retained<AnyObject> = msg_send![class!(NSArray), arrayWithObject: &*key];
            let no_error = std::ptr::null_mut::<*mut AnyObject>();
            let values: Option<Retained<AnyObject>> =
                msg_send![&*url, resourceValuesForKeys: &*keys, error: no_error];
            let text: Option<Retained<AnyObject>> = msg_send![&*values?, objectForKey: &*key];
            let utf8: *const c_char = msg_send![&*text?, UTF8String];
            if utf8.is_null() {
                return None;
            }
            let text = CStr::from_ptr(utf8).to_string_lossy().into_owned();
            (!text.is_empty()).then_some(text)
        }
    })
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn a_new_file_was_added_just_now_whatever_its_other_dates() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.txt");
        std::fs::write(&path, "x").unwrap();
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000))
            .unwrap();

        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let added = date_added(&path).unwrap();
        assert!(now.abs_diff(added) < 60, "{added} is not close to {now}");
        assert_eq!(date_added(&dir.path().join("missing")), None);
    }

    #[test]
    fn kinds_are_those_of_the_system() {
        let dir = tempfile::tempdir().unwrap();
        let file = |name: &str| {
            let path = dir.path().join(name);
            std::fs::write(&path, "x").unwrap();
            kind(&path, false)
        };
        let folder = |name: &str| {
            let path = dir.path().join(name);
            std::fs::create_dir(&path).unwrap();
            kind(&path, true)
        };
        // The words depend on the macOS version, its language and the apps
        assert!(file("a.pdf").unwrap().contains("PDF"));
        assert_eq!(file("a.pdf"), file("B.PDF"));
        assert!(file("a.zz-unknown").is_some());
        assert_ne!(folder("a.app"), folder("b.zz-unknown"));
        assert_eq!(file("Makefile"), None);
    }
}
