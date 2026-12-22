// SmartFile Global Index — disks coming and going.
//
// Before anything changes a segment, `check_root` asks whether the root is
// really there, on the disk it was scanned on. A background thread watches
// the mount table and takes roots offline or brings them back.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tracing::info;

use super::manager::{lock, read, GlobalIndex, SharedSegment};
use super::store::RootState;
use super::volume::{self, Mount, Presence};

const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// Mount that held each root at the last look.
pub(crate) type KnownMounts = HashMap<String, Option<Mount>>;

impl GlobalIndex {
    /// Is the root on its own disk right now? If not, it is marked offline
    /// and its data must not be touched. If so, facts that change with every
    /// mount are refreshed. Does not bring an offline root back: that also
    /// needs a reconcile, see `poll_volumes`.
    pub(crate) fn check_root(&self, seg_arc: &SharedSegment) -> Presence {
        let presence = volume::presence(&read(seg_arc));
        let mut seg = seg_arc.write().unwrap_or_else(|e| e.into_inner());
        if presence != Presence::Here {
            if seg.state != RootState::Offline {
                info!("[GlobalIndex] {} is offline ({presence:?})", seg.root);
                seg.state = RootState::Offline;
            }
            seg.verified = false;
            seg.offline_reason = Some(presence);
            return presence;
        }
        seg.offline_reason = None;
        if seg.is_empty() {
            return presence;
        }
        let root = std::path::PathBuf::from(&seg.root);
        if let Some(dev) = volume::device_id(&root) {
            seg.root_dev = Some(dev);
        }
        if seg.volume_uuid.is_none() {
            // Indexed by an older version, on a disk that is always there.
            seg.volume_uuid = volume::volume_uuid(&root);
            if seg.volume_uuid.is_some() {
                self.dirty.store(true, Ordering::SeqCst);
            }
        }
        presence
    }

    /// True when the root may be updated from watcher events.
    pub(crate) fn accepts_updates(&self, seg_arc: &SharedSegment) -> bool {
        // An offline root that is back is reconciled first.
        let offline = read(seg_arc).state == RootState::Offline;
        !offline && self.check_root(seg_arc) == Presence::Here
    }

    /// React to disks that appeared, disappeared or were swapped since the
    /// last call. Nothing on a disk is touched while the mount table is
    /// unchanged, except that offline roots are looked for again.
    pub(crate) fn poll_volumes(self: &Arc<Self>, known: &mut KnownMounts) {
        if !self.settings().enabled {
            return;
        }
        let mounts = volume::mounts();
        if cfg!(target_os = "macos") && mounts.is_empty() {
            return; // the table could not be read; nothing is known to change
        }
        for seg_arc in self.snapshot() {
            let (root, offline, empty) = {
                let s = read(&seg_arc);
                (s.root.clone(), s.state == RootState::Offline, s.is_empty())
            };
            if lock(&self.scanning_root).as_deref() == Some(root.as_str()) {
                continue; // looked at again after the scan
            }
            let mount = volume::mount_of(&mounts, &root).cloned();
            let network = mount.as_ref().is_some_and(|m| !m.local);
            let before = known.insert(root.clone(), mount.clone());
            let first_look = before.is_none();
            let changed = before.is_some_and(|b| b != mount);
            if network || !(changed || offline || first_look) {
                continue;
            }
            if changed {
                self.unwatch(&root); // it belongs to the previous mount
                let mut seg = seg_arc.write().unwrap_or_else(|e| e.into_inner());
                seg.verified = false;
            }
            if self.check_root(&seg_arc) != Presence::Here {
                self.unwatch(&root);
                continue;
            }
            if !(changed || offline) {
                continue; // just scanned, and still there
            }
            if offline {
                info!("[GlobalIndex] {root} is back");
                let mut seg = seg_arc.write().unwrap_or_else(|e| e.into_inner());
                seg.state = match (empty, seg.scanned_at) {
                    (true, _) => RootState::Pending,
                    (false, 0) => RootState::Denied, // never listed
                    _ => RootState::Ready,
                };
            }
            // Watch first, so nothing is missed while reconciling.
            self.sync_live();
            self.reconcile_root(&seg_arc);
        }
    }

    /// Mounts as they are now, the starting point for `poll_volumes`.
    pub(crate) fn known_mounts(&self) -> KnownMounts {
        let mounts = volume::mounts();
        self.snapshot()
            .iter()
            .map(|s| {
                let root = read(s).root.clone();
                let mount = volume::mount_of(&mounts, &root).cloned();
                (root, mount)
            })
            .collect()
    }

    /// Poll in the background for as long as the index exists.
    pub(crate) fn start_volume_monitor(self: &Arc<Self>, mut known: KnownMounts) {
        let weak = Arc::downgrade(self);
        let _ = std::thread::Builder::new()
            .name("global-index-volumes".into())
            .spawn(move || loop {
                std::thread::sleep(POLL_INTERVAL);
                match weak.upgrade() {
                    Some(index) => index.poll_volumes(&mut known),
                    None => return,
                }
            });
    }

    /// Network folders are only indexed when the user asks for a scan: a
    /// lost connection can block every access to them.
    pub(crate) fn is_on_network(root: &Path) -> bool {
        volume::mount_of(&volume::mounts(), &root.to_string_lossy()).is_some_and(|m| !m.local)
    }
}
