use std::collections::HashSet;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use arrow::array::{ArrayRef, Float64Array, Int64Array, StringArray};
use arrow::datatypes::{DataType, Field, Schema};
use arrow::record_batch::RecordBatch;
use arrow::util::display::{ArrayFormatter, FormatOptions};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use bytes::Bytes;
use image::ImageReader;
use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
use parquet::arrow::ArrowWriter;
use parquet::basic::Compression;
use parquet::file::properties::WriterProperties;
use parquet::file::reader::{FileReader, SerializedFileReader};
use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::Value;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::models::{DataPreviewResult, DuckDbColumn, DuckDbQueryResult, PreviewKind, S3Account, S3ProviderType};

const DUCKDB_RELEASE_URLS: &[&str] = &[
    "https://github.com/duckdb/duckdb/releases/download/v1.2.1/duckdb_cli-windows-amd64.zip",
    "https://github.com/duckdb/duckdb/releases/download/v1.1.3/duckdb_cli-windows-amd64.zip",
];

const MAX_PREVIEW_ROWS: usize = 500;
const DEFAULT_MAX_SQL_ROWS: usize = 1000;
const DEFAULT_HEX_BYTES: usize = 16384;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static PROVISION_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn provision_lock() -> &'static Mutex<()> {
    PROVISION_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn app_data_root() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("NovaS3_v3")
}

pub fn demo_cloud_root() -> PathBuf {
    app_data_root().join("DemoCloud")
}

fn local_duckdb_bin_path() -> PathBuf {
    app_data_root().join("bin").join("duckdb.exe")
}

fn dev_resources_duckdb_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    // 1. Direct relative paths (cwd = repo root or cwd = src-tauri)
    paths.push(PathBuf::from("src-tauri").join("resources").join("duckdb.exe"));
    paths.push(PathBuf::from("resources").join("duckdb.exe"));
    // 2. Alongside current executable (bundled Tauri app or test binary)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            paths.push(exe_dir.join("resources").join("duckdb.exe"));
            paths.push(exe_dir.join("duckdb.exe"));
        }
    }
    // 3. Compile-time CARGO_MANIFEST_DIR (dev builds / cargo test)
    let manifest_res = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("duckdb.exe");
    if !paths.contains(&manifest_res) {
        paths.push(manifest_res);
    }
    paths
}

fn find_duckdb_in_path() -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join("duckdb.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(not(windows))]
        {
            let unix_candidate = dir.join("duckdb");
            if unix_candidate.is_file() {
                return Some(unix_candidate);
            }
        }
    }
    None
}

fn candidate_duckdb_paths() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    // 1. src-tauri/resources/duckdb.exe & exe-relative resources
    candidates.extend(dev_resources_duckdb_paths());
    // 2. %LOCALAPPDATA%\NovaS3_v3\bin\duckdb.exe
    candidates.push(local_duckdb_bin_path());
    // 3. D:\Tools\duckdb.exe
    candidates.push(PathBuf::from(r"D:\Tools\duckdb.exe"));
    // 4. PATH (duckdb.exe)
    if let Some(in_path) = find_duckdb_in_path() {
        candidates.push(in_path);
    }
    candidates
}

async fn verify_duckdb_version(exe_path: &Path) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(exe_path);
    cmd.arg("--version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd
        .output()
        .await
        .map_err(|e| format!("duckdb.exe çalıştırılamadı ({}): {}", exe_path.display(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "duckdb.exe --version başarısız ({}): {}",
            output.status,
            stderr.trim()
        ));
    }

    let version_line = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if version_line.is_empty() {
        Ok("DuckDB CLI".to_string())
    } else {
        Ok(version_line)
    }
}

fn try_copy_to_dev_resources(src_exe: &Path) {
    let mut resource_dirs = vec![
        PathBuf::from("src-tauri").join("resources"),
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"),
    ];
    // Deduplicate canonicalized/lexical paths
    let mut seen = HashSet::new();
    resource_dirs.retain(|d| seen.insert(d.clone()));

    for dir in resource_dirs {
        // Only copy if the parent Cargo.toml / tauri.conf.json exists (i.e. dev workspace)
        let is_dev_dir = dir
            .parent()
            .map(|p| p.join("tauri.conf.json").is_file() || p.join("Cargo.toml").is_file())
            .unwrap_or(false);
        if is_dev_dir && (dir.is_dir() || std::fs::create_dir_all(&dir).is_ok()) {
            let dst = dir.join("duckdb.exe");
            if !dst.is_file() {
                let _ = std::fs::copy(src_exe, &dst);
            }
        }
    }
}

fn extract_duckdb_exe_from_zip(zip_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let reader = Cursor::new(zip_bytes);
    let mut archive =
        zip::ZipArchive::new(reader).map_err(|e| format!("DuckDB zip arşivi açılamadı: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Zip girişi okunamadı: {e}"))?;
        let name = entry.name().to_string();
        if name.eq_ignore_ascii_case("duckdb.exe") || name.to_ascii_lowercase().ends_with("/duckdb.exe") {
            let mut out = Vec::with_capacity(entry.size() as usize);
            entry
                .read_to_end(&mut out)
                .map_err(|e| format!("duckdb.exe arşivden çıkartılamadı: {e}"))?;
            if out.is_empty() {
                return Err("Arşivdeki duckdb.exe dosyası boş.".to_string());
            }
            return Ok(out);
        }
    }

    Err("DuckDB zip arşivi içinde duckdb.exe bulunamadı.".to_string())
}

/// Locates `duckdb.exe` in local paths (`src-tauri/resources`, `%LOCALAPPDATA%\NovaS3_v3\bin`,
/// `D:\Tools`, `PATH`) or automatically downloads and extracts the official Windows x64 CLI binary.
pub async fn ensure_duckdb_binary() -> Result<PathBuf, String> {
    // Fast path without locking if already available
    for candidate in candidate_duckdb_paths() {
        if candidate.is_file() && verify_duckdb_version(&candidate).await.is_ok() {
            return Ok(candidate);
        }
    }

    let _guard = provision_lock().lock().await;

    // Re-check after acquiring lock
    for candidate in candidate_duckdb_paths() {
        if candidate.is_file() && verify_duckdb_version(&candidate).await.is_ok() {
            return Ok(candidate);
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent("NovaS3-v3/3.0.0")
        .build()
        .map_err(|e| format!("DuckDB indirme HTTP istemcisi oluşturulamadı: {e}"))?;

    let mut last_err = String::new();
    let mut downloaded_zip: Option<Vec<u8>> = None;

    for url in DUCKDB_RELEASE_URLS {
        match client.get(*url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                Ok(b) if !b.is_empty() => {
                    downloaded_zip = Some(b.to_vec());
                    break;
                }
                Ok(_) => last_err = format!("Boş yanıt: {url}"),
                Err(e) => last_err = format!("Yanıt okuma hatası ({url}): {e}"),
            },
            Ok(resp) => last_err = format!("HTTP {} ({url})", resp.status()),
            Err(e) => last_err = format!("İndirme hatası ({url}): {e}"),
        }
    }

    let zip_bytes = downloaded_zip.ok_or_else(|| {
        format!("DuckDB CLI indirilemedi. Son hata: {last_err}")
    })?;

    let exe_bytes = tokio::task::spawn_blocking(move || extract_duckdb_exe_from_zip(&zip_bytes))
        .await
        .map_err(|e| format!("DuckDB arşiv çıkarma görevi başarısız: {e}"))??;

    let target_bin = local_duckdb_bin_path();
    if let Some(parent) = target_bin.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("DuckDB bin klasörü oluşturulamadı: {e}"))?;
    }

    let tmp_bin = target_bin.with_extension("exe.tmp");
    std::fs::write(&tmp_bin, &exe_bytes)
        .map_err(|e| format!("duckdb.exe diske yazılamadı: {e}"))?;
    if target_bin.exists() {
        let _ = std::fs::remove_file(&target_bin);
    }
    std::fs::rename(&tmp_bin, &target_bin)
        .map_err(|e| format!("duckdb.exe taşınamadı: {e}"))?;

    try_copy_to_dev_resources(&target_bin);
    verify_duckdb_version(&target_bin).await?;

    Ok(target_bin)
}

fn sql_escape_single_quotes(val: &str) -> String {
    val.replace('\'', "''")
}

/// Rewrites `s3://<bucket>/<key>` URIs in SQL to local DemoDataLake paths with forward slashes.
pub fn rewrite_demo_s3_uris(sql: &str) -> String {
    let demo_root = demo_cloud_root()
        .to_string_lossy()
        .replace('\\', "/");
    let demo_prefix = format!("{}/", demo_root.trim_end_matches('/'));

    // Case-insensitive replace for `s3://`
    let mut result = String::with_capacity(sql.len() + 64);
    let mut rest = sql;
    while let Some(idx) = rest.to_ascii_lowercase().find("s3://") {
        result.push_str(&rest[..idx]);
        result.push_str(&demo_prefix);
        rest = &rest[idx + 5..];
    }
    result.push_str(rest);
    result
}

fn parse_s3_endpoint_for_duckdb(account: &S3Account) -> (String, bool) {
    let raw = account.endpoint.trim();
    if raw.is_empty() {
        let region = if account.region.trim().is_empty() {
            "us-east-1"
        } else {
            account.region.trim()
        };
        return (format!("s3.{region}.amazonaws.com"), true);
    }

    let lower = raw.to_ascii_lowercase();
    let (use_ssl, without_scheme) = if lower.starts_with("https://") {
        (true, &raw[8..])
    } else if lower.starts_with("http://") {
        (false, &raw[7..])
    } else {
        let is_local = lower.starts_with("127.0.0.1") || lower.starts_with("localhost");
        (!is_local, raw)
    };

    let clean_host = without_scheme
        .split('/')
        .next()
        .unwrap_or(without_scheme)
        .trim()
        .to_string();

    (clean_host, use_ssl)
}

fn build_httpfs_setup_sql(account: &S3Account) -> String {
    let (endpoint, use_ssl) = parse_s3_endpoint_for_duckdb(account);
    let region = if account.region.trim().is_empty() {
        "us-east-1"
    } else {
        account.region.trim()
    };
    let url_style = if account.use_path_style {
        "path"
    } else {
        "vhost"
    };

    let mut secret_parts = vec![
        "TYPE S3".to_string(),
        format!("KEY_ID '{}'", sql_escape_single_quotes(account.access_key_id.trim())),
        format!("SECRET '{}'", sql_escape_single_quotes(account.secret_access_key.trim())),
        format!("REGION '{}'", sql_escape_single_quotes(region)),
        format!("ENDPOINT '{}'", sql_escape_single_quotes(&endpoint)),
        format!("URL_STYLE '{url_style}'"),
        format!("USE_SSL {}", if use_ssl { "true" } else { "false" }),
    ];

    if !account.session_token.trim().is_empty() {
        secret_parts.push(format!(
            "SESSION_TOKEN '{}'",
            sql_escape_single_quotes(account.session_token.trim())
        ));
    }

    format!(
        "INSTALL httpfs;\nLOAD httpfs;\nCREATE OR REPLACE SECRET novas3_s3 ({});\n",
        secret_parts.join(", ")
    )
}

fn json_value_to_cell(v: &Value) -> String {
    match v {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        Value::Array(_) | Value::Object(_) => v.to_string(),
    }
}

fn infer_column_type(values: &[&Value]) -> String {
    let mut saw_int = false;
    let mut saw_float = false;
    let mut saw_bool = false;
    let mut saw_string = false;
    let mut saw_complex = false;

    for v in values {
        match v {
            Value::Null => {}
            Value::Bool(_) => saw_bool = true,
            Value::Number(n) => {
                if n.is_i64() || n.is_u64() {
                    saw_int = true;
                } else {
                    saw_float = true;
                }
            }
            Value::String(_) => saw_string = true,
            Value::Array(_) | Value::Object(_) => saw_complex = true,
        }
    }

    if saw_string || (saw_bool && (saw_int || saw_float)) {
        "VARCHAR".to_string()
    } else if saw_complex {
        "JSON".to_string()
    } else if saw_float {
        "DOUBLE".to_string()
    } else if saw_int {
        "BIGINT".to_string()
    } else if saw_bool {
        "BOOLEAN".to_string()
    } else {
        "VARCHAR".to_string()
    }
}

struct OrderedJsonRow(Vec<(String, Value)>);

impl<'de> Deserialize<'de> for OrderedJsonRow {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct RowVisitor;
        impl<'de> Visitor<'de> for RowVisitor {
            type Value = OrderedJsonRow;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON object representing a DuckDB result row")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut fields = Vec::new();
                while let Some((key, value)) = map.next_entry::<String, Value>()? {
                    fields.push((key, value));
                }
                Ok(OrderedJsonRow(fields))
            }
        }
        deserializer.deserialize_map(RowVisitor)
    }
}

fn parse_duckdb_json_output(
    stdout: &str,
    max_rows: usize,
) -> Result<(Vec<DuckDbColumn>, Vec<Vec<String>>), String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }

    // Isolate the last JSON array if multiple statements emitted output
    let json_slice = if trimmed.starts_with('[') {
        trimmed
    } else if let Some(last_bracket) = trimmed.rfind("\n[") {
        &trimmed[last_bracket + 1..]
    } else {
        trimmed
    };

    if let Ok(ordered_rows) = serde_json::from_str::<Vec<OrderedJsonRow>>(json_slice) {
        if ordered_rows.is_empty() {
            return Ok((Vec::new(), Vec::new()));
        }

        let mut col_names: Vec<String> = Vec::new();
        let mut seen_cols: HashSet<String> = HashSet::new();

        for row in ordered_rows.iter().take(max_rows) {
            for (k, _) in &row.0 {
                if seen_cols.insert(k.clone()) {
                    col_names.push(k.clone());
                }
            }
        }

        let columns: Vec<DuckDbColumn> = col_names
            .iter()
            .map(|name| {
                let col_vals: Vec<&Value> = ordered_rows
                    .iter()
                    .take(max_rows)
                    .filter_map(|r| r.0.iter().find(|(k, _)| k == name).map(|(_, v)| v))
                    .collect();
                DuckDbColumn {
                    name: name.clone(),
                    data_type: infer_column_type(&col_vals),
                }
            })
            .collect();

        let mut rows = Vec::with_capacity(ordered_rows.len().min(max_rows));
        for row in ordered_rows.into_iter().take(max_rows) {
            let cells = col_names
                .iter()
                .map(|c| {
                    row.0
                        .iter()
                        .find(|(k, _)| k == c)
                        .map(|(_, v)| json_value_to_cell(v))
                        .unwrap_or_else(|| "NULL".to_string())
                })
                .collect();
            rows.push(cells);
        }

        return Ok((columns, rows));
    }

    let parsed: Value = serde_json::from_str::<Value>(json_slice).map_err(|e| {
        format!("DuckDB JSON çıktısı ayrıştırılamadı: {e} (ham: {trimmed})")
    })?;

    match parsed {
        Value::Array(items) => {
            if items.is_empty() {
                return Ok((Vec::new(), Vec::new()));
            }
            let vals: Vec<&Value> = items.iter().take(max_rows).collect();
            let col_type = infer_column_type(&vals);
            let rows = vals.into_iter().map(|v| vec![json_value_to_cell(v)]).collect();
            Ok((
                vec![DuckDbColumn {
                    name: "value".to_string(),
                    data_type: col_type,
                }],
                rows,
            ))
        }
        other => Ok((
            vec![DuckDbColumn {
                name: "result".to_string(),
                data_type: infer_column_type(&[&other]),
            }],
            vec![vec![json_value_to_cell(&other)]],
        )),
    }
}

struct TempSqlFileGuard(PathBuf);

impl Drop for TempSqlFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Executes a SQL query via embedded/provisioned `duckdb.exe`.
/// Supports `DemoDataLake` (`s3://` -> local `%LOCALAPPDATA%\NovaS3_v3\DemoCloud`) and real S3/MinIO via `httpfs`.
pub async fn execute_duckdb_sql(
    account: &S3Account,
    sql: &str,
    max_rows: usize,
) -> Result<DuckDbQueryResult, String> {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err("SQL sorgusu boş olamaz.".to_string());
    }

    let effective_max_rows = if max_rows == 0 {
        DEFAULT_MAX_SQL_ROWS
    } else {
        max_rows
    };

    let duckdb_exe = ensure_duckdb_binary().await?;
    let engine_version = verify_duckdb_version(&duckdb_exe)
        .await
        .unwrap_or_else(|_| "DuckDB".to_string());

    let is_demo = account.provider == S3ProviderType::DemoDataLake;
    let used_remote_httpfs = !is_demo;

    let user_sql = if is_demo {
        rewrite_demo_s3_uris(trimmed)
    } else {
        trimmed.to_string()
    };

    let mut script = String::new();
    // Suppress setup statement output (like `INSTALL httpfs` / `CREATE SECRET` Success=true)
    // before switching to JSON mode for the user query.
    script.push_str(".mode trash\n");
    if used_remote_httpfs {
        script.push_str(&build_httpfs_setup_sql(account));
    }
    script.push_str(".mode json\n");
    script.push_str(&user_sql);
    if !user_sql.ends_with(';') {
        script.push(';');
    }
    script.push('\n');

    let tmp_dir = std::env::temp_dir().join("novas3_duckdb");
    std::fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Geçici DuckDB dizini oluşturulamadı: {e}"))?;
    let script_path = tmp_dir.join(format!("query_{}.sql", Uuid::new_v4()));
    std::fs::write(&script_path, script.as_bytes())
        .map_err(|e| format!("Geçici SQL dosyası yazılamadı: {e}"))?;
    let _cleanup = TempSqlFileGuard(script_path.clone());

    let started = Instant::now();
    let mut cmd = tokio::process::Command::new(&duckdb_exe);
    cmd.arg("-init")
        .arg("NUL")
        .arg("-batch")
        .arg("-f")
        .arg(&script_path);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = tokio::time::timeout(Duration::from_secs(120), cmd.output())
        .await
        .map_err(|_| "DuckDB SQL sorgusu zaman aşımına uğradı (120 sn).".to_string())?
        .map_err(|e| format!("DuckDB süreci başlatılamadı: {e}"))?;

    let execution_ms = started.elapsed().as_millis() as u64;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        return Err(if stderr.is_empty() {
            format!("DuckDB hatası ({})", output.status)
        } else {
            format!("DuckDB SQL hatası: {stderr}")
        });
    }

    let (columns, rows) = parse_duckdb_json_output(&stdout, effective_max_rows)?;
    let row_count = rows.len();

    let engine_info = format!(
        "{} ({})",
        engine_version,
        if used_remote_httpfs {
            "httpfs S3 Range"
        } else {
            "Local DemoDataLake"
        }
    );

    Ok(DuckDbQueryResult {
        columns,
        rows,
        row_count,
        execution_ms,
        engine_info,
        sql_executed: user_sql,
        used_remote_httpfs,
    })
}

/// Formats bytes as a 16-byte canonical hex + ASCII dump capped at `max_bytes`.
pub fn format_hex_dump(data: &[u8], max_bytes: usize) -> String {
    if data.is_empty() {
        return "(0 bytes)".to_string();
    }

    let limit = data.len().min(max_bytes);
    let slice = &data[..limit];
    let mut out = String::with_capacity((limit / 16 + 1) * 78);

    for (chunk_idx, chunk) in slice.chunks(16).enumerate() {
        let offset = chunk_idx * 16;
        out.push_str(&format!("{offset:08x}  "));

        for i in 0..16 {
            if i == 8 {
                out.push(' ');
            }
            if let Some(b) = chunk.get(i) {
                out.push_str(&format!("{b:02x} "));
            } else {
                out.push_str("   ");
            }
        }

        out.push_str(" |");
        for &b in chunk {
            if (0x20..=0x7e).contains(&b) {
                out.push(b as char);
            } else {
                out.push('.');
            }
        }
        out.push('|');
        if (chunk_idx + 1) * 16 < limit {
            out.push('\n');
        }
    }

    if data.len() > max_bytes {
        out.push_str(&format!(
            "\n... ({} byte daha var, toplam {} byte)",
            data.len() - max_bytes,
            data.len()
        ));
    }

    out
}

fn file_extension_lower(file_name: &str) -> String {
    Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default()
}

fn detect_csv_delimiter(data: &[u8], is_tsv: bool) -> u8 {
    let text = String::from_utf8_lossy(&data[..data.len().min(8192)]);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(5)
        .collect();

    if lines.is_empty() {
        return if is_tsv { b'\t' } else { b',' };
    }

    let candidates: &[u8] = if is_tsv {
        b"\t,;|"
    } else {
        b",;\t|"
    };

    let mut best_delim = if is_tsv { b'\t' } else { b',' };
    let mut best_score: isize = -1;

    for &delim in candidates {
        let ch = delim as char;
        let counts: Vec<usize> = lines.iter().map(|l| l.matches(ch).count()).collect();
        let first = counts[0];
        if first == 0 {
            continue;
        }
        let consistent = counts.iter().all(|&c| c == first);
        let score = (first as isize) * 10 + if consistent { 100 } else { 0 };
        if score > best_score {
            best_score = score;
            best_delim = delim;
        }
    }

    best_delim
}

fn infer_text_column_type(samples: &[&str]) -> String {
    let mut non_empty = 0usize;
    let mut all_int = true;
    let mut all_float = true;
    let mut all_bool = true;

    for s in samples {
        let t = s.trim();
        if t.is_empty() || t.eq_ignore_ascii_case("null") || t.eq_ignore_ascii_case("na") {
            continue;
        }
        non_empty += 1;
        if t.parse::<i64>().is_err() {
            all_int = false;
        }
        if t.parse::<f64>().is_err() {
            all_float = false;
        }
        if !matches!(t.to_ascii_lowercase().as_str(), "true" | "false") {
            all_bool = false;
        }
    }

    if non_empty == 0 {
        "VARCHAR".to_string()
    } else if all_int {
        "BIGINT".to_string()
    } else if all_float {
        "DOUBLE".to_string()
    } else if all_bool {
        "BOOLEAN".to_string()
    } else {
        "VARCHAR".to_string()
    }
}

fn preview_csv(file_name: &str, data: &[u8], is_tsv: bool) -> DataPreviewResult {
    let delim = detect_csv_delimiter(data, is_tsv);
    let delim_label = match delim {
        b'\t' => "TAB",
        b';' => ";",
        b'|' => "|",
        _ => ",",
    };
    let text_content = String::from_utf8_lossy(data).into_owned();
    let hex_dump_content = format_hex_dump(data, DEFAULT_HEX_BYTES);

    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delim)
        .flexible(true)
        .has_headers(true)
        .from_reader(data);

    let columns: Vec<String> = match reader.headers() {
        Ok(h) => h.iter().map(|s| s.to_string()).collect(),
        Err(e) => {
            return DataPreviewResult {
                kind: PreviewKind::Text,
                title: file_name.to_string(),
                subtitle: format!("CSV ayrıştırılamadı ({e}) · metin olarak açıldı"),
                schema_summary: String::new(),
                columns: Vec::new(),
                column_types: Vec::new(),
                rows: Vec::new(),
                total_row_estimate: text_content.lines().count(),
                text_content,
                language: "plaintext".to_string(),
                hex_dump_content,
                image_data_url: None,
                is_editable_text: true,
                byte_length: data.len(),
            };
        }
    };

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut total_rows = 0usize;

    for rec in reader.records() {
        total_rows += 1;
        if rows.len() < MAX_PREVIEW_ROWS {
            if let Ok(r) = rec {
                let mut row: Vec<String> = (0..columns.len())
                    .map(|idx| r.get(idx).unwrap_or("").to_string())
                    .collect();
                if r.len() > columns.len() {
                    for extra in r.iter().skip(columns.len()) {
                        row.push(extra.to_string());
                    }
                }
                rows.push(row);
            }
        }
    }

    let column_types: Vec<String> = (0..columns.len())
        .map(|col_idx| {
            let samples: Vec<&str> = rows
                .iter()
                .take(50)
                .filter_map(|r| r.get(col_idx).map(String::as_str))
                .collect();
            infer_text_column_type(&samples)
        })
        .collect();

    let schema_summary = columns
        .iter()
        .zip(&column_types)
        .map(|(c, t)| format!("{c}: {t}"))
        .collect::<Vec<_>>()
        .join(" · ");

    DataPreviewResult {
        kind: PreviewKind::Table,
        title: file_name.to_string(),
        subtitle: format!(
            "{} · Ayırıcı '{}' · {} satır · {} sütun",
            if is_tsv { "TSV Tablo" } else { "CSV Tablo" },
            delim_label,
            total_rows,
            columns.len()
        ),
        schema_summary,
        columns,
        column_types,
        rows,
        total_row_estimate: total_rows,
        text_content,
        language: "plaintext".to_string(),
        hex_dump_content,
        image_data_url: None,
        is_editable_text: true,
        byte_length: data.len(),
    }
}

fn preview_parquet(file_name: &str, data: &[u8]) -> DataPreviewResult {
    let hex_dump_content = format_hex_dump(data, DEFAULT_HEX_BYTES);
    let raw_bytes = Bytes::copy_from_slice(data);

    let file_reader = match SerializedFileReader::new(raw_bytes.clone()) {
        Ok(r) => r,
        Err(e) => {
            return DataPreviewResult {
                kind: PreviewKind::Binary,
                title: file_name.to_string(),
                subtitle: format!("Parquet metadata okunamadı: {e}"),
                schema_summary: String::new(),
                columns: Vec::new(),
                column_types: Vec::new(),
                rows: Vec::new(),
                total_row_estimate: 0,
                text_content: String::new(),
                language: "plaintext".to_string(),
                hex_dump_content,
                image_data_url: None,
                is_editable_text: false,
                byte_length: data.len(),
            };
        }
    };

    let meta = file_reader.metadata();
    let num_row_groups = meta.num_row_groups();
    let total_row_estimate = meta.file_metadata().num_rows().max(0) as usize;

    let builder = match ParquetRecordBatchReaderBuilder::try_new(raw_bytes) {
        Ok(b) => b,
        Err(e) => {
            return DataPreviewResult {
                kind: PreviewKind::Binary,
                title: file_name.to_string(),
                subtitle: format!("Parquet Arrow okuyucu başlatılamadı: {e}"),
                schema_summary: String::new(),
                columns: Vec::new(),
                column_types: Vec::new(),
                rows: Vec::new(),
                total_row_estimate,
                text_content: String::new(),
                language: "plaintext".to_string(),
                hex_dump_content,
                image_data_url: None,
                is_editable_text: false,
                byte_length: data.len(),
            };
        }
    };

    let arrow_schema = builder.schema().clone();
    let columns: Vec<String> = arrow_schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let column_types: Vec<String> = arrow_schema
        .fields()
        .iter()
        .map(|f| format!("{:?}", f.data_type()))
        .collect();

    let schema_summary = arrow_schema
        .fields()
        .iter()
        .map(|f| format!("{}: {:?}", f.name(), f.data_type()))
        .collect::<Vec<_>>()
        .join(", ");

    let mut rows: Vec<Vec<String>> = Vec::new();
    let reader = match builder.with_batch_size(MAX_PREVIEW_ROWS).build() {
        Ok(r) => r,
        Err(e) => {
            return DataPreviewResult {
                kind: PreviewKind::Table,
                title: file_name.to_string(),
                subtitle: format!("Parquet satırları okunamadı: {e}"),
                schema_summary,
                columns,
                column_types,
                rows,
                total_row_estimate,
                text_content: String::new(),
                language: "plaintext".to_string(),
                hex_dump_content,
                image_data_url: None,
                is_editable_text: false,
                byte_length: data.len(),
            };
        }
    };

    let fmt_opts = FormatOptions::default().with_null("NULL");
    for batch_res in reader {
        if rows.len() >= MAX_PREVIEW_ROWS {
            break;
        }
        if let Ok(batch) = batch_res {
            let formatters: Vec<Option<ArrayFormatter<'_>>> = (0..batch.num_columns())
                .map(|c| ArrayFormatter::try_new(batch.column(c).as_ref(), &fmt_opts).ok())
                .collect();

            for row_idx in 0..batch.num_rows() {
                if rows.len() >= MAX_PREVIEW_ROWS {
                    break;
                }
                let mut row = Vec::with_capacity(batch.num_columns());
                for fmt_opt in &formatters {
                    let val = match fmt_opt {
                        Some(f) => f.value(row_idx).to_string(),
                        None => "<err>".to_string(),
                    };
                    row.push(val);
                }
                rows.push(row);
            }
        }
    }

    // Build CSV overview text
    let mut csv_overview = String::new();
    csv_overview.push_str(&columns.join(","));
    csv_overview.push('\n');
    for r in &rows {
        let escaped: Vec<String> = r
            .iter()
            .map(|c| {
                if c.contains(',') || c.contains('"') || c.contains('\n') {
                    format!("\"{}\"", c.replace('"', "\"\""))
                } else {
                    c.clone()
                }
            })
            .collect();
        csv_overview.push_str(&escaped.join(","));
        csv_overview.push('\n');
    }

    DataPreviewResult {
        kind: PreviewKind::Table,
        title: file_name.to_string(),
        subtitle: format!(
            "Apache Parquet · {} sütun · {} toplam satır · {} row group",
            columns.len(),
            total_row_estimate,
            num_row_groups
        ),
        schema_summary,
        columns,
        column_types,
        rows,
        total_row_estimate,
        text_content: csv_overview,
        language: "plaintext".to_string(),
        hex_dump_content,
        image_data_url: None,
        is_editable_text: false,
        byte_length: data.len(),
    }
}

fn preview_image(file_name: &str, data: &[u8], ext: &str) -> DataPreviewResult {
    let hex_dump_content = format_hex_dump(data, DEFAULT_HEX_BYTES);

    if ext == "svg" {
        let text_content = String::from_utf8_lossy(data).into_owned();
        let data_url = format!(
            "data:image/svg+xml;base64,{}",
            BASE64_STANDARD.encode(data)
        );
        return DataPreviewResult {
            kind: PreviewKind::Image,
            title: file_name.to_string(),
            subtitle: format!("SVG Vektör Görsel · {} byte", data.len()),
            schema_summary: "image/svg+xml".to_string(),
            columns: Vec::new(),
            column_types: Vec::new(),
            rows: Vec::new(),
            total_row_estimate: 0,
            text_content,
            language: "xml".to_string(),
            hex_dump_content,
            image_data_url: Some(data_url),
            is_editable_text: true,
            byte_length: data.len(),
        };
    }

    let mime = match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    };

    let dims = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok());

    let (subtitle, schema_summary) = match dims {
        Some((w, h)) => (
            format!("{} Görsel · {} x {} px · {} byte", ext.to_ascii_uppercase(), w, h, data.len()),
            format!("{mime} · {w}x{h}"),
        ),
        None => (
            format!("{} Görsel · {} byte (boyut okunamadı)", ext.to_ascii_uppercase(), data.len()),
            mime.to_string(),
        ),
    };

    let data_url = format!("data:{mime};base64,{}", BASE64_STANDARD.encode(data));

    DataPreviewResult {
        kind: PreviewKind::Image,
        title: file_name.to_string(),
        subtitle,
        schema_summary,
        columns: Vec::new(),
        column_types: Vec::new(),
        rows: Vec::new(),
        total_row_estimate: 0,
        text_content: String::new(),
        language: "plaintext".to_string(),
        hex_dump_content,
        image_data_url: Some(data_url),
        is_editable_text: false,
        byte_length: data.len(),
    }
}

fn preview_encrypted(file_name: &str, data: &[u8]) -> DataPreviewResult {
    let hex_dump_content = format_hex_dump(data, DEFAULT_HEX_BYTES);

    let (subtitle, schema_summary, details) = if data.starts_with(b"NS3G") {
        if data.len() >= 37 {
            let version = data[4];
            let salt_hex = hex::encode(&data[5..21]);
            let nonce_hex = hex::encode(&data[21..33]);
            let chunk_size = u32::from_le_bytes([data[33], data[34], data[35], data[36]]);
            let payload_len = data.len() - 37;
            (
                format!("NovaS3 CSE v{version} (NS3G · AES-256-GCM + Argon2id) · {} byte", data.len()),
                "NS3G · AES-256-GCM · Argon2id".to_string(),
                format!(
                    "Format: NS3G v{version} (Chunked Authenticated Encryption)\n\
                     Cipher: AES-256-GCM (per-chunk XOR nonce + AAD)\n\
                     KDF: Argon2id\n\
                     Salt (16B): {salt_hex}\n\
                     Base Nonce (12B): {nonce_hex}\n\
                     Chunk Size: {chunk_size} bytes\n\
                     Encrypted Payload: {payload_len} bytes"
                ),
            )
        } else {
            (
                format!("NovaS3 NS3G (Eksik Başlık · {} byte)", data.len()),
                "NS3G · AES-256-GCM".to_string(),
                format!("NS3G magic algılandı fakat başlık 37 byte'tan kısa ({} byte).", data.len()),
            )
        }
    } else if data.starts_with(b"NS3E") {
        if data.len() >= 36 {
            let salt_hex = hex::encode(&data[4..20]);
            let iv_hex = hex::encode(&data[20..36]);
            let payload_len = data.len() - 36;
            (
                format!("NovaS3 Legacy CSE (NS3E · AES-256-CBC + PBKDF2) · {} byte", data.len()),
                "NS3E · AES-256-CBC · PBKDF2-HMAC-SHA256".to_string(),
                format!(
                    "Format: NS3E Legacy v1\n\
                     Cipher: AES-256-CBC + PKCS7\n\
                     KDF: PBKDF2-HMAC-SHA256 (100,000 iterations)\n\
                     Salt (16B): {salt_hex}\n\
                     IV (16B): {iv_hex}\n\
                     Encrypted Payload: {payload_len} bytes"
                ),
            )
        } else {
            (
                format!("NovaS3 NS3E (Eksik Başlık · {} byte)", data.len()),
                "NS3E · AES-256-CBC".to_string(),
                format!("NS3E magic algılandı fakat başlık 36 byte'tan kısa ({} byte).", data.len()),
            )
        }
    } else {
        (
            format!("Şifreli Dosya (.enc) · {} byte", data.len()),
            "Encrypted Binary Payload".to_string(),
            format!(
                "Bilinmeyen şifreli yük ({} byte).\nÖnizleme için AES-256-GCM / NS3E parolası ile indirip çözün.",
                data.len()
            ),
        )
    };

    DataPreviewResult {
        kind: PreviewKind::Encrypted,
        title: file_name.to_string(),
        subtitle,
        schema_summary,
        columns: Vec::new(),
        column_types: Vec::new(),
        rows: Vec::new(),
        total_row_estimate: 0,
        text_content: details,
        language: "plaintext".to_string(),
        hex_dump_content,
        image_data_url: None,
        is_editable_text: false,
        byte_length: data.len(),
    }
}

fn monaco_language_for_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "json" | "jsonl" | "ndjson" => Some("json"),
        "xml" | "xsd" | "xsl" => Some("xml"),
        "yaml" | "yml" => Some("yaml"),
        "toml" => Some("ini"),
        "sql" => Some("sql"),
        "md" | "markdown" => Some("markdown"),
        "txt" | "log" | "ini" | "conf" | "env" => Some("plaintext"),
        "rs" => Some("rust"),
        "ts" | "tsx" => Some("typescript"),
        "js" | "jsx" | "mjs" | "cjs" => Some("javascript"),
        "py" => Some("python"),
        "css" | "scss" => Some("css"),
        "html" | "htm" => Some("html"),
        "sh" | "bash" => Some("shell"),
        "ps1" => Some("powershell"),
        _ => None,
    }
}

fn preview_text(file_name: &str, data: &[u8], ext: &str, language: &str) -> DataPreviewResult {
    let hex_dump_content = format_hex_dump(data, DEFAULT_HEX_BYTES);
    let raw_text = String::from_utf8_lossy(data).into_owned();

    let (text_content, pretty_note) = if ext == "json" {
        match serde_json::from_str::<Value>(&raw_text) {
            Ok(val) => match serde_json::to_string_pretty(&val) {
                Ok(pretty) => (pretty, " · JSON biçimlendirildi"),
                Err(_) => (raw_text, ""),
            },
            Err(_) => (raw_text, ""),
        }
    } else {
        (raw_text, "")
    };

    let line_count = text_content.lines().count();

    DataPreviewResult {
        kind: PreviewKind::Text,
        title: file_name.to_string(),
        subtitle: format!(
            "{} · {} satır · {} byte{}",
            language.to_ascii_uppercase(),
            line_count,
            data.len(),
            pretty_note
        ),
        schema_summary: format!("text/{language}"),
        columns: Vec::new(),
        column_types: Vec::new(),
        rows: Vec::new(),
        total_row_estimate: line_count,
        text_content,
        language: language.to_string(),
        hex_dump_content,
        image_data_url: None,
        is_editable_text: true,
        byte_length: data.len(),
    }
}

/// Fast native object preview dispatcher for Parquet, CSV/TSV, Images, NS3G/NS3E Encrypted,
/// structured/source text files, and binary Hex Dump fallback.
pub fn preview_bytes(file_name: &str, data: &[u8]) -> DataPreviewResult {
    let ext = file_extension_lower(file_name);

    // Magic-byte priority for NovaS3 CSE payloads even without `.enc`
    if data.starts_with(b"NS3G") || data.starts_with(b"NS3E") || ext == "enc" {
        return preview_encrypted(file_name, data);
    }

    if ext == "parquet" || (ext.is_empty() && data.starts_with(b"PAR1")) {
        return preview_parquet(file_name, data);
    }

    if ext == "csv" || ext == "tsv" {
        return preview_csv(file_name, data, ext == "tsv");
    }

    if matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg"
    ) {
        return preview_image(file_name, data, &ext);
    }

    if let Some(lang) = monaco_language_for_ext(&ext) {
        return preview_text(file_name, data, &ext, lang);
    }

    DataPreviewResult {
        kind: PreviewKind::Binary,
        title: file_name.to_string(),
        subtitle: format!("İkili Dosya (Hex Dump) · {} byte", data.len()),
        schema_summary: "application/octet-stream".to_string(),
        columns: Vec::new(),
        column_types: Vec::new(),
        rows: Vec::new(),
        total_row_estimate: 0,
        text_content: String::new(),
        language: "plaintext".to_string(),
        hex_dump_content: format_hex_dump(data, DEFAULT_HEX_BYTES),
        image_data_url: None,
        is_editable_text: false,
        byte_length: data.len(),
    }
}

fn write_parquet_batch(path: &Path, batch: RecordBatch, compression: Compression) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Parquet hedef dizini oluşturulamadı ({}): {e}", parent.display()))?;
    }

    let file = std::fs::File::create(path)
        .map_err(|e| format!("Parquet dosyası oluşturulamadı ({}): {e}", path.display()))?;

    let props = WriterProperties::builder()
        .set_compression(compression)
        .build();

    let mut writer = ArrowWriter::try_new(file, batch.schema(), Some(props))
        .map_err(|e| format!("ArrowWriter başlatılamadı: {e}"))?;
    writer
        .write(&batch)
        .map_err(|e| format!("Parquet batch yazılamadı: {e}"))?;
    writer
        .close()
        .map_err(|e| format!("Parquet writer kapatılamadı: {e}"))?;
    Ok(())
}

/// Writes a sample NovaS3 cluster telemetry Parquet file (ZSTD compressed) for DemoDataLake and E2E tests.
pub fn write_sample_telemetry_parquet(path: &Path) -> Result<(), String> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("NodeId", DataType::Utf8, false),
        Field::new("Region", DataType::Utf8, false),
        Field::new("Cluster", DataType::Utf8, false),
        Field::new("BandwidthGbps", DataType::Float64, false),
        Field::new("ReadIops", DataType::Int64, false),
        Field::new("WriteIops", DataType::Int64, false),
        Field::new("CpuPct", DataType::Float64, false),
        Field::new("DiskUsedPct", DataType::Float64, false),
        Field::new("Timestamp", DataType::Utf8, false),
    ]));

    let node_ids = StringArray::from(vec![
        "node-eu-01", "node-eu-02", "node-eu-03", "node-eu-04",
        "node-us-01", "node-us-02", "node-us-03",
        "node-ap-01", "node-ap-02",
        "node-tr-01", "node-tr-02", "node-tr-03",
    ]);
    let regions = StringArray::from(vec![
        "eu-central-1", "eu-central-1", "eu-central-1", "eu-central-1",
        "us-east-1", "us-east-1", "us-east-1",
        "ap-southeast-1", "ap-southeast-1",
        "eu-south-2", "eu-south-2", "eu-south-2",
    ]);
    let clusters = StringArray::from(vec![
        "minio-ec4-frankfurt", "minio-ec4-frankfurt", "minio-ec4-frankfurt", "minio-ec4-frankfurt",
        "aws-lake-virginia", "aws-lake-virginia", "aws-lake-virginia",
        "r2-edge-singapore", "r2-edge-singapore",
        "novas3-local-pool", "novas3-local-pool", "novas3-local-pool",
    ]);
    let bandwidth = Float64Array::from(vec![
        24.5, 25.5, 22.0, 28.0,
        40.0, 38.0, 42.0,
        18.5, 21.5,
        12.0, 14.0, 13.0,
    ]);
    let read_iops = Int64Array::from(vec![
        14200, 15800, 13100, 16900,
        21000, 19500, 22500,
        9800, 10200,
        8400, 9100, 8500,
    ]);
    let write_iops = Int64Array::from(vec![
        6100, 6400, 5900, 7200,
        9400, 8800, 9900,
        4300, 4600,
        3800, 4100, 3900,
    ]);
    let cpu_pct = Float64Array::from(vec![
        34.2, 38.7, 29.4, 41.1,
        52.3, 48.9, 55.0,
        27.6, 31.2,
        19.8, 22.4, 21.0,
    ]);
    let disk_used_pct = Float64Array::from(vec![
        61.5, 62.0, 60.8, 63.1,
        74.0, 72.5, 75.2,
        44.1, 45.8,
        36.4, 37.1, 36.9,
    ]);
    let timestamps = StringArray::from(vec![
        "2026-12-10T18:00:00Z", "2026-12-10T18:05:00Z", "2026-12-10T18:10:00Z", "2026-12-10T18:15:00Z",
        "2026-12-10T18:00:00Z", "2026-12-10T18:05:00Z", "2026-12-10T18:10:00Z",
        "2026-12-10T18:00:00Z", "2026-12-10T18:05:00Z",
        "2026-12-10T18:00:00Z", "2026-12-10T18:05:00Z", "2026-12-10T18:10:00Z",
    ]);

    let batch = RecordBatch::try_new(
        schema,
        vec![
            Arc::new(node_ids) as ArrayRef,
            Arc::new(regions) as ArrayRef,
            Arc::new(clusters) as ArrayRef,
            Arc::new(bandwidth) as ArrayRef,
            Arc::new(read_iops) as ArrayRef,
            Arc::new(write_iops) as ArrayRef,
            Arc::new(cpu_pct) as ArrayRef,
            Arc::new(disk_used_pct) as ArrayRef,
            Arc::new(timestamps) as ArrayRef,
        ],
    )
    .map_err(|e| format!("Telemetry RecordBatch oluşturulamadı: {e}"))?;

    write_parquet_batch(path, batch, Compression::ZSTD(Default::default()))
}

/// Writes a sample enterprise orders Parquet file (Snappy compressed) for DemoDataLake and SQL analytics.
pub fn write_sample_orders_parquet(path: &Path) -> Result<(), String> {
    let schema = Arc::new(Schema::new(vec![
        Field::new("OrderId", DataType::Utf8, false),
        Field::new("CustomerId", DataType::Utf8, false),
        Field::new("Region", DataType::Utf8, false),
        Field::new("Category", DataType::Utf8, false),
        Field::new("Product", DataType::Utf8, false),
        Field::new("Quantity", DataType::Int64, false),
        Field::new("UnitPriceUsd", DataType::Float64, false),
        Field::new("TotalUsd", DataType::Float64, false),
        Field::new("Status", DataType::Utf8, false),
        Field::new("OrderDate", DataType::Utf8, false),
    ]));

    let order_ids = StringArray::from(vec![
        "ORD-2026-1001", "ORD-2026-1002", "ORD-2026-1003", "ORD-2026-1004",
        "ORD-2026-1005", "ORD-2026-1006", "ORD-2026-1007", "ORD-2026-1008",
        "ORD-2026-1009", "ORD-2026-1010",
    ]);
    let customer_ids = StringArray::from(vec![
        "CUST-401", "CUST-218", "CUST-401", "CUST-775",
        "CUST-109", "CUST-884", "CUST-218", "CUST-912",
        "CUST-530", "CUST-775",
    ]);
    let regions = StringArray::from(vec![
        "eu-central-1", "us-east-1", "eu-central-1", "ap-southeast-1",
        "eu-south-2", "us-east-1", "us-east-1", "eu-central-1",
        "eu-south-2", "ap-southeast-1",
    ]);
    let categories = StringArray::from(vec![
        "Storage", "Compute", "Analytics", "Storage",
        "Security", "Networking", "Analytics", "Compute",
        "Storage", "Security",
    ]);
    let products = StringArray::from(vec![
        "NVMe Object Pool 10TB", "GPU Inference Node", "DuckDB Lakehouse Pack", "Cold Glacier Vault",
        "HSM KMS Key Ring", "100GbE Direct Connect", "Parquet Stream Engine", "Arm64 Worker Fleet",
        "Erasure Set 4x16TB", "Zero-Trust Audit Log",
    ]);
    let quantities = Int64Array::from(vec![2, 1, 4, 3, 2, 1, 5, 3, 2, 6]);
    let unit_prices = Float64Array::from(vec![
        1250.0, 4800.0, 650.0, 420.0,
        980.0, 2200.0, 540.0, 1600.0,
        3400.0, 310.0,
    ]);
    let totals = Float64Array::from(vec![
        2500.0, 4800.0, 2600.0, 1260.0,
        1960.0, 2200.0, 2700.0, 4800.0,
        6800.0, 1860.0,
    ]);
    let statuses = StringArray::from(vec![
        "Completed", "Completed", "Completed", "Processing",
        "Completed", "Shipped", "Completed", "Completed",
        "Shipped", "Completed",
    ]);
    let dates = StringArray::from(vec![
        "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04",
        "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08",
        "2026-12-09", "2026-12-10",
    ]);

    let batch = RecordBatch::try_new(
        schema,
        vec![
            Arc::new(order_ids) as ArrayRef,
            Arc::new(customer_ids) as ArrayRef,
            Arc::new(regions) as ArrayRef,
            Arc::new(categories) as ArrayRef,
            Arc::new(products) as ArrayRef,
            Arc::new(quantities) as ArrayRef,
            Arc::new(unit_prices) as ArrayRef,
            Arc::new(totals) as ArrayRef,
            Arc::new(statuses) as ArrayRef,
            Arc::new(dates) as ArrayRef,
        ],
    )
    .map_err(|e| format!("Orders RecordBatch oluşturulamadı: {e}"))?;

    write_parquet_batch(path, batch, Compression::SNAPPY)
}

/// Seeds sample Parquet datasets inside a DemoDataLake bucket folder if they do not exist yet.
pub fn seed_sample_parquets_if_missing(demo_bucket_dir: &Path) -> Result<(), String> {
    let telemetry_path = demo_bucket_dir.join("telemetry").join("cluster_metrics.parquet");
    if !telemetry_path.is_file() {
        write_sample_telemetry_parquet(&telemetry_path)?;
    }
    let orders_path = demo_bucket_dir.join("warehouse").join("enterprise_orders.parquet");
    if !orders_path.is_file() {
        write_sample_orders_parquet(&orders_path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demo_account() -> S3Account {
        S3Account {
            id: "demo-datalake".to_string(),
            name: "Yerel Veri Gölü Simülasyonu".to_string(),
            provider: S3ProviderType::DemoDataLake,
            endpoint: "https://s3.datalake.novas3.local".to_string(),
            region: "eu-central-1".to_string(),
            access_key_id: "AKIANOVAS3DEMOLAKE26".to_string(),
            secret_access_key: "secret".to_string(),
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
    fn test_parquet_seeder_and_preview_bytes() {
        let dir = std::env::temp_dir().join(format!("novas3_parquet_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let telemetry_path = dir.join("cluster_metrics.parquet");
        let orders_path = dir.join("enterprise_orders.parquet");

        write_sample_telemetry_parquet(&telemetry_path).expect("write telemetry parquet");
        write_sample_orders_parquet(&orders_path).expect("write orders parquet");

        let bytes = std::fs::read(&telemetry_path).expect("read telemetry parquet");
        let preview = preview_bytes("cluster_metrics.parquet", &bytes);

        assert_eq!(preview.kind, PreviewKind::Table);
        assert_eq!(preview.total_row_estimate, 12);
        assert_eq!(preview.rows.len(), 12);
        assert!(preview.columns.contains(&"Region".to_string()));
        assert!(preview.columns.contains(&"BandwidthGbps".to_string()));
        assert!(preview.columns.contains(&"ReadIops".to_string()));
        assert!(preview.schema_summary.contains("Region:"));
        assert!(preview.hex_dump_content.contains("PAR1"));
        assert!(!preview.is_editable_text);

        let orders_bytes = std::fs::read(&orders_path).expect("read orders parquet");
        let orders_preview = preview_bytes("enterprise_orders.parquet", &orders_bytes);
        assert_eq!(orders_preview.kind, PreviewKind::Table);
        assert_eq!(orders_preview.total_row_estimate, 10);
        assert!(orders_preview.columns.contains(&"OrderId".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_csv_auto_delimiter_and_preview() {
        let semicolon_csv = b"id;region;latency_ms;ok\n1;eu-central-1;12.4;true\n2;us-east-1;41.8;false\n";
        let preview = preview_bytes("metrics.csv", semicolon_csv);
        assert_eq!(preview.kind, PreviewKind::Table);
        assert!(preview.is_editable_text);
        assert_eq!(preview.columns, vec!["id", "region", "latency_ms", "ok"]);
        assert_eq!(preview.column_types, vec!["BIGINT", "VARCHAR", "DOUBLE", "BOOLEAN"]);
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.rows[0], vec!["1", "eu-central-1", "12.4", "true"]);

        let tsv_data = b"col_a\tcol_b\nalpha\t100\nbeta\t200\n";
        let tsv_preview = preview_bytes("report.tsv", tsv_data);
        assert_eq!(tsv_preview.kind, PreviewKind::Table);
        assert_eq!(tsv_preview.columns, vec!["col_a", "col_b"]);
        assert_eq!(tsv_preview.rows.len(), 2);
    }

    #[test]
    fn test_json_pretty_print_ns3g_detection_and_hex_dump() {
        let raw_json = br#"{"service":"novas3","version":3,"features":["duckdb","cse"]}"#;
        let json_preview = preview_bytes("config.json", raw_json);
        assert_eq!(json_preview.kind, PreviewKind::Text);
        assert_eq!(json_preview.language, "json");
        assert!(json_preview.is_editable_text);
        assert!(json_preview.text_content.contains('\n'));
        assert!(json_preview.text_content.contains("\"service\": \"novas3\""));

        // Synthetic 37-byte NS3G v2 header + payload
        let mut ns3g = Vec::new();
        ns3g.extend_from_slice(b"NS3G");
        ns3g.push(2); // version
        ns3g.extend_from_slice(&[0xAA; 16]); // salt
        ns3g.extend_from_slice(&[0xBB; 12]); // base_nonce
        ns3g.extend_from_slice(&65536u32.to_le_bytes()); // chunk_size
        ns3g.extend_from_slice(&[0x11, 0x22, 0x33, 0x44]); // ciphertext
        let enc_preview = preview_bytes("secret.parquet.enc", &ns3g);
        assert_eq!(enc_preview.kind, PreviewKind::Encrypted);
        assert!(enc_preview.subtitle.contains("AES-256-GCM"));
        assert!(enc_preview.text_content.contains("Chunk Size: 65536 bytes"));
        assert!(enc_preview.hex_dump_content.contains("NS3G"));

        let hex = format_hex_dump(b"Hello, NovaS3 v3!\x00\x01\xfe", 16384);
        assert!(hex.starts_with("00000000  48 65 6c 6c 6f 2c 20 4e"));
        assert!(hex.contains("|Hello, NovaS3 v3|"));

        // NS3E legacy header detection
        let mut ns3e = Vec::new();
        ns3e.extend_from_slice(b"NS3E");
        ns3e.extend_from_slice(&[0x12; 16]); // salt
        ns3e.extend_from_slice(&[0x34; 16]); // iv
        ns3e.extend_from_slice(&[0x55; 32]); // ciphertext
        let ns3e_preview = preview_bytes("legacy.bin.enc", &ns3e);
        assert_eq!(ns3e_preview.kind, PreviewKind::Encrypted);
        assert!(ns3e_preview.subtitle.contains("NS3E"));
        assert!(ns3e_preview.text_content.contains("PBKDF2-HMAC-SHA256"));
    }

    #[test]
    fn test_image_and_binary_preview() {
        // Minimal valid 1x1 PNG generated via image crate
        let img = image::RgbaImage::from_pixel(2, 3, image::Rgba([10, 20, 30, 255]));
        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .expect("encode png");

        let png_preview = preview_bytes("banner.png", &png_bytes);
        assert_eq!(png_preview.kind, PreviewKind::Image);
        assert!(png_preview.subtitle.contains("2 x 3 px"));
        assert!(png_preview
            .image_data_url
            .as_deref()
            .unwrap_or("")
            .starts_with("data:image/png;base64,"));

        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>"#;
        let svg_preview = preview_bytes("icon.svg", svg);
        assert_eq!(svg_preview.kind, PreviewKind::Image);
        assert!(svg_preview.is_editable_text);
        assert_eq!(svg_preview.language, "xml");
        assert!(svg_preview
            .image_data_url
            .as_deref()
            .unwrap_or("")
            .starts_with("data:image/svg+xml;base64,"));

        let bin_preview = preview_bytes("firmware.bin", &[0xde, 0xad, 0xbe, 0xef, 0x00]);
        assert_eq!(bin_preview.kind, PreviewKind::Binary);
        assert!(bin_preview.hex_dump_content.contains("de ad be ef 00"));
    }

    #[test]
    fn test_httpfs_secret_escaping() {
        let mut acc = demo_account();
        acc.provider = S3ProviderType::MinIO;
        acc.endpoint = "http://127.0.0.1:9000".to_string();
        acc.access_key_id = "admin'key".to_string();
        acc.secret_access_key = "sec'ret".to_string();
        acc.session_token = "tok'en".to_string();
        acc.use_path_style = true;

        let setup = build_httpfs_setup_sql(&acc);
        assert!(setup.contains("INSTALL httpfs;"));
        assert!(setup.contains("LOAD httpfs;"));
        assert!(setup.contains("KEY_ID 'admin''key'"));
        assert!(setup.contains("SECRET 'sec''ret'"));
        assert!(setup.contains("SESSION_TOKEN 'tok''en'"));
        assert!(setup.contains("URL_STYLE 'path'"));
        assert!(setup.contains("USE_SSL false"));
    }

    #[test]
    fn test_rewrite_demo_s3_uris_and_endpoint_parse() {
        let sql = "SELECT * FROM read_parquet('s3://analytics-datalake-2026/telemetry/cluster_metrics.parquet')";
        let rewritten = rewrite_demo_s3_uris(sql);
        assert!(!rewritten.contains("s3://"));
        assert!(rewritten.contains("DemoCloud/analytics-datalake-2026/telemetry/cluster_metrics.parquet"));

        let mut acc = demo_account();
        acc.provider = S3ProviderType::MinIO;
        acc.endpoint = "http://127.0.0.1:9000/".to_string();
        let (ep, ssl) = parse_s3_endpoint_for_duckdb(&acc);
        assert_eq!(ep, "127.0.0.1:9000");
        assert!(!ssl);

        acc.endpoint = "https://s3.eu-central-1.amazonaws.com".to_string();
        let (ep2, ssl2) = parse_s3_endpoint_for_duckdb(&acc);
        assert_eq!(ep2, "s3.eu-central-1.amazonaws.com");
        assert!(ssl2);
    }

    #[tokio::test]
    async fn test_ensure_duckdb_and_execute_real_parquet_sql() {
        let exe = ensure_duckdb_binary()
            .await
            .expect("ensure_duckdb_binary should locate or download duckdb.exe");
        assert!(exe.is_file());

        let dir = std::env::temp_dir().join(format!("novas3_duckdb_sql_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let parquet_path = dir.join("telemetry.parquet");
        write_sample_telemetry_parquet(&parquet_path).unwrap();

        let posix_path = parquet_path.to_string_lossy().replace('\\', "/");
        let sql = format!(
            "SELECT Region, COUNT(*) AS nodes, AVG(BandwidthGbps) AS avg_gbps \
             FROM read_parquet('{posix_path}') \
             GROUP BY Region \
             ORDER BY nodes DESC, Region ASC"
        );

        let account = demo_account();
        let res = execute_duckdb_sql(&account, &sql, 100)
            .await
            .expect("real DuckDB SQL execution should succeed");

        assert!(!res.used_remote_httpfs);
        assert_eq!(res.row_count, 4);
        assert_eq!(res.columns.len(), 3);
        assert_eq!(res.columns[0].name, "Region");
        assert_eq!(res.columns[1].name, "nodes");
        assert_eq!(res.columns[2].name, "avg_gbps");

        // eu-central-1 has 4 nodes with avg (24.5+25.5+22.0+28.0)/4 = 25.0
        assert_eq!(res.rows[0][0], "eu-central-1");
        assert_eq!(res.rows[0][1], "4");
        let avg_eu: f64 = res.rows[0][2].parse().expect("avg_gbps float");
        assert!((avg_eu - 25.0).abs() < 1e-6);

        // Scalar query test
        let scalar = execute_duckdb_sql(&account, "SELECT 42 AS answer", 10)
            .await
            .expect("scalar SQL");
        assert_eq!(scalar.row_count, 1);
        assert_eq!(scalar.rows[0], vec!["42"]);

        // Empty result query test
        let empty = execute_duckdb_sql(
            &account,
            &format!("SELECT Region FROM read_parquet('{posix_path}') WHERE 1 = 0"),
            10,
        )
        .await
        .expect("empty SQL result");
        assert_eq!(empty.row_count, 0);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
