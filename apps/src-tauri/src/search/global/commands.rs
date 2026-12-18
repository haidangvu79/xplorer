// SmartFile Global Index — Tauri commands.

use super::manager::{global, GlobalIndexStatus};
use super::query::{GlobalQuery, GlobalSearchResponse};
use super::settings::GlobalIndexSettings;

#[tauri::command]
pub async fn global_search(query: GlobalQuery) -> Result<GlobalSearchResponse, String> {
    tokio::task::spawn_blocking(move || global().search(&query))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_global_index_settings() -> Result<GlobalIndexSettings, String> {
    Ok(global().settings())
}

#[tauri::command]
pub async fn set_global_index_settings(settings: GlobalIndexSettings) -> Result<(), String> {
    tokio::task::spawn_blocking(move || global().set_settings(settings))
        .await
        .map_err(|e| e.to_string())?
}

/// Start a scan of all roots, or only of the given roots.
#[tauri::command]
pub async fn start_global_scan(roots: Option<Vec<String>>) -> Result<(), String> {
    global().start_scan(roots)
}

#[tauri::command]
pub async fn cancel_global_scan() -> Result<(), String> {
    global().cancel_scan();
    Ok(())
}

#[tauri::command]
pub async fn pause_global_scan() -> Result<(), String> {
    global().set_paused(true);
    Ok(())
}

#[tauri::command]
pub async fn resume_global_scan() -> Result<(), String> {
    global().set_paused(false);
    Ok(())
}

#[tauri::command]
pub async fn get_global_index_status() -> Result<GlobalIndexStatus, String> {
    tokio::task::spawn_blocking(|| global().status())
        .await
        .map_err(|e| e.to_string())
}
