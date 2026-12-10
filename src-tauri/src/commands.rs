use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

use crate::cli_engine;
use crate::duckdb_engine;
use crate::models::{
    BucketAnalytics, DataPreviewResult, DuckDbQueryResult, ListObjectsPage, MinioHealthTelemetry,
    S3Account, S3AclGrant, S3Bookmark, S3BucketConfig, S3BucketItem, S3MetadataEntry,
    S3ObjectVersion, S3SyncComparisonItem, S3TagEntry, TransferDirection, TransferEvent,
    TransferTask, WireLogEntry,
};
use crate::s3_client::S3ClientService;
use crate::sigv4;
use crate::sync_engine;
use crate::transfer::{TransferEmitter, TransferManager};
use crate::vault;

pub struct AppState {
    pub s3: S3ClientService,
    pub transfer: Arc<TransferManager>,
}

fn find_account(account_id: &str) -> Result<S3Account, String> {
    let accounts = vault::load_accounts()?;
    accounts
        .into_iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| format!("Hesap bulunamadı: {account_id}"))
}

fn make_transfer_emitter(app: &AppHandle) -> TransferEmitter {
    let handle = app.clone();
    Arc::new(move |task: TransferTask| {
        let _ = handle.emit("transfer-progress", TransferEvent { task });
    })
}

#[tauri::command]
pub async fn list_accounts() -> Result<Vec<S3Account>, String> {
    vault::load_accounts()
}

#[tauri::command]
pub async fn save_account(account: S3Account) -> Result<Vec<S3Account>, String> {
    vault::upsert_account(account)
}

#[tauri::command]
pub async fn delete_account(account_id: String) -> Result<Vec<S3Account>, String> {
    vault::delete_account(&account_id)
}

#[tauri::command]
pub async fn list_bookmarks() -> Result<Vec<S3Bookmark>, String> {
    vault::load_bookmarks()
}

#[tauri::command]
pub async fn save_bookmark(bookmark: S3Bookmark) -> Result<Vec<S3Bookmark>, String> {
    vault::save_bookmark(bookmark)
}

#[tauri::command]
pub async fn delete_bookmark(bookmark_id: String) -> Result<Vec<S3Bookmark>, String> {
    vault::delete_bookmark(&bookmark_id)
}

#[tauri::command]
pub async fn list_buckets(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<S3BucketItem>, String> {
    let account = find_account(&account_id)?;
    state.s3.list_buckets(&account).await
}

#[tauri::command]
pub async fn create_bucket(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state.s3.create_bucket(&account, &bucket).await
}

#[tauri::command]
pub async fn delete_bucket(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state.s3.delete_bucket(&account, &bucket).await
}

#[tauri::command]
pub async fn compute_bucket_analytics(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
) -> Result<BucketAnalytics, String> {
    let account = find_account(&account_id)?;
    state.s3.compute_bucket_analytics(&account, &bucket).await
}

#[tauri::command]
pub async fn get_minio_telemetry(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<MinioHealthTelemetry, String> {
    let account = find_account(&account_id)?;
    state.s3.get_minio_telemetry(&account).await
}

#[tauri::command]
pub async fn list_objects_page(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    prefix: String,
    continuation_token: Option<String>,
    max_keys: u32,
) -> Result<ListObjectsPage, String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .list_objects_page(
            &account,
            &bucket,
            &prefix,
            continuation_token.as_deref(),
            max_keys,
        )
        .await
}

#[tauri::command]
pub async fn create_folder(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    prefix: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state.s3.create_folder(&account, &bucket, &prefix).await
}

#[tauri::command]
pub async fn delete_object(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state.s3.delete_object(&account, &bucket, &key).await
}

#[tauri::command]
pub async fn get_object_bytes(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    max_bytes: Option<usize>,
) -> Result<Vec<u8>, String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .get_object_bytes(&account, &bucket, &key, max_bytes.unwrap_or(16 * 1024 * 1024))
        .await
}

#[tauri::command]
pub async fn save_object_bytes(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    bytes: Vec<u8>,
    content_type: Option<String>,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .put_object_bytes(&account, &bucket, &key, bytes, content_type.as_deref())
        .await
}

#[tauri::command]
pub async fn preview_object(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<DataPreviewResult, String> {
    let account = find_account(&account_id)?;
    let max_preview = if key.to_ascii_lowercase().ends_with(".parquet") {
        64 * 1024 * 1024
    } else {
        16 * 1024 * 1024
    };
    let bytes = state
        .s3
        .get_object_bytes(&account, &bucket, &key, max_preview)
        .await?;
    let file_name = key.rsplit('/').next().unwrap_or(&key).to_string();
    tokio::task::spawn_blocking(move || duckdb_engine::preview_bytes(&file_name, &bytes))
        .await
        .map_err(|e| format!("Önizleme görevi başarısız: {e}"))
}

#[tauri::command]
pub async fn enqueue_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    local_path: String,
    cse_password: Option<String>,
) -> Result<TransferTask, String> {
    let account = find_account(&account_id)?;
    let emitter = make_transfer_emitter(&app);
    state.transfer.spawn_upload(
        account,
        bucket,
        key,
        PathBuf::from(local_path),
        cse_password,
        Some(emitter),
    )
}

#[tauri::command]
pub async fn enqueue_download(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    local_path: String,
    cse_password: Option<String>,
) -> Result<TransferTask, String> {
    let account = find_account(&account_id)?;
    let emitter = make_transfer_emitter(&app);
    state.transfer.spawn_download(
        account,
        bucket,
        key,
        PathBuf::from(local_path),
        cse_password,
        Some(emitter),
    )
}

#[tauri::command]
pub async fn list_transfers(state: State<'_, AppState>) -> Result<Vec<TransferTask>, String> {
    state.transfer.list_tasks()
}

#[tauri::command]
pub async fn pause_transfer(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    state.transfer.pause_task(&task_id)?;
    if let Ok(Some(task)) = state.transfer.get_task(&task_id) {
        let _ = app.emit("transfer-progress", TransferEvent { task });
    }
    Ok(())
}

#[tauri::command]
pub async fn resume_transfer(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    account_id: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    let emitter = make_transfer_emitter(&app);
    state.transfer.spawn_resume(task_id, account, Some(emitter))
}

#[tauri::command]
pub async fn cancel_transfer(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    state.transfer.cancel_task(&task_id)?;
    if let Ok(Some(task)) = state.transfer.get_task(&task_id) {
        let _ = app.emit("transfer-progress", TransferEvent { task });
    }
    Ok(())
}

#[tauri::command]
pub async fn clear_finished_transfers(state: State<'_, AppState>) -> Result<(), String> {
    state.transfer.clear_finished().map(|_| ())
}

#[tauri::command]
pub async fn set_transfer_settings(
    state: State<'_, AppState>,
    bandwidth_limit_kbps: u64,
    verify_integrity: bool,
) -> Result<(), String> {
    state.transfer.set_bandwidth_limit_kbps(bandwidth_limit_kbps);
    state.transfer.set_verify_integrity(verify_integrity);
    Ok(())
}

#[tauri::command]
pub async fn get_object_metadata(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<Vec<S3MetadataEntry>, String> {
    let account = find_account(&account_id)?;
    state.s3.head_object_metadata(&account, &bucket, &key).await
}

#[tauri::command]
pub async fn update_object_metadata(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    entries: Vec<S3MetadataEntry>,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .update_object_metadata(&account, &bucket, &key, entries)
        .await
}

#[tauri::command]
pub async fn change_storage_class(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    storage_class: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .change_storage_class(&account, &bucket, &key, &storage_class)
        .await
}

#[tauri::command]
pub async fn get_object_acl(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<Vec<S3AclGrant>, String> {
    let account = find_account(&account_id)?;
    state.s3.get_object_acl(&account, &bucket, &key).await
}

#[tauri::command]
pub async fn put_object_acl(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    canned_acl: Option<String>,
    grants: Vec<S3AclGrant>,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .put_object_acl(
            &account,
            &bucket,
            &key,
            canned_acl.as_deref().unwrap_or(""),
            grants,
        )
        .await
}

#[tauri::command]
pub async fn list_object_versions(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<Vec<S3ObjectVersion>, String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .list_object_versions(&account, &bucket, &key)
        .await
}

#[tauri::command]
pub async fn restore_object_version(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    version_id: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .restore_object_version(&account, &bucket, &key, &version_id)
        .await
}

#[tauri::command]
pub async fn delete_object_version(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    version_id: String,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .delete_object_version(&account, &bucket, &key, &version_id)
        .await
}

#[tauri::command]
pub async fn get_object_tags(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
) -> Result<Vec<S3TagEntry>, String> {
    let account = find_account(&account_id)?;
    state.s3.get_object_tags(&account, &bucket, &key).await
}

#[tauri::command]
pub async fn put_object_tags(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    key: String,
    tags: Vec<S3TagEntry>,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .put_object_tags(&account, &bucket, &key, tags)
        .await
}

#[tauri::command]
pub async fn get_bucket_config(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
) -> Result<S3BucketConfig, String> {
    let account = find_account(&account_id)?;
    state.s3.get_bucket_config(&account, &bucket).await
}

#[tauri::command]
pub async fn save_bucket_config(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    config: S3BucketConfig,
) -> Result<(), String> {
    let account = find_account(&account_id)?;
    state
        .s3
        .save_bucket_config(&account, &bucket, config)
        .await
}

#[tauri::command]
pub async fn compare_sync_folder(
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    prefix: String,
    local_folder: String,
) -> Result<Vec<S3SyncComparisonItem>, String> {
    let account = find_account(&account_id)?;
    sync_engine::compare_directory_for_sync(&state.s3, &account, &bucket, &prefix, &local_folder)
        .await
}

#[tauri::command]
pub async fn execute_sync_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    bucket: String,
    prefix: String,
    items: Vec<S3SyncComparisonItem>,
) -> Result<Vec<TransferTask>, String> {
    let account = find_account(&account_id)?;
    let pairs = sync_engine::execute_sync_items(&items, &prefix, "");
    let emitter = make_transfer_emitter(&app);
    let mut tasks = Vec::with_capacity(pairs.len());
    for pair in pairs {
        let task = match pair.direction {
            TransferDirection::Upload => state.transfer.spawn_upload(
                account.clone(),
                bucket.clone(),
                pair.object_key,
                PathBuf::from(pair.local_path),
                None,
                Some(emitter.clone()),
            )?,
            TransferDirection::Download => state.transfer.spawn_download(
                account.clone(),
                bucket.clone(),
                pair.object_key,
                PathBuf::from(pair.local_path),
                None,
                Some(emitter.clone()),
            )?,
            _ => continue,
        };
        tasks.push(task);
    }
    Ok(tasks)
}

#[tauri::command]
pub async fn execute_duckdb_sql(
    account_id: String,
    sql: String,
    max_rows: usize,
) -> Result<DuckDbQueryResult, String> {
    let account = find_account(&account_id)?;
    duckdb_engine::execute_duckdb_sql(&account, &sql, max_rows).await
}

#[tauri::command]
pub async fn execute_cli_command(
    state: State<'_, AppState>,
    account_id: String,
    current_bucket: String,
    command: String,
) -> Result<String, String> {
    let account = find_account(&account_id)?;
    cli_engine::execute_cli_command(&state.s3, &account, &current_bucket, &command).await
}

#[tauri::command]
pub async fn generate_presigned_url(
    account_id: String,
    bucket: String,
    key: String,
    expires_seconds: u64,
) -> Result<String, String> {
    let account = find_account(&account_id)?;
    sigv4::generate_presigned_url(&account, &bucket, &key, "GET", expires_seconds)
}

#[tauri::command]
pub async fn get_wire_logs(state: State<'_, AppState>) -> Result<Vec<WireLogEntry>, String> {
    Ok(state.s3.get_wire_logs())
}

#[tauri::command]
pub async fn clear_wire_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.s3.clear_wire_logs();
    Ok(())
}
