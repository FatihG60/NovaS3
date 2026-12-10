use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

use crate::models::{S3Account, S3SyncComparisonItem, SyncStatusKind, TransferDirection};
use crate::s3_client::S3ClientService;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTransferPair {
    pub relative_key: String,
    pub object_key: String,
    pub local_path: String,
    pub direction: TransferDirection,
}

fn normalize_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        String::new()
    } else if trimmed.ends_with('/') {
        trimmed.to_string()
    } else {
        format!("{}/", trimmed)
    }
}

fn streaming_md5_hex(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("Dosya açılamadı ({:?}): {}", path, e))?;
    let mut reader = BufReader::with_capacity(65536, file);
    let mut hasher = Md5::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Dosya okunamadı ({:?}): {}", path, e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn collect_local_files(
    root: &Path,
    dir: &Path,
    out: &mut Vec<(String, PathBuf, u64)>,
) -> Result<(), String> {
    let entries =
        fs::read_dir(dir).map_err(|e| format!("Klasör okunamadı ({:?}): {}", dir, e))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("Klasör girdisi okunamadı: {}", e))?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(".novas3") || name == ".DS_Store" {
            continue;
        }
        if path.is_dir() {
            collect_local_files(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| format!("Göreli yol hesaplanamadı: {}", e))?;
            let rel_key = rel.to_string_lossy().replace('\\', "/");
            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            out.push((rel_key, path, size));
        }
    }
    Ok(())
}

/// Walks `local_folder` recursively and compares size + MD5/ETag against paginated remote objects.
pub async fn compare_directory_for_sync(
    s3: &S3ClientService,
    account: &S3Account,
    bucket: &str,
    prefix: &str,
    local_folder: &str,
) -> Result<Vec<S3SyncComparisonItem>, String> {
    let root = Path::new(local_folder);
    if !root.exists() || !root.is_dir() {
        return Err(format!("Yerel klasör bulunamadı: {}", local_folder));
    }

    let norm_prefix = normalize_prefix(prefix);
    let mut local_files = Vec::new();
    collect_local_files(root, root, &mut local_files)?;

    let remote_objects = s3
        .list_all_objects_flat(account, bucket, &norm_prefix)
        .await?;

    let mut remote_map: HashMap<String, (u64, String)> = HashMap::new();
    for obj in remote_objects {
        if obj.is_folder {
            continue;
        }
        let rel = obj
            .key
            .strip_prefix(&norm_prefix)
            .unwrap_or(&obj.key)
            .trim_start_matches('/')
            .to_string();
        if !rel.is_empty() {
            remote_map.insert(rel, (obj.size, obj.etag.trim_matches('"').to_string()));
        }
    }

    let mut result: Vec<S3SyncComparisonItem> = Vec::new();

    for (rel_key, full_path, local_size) in local_files {
        let local_hash = streaming_md5_hex(&full_path)?;
        let local_path_str = full_path.to_string_lossy().into_owned();

        if let Some((remote_size, remote_etag)) = remote_map.remove(&rel_key) {
            let is_multipart_etag = remote_etag.contains('-');
            let is_equal = if local_size != remote_size {
                false
            } else if is_multipart_etag || remote_etag.is_empty() {
                true
            } else {
                local_hash.eq_ignore_ascii_case(&remote_etag)
            };

            if is_equal {
                result.push(S3SyncComparisonItem {
                    selected: false,
                    relative_key: rel_key,
                    local_path: local_path_str,
                    local_size: local_size as i64,
                    remote_size: remote_size as i64,
                    local_hash,
                    remote_etag,
                    status: SyncStatusKind::Equal,
                    status_label: "Eşit".to_string(),
                    action_text: "Atla".to_string(),
                });
            } else {
                result.push(S3SyncComparisonItem {
                    selected: true,
                    relative_key: rel_key,
                    local_path: local_path_str,
                    local_size: local_size as i64,
                    remote_size: remote_size as i64,
                    local_hash,
                    remote_etag,
                    status: SyncStatusKind::Modified,
                    status_label: "Değişti".to_string(),
                    action_text: "Güncelle".to_string(),
                });
            }
        } else {
            result.push(S3SyncComparisonItem {
                selected: true,
                relative_key: rel_key,
                local_path: local_path_str,
                local_size: local_size as i64,
                remote_size: -1,
                local_hash,
                remote_etag: String::new(),
                status: SyncStatusKind::NewLocal,
                status_label: "Yeni Yerel".to_string(),
                action_text: "Yükle".to_string(),
            });
        }
    }

    for (rel_key, (remote_size, remote_etag)) in remote_map {
        let target_local = Path::new(local_folder)
            .join(rel_key.replace('/', std::path::MAIN_SEPARATOR_STR))
            .to_string_lossy()
            .into_owned();
        result.push(S3SyncComparisonItem {
            selected: false,
            relative_key: rel_key,
            local_path: target_local,
            local_size: -1,
            remote_size: remote_size as i64,
            local_hash: String::new(),
            remote_etag,
            status: SyncStatusKind::RemoteOnly,
            status_label: "Yalnızca Uzakta".to_string(),
            action_text: "Uzakta".to_string(),
        });
    }

    result.sort_by(|a, b| a.relative_key.cmp(&b.relative_key));
    Ok(result)
}

/// Converts selected comparison rows into concrete Upload/Download transfer pairs.
pub fn execute_sync_items(
    items: &[S3SyncComparisonItem],
    prefix: &str,
    local_folder: &str,
) -> Vec<SyncTransferPair> {
    let norm_prefix = normalize_prefix(prefix);
    let mut pairs = Vec::new();

    for item in items {
        if !item.selected {
            continue;
        }
        let clean_rel = item.relative_key.trim_start_matches('/');
        let object_key = format!("{}{}", norm_prefix, clean_rel);
        let local_path = if item.local_path.trim().is_empty() {
            Path::new(local_folder)
                .join(clean_rel.replace('/', std::path::MAIN_SEPARATOR_STR))
                .to_string_lossy()
                .into_owned()
        } else {
            item.local_path.clone()
        };

        match item.status {
            SyncStatusKind::NewLocal | SyncStatusKind::Modified => {
                pairs.push(SyncTransferPair {
                    relative_key: item.relative_key.clone(),
                    object_key,
                    local_path,
                    direction: TransferDirection::Upload,
                });
            }
            SyncStatusKind::RemoteOnly => {
                pairs.push(SyncTransferPair {
                    relative_key: item.relative_key.clone(),
                    object_key,
                    local_path,
                    direction: TransferDirection::Download,
                });
            }
            SyncStatusKind::Equal => {}
        }
    }

    pairs
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::S3ProviderType;

    fn demo_acc() -> S3Account {
        S3Account {
            id: "demo-datalake".to_string(),
            name: "Demo".to_string(),
            provider: S3ProviderType::DemoDataLake,
            endpoint: "https://s3.datalake.novas3.local".to_string(),
            region: "eu-central-1".to_string(),
            access_key_id: "AKIA".to_string(),
            secret_access_key: "SECRET".to_string(),
            session_token: String::new(),
            external_buckets: String::new(),
            cloud_front_domain: String::new(),
            use_path_style: true,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        }
    }

    #[tokio::test]
    async fn test_compare_and_execute_sync_items() {
        S3ClientService::ensure_demo_seeded().unwrap();
        let svc = S3ClientService::new();
        let acc = demo_acc();

        let temp_dir = std::env::temp_dir().join(format!("novas3_sync_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(temp_dir.join("datasets")).unwrap();

        // Copy region_costs.csv identically to test Equal
        let remote_csv = svc
            .get_object_bytes(&acc, "analytics-datalake-2026", "datasets/region_costs.csv", 0)
            .await
            .unwrap();
        fs::write(temp_dir.join("datasets").join("region_costs.csv"), remote_csv).unwrap();

        // Create a brand new local file to test NewLocal
        fs::write(temp_dir.join("new_notes.txt"), b"hello sync").unwrap();

        let diff = compare_directory_for_sync(
            &svc,
            &acc,
            "analytics-datalake-2026",
            "",
            temp_dir.to_str().unwrap(),
        )
        .await
        .unwrap();

        let eq = diff.iter().find(|i| i.relative_key == "datasets/region_costs.csv").unwrap();
        assert_eq!(eq.status, SyncStatusKind::Equal);
        assert!(!eq.selected);

        let new_item = diff.iter().find(|i| i.relative_key == "new_notes.txt").unwrap();
        assert_eq!(new_item.status, SyncStatusKind::NewLocal);
        assert!(new_item.selected);

        let remote_only = diff.iter().find(|i| i.relative_key == "docs/README.md").unwrap();
        assert_eq!(remote_only.status, SyncStatusKind::RemoteOnly);

        let plan = execute_sync_items(&diff, "sync-prefix/", temp_dir.to_str().unwrap());
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].object_key, "sync-prefix/new_notes.txt");
        assert_eq!(plan[0].direction, TransferDirection::Upload);

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
