use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::models::{S3Account, S3Bookmark, S3ProviderType};

const KEYRING_SERVICE: &str = "NovaS3_v3";
const ACCOUNTS_FILE: &str = "accounts.json";
const BOOKMARKS_FILE: &str = "bookmarks.json";
const SECRETS_BIN_FILE: &str = "vault_secrets.bin";
const SECRETS_KEY_FILE: &str = "vault_master.key";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct AccountSecretPayload {
    secret_access_key: String,
    session_token: String,
}

/// Returns `%LOCALAPPDATA%\NovaS3_v3` (or temp fallback).
pub fn app_data_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("NovaS3_v3")
}

fn ensure_dir(dir: &Path) -> Result<(), String> {
    if !dir.exists() {
        fs::create_dir_all(dir)
            .map_err(|e| format!("Uygulama veri klasörü oluşturulamadı ({:?}): {}", dir, e))?;
    }
    Ok(())
}

pub fn default_seed_accounts() -> Vec<S3Account> {
    vec![
        S3Account {
            id: "local-minio".to_string(),
            name: "Yerel MinIO Sunucusu (D:\\MinIO)".to_string(),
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
        },
        S3Account {
            id: "demo-datalake".to_string(),
            name: "Yerel Veri Gölü Simülasyonu".to_string(),
            provider: S3ProviderType::DemoDataLake,
            endpoint: "https://s3.datalake.novas3.local".to_string(),
            region: "eu-central-1".to_string(),
            access_key_id: "AKIANOVAS3DEMOLAKE26".to_string(),
            secret_access_key: "NovaS3DemoSecretKey2026!DataLake#SigV4".to_string(),
            session_token: String::new(),
            external_buckets: String::new(),
            cloud_front_domain: String::new(),
            use_path_style: true,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        },
    ]
}

fn load_or_create_master_key(dir: &Path) -> Result<[u8; 32], String> {
    ensure_dir(dir)?;
    let key_path = dir.join(SECRETS_KEY_FILE);
    if key_path.exists() {
        let bytes = fs::read(&key_path)
            .map_err(|e| format!("Kasa anahtarı okunamadı: {}", e))?;
        if bytes.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    fs::write(&key_path, key).map_err(|e| format!("Kasa anahtarı yazılamadı: {}", e))?;
    Ok(key)
}

fn read_fallback_secrets_map(dir: &Path) -> Result<HashMap<String, AccountSecretPayload>, String> {
    let bin_path = dir.join(SECRETS_BIN_FILE);
    if !bin_path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read(&bin_path).map_err(|e| format!("Şifreli kasa okunamadı: {}", e))?;
    if raw.len() < 12 {
        return Ok(HashMap::new());
    }
    let key = load_or_create_master_key(dir)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Kasa şifre çözücü başlatılamadı: {}", e))?;
    let nonce = Nonce::from_slice(&raw[..12]);
    let plaintext = cipher
        .decrypt(nonce, &raw[12..])
        .map_err(|_| "Şifreli kasa doğrulanamadı (vault_secrets.bin)".to_string())?;
    let map: HashMap<String, AccountSecretPayload> = serde_json::from_slice(&plaintext)
        .map_err(|e| format!("Kasa JSON ayrıştırma hatası: {}", e))?;
    Ok(map)
}

fn write_fallback_secrets_map(
    dir: &Path,
    map: &HashMap<String, AccountSecretPayload>,
) -> Result<(), String> {
    ensure_dir(dir)?;
    let key = load_or_create_master_key(dir)?;
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Kasa şifreleyici başlatılamadı: {}", e))?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let plaintext = serde_json::to_vec(map)
        .map_err(|e| format!("Kasa serileştirme hatası: {}", e))?;
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|e| format!("Kasa şifreleme hatası: {}", e))?;

    let mut out = Vec::with_capacity(12 + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    fs::write(dir.join(SECRETS_BIN_FILE), out)
        .map_err(|e| format!("Şifreli kasa yazılamadı: {}", e))?;
    Ok(())
}

fn store_secret(dir: &Path, account_id: &str, payload: &AccountSecretPayload, use_keyring: bool) -> Result<(), String> {
    let serialized = serde_json::to_string(payload)
        .map_err(|e| format!("Gizli anahtar serileştirme hatası: {}", e))?;

    if use_keyring {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, account_id) {
            if entry.set_password(&serialized).is_ok() {
                // Keep fallback file clean/updated if it already exists so stale secrets never linger
                if dir.join(SECRETS_BIN_FILE).exists() {
                    if let Ok(mut map) = read_fallback_secrets_map(dir) {
                        map.insert(account_id.to_string(), payload.clone());
                        let _ = write_fallback_secrets_map(dir, &map);
                    }
                }
                return Ok(());
            }
        }
    }

    let mut map = read_fallback_secrets_map(dir)?;
    map.insert(account_id.to_string(), payload.clone());
    write_fallback_secrets_map(dir, &map)
}

fn load_secret(dir: &Path, account_id: &str, use_keyring: bool) -> AccountSecretPayload {
    if use_keyring {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, account_id) {
            if let Ok(raw) = entry.get_password() {
                if let Ok(parsed) = serde_json::from_str::<AccountSecretPayload>(&raw) {
                    return parsed;
                }
            }
        }
    }
    if let Ok(map) = read_fallback_secrets_map(dir) {
        if let Some(found) = map.get(account_id) {
            return found.clone();
        }
    }
    AccountSecretPayload::default()
}

fn remove_secret(dir: &Path, account_id: &str, use_keyring: bool) {
    if use_keyring {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, account_id) {
            let _ = entry.delete_credential();
        }
    }
    if dir.join(SECRETS_BIN_FILE).exists() {
        if let Ok(mut map) = read_fallback_secrets_map(dir) {
            if map.remove(account_id).is_some() {
                let _ = write_fallback_secrets_map(dir, &map);
            }
        }
    }
}

pub fn load_accounts() -> Result<Vec<S3Account>, String> {
    load_accounts_in_dir(&app_data_dir(), true)
}

pub fn save_accounts(accounts: &[S3Account]) -> Result<(), String> {
    save_accounts_in_dir(&app_data_dir(), accounts, true)
}

pub fn upsert_account(account: S3Account) -> Result<Vec<S3Account>, String> {
    upsert_account_in_dir(&app_data_dir(), account, true)
}

pub fn delete_account(account_id: &str) -> Result<Vec<S3Account>, String> {
    delete_account_in_dir(&app_data_dir(), account_id, true)
}

pub fn load_accounts_in_dir(dir: &Path, use_keyring: bool) -> Result<Vec<S3Account>, String> {
    ensure_dir(dir)?;
    let path = dir.join(ACCOUNTS_FILE);
    if !path.exists() {
        let seeded = default_seed_accounts();
        save_accounts_in_dir(dir, &seeded, use_keyring)?;
        return Ok(seeded);
    }

    let json = fs::read_to_string(&path)
        .map_err(|e| format!("Hesap dosyası okunamadı ({:?}): {}", path, e))?;
    let mut accounts: Vec<S3Account> =
        serde_json::from_str(&json).map_err(|e| format!("Hesap JSON ayrıştırma hatası: {}", e))?;

    for acc in &mut accounts {
        let secret = load_secret(dir, &acc.id, use_keyring);
        if acc.secret_access_key.is_empty() && !secret.secret_access_key.is_empty() {
            acc.secret_access_key = secret.secret_access_key;
        }
        if acc.session_token.is_empty() && !secret.session_token.is_empty() {
            acc.session_token = secret.session_token;
        }
        // Recover defaults for built-in seeded profiles if keyring was cleared externally
        if acc.secret_access_key.is_empty() {
            if let Some(seed) = default_seed_accounts().into_iter().find(|s| s.id == acc.id) {
                acc.secret_access_key = seed.secret_access_key;
            }
        }
    }

    Ok(accounts)
}

pub fn save_accounts_in_dir(
    dir: &Path,
    accounts: &[S3Account],
    use_keyring: bool,
) -> Result<(), String> {
    ensure_dir(dir)?;
    let mut sanitized = Vec::with_capacity(accounts.len());
    for acc in accounts {
        let payload = AccountSecretPayload {
            secret_access_key: acc.secret_access_key.clone(),
            session_token: acc.session_token.clone(),
        };
        store_secret(dir, &acc.id, &payload, use_keyring)?;

        let mut meta = acc.clone();
        meta.secret_access_key.clear();
        meta.session_token.clear();
        sanitized.push(meta);
    }

    let json = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("Hesap JSON serileştirme hatası: {}", e))?;
    fs::write(dir.join(ACCOUNTS_FILE), json)
        .map_err(|e| format!("Hesap dosyası yazılamadı: {}", e))?;
    Ok(())
}

pub fn upsert_account_in_dir(
    dir: &Path,
    mut account: S3Account,
    use_keyring: bool,
) -> Result<Vec<S3Account>, String> {
    if account.id.trim().is_empty() {
        account.id = uuid::Uuid::new_v4().to_string();
    }
    let mut accounts = load_accounts_in_dir(dir, use_keyring)?;
    if let Some(existing) = accounts.iter_mut().find(|a| a.id == account.id) {
        if account.secret_access_key.is_empty() {
            account.secret_access_key = existing.secret_access_key.clone();
        }
        *existing = account;
    } else {
        accounts.push(account);
    }
    save_accounts_in_dir(dir, &accounts, use_keyring)?;
    Ok(accounts)
}

pub fn delete_account_in_dir(
    dir: &Path,
    account_id: &str,
    use_keyring: bool,
) -> Result<Vec<S3Account>, String> {
    let mut accounts = load_accounts_in_dir(dir, use_keyring)?;
    accounts.retain(|a| a.id != account_id);
    remove_secret(dir, account_id, use_keyring);
    save_accounts_in_dir(dir, &accounts, use_keyring)?;
    Ok(accounts)
}

pub fn load_bookmarks() -> Result<Vec<S3Bookmark>, String> {
    load_bookmarks_in_dir(&app_data_dir())
}

pub fn save_bookmark(bookmark: S3Bookmark) -> Result<Vec<S3Bookmark>, String> {
    save_bookmark_in_dir(&app_data_dir(), bookmark)
}

pub fn delete_bookmark(bookmark_id: &str) -> Result<Vec<S3Bookmark>, String> {
    delete_bookmark_in_dir(&app_data_dir(), bookmark_id)
}

pub fn load_bookmarks_in_dir(dir: &Path) -> Result<Vec<S3Bookmark>, String> {
    ensure_dir(dir)?;
    let path = dir.join(BOOKMARKS_FILE);
    if !path.exists() {
        let defaults = vec![S3Bookmark {
            id: "bm-demo-analytics".to_string(),
            title: "Demo Telemetry Parquet".to_string(),
            account_id: "demo-datalake".to_string(),
            bucket_name: "analytics-datalake-2026".to_string(),
            prefix: "telemetry/".to_string(),
        }];
        let json = serde_json::to_string_pretty(&defaults)
            .map_err(|e| format!("Yer imi serileştirme hatası: {}", e))?;
        fs::write(&path, json).map_err(|e| format!("Yer imi yazılamadı: {}", e))?;
        return Ok(defaults);
    }
    let json = fs::read_to_string(&path)
        .map_err(|e| format!("Yer imi dosyası okunamadı: {}", e))?;
    serde_json::from_str(&json).map_err(|e| format!("Yer imi JSON hatası: {}", e))
}

pub fn save_bookmark_in_dir(dir: &Path, mut bookmark: S3Bookmark) -> Result<Vec<S3Bookmark>, String> {
    ensure_dir(dir)?;
    if bookmark.id.trim().is_empty() {
        bookmark.id = uuid::Uuid::new_v4().to_string();
    }
    let mut bookmarks = load_bookmarks_in_dir(dir)?;
    if let Some(existing) = bookmarks.iter_mut().find(|b| b.id == bookmark.id) {
        *existing = bookmark;
    } else {
        bookmarks.push(bookmark);
    }
    let json = serde_json::to_string_pretty(&bookmarks)
        .map_err(|e| format!("Yer imi serileştirme hatası: {}", e))?;
    fs::write(dir.join(BOOKMARKS_FILE), json)
        .map_err(|e| format!("Yer imi dosyası yazılamadı: {}", e))?;
    Ok(bookmarks)
}

pub fn delete_bookmark_in_dir(dir: &Path, bookmark_id: &str) -> Result<Vec<S3Bookmark>, String> {
    ensure_dir(dir)?;
    let mut bookmarks = load_bookmarks_in_dir(dir)?;
    bookmarks.retain(|b| b.id != bookmark_id);
    let json = serde_json::to_string_pretty(&bookmarks)
        .map_err(|e| format!("Yer imi serileştirme hatası: {}", e))?;
    fs::write(dir.join(BOOKMARKS_FILE), json)
        .map_err(|e| format!("Yer imi dosyası yazılamadı: {}", e))?;
    Ok(bookmarks)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("novas3_vault_test_{}_{}", name, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_seed_accounts_and_encrypted_fallback_secrets() {
        let dir = temp_vault_dir("seed");
        let loaded = load_accounts_in_dir(&dir, false).unwrap();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].id, "local-minio");
        assert_eq!(loaded[0].secret_access_key, "MinioAdmin2026!");
        assert_eq!(loaded[1].id, "demo-datalake");
        assert_eq!(loaded[1].provider, S3ProviderType::DemoDataLake);

        // Verify accounts.json does NOT contain plaintext secret keys
        let raw_json = fs::read_to_string(dir.join(ACCOUNTS_FILE)).unwrap();
        assert!(!raw_json.contains("MinioAdmin2026!"));
        assert!(!raw_json.contains("NovaS3DemoSecretKey2026!"));
        assert!(dir.join(SECRETS_BIN_FILE).exists());

        // Upsert & reload
        let custom = S3Account {
            id: "custom-r2".to_string(),
            name: "Cloudflare R2".to_string(),
            provider: S3ProviderType::CloudflareR2,
            endpoint: "https://acct.r2.cloudflarestorage.com".to_string(),
            region: "auto".to_string(),
            access_key_id: "r2key".to_string(),
            secret_access_key: "r2supersecret".to_string(),
            session_token: "sts-token".to_string(),
            external_buckets: String::new(),
            cloud_front_domain: String::new(),
            use_path_style: true,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        };
        let after_upsert = upsert_account_in_dir(&dir, custom, false).unwrap();
        assert_eq!(after_upsert.len(), 3);

        let reloaded = load_accounts_in_dir(&dir, false).unwrap();
        let r2 = reloaded.iter().find(|a| a.id == "custom-r2").unwrap();
        assert_eq!(r2.secret_access_key, "r2supersecret");
        assert_eq!(r2.session_token, "sts-token");

        let after_del = delete_account_in_dir(&dir, "custom-r2", false).unwrap();
        assert_eq!(after_del.len(), 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_bookmarks_crud() {
        let dir = temp_vault_dir("bookmarks");
        let initial = load_bookmarks_in_dir(&dir).unwrap();
        assert_eq!(initial.len(), 1);

        let bm = S3Bookmark {
            id: "bm-2".to_string(),
            title: "Orders".to_string(),
            account_id: "local-minio".to_string(),
            bucket_name: "prod-data".to_string(),
            prefix: "orders/".to_string(),
        };
        let saved = save_bookmark_in_dir(&dir, bm).unwrap();
        assert_eq!(saved.len(), 2);

        let after_del = delete_bookmark_in_dir(&dir, "bm-2").unwrap();
        assert_eq!(after_del.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
