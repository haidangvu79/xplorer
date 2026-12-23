// Makes "Show in Finder" of other apps go to this app.
//
// They ask for `NSFileViewer` in the global domain of the current user, the same
// setting other file managers use. Opening a folder stays with the Finder: on
// macOS 26.6 Launch Services answers any change of the default app
// for `public.folder` with paramErr (-50), even one to the Finder itself.

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use std::ffi::{c_char, c_void, CStr, CString};

const FILE_VIEWER_KEY: &str = "NSFileViewer";

type CFRef = *const c_void;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCFPreferencesAnyApplication: CFRef;
    static kCFPreferencesCurrentUser: CFRef;
    static kCFPreferencesAnyHost: CFRef;
    fn CFPreferencesCopyValue(key: CFRef, app: CFRef, user: CFRef, host: CFRef) -> CFRef;
    fn CFPreferencesSetValue(key: CFRef, value: CFRef, app: CFRef, user: CFRef, host: CFRef);
    fn CFPreferencesSynchronize(app: CFRef, user: CFRef, host: CFRef) -> u8;
}

/// An NSString, which is also a CFString.
struct Text(Retained<AnyObject>);

impl Text {
    fn new(text: &str) -> Self {
        let text = CString::new(text).unwrap_or_default();
        // SAFETY: a documented constructor; valid UTF-8 always gives a string.
        Self(unsafe { msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()] })
    }

    fn as_cf(&self) -> CFRef {
        Retained::as_ptr(&self.0).cast()
    }

    fn read(&self) -> Option<String> {
        // SAFETY: a getter whose result lives as long as the string and its pool.
        let utf8: *const c_char = unsafe { msg_send![&*self.0, UTF8String] };
        // SAFETY: not NULL, and copied at once.
        (!utf8.is_null()).then(|| {
            unsafe { CStr::from_ptr(utf8) }
                .to_string_lossy()
                .into_owned()
        })
    }
}

/// Reads the result of a "Copy" function, which the caller owns.
///
/// # Safety
/// `value` must be NULL or a property list object handed over with ownership.
unsafe fn read_copied(value: CFRef) -> Option<String> {
    let value: Retained<AnyObject> = unsafe { Retained::from_raw(value.cast_mut().cast())? };
    let is_text: bool = unsafe { msg_send![&*value, isKindOfClass: class!(NSString)] };
    is_text.then(|| Text(value).read()).flatten()
}

/// Identifier of the running app. `None` for a program outside an app bundle,
/// which macOS could not send files to.
fn own_bundle_id() -> Option<String> {
    // SAFETY: documented getters; the identifier may be nil.
    let id: Option<Retained<AnyObject>> = unsafe {
        let bundle: Retained<AnyObject> = msg_send![class!(NSBundle), mainBundle];
        msg_send![&*bundle, bundleIdentifier]
    };
    Text(id?).read()
}

fn file_viewer() -> Option<String> {
    let key = Text::new(FILE_VIEWER_KEY);
    // SAFETY: system constants and a valid string; the result is NULL or owned.
    unsafe {
        read_copied(CFPreferencesCopyValue(
            key.as_cf(),
            kCFPreferencesAnyApplication,
            kCFPreferencesCurrentUser,
            kCFPreferencesAnyHost,
        ))
    }
}

/// `None` removes the setting, which gives the Finder back its place.
fn set_file_viewer(bundle_id: Option<&str>) -> Result<(), String> {
    let key = Text::new(FILE_VIEWER_KEY);
    let value = bundle_id.map(Text::new);
    let value = value.as_ref().map_or(std::ptr::null(), Text::as_cf);
    // SAFETY: system constants and valid strings; NULL as value means remove.
    let saved = unsafe {
        CFPreferencesSetValue(
            key.as_cf(),
            value,
            kCFPreferencesAnyApplication,
            kCFPreferencesCurrentUser,
            kCFPreferencesAnyHost,
        );
        CFPreferencesSynchronize(
            kCFPreferencesAnyApplication,
            kCFPreferencesCurrentUser,
            kCFPreferencesAnyHost,
        )
    };
    if saved != 0 {
        Ok(())
    } else {
        Err("macOS did not save the app that shows files".to_string())
    }
}

/// Bundle identifiers are compared without case, as macOS does.
fn is_app(found: Option<String>, bundle_id: &str) -> bool {
    found.is_some_and(|id| id.eq_ignore_ascii_case(bundle_id))
}

pub fn is_default() -> bool {
    objc2::rc::autoreleasepool(|_| own_bundle_id().is_some_and(|own| is_app(file_viewer(), &own)))
}

pub fn set_default(enable: bool) -> Result<(), String> {
    objc2::rc::autoreleasepool(|_| {
        let own =
            own_bundle_id().ok_or("Only the packaged app can show files for macOS".to_string())?;
        if enable {
            set_file_viewer(Some(&own))
        } else if is_app(file_viewer(), &own) {
            set_file_viewer(None)
        } else {
            // Leave the choice of another file manager alone
            Ok(())
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // These only read: the settings belong to the user of this computer

    #[test]
    fn text_survives_the_round_trip() {
        assert_eq!(Text::new("tệp số 2").read().as_deref(), Some("tệp số 2"));
    }

    #[test]
    fn a_program_outside_an_app_is_never_the_default() {
        assert!(!is_default());
        assert!(set_default(true).is_err());
    }

    #[test]
    fn identifiers_are_compared_without_case() {
        assert!(is_app(Some("com.Xplorer.App".into()), "com.xplorer.app"));
        assert!(!is_app(Some("com.apple.finder".into()), "com.xplorer.app"));
        assert!(!is_app(None, "com.xplorer.app"));
    }
}
