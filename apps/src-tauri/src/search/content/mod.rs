// SmartFile content search
//
// Full-text search inside documents. Separate from the name index
// (`search::global`), which decides which files exist; see
// docs/smartfile/PHASE4_PLAN.md.
//
//   extract   — text of one file, with a child process for risky formats
//   settings  — what to read, and limits
//   store     — SQLite database with the index
//   plan      — comparing the name index with the database
//   manager   — singleton: background thread, status
//   query     — searching and ranking
//   excerpt   — the passage shown for a result
//   commands  — Tauri commands

pub mod commands;
mod excerpt;
pub mod extract;
pub mod manager;
mod plan;
pub mod query;
pub mod settings;
pub mod store;

pub use manager::{content, ContentIndex};

#[cfg(test)]
mod tests;
