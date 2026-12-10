use crate::models::S3Account;
use crate::s3_client::S3ClientService;
use crate::sigv4;
use crate::vault;

pub async fn execute_cli_command(
    s3: &S3ClientService,
    account: &S3Account,
    current_bucket: &str,
    raw_cmd: &str,
) -> Result<String, String> {
    let trimmed = raw_cmd.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }

    let tokens: Vec<&str> = trimmed.split_whitespace().collect();
    let lower = trimmed.to_ascii_lowercase();

    if lower == "help" || lower == "?" || lower == "/help" {
        return Ok(help_text());
    }

    if lower == "/minio status" || lower == "/minio" {
        let t = s3.get_minio_telemetry(account).await?;
        return Ok(format!(
            "MinIO / S3 Telemetri Özeti\n\
             ----------------------------------------\n\
             Durum       : {}\n\
             Motor       : {}\n\
             Sürüm       : {} ({})\n\
             Goroutines  : {}\n\
             Erasure Set : {} Disk (Data: {}, Parity: EC:{})\n\
             KMS / Oto   : KMS={}, AutoEnc={}\n\
             Kova Sayısı : {}\n\
             Disk Alanı  : {} / {} bayt (Boş: {} bayt)",
            if t.online { "ÇEVRİMİÇİ" } else { "ÇEVRİMDIŞI / SİMÜLASYON" },
            t.engine_name,
            t.release_tag,
            t.go_version,
            t.num_goroutines,
            t.erasure_set_drive_count,
            t.standard_sc_data_drives,
            t.standard_sc_parity,
            t.kms_enabled,
            t.auto_encryption_enabled,
            t.bucket_count,
            t.used_disk_space_bytes,
            t.total_disk_space_bytes,
            t.free_disk_space_bytes
        ));
    }

    if lower == "/prometheus" {
        let metrics = s3.fetch_prometheus_metrics(account).await?;
        let preview: String = metrics.lines().take(60).collect::<Vec<_>>().join("\n");
        let total_lines = metrics.lines().count();
        return Ok(format!(
            "Prometheus Cluster Metrics ({} satır):\n{}",
            total_lines, preview
        ));
    }

    if lower == "/account list" {
        let accounts = vault::load_accounts()?;
        let mut lines = vec![format!("Kayıtlı Hesaplar ({}):", accounts.len())];
        for a in accounts {
            let active_mark = if a.id == account.id { "*" } else { " " };
            lines.push(format!(
                "[{}] {} | {} | {} ({})",
                active_mark,
                a.id,
                a.name,
                a.endpoint,
                a.provider.badge()
            ));
        }
        return Ok(lines.join("\n"));
    }

    if lower == "/account info" {
        return Ok(format!(
            "Aktif Hesap: {} ({})\n\
             Sağlayıcı  : {}\n\
             Endpoint   : {}\n\
             Bölge      : {}\n\
             Path-Style : {} | SSL Yoksay: {} | Transfer Accel: {} | SigV{}",
            account.name,
            account.id,
            account.provider.badge(),
            account.endpoint,
            account.region,
            account.use_path_style,
            account.ignore_ssl_errors,
            account.use_transfer_acceleration,
            account.signature_version
        ));
    }

    if lower == "/bucket list" || (lower == "ls" && current_bucket.trim().is_empty()) || lower == "s3 ls" {
        let buckets = s3.list_buckets(account).await?;
        let mut lines = vec![format!("Kovalar ({}):", buckets.len())];
        for b in buckets {
            lines.push(format!(
                "  s3://{:<30} | {:>6} nesne | {:>10} B | bölge: {}",
                b.name, b.object_count, b.total_size, b.region
            ));
        }
        return Ok(lines.join("\n"));
    }

    if lower.starts_with("/bucket create ") || lower.starts_with("mb ") {
        let target = tokens.last().copied().unwrap_or("").trim_start_matches("s3://");
        s3.create_bucket(account, target).await?;
        return Ok(format!("Kova oluşturuldu: s3://{}", target));
    }

    if lower.starts_with("/bucket delete ") || lower.starts_with("rb ") {
        let target = tokens.last().copied().unwrap_or("").trim_start_matches("s3://");
        s3.delete_bucket(account, target).await?;
        return Ok(format!("Kova silindi: s3://{}", target));
    }

    if lower == "/file list" || lower.starts_with("/file list ") || lower == "ls" || lower.starts_with("ls ") {
        if current_bucket.trim().is_empty() {
            return Err("Aktif kova seçili değil. Önce bir kova seçin veya `/bucket list` kullanın.".to_string());
        }
        let prefix = if lower.starts_with("/file list ") {
            trimmed["/file list ".len()..].trim()
        } else if lower.starts_with("ls ") {
            trimmed["ls ".len()..].trim()
        } else {
            ""
        };
        let page = s3
            .list_objects_page(account, current_bucket, prefix, None, 200)
            .await?;
        let mut lines = vec![format!(
            "s3://{}/{} ({} öğe, truncated={}):",
            current_bucket, prefix, page.items.len(), page.is_truncated
        )];
        for item in page.items {
            if item.is_folder {
                lines.push(format!("  [DIR ] {}", item.key));
            } else {
                lines.push(format!(
                    "  {:>12} B | {:<12} | {}",
                    item.size, item.storage_class, item.key
                ));
            }
        }
        return Ok(lines.join("\n"));
    }

    if lower.starts_with("/file head ") || lower.starts_with("stat ") {
        if current_bucket.trim().is_empty() {
            return Err("Aktif kova seçili değil.".to_string());
        }
        let key = if lower.starts_with("/file head ") {
            trimmed["/file head ".len()..].trim()
        } else {
            trimmed["stat ".len()..].trim()
        };
        let meta = s3.head_object_metadata(account, current_bucket, key).await?;
        let mut lines = vec![format!("HEAD s3://{}/{}:", current_bucket, key)];
        for m in meta {
            lines.push(format!("  [{}] {}: {}", m.category, m.key, m.value));
        }
        return Ok(lines.join("\n"));
    }

    if lower.starts_with("/file cat ") || lower.starts_with("cat ") {
        if current_bucket.trim().is_empty() {
            return Err("Aktif kova seçili değil.".to_string());
        }
        let key = if lower.starts_with("/file cat ") {
            trimmed["/file cat ".len()..].trim()
        } else {
            trimmed["cat ".len()..].trim()
        };
        let bytes = s3.get_object_bytes(account, current_bucket, key, 65536).await?;
        if let Ok(utf8) = std::str::from_utf8(&bytes) {
            return Ok(utf8.to_string());
        }
        return Ok(format!(
            "[İkili içerik: {} bayt, SHA-256: {}]",
            bytes.len(),
            sigv4::sha256_hex(&bytes)
        ));
    }

    if lower.starts_with("/file rm ") || lower.starts_with("rm ") {
        if current_bucket.trim().is_empty() {
            return Err("Aktif kova seçili değil.".to_string());
        }
        let key = if lower.starts_with("/file rm ") {
            trimmed["/file rm ".len()..].trim()
        } else {
            trimmed["rm ".len()..].trim()
        };
        s3.delete_object(account, current_bucket, key).await?;
        return Ok(format!("Nesne silindi: s3://{}/{}", current_bucket, key));
    }

    if lower == "/transfer" {
        let queue_stats = inspect_transfers_db();
        return Ok(format!(
            "Transfer Motoru Durumu\n\
             ----------------------------------------\n\
             Protokol      : S3 Multipart Upload + Parallel Byte-Range GET\n\
             Parça Boyutu  : 8 MiB (8,388,608 B)\n\
             Eşzamanlılık  : 8 paralel worker (Semaphore)\n\
             Bellek Modeli : Zero-RAM Disk Streaming (BufReader / Seek)\n\
             Kuyruk Özeti  : {}",
            queue_stats
        ));
    }

    if lower == "/queueing" {
        let db_path = vault::app_data_dir().join("transfers.db");
        return Ok(format!(
            "Kalıcı Transfer Kuyruğu (SQLite WAL)\n\
             ----------------------------------------\n\
             Veritabanı    : {}\n\
             Journal Modu  : WAL (PRAGMA synchronous=NORMAL)\n\
             Duraklat/Devam: Parça tabanlı (transfer_parts) devam desteği aktif\n\
             Durum         : {}",
            db_path.display(),
            inspect_transfers_db()
        ));
    }

    if lower == "/throttling" {
        return Ok(
            "Hız Sınırlama & Ağ Havuzu (Throttling)\n\
             ----------------------------------------\n\
             HTTP Havuzu   : reqwest HTTP/2 ALPN + 32 idle bağlantı/host\n\
             Zaman Aşımı   : 1800 sn (büyük çok parçalı yüklemeler için)\n\
             Bant Genişliği: Atomik KB/sn hız sınırlayıcı (Kuyruk panelinden anlık ayarlanabilir)"
                .to_string(),
        );
    }

    if lower == "/data-integrity" || lower.starts_with("/data-integrity ") {
        if lower.starts_with("/data-integrity ") && !current_bucket.trim().is_empty() {
            let key = trimmed["/data-integrity ".len()..].trim();
            let bytes = s3.get_object_bytes(account, current_bucket, key, 0).await?;
            let sha = sigv4::sha256_hex(&bytes);
            let crc = crc32c::crc32c(&bytes);
            return Ok(format!(
                "Bütünlük Doğrulama: s3://{}/{}\n\
                 Boyut   : {} bayt\n\
                 SHA-256 : {}\n\
                 CRC32C  : {:08x}",
                current_bucket,
                key,
                bytes.len(),
                sha,
                crc
            ));
        }
        return Ok(
            "Veri Bütünlüğü & Kriptografi Profili\n\
             ----------------------------------------\n\
             İmzalama      : AWS SigV4 (AWS4-HMAC-SHA256) + x-amz-content-sha256\n\
             Transfer Check: CRC32C (x-amz-checksum-crc32c) + SHA-256 doğrulama\n\
             İstemci Şifre : NS3G v2 (AES-256-GCM + Argon2id, AAD chunk zinciri) & NS3E v1 uyumlu"
                .to_string(),
        );
    }

    if lower == "/ui stats" {
        if current_bucket.trim().is_empty() {
            let buckets = s3.list_buckets(account).await?;
            let total_objs: usize = buckets.iter().map(|b| b.object_count).sum();
            let total_bytes: u64 = buckets.iter().map(|b| b.total_size).sum();
            return Ok(format!(
                "Hesap Depolama Özeti ({}): {} kova, {} nesne, {} bayt",
                account.name,
                buckets.len(),
                total_objs,
                total_bytes
            ));
        }
        let analytics = s3.compute_bucket_analytics(account, current_bucket).await?;
        let mut lines = vec![format!(
            "Kova Analizi: s3://{} ({} nesne, {} bayt)",
            analytics.bucket_name, analytics.total_objects, analytics.total_bytes
        )];
        for sc in analytics.by_storage_class {
            lines.push(format!(
                "  {:<18} | {:>5} nesne | {:>12} B | ~${:.4}/ay",
                sc.storage_class, sc.object_count, sc.total_bytes, sc.estimated_monthly_usd
            ));
        }
        return Ok(lines.join("\n"));
    }

    if lower == "/wire" {
        let logs = s3.get_wire_logs();
        let mut lines = vec![format!("Son Wire Log Kayıtları ({}):", logs.len())];
        for l in logs.iter().rev().take(20) {
            lines.push(format!(
                "  [{}] {} {} -> {} ({} ms)",
                l.timestamp, l.method, l.uri, l.status, l.duration_ms
            ));
        }
        return Ok(lines.join("\n"));
    }

    if lower == "/wire clear" {
        s3.clear_wire_logs();
        return Ok("Wire protokol günlükleri temizlendi.".to_string());
    }

    if lower.starts_with("/presign ") {
        if current_bucket.trim().is_empty() {
            return Err("Aktif kova seçili değil.".to_string());
        }
        let key = tokens.get(1).copied().unwrap_or("");
        let expires: u64 = tokens
            .get(2)
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(3600);
        let url = sigv4::generate_presigned_url(account, current_bucket, key, "GET", expires)?;
        return Ok(url);
    }

    Err(format!(
        "Bilinmeyen komut: '{}'. Tüm komutları görmek için `help` yazın.",
        trimmed
    ))
}

fn inspect_transfers_db() -> String {
    let db_path = vault::app_data_dir().join("transfers.db");
    if !db_path.exists() {
        return "Henüz transfer kaydı yok".to_string();
    }
    let flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY;
    let Ok(conn) = rusqlite::Connection::open_with_flags(&db_path, flags) else {
        return "Transfer veritabanına erişilemedi".to_string();
    };
    let total: i64 = conn
        .query_row("SELECT COUNT(*) FROM transfers", [], |r| r.get(0))
        .unwrap_or(0);
    let completed: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transfers WHERE state = 'Completed'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let running: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM transfers WHERE state IN ('Running', 'Queued')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    format!(
        "Toplam: {}, Aktif/Kuyrukta: {}, Tamamlanan: {}",
        total, running, completed
    )
}

fn help_text() -> String {
    [
        "NovaS3 v3 S3 & MinIO CLI Komutları (17+ Komut):",
        "  /minio status              MinIO sunucu, erasure set ve disk telemetrisi",
        "  /prometheus                MinIO /minio/v2/metrics/cluster çıktısı",
        "  /account list              Kayıtlı S3 hesaplarını listele",
        "  /account info              Aktif hesap ayrıntılarını göster",
        "  /bucket list               Kovaları listele (veya `ls`)",
        "  /bucket create <ad>        Yeni kova oluştur (`mb <ad>`)",
        "  /bucket delete <ad>        Kovayı sil (`rb <ad>`)",
        "  /file list [önek]          Aktif kovadaki nesneleri listele (`ls [önek]`)",
        "  /file head <anahtar>       Nesne HTTP başlıklarını getir (`stat <anahtar>`)",
        "  /file cat <anahtar>        Nesne içeriğini oku (`cat <anahtar>`)",
        "  /file rm <anahtar>         Nesneyi sil (`rm <anahtar>`)",
        "  /transfer                  Multipart/Range transfer motoru özeti",
        "  /queueing                  SQLite WAL kalıcı kuyruk durumu",
        "  /throttling                Bant genişliği ve HTTP/2 havuz ayarları",
        "  /data-integrity [anahtar]  SigV4/CRC32C/SHA-256/NS3G bütünlük doğrulaması",
        "  /ui stats                  Aktif kova depolama sınıfı ve maliyet analizi",
        "  /wire [clear]              Son HTTP Wire loglarını görüntüle veya temizle",
        "  /presign <anahtar> [sn]    SigV4 ön imzalı URL üret",
    ]
    .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::S3ProviderType;

    fn demo_acc() -> S3Account {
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
        }
    }

    #[tokio::test]
    async fn test_cli_commands_smoke() {
        S3ClientService::ensure_demo_seeded().unwrap();
        let s3 = S3ClientService::new();
        let acc = demo_acc();

        let help = execute_cli_command(&s3, &acc, "analytics-datalake-2026", "help")
            .await
            .unwrap();
        assert!(help.contains("/minio status"));
        assert!(help.contains("/data-integrity"));

        let buckets = execute_cli_command(&s3, &acc, "", "/bucket list")
            .await
            .unwrap();
        assert!(buckets.contains("analytics-datalake-2026"));

        let files = execute_cli_command(&s3, &acc, "analytics-datalake-2026", "/file list datasets/")
            .await
            .unwrap();
        assert!(files.contains("datasets/region_costs.csv"));

        let integrity = execute_cli_command(
            &s3,
            &acc,
            "analytics-datalake-2026",
            "/data-integrity datasets/region_costs.csv",
        )
        .await
        .unwrap();
        assert!(integrity.contains("SHA-256"));
        assert!(integrity.contains("CRC32C"));

        let stats = execute_cli_command(&s3, &acc, "analytics-datalake-2026", "/ui stats")
            .await
            .unwrap();
        assert!(stats.contains("STANDARD"));

        let presign = execute_cli_command(
            &s3,
            &acc,
            "analytics-datalake-2026",
            "/presign datasets/region_costs.csv 600",
        )
        .await
        .unwrap();
        assert!(presign.contains("X-Amz-Signature="));
    }
}
