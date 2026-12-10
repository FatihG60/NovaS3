use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use image::{ImageFormat, Rgba, RgbaImage};
use md5::{Digest as Md5Digest, Md5};
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use url::Url;

use crate::models::{
    BucketAnalytics, ExtensionBreakdown, ListObjectsPage, MinioHealthTelemetry, S3Account,
    S3AclGrant, S3BucketConfig, S3BucketItem, S3MetadataEntry, S3ObjectItem, S3ObjectVersion,
    S3ProviderType, S3TagEntry, StorageClassBreakdown, WireLogEntry,
};
use crate::sigv4::{self, EMPTY_PAYLOAD_HASH};

const MAX_WIRE_LOGS: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct DemoObjectMeta {
    storage_class: Option<String>,
    content_type: Option<String>,
    custom_headers: Vec<S3MetadataEntry>,
    acl: Vec<S3AclGrant>,
    tags: Vec<S3TagEntry>,
}

pub struct S3ClientService {
    std_client: Client,
    insecure_client: Client,
    wire_logs: Arc<RwLock<VecDeque<WireLogEntry>>>,
    minio_started: AtomicBool,
}

impl Default for S3ClientService {
    fn default() -> Self {
        Self::new()
    }
}

impl S3ClientService {
    pub fn new() -> Self {
        let std_client = Client::builder()
            .pool_max_idle_per_host(32)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(1800))
            .build()
            .unwrap_or_else(|_| Client::new());

        let insecure_client = Client::builder()
            .danger_accept_invalid_certs(true)
            .pool_max_idle_per_host(32)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(1800))
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            std_client,
            insecure_client,
            wire_logs: Arc::new(RwLock::new(VecDeque::with_capacity(MAX_WIRE_LOGS))),
            minio_started: AtomicBool::new(false),
        }
    }

    pub fn client_for(&self, account: &S3Account) -> &Client {
        if account.ignore_ssl_errors {
            &self.insecure_client
        } else {
            &self.std_client
        }
    }

    pub fn record_wire_log(&self, method: &str, uri: &str, status: &str, duration_ms: u64) {
        if let Ok(mut guard) = self.wire_logs.write() {
            if guard.len() >= MAX_WIRE_LOGS {
                guard.pop_front();
            }
            guard.push_back(WireLogEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: Utc::now().format("%H:%M:%S%.3f").to_string(),
                method: method.to_string(),
                uri: uri.to_string(),
                status: status.to_string(),
                duration_ms,
            });
        }
    }

    pub fn get_wire_logs(&self) -> Vec<WireLogEntry> {
        self.wire_logs
            .read()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear_wire_logs(&self) {
        if let Ok(mut guard) = self.wire_logs.write() {
            guard.clear();
        }
    }

    /// Ensures the DemoDataLake sample bucket (`analytics-datalake-2026`) is seeded with Parquet, CSV, JSON, MD, and PNG files.
    pub fn ensure_demo_seeded() -> Result<(), String> {
        let bucket_dir = demo_root_dir().join("analytics-datalake-2026");
        if !bucket_dir.exists() {
            fs::create_dir_all(&bucket_dir)
                .map_err(|e| format!("Demo veri klasörü oluşturulamadı: {}", e))?;
        }

        // Seed real ZSTD/Snappy Parquet datasets via duckdb_engine helper
        crate::duckdb_engine::seed_sample_parquets_if_missing(&bucket_dir)?;

        let csv_path = bucket_dir.join("datasets").join("region_costs.csv");
        if !csv_path.exists() {
            if let Some(p) = csv_path.parent() {
                fs::create_dir_all(p).map_err(|e| format!("Demo CSV klasör hatası: {}", e))?;
            }
            let csv_body = "region,storage_class,price_per_gb_usd,availability_sla,latency_ms\n\
eu-central-1,STANDARD,0.0245,99.99,14\n\
eu-central-1,STANDARD_IA,0.0135,99.90,19\n\
eu-central-1,GLACIER_IR,0.0045,99.90,42\n\
us-east-1,STANDARD,0.0230,99.99,11\n\
us-east-1,DEEP_ARCHIVE,0.00099,99.90,43200\n\
ap-southeast-1,INTELLIGENT_TIERING,0.0250,99.90,18\n";
            fs::write(&csv_path, csv_body).map_err(|e| format!("Demo CSV yazılamadı: {}", e))?;
        }

        let json_path = bucket_dir.join("config").join("pipeline_manifest.json");
        if !json_path.exists() {
            if let Some(p) = json_path.parent() {
                fs::create_dir_all(p).map_err(|e| format!("Demo JSON klasör hatası: {}", e))?;
            }
            let json_body = serde_json::json!({
                "pipeline": "novas3-lakehouse-ingest-v3",
                "engine": "duckdb-httpfs",
                "compression": "zstd",
                "partSizeMb": 8,
                "encryption": "NS3G-AES256-GCM-Argon2id",
                "partitions": ["telemetry/", "warehouse/", "datasets/"],
                "retentionDays": 365
            });
            fs::write(
                &json_path,
                serde_json::to_string_pretty(&json_body).unwrap_or_default(),
            )
            .map_err(|e| format!("Demo JSON yazılamadı: {}", e))?;
        }

        let md_path = bucket_dir.join("docs").join("README.md");
        if !md_path.exists() {
            if let Some(p) = md_path.parent() {
                fs::create_dir_all(p).map_err(|e| format!("Demo MD klasör hatası: {}", e))?;
            }
            let md_body = "# NovaS3 v3 Data Lake Sandbox\n\n\
Bu yerel veri gölü kovası (`analytics-datalake-2026`), DuckDB SQL sorguları, Parquet şema incelemesi, \
NS3G istemci tarafı şifreleme ve klasör eşitleme iş akışları için önceden hazırlanmış örnek veri setleri içerir.\n\n\
## Örnek DuckDB Sorgusu\n```sql\n\
SELECT Region, COUNT(*) AS node_count, ROUND(AVG(BandwidthGbps), 2) AS avg_gbps\n\
FROM read_parquet('s3://analytics-datalake-2026/telemetry/cluster_metrics.parquet')\n\
GROUP BY Region\nORDER BY node_count DESC;\n```\n";
            fs::write(&md_path, md_body).map_err(|e| format!("Demo MD yazılamadı: {}", e))?;
        }

        let png_path = bucket_dir.join("assets").join("architecture_badge.png");
        if !png_path.exists() {
            if let Some(p) = png_path.parent() {
                fs::create_dir_all(p).map_err(|e| format!("Demo PNG klasör hatası: {}", e))?;
            }
            let mut img = RgbaImage::new(128, 48);
            for (x, y, pixel) in img.enumerate_pixels_mut() {
                let border = !(2..126).contains(&x) || !(2..46).contains(&y);
                if border {
                    *pixel = Rgba([59, 130, 246, 255]);
                } else {
                    *pixel = Rgba([15, 17, 23, 255]);
                }
            }
            let mut png_bytes = Cursor::new(Vec::new());
            img.write_to(&mut png_bytes, ImageFormat::Png)
                .map_err(|e| format!("Demo PNG oluşturulamadı: {}", e))?;
            fs::write(&png_path, png_bytes.into_inner())
                .map_err(|e| format!("Demo PNG yazılamadı: {}", e))?;
        }

        Ok(())
    }

    /// Probes local MinIO on 127.0.0.1:9000 / localhost:9000; if offline and `D:\MinIO\bin\minio.exe` exists,
    /// launches it detached and waits up to 5 seconds for `/minio/health/live`.
    pub async fn ensure_local_minio_running(&self, account: &S3Account) -> Result<bool, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return Ok(false);
        }
        let Ok(ep_url) = Url::parse(account.endpoint.trim()) else {
            return Ok(false);
        };
        let host = ep_url.host_str().unwrap_or("");
        let port = ep_url.port_or_known_default().unwrap_or(80);
        if !((host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost")) && port == 9000) {
            return Ok(false);
        }

        let health_url = format!(
            "{}://{}:{}/minio/health/live",
            ep_url.scheme(),
            host,
            port
        );
        let client = self.client_for(account);
        if let Ok(resp) = client
            .get(&health_url)
            .timeout(Duration::from_millis(1200))
            .send()
            .await
        {
            if resp.status().is_success() {
                self.minio_started.store(true, Ordering::Relaxed);
                return Ok(true);
            }
        }

        let minio_exe = Path::new(r"D:\MinIO\bin\minio.exe");
        if !minio_exe.exists() {
            return Ok(false);
        }

        let mut args: Vec<String> = vec!["server".to_string()];
        let disks = [
            r"D:\MinIO\pool\disk1",
            r"D:\MinIO\pool\disk2",
            r"D:\MinIO\pool\disk3",
            r"D:\MinIO\pool\disk4",
        ];
        let mut found_pool = false;
        for d in &disks {
            if Path::new(d).exists() {
                found_pool = true;
            }
        }
        if found_pool {
            for d in &disks {
                let _ = fs::create_dir_all(d);
                args.push((*d).to_string());
            }
        } else {
            let fallback = Path::new(r"D:\MinIO\data");
            let _ = fs::create_dir_all(fallback);
            args.push(fallback.to_string_lossy().into_owned());
        }
        args.push("--address".to_string());
        args.push(":9000".to_string());
        args.push("--console-address".to_string());
        args.push(":9001".to_string());

        let root_user = if account.access_key_id.trim().is_empty() {
            "admin"
        } else {
            account.access_key_id.trim()
        };
        let root_pass = if account.secret_access_key.trim().is_empty() {
            "MinioAdmin2026!"
        } else {
            account.secret_access_key.trim()
        };

        let mut cmd = std::process::Command::new(minio_exe);
        cmd.args(&args)
            .env("MINIO_ROOT_USER", root_user)
            .env("MINIO_ROOT_PASSWORD", root_pass)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
        }

        cmd.spawn()
            .map_err(|e| format!("Yerel MinIO başlatılamadı ({:?}): {}", minio_exe, e))?;

        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if let Ok(resp) = client
                .get(&health_url)
                .timeout(Duration::from_millis(800))
                .send()
                .await
            {
                if resp.status().is_success() {
                    self.minio_started.store(true, Ordering::Relaxed);
                    return Ok(true);
                }
            }
        }

        Ok(false)
    }

    pub async fn get_minio_telemetry(
        &self,
        account: &S3Account,
    ) -> Result<MinioHealthTelemetry, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let buckets = self.list_buckets(account).await.unwrap_or_default();
            return Ok(MinioHealthTelemetry {
                online: false,
                engine_name: "DemoDataLake Virtual S3".to_string(),
                release_tag: "novas3-sim-v3".to_string(),
                go_version: "rust-tokio".to_string(),
                num_goroutines: 0,
                erasure_set_drive_count: 1,
                standard_sc_data_drives: 1,
                standard_sc_parity: 0,
                kms_enabled: false,
                auto_encryption_enabled: false,
                free_disk_space_bytes: 0,
                total_disk_space_bytes: 0,
                used_disk_space_bytes: buckets.iter().map(|b| b.total_size).sum(),
                bucket_count: buckets.len(),
            });
        }

        let _ = self.ensure_local_minio_running(account).await;
        let ep_base = account.endpoint.trim().trim_end_matches('/');
        let client = self.client_for(account);

        let mut online = false;
        let mut release_tag = String::new();

        let live_url = format!("{}/minio/health/live", ep_base);
        if let Ok(resp) = client
            .get(&live_url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            online = resp.status().is_success();
            if let Some(srv) = resp.headers().get("server").and_then(|v| v.to_str().ok()) {
                release_tag = srv.to_string();
            }
        }

        let mut free_bytes: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut drives_online: u32 = 0;
        let mut goroutines: u64 = 0;
        let mut go_version = String::new();
        let mut kms_enabled = false;
        let mut auto_encryption_enabled = false;
        let mut standard_sc_parity: u32 = 2;

        // Probe enterprise/cluster health JSON gracefully
        let ent_url = format!("{}/minio/health/enterprise", ep_base);
        if let Ok(resp) = client
            .get(&ent_url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(val) = resp.json::<serde_json::Value>().await {
                    if let Some(g) = val.pointer("/runtime/goroutines").and_then(|v| v.as_u64()) {
                        goroutines = g;
                    }
                    if let Some(gv) = val.pointer("/runtime/goVersion").and_then(|v| v.as_str()) {
                        go_version = gv.to_string();
                    }
                    if let Some(k) = val.pointer("/kms/enabled").and_then(|v| v.as_bool()) {
                        kms_enabled = k;
                    }
                    if let Some(ae) = val.pointer("/kms/autoEncryption").and_then(|v| v.as_bool()) {
                        auto_encryption_enabled = ae;
                    }
                }
            }
        }

        // Probe Prometheus cluster metrics gracefully
        let metrics_url = format!("{}/minio/v2/metrics/cluster", ep_base);
        if let Ok(resp) = client
            .get(&metrics_url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(body) = resp.text().await {
                    for line in body.lines() {
                        let trimmed = line.trim();
                        if trimmed.is_empty() || trimmed.starts_with('#') {
                            continue;
                        }
                        if let Some(val) = parse_prom_metric(trimmed, "minio_cluster_capacity_raw_free_bytes") {
                            free_bytes = val as u64;
                        } else if let Some(val) = parse_prom_metric(trimmed, "minio_cluster_capacity_raw_total_bytes") {
                            total_bytes = val as u64;
                        } else if let Some(val) = parse_prom_metric(trimmed, "minio_cluster_drive_online_total") {
                            drives_online = val as u32;
                        } else if let Some(val) = parse_prom_metric(trimmed, "go_goroutines") {
                            goroutines = val as u64;
                        } else if trimmed.starts_with("minio_software_version_info{") {
                            if let Some(ver) = extract_prom_label(trimmed, "version") {
                                release_tag = ver;
                            }
                            if let Some(gv) = extract_prom_label(trimmed, "go_version") {
                                go_version = gv;
                            }
                        }
                    }
                }
            }
        }

        if drives_online == 0 && online && account.provider == S3ProviderType::MinIO {
            let pool_count = [
                r"D:\MinIO\pool\disk1",
                r"D:\MinIO\pool\disk2",
                r"D:\MinIO\pool\disk3",
                r"D:\MinIO\pool\disk4",
            ]
            .iter()
            .filter(|p| Path::new(p).exists())
            .count() as u32;
            drives_online = if pool_count > 0 { pool_count } else { 1 };
        }
        if drives_online < 4 {
            standard_sc_parity = if drives_online >= 2 { 1 } else { 0 };
        }
        let standard_sc_data_drives = drives_online.saturating_sub(standard_sc_parity);

        let buckets = self.list_buckets(account).await.unwrap_or_default();
        let used_bytes = total_bytes.saturating_sub(free_bytes);

        Ok(MinioHealthTelemetry {
            online,
            engine_name: format!("{} ({})", account.provider.badge(), ep_base),
            release_tag: if release_tag.is_empty() {
                "MinIO".to_string()
            } else {
                release_tag
            },
            go_version,
            num_goroutines: goroutines,
            erasure_set_drive_count: drives_online,
            standard_sc_data_drives,
            standard_sc_parity,
            kms_enabled,
            auto_encryption_enabled,
            free_disk_space_bytes: free_bytes,
            total_disk_space_bytes: total_bytes,
            used_disk_space_bytes: used_bytes,
            bucket_count: buckets.len(),
        })
    }

    pub async fn fetch_prometheus_metrics(&self, account: &S3Account) -> Result<String, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let buckets = self.list_buckets(account).await?;
            let total_objects: usize = buckets.iter().map(|b| b.object_count).sum();
            let total_bytes: u64 = buckets.iter().map(|b| b.total_size).sum();
            return Ok(format!(
                "# HELP novas3_demo_buckets_total Number of simulated buckets\n\
# TYPE novas3_demo_buckets_total gauge\n\
novas3_demo_buckets_total {}\n\
# HELP novas3_demo_objects_total Number of simulated objects\n\
# TYPE novas3_demo_objects_total gauge\n\
novas3_demo_objects_total {}\n\
# HELP novas3_demo_used_bytes Total bytes in DemoDataLake\n\
# TYPE novas3_demo_used_bytes gauge\n\
novas3_demo_used_bytes {}\n",
                buckets.len(),
                total_objects,
                total_bytes
            ));
        }

        let ep_base = account.endpoint.trim().trim_end_matches('/');
        let url = format!("{}/minio/v2/metrics/cluster", ep_base);
        let t0 = Instant::now();
        let resp = self
            .client_for(account)
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|e| format!("Prometheus metrik hatası: {}", e))?;
        let status = resp.status();
        self.record_wire_log(
            "GET",
            &url,
            &format!("{} {}", status.as_u16(), status.canonical_reason().unwrap_or("")),
            t0.elapsed().as_millis() as u64,
        );
        let text = resp
            .text()
            .await
            .map_err(|e| format!("Metrik yanıtı okunamadı: {}", e))?;
        if !status.is_success() {
            return Err(format!("Prometheus HTTP {}: {}", status, text));
        }
        Ok(text)
    }

    async fn send_signed(
        &self,
        account: &S3Account,
        method: Method,
        url: &Url,
        extra_headers: &[(String, String)],
        body: Vec<u8>,
        payload_hash: &str,
    ) -> Result<reqwest::Response, String> {
        let session_tok = if account.session_token.trim().is_empty() {
            None
        } else {
            Some(account.session_token.trim())
        };
        let signed = sigv4::sign_headers(
            method.as_str(),
            url,
            extra_headers,
            &account.access_key_id,
            &account.secret_access_key,
            session_tok,
            &account.region,
            payload_hash,
        );

        let mut header_map = HeaderMap::new();
        for (k, v) in signed {
            // reqwest sets Host/:authority automatically from Url (avoids HTTP/2 host header rejection)
            if k.eq_ignore_ascii_case("host") {
                continue;
            }
            if let (Ok(hn), Ok(hv)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(&v),
            ) {
                header_map.insert(hn, hv);
            }
        }

        let t0 = Instant::now();
        let resp = self
            .client_for(account)
            .request(method.clone(), url.clone())
            .headers(header_map)
            .body(body)
            .send()
            .await
            .map_err(|e| {
                self.record_wire_log(
                    method.as_str(),
                    url.as_str(),
                    "ERR",
                    t0.elapsed().as_millis() as u64,
                );
                format!("S3 HTTP isteği başarısız ({}): {}", url, e)
            })?;

        let status = resp.status();
        self.record_wire_log(
            method.as_str(),
            url.as_str(),
            &format!("{} {}", status.as_u16(), status.canonical_reason().unwrap_or("")),
            t0.elapsed().as_millis() as u64,
        );
        Ok(resp)
    }

    pub async fn list_buckets(&self, account: &S3Account) -> Result<Vec<S3BucketItem>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            Self::ensure_demo_seeded()?;
            let root = demo_root_dir();
            let mut buckets = Vec::new();
            if let Ok(entries) = fs::read_dir(&root) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_dir() {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if name.starts_with('.') {
                        continue;
                    }
                    let (count, size) = walk_dir_stats(&path);
                    let cfg = load_demo_bucket_config(&name);
                    buckets.push(S3BucketItem {
                        name,
                        creation_date: Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
                        region: account.region.clone(),
                        object_count: count,
                        total_size: size,
                        is_external: false,
                        versioning_enabled: cfg.versioning_enabled,
                    });
                }
            }
            buckets.sort_by(|a, b| a.name.cmp(&b.name));
            append_external_buckets(&mut buckets, account);
            return Ok(buckets);
        }

        let _ = self.ensure_local_minio_running(account).await;
        let url = build_bucket_url(account, "", "", None)?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("Kova listesi okunamadı: {}", e))?;
        if !status.is_success() {
            return Err(format_s3_error("ListBuckets", status, &text));
        }

        let mut buckets = parse_list_buckets_xml(&text, &account.region)?;
        append_external_buckets(&mut buckets, account);
        Ok(buckets)
    }

    pub async fn create_bucket(&self, account: &S3Account, bucket: &str) -> Result<(), String> {
        let bucket = bucket.trim();
        if bucket.is_empty() {
            return Err("Kova adı boş olamaz".to_string());
        }
        if account.provider == S3ProviderType::DemoDataLake {
            let dir = demo_root_dir().join(bucket);
            fs::create_dir_all(&dir).map_err(|e| format!("Demo kova oluşturulamadı: {}", e))?;
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, "", None)?;
        let region = account.region.trim();
        let body = if !region.is_empty()
            && region != "us-east-1"
            && account.provider != S3ProviderType::CloudflareR2
        {
            format!(
                "<CreateBucketConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><LocationConstraint>{}</LocationConstraint></CreateBucketConfiguration>",
                xml_escape(region)
            )
            .into_bytes()
        } else {
            Vec::new()
        };
        let payload_hash = if body.is_empty() {
            EMPTY_PAYLOAD_HASH.to_string()
        } else {
            sigv4::sha256_hex(&body)
        };
        let resp = self
            .send_signed(account, Method::PUT, &url, &[], body, &payload_hash)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("CreateBucket", status, &text));
        }
        Ok(())
    }

    pub async fn delete_bucket(&self, account: &S3Account, bucket: &str) -> Result<(), String> {
        let bucket = bucket.trim();
        if account.provider == S3ProviderType::DemoDataLake {
            let dir = demo_root_dir().join(bucket);
            if dir.exists() {
                fs::remove_dir_all(&dir)
                    .map_err(|e| format!("Demo kova silinemedi: {}", e))?;
            }
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, "", None)?;
        let resp = self
            .send_signed(account, Method::DELETE, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("DeleteBucket", status, &text));
        }
        Ok(())
    }

    pub async fn list_objects_page(
        &self,
        account: &S3Account,
        bucket: &str,
        prefix: &str,
        continuation_token: Option<&str>,
        max_keys: u32,
    ) -> Result<ListObjectsPage, String> {
        let max_keys = max_keys.clamp(1, 1000);
        if account.provider == S3ProviderType::DemoDataLake {
            Self::ensure_demo_seeded()?;
            return list_demo_objects_page(bucket, prefix, continuation_token, max_keys, true);
        }

        let mut query_parts = vec![
            "list-type=2".to_string(),
            format!("delimiter={}", sigv4::uri_encode("/")),
            format!("max-keys={}", max_keys),
            format!("prefix={}", sigv4::uri_encode(prefix)),
        ];
        if let Some(tok) = continuation_token {
            if !tok.is_empty() {
                query_parts.push(format!("continuation-token={}", sigv4::uri_encode(tok)));
            }
        }
        let query = query_parts.join("&");
        let url = build_bucket_url(account, bucket, "", Some(&query))?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| format!("Nesne listesi okunamadı: {}", e))?;
        if !status.is_success() {
            return Err(format_s3_error("ListObjectsV2", status, &text));
        }
        parse_list_objects_v2_xml(&text, prefix)
    }

    /// Lists all objects recursively under `prefix` across all ContinuationToken pages (no delimiter).
    pub async fn list_all_objects_flat(
        &self,
        account: &S3Account,
        bucket: &str,
        prefix: &str,
    ) -> Result<Vec<S3ObjectItem>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            Self::ensure_demo_seeded()?;
            let mut all = Vec::new();
            let mut token: Option<String> = None;
            loop {
                let page = list_demo_objects_page(bucket, prefix, token.as_deref(), 1000, false)?;
                all.extend(page.items);
                if !page.is_truncated || page.next_continuation_token.is_none() {
                    break;
                }
                token = page.next_continuation_token;
            }
            return Ok(all);
        }

        let mut all = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let mut query_parts = vec![
                "list-type=2".to_string(),
                "max-keys=1000".to_string(),
                format!("prefix={}", sigv4::uri_encode(prefix)),
            ];
            if let Some(tok) = &token {
                query_parts.push(format!("continuation-token={}", sigv4::uri_encode(tok)));
            }
            let query = query_parts.join("&");
            let url = build_bucket_url(account, bucket, "", Some(&query))?;
            let resp = self
                .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
                .await?;
            let status = resp.status();
            let text = resp
                .text()
                .await
                .map_err(|e| format!("Nesne listesi okunamadı: {}", e))?;
            if !status.is_success() {
                return Err(format_s3_error("ListObjectsV2", status, &text));
            }
            let page = parse_list_objects_v2_xml(&text, prefix)?;
            all.extend(page.items.into_iter().filter(|i| !i.is_folder));
            if !page.is_truncated || page.next_continuation_token.is_none() {
                break;
            }
            token = page.next_continuation_token;
        }
        Ok(all)
    }

    pub async fn create_folder(
        &self,
        account: &S3Account,
        bucket: &str,
        folder_key: &str,
    ) -> Result<(), String> {
        let mut key = folder_key.trim_start_matches('/').to_string();
        if !key.ends_with('/') {
            key.push('/');
        }
        if account.provider == S3ProviderType::DemoDataLake {
            let target = demo_object_path(bucket, &key)?;
            fs::create_dir_all(&target)
                .map_err(|e| format!("Demo klasör oluşturulamadı: {}", e))?;
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, &key, None)?;
        let resp = self
            .send_signed(account, Method::PUT, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("CreateFolder", status, &text));
        }
        Ok(())
    }

    pub async fn delete_object(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let target = demo_object_path(bucket, key)?;
            if target.is_dir() {
                fs::remove_dir_all(&target)
                    .map_err(|e| format!("Demo klasör silinemedi: {}", e))?;
            } else if target.exists() {
                fs::remove_file(&target)
                    .map_err(|e| format!("Demo nesne silinemedi: {}", e))?;
            }
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, key, None)?;
        let resp = self
            .send_signed(account, Method::DELETE, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("DeleteObject", status, &text));
        }
        Ok(())
    }

    pub async fn head_object_metadata(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
    ) -> Result<Vec<S3MetadataEntry>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let path = demo_object_path(bucket, key)?;
            let meta = fs::metadata(&path)
                .map_err(|e| format!("Demo nesne bulunamadı ({}): {}", key, e))?;
            let sidecar = load_demo_object_meta(bucket, key);
            let mut entries = vec![
                S3MetadataEntry {
                    key: "Content-Type".to_string(),
                    value: sidecar
                        .content_type
                        .unwrap_or_else(|| guess_content_type(key).to_string()),
                    category: "System".to_string(),
                },
                S3MetadataEntry {
                    key: "Content-Length".to_string(),
                    value: meta.len().to_string(),
                    category: "System".to_string(),
                },
                S3MetadataEntry {
                    key: "x-amz-storage-class".to_string(),
                    value: sidecar
                        .storage_class
                        .unwrap_or_else(|| "STANDARD".to_string()),
                    category: "System".to_string(),
                },
            ];
            entries.extend(sidecar.custom_headers);
            return Ok(entries);
        }

        let url = build_bucket_url(account, bucket, key, None)?;
        let resp = self
            .send_signed(account, Method::HEAD, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("HeadObject HTTP {}", status));
        }

        let mut entries = Vec::new();
        for (name, val) in resp.headers() {
            let key_str = name.as_str();
            let val_str = val.to_str().unwrap_or("").to_string();
            let lower = key_str.to_ascii_lowercase();
            let category = if lower.starts_with("x-amz-meta-") {
                "User Metadata"
            } else {
                "System"
            };
            if matches!(
                lower.as_str(),
                "content-type"
                    | "content-length"
                    | "etag"
                    | "last-modified"
                    | "cache-control"
                    | "content-disposition"
                    | "content-encoding"
                    | "x-amz-storage-class"
                    | "x-amz-server-side-encryption"
                    | "x-amz-version-id"
            ) || lower.starts_with("x-amz-meta-")
            {
                entries.push(S3MetadataEntry {
                    key: key_str.to_string(),
                    value: val_str,
                    category: category.to_string(),
                });
            }
        }
        Ok(entries)
    }

    pub async fn update_object_metadata(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        entries: Vec<S3MetadataEntry>,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let mut sidecar = load_demo_object_meta(bucket, key);
            sidecar.custom_headers.clear();
            for e in entries {
                let lower = e.key.trim().to_ascii_lowercase();
                if lower == "content-type" {
                    sidecar.content_type = Some(e.value);
                } else if lower == "x-amz-storage-class" {
                    sidecar.storage_class = Some(e.value);
                } else if lower.starts_with("x-amz-meta-") || lower == "cache-control" || lower == "content-disposition" {
                    sidecar.custom_headers.push(e);
                }
            }
            save_demo_object_meta(bucket, key, &sidecar)?;
            return Ok(());
        }

        let copy_source = format!(
            "/{}{}",
            sigv4::uri_encode(bucket.trim()),
            sigv4::uri_encode_path(key.trim_start_matches('/'))
        );
        let mut headers: Vec<(String, String)> = vec![
            ("x-amz-copy-source".to_string(), copy_source),
            ("x-amz-metadata-directive".to_string(), "REPLACE".to_string()),
        ];

        for e in entries {
            let k = e.key.trim().to_ascii_lowercase();
            if matches!(
                k.as_str(),
                "content-type"
                    | "cache-control"
                    | "content-disposition"
                    | "content-encoding"
                    | "x-amz-storage-class"
            ) || k.starts_with("x-amz-meta-")
            {
                headers.push((k, e.value));
            }
        }

        let url = build_bucket_url(account, bucket, key, None)?;
        let resp = self
            .send_signed(account, Method::PUT, &url, &headers, Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("UpdateObjectMetadata", status, &text));
        }
        Ok(())
    }

    pub async fn change_storage_class(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        storage_class: &str,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let mut sidecar = load_demo_object_meta(bucket, key);
            sidecar.storage_class = Some(storage_class.to_string());
            save_demo_object_meta(bucket, key, &sidecar)?;
            return Ok(());
        }

        let copy_source = format!(
            "/{}{}",
            sigv4::uri_encode(bucket.trim()),
            sigv4::uri_encode_path(key.trim_start_matches('/'))
        );
        let headers = vec![
            ("x-amz-copy-source".to_string(), copy_source),
            ("x-amz-storage-class".to_string(), storage_class.to_string()),
            ("x-amz-metadata-directive".to_string(), "COPY".to_string()),
        ];
        let url = build_bucket_url(account, bucket, key, None)?;
        let resp = self
            .send_signed(account, Method::PUT, &url, &headers, Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("ChangeStorageClass", status, &text));
        }
        Ok(())
    }

    pub async fn get_object_bytes(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        max_bytes: usize,
    ) -> Result<Vec<u8>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let path = demo_object_path(bucket, key)?;
            let bytes = fs::read(&path)
                .map_err(|e| format!("Demo nesne okunamadı ({}): {}", key, e))?;
            if max_bytes > 0 && bytes.len() > max_bytes {
                return Ok(bytes[..max_bytes].to_vec());
            }
            return Ok(bytes);
        }

        let url = build_bucket_url(account, bucket, key, None)?;
        let extra = if max_bytes > 0 {
            vec![("range".to_string(), format!("bytes=0-{}", max_bytes - 1))]
        } else {
            Vec::new()
        };
        let resp = self
            .send_signed(account, Method::GET, &url, &extra, Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE {
            return Ok(Vec::new());
        }
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("GetObject", status, &text));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Nesne içeriği okunamadı: {}", e))?;
        Ok(bytes.to_vec())
    }

    pub async fn put_object_bytes(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        bytes: Vec<u8>,
        content_type: Option<&str>,
    ) -> Result<(), String> {
        let ct = content_type
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| guess_content_type(key));

        if account.provider == S3ProviderType::DemoDataLake {
            let path = demo_object_path(bucket, key)?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Demo alt klasör oluşturulamadı: {}", e))?;
            }
            fs::write(&path, &bytes).map_err(|e| format!("Demo nesne yazılamadı: {}", e))?;
            let mut sidecar = load_demo_object_meta(bucket, key);
            sidecar.content_type = Some(ct.to_string());
            let _ = save_demo_object_meta(bucket, key, &sidecar);
            return Ok(());
        }

        let payload_hash = sigv4::sha256_hex(&bytes);
        let url = build_bucket_url(account, bucket, key, None)?;
        let extra = vec![("content-type".to_string(), ct.to_string())];
        let resp = self
            .send_signed(account, Method::PUT, &url, &extra, bytes, &payload_hash)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("PutObject", status, &text));
        }
        Ok(())
    }

    pub async fn get_object_acl(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
    ) -> Result<Vec<S3AclGrant>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let sidecar = load_demo_object_meta(bucket, key);
            if sidecar.acl.is_empty() {
                return Ok(default_private_acl());
            }
            return Ok(sidecar.acl);
        }

        let url = build_bucket_url(account, bucket, key, Some("acl"))?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_s3_error("GetObjectAcl", status, &text));
        }
        parse_acl_xml(&text)
    }

    pub async fn put_object_acl(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        canned_acl: &str,
        grants: Vec<S3AclGrant>,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let mut sidecar = load_demo_object_meta(bucket, key);
            sidecar.acl = if canned_acl.eq_ignore_ascii_case("public-read") {
                vec![
                    S3AclGrant {
                        grantee: "Owner".to_string(),
                        grantee_type: "CanonicalUser".to_string(),
                        description: "Bucket/Object Owner".to_string(),
                        read: true,
                        write: true,
                        read_acp: true,
                        write_acp: true,
                        full_control: true,
                    },
                    S3AclGrant {
                        grantee: "AllUsers".to_string(),
                        grantee_type: "Group".to_string(),
                        description: "http://acs.amazonaws.com/groups/global/AllUsers".to_string(),
                        read: true,
                        write: false,
                        read_acp: false,
                        write_acp: false,
                        full_control: false,
                    },
                ]
            } else if !grants.is_empty() {
                grants
            } else {
                default_private_acl()
            };
            save_demo_object_meta(bucket, key, &sidecar)?;
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, key, Some("acl"))?;
        let canned = canned_acl.trim();
        if matches!(
            canned,
            "private" | "public-read" | "public-read-write" | "authenticated-read"
        ) {
            let extra = vec![("x-amz-acl".to_string(), canned.to_string())];
            let resp = self
                .send_signed(account, Method::PUT, &url, &extra, Vec::new(), EMPTY_PAYLOAD_HASH)
                .await?;
            let status = resp.status();
            if !status.is_success() {
                let text = resp.text().await.unwrap_or_default();
                return Err(format_s3_error("PutObjectAcl", status, &text));
            }
            return Ok(());
        }

        let xml_body = build_acl_xml(&grants).into_bytes();
        let payload_hash = sigv4::sha256_hex(&xml_body);
        let extra = vec![("content-type".to_string(), "application/xml".to_string())];
        let resp = self
            .send_signed(account, Method::PUT, &url, &extra, xml_body, &payload_hash)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("PutObjectAcl", status, &text));
        }
        Ok(())
    }

    pub async fn list_object_versions(
        &self,
        account: &S3Account,
        bucket: &str,
        prefix: &str,
    ) -> Result<Vec<S3ObjectVersion>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let path = demo_object_path(bucket, prefix)?;
            if path.is_file() {
                let meta = fs::metadata(&path).map_err(|e| format!("Demo dosya hatası: {}", e))?;
                return Ok(vec![S3ObjectVersion {
                    version_id: "null".to_string(),
                    key: prefix.to_string(),
                    is_latest: true,
                    is_delete_marker: false,
                    size: meta.len(),
                    last_modified: format_system_time(meta.modified().ok()),
                    etag: md5_file_hex(&path).unwrap_or_default(),
                    storage_class: "STANDARD".to_string(),
                }]);
            }
            return Ok(Vec::new());
        }

        let query = if prefix.trim().is_empty() {
            "versions".to_string()
        } else {
            format!("versions&prefix={}", sigv4::uri_encode(prefix))
        };
        let url = build_bucket_url(account, bucket, "", Some(&query))?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format_s3_error("ListObjectVersions", status, &text));
        }
        parse_object_versions_xml(&text)
    }

    pub async fn restore_object_version(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        version_id: &str,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return Ok(());
        }
        let copy_source = format!(
            "/{}{}?versionId={}",
            sigv4::uri_encode(bucket.trim()),
            sigv4::uri_encode_path(key.trim_start_matches('/')),
            sigv4::uri_encode(version_id.trim())
        );
        let extra = vec![("x-amz-copy-source".to_string(), copy_source)];
        let url = build_bucket_url(account, bucket, key, None)?;
        let resp = self
            .send_signed(account, Method::PUT, &url, &extra, Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("RestoreObjectVersion", status, &text));
        }
        Ok(())
    }

    pub async fn delete_object_version(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        version_id: &str,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return self.delete_object(account, bucket, key).await;
        }
        let query = format!("versionId={}", sigv4::uri_encode(version_id.trim()));
        let url = build_bucket_url(account, bucket, key, Some(&query))?;
        let resp = self
            .send_signed(account, Method::DELETE, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("DeleteObjectVersion", status, &text));
        }
        Ok(())
    }

    pub async fn get_object_tags(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
    ) -> Result<Vec<S3TagEntry>, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return Ok(load_demo_object_meta(bucket, key).tags);
        }

        let url = build_bucket_url(account, bucket, key, Some("tagging"))?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if status == StatusCode::NOT_FOUND && text.contains("NoSuchTagSet") {
            return Ok(Vec::new());
        }
        if !status.is_success() {
            return Err(format_s3_error("GetObjectTagging", status, &text));
        }
        parse_tagging_xml(&text)
    }

    pub async fn put_object_tags(
        &self,
        account: &S3Account,
        bucket: &str,
        key: &str,
        tags: Vec<S3TagEntry>,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            let mut sidecar = load_demo_object_meta(bucket, key);
            sidecar.tags = tags;
            save_demo_object_meta(bucket, key, &sidecar)?;
            return Ok(());
        }

        let url = build_bucket_url(account, bucket, key, Some("tagging"))?;
        if tags.is_empty() {
            let resp = self
                .send_signed(account, Method::DELETE, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
                .await?;
            let status = resp.status();
            if !status.is_success() && status != StatusCode::NOT_FOUND {
                let text = resp.text().await.unwrap_or_default();
                return Err(format_s3_error("DeleteObjectTagging", status, &text));
            }
            return Ok(());
        }

        let xml_body = build_tagging_xml(&tags).into_bytes();
        let content_md5 = BASE64.encode(Md5::digest(&xml_body));
        let payload_hash = sigv4::sha256_hex(&xml_body);
        let extra = vec![
            ("content-type".to_string(), "application/xml".to_string()),
            ("content-md5".to_string(), content_md5),
        ];
        let resp = self
            .send_signed(account, Method::PUT, &url, &extra, xml_body, &payload_hash)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error("PutObjectTagging", status, &text));
        }
        Ok(())
    }

    pub async fn get_bucket_config(
        &self,
        account: &S3Account,
        bucket: &str,
    ) -> Result<S3BucketConfig, String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return Ok(load_demo_bucket_config(bucket));
        }

        let mut cfg = S3BucketConfig {
            versioning_enabled: false,
            mfa_delete_enabled: false,
            object_lock_enabled: false,
            object_lock_mode: String::new(),
            object_lock_retention_days: 0,
            static_website_enabled: false,
            index_document: "index.html".to_string(),
            error_document: "error.html".to_string(),
            bucket_policy_json: String::new(),
            cors_xml: String::new(),
            lifecycle_xml: String::new(),
        };

        // ?versioning
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "versioning").await? {
            cfg.versioning_enabled = body.contains("<Status>Enabled</Status>");
            cfg.mfa_delete_enabled = body.contains("<MfaDelete>Enabled</MfaDelete>");
        }

        // ?policy
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "policy").await? {
            cfg.bucket_policy_json = body;
        }

        // ?cors
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "cors").await? {
            cfg.cors_xml = body;
        }

        // ?lifecycle
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "lifecycle").await? {
            cfg.lifecycle_xml = body;
        }

        // ?website
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "website").await? {
            cfg.static_website_enabled = true;
            if let Some(idx) = extract_xml_tag(&body, "Suffix") {
                cfg.index_document = idx;
            }
            if let Some(err) = extract_xml_tag(&body, "Key") {
                cfg.error_document = err;
            }
        }

        // ?object-lock
        if let Some(body) = self.get_optional_bucket_subresource(account, bucket, "object-lock").await? {
            cfg.object_lock_enabled = body.contains("<ObjectLockEnabled>Enabled</ObjectLockEnabled>");
            if let Some(mode) = extract_xml_tag(&body, "Mode") {
                cfg.object_lock_mode = mode;
            }
            if let Some(days) = extract_xml_tag(&body, "Days").and_then(|d| d.parse::<u32>().ok()) {
                cfg.object_lock_retention_days = days;
            }
        }

        Ok(cfg)
    }

    async fn get_optional_bucket_subresource(
        &self,
        account: &S3Account,
        bucket: &str,
        query: &str,
    ) -> Result<Option<String>, String> {
        let url = build_bucket_url(account, bucket, "", Some(query))?;
        let resp = self
            .send_signed(account, Method::GET, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if status.is_success() {
            return Ok(Some(text));
        }
        // Gracefully ignore unconfigured subresources (404 / 400 / 501)
        if status == StatusCode::NOT_FOUND
            || status == StatusCode::NOT_IMPLEMENTED
            || text.contains("NoSuchBucketPolicy")
            || text.contains("NoSuchCORSConfiguration")
            || text.contains("NoSuchLifecycleConfiguration")
            || text.contains("NoSuchWebsiteConfiguration")
            || text.contains("ObjectLockConfigurationNotFoundError")
            || text.contains("NotImplemented")
        {
            return Ok(None);
        }
        Err(format_s3_error(&format!("GetBucket({})", query), status, &text))
    }

    pub async fn save_bucket_config(
        &self,
        account: &S3Account,
        bucket: &str,
        config: S3BucketConfig,
    ) -> Result<(), String> {
        if account.provider == S3ProviderType::DemoDataLake {
            return save_demo_bucket_config(bucket, &config);
        }

        // 1. Versioning
        let ver_status = if config.versioning_enabled {
            "Enabled"
        } else {
            "Suspended"
        };
        let ver_xml = format!(
            "<VersioningConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Status>{}</Status></VersioningConfiguration>",
            ver_status
        );
        self.put_bucket_subresource(account, bucket, "versioning", ver_xml.into_bytes(), "application/xml", false)
            .await?;

        // 2. Policy
        let policy_trimmed = config.bucket_policy_json.trim();
        if policy_trimmed.is_empty() {
            self.delete_bucket_subresource(account, bucket, "policy").await?;
        } else {
            self.put_bucket_subresource(
                account,
                bucket,
                "policy",
                policy_trimmed.as_bytes().to_vec(),
                "application/json",
                false,
            )
            .await?;
        }

        // 3. CORS
        let cors_trimmed = config.cors_xml.trim();
        if cors_trimmed.is_empty() {
            self.delete_bucket_subresource(account, bucket, "cors").await?;
        } else {
            self.put_bucket_subresource(
                account,
                bucket,
                "cors",
                cors_trimmed.as_bytes().to_vec(),
                "application/xml",
                true,
            )
            .await?;
        }

        // 4. Lifecycle
        let lc_trimmed = config.lifecycle_xml.trim();
        if lc_trimmed.is_empty() {
            self.delete_bucket_subresource(account, bucket, "lifecycle").await?;
        } else {
            self.put_bucket_subresource(
                account,
                bucket,
                "lifecycle",
                lc_trimmed.as_bytes().to_vec(),
                "application/xml",
                true,
            )
            .await?;
        }

        // 5. Static Website
        if config.static_website_enabled {
            let idx = if config.index_document.trim().is_empty() {
                "index.html"
            } else {
                config.index_document.trim()
            };
            let err = if config.error_document.trim().is_empty() {
                "error.html"
            } else {
                config.error_document.trim()
            };
            let web_xml = format!(
                "<WebsiteConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">\
                <IndexDocument><Suffix>{}</Suffix></IndexDocument>\
                <ErrorDocument><Key>{}</Key></ErrorDocument>\
                </WebsiteConfiguration>",
                xml_escape(idx),
                xml_escape(err)
            );
            let _ = self
                .put_bucket_subresource(account, bucket, "website", web_xml.into_bytes(), "application/xml", false)
                .await;
        } else {
            let _ = self.delete_bucket_subresource(account, bucket, "website").await;
        }

        Ok(())
    }

    async fn put_bucket_subresource(
        &self,
        account: &S3Account,
        bucket: &str,
        query: &str,
        body: Vec<u8>,
        content_type: &str,
        include_content_md5: bool,
    ) -> Result<(), String> {
        let url = build_bucket_url(account, bucket, "", Some(query))?;
        let payload_hash = sigv4::sha256_hex(&body);
        let mut extra = vec![("content-type".to_string(), content_type.to_string())];
        if include_content_md5 {
            extra.push(("content-md5".to_string(), BASE64.encode(Md5::digest(&body))));
        }
        let resp = self
            .send_signed(account, Method::PUT, &url, &extra, body, &payload_hash)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format_s3_error(&format!("PutBucket({})", query), status, &text));
        }
        Ok(())
    }

    async fn delete_bucket_subresource(
        &self,
        account: &S3Account,
        bucket: &str,
        query: &str,
    ) -> Result<(), String> {
        let url = build_bucket_url(account, bucket, "", Some(query))?;
        let resp = self
            .send_signed(account, Method::DELETE, &url, &[], Vec::new(), EMPTY_PAYLOAD_HASH)
            .await?;
        let status = resp.status();
        if !status.is_success() && status != StatusCode::NOT_FOUND && status != StatusCode::NO_CONTENT {
            let text = resp.text().await.unwrap_or_default();
            if !text.contains("NotImplemented") {
                return Err(format_s3_error(&format!("DeleteBucket({})", query), status, &text));
            }
        }
        Ok(())
    }

    pub async fn compute_bucket_analytics(
        &self,
        account: &S3Account,
        bucket: &str,
    ) -> Result<BucketAnalytics, String> {
        let objects = self.list_all_objects_flat(account, bucket, "").await?;
        let mut sc_map: BTreeMap<String, (usize, u64)> = BTreeMap::new();
        let mut ext_map: BTreeMap<String, (usize, u64)> = BTreeMap::new();
        let mut total_bytes: u64 = 0;

        for obj in &objects {
            if obj.is_folder {
                continue;
            }
            total_bytes += obj.size;
            let sc = if obj.storage_class.trim().is_empty() {
                "STANDARD".to_string()
            } else {
                obj.storage_class.clone()
            };
            let entry = sc_map.entry(sc).or_insert((0, 0));
            entry.0 += 1;
            entry.1 += obj.size;

            let ext = Path::new(&obj.name)
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_ascii_lowercase()))
                .unwrap_or_else(|| "(uzantısız)".to_string());
            let e_entry = ext_map.entry(ext).or_insert((0, 0));
            e_entry.0 += 1;
            e_entry.1 += obj.size;
        }

        let by_storage_class = sc_map
            .into_iter()
            .map(|(sc, (count, bytes))| {
                let gb = bytes as f64 / (1024.0 * 1024.0 * 1024.0);
                let rate = storage_class_price_per_gb(&sc);
                StorageClassBreakdown {
                    storage_class: sc,
                    object_count: count,
                    total_bytes: bytes,
                    estimated_monthly_usd: (gb * rate * 10000.0).round() / 10000.0,
                }
            })
            .collect();

        let mut by_extension: Vec<ExtensionBreakdown> = ext_map
            .into_iter()
            .map(|(extension, (count, bytes))| ExtensionBreakdown {
                extension,
                count,
                total_bytes: bytes,
            })
            .collect();
        by_extension.sort_by_key(|a| std::cmp::Reverse(a.total_bytes));

        Ok(BucketAnalytics {
            bucket_name: bucket.to_string(),
            total_objects: objects.iter().filter(|o| !o.is_folder).count(),
            total_bytes,
            by_storage_class,
            by_extension,
        })
    }
}

pub fn demo_root_dir() -> PathBuf {
    crate::vault::app_data_dir().join("DemoCloud")
}

/// Builds an S3 REST URL for path-style, virtual-hosted, or transfer-accelerated accounts.
pub fn build_bucket_url(
    account: &S3Account,
    bucket: &str,
    key: &str,
    query: Option<&str>,
) -> Result<Url, String> {
    let raw_ep = account.endpoint.trim();
    let with_scheme = if raw_ep.starts_with("http://") || raw_ep.starts_with("https://") {
        raw_ep.to_string()
    } else {
        format!("https://{}", raw_ep)
    };
    let ep_url =
        Url::parse(&with_scheme).map_err(|e| format!("Geçersiz S3 endpoint '{}': {}", raw_ep, e))?;
    let scheme = ep_url.scheme();
    let host = ep_url
        .host_str()
        .ok_or_else(|| format!("Endpoint host eksik: {}", raw_ep))?;
    let port_suffix = ep_url.port().map(|p| format!(":{}", p)).unwrap_or_default();

    let bucket_trimmed = bucket.trim();
    let clean_key = key.trim_start_matches('/');
    let encoded_key = if clean_key.is_empty() {
        String::new()
    } else {
        clean_key
            .split('/')
            .map(sigv4::uri_encode)
            .collect::<Vec<_>>()
            .join("/")
    };

    let is_ip_or_local = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok();
    let use_path = account.use_path_style || is_ip_or_local || bucket_trimmed.is_empty();

    let mut full = if use_path {
        let base_path = ep_url.path().trim_end_matches('/');
        if bucket_trimmed.is_empty() {
            format!("{}://{}{}{}/", scheme, host, port_suffix, base_path)
        } else if encoded_key.is_empty() {
            format!(
                "{}://{}{}{}/{}",
                scheme,
                host,
                port_suffix,
                base_path,
                sigv4::uri_encode(bucket_trimmed)
            )
        } else {
            format!(
                "{}://{}{}{}/{}/{}",
                scheme,
                host,
                port_suffix,
                base_path,
                sigv4::uri_encode(bucket_trimmed),
                encoded_key
            )
        }
    } else {
        let effective_host = if account.use_transfer_acceleration
            && account.provider == S3ProviderType::AmazonS3
        {
            format!("{}.s3-accelerate.amazonaws.com", bucket_trimmed)
        } else {
            format!("{}.{}", bucket_trimmed, host)
        };
        if encoded_key.is_empty() {
            format!("{}://{}{}/", scheme, effective_host, port_suffix)
        } else {
            format!(
                "{}://{}{}/{}",
                scheme, effective_host, port_suffix, encoded_key
            )
        }
    };

    if let Some(q) = query {
        if !q.trim().is_empty() {
            full.push('?');
            full.push_str(q.trim());
        }
    }

    Url::parse(&full).map_err(|e| format!("URL oluşturma hatası ({}): {}", full, e))
}

fn storage_class_price_per_gb(sc: &str) -> f64 {
    match sc.to_ascii_uppercase().as_str() {
        "STANDARD" => 0.023,
        "STANDARD_IA" => 0.0125,
        "ONEZONE_IA" => 0.01,
        "INTELLIGENT_TIERING" => 0.023,
        "GLACIER_IR" => 0.004,
        "GLACIER" => 0.0036,
        "DEEP_ARCHIVE" => 0.00099,
        "REDUCED_REDUNDANCY" => 0.024,
        _ => 0.023,
    }
}

pub fn guess_content_type(key: &str) -> &'static str {
    let ext = Path::new(key)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "parquet" => "application/vnd.apache.parquet",
        "csv" => "text/csv; charset=utf-8",
        "tsv" => "text/tab-separated-values; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "txt" | "log" | "sql" | "rs" | "ts" | "tsx" | "py" | "toml" | "yaml" | "yml" => {
            "text/plain; charset=utf-8"
        }
        "html" | "htm" => "text/html; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

fn append_external_buckets(buckets: &mut Vec<S3BucketItem>, account: &S3Account) {
    for raw in account.external_buckets.split([',', ';', '\n']) {
        let name = raw.trim();
        if name.is_empty() {
            continue;
        }
        if !buckets.iter().any(|b| b.name == name) {
            buckets.push(S3BucketItem {
                name: name.to_string(),
                creation_date: String::new(),
                region: account.region.clone(),
                object_count: 0,
                total_size: 0,
                is_external: true,
                versioning_enabled: false,
            });
        }
    }
}

fn format_s3_error(op: &str, status: StatusCode, body: &str) -> String {
    let code = extract_xml_tag(body, "Code").unwrap_or_default();
    let msg = extract_xml_tag(body, "Message").unwrap_or_default();
    if !code.is_empty() || !msg.is_empty() {
        format!("{} hatası (HTTP {}): {} — {}", op, status.as_u16(), code, msg)
    } else if body.trim().is_empty() {
        format!("{} hatası: HTTP {}", op, status)
    } else {
        format!("{} hatası (HTTP {}): {}", op, status.as_u16(), body.trim())
    }
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut in_tag = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == tag.as_bytes() => {
                in_tag = true;
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == tag.as_bytes() => {
                in_tag = false;
            }
            Ok(Event::Text(e)) if in_tag => {
                return e.unescape().ok().map(|s| s.into_owned());
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    None
}

fn parse_list_buckets_xml(xml: &str, default_region: &str) -> Result<Vec<S3BucketItem>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buckets = Vec::new();
    let mut current: Option<S3BucketItem> = None;
    let mut current_tag = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Bucket" {
                    current = Some(S3BucketItem {
                        name: String::new(),
                        creation_date: String::new(),
                        region: default_region.to_string(),
                        object_count: 0,
                        total_size: 0,
                        is_external: false,
                        versioning_enabled: false,
                    });
                }
                current_tag = tag;
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Bucket" {
                    if let Some(b) = current.take() {
                        if !b.name.is_empty() {
                            buckets.push(b);
                        }
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Text(e)) => {
                if let Some(ref mut b) = current {
                    let val = e.unescape().map(|s| s.into_owned()).unwrap_or_default();
                    match current_tag.as_str() {
                        "Name" => b.name = val,
                        "CreationDate" => b.creation_date = val,
                        "BucketRegion" => b.region = val,
                        _ => {}
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("ListBuckets XML ayrıştırma hatası: {}", e)),
            _ => {}
        }
    }
    Ok(buckets)
}

pub fn parse_list_objects_v2_xml(xml: &str, prefix: &str) -> Result<ListObjectsPage, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut items: Vec<S3ObjectItem> = Vec::new();
    let mut next_token: Option<String> = None;
    let mut is_truncated = false;
    let mut key_count: usize = 0;

    let mut in_contents = false;
    let mut in_common_prefixes = false;
    let mut current_tag = String::new();
    let mut cur_obj = S3ObjectItem {
        key: String::new(),
        name: String::new(),
        is_folder: false,
        size: 0,
        last_modified: String::new(),
        etag: String::new(),
        storage_class: "STANDARD".to_string(),
        content_type: String::new(),
        encryption: String::new(),
        version_count: 1,
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                match tag.as_str() {
                    "Contents" => {
                        in_contents = true;
                        cur_obj = S3ObjectItem {
                            key: String::new(),
                            name: String::new(),
                            is_folder: false,
                            size: 0,
                            last_modified: String::new(),
                            etag: String::new(),
                            storage_class: "STANDARD".to_string(),
                            content_type: String::new(),
                            encryption: String::new(),
                            version_count: 1,
                        };
                    }
                    "CommonPrefixes" => {
                        in_common_prefixes = true;
                    }
                    _ => {}
                }
                current_tag = tag;
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Contents" && in_contents {
                    in_contents = false;
                    // Skip folder marker matching current prefix itself
                    if !cur_obj.key.is_empty() && cur_obj.key != prefix {
                        let rel = cur_obj.key.strip_prefix(prefix).unwrap_or(&cur_obj.key);
                        cur_obj.is_folder = cur_obj.key.ends_with('/') && cur_obj.size == 0;
                        cur_obj.name = rel.trim_end_matches('/').to_string();
                        cur_obj.content_type = if cur_obj.is_folder {
                            "application/x-directory".to_string()
                        } else {
                            guess_content_type(&cur_obj.key).to_string()
                        };
                        items.push(cur_obj.clone());
                    }
                } else if tag == "CommonPrefixes" {
                    in_common_prefixes = false;
                }
                current_tag.clear();
            }
            Ok(Event::Text(e)) => {
                let val = e.unescape().map(|s| s.into_owned()).unwrap_or_default();
                if in_contents {
                    match current_tag.as_str() {
                        "Key" => cur_obj.key = val,
                        "LastModified" => cur_obj.last_modified = val,
                        "ETag" => cur_obj.etag = val.trim_matches('"').to_string(),
                        "Size" => cur_obj.size = val.parse::<u64>().unwrap_or(0),
                        "StorageClass" => cur_obj.storage_class = val,
                        _ => {}
                    }
                } else if in_common_prefixes && current_tag == "Prefix" {
                    if !val.is_empty() && val != prefix {
                        let rel = val.strip_prefix(prefix).unwrap_or(&val);
                        let folder_name = rel.trim_end_matches('/').to_string();
                        items.push(S3ObjectItem {
                            key: val,
                            name: folder_name,
                            is_folder: true,
                            size: 0,
                            last_modified: String::new(),
                            etag: String::new(),
                            storage_class: "FOLDER".to_string(),
                            content_type: "application/x-directory".to_string(),
                            encryption: String::new(),
                            version_count: 1,
                        });
                    }
                } else {
                    match current_tag.as_str() {
                        "IsTruncated" => is_truncated = val.eq_ignore_ascii_case("true"),
                        "NextContinuationToken" => {
                            if !val.is_empty() {
                                next_token = Some(val);
                            }
                        }
                        "KeyCount" => key_count = val.parse::<usize>().unwrap_or(0),
                        _ => {}
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("ListObjectsV2 XML ayrıştırma hatası: {}", e)),
            _ => {}
        }
    }

    // Folders first, then files alphabetically
    items.sort_by(|a, b| b.is_folder.cmp(&a.is_folder).then_with(|| a.name.cmp(&b.name)));
    if key_count == 0 {
        key_count = items.len();
    }

    Ok(ListObjectsPage {
        items,
        next_continuation_token: next_token,
        is_truncated,
        prefix: prefix.to_string(),
        key_count,
    })
}

fn parse_acl_xml(xml: &str) -> Result<Vec<S3AclGrant>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut grants: Vec<S3AclGrant> = Vec::new();
    let mut in_grant = false;
    let mut current_tag = String::new();
    let mut grantee = String::new();
    let mut grantee_type = String::new();
    let mut description = String::new();
    let mut perm = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Grant" {
                    in_grant = true;
                    grantee.clear();
                    grantee_type.clear();
                    description.clear();
                    perm.clear();
                } else if tag == "Grantee" {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref().ends_with(b"type") {
                            grantee_type = String::from_utf8_lossy(&attr.value).into_owned();
                        }
                    }
                }
                current_tag = tag;
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Grant" && in_grant {
                    in_grant = false;
                    let g_name = if grantee.is_empty() {
                        description.clone()
                    } else {
                        grantee.clone()
                    };
                    if let Some(existing) = grants.iter_mut().find(|g| g.grantee == g_name) {
                        apply_acl_perm(existing, &perm);
                    } else {
                        let mut item = S3AclGrant {
                            grantee: g_name,
                            grantee_type: grantee_type.clone(),
                            description: description.clone(),
                            read: false,
                            write: false,
                            read_acp: false,
                            write_acp: false,
                            full_control: false,
                        };
                        apply_acl_perm(&mut item, &perm);
                        grants.push(item);
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Text(e)) if in_grant => {
                let val = e.unescape().map(|s| s.into_owned()).unwrap_or_default();
                match current_tag.as_str() {
                    "DisplayName" | "ID" => {
                        if grantee.is_empty() {
                            grantee = val.clone();
                        }
                        if description.is_empty() {
                            description = val;
                        }
                    }
                    "URI" => {
                        description = val.clone();
                        if val.contains("AllUsers") {
                            grantee = "AllUsers".to_string();
                        } else if val.contains("AuthenticatedUsers") {
                            grantee = "AuthenticatedUsers".to_string();
                        } else if grantee.is_empty() {
                            grantee = val;
                        }
                    }
                    "Permission" => perm = val,
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("ACL XML ayrıştırma hatası: {}", e)),
            _ => {}
        }
    }
    Ok(grants)
}

fn apply_acl_perm(grant: &mut S3AclGrant, perm: &str) {
    match perm.to_ascii_uppercase().as_str() {
        "READ" => grant.read = true,
        "WRITE" => grant.write = true,
        "READ_ACP" => grant.read_acp = true,
        "WRITE_ACP" => grant.write_acp = true,
        "FULL_CONTROL" => {
            grant.full_control = true;
            grant.read = true;
            grant.write = true;
            grant.read_acp = true;
            grant.write_acp = true;
        }
        _ => {}
    }
}

fn build_acl_xml(grants: &[S3AclGrant]) -> String {
    let mut xml = String::from(
        "<AccessControlPolicy xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><AccessControlList>",
    );
    for g in grants {
        let mut perms = Vec::new();
        if g.full_control {
            perms.push("FULL_CONTROL");
        } else {
            if g.read {
                perms.push("READ");
            }
            if g.write {
                perms.push("WRITE");
            }
            if g.read_acp {
                perms.push("READ_ACP");
            }
            if g.write_acp {
                perms.push("WRITE_ACP");
            }
        }
        for p in perms {
            if g.grantee_type == "Group" || g.description.starts_with("http://") {
                xml.push_str(&format!(
                    "<Grant><Grantee xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:type=\"Group\"><URI>{}</URI></Grantee><Permission>{}</Permission></Grant>",
                    xml_escape(&g.description),
                    p
                ));
            } else {
                xml.push_str(&format!(
                    "<Grant><Grantee xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xsi:type=\"CanonicalUser\"><ID>{}</ID></Grantee><Permission>{}</Permission></Grant>",
                    xml_escape(&g.grantee),
                    p
                ));
            }
        }
    }
    xml.push_str("</AccessControlList></AccessControlPolicy>");
    xml
}

fn parse_object_versions_xml(xml: &str) -> Result<Vec<S3ObjectVersion>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut versions = Vec::new();
    let mut current: Option<S3ObjectVersion> = None;
    let mut current_tag = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Version" || tag == "DeleteMarker" {
                    current = Some(S3ObjectVersion {
                        version_id: String::new(),
                        key: String::new(),
                        is_latest: false,
                        is_delete_marker: tag == "DeleteMarker",
                        size: 0,
                        last_modified: String::new(),
                        etag: String::new(),
                        storage_class: "STANDARD".to_string(),
                    });
                }
                current_tag = tag;
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if (tag == "Version" || tag == "DeleteMarker") && current.is_some() {
                    if let Some(v) = current.take() {
                        versions.push(v);
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Text(e)) => {
                if let Some(ref mut v) = current {
                    let val = e.unescape().map(|s| s.into_owned()).unwrap_or_default();
                    match current_tag.as_str() {
                        "Key" => v.key = val,
                        "VersionId" => v.version_id = val,
                        "IsLatest" => v.is_latest = val.eq_ignore_ascii_case("true"),
                        "LastModified" => v.last_modified = val,
                        "ETag" => v.etag = val.trim_matches('"').to_string(),
                        "Size" => v.size = val.parse::<u64>().unwrap_or(0),
                        "StorageClass" => v.storage_class = val,
                        _ => {}
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Versions XML ayrıştırma hatası: {}", e)),
            _ => {}
        }
    }
    Ok(versions)
}

fn parse_tagging_xml(xml: &str) -> Result<Vec<S3TagEntry>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut tags = Vec::new();
    let mut current: Option<S3TagEntry> = None;
    let mut current_tag = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Tag" {
                    current = Some(S3TagEntry {
                        key: String::new(),
                        value: String::new(),
                    });
                }
                current_tag = tag;
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if tag == "Tag" {
                    if let Some(t) = current.take() {
                        if !t.key.is_empty() {
                            tags.push(t);
                        }
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Text(e)) => {
                if let Some(ref mut t) = current {
                    let val = e.unescape().map(|s| s.into_owned()).unwrap_or_default();
                    match current_tag.as_str() {
                        "Key" => t.key = val,
                        "Value" => t.value = val,
                        _ => {}
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Tagging XML ayrıştırma hatası: {}", e)),
            _ => {}
        }
    }
    Ok(tags)
}

fn build_tagging_xml(tags: &[S3TagEntry]) -> String {
    let mut xml = String::from("<Tagging xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><TagSet>");
    for t in tags {
        xml.push_str(&format!(
            "<Tag><Key>{}</Key><Value>{}</Value></Tag>",
            xml_escape(&t.key),
            xml_escape(&t.value)
        ));
    }
    xml.push_str("</TagSet></Tagging>");
    xml
}

fn default_private_acl() -> Vec<S3AclGrant> {
    vec![S3AclGrant {
        grantee: "Owner".to_string(),
        grantee_type: "CanonicalUser".to_string(),
        description: "Tam Sahip İzni".to_string(),
        read: true,
        write: true,
        read_acp: true,
        write_acp: true,
        full_control: true,
    }]
}

// ---------- DemoDataLake Local Filesystem Helpers ----------

fn demo_object_path(bucket: &str, key: &str) -> Result<PathBuf, String> {
    let bucket_clean = bucket.trim();
    if bucket_clean.is_empty() || bucket_clean.contains("..") {
        return Err(format!("Geçersiz demo kova adı: {}", bucket));
    }
    let mut path = demo_root_dir().join(bucket_clean);
    for seg in key.trim_start_matches('/').split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err("Geçersiz nesne yolu ('..')".to_string());
        }
        path.push(seg);
    }
    Ok(path)
}

fn demo_meta_dir() -> PathBuf {
    demo_root_dir().join(".novas3_meta")
}

fn load_demo_object_meta(bucket: &str, key: &str) -> DemoObjectMeta {
    let hash = sigv4::sha256_hex(format!("{}/{}", bucket, key).as_bytes());
    let path = demo_meta_dir().join("objects").join(format!("{}.json", hash));
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_demo_object_meta(bucket: &str, key: &str, meta: &DemoObjectMeta) -> Result<(), String> {
    let dir = demo_meta_dir().join("objects");
    fs::create_dir_all(&dir).map_err(|e| format!("Demo meta klasör hatası: {}", e))?;
    let hash = sigv4::sha256_hex(format!("{}/{}", bucket, key).as_bytes());
    let json = serde_json::to_string_pretty(meta).unwrap_or_default();
    fs::write(dir.join(format!("{}.json", hash)), json)
        .map_err(|e| format!("Demo meta yazılamadı: {}", e))
}

fn load_demo_bucket_config(bucket: &str) -> S3BucketConfig {
    let path = demo_meta_dir().join("buckets").join(format!("{}.json", bucket));
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(S3BucketConfig {
            versioning_enabled: false,
            mfa_delete_enabled: false,
            object_lock_enabled: false,
            object_lock_mode: String::new(),
            object_lock_retention_days: 0,
            static_website_enabled: false,
            index_document: "index.html".to_string(),
            error_document: "error.html".to_string(),
            bucket_policy_json: String::new(),
            cors_xml: String::new(),
            lifecycle_xml: String::new(),
        })
}

fn save_demo_bucket_config(bucket: &str, cfg: &S3BucketConfig) -> Result<(), String> {
    let dir = demo_meta_dir().join("buckets");
    fs::create_dir_all(&dir).map_err(|e| format!("Demo kova config klasör hatası: {}", e))?;
    let json = serde_json::to_string_pretty(cfg).unwrap_or_default();
    fs::write(dir.join(format!("{}.json", bucket)), json)
        .map_err(|e| format!("Demo kova config yazılamadı: {}", e))
}

fn list_demo_objects_page(
    bucket: &str,
    prefix: &str,
    continuation_token: Option<&str>,
    max_keys: u32,
    hierarchical: bool,
) -> Result<ListObjectsPage, String> {
    let bucket_dir = demo_root_dir().join(bucket);
    if !bucket_dir.exists() {
        return Err(format!("Demo kova bulunamadı: {}", bucket));
    }

    let mut all_files: Vec<(String, PathBuf, u64, String)> = Vec::new();
    collect_demo_files(&bucket_dir, &bucket_dir, &mut all_files);

    let mut folders_seen: HashMap<String, S3ObjectItem> = HashMap::new();
    let mut items: Vec<S3ObjectItem> = Vec::new();

    for (rel_key, full_path, size, modified) in all_files {
        if !rel_key.starts_with(prefix) {
            continue;
        }
        let remainder = &rel_key[prefix.len()..];
        if hierarchical {
            if let Some(slash_idx) = remainder.find('/') {
                let folder_seg = &remainder[..slash_idx];
                let folder_key = format!("{}{}/", prefix, folder_seg);
                folders_seen.entry(folder_key.clone()).or_insert_with(|| S3ObjectItem {
                    key: folder_key,
                    name: folder_seg.to_string(),
                    is_folder: true,
                    size: 0,
                    last_modified: String::new(),
                    etag: String::new(),
                    storage_class: "FOLDER".to_string(),
                    content_type: "application/x-directory".to_string(),
                    encryption: String::new(),
                    version_count: 1,
                });
                continue;
            }
        }
        let sidecar = load_demo_object_meta(bucket, &rel_key);
        let is_enc = rel_key.ends_with(".enc");
        items.push(S3ObjectItem {
            key: rel_key.clone(),
            name: remainder.to_string(),
            is_folder: false,
            size,
            last_modified: modified,
            etag: md5_file_hex(&full_path).unwrap_or_default(),
            storage_class: sidecar
                .storage_class
                .unwrap_or_else(|| "STANDARD".to_string()),
            content_type: sidecar
                .content_type
                .unwrap_or_else(|| guess_content_type(&rel_key).to_string()),
            encryption: if is_enc {
                "NS3G (AES-256-GCM)".to_string()
            } else {
                String::new()
            },
            version_count: 1,
        });
    }

    let mut combined: Vec<S3ObjectItem> = folders_seen.into_values().collect();
    combined.extend(items);
    combined.sort_by(|a, b| b.is_folder.cmp(&a.is_folder).then_with(|| a.name.cmp(&b.name)));

    let offset: usize = continuation_token
        .and_then(|t| t.parse::<usize>().ok())
        .unwrap_or(0);
    let page_limit = max_keys as usize;
    let total = combined.len();
    let end = (offset + page_limit).min(total);
    let page_items = if offset < total {
        combined[offset..end].to_vec()
    } else {
        Vec::new()
    };
    let is_truncated = end < total;
    let next_token = if is_truncated {
        Some(end.to_string())
    } else {
        None
    };
    let key_count = page_items.len();

    Ok(ListObjectsPage {
        items: page_items,
        next_continuation_token: next_token,
        is_truncated,
        prefix: prefix.to_string(),
        key_count,
    })
}

fn collect_demo_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, PathBuf, u64, String)>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            collect_demo_files(root, &path, out);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let meta = fs::metadata(&path).ok();
                let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let modified = format_system_time(meta.and_then(|m| m.modified().ok()));
                out.push((rel_str, path, size, modified));
            }
        }
    }
}

fn walk_dir_stats(dir: &Path) -> (usize, u64) {
    let mut files = Vec::new();
    collect_demo_files(dir, dir, &mut files);
    let count = files.len();
    let bytes: u64 = files.iter().map(|(_, _, s, _)| *s).sum();
    (count, bytes)
}

fn format_system_time(st: Option<std::time::SystemTime>) -> String {
    match st {
        Some(t) => {
            let dt: chrono::DateTime<Utc> = t.into();
            dt.format("%Y-%m-%dT%H:%M:%SZ").to_string()
        }
        None => String::new(),
    }
}

fn md5_file_hex(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(hex::encode(Md5::digest(&bytes)))
}

fn parse_prom_metric(line: &str, metric_name: &str) -> Option<f64> {
    if !line.starts_with(metric_name) {
        return None;
    }
    let after = &line[metric_name.len()..];
    if !after.starts_with(' ') && !after.starts_with('{') {
        return None;
    }
    line.split_whitespace().last()?.parse::<f64>().ok()
}

fn extract_prom_label(line: &str, label: &str) -> Option<String> {
    let needle = format!("{}=\"", label);
    let start = line.find(&needle)? + needle.len();
    let rest = &line[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_account(provider: S3ProviderType, endpoint: &str, use_path_style: bool) -> S3Account {
        S3Account {
            id: "t".to_string(),
            name: "Test".to_string(),
            provider,
            endpoint: endpoint.to_string(),
            region: "us-east-1".to_string(),
            access_key_id: "admin".to_string(),
            secret_access_key: "MinioAdmin2026!".to_string(),
            session_token: String::new(),
            external_buckets: String::new(),
            cloud_front_domain: String::new(),
            use_path_style,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        }
    }

    #[test]
    fn test_build_bucket_url_variants() {
        let minio = test_account(S3ProviderType::MinIO, "http://127.0.0.1:9000", true);
        let u1 = build_bucket_url(&minio, "analytics", "dir/my file.parquet", Some("list-type=2")).unwrap();
        assert_eq!(
            u1.as_str(),
            "http://127.0.0.1:9000/analytics/dir/my%20file.parquet?list-type=2"
        );

        let aws = test_account(S3ProviderType::AmazonS3, "https://s3.us-east-1.amazonaws.com", false);
        let u2 = build_bucket_url(&aws, "prod-lake", "2026/orders.csv", None).unwrap();
        assert_eq!(
            u2.as_str(),
            "https://prod-lake.s3.us-east-1.amazonaws.com/2026/orders.csv"
        );

        let mut accel = aws.clone();
        accel.use_transfer_acceleration = true;
        let u3 = build_bucket_url(&accel, "prod-lake", "fast.bin", None).unwrap();
        assert_eq!(
            u3.as_str(),
            "https://prod-lake.s3-accelerate.amazonaws.com/fast.bin"
        );
    }

    #[test]
    fn test_parse_list_objects_v2_xml_pagination() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <Name>test-bucket</Name>
            <Prefix>data/</Prefix>
            <KeyCount>3</KeyCount>
            <MaxKeys>2</MaxKeys>
            <IsTruncated>true</IsTruncated>
            <NextContinuationToken>tok-page-2</NextContinuationToken>
            <CommonPrefixes><Prefix>data/2026/</Prefix></CommonPrefixes>
            <Contents>
                <Key>data/report.parquet</Key>
                <LastModified>2026-12-10T10:00:00.000Z</LastModified>
                <ETag>"deadbeef1234"</ETag>
                <Size>4096</Size>
                <StorageClass>STANDARD</StorageClass>
            </Contents>
        </ListBucketResult>"#;

        let page = parse_list_objects_v2_xml(xml, "data/").unwrap();
        assert!(page.is_truncated);
        assert_eq!(page.next_continuation_token.as_deref(), Some("tok-page-2"));
        assert_eq!(page.items.len(), 2);
        assert!(page.items[0].is_folder);
        assert_eq!(page.items[0].name, "2026");
        assert!(!page.items[1].is_folder);
        assert_eq!(page.items[1].name, "report.parquet");
        assert_eq!(page.items[1].etag, "deadbeef1234");
    }

    #[test]
    fn test_parse_tagging_and_versions_xml() {
        let tag_xml = r#"<Tagging><TagSet><Tag><Key>env</Key><Value>prod</Value></Tag></TagSet></Tagging>"#;
        let tags = parse_tagging_xml(tag_xml).unwrap();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].key, "env");
        assert_eq!(tags[0].value, "prod");

        let ver_xml = r#"<ListVersionsResult>
            <Version><Key>a.txt</Key><VersionId>v2</VersionId><IsLatest>true</IsLatest><Size>100</Size></Version>
            <DeleteMarker><Key>a.txt</Key><VersionId>v1</VersionId><IsLatest>false</IsLatest></DeleteMarker>
        </ListVersionsResult>"#;
        let vers = parse_object_versions_xml(ver_xml).unwrap();
        assert_eq!(vers.len(), 2);
        assert!(vers[0].is_latest);
        assert!(!vers[0].is_delete_marker);
        assert!(vers[1].is_delete_marker);
    }

    #[tokio::test]
    async fn test_demo_datalake_seed_and_pagination() {
        S3ClientService::ensure_demo_seeded().unwrap();
        let svc = S3ClientService::new();
        let demo = test_account(S3ProviderType::DemoDataLake, "https://s3.datalake.novas3.local", true);
        let buckets = svc.list_buckets(&demo).await.unwrap();
        assert!(buckets.iter().any(|b| b.name == "analytics-datalake-2026"));

        let page1 = svc
            .list_objects_page(&demo, "analytics-datalake-2026", "", None, 2)
            .await
            .unwrap();
        assert_eq!(page1.items.len(), 2);
        assert!(page1.is_truncated);
        assert!(page1.next_continuation_token.is_some());

        let analytics = svc
            .compute_bucket_analytics(&demo, "analytics-datalake-2026")
            .await
            .unwrap();
        assert!(analytics.total_objects >= 6);
        assert!(analytics.total_bytes > 0);
    }
}
