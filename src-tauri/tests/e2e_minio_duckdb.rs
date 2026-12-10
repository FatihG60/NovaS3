use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use novas3_lib::crypto;
use novas3_lib::duckdb_engine;
use novas3_lib::models::{
    S3Account, S3BucketConfig, S3ProviderType, S3TagEntry, TransferState,
};
use novas3_lib::s3_client::S3ClientService;
use novas3_lib::sigv4;
use novas3_lib::transfer::{TransferEmitter, TransferManager};

fn live_minio_account() -> S3Account {
    S3Account {
        id: "e2e-live-minio".to_string(),
        name: "Live Local MinIO E2E".to_string(),
        provider: S3ProviderType::MinIO,
        endpoint: "http://127.0.0.1:9000".to_string(),
        region: "us-east-1".to_string(),
        access_key_id: "admin".to_string(),
        secret_access_key: "MinioAdmin2026!".to_string(),
        session_token: String::new(),
        external_buckets: String::new(),
        cloud_front_domain: String::new(),
        use_path_style: true,
        ignore_ssl_errors: false,
        use_transfer_acceleration: false,
        signature_version: 4,
    }
}

fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("open failed: {e}"))?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)
        .map_err(|e| format!("read failed: {e}"))?;
    Ok(sigv4::sha256_hex(&buf))
}

fn write_deterministic_binary_file(path: &Path, size_bytes: usize) -> Result<String, String> {
    let mut file = File::create(path).map_err(|e| format!("create failed: {e}"))?;
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut chunk = vec![0u8; 64 * 1024];
    let mut written = 0usize;

    while written < size_bytes {
        let to_write = (size_bytes - written).min(chunk.len());
        for b in &mut chunk[..to_write] {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            *b = (state >> 24) as u8;
        }
        file.write_all(&chunk[..to_write])
            .map_err(|e| format!("write failed: {e}"))?;
        written += to_write;
    }
    file.flush().map_err(|e| format!("flush failed: {e}"))?;
    sha256_file_hex(path)
}

async fn cleanup_test_bucket(s3: &S3ClientService, account: &S3Account, bucket: &str) {
    if let Ok(versions) = s3.list_object_versions(account, bucket, "").await {
        for v in versions {
            let _ = s3
                .delete_object_version(account, bucket, &v.key, &v.version_id)
                .await;
        }
    }
    if let Ok(objects) = s3.list_all_objects_flat(account, bucket, "").await {
        for obj in objects {
            let _ = s3.delete_object(account, bucket, &obj.key).await;
        }
    }
    let _ = s3.delete_bucket(account, bucket).await;
}

#[tokio::test]
async fn e2e_live_minio_multipart_s3_apis_duckdb_and_ns3g() {
    let s3 = Arc::new(S3ClientService::new());
    let account = live_minio_account();

    // 1. Auto-start / verify MinIO health & telemetry
    let running = s3
        .ensure_local_minio_running(&account)
        .await
        .expect("ensure_local_minio_running failed");
    assert!(running, "Local MinIO on 127.0.0.1:9000 must be running");

    let health_resp = reqwest::get("http://127.0.0.1:9000/minio/health/live")
        .await
        .expect("Failed to probe /minio/health/live");
    assert!(
        health_resp.status().is_success(),
        "MinIO /minio/health/live returned {}",
        health_resp.status()
    );

    let telemetry = s3
        .get_minio_telemetry(&account)
        .await
        .expect("get_minio_telemetry failed");
    assert!(telemetry.online, "MinIO telemetry must report online=true");

    // Prepare isolated temp workspace + unique bucket
    let run_id = uuid::Uuid::new_v4().simple().to_string();
    let short_id = &run_id[..10];
    let test_bucket = format!("novas3-e2e-{short_id}");
    let temp_dir = std::env::temp_dir().join(format!("novas3_e2e_{short_id}"));
    fs::create_dir_all(&temp_dir).expect("Failed to create temp dir");

    s3.create_bucket(&account, &test_bucket)
        .await
        .expect("create_bucket failed");

    let s3_run = Arc::clone(&s3);
    let acc_run = account.clone();
    let bkt_run = test_bucket.clone();
    let dir_run = temp_dir.clone();
    let join_res = tokio::spawn(async move {
        run_e2e_suite(&s3_run, &acc_run, &bkt_run, &dir_run).await
    })
    .await;

    // 6. Always clean up objects, versions, bucket, and temp directory (even if a test assertion panics)
    cleanup_test_bucket(&s3, &account, &test_bucket).await;
    if let Ok(buckets) = s3.list_buckets(&account).await {
        for b in buckets {
            if b.name.starts_with("novas3-e2e-") {
                cleanup_test_bucket(&s3, &account, &b.name).await;
            }
        }
    }
    let _ = fs::remove_dir_all(&temp_dir);

    match join_res {
        Ok(Ok(())) => {}
        Ok(Err(e)) => panic!("E2E suite returned error: {e}"),
        Err(join_err) => panic!("E2E suite panicked: {join_err}"),
    }
}

async fn run_e2e_suite(
    s3: &S3ClientService,
    account: &S3Account,
    bucket: &str,
    temp_dir: &Path,
) -> Result<(), String> {
    let db_path = temp_dir.join("e2e_transfers.db");
    let transfer = TransferManager::new_with_db_path(db_path)?;

    let event_count = Arc::new(AtomicUsize::new(0));
    let event_count_ref = Arc::clone(&event_count);
    let emitter: TransferEmitter = Arc::new(move |_task| {
        event_count_ref.fetch_add(1, Ordering::SeqCst);
    });

    // -------------------------------------------------------------------------
    // 2. >10 MB Multipart Upload + Parallel Byte-Range Download + SHA-256 match
    // -------------------------------------------------------------------------
    let big_src = temp_dir.join("multipart_11mb.bin");
    let big_dst = temp_dir.join("multipart_11mb_downloaded.bin");
    let big_size = 11 * 1024 * 1024 + 137; // > 10 MB (triggers 2 parts with 8 MiB part_size)
    let expected_big_sha = write_deterministic_binary_file(&big_src, big_size)?;

    let upload_task = transfer
        .upload_file(
            account,
            bucket,
            "binary/multipart_11mb.bin",
            &big_src,
            None,
            Some(Arc::clone(&emitter)),
        )
        .await?;
    assert_eq!(upload_task.state, TransferState::Completed);
    assert!(
        upload_task.part_count >= 2,
        "Expected >=2 multipart parts, got {}",
        upload_task.part_count
    );
    assert_eq!(upload_task.completed_parts, upload_task.part_count);
    assert!(event_count.load(Ordering::SeqCst) > 0);

    let upload_parts = transfer.list_task_parts(&upload_task.id)?;
    assert_eq!(upload_parts.len() as u32, upload_task.part_count);
    assert!(upload_parts.iter().all(|p| p.completed && !p.etag.is_empty()));

    let persisted_tasks = transfer.list_tasks()?;
    assert!(persisted_tasks
        .iter()
        .any(|t| t.id == upload_task.id && t.state == TransferState::Completed));

    let download_task = transfer
        .download_file(
            account,
            bucket,
            "binary/multipart_11mb.bin",
            &big_dst,
            None,
            Some(Arc::clone(&emitter)),
        )
        .await?;
    assert_eq!(download_task.state, TransferState::Completed);
    assert!(
        download_task.part_count >= 2,
        "Expected parallel range download >=2 parts, got {}",
        download_task.part_count
    );

    let actual_big_sha = sha256_file_hex(&big_dst)?;
    assert_eq!(
        actual_big_sha, expected_big_sha,
        "Byte-for-byte SHA-256 mismatch after Multipart Upload + Byte-Range Download"
    );

    // -------------------------------------------------------------------------
    // 3. Real S3 Tagging (?tagging), Versioning (?versioning & ?versions),
    //    Bucket Policy (?policy), and ContinuationToken Pagination (7 items / max_keys=3)
    // -------------------------------------------------------------------------
    let policy_json = serde_json::json!({
        "Version": "2012-10-17",
        "Statement": [{
            "Sid": "NovaS3E2EReadPolicy",
            "Effect": "Allow",
            "Principal": { "AWS": ["*"] },
            "Action": ["s3:GetObject"],
            "Resource": [format!("arn:aws:s3:::{bucket}/public/*")]
        }]
    })
    .to_string();

    let bucket_cfg = S3BucketConfig {
        versioning_enabled: true,
        mfa_delete_enabled: false,
        object_lock_enabled: false,
        object_lock_mode: "GOVERNANCE".to_string(),
        object_lock_retention_days: 30,
        static_website_enabled: false,
        index_document: "index.html".to_string(),
        error_document: "error.html".to_string(),
        bucket_policy_json: policy_json,
        cors_xml: String::new(),
        lifecycle_xml: String::new(),
    };
    s3.save_bucket_config(account, bucket, bucket_cfg).await?;

    let fetched_cfg = s3.get_bucket_config(account, bucket).await?;
    assert!(
        fetched_cfg.versioning_enabled,
        "Bucket versioning should be enabled in MinIO"
    );
    assert!(
        fetched_cfg.bucket_policy_json.contains("NovaS3E2EReadPolicy"),
        "Bucket policy JSON should persist in MinIO: {}",
        fetched_cfg.bucket_policy_json
    );

    // Upload two versions of versioned/note.txt
    s3.put_object_bytes(
        account,
        bucket,
        "versioned/note.txt",
        b"version-one-content".to_vec(),
        Some("text/plain"),
    )
    .await?;
    s3.put_object_bytes(
        account,
        bucket,
        "versioned/note.txt",
        b"version-two-updated-content".to_vec(),
        Some("text/plain"),
    )
    .await?;

    let versions = s3
        .list_object_versions(account, bucket, "versioned/note.txt")
        .await?;
    assert!(
        versions.len() >= 2,
        "Expected >=2 object versions, got {}",
        versions.len()
    );
    let older = versions
        .iter()
        .find(|v| !v.is_latest && !v.is_delete_marker)
        .ok_or_else(|| "Expected an older non-latest object version".to_string())?;
    s3.restore_object_version(account, bucket, "versioned/note.txt", &older.version_id)
        .await?;
    let restored_bytes = s3
        .get_object_bytes(account, bucket, "versioned/note.txt", 0)
        .await?;
    assert_eq!(restored_bytes, b"version-one-content");

    // Object Tagging (?tagging)
    let tags = vec![
        S3TagEntry {
            key: "env".to_string(),
            value: "e2e-minio".to_string(),
        },
        S3TagEntry {
            key: "engine".to_string(),
            value: "novas3-v3".to_string(),
        },
    ];
    s3.put_object_tags(account, bucket, "versioned/note.txt", tags)
        .await?;
    let got_tags = s3
        .get_object_tags(account, bucket, "versioned/note.txt")
        .await?;
    assert_eq!(got_tags.len(), 2);
    assert!(got_tags
        .iter()
        .any(|t| t.key == "env" && t.value == "e2e-minio"));
    assert!(got_tags
        .iter()
        .any(|t| t.key == "engine" && t.value == "novas3-v3"));

    // ContinuationToken Pagination: 7 objects with max_keys = 3 -> 3 pages (3, 3, 1)
    for i in 1..=7 {
        let key = format!("paged/item-{i:02}.txt");
        let payload = format!("paged payload #{i}").into_bytes();
        s3.put_object_bytes(account, bucket, &key, payload, Some("text/plain"))
            .await?;
    }

    let page1 = s3
        .list_objects_page(account, bucket, "paged/", None, 3)
        .await?;
    assert_eq!(page1.items.len(), 3);
    assert!(page1.is_truncated);
    let tok1 = page1
        .next_continuation_token
        .clone()
        .ok_or_else(|| "Page 1 missing next_continuation_token".to_string())?;

    let page2 = s3
        .list_objects_page(account, bucket, "paged/", Some(&tok1), 3)
        .await?;
    assert_eq!(page2.items.len(), 3);
    assert!(page2.is_truncated);
    let tok2 = page2
        .next_continuation_token
        .clone()
        .ok_or_else(|| "Page 2 missing next_continuation_token".to_string())?;

    let page3 = s3
        .list_objects_page(account, bucket, "paged/", Some(&tok2), 3)
        .await?;
    assert_eq!(page3.items.len(), 1);
    assert!(!page3.is_truncated);

    let mut all_paged_keys: Vec<String> = page1
        .items
        .into_iter()
        .chain(page2.items)
        .chain(page3.items)
        .map(|o| o.key)
        .collect();
    all_paged_keys.sort();
    all_paged_keys.dedup();
    assert_eq!(all_paged_keys.len(), 7);

    // -------------------------------------------------------------------------
    // 4. Parquet Generation -> Upload to MinIO -> Live DuckDB httpfs SQL Query
    // -------------------------------------------------------------------------
    let parquet_path = temp_dir.join("telemetry_e2e.parquet");
    duckdb_engine::write_sample_telemetry_parquet(&parquet_path)?;
    let parquet_bytes = fs::read(&parquet_path).map_err(|e| format!("read parquet failed: {e}"))?;
    let parquet_preview = duckdb_engine::preview_bytes("telemetry_e2e.parquet", &parquet_bytes);
    assert_eq!(parquet_preview.total_row_estimate, 12);

    s3.put_object_bytes(
        account,
        bucket,
        "lake/telemetry_e2e.parquet",
        parquet_bytes,
        Some("application/vnd.apache.parquet"),
    )
    .await?;

    duckdb_engine::ensure_duckdb_binary().await?;
    let sql = format!(
        "SELECT Region, COUNT(*) AS cnt, SUM(ReadIops) AS total_iops \
         FROM read_parquet('s3://{bucket}/lake/telemetry_e2e.parquet') \
         GROUP BY Region ORDER BY Region ASC"
    );
    let duck_res = duckdb_engine::execute_duckdb_sql(account, &sql, 100).await?;
    assert!(duck_res.used_remote_httpfs, "Expected DuckDB httpfs mode");
    assert_eq!(duck_res.row_count, 4);

    let mut region_map: HashMap<String, (String, String)> = HashMap::new();
    for row in &duck_res.rows {
        region_map.insert(row[0].clone(), (row[1].clone(), row[2].clone()));
    }
    assert_eq!(
        region_map.get("ap-southeast-1"),
        Some(&("2".to_string(), "20000".to_string()))
    );
    assert_eq!(
        region_map.get("eu-central-1"),
        Some(&("4".to_string(), "60000".to_string()))
    );
    assert_eq!(
        region_map.get("eu-south-2"),
        Some(&("3".to_string(), "26000".to_string()))
    );
    assert_eq!(
        region_map.get("us-east-1"),
        Some(&("3".to_string(), "63000".to_string()))
    );

    // -------------------------------------------------------------------------
    // 5. Chunked AES-256-GCM + Argon2id (NS3G) Streaming Encrypt -> MinIO -> Decrypt
    // -------------------------------------------------------------------------
    let cse_src = temp_dir.join("secret_payload.bin");
    let cse_dec = temp_dir.join("secret_payload_decrypted.bin");
    let cse_size = 512 * 1024 + 777; // spans 9 x 64 KiB NS3G chunks
    let expected_cse_sha = write_deterministic_binary_file(&cse_src, cse_size)?;
    let password = "NovaS3!E2E#Argon2idPassword2026";

    let cse_upload = transfer
        .upload_file(
            account,
            bucket,
            "encrypted/secret_payload.bin",
            &cse_src,
            Some(password),
            None,
        )
        .await?;
    assert_eq!(cse_upload.state, TransferState::Completed);
    assert!(cse_upload.encrypted_cse);
    assert_eq!(cse_upload.object_key, "encrypted/secret_payload.bin.enc");

    // Verify stored object on MinIO actually has NS3G magic header
    let raw_remote = s3
        .get_object_bytes(account, bucket, "encrypted/secret_payload.bin.enc", 64)
        .await?;
    assert_eq!(
        crypto::detect_encryption_format(&raw_remote),
        Some("NS3G-v2")
    );

    let cse_download = transfer
        .download_file(
            account,
            bucket,
            "encrypted/secret_payload.bin.enc",
            &cse_dec,
            Some(password),
            None,
        )
        .await?;
    assert_eq!(cse_download.state, TransferState::Completed);
    assert_eq!(sha256_file_hex(&cse_dec)?, expected_cse_sha);

    // Wrong password & tamper detection checks
    let raw_enc_path = temp_dir.join("remote_encrypted_copy.enc");
    let full_remote_enc = s3
        .get_object_bytes(account, bucket, "encrypted/secret_payload.bin.enc", 0)
        .await?;
    fs::write(&raw_enc_path, &full_remote_enc).map_err(|e| format!("write enc failed: {e}"))?;

    let bad_dec_path = temp_dir.join("bad_decrypt.bin");
    let wrong_pw_res = crypto::decrypt_auto_file(&raw_enc_path, &bad_dec_path, "WrongPassword!");
    assert!(wrong_pw_res.is_err(), "Wrong password must fail decryption");

    let tampered_path = temp_dir.join("tampered.enc");
    let mut tampered_bytes = full_remote_enc;
    let mid = tampered_bytes.len() / 2;
    tampered_bytes[mid] ^= 0xFF;
    fs::write(&tampered_path, &tampered_bytes)
        .map_err(|e| format!("write tampered failed: {e}"))?;
    let tamper_res = crypto::decrypt_auto_file(&tampered_path, &bad_dec_path, password);
    assert!(
        tamper_res.is_err(),
        "Tampered ciphertext must fail GCM authentication"
    );

    Ok(())
}
