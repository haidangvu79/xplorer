// "Open in Xplorer" in the Services menu of folders, in the Finder and on the
// desktop. The menu item itself is declared under NSServices in Info.plist: its
// NSMessage names the method below.

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject};
use objc2::{class, define_class, msg_send, AnyThread, DefinedClass};
use std::ffi::{c_char, CStr, OsStr};
use std::os::unix::ffi::OsStrExt;
use std::path::PathBuf;

struct Ivars {
    open: Box<dyn Fn(Vec<PathBuf>)>,
}

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and there is no `Drop`.
    #[unsafe(super(NSObject))]
    #[name = "XplorerFolderService"]
    #[ivars = Ivars]
    struct FolderService;

    impl FolderService {
        // SAFETY: the signature every service method has. The error is for a
        // message to the user, and is left alone.
        #[unsafe(method(openInXplorer:userData:error:))]
        fn open_in_xplorer(
            &self,
            pasteboard: &AnyObject,
            _user_data: *mut AnyObject,
            _error: *mut *mut AnyObject,
        ) {
            (self.ivars().open)(paths_on(pasteboard));
        }
    }
);

/// The files and folders on a pasteboard.
fn paths_on(pasteboard: &AnyObject) -> Vec<PathBuf> {
    // SAFETY: documented getters of NSPasteboard, NSArray and NSURL. The array
    // may be nil and holds only the class asked for; the C strings live as long
    // as the URLs and are copied at once.
    unsafe {
        let classes: Retained<AnyObject> =
            msg_send![class!(NSArray), arrayWithObject: class!(NSURL)];
        let no_options = std::ptr::null::<AnyObject>();
        let urls: Option<Retained<AnyObject>> =
            msg_send![pasteboard, readObjectsForClasses: &*classes, options: no_options];
        let Some(urls) = urls else { return Vec::new() };
        let count: usize = msg_send![&*urls, count];
        (0..count)
            .filter_map(|index| {
                let url: Retained<AnyObject> = msg_send![&*urls, objectAtIndex: index];
                let is_file: bool = msg_send![&*url, isFileURL];
                if !is_file {
                    return None;
                }
                // The Finder sends ids ("/.file/id=…"); this turns them into paths
                let url: Option<Retained<AnyObject>> = msg_send![&*url, filePathURL];
                let path: *const c_char = msg_send![&*url?, fileSystemRepresentation];
                (!path.is_null())
                    .then(|| PathBuf::from(OsStr::from_bytes(CStr::from_ptr(path).to_bytes())))
            })
            .collect()
    }
}

/// Answers the menu item for as long as the app runs. Call on the main thread,
/// once the app has started.
pub fn register(open: impl Fn(Vec<PathBuf>) + 'static) {
    let service = FolderService::alloc().set_ivars(Ivars {
        open: Box::new(open),
    });
    // SAFETY: NSObject's `init`, and a documented setter of the shared app.
    unsafe {
        let service: Retained<FolderService> = msg_send![super(service), init];
        let app: Retained<AnyObject> = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![&*app, setServicesProvider: &*service];
        // The app does not promise to keep it
        std::mem::forget(service);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    #[test]
    fn a_folder_from_the_menu_reaches_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().canonicalize().unwrap().join("My folder");
        std::fs::create_dir(&folder).unwrap();
        let text = std::ffi::CString::new(folder.as_os_str().as_bytes()).unwrap();

        let opened = Rc::new(RefCell::new(Vec::new()));
        let seen = opened.clone();
        let service = FolderService::alloc().set_ivars(Ivars {
            open: Box::new(move |paths| seen.borrow_mut().extend(paths)),
        });
        let nothing = std::ptr::null_mut::<AnyObject>();
        // SAFETY: documented calls, on a pasteboard of its own that is released
        unsafe {
            let service: Retained<FolderService> = msg_send![super(service), init];
            let pasteboard: Retained<AnyObject> =
                msg_send![class!(NSPasteboard), pasteboardWithUniqueName];
            let path: Retained<AnyObject> =
                msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()];
            let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*path];
            let urls: Retained<AnyObject> = msg_send![class!(NSArray), arrayWithObject: &*url];
            let _: isize = msg_send![&*pasteboard, clearContents];
            let written: bool = msg_send![&*pasteboard, writeObjects: &*urls];
            assert!(written);
            let _: () = msg_send![
                &*service,
                openInXplorer: &*pasteboard,
                userData: nothing,
                error: std::ptr::null_mut::<*mut AnyObject>()
            ];
            let _: () = msg_send![&*pasteboard, releaseGlobally];
        }
        assert_eq!(*opened.borrow(), [folder]);
    }
}
