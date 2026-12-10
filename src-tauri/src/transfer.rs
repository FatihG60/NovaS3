use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::{Read, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use bytes::Bytes;
use chrono::Utc;
use futures_util::StreamExt;
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};
use tokio_util::io::ReaderStream;

use crate::crypto;
use crate::models::{S3Account, S3ProviderType, TransferDirection, TransferState, TransferTask};
use crate::sigv4::{sha256_hex, sign_headers, uri_encode, uri_encode_path, EMPTY_PAYLOAD_HASH};
use crate::vault::app_data_dir;

pub const DEFAULT_PART_SIZE: u64 = 8 * 1024 * 1024; // 8 MiB
pub const DEFAULT_CONCURRENCY: usize = 8;
pub const STREAM_BUF_SIZE: usize = 64 * 1024; // 64 KiB bounded RAM buffer

pub type TransferEmitter = Arc<dyn Fn(TransferTask) + Send + Sync>;

#[derive(Debug, Clone)]
pub struct TransferPartRecord {
    pub task_id: String,
    pub part_number: u32,
    pub etag: String,
    pub crc32c: String,
    pub size: u64,
    pub completed: bool,
}

#[derive(Debug)]
struct TaskControl {
    paused: AtomicBool,
    cancelled: AtomicBool,
}

impl TaskControl {
    fn new() -> Self {
        Self {
            paused: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
        }
    }

    fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn reset_pause(&self) {
        self.paused.store(false, Ordering::SeqCst);
    }
}

struct TokenBucketState {
    tokens: f64,
    last_refill: Instant,
}

/// Shared atomic token-bucket bandwidth limiter (`0` = unlimited).
pub struct BandwidthLimiter {
    limit_kbps: AtomicU64,
    bucket: AsyncMutex<TokenBucketState>,
}

impl BandwidthLimiter {
    pub fn new(kbps: u64) -> Self {
        Self {
            limit_kbps: AtomicU64::new(kbps),
            bucket: AsyncMutex::new(TokenBucketState {
                tokens: 0.0,
                last_refill: Instant::now(),
            }),
        }
    }

    pub fn set_limit_kbps(&self, kbps: u64) {
        self.limit_kbps.store(kbps, Ordering::SeqCst);
    }

    pub fn get_limit_kbps(&self) -> u64 {
        self.limit_kbps.load(Ordering::SeqCst)
    }

    async fn acquire(&self, bytes: usize, control: Option<&TaskControl>) -> Result<(), String> {
        if bytes == 0 {
            return Ok(());
        }
        loop {
            if let Some(ctrl) = control {
                if ctrl.is_cancelled() {
                    return Err("__CANCELLED__".to_string());
                }
                if ctrl.is_paused() {
                    return Err("__PAUSED__".to_string());
                }
            }
            let kbps = self.limit_kbps.load(Ordering::Relaxed);
            if kbps == 0 {
                return Ok(());
            }

            let rate_bps = (kbps as f64) * 1024.0;
            let max_burst = (rate_bps * 0.25).max(STREAM_BUF_SIZE as f64);
            let wait_dur = {
                let mut state = self.bucket.lock().await;
                let now = Instant::now();
                let elapsed = now.duration_since(state.last_refill).as_secs_f64();
                state.tokens = (state.tokens + elapsed * rate_bps).min(max_burst);
                state.last_refill = now;

                let need = bytes as f64;
                if state.tokens >= need {
                    state.tokens -= need;
                    return Ok(());
                }
                let deficit = need - state.tokens;
                Duration::from_secs_f64((deficit / rate_bps).max(0.002))
            };

            tokio::time::sleep(wait_dur.min(Duration::from_millis(50))).await;
        }
    }
}

pub struct TransferManager {
    db: Arc<Mutex<Connection>>,
    db_path: PathBuf,
    std_client: reqwest::Client,
    insecure_client: reqwest::Client,
    limiter: Arc<BandwidthLimiter>,
    verify_integrity: Arc<AtomicBool>,
    part_size: u64,
    controls: Arc<RwLock<HashMap<String, Arc<TaskControl>>>>,
    active_accounts: Arc<RwLock<HashMap<String, S3Account>>>,
    cse_passwords: Arc<RwLock<HashMap<String, String>>>,
}

impl TransferManager {
    pub fn new() -> Result<Self, String> {
        let db_path = app_data_dir().join("transfers.db");
        Self::new_with_db_path(db_path)
    }

    pub fn new_with_db_path(db_path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create transfer DB directory: {e}"))?;
            }
        }

        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite transfer DB {}: {e}", db_path.display()))?;

        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA foreign_keys=ON;
             PRAGMA busy_timeout=5000;

             CREATE TABLE IF NOT EXISTS transfers (
                 id TEXT PRIMARY KEY,
                 account_id TEXT NOT NULL,
                 bucket_name TEXT NOT NULL,
                 object_key TEXT NOT NULL,
                 local_path TEXT NOT NULL,
                 file_name TEXT NOT NULL,
                 direction TEXT NOT NULL,
                 state TEXT NOT NULL,
                 total_bytes INTEGER NOT NULL,
                 transferred_bytes INTEGER NOT NULL,
                 progress REAL NOT NULL,
                 part_count INTEGER NOT NULL,
                 completed_parts INTEGER NOT NULL,
                 speed_bytes_per_sec INTEGER NOT NULL,
                 integrity_hash TEXT NOT NULL,
                 encrypted_cse INTEGER NOT NULL,
                 status_text TEXT NOT NULL,
                 created_at TEXT NOT NULL,
                 updated_at TEXT NOT NULL,
                 upload_id TEXT,
                 part_size INTEGER NOT NULL,
                 cse_temp_path TEXT
             );

             CREATE TABLE IF NOT EXISTS transfer_parts (
                 task_id TEXT NOT NULL,
                 part_number INTEGER NOT NULL,
                 etag TEXT NOT NULL,
                 crc32c TEXT NOT NULL,
                 size INTEGER NOT NULL,
                 completed INTEGER NOT NULL,
                 PRIMARY KEY (task_id, part_number),
                 FOREIGN KEY (task_id) REFERENCES transfers(id) ON DELETE CASCADE
             );

             CREATE INDEX IF NOT EXISTS idx_transfers_created_at ON transfers(created_at DESC);",
        )
        .map_err(|e| format!("Failed to initialize transfer DB schema: {e}"))?;

        // Recover any tasks left in 'Running' state from an unexpected exit
        let now = Utc::now().to_rfc3339();
        let _ = conn.execute(
            "UPDATE transfers SET state = 'Paused', status_text = 'Duraklatıldı — devam ettirilebilir', updated_at = ?1 WHERE state = 'Running'",
            params![now],
        );

        let std_client = build_http_client(false)?;
        let insecure_client = build_http_client(true)?;

        Ok(Self {
            db: Arc::new(Mutex::new(conn)),
            db_path,
            std_client,
            insecure_client,
            limiter: Arc::new(BandwidthLimiter::new(0)),
            verify_integrity: Arc::new(AtomicBool::new(true)),
            part_size: DEFAULT_PART_SIZE,
            controls: Arc::new(RwLock::new(HashMap::new())),
            active_accounts: Arc::new(RwLock::new(HashMap::new())),
            cse_passwords: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    pub fn with_part_size(mut self, part_size: u64) -> Self {
        self.part_size = part_size.max(64 * 1024);
        self
    }

    fn client_for(&self, account: &S3Account) -> &reqwest::Client {
        if account.ignore_ssl_errors {
            &self.insecure_client
        } else {
            &self.std_client
        }
    }

    pub fn set_bandwidth_limit_kbps(&self, kbps: u64) {
        self.limiter.set_limit_kbps(kbps);
    }

    pub fn get_bandwidth_limit_kbps(&self) -> u64 {
        self.limiter.get_limit_kbps()
    }

    pub fn set_verify_integrity(&self, enabled: bool) {
        self.verify_integrity.store(enabled, Ordering::SeqCst);
    }

    pub fn get_verify_integrity(&self) -> bool {
        self.verify_integrity.load(Ordering::SeqCst)
    }

    pub fn list_tasks(&self) -> Result<Vec<TransferTask>, String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, account_id, bucket_name, object_key, local_path, file_name,
                        direction, state, total_bytes, transferred_bytes, progress,
                        part_count, completed_parts, speed_bytes_per_sec, integrity_hash,
                        encrypted_cse, status_text, created_at, updated_at
                 FROM transfers
                 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("Failed to prepare list_tasks query: {e}"))?;

        let rows = stmt
            .query_map([], row_to_transfer_task)
            .map_err(|e| format!("Failed to query transfers: {e}"))?;

        let mut tasks = Vec::new();
        for row in rows {
            tasks.push(row.map_err(|e| format!("Failed to decode transfer row: {e}"))?);
        }
        Ok(tasks)
    }

    pub fn get_task(&self, id: &str) -> Result<Option<TransferTask>, String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.query_row(
            "SELECT id, account_id, bucket_name, object_key, local_path, file_name,
                    direction, state, total_bytes, transferred_bytes, progress,
                    part_count, completed_parts, speed_bytes_per_sec, integrity_hash,
                    encrypted_cse, status_text, created_at, updated_at
             FROM transfers WHERE id = ?1",
            params![id],
            row_to_transfer_task,
        )
        .optional()
        .map_err(|e| format!("Failed to fetch task {id}: {e}"))
    }

    pub fn pause_task(&self, id: &str) -> Result<(), String> {
        if let Ok(controls) = self.controls.read() {
            if let Some(ctrl) = controls.get(id) {
                ctrl.paused.store(true, Ordering::SeqCst);
            }
        }
        let now = Utc::now().to_rfc3339();
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "UPDATE transfers SET state = 'Paused', speed_bytes_per_sec = 0,
                    status_text = 'Duraklatıldı', updated_at = ?1
             WHERE id = ?2 AND state IN ('Queued', 'Running')",
            params![now, id],
        )
        .map_err(|e| format!("Failed to pause task {id}: {e}"))?;
        Ok(())
    }

    pub fn cancel_task(&self, id: &str) -> Result<(), String> {
        let was_active_control = if let Ok(controls) = self.controls.read() {
            if let Some(ctrl) = controls.get(id) {
                ctrl.cancelled.store(true, Ordering::SeqCst);
                true
            } else {
                false
            }
        } else {
            false
        };

        let meta = self.get_task_internal(id)?;
        let now = Utc::now().to_rfc3339();
        {
            let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            conn.execute(
                "UPDATE transfers SET state = 'Cancelled', speed_bytes_per_sec = 0,
                        status_text = 'İptal edildi', updated_at = ?1
                 WHERE id = ?2 AND state IN ('Queued', 'Running', 'Paused')",
                params![now, id],
            )
            .map_err(|e| format!("Failed to cancel task {id}: {e}"))?;
        }

        // If task wasn't currently executing in a worker loop (e.g. paused), abort multipart & clean temp
        if !was_active_control {
            if let Some((task, upload_id, _part_size, cse_temp_path)) = meta {
                if let Some(temp) = cse_temp_path {
                    let _ = std::fs::remove_file(temp);
                }
                if let Some(uid) = upload_id {
                    if let Ok(accounts) = self.active_accounts.read() {
                        if let Some(acc) = accounts.get(id).cloned() {
                            let client = self.client_for(&acc).clone();
                            let bucket = task.bucket_name.clone();
                            let key = task.object_key.clone();
                            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                                handle.spawn(async move {
                                    let _ = abort_multipart_upload(&client, &acc, &bucket, &key, &uid).await;
                                });
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    }

    pub fn clear_finished(&self) -> Result<usize, String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let deleted = conn
            .execute(
                "DELETE FROM transfers WHERE state IN ('Completed', 'Cancelled', 'Failed')",
                [],
            )
            .map_err(|e| format!("Failed to clear finished transfers: {e}"))?;
        Ok(deleted)
    }

    pub fn list_task_parts(&self, task_id: &str) -> Result<Vec<TransferPartRecord>, String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT task_id, part_number, etag, crc32c, size, completed
                 FROM transfer_parts WHERE task_id = ?1 ORDER BY part_number ASC",
            )
            .map_err(|e| format!("Failed to prepare list_task_parts: {e}"))?;
        let rows = stmt
            .query_map(params![task_id], |r| {
                Ok(TransferPartRecord {
                    task_id: r.get(0)?,
                    part_number: r.get::<_, i64>(1)? as u32,
                    etag: r.get(2)?,
                    crc32c: r.get(3)?,
                    size: r.get::<_, i64>(4)?.max(0) as u64,
                    completed: r.get::<_, i64>(5)? != 0,
                })
            })
            .map_err(|e| format!("Failed to query transfer_parts: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Failed to decode transfer_part row: {e}"))?);
        }
        Ok(out)
    }

    /// Creates a queued upload task in SQLite and spawns execution in background.
    pub fn spawn_upload(
        self: &Arc<Self>,
        account: S3Account,
        bucket: String,
        object_key: String,
        local_path: PathBuf,
        cse_password: Option<String>,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let task = self.create_upload_task(&account, &bucket, &object_key, &local_path, cse_password.as_deref())?;
        let manager = Arc::clone(self);
        let task_id = task.id.clone();
        if let Some(ref em) = emitter {
            em(task.clone());
        }
        tokio::spawn(async move {
            let _ = manager.run_upload_task(&task_id, &account, emitter).await;
        });
        Ok(task)
    }

    /// Creates a queued download task in SQLite and spawns execution in background.
    pub fn spawn_download(
        self: &Arc<Self>,
        account: S3Account,
        bucket: String,
        object_key: String,
        local_path: PathBuf,
        cse_password: Option<String>,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let task = self.create_download_task(&account, &bucket, &object_key, &local_path, cse_password.as_deref())?;
        let manager = Arc::clone(self);
        let task_id = task.id.clone();
        if let Some(ref em) = emitter {
            em(task.clone());
        }
        tokio::spawn(async move {
            let _ = manager.run_download_task(&task_id, &account, emitter).await;
        });
        Ok(task)
    }

    /// Resumes a paused or failed transfer in the background.
    pub fn spawn_resume(
        self: &Arc<Self>,
        id: String,
        account: S3Account,
        emitter: Option<TransferEmitter>,
    ) -> Result<(), String> {
        let manager = Arc::clone(self);
        tokio::spawn(async move {
            let _ = manager.resume_task(&id, &account, emitter).await;
        });
        Ok(())
    }

    /// Runs an upload end-to-end (streaming single PUT, S3 Multipart, or DemoDataLake) and returns final TransferTask.
    pub async fn upload_file(
        &self,
        account: &S3Account,
        bucket: &str,
        object_key: &str,
        local_path: &Path,
        cse_password: Option<&str>,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let task = self.create_upload_task(account, bucket, object_key, local_path, cse_password)?;
        if let Some(ref em) = emitter {
            em(task.clone());
        }
        self.run_upload_task(&task.id, account, emitter).await
    }

    /// Runs a download end-to-end (parallel Byte-Range GET or single GET or DemoDataLake) and returns final TransferTask.
    pub async fn download_file(
        &self,
        account: &S3Account,
        bucket: &str,
        object_key: &str,
        local_path: &Path,
        cse_password: Option<&str>,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let task = self.create_download_task(account, bucket, object_key, local_path, cse_password)?;
        if let Some(ref em) = emitter {
            em(task.clone());
        }
        self.run_download_task(&task.id, account, emitter).await
    }

    /// Resumes a `Paused` (or `Failed`/`Queued`) task from SQLite persisted state.
    pub async fn resume_task(
        &self,
        id: &str,
        account: &S3Account,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let (task, _, _, _) = self
            .get_task_internal(id)?
            .ok_or_else(|| format!("Transfer task not found: {id}"))?;

        match task.state {
            TransferState::Completed => return Ok(task),
            TransferState::Cancelled => {
                return Err(format!("Cannot resume cancelled transfer task {id}"))
            }
            _ => {}
        }

        match task.direction {
            TransferDirection::Upload => self.run_upload_task(id, account, emitter).await,
            TransferDirection::Download => self.run_download_task(id, account, emitter).await,
            _ => Err(format!("Resume not supported for direction {:?}", task.direction)),
        }
    }

    fn register_control(&self, id: &str, account: &S3Account) -> Arc<TaskControl> {
        if let Ok(mut accounts) = self.active_accounts.write() {
            accounts.insert(id.to_string(), account.clone());
        }
        if let Ok(mut controls) = self.controls.write() {
            let ctrl = Arc::new(TaskControl::new());
            controls.insert(id.to_string(), Arc::clone(&ctrl));
            return ctrl;
        }
        Arc::new(TaskControl::new())
    }

    fn cleanup_control(&self, id: &str, remove_account: bool) {
        if let Ok(mut controls) = self.controls.write() {
            controls.remove(id);
        }
        if remove_account {
            if let Ok(mut accounts) = self.active_accounts.write() {
                accounts.remove(id);
            }
            if let Ok(mut pws) = self.cse_passwords.write() {
                pws.remove(id);
            }
        }
    }

    fn create_upload_task(
        &self,
        account: &S3Account,
        bucket: &str,
        object_key: &str,
        local_path: &Path,
        cse_password: Option<&str>,
    ) -> Result<TransferTask, String> {
        if !local_path.exists() {
            return Err(format!("Local upload file not found: {}", local_path.display()));
        }
        let meta = std::fs::metadata(local_path)
            .map_err(|e| format!("Failed to read file metadata {}: {e}", local_path.display()))?;
        let raw_size = meta.len();

        let use_cse = cse_password.is_some_and(|p| !p.is_empty());
        let final_key = if use_cse && !object_key.ends_with(".enc") {
            format!("{object_key}.enc")
        } else {
            object_key.to_string()
        };
        let file_name = Path::new(&final_key)
            .file_name()
            .and_then(|n| n.to_str())
            .or_else(|| local_path.file_name().and_then(|n| n.to_str()))
            .unwrap_or("upload.bin")
            .to_string();

        let id = uuid::Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let part_count = if raw_size == 0 {
            1
        } else {
            raw_size.div_ceil(self.part_size) as u32
        };

        let task = TransferTask {
            id: id.clone(),
            account_id: account.id.clone(),
            bucket_name: bucket.to_string(),
            object_key: final_key,
            local_path: local_path.to_string_lossy().to_string(),
            file_name,
            direction: TransferDirection::Upload,
            state: TransferState::Queued,
            total_bytes: raw_size,
            transferred_bytes: 0,
            progress: 0.0,
            part_count,
            completed_parts: 0,
            speed_bytes_per_sec: 0,
            integrity_hash: String::new(),
            encrypted_cse: use_cse,
            status_text: "Kuyruğa alındı".to_string(),
            created_at: now.clone(),
            updated_at: now,
        };

        if let Some(pw) = cse_password.filter(|p| !p.is_empty()) {
            if let Ok(mut pws) = self.cse_passwords.write() {
                pws.insert(id.clone(), pw.to_string());
            }
        }
        self.insert_task(&task, None, self.part_size, None)?;
        Ok(task)
    }

    fn create_download_task(
        &self,
        account: &S3Account,
        bucket: &str,
        object_key: &str,
        local_path: &Path,
        cse_password: Option<&str>,
    ) -> Result<TransferTask, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let use_cse = cse_password.is_some_and(|p| !p.is_empty());
        let file_name = local_path
            .file_name()
            .and_then(|n| n.to_str())
            .or_else(|| Path::new(object_key).file_name().and_then(|n| n.to_str()))
            .unwrap_or("download.bin")
            .to_string();

        let task = TransferTask {
            id: id.clone(),
            account_id: account.id.clone(),
            bucket_name: bucket.to_string(),
            object_key: object_key.to_string(),
            local_path: local_path.to_string_lossy().to_string(),
            file_name,
            direction: TransferDirection::Download,
            state: TransferState::Queued,
            total_bytes: 0,
            transferred_bytes: 0,
            progress: 0.0,
            part_count: 1,
            completed_parts: 0,
            speed_bytes_per_sec: 0,
            integrity_hash: String::new(),
            encrypted_cse: use_cse,
            status_text: "Kuyruğa alındı".to_string(),
            created_at: now.clone(),
            updated_at: now,
        };

        if let Some(pw) = cse_password.filter(|p| !p.is_empty()) {
            if let Ok(mut pws) = self.cse_passwords.write() {
                pws.insert(id.clone(), pw.to_string());
            }
        }
        self.insert_task(&task, None, self.part_size, None)?;
        Ok(task)
    }

    fn insert_task(
        &self,
        task: &TransferTask,
        upload_id: Option<&str>,
        part_size: u64,
        cse_temp_path: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO transfers (
                id, account_id, bucket_name, object_key, local_path, file_name,
                direction, state, total_bytes, transferred_bytes, progress,
                part_count, completed_parts, speed_bytes_per_sec, integrity_hash,
                encrypted_cse, status_text, created_at, updated_at,
                upload_id, part_size, cse_temp_path
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
            params![
                task.id,
                task.account_id,
                task.bucket_name,
                task.object_key,
                task.local_path,
                task.file_name,
                direction_to_str(task.direction),
                state_to_str(task.state),
                task.total_bytes as i64,
                task.transferred_bytes as i64,
                task.progress,
                task.part_count as i64,
                task.completed_parts as i64,
                task.speed_bytes_per_sec as i64,
                task.integrity_hash,
                i64::from(task.encrypted_cse),
                task.status_text,
                task.created_at,
                task.updated_at,
                upload_id,
                part_size as i64,
                cse_temp_path,
            ],
        )
        .map_err(|e| format!("Failed to insert transfer task: {e}"))?;
        Ok(())
    }

    fn update_task_record(&self, task: &TransferTask) -> Result<(), String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "UPDATE transfers SET
                state = ?1, total_bytes = ?2, transferred_bytes = ?3, progress = ?4,
                part_count = ?5, completed_parts = ?6, speed_bytes_per_sec = ?7,
                integrity_hash = ?8, status_text = ?9, updated_at = ?10
             WHERE id = ?11",
            params![
                state_to_str(task.state),
                task.total_bytes as i64,
                task.transferred_bytes as i64,
                task.progress,
                task.part_count as i64,
                task.completed_parts as i64,
                task.speed_bytes_per_sec as i64,
                task.integrity_hash,
                task.status_text,
                task.updated_at,
                task.id,
            ],
        )
        .map_err(|e| format!("Failed to update transfer task {}: {e}", task.id))?;
        Ok(())
    }

    fn update_task_upload_meta(
        &self,
        task_id: &str,
        upload_id: Option<&str>,
        cse_temp_path: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "UPDATE transfers SET upload_id = COALESCE(?1, upload_id), cse_temp_path = COALESCE(?2, cse_temp_path) WHERE id = ?3",
            params![upload_id, cse_temp_path, task_id],
        )
        .map_err(|e| format!("Failed to update upload metadata for {task_id}: {e}"))?;
        Ok(())
    }

    fn upsert_part(
        &self,
        task_id: &str,
        part_number: u32,
        etag: &str,
        crc32c: &str,
        size: u64,
        completed: bool,
    ) -> Result<(), String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO transfer_parts (task_id, part_number, etag, crc32c, size, completed)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(task_id, part_number) DO UPDATE SET
                etag = excluded.etag,
                crc32c = excluded.crc32c,
                size = excluded.size,
                completed = excluded.completed",
            params![
                task_id,
                part_number as i64,
                etag,
                crc32c,
                size as i64,
                i64::from(completed),
            ],
        )
        .map_err(|e| format!("Failed to upsert transfer part {part_number}: {e}"))?;
        Ok(())
    }

    fn get_task_internal(
        &self,
        id: &str,
    ) -> Result<Option<(TransferTask, Option<String>, u64, Option<String>)>, String> {
        let conn = self.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        conn.query_row(
            "SELECT id, account_id, bucket_name, object_key, local_path, file_name,
                    direction, state, total_bytes, transferred_bytes, progress,
                    part_count, completed_parts, speed_bytes_per_sec, integrity_hash,
                    encrypted_cse, status_text, created_at, updated_at,
                    upload_id, part_size, cse_temp_path
             FROM transfers WHERE id = ?1",
            params![id],
            |r| {
                let task = row_to_transfer_task(r)?;
                let upload_id: Option<String> = r.get(19)?;
                let part_size: i64 = r.get(20)?;
                let cse_temp_path: Option<String> = r.get(21)?;
                Ok((task, upload_id, part_size.max(65_536) as u64, cse_temp_path))
            },
        )
        .optional()
        .map_err(|e| format!("Failed to query task internal {id}: {e}"))
    }

    fn emit_state(&self, task: &mut TransferTask, emitter: &Option<TransferEmitter>) {
        task.updated_at = Utc::now().to_rfc3339();
        let _ = self.update_task_record(task);
        if let Some(ref em) = emitter {
            em(task.clone());
        }
    }

    async fn run_upload_task(
        &self,
        task_id: &str,
        account: &S3Account,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let (mut task, mut upload_id, part_size, existing_cse_temp) = self
            .get_task_internal(task_id)?
            .ok_or_else(|| format!("Upload task {task_id} not found"))?;

        let control = self.register_control(task_id, account);
        control.reset_pause();

        task.state = TransferState::Running;
        task.status_text = if task.encrypted_cse {
            "NS3G AES-256-GCM şifreleniyor...".to_string()
        } else {
            "Yükleme başlatılıyor...".to_string()
        };
        self.emit_state(&mut task, &emitter);

        // Step 1: Prepare effective source path (stream-encrypt if CSE enabled and temp not already created)
        let mut temp_to_cleanup: Option<PathBuf> = existing_cse_temp.as_ref().map(PathBuf::from);
        let effective_path: PathBuf = if task.encrypted_cse {
            if let Some(ref existing) = temp_to_cleanup {
                if existing.exists() {
                    existing.clone()
                } else {
                    return self.fail_upload(task, emitter, control, "CSE temp file missing on resume").await;
                }
            } else {
                let pw = self
                    .cse_passwords
                    .read()
                    .ok()
                    .and_then(|m| m.get(task_id).cloned())
                    .ok_or_else(|| "CSE password not available in active session".to_string())?;
                let tmp_dir = self
                    .db_path
                    .parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join("cse_tmp");
                let _ = std::fs::create_dir_all(&tmp_dir);
                let tmp_file = tmp_dir.join(format!("{task_id}.ns3g.enc"));
                let src_clone = PathBuf::from(&task.local_path);
                let dst_clone = tmp_file.clone();
                let enc_res = tokio::task::spawn_blocking(move || {
                    crypto::encrypt_file_streaming(&src_clone, &dst_clone, &pw)
                })
                .await
                .map_err(|e| format!("CSE encryption task panicked: {e}"))?;

                match enc_res {
                    Ok(enc_size) => {
                        task.total_bytes = enc_size;
                        task.part_count = if enc_size == 0 {
                            1
                        } else {
                            enc_size.div_ceil(part_size) as u32
                        };
                        let tmp_str = tmp_file.to_string_lossy().to_string();
                        let _ = self.update_task_upload_meta(task_id, None, Some(&tmp_str));
                        temp_to_cleanup = Some(tmp_file.clone());
                        tmp_file
                    }
                    Err(e) => {
                        self.cleanup_control(task_id, true);
                        task.state = TransferState::Failed;
                        task.status_text = format!("Şifreleme hatası: {e}");
                        self.emit_state(&mut task, &emitter);
                        return Err(e);
                    }
                }
            }
        } else {
            PathBuf::from(&task.local_path)
        };

        let file_size = match std::fs::metadata(&effective_path) {
            Ok(m) => m.len(),
            Err(e) => {
                self.cleanup_control(task_id, true);
                task.state = TransferState::Failed;
                task.status_text = format!("Dosya okunamadı: {e}");
                self.emit_state(&mut task, &emitter);
                return Err(task.status_text.clone());
            }
        };
        task.total_bytes = file_size;
        let part_count = if file_size == 0 {
            1
        } else {
            file_size.div_ceil(part_size) as u32
        };
        task.part_count = part_count;

        let started_at = Instant::now();

        // DemoDataLake local streaming upload
        if account.provider == S3ProviderType::DemoDataLake {
            let res = self
                .upload_demo_datalake(
                    &mut task,
                    &effective_path,
                    &control,
                    &emitter,
                    started_at,
                )
                .await;
            return self
                .finalize_upload_outcome(task, res, upload_id, temp_to_cleanup, account, &emitter)
                .await;
        }

        // Real S3 / MinIO upload
        if file_size <= part_size {
            let res = self
                .upload_single_put(
                    &mut task,
                    account,
                    &effective_path,
                    file_size,
                    &control,
                    &emitter,
                    started_at,
                )
                .await;
            return self
                .finalize_upload_outcome(task, res, upload_id, temp_to_cleanup, account, &emitter)
                .await;
        }

        // Multipart Upload (> part_size)
        if upload_id.is_none() {
            task.status_text = "Multipart upload başlatılıyor...".to_string();
            self.emit_state(&mut task, &emitter);
            match initiate_multipart_upload(
                self.client_for(account),
                account,
                &task.bucket_name,
                &task.object_key,
            )
            .await
            {
                Ok(uid) => {
                    upload_id = Some(uid.clone());
                    let _ = self.update_task_upload_meta(task_id, Some(&uid), None);
                }
                Err(e) => {
                    return self
                        .finalize_upload_outcome(
                            task,
                            Err(e),
                            None,
                            temp_to_cleanup,
                            account,
                            &emitter,
                        )
                        .await;
                }
            }
        }

        let uid = upload_id.clone().unwrap_or_default();
        let res = self
            .upload_multipart_parts(
                &mut task,
                account,
                &effective_path,
                file_size,
                part_size,
                part_count,
                &uid,
                &control,
                &emitter,
                started_at,
            )
            .await;

        self.finalize_upload_outcome(task, res, upload_id, temp_to_cleanup, account, &emitter)
            .await
    }

    async fn fail_upload(
        &self,
        mut task: TransferTask,
        emitter: Option<TransferEmitter>,
        _control: Arc<TaskControl>,
        msg: &str,
    ) -> Result<TransferTask, String> {
        self.cleanup_control(&task.id, true);
        task.state = TransferState::Failed;
        task.status_text = msg.to_string();
        self.emit_state(&mut task, &emitter);
        Err(msg.to_string())
    }

    async fn finalize_upload_outcome(
        &self,
        mut task: TransferTask,
        outcome: Result<(), String>,
        upload_id: Option<String>,
        temp_to_cleanup: Option<PathBuf>,
        account: &S3Account,
        emitter: &Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        match outcome {
            Ok(()) => {
                if let Some(tmp) = temp_to_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                self.cleanup_control(&task.id, true);
                task.state = TransferState::Completed;
                task.transferred_bytes = task.total_bytes;
                task.progress = 100.0;
                task.completed_parts = task.part_count;
                task.speed_bytes_per_sec = 0;
                task.status_text = if task.encrypted_cse {
                    "Tamamlandı (NS3G Şifreli)".to_string()
                } else {
                    "Tamamlandı".to_string()
                };
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) if e == "__PAUSED__" => {
                // Keep temp file & upload_id so resume works seamlessly
                self.cleanup_control(&task.id, false);
                task.state = TransferState::Paused;
                task.speed_bytes_per_sec = 0;
                task.status_text = "Duraklatıldı".to_string();
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) if e == "__CANCELLED__" => {
                if let Some(tmp) = temp_to_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                if let Some(uid) = upload_id {
                    let _ = abort_multipart_upload(
                        self.client_for(account),
                        account,
                        &task.bucket_name,
                        &task.object_key,
                        &uid,
                    )
                    .await;
                }
                self.cleanup_control(&task.id, true);
                task.state = TransferState::Cancelled;
                task.speed_bytes_per_sec = 0;
                task.status_text = "İptal edildi".to_string();
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) => {
                if let Some(tmp) = temp_to_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                self.cleanup_control(&task.id, false);
                task.state = TransferState::Failed;
                task.speed_bytes_per_sec = 0;
                task.status_text = format!("Hata: {e}");
                self.emit_state(&mut task, emitter);
                Err(e)
            }
        }
    }

    async fn upload_demo_datalake(
        &self,
        task: &mut TransferTask,
        effective_path: &Path,
        control: &TaskControl,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        let target = demo_object_path(&task.bucket_name, &task.object_key)?;
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("Failed to create DemoDataLake directory: {e}"))?;
        }

        let mut src = tokio::fs::File::open(effective_path)
            .await
            .map_err(|e| format!("Failed to open source file: {e}"))?;
        let mut dst = tokio::fs::File::create(&target)
            .await
            .map_err(|e| format!("Failed to create DemoDataLake object: {e}"))?;

        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        let mut transferred = 0u64;
        let mut last_emit = Instant::now();

        loop {
            if control.is_cancelled() {
                drop(dst);
                let _ = tokio::fs::remove_file(&target).await;
                return Err("__CANCELLED__".to_string());
            }
            if control.is_paused() {
                drop(dst);
                return Err("__PAUSED__".to_string());
            }
            let n = src
                .read(&mut buf)
                .await
                .map_err(|e| format!("Read error: {e}"))?;
            if n == 0 {
                break;
            }
            self.limiter.acquire(n, Some(control)).await?;
            hasher.update(&buf[..n]);
            tokio::io::AsyncWriteExt::write_all(&mut dst, &buf[..n])
                .await
                .map_err(|e| format!("Write error: {e}"))?;
            transferred += n as u64;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                task.transferred_bytes = transferred;
                task.progress = if task.total_bytes > 0 {
                    (transferred as f64 / task.total_bytes as f64 * 100.0).min(100.0)
                } else {
                    100.0
                };
                task.speed_bytes_per_sec = (transferred as f64 / elapsed) as u64;
                task.status_text = format!("Veri Gölüne yazılıyor ({}%)", task.progress.round() as u32);
                self.emit_state(task, emitter);
                last_emit = Instant::now();
            }
        }

        tokio::io::AsyncWriteExt::flush(&mut dst)
            .await
            .map_err(|e| format!("Flush error: {e}"))?;
        task.integrity_hash = hex::encode(hasher.finalize());
        task.completed_parts = 1;
        Ok(())
    }

    async fn upload_single_put(
        &self,
        task: &mut TransferTask,
        account: &S3Account,
        effective_path: &Path,
        file_size: u64,
        control: &Arc<TaskControl>,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        let (sha256_str, crc32c_b64) = stream_hash_file_slice(effective_path, 0, file_size).await?;
        task.integrity_hash = sha256_str.clone();
        task.status_text = "S3 PutObject akışı...".to_string();
        self.emit_state(task, emitter);

        let url = build_bucket_url(account, &task.bucket_name, &task.object_key, None)?;
        let extra = vec![
            ("content-length".to_string(), file_size.to_string()),
            ("x-amz-checksum-crc32c".to_string(), crc32c_b64.clone()),
        ];
        let signed = sign_headers(
            "PUT",
            &url,
            &extra,
            &account.access_key_id,
            &account.secret_access_key,
            non_empty_opt(&account.session_token),
            &account.region,
            &sha256_str,
        );

        let file = tokio::fs::File::open(effective_path)
            .await
            .map_err(|e| format!("Failed to open upload file: {e}"))?;
        let reader_stream = ReaderStream::with_capacity(file, STREAM_BUF_SIZE);
        let limiter = Arc::clone(&self.limiter);
        let ctrl = Arc::clone(control);
        let sent_counter = Arc::new(AtomicU64::new(0));
        let sent_clone = Arc::clone(&sent_counter);

        let body_stream = reader_stream.then(move |chunk_res| {
            let limiter = Arc::clone(&limiter);
            let ctrl = Arc::clone(&ctrl);
            let sent = Arc::clone(&sent_clone);
            async move {
                let chunk = chunk_res.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
                limiter
                    .acquire(chunk.len(), Some(&ctrl))
                    .await
                    .map_err(|msg| std::io::Error::new(std::io::ErrorKind::Interrupted, msg))?;
                sent.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                Ok::<Bytes, std::io::Error>(chunk)
            }
        });

        let mut req = self
            .client_for(account)
            .put(url.as_str())
            .headers(to_header_map(&signed)?)
            .body(reqwest::Body::wrap_stream(body_stream));

        // Poll progress softly while single PUT runs
        let progress_done = Arc::new(AtomicBool::new(false));
        let progress_done_flag = Arc::clone(&progress_done);
        let db_clone = Arc::clone(&self.db);
        let emitter_clone = emitter.clone();
        let mut task_snapshot = task.clone();
        let sent_poll = Arc::clone(&sent_counter);
        let progress_handle = tokio::spawn(async move {
            while !progress_done_flag.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_millis(150)).await;
                if progress_done_flag.load(Ordering::Relaxed) {
                    break;
                }
                let sent = sent_poll.load(Ordering::Relaxed);
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                task_snapshot.transferred_bytes = sent.min(file_size);
                task_snapshot.progress = if file_size > 0 {
                    (sent as f64 / file_size as f64 * 100.0).min(99.9)
                } else {
                    100.0
                };
                task_snapshot.speed_bytes_per_sec = (sent as f64 / elapsed) as u64;
                task_snapshot.updated_at = Utc::now().to_rfc3339();
                if let Ok(conn) = db_clone.lock() {
                    let _ = conn.execute(
                        "UPDATE transfers SET transferred_bytes = ?1, progress = ?2, speed_bytes_per_sec = ?3, updated_at = ?4 WHERE id = ?5",
                        params![
                            task_snapshot.transferred_bytes as i64,
                            task_snapshot.progress,
                            task_snapshot.speed_bytes_per_sec as i64,
                            task_snapshot.updated_at,
                            task_snapshot.id
                        ],
                    );
                }
                if let Some(ref em) = emitter_clone {
                    em(task_snapshot.clone());
                }
            }
        });

        let _ = &mut req;
        let resp_res = req.send().await;
        progress_done.store(true, Ordering::Relaxed);
        let _ = progress_handle.await;

        if control.is_cancelled() {
            return Err("__CANCELLED__".to_string());
        }
        if control.is_paused() {
            return Err("__PAUSED__".to_string());
        }

        let resp = resp_res.map_err(|e| format!("PutObject request failed: {e}"))?;
        let status = resp.status();
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if !status.is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            return Err(format!("PutObject HTTP {status}: {err_body}"));
        }

        self.upsert_part(&task.id, 1, &etag, &crc32c_b64, file_size, true)?;
        task.completed_parts = 1;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn upload_multipart_parts(
        &self,
        task: &mut TransferTask,
        account: &S3Account,
        effective_path: &Path,
        file_size: u64,
        part_size: u64,
        part_count: u32,
        upload_id: &str,
        control: &Arc<TaskControl>,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        let existing_parts = self.list_task_parts(&task.id)?;
        let mut completed_map: HashMap<u32, TransferPartRecord> = HashMap::new();
        let mut pre_uploaded_bytes = 0u64;
        for part in existing_parts {
            if part.completed {
                pre_uploaded_bytes += part.size;
                completed_map.insert(part.part_number, part);
            }
        }

        let total_uploaded = Arc::new(AtomicU64::new(pre_uploaded_bytes));
        let completed_count = Arc::new(AtomicU64::new(completed_map.len() as u64));
        task.transferred_bytes = pre_uploaded_bytes;
        task.completed_parts = completed_map.len() as u32;
        task.status_text = format!(
            "Multipart yükleme ({}/{} parça)...",
            task.completed_parts, part_count
        );
        self.emit_state(task, emitter);

        let sem = Arc::new(Semaphore::new(DEFAULT_CONCURRENCY));
        let mut handles = Vec::new();

        for part_num in 1..=part_count {
            if completed_map.contains_key(&part_num) {
                continue;
            }
            let offset = (part_num as u64 - 1) * part_size;
            let len = part_size.min(file_size - offset);

            let permit = Arc::clone(&sem)
                .acquire_owned()
                .await
                .map_err(|_| "Semaphore closed".to_string())?;

            if control.is_cancelled() {
                drop(permit);
                return Err("__CANCELLED__".to_string());
            }
            if control.is_paused() {
                drop(permit);
                return Err("__PAUSED__".to_string());
            }

            let client = self.client_for(account).clone();
            let account = account.clone();
            let bucket = task.bucket_name.clone();
            let key = task.object_key.clone();
            let uid = upload_id.to_string();
            let path = effective_path.to_path_buf();
            let limiter = Arc::clone(&self.limiter);
            let ctrl = Arc::clone(control);
            let db = Arc::clone(&self.db);
            let task_id = task.id.clone();
            let total_uploaded_ref = Arc::clone(&total_uploaded);
            let completed_count_ref = Arc::clone(&completed_count);
            let emitter_ref = emitter.clone();
            let mut snapshot = task.clone();

            handles.push(tokio::spawn(async move {
                let _permit = permit;
                let (part_sha256, part_crc32c) = stream_hash_file_slice(&path, offset, len).await?;
                let query = format!("partNumber={part_num}&uploadId={}", uri_encode(&uid));
                let url = build_bucket_url(&account, &bucket, &key, Some(&query))?;
                let extra = vec![("content-length".to_string(), len.to_string())];
                let signed = sign_headers(
                    "PUT",
                    &url,
                    &extra,
                    &account.access_key_id,
                    &account.secret_access_key,
                    non_empty_opt(&account.session_token),
                    &account.region,
                    &part_sha256,
                );

                let mut file = tokio::fs::File::open(&path)
                    .await
                    .map_err(|e| format!("Failed to open file for part {part_num}: {e}"))?;
                file.seek(SeekFrom::Start(offset))
                    .await
                    .map_err(|e| format!("Failed to seek file for part {part_num}: {e}"))?;
                let reader_stream = ReaderStream::with_capacity(file.take(len), STREAM_BUF_SIZE);

                let limiter_inner = Arc::clone(&limiter);
                let ctrl_inner = Arc::clone(&ctrl);
                let uploaded_inner = Arc::clone(&total_uploaded_ref);
                let last_emit = Arc::new(Mutex::new(Instant::now()));
                let emitter_inner = emitter_ref.clone();
                let snap_inner = snapshot.clone();

                let body_stream = reader_stream.then(move |chunk_res| {
                    let limiter = Arc::clone(&limiter_inner);
                    let ctrl = Arc::clone(&ctrl_inner);
                    let uploaded = Arc::clone(&uploaded_inner);
                    let last_emit = Arc::clone(&last_emit);
                    let emitter = emitter_inner.clone();
                    let mut snap = snap_inner.clone();
                    async move {
                        let chunk =
                            chunk_res.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
                        limiter
                            .acquire(chunk.len(), Some(&ctrl))
                            .await
                            .map_err(|msg| std::io::Error::new(std::io::ErrorKind::Interrupted, msg))?;
                        let now_total =
                            uploaded.fetch_add(chunk.len() as u64, Ordering::Relaxed) + chunk.len() as u64;

                        let should_emit = last_emit
                            .lock()
                            .map(|mut t| {
                                if t.elapsed() >= Duration::from_millis(200) {
                                    *t = Instant::now();
                                    true
                                } else {
                                    false
                                }
                            })
                            .unwrap_or(false);
                        if should_emit {
                            let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                            snap.transferred_bytes = now_total.min(file_size);
                            snap.progress = if file_size > 0 {
                                (now_total as f64 / file_size as f64 * 100.0).min(99.9)
                            } else {
                                100.0
                            };
                            snap.speed_bytes_per_sec =
                                (now_total.saturating_sub(pre_uploaded_bytes) as f64 / elapsed) as u64;
                            if let Some(ref em) = emitter {
                                em(snap);
                            }
                        }
                        Ok::<Bytes, std::io::Error>(chunk)
                    }
                });

                let resp = client
                    .put(url.as_str())
                    .headers(to_header_map(&signed)?)
                    .body(reqwest::Body::wrap_stream(body_stream))
                    .send()
                    .await
                    .map_err(|e| {
                        if ctrl.is_cancelled() {
                            "__CANCELLED__".to_string()
                        } else if ctrl.is_paused() {
                            "__PAUSED__".to_string()
                        } else {
                            format!("UploadPart {part_num} failed: {e}")
                        }
                    })?;

                if ctrl.is_cancelled() {
                    return Err("__CANCELLED__".to_string());
                }
                if ctrl.is_paused() {
                    return Err("__PAUSED__".to_string());
                }

                let status = resp.status();
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !status.is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    return Err(format!("UploadPart {part_num} HTTP {status}: {body}"));
                }
                if etag.is_empty() {
                    return Err(format!("UploadPart {part_num} missing ETag response header"));
                }

                // Persist completed part in SQLite
                let done_parts = completed_count_ref.fetch_add(1, Ordering::SeqCst) + 1;
                let bytes_now = total_uploaded_ref.load(Ordering::Relaxed).min(file_size);
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                snapshot.completed_parts = done_parts as u32;
                snapshot.transferred_bytes = bytes_now;
                snapshot.progress = if file_size > 0 {
                    (bytes_now as f64 / file_size as f64 * 100.0).min(99.9)
                } else {
                    100.0
                };
                snapshot.speed_bytes_per_sec =
                    (bytes_now.saturating_sub(pre_uploaded_bytes) as f64 / elapsed) as u64;
                snapshot.status_text =
                    format!("Multipart yükleme ({done_parts}/{part_count} parça)");
                snapshot.updated_at = Utc::now().to_rfc3339();

                if let Ok(conn) = db.lock() {
                    let _ = conn.execute(
                        "INSERT INTO transfer_parts (task_id, part_number, etag, crc32c, size, completed)
                         VALUES (?1, ?2, ?3, ?4, ?5, 1)
                         ON CONFLICT(task_id, part_number) DO UPDATE SET
                            etag = excluded.etag, crc32c = excluded.crc32c, size = excluded.size, completed = 1",
                        params![task_id, part_num as i64, etag, part_crc32c, len as i64],
                    );
                    let _ = conn.execute(
                        "UPDATE transfers SET transferred_bytes = ?1, progress = ?2, completed_parts = ?3,
                                speed_bytes_per_sec = ?4, status_text = ?5, updated_at = ?6 WHERE id = ?7",
                        params![
                            snapshot.transferred_bytes as i64,
                            snapshot.progress,
                            snapshot.completed_parts as i64,
                            snapshot.speed_bytes_per_sec as i64,
                            snapshot.status_text,
                            snapshot.updated_at,
                            task_id
                        ],
                    );
                }
                if let Some(ref em) = emitter_ref {
                    em(snapshot);
                }
                Ok::<(), String>(())
            }));
        }

        let mut first_err: Option<String> = None;
        for h in handles {
            match h.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(format!("Part upload join error: {e}"));
                    }
                }
            }
        }

        if let Some(e) = first_err {
            return Err(e);
        }
        if control.is_cancelled() {
            return Err("__CANCELLED__".to_string());
        }
        if control.is_paused() {
            return Err("__PAUSED__".to_string());
        }

        // CompleteMultipartUpload
        task.status_text = "Multipart birleştiriliyor (CompleteMultipartUpload)...".to_string();
        self.emit_state(task, emitter);

        let all_parts = self.list_task_parts(&task.id)?;
        let completed_pairs: Vec<(u32, String)> = all_parts
            .into_iter()
            .filter(|p| p.completed)
            .map(|p| (p.part_number, p.etag))
            .collect();
        if completed_pairs.len() != part_count as usize {
            return Err(format!(
                "Incomplete multipart upload: expected {part_count} parts, got {}",
                completed_pairs.len()
            ));
        }

        let xml_body = build_complete_multipart_xml(&completed_pairs);
        let xml_hash = sha256_hex(xml_body.as_bytes());
        let query = format!("uploadId={}", uri_encode(upload_id));
        let url = build_bucket_url(account, &task.bucket_name, &task.object_key, Some(&query))?;
        let extra = vec![
            ("content-type".to_string(), "application/xml".to_string()),
            ("content-length".to_string(), xml_body.len().to_string()),
        ];
        let signed = sign_headers(
            "POST",
            &url,
            &extra,
            &account.access_key_id,
            &account.secret_access_key,
            non_empty_opt(&account.session_token),
            &account.region,
            &xml_hash,
        );

        let resp = self
            .client_for(account)
            .post(url.as_str())
            .headers(to_header_map(&signed)?)
            .body(xml_body)
            .send()
            .await
            .map_err(|e| format!("CompleteMultipartUpload request failed: {e}"))?;
        let status = resp.status();
        let resp_text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format!("CompleteMultipartUpload HTTP {status}: {resp_text}"));
        }
        if let Some(xml_err) = check_s3_xml_error(&resp_text) {
            return Err(format!("CompleteMultipartUpload XML error: {xml_err}"));
        }

        if self.get_verify_integrity() {
            let (full_sha256, _) = stream_hash_file_slice(effective_path, 0, file_size).await?;
            task.integrity_hash = full_sha256;
        }
        task.completed_parts = part_count;
        Ok(())
    }

    async fn run_download_task(
        &self,
        task_id: &str,
        account: &S3Account,
        emitter: Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        let (mut task, _, part_size, _) = self
            .get_task_internal(task_id)?
            .ok_or_else(|| format!("Download task {task_id} not found"))?;

        let control = self.register_control(task_id, account);
        control.reset_pause();

        task.state = TransferState::Running;
        task.status_text = "İndirme başlatılıyor...".to_string();
        self.emit_state(&mut task, &emitter);

        let started_at = Instant::now();
        let final_dest = PathBuf::from(&task.local_path);
        if let Some(parent) = final_dest.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(parent);
            }
        }

        // DemoDataLake local streaming download
        if account.provider == S3ProviderType::DemoDataLake {
            let res = self
                .download_demo_datalake(&mut task, &final_dest, &control, &emitter, started_at)
                .await;
            return self
                .finalize_download_outcome(task, res, &final_dest, None, &emitter)
                .await;
        }

        // Real S3 / MinIO HEAD request
        let head_info = match self
            .head_remote_object(account, &task.bucket_name, &task.object_key)
            .await
        {
            Ok(info) => info,
            Err(e) => {
                return self
                    .finalize_download_outcome(task, Err(e), &final_dest, None, &emitter)
                    .await;
            }
        };

        let total_size = head_info.content_length;
        task.total_bytes = total_size;
        let part_count = if total_size == 0 {
            1
        } else {
            total_size.div_ceil(part_size) as u32
        };
        task.part_count = part_count;

        let staging_target = if task.encrypted_cse {
            final_dest.with_extension("novas3enc")
        } else {
            final_dest.clone()
        };
        let part_file_path = staging_target.with_extension("novas3part");

        let res = if total_size > part_size && head_info.accepts_ranges {
            self.download_parallel_ranges(
                &mut task,
                account,
                &part_file_path,
                &staging_target,
                total_size,
                part_size,
                part_count,
                &control,
                &emitter,
                started_at,
            )
            .await
        } else {
            self.download_single_stream(
                &mut task,
                account,
                &part_file_path,
                &staging_target,
                total_size,
                &control,
                &emitter,
                started_at,
            )
            .await
        };

        let staging_cleanup = if task.encrypted_cse {
            Some(staging_target.clone())
        } else {
            None
        };

        // If download succeeded and CSE is active, stream-decrypt staging -> final_dest
        let final_res = match res {
            Ok(()) if task.encrypted_cse => {
                let pw = self
                    .cse_passwords
                    .read()
                    .ok()
                    .and_then(|m| m.get(task_id).cloned())
                    .ok_or_else(|| "CSE decryption password not available".to_string());
                match pw {
                    Ok(password) => {
                        task.status_text = "NS3G/NS3E akış şifresi çözülüyor...".to_string();
                        self.emit_state(&mut task, &emitter);
                        let src_enc = staging_target.clone();
                        let dst_plain = final_dest.clone();
                        let dec_res = tokio::task::spawn_blocking(move || {
                            crypto::decrypt_auto_file(&src_enc, &dst_plain, &password)
                        })
                        .await
                        .map_err(|e| format!("CSE decryption panicked: {e}"))
                        .and_then(|r| r);
                        dec_res.map(|_| ())
                    }
                    Err(e) => Err(e),
                }
            }
            other => other,
        };

        self.finalize_download_outcome(task, final_res, &part_file_path, staging_cleanup, &emitter)
            .await
    }

    async fn finalize_download_outcome(
        &self,
        mut task: TransferTask,
        outcome: Result<(), String>,
        part_file_path: &Path,
        staging_cleanup: Option<PathBuf>,
        emitter: &Option<TransferEmitter>,
    ) -> Result<TransferTask, String> {
        match outcome {
            Ok(()) => {
                if let Some(tmp) = staging_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                self.cleanup_control(&task.id, true);
                task.state = TransferState::Completed;
                task.transferred_bytes = task.total_bytes;
                task.progress = 100.0;
                task.completed_parts = task.part_count;
                task.speed_bytes_per_sec = 0;
                task.status_text = if task.encrypted_cse {
                    "İndirildi ve Şifresi Çözüldü".to_string()
                } else {
                    "Tamamlandı".to_string()
                };
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) if e == "__PAUSED__" => {
                self.cleanup_control(&task.id, false);
                task.state = TransferState::Paused;
                task.speed_bytes_per_sec = 0;
                task.status_text = "Duraklatıldı".to_string();
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) if e == "__CANCELLED__" => {
                let _ = std::fs::remove_file(part_file_path);
                if let Some(tmp) = staging_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                self.cleanup_control(&task.id, true);
                task.state = TransferState::Cancelled;
                task.speed_bytes_per_sec = 0;
                task.status_text = "İptal edildi".to_string();
                self.emit_state(&mut task, emitter);
                Ok(task)
            }
            Err(e) => {
                if let Some(tmp) = staging_cleanup {
                    let _ = std::fs::remove_file(tmp);
                }
                self.cleanup_control(&task.id, false);
                task.state = TransferState::Failed;
                task.speed_bytes_per_sec = 0;
                task.status_text = format!("Hata: {e}");
                self.emit_state(&mut task, emitter);
                Err(e)
            }
        }
    }

    async fn download_demo_datalake(
        &self,
        task: &mut TransferTask,
        final_dest: &Path,
        control: &TaskControl,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        let source = demo_object_path(&task.bucket_name, &task.object_key)?;
        let meta = tokio::fs::metadata(&source)
            .await
            .map_err(|e| format!("DemoDataLake object not found {}: {e}", source.display()))?;
        task.total_bytes = meta.len();
        task.part_count = 1;

        let staging = if task.encrypted_cse {
            final_dest.with_extension("novas3enc")
        } else {
            final_dest.to_path_buf()
        };
        let part_path = staging.with_extension("novas3part");

        let mut src = tokio::fs::File::open(&source)
            .await
            .map_err(|e| format!("Failed to open DemoDataLake object: {e}"))?;
        let mut dst = tokio::fs::File::create(&part_path)
            .await
            .map_err(|e| format!("Failed to create destination file: {e}"))?;

        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        let mut transferred = 0u64;
        let mut last_emit = Instant::now();

        loop {
            if control.is_cancelled() {
                drop(dst);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err("__CANCELLED__".to_string());
            }
            if control.is_paused() {
                drop(dst);
                return Err("__PAUSED__".to_string());
            }
            let n = src
                .read(&mut buf)
                .await
                .map_err(|e| format!("Read error: {e}"))?;
            if n == 0 {
                break;
            }
            self.limiter.acquire(n, Some(control)).await?;
            hasher.update(&buf[..n]);
            tokio::io::AsyncWriteExt::write_all(&mut dst, &buf[..n])
                .await
                .map_err(|e| format!("Write error: {e}"))?;
            transferred += n as u64;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                task.transferred_bytes = transferred;
                task.progress = if task.total_bytes > 0 {
                    (transferred as f64 / task.total_bytes as f64 * 100.0).min(100.0)
                } else {
                    100.0
                };
                task.speed_bytes_per_sec = (transferred as f64 / elapsed) as u64;
                task.status_text = format!("İndiriliyor ({}%)", task.progress.round() as u32);
                self.emit_state(task, emitter);
                last_emit = Instant::now();
            }
        }

        tokio::io::AsyncWriteExt::flush(&mut dst)
            .await
            .map_err(|e| format!("Flush error: {e}"))?;
        drop(dst);
        tokio::fs::rename(&part_path, &staging)
            .await
            .map_err(|e| format!("Rename failed: {e}"))?;
        task.integrity_hash = hex::encode(hasher.finalize());

        if task.encrypted_cse {
            let pw = self
                .cse_passwords
                .read()
                .ok()
                .and_then(|m| m.get(&task.id).cloned())
                .ok_or_else(|| "CSE decryption password not available".to_string())?;
            let src_enc = staging.clone();
            let dst_plain = final_dest.to_path_buf();
            tokio::task::spawn_blocking(move || crypto::decrypt_auto_file(&src_enc, &dst_plain, &pw))
                .await
                .map_err(|e| format!("CSE decrypt join error: {e}"))??;
            let _ = tokio::fs::remove_file(&staging).await;
        }
        task.completed_parts = 1;
        Ok(())
    }

    async fn head_remote_object(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
    ) -> Result<HeadObjectInfo, String> {
        let url = build_bucket_url(account, bucket, key, None)?;
        let signed = sign_headers(
            "HEAD",
            &url,
            &[],
            &account.access_key_id,
            &account.secret_access_key,
            non_empty_opt(&account.session_token),
            &account.region,
            EMPTY_PAYLOAD_HASH,
        );
        let resp = self
            .client_for(account)
            .head(url.as_str())
            .headers(to_header_map(&signed)?)
            .send()
            .await
            .map_err(|e| format!("HeadObject failed: {e}"))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("HeadObject HTTP {status}"));
        }
        let content_length = resp
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let accepts_ranges = resp
            .headers()
            .get(reqwest::header::ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|v| !v.eq_ignore_ascii_case("none"))
            .unwrap_or(true);
        Ok(HeadObjectInfo {
            content_length,
            accepts_ranges,
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_single_stream(
        &self,
        task: &mut TransferTask,
        account: &S3Account,
        part_file_path: &Path,
        staging_target: &Path,
        total_size: u64,
        control: &Arc<TaskControl>,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        let url = build_bucket_url(account, &task.bucket_name, &task.object_key, None)?;
        let signed = sign_headers(
            "GET",
            &url,
            &[],
            &account.access_key_id,
            &account.secret_access_key,
            non_empty_opt(&account.session_token),
            &account.region,
            EMPTY_PAYLOAD_HASH,
        );

        let resp = self
            .client_for(account)
            .get(url.as_str())
            .headers(to_header_map(&signed)?)
            .send()
            .await
            .map_err(|e| format!("GetObject failed: {e}"))?;
        let status = resp.status();
        if !status.is_success() {
            let err_body = resp.text().await.unwrap_or_default();
            return Err(format!("GetObject HTTP {status}: {err_body}"));
        }

        let mut dst = tokio::fs::File::create(part_file_path)
            .await
            .map_err(|e| format!("Failed to create download part file: {e}"))?;

        let mut stream = resp.bytes_stream();
        let mut hasher = Sha256::new();
        let mut received = 0u64;
        let mut last_emit = Instant::now();

        while let Some(chunk_res) = stream.next().await {
            if control.is_cancelled() {
                drop(dst);
                let _ = tokio::fs::remove_file(part_file_path).await;
                return Err("__CANCELLED__".to_string());
            }
            if control.is_paused() {
                drop(dst);
                return Err("__PAUSED__".to_string());
            }
            let chunk = chunk_res.map_err(|e| format!("Download stream error: {e}"))?;
            self.limiter.acquire(chunk.len(), Some(control)).await?;
            hasher.update(&chunk);
            tokio::io::AsyncWriteExt::write_all(&mut dst, &chunk)
                .await
                .map_err(|e| format!("Disk write error: {e}"))?;
            received += chunk.len() as u64;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                task.transferred_bytes = received.min(total_size);
                task.progress = if total_size > 0 {
                    (received as f64 / total_size as f64 * 100.0).min(99.9)
                } else {
                    100.0
                };
                task.speed_bytes_per_sec = (received as f64 / elapsed) as u64;
                task.status_text = format!("İndiriliyor ({}%)", task.progress.round() as u32);
                self.emit_state(task, emitter);
                last_emit = Instant::now();
            }
        }

        tokio::io::AsyncWriteExt::flush(&mut dst)
            .await
            .map_err(|e| format!("Flush error: {e}"))?;
        drop(dst);

        tokio::fs::rename(part_file_path, staging_target)
            .await
            .map_err(|e| format!("Failed to finalize downloaded file: {e}"))?;

        if self.get_verify_integrity() {
            task.integrity_hash = hex::encode(hasher.finalize());
        }
        task.completed_parts = 1;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_parallel_ranges(
        &self,
        task: &mut TransferTask,
        account: &S3Account,
        part_file_path: &Path,
        staging_target: &Path,
        total_size: u64,
        part_size: u64,
        part_count: u32,
        control: &Arc<TaskControl>,
        emitter: &Option<TransferEmitter>,
        started_at: Instant,
    ) -> Result<(), String> {
        // Pre-allocate or reuse existing .novas3part file of exact size
        let file_handle = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(part_file_path)
            .map_err(|e| format!("Failed to open .novas3part file: {e}"))?;
        if file_handle
            .metadata()
            .map(|m| m.len() != total_size)
            .unwrap_or(true)
        {
            file_handle
                .set_len(total_size)
                .map_err(|e| format!("Failed to pre-allocate download file: {e}"))?;
        }
        let shared_file = Arc::new(file_handle);

        let existing_parts = self.list_task_parts(&task.id)?;
        let mut completed_map: HashMap<u32, TransferPartRecord> = HashMap::new();
        let mut pre_downloaded = 0u64;
        for part in existing_parts {
            if part.completed {
                pre_downloaded += part.size;
                completed_map.insert(part.part_number, part);
            }
        }

        let total_received = Arc::new(AtomicU64::new(pre_downloaded));
        let completed_count = Arc::new(AtomicU64::new(completed_map.len() as u64));
        task.transferred_bytes = pre_downloaded;
        task.completed_parts = completed_map.len() as u32;
        task.status_text = format!(
            "Paralel Byte-Range indirme ({}/{} parça)...",
            task.completed_parts, part_count
        );
        self.emit_state(task, emitter);

        let sem = Arc::new(Semaphore::new(DEFAULT_CONCURRENCY));
        let mut handles = Vec::new();

        for part_num in 1..=part_count {
            if completed_map.contains_key(&part_num) {
                continue;
            }
            let start = (part_num as u64 - 1) * part_size;
            let len = part_size.min(total_size - start);
            let end = start + len - 1;

            let permit = Arc::clone(&sem)
                .acquire_owned()
                .await
                .map_err(|_| "Semaphore closed".to_string())?;

            if control.is_cancelled() {
                drop(permit);
                return Err("__CANCELLED__".to_string());
            }
            if control.is_paused() {
                drop(permit);
                return Err("__PAUSED__".to_string());
            }

            let client = self.client_for(account).clone();
            let account = account.clone();
            let bucket = task.bucket_name.clone();
            let key = task.object_key.clone();
            let file_ref = Arc::clone(&shared_file);
            let limiter = Arc::clone(&self.limiter);
            let ctrl = Arc::clone(control);
            let db = Arc::clone(&self.db);
            let task_id = task.id.clone();
            let total_received_ref = Arc::clone(&total_received);
            let completed_count_ref = Arc::clone(&completed_count);
            let emitter_ref = emitter.clone();
            let mut snapshot = task.clone();

            handles.push(tokio::spawn(async move {
                let _permit = permit;
                let url = build_bucket_url(&account, &bucket, &key, None)?;
                let range_val = format!("bytes={start}-{end}");
                let extra = vec![("range".to_string(), range_val)];
                let signed = sign_headers(
                    "GET",
                    &url,
                    &extra,
                    &account.access_key_id,
                    &account.secret_access_key,
                    non_empty_opt(&account.session_token),
                    &account.region,
                    EMPTY_PAYLOAD_HASH,
                );

                let resp = client
                    .get(url.as_str())
                    .headers(to_header_map(&signed)?)
                    .send()
                    .await
                    .map_err(|e| format!("Range GET part {part_num} failed: {e}"))?;
                let status = resp.status();
                if status != reqwest::StatusCode::PARTIAL_CONTENT && !status.is_success() {
                    let body = resp.text().await.unwrap_or_default();
                    return Err(format!("Range GET part {part_num} HTTP {status}: {body}"));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .trim()
                    .to_string();

                let mut stream = resp.bytes_stream();
                let mut cursor = start;
                let mut part_written = 0u64;
                let mut crc_val = 0u32;
                let mut last_emit = Instant::now();

                while let Some(chunk_res) = stream.next().await {
                    if ctrl.is_cancelled() {
                        return Err("__CANCELLED__".to_string());
                    }
                    if ctrl.is_paused() {
                        return Err("__PAUSED__".to_string());
                    }
                    let chunk = chunk_res.map_err(|e| format!("Range stream error: {e}"))?;
                    limiter.acquire(chunk.len(), Some(&ctrl)).await?;

                    crc_val = crc32c::crc32c_append(crc_val, &chunk);
                    let write_offset = cursor;
                    let file_clone = Arc::clone(&file_ref);
                    let chunk_len = chunk.len() as u64;
                    tokio::task::spawn_blocking(move || pwrite_all(&file_clone, write_offset, &chunk))
                        .await
                        .map_err(|e| format!("pwrite join error: {e}"))??;

                    cursor += chunk_len;
                    part_written += chunk_len;
                    let now_total = total_received_ref.fetch_add(chunk_len, Ordering::Relaxed) + chunk_len;

                    if last_emit.elapsed() >= Duration::from_millis(180) {
                        let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                        snapshot.transferred_bytes = now_total.min(total_size);
                        snapshot.progress = if total_size > 0 {
                            (now_total as f64 / total_size as f64 * 100.0).min(99.9)
                        } else {
                            100.0
                        };
                        snapshot.speed_bytes_per_sec =
                            (now_total.saturating_sub(pre_downloaded) as f64 / elapsed) as u64;
                        if let Some(ref em) = emitter_ref {
                            em(snapshot.clone());
                        }
                        last_emit = Instant::now();
                    }
                }

                if part_written != len {
                    return Err(format!(
                        "Short read on range part {part_num}: expected {len} bytes, got {part_written}"
                    ));
                }

                let crc_b64 = BASE64.encode(crc_val.to_be_bytes());
                let done_parts = completed_count_ref.fetch_add(1, Ordering::SeqCst) + 1;
                let bytes_now = total_received_ref.load(Ordering::Relaxed).min(total_size);
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                snapshot.completed_parts = done_parts as u32;
                snapshot.transferred_bytes = bytes_now;
                snapshot.progress = if total_size > 0 {
                    (bytes_now as f64 / total_size as f64 * 100.0).min(99.9)
                } else {
                    100.0
                };
                snapshot.speed_bytes_per_sec =
                    (bytes_now.saturating_sub(pre_downloaded) as f64 / elapsed) as u64;
                snapshot.status_text =
                    format!("Paralel Byte-Range indirme ({done_parts}/{part_count} parça)");
                snapshot.updated_at = Utc::now().to_rfc3339();

                if let Ok(conn) = db.lock() {
                    let _ = conn.execute(
                        "INSERT INTO transfer_parts (task_id, part_number, etag, crc32c, size, completed)
                         VALUES (?1, ?2, ?3, ?4, ?5, 1)
                         ON CONFLICT(task_id, part_number) DO UPDATE SET
                            etag = excluded.etag, crc32c = excluded.crc32c, size = excluded.size, completed = 1",
                        params![task_id, part_num as i64, etag, crc_b64, len as i64],
                    );
                    let _ = conn.execute(
                        "UPDATE transfers SET transferred_bytes = ?1, progress = ?2, completed_parts = ?3,
                                speed_bytes_per_sec = ?4, status_text = ?5, updated_at = ?6 WHERE id = ?7",
                        params![
                            snapshot.transferred_bytes as i64,
                            snapshot.progress,
                            snapshot.completed_parts as i64,
                            snapshot.speed_bytes_per_sec as i64,
                            snapshot.status_text,
                            snapshot.updated_at,
                            task_id
                        ],
                    );
                }
                if let Some(ref em) = emitter_ref {
                    em(snapshot);
                }
                Ok::<(), String>(())
            }));
        }

        let mut first_err: Option<String> = None;
        for h in handles {
            match h.await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(format!("Range download join error: {e}"));
                    }
                }
            }
        }

        // Release file handle before rename
        let _ = shared_file.sync_all();
        drop(shared_file);

        if let Some(e) = first_err {
            return Err(e);
        }
        if control.is_cancelled() {
            return Err("__CANCELLED__".to_string());
        }
        if control.is_paused() {
            return Err("__PAUSED__".to_string());
        }

        if self.get_verify_integrity() {
            let (full_sha256, _) = stream_hash_file_slice(part_file_path, 0, total_size).await?;
            task.integrity_hash = full_sha256;
        }

        tokio::fs::rename(part_file_path, staging_target)
            .await
            .map_err(|e| format!("Failed to rename .novas3part to destination: {e}"))?;
        task.completed_parts = part_count;
        Ok(())
    }
}

struct HeadObjectInfo {
    content_length: u64,
    accepts_ranges: bool,
}

/// Parses `<UploadId>...</UploadId>` from an S3 InitiateMultipartUpload XML response.
pub fn parse_initiate_upload_id(xml: &str) -> Result<String, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut in_upload_id = false;
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name_bytes = e.name();
                let local = local_xml_name(name_bytes.as_ref());
                in_upload_id = local.eq_ignore_ascii_case(b"UploadId");
            }
            Ok(Event::Text(e)) if in_upload_id => {
                let id = e
                    .unescape()
                    .map_err(|err| format!("Failed to unescape UploadId XML text: {err}"))?
                    .trim()
                    .to_string();
                if !id.is_empty() {
                    return Ok(id);
                }
            }
            Ok(Event::End(_)) => {
                in_upload_id = false;
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Invalid InitiateMultipartUpload XML: {e}")),
            _ => {}
        }
        buf.clear();
    }

    Err("UploadId not found in InitiateMultipartUpload XML".to_string())
}

/// Builds S3 `CompleteMultipartUpload` XML sorted ascending by `PartNumber`.
pub fn build_complete_multipart_xml(parts: &[(u32, String)]) -> String {
    let mut sorted = parts.to_vec();
    sorted.sort_by_key(|(num, _)| *num);

    let mut xml = String::from("<CompleteMultipartUpload xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">");
    for (part_num, etag) in sorted {
        let escaped_etag = etag
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        xml.push_str("<Part><PartNumber>");
        xml.push_str(&part_num.to_string());
        xml.push_str("</PartNumber><ETag>");
        xml.push_str(&escaped_etag);
        xml.push_str("</ETag></Part>");
    }
    xml.push_str("</CompleteMultipartUpload>");
    xml
}

/// Checks whether an S3 XML response body contains an `<Error>` block.
pub fn check_s3_xml_error(xml: &str) -> Option<String> {
    if !xml.contains("<Error>") && !xml.contains("<Error ") {
        return None;
    }
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut current_tag = String::new();
    let mut code = String::new();
    let mut msg = String::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                current_tag = String::from_utf8_lossy(local_xml_name(e.name().as_ref())).to_string();
            }
            Ok(Event::Text(e)) => {
                if let Ok(t) = e.unescape() {
                    if current_tag == "Code" {
                        code = t.to_string();
                    } else if current_tag == "Message" {
                        msg = t.to_string();
                    }
                }
            }
            Ok(Event::End(_)) => current_tag.clear(),
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if !code.is_empty() || !msg.is_empty() {
        Some(format!("{code}: {msg}"))
    } else {
        None
    }
}

fn local_xml_name(raw: &[u8]) -> &[u8] {
    match raw.iter().rposition(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

async fn initiate_multipart_upload(
    client: &reqwest::Client,
    account: &S3Account,
    bucket: &str,
    key: &str,
) -> Result<String, String> {
    let url = build_bucket_url(account, bucket, key, Some("uploads"))?;
    let signed = sign_headers(
        "POST",
        &url,
        &[],
        &account.access_key_id,
        &account.secret_access_key,
        non_empty_opt(&account.session_token),
        &account.region,
        EMPTY_PAYLOAD_HASH,
    );
    let resp = client
        .post(url.as_str())
        .headers(to_header_map(&signed)?)
        .send()
        .await
        .map_err(|e| format!("InitiateMultipartUpload failed: {e}"))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("InitiateMultipartUpload HTTP {status}: {body}"));
    }
    parse_initiate_upload_id(&body)
}

async fn abort_multipart_upload(
    client: &reqwest::Client,
    account: &S3Account,
    bucket: &str,
    key: &str,
    upload_id: &str,
) -> Result<(), String> {
    let query = format!("uploadId={}", uri_encode(upload_id));
    let url = build_bucket_url(account, bucket, key, Some(&query))?;
    let signed = sign_headers(
        "DELETE",
        &url,
        &[],
        &account.access_key_id,
        &account.secret_access_key,
        non_empty_opt(&account.session_token),
        &account.region,
        EMPTY_PAYLOAD_HASH,
    );
    let resp = client
        .delete(url.as_str())
        .headers(to_header_map(&signed)?)
        .send()
        .await
        .map_err(|e| format!("AbortMultipartUpload failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("AbortMultipartUpload HTTP {}", resp.status()));
    }
    Ok(())
}

/// Streams a byte slice `[offset .. offset + len]` from disk using 64 KiB buffers
/// and returns `(sha256_hex, crc32c_base64)`.
async fn stream_hash_file_slice(
    path: &Path,
    offset: u64,
    len: u64,
) -> Result<(String, String), String> {
    let path_owned = path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut file = std::fs::File::open(&path_owned)
            .map_err(|e| format!("Failed to open file for hashing {}: {e}", path_owned.display()))?;
        std::io::Seek::seek(&mut file, SeekFrom::Start(offset))
            .map_err(|e| format!("Failed to seek file for hashing: {e}"))?;
        let mut hasher = Sha256::new();
        let mut crc = 0u32;
        let mut buf = [0u8; STREAM_BUF_SIZE];
        let mut remaining = len;
        while remaining > 0 {
            let to_read = (remaining as usize).min(buf.len());
            let n = file
                .read(&mut buf[..to_read])
                .map_err(|e| format!("Read error while hashing: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            crc = crc32c::crc32c_append(crc, &buf[..n]);
            remaining -= n as u64;
        }
        Ok((hex::encode(hasher.finalize()), BASE64.encode(crc.to_be_bytes())))
    })
    .await
    .map_err(|e| format!("Hashing task join error: {e}"))?
}

fn pwrite_all(file: &std::fs::File, mut offset: u64, mut data: &[u8]) -> Result<(), String> {
    while !data.is_empty() {
        #[cfg(windows)]
        let written = std::os::windows::fs::FileExt::seek_write(file, data, offset)
            .map_err(|e| format!("Windows seek_write error at {offset}: {e}"))?;
        #[cfg(unix)]
        let written = std::os::unix::fs::FileExt::write_at(file, data, offset)
            .map_err(|e| format!("Unix write_at error at {offset}: {e}"))?;

        if written == 0 {
            return Err("Zero-byte positional write".to_string());
        }
        offset += written as u64;
        data = &data[written..];
    }
    Ok(())
}

fn demo_root_dir() -> PathBuf {
    app_data_dir().join("DemoCloud")
}

fn build_bucket_url(
    account: &S3Account,
    bucket: &str,
    key: &str,
    query: Option<&str>,
) -> Result<url::Url, String> {
    let raw_ep = account.endpoint.trim().trim_end_matches('/');
    let ep = if raw_ep.starts_with("http://") || raw_ep.starts_with("https://") {
        raw_ep.to_string()
    } else {
        format!("https://{raw_ep}")
    };
    let mut url = url::Url::parse(&ep).map_err(|e| format!("Invalid S3 endpoint '{ep}': {e}"))?;

    let clean_bucket = bucket.trim_matches('/');
    let clean_key = key.trim_start_matches('/');
    if account.use_path_style || clean_bucket.is_empty() {
        let mut path = String::new();
        if !clean_bucket.is_empty() {
            path.push('/');
            path.push_str(&crate::sigv4::uri_encode(clean_bucket));
        }
        if !clean_key.is_empty() {
            path.push_str(&uri_encode_path(clean_key));
        }
        if path.is_empty() {
            path.push('/');
        }
        url.set_path(&path);
    } else {
        let host = url
            .host_str()
            .ok_or_else(|| "Endpoint URL missing host".to_string())?
            .to_string();
        let vhost = format!("{clean_bucket}.{host}");
        url.set_host(Some(&vhost))
            .map_err(|e| format!("Failed to set virtual-host '{vhost}': {e}"))?;
        let path = if clean_key.is_empty() {
            "/".to_string()
        } else {
            uri_encode_path(clean_key)
        };
        url.set_path(&path);
    }
    url.set_query(query);
    Ok(url)
}

fn demo_object_path(bucket: &str, key: &str) -> Result<PathBuf, String> {
    let mut path = demo_root_dir().join(sanitize_segment(bucket)?);
    for seg in key.trim_start_matches('/').split('/') {
        if seg.is_empty() {
            continue;
        }
        path.push(sanitize_segment(seg)?);
    }
    Ok(path)
}

fn sanitize_segment(seg: &str) -> Result<&str, String> {
    let p = Path::new(seg);
    let mut comps = p.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(seg),
        _ => Err(format!("Invalid path segment in object key or bucket: {seg}")),
    }
}

fn build_http_client(insecure: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .danger_accept_invalid_certs(insecure)
        .timeout(Duration::from_secs(1800))
        .pool_max_idle_per_host(16)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))
}

fn to_header_map(headers: &[(String, String)]) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (k, v) in headers {
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|e| format!("Invalid header name {k}: {e}"))?;
        let val = HeaderValue::from_str(v)
            .map_err(|e| format!("Invalid header value for {k}: {e}"))?;
        map.insert(name, val);
    }
    Ok(map)
}

fn non_empty_opt(s: &str) -> Option<&str> {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn direction_to_str(d: TransferDirection) -> &'static str {
    match d {
        TransferDirection::Upload => "Upload",
        TransferDirection::Download => "Download",
        TransferDirection::Sync => "Sync",
        TransferDirection::Copy => "Copy",
    }
}

fn str_to_direction(s: &str) -> TransferDirection {
    match s {
        "Upload" => TransferDirection::Upload,
        "Download" => TransferDirection::Download,
        "Sync" => TransferDirection::Sync,
        "Copy" => TransferDirection::Copy,
        _ => TransferDirection::Upload,
    }
}

fn state_to_str(s: TransferState) -> &'static str {
    match s {
        TransferState::Queued => "Queued",
        TransferState::Running => "Running",
        TransferState::Paused => "Paused",
        TransferState::Completed => "Completed",
        TransferState::Failed => "Failed",
        TransferState::Cancelled => "Cancelled",
    }
}

fn str_to_state(s: &str) -> TransferState {
    match s {
        "Queued" => TransferState::Queued,
        "Running" => TransferState::Running,
        "Paused" => TransferState::Paused,
        "Completed" => TransferState::Completed,
        "Failed" => TransferState::Failed,
        "Cancelled" => TransferState::Cancelled,
        _ => TransferState::Queued,
    }
}

fn row_to_transfer_task(r: &rusqlite::Row<'_>) -> rusqlite::Result<TransferTask> {
    let dir_s: String = r.get(6)?;
    let state_s: String = r.get(7)?;
    Ok(TransferTask {
        id: r.get(0)?,
        account_id: r.get(1)?,
        bucket_name: r.get(2)?,
        object_key: r.get(3)?,
        local_path: r.get(4)?,
        file_name: r.get(5)?,
        direction: str_to_direction(&dir_s),
        state: str_to_state(&state_s),
        total_bytes: r.get::<_, i64>(8)?.max(0) as u64,
        transferred_bytes: r.get::<_, i64>(9)?.max(0) as u64,
        progress: r.get(10)?,
        part_count: r.get::<_, i64>(11)?.max(0) as u32,
        completed_parts: r.get::<_, i64>(12)?.max(0) as u32,
        speed_bytes_per_sec: r.get::<_, i64>(13)?.max(0) as u64,
        integrity_hash: r.get(14)?,
        encrypted_cse: r.get::<_, i64>(15)? != 0,
        status_text: r.get(16)?,
        created_at: r.get(17)?,
        updated_at: r.get(18)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_workspace(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("novas3_transfer_test_{name}_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn demo_account() -> S3Account {
        S3Account {
            id: "demo-test".to_string(),
            name: "Demo".to_string(),
            provider: S3ProviderType::DemoDataLake,
            endpoint: "https://s3.datalake.novas3.local".to_string(),
            region: "eu-central-1".to_string(),
            access_key_id: "AKIA_DEMO".to_string(),
            secret_access_key: "SECRET_DEMO".to_string(),
            session_token: String::new(),
            external_buckets: String::new(),
            cloud_front_domain: String::new(),
            use_path_style: true,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        }
    }

    #[test]
    fn sqlite_wal_persistence_reload_and_part_tracking() {
        let dir = temp_workspace("sqlite_wal");
        let db_path = dir.join("transfers.db");
        let src_file = dir.join("sample.bin");
        fs::write(&src_file, vec![42u8; 1024]).unwrap();

        let task_id = {
            let mgr = TransferManager::new_with_db_path(db_path.clone()).unwrap();
            let journal_mode: String = mgr
                .db
                .lock()
                .unwrap()
                .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
                .unwrap();
            assert_eq!(journal_mode.to_lowercase(), "wal");

            let acc = demo_account();
            let task = mgr
                .create_upload_task(&acc, "test-bucket", "folder/sample.bin", &src_file, None)
                .unwrap();
            mgr.update_task_upload_meta(&task.id, Some("upload-xyz-123"), None)
                .unwrap();
            mgr.upsert_part(&task.id, 1, "\"etag-1\"", "crc-1", 512, true)
                .unwrap();
            mgr.upsert_part(&task.id, 2, "\"etag-2\"", "crc-2", 512, false)
                .unwrap();
            mgr.pause_task(&task.id).unwrap();
            task.id
        };

        // Re-open DB from disk in a brand-new TransferManager instance
        let mgr2 = TransferManager::new_with_db_path(db_path).unwrap();
        let tasks = mgr2.list_tasks().unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].id, task_id);
        assert_eq!(tasks[0].state, TransferState::Paused);

        let (_, uid, _, _) = mgr2.get_task_internal(&task_id).unwrap().unwrap();
        assert_eq!(uid.as_deref(), Some("upload-xyz-123"));

        let parts = mgr2.list_task_parts(&task_id).unwrap();
        assert_eq!(parts.len(), 2);
        assert!(parts[0].completed);
        assert!(!parts[1].completed);
        assert_eq!(parts[0].etag, "\"etag-1\"");

        // Cancel & clear_finished
        mgr2.cancel_task(&task_id).unwrap();
        assert_eq!(mgr2.get_task(&task_id).unwrap().unwrap().state, TransferState::Cancelled);
        let cleared = mgr2.clear_finished().unwrap();
        assert_eq!(cleared, 1);
        assert!(mgr2.list_tasks().unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn multipart_xml_parse_and_build_sorted() {
        let init_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Bucket>my-bucket</Bucket>
  <Key>data/file.parquet</Key>
  <UploadId>VXBsb2FkIElEIGZvciA2aWWpbmcncyBteS1tb3ZpZS5tMnRzIHVwbG9hZA</UploadId>
</InitiateMultipartUploadResult>"#;

        let uid = parse_initiate_upload_id(init_xml).unwrap();
        assert_eq!(uid, "VXBsb2FkIElEIGZvciA2aWWpbmcncyBteS1tb3ZpZS5tMnRzIHVwbG9hZA");

        // Out-of-order input parts must be sorted ascending by PartNumber
        let xml = build_complete_multipart_xml(&[
            (3, "\"etag3\"".to_string()),
            (1, "\"etag1\"".to_string()),
            (2, "\"etag2\"".to_string()),
        ]);
        assert!(xml.contains("<Part><PartNumber>1</PartNumber><ETag>\"etag1\"</ETag></Part><Part><PartNumber>2</PartNumber><ETag>\"etag2\"</ETag></Part><Part><PartNumber>3</PartNumber><ETag>\"etag3\"</ETag></Part>"));

        let err_xml = "<Error><Code>NoSuchUpload</Code><Message>The specified upload does not exist.</Message></Error>";
        assert_eq!(
            check_s3_xml_error(err_xml).as_deref(),
            Some("NoSuchUpload: The specified upload does not exist.")
        );
        assert!(check_s3_xml_error("<CompleteMultipartUploadResult/>").is_none());
    }

    #[tokio::test]
    async fn bandwidth_throttler_enforces_rate() {
        let limiter = BandwidthLimiter::new(200); // 200 KiB/s
        assert_eq!(limiter.get_limit_kbps(), 200);
        // Drain initial burst + acquire 128 KiB -> should take noticeable time (>150ms)
        let start = Instant::now();
        for _ in 0..4 {
            limiter.acquire(32 * 1024, None).await.unwrap();
        }
        let elapsed = start.elapsed();
        assert!(
            elapsed >= Duration::from_millis(120),
            "expected throttled transfer to sleep, took {elapsed:?}"
        );

        // Unlimited (0) should return immediately
        limiter.set_limit_kbps(0);
        let fast_start = Instant::now();
        limiter.acquire(1024 * 1024, None).await.unwrap();
        assert!(fast_start.elapsed() < Duration::from_millis(50));
    }

    #[tokio::test]
    async fn demo_datalake_streaming_upload_download_and_cse_roundtrip() {
        let dir = temp_workspace("demo_transfer");
        let db_path = dir.join("transfers.db");
        let mgr = TransferManager::new_with_db_path(db_path).unwrap();
        let acc = demo_account();

        let bucket = format!("unit-test-transfer-{}", uuid::Uuid::new_v4().simple());
        let src_plain = dir.join("payload.bin");
        let data: Vec<u8> = (0..180_000).map(|i| ((i * 19 + 3) % 251) as u8).collect();
        fs::write(&src_plain, &data).unwrap();

        let events = Arc::new(Mutex::new(Vec::<TransferTask>::new()));
        let events_ref = Arc::clone(&events);
        let emitter: TransferEmitter = Arc::new(move |t| {
            if let Ok(mut guard) = events_ref.lock() {
                guard.push(t);
            }
        });

        // Upload with NS3G CSE encryption
        let up_task = mgr
            .upload_file(
                &acc,
                &bucket,
                "secure/payload.bin",
                &src_plain,
                Some("TransferSecret#2026"),
                Some(emitter.clone()),
            )
            .await
            .unwrap();
        assert_eq!(up_task.state, TransferState::Completed);
        assert_eq!(up_task.object_key, "secure/payload.bin.enc");
        assert!(up_task.encrypted_cse);

        // Verify stored object in DemoDataLake starts with NS3G magic
        let demo_stored = demo_object_path(&bucket, "secure/payload.bin.enc").unwrap();
        let stored_header = fs::read(&demo_stored).unwrap();
        assert_eq!(&stored_header[0..4], b"NS3G");

        // Download & auto-decrypt
        let dst_plain = dir.join("downloaded_payload.bin");
        let down_task = mgr
            .download_file(
                &acc,
                &bucket,
                "secure/payload.bin.enc",
                &dst_plain,
                Some("TransferSecret#2026"),
                Some(emitter),
            )
            .await
            .unwrap();
        assert_eq!(down_task.state, TransferState::Completed);
        assert_eq!(fs::read(&dst_plain).unwrap(), data);
        assert!(!events.lock().unwrap().is_empty());

        // Cleanup demo bucket dir
        let _ = fs::remove_dir_all(demo_root_dir().join(&bucket));
        let _ = fs::remove_dir_all(&dir);
    }
}
