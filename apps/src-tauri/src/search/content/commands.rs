// SmartFile content search — Tauri commands.

use super::excerpt::Excerpt;
use super::extract::Problem;
use super::manager::{content, ContentStatus};
use super::query::{ContentQuery, ContentSearchResponse};
use super::settings::ContentSettings;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemFile {
    pub path: String,
    pub problem: Problem,
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn content_search(query: ContentQuery) -> Result<ContentSearchResponse, String> {
    blocking(move || content().search(&query)).await
}

/// The matching passage of a result that came without one.
#[tauri::command]
pub async fn content_excerpt(path: String, query: String) -> Result<Option<Excerpt>, String> {
    blocking(move || content().excerpt(&path, &query)).await
}

#[tauri::command]
pub async fn get_content_index_settings() -> Result<ContentSettings, String> {
    Ok(content().settings())
}

#[tauri::command]
pub async fn set_content_index_settings(settings: ContentSettings) -> Result<(), String> {
    blocking(move || content().set_settings(settings)).await
}

#[tauri::command]
pub async fn get_content_index_status() -> Result<ContentStatus, String> {
    blocking(|| Ok(content().status())).await
}

/// Files that could not be read and why, newest first.
#[tauri::command]
pub async fn get_content_index_problems(
    problem: Option<Problem>,
    limit: Option<usize>,
) -> Result<Vec<ProblemFile>, String> {
    blocking(move || {
        let files = content().problems(problem, limit.unwrap_or(200).min(5_000))?;
        Ok(files
            .into_iter()
            .map(|(path, problem)| ProblemFile { path, problem })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn pause_content_index(paused: bool) -> Result<(), String> {
    content().set_paused(paused);
    Ok(())
}

/// Switch the content search off and delete its index.
#[tauri::command]
pub async fn clear_content_index() -> Result<(), String> {
    blocking(|| content().clear()).await
}
