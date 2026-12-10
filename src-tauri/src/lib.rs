pub mod cli_engine;
pub mod commands;
pub mod crypto;
pub mod duckdb_engine;
pub mod models;
pub mod s3_client;
pub mod sigv4;
pub mod sync_engine;
pub mod transfer;
pub mod vault;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .run(tauri::generate_context!())
        .expect("error while running NovaS3 v3");
}
