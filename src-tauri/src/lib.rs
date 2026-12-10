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

use std::sync::Arc;
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};

use commands::AppState;
use models::TransferState;
use s3_client::S3ClientService;
use transfer::TransferManager;

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let transfer_manager =
        Arc::new(TransferManager::new().expect("failed to initialize SQLite TransferManager"));
    let state = AppState {
        s3: S3ClientService::new(),
        transfer: Arc::clone(&transfer_manager),
    };

    tauri::Builder::default()
        .manage(state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let _ = S3ClientService::ensure_demo_seeded();

            tauri::async_runtime::spawn(async {
                let _ = duckdb_engine::ensure_duckdb_binary().await;
            });

            let show_item = MenuItemBuilder::with_id("tray_show", "Göster (Show)").build(app)?;
            let hide_item = MenuItemBuilder::with_id("tray_hide", "Gizle (Hide)").build(app)?;
            let exit_item = MenuItemBuilder::with_id("tray_exit", "Çıkış (Exit)").build(app)?;
            let tray_menu = MenuBuilder::new(app)
                .items(&[&show_item, &hide_item, &exit_item])
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("novas3-tray")
                .menu(&tray_menu)
                .tooltip("NovaS3 v3 — S3 & Data Lake Workstation")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id().as_ref() {
                    "tray_show" => show_main_window(app_handle),
                    "tray_hide" => hide_main_window(app_handle),
                    "tray_exit" => app_handle.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(window) = app_handle.get_webview_window("main") {
                            if window.is_visible().unwrap_or(false) {
                                let _ = window.hide();
                            } else {
                                show_main_window(app_handle);
                            }
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let has_active_transfers = window
                    .state::<AppState>()
                    .transfer
                    .list_tasks()
                    .map(|tasks| {
                        tasks
                            .iter()
                            .any(|t| matches!(t.state, TransferState::Running | TransferState::Queued))
                    })
                    .unwrap_or(false);
                if has_active_transfers {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_accounts,
            commands::save_account,
            commands::delete_account,
            commands::list_bookmarks,
            commands::save_bookmark,
            commands::delete_bookmark,
            commands::list_buckets,
            commands::create_bucket,
            commands::delete_bucket,
            commands::compute_bucket_analytics,
            commands::get_minio_telemetry,
            commands::list_objects_page,
            commands::create_folder,
            commands::delete_object,
            commands::get_object_bytes,
            commands::save_object_bytes,
            commands::preview_object,
            commands::enqueue_upload,
            commands::enqueue_download,
            commands::list_transfers,
            commands::pause_transfer,
            commands::resume_transfer,
            commands::cancel_transfer,
            commands::clear_finished_transfers,
            commands::set_transfer_settings,
            commands::get_object_metadata,
            commands::update_object_metadata,
            commands::change_storage_class,
            commands::get_object_acl,
            commands::put_object_acl,
            commands::list_object_versions,
            commands::restore_object_version,
            commands::delete_object_version,
            commands::get_object_tags,
            commands::put_object_tags,
            commands::get_bucket_config,
            commands::save_bucket_config,
            commands::compare_sync_folder,
            commands::execute_sync_upload,
            commands::execute_duckdb_sql,
            commands::execute_cli_command,
            commands::generate_presigned_url,
            commands::get_wire_logs,
            commands::clear_wire_logs,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NovaS3 v3");
}
