// Shared utility helpers used across the crate.

use std::time::{SystemTime, UNIX_EPOCH};

/// Current time as seconds since the Unix epoch.
pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Current time as milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// Have this thread give way to everything the user is waiting for. On Apple
/// silicon it mostly runs on the efficient cores then.
pub fn lower_thread_priority() {
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn pthread_set_qos_class_self_np(
                class: libc::c_uint,
                relative: libc::c_int,
            ) -> libc::c_int;
        }
        const QOS_CLASS_UTILITY: libc::c_uint = 0x11;
        // SAFETY: only changes the calling thread; the values are documented.
        unsafe { pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0) };
    }
}
