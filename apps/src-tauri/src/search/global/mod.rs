// SmartFile Global Index
//
// Metadata-only index for instant name/path search across user-selected
// roots. Separate from the content search engine (`search::index`), which is
// kept for full-text search. See SMARTFILE_PLAN.md and
// docs/smartfile/BENCHMARK_STEP1.md for why this is a separate store.
//
//   settings  — roots, exclusions, persistence of settings
//   scanner   — depth-first metadata walk (no content reads)
//   store     — compact per-root segments (parent-pointer tree)
//   query     — parallel scan of folded names, exact metadata filters
//   persist   — atomic on-disk snapshot
//   volume    — identity of the volume a root lives on
//   monitor   — disks being unplugged, plugged in again or swapped
//   manager   — singleton: scan thread, status, publish/save
//   commands  — Tauri commands

pub mod commands;
pub mod fold;
pub mod live;
pub mod manager;
mod monitor;
pub mod persist;
pub mod query;
pub mod scanner;
pub mod settings;
pub mod store;
pub mod sync;
pub mod update;
pub mod volume;

pub use manager::{global, GlobalIndex, GlobalIndexStatus};
pub use query::{GlobalQuery, GlobalResult, GlobalSearchResponse};
pub use settings::GlobalIndexSettings;

#[cfg(all(test, target_os = "macos"))]
mod volume_tests;
