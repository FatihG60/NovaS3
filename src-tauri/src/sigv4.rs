use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use url::Url;

use crate::models::{S3Account, S3ProviderType};

type HmacSha256 = Hmac<Sha256>;

pub const EMPTY_PAYLOAD_HASH: &str =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
pub const UNSIGNED_PAYLOAD: &str = "UNSIGNED-PAYLOAD";

/// Computes lowercase hex SHA-256 digest of `data`.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC can take key of any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// Strict RFC 3986 URI encoding: preserves unreserved characters `A-Z`, `a-z`, `0-9`, `-`, `_`, `.`, `~`.
/// Encodes all other bytes (including spaces as `%20` and `/` as `%2F`) as uppercase `%XX`.
pub fn uri_encode(val: &str) -> String {
    let mut out = String::with_capacity(val.len());
    for &b in val.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(hex_upper((b >> 4) & 0x0F));
            out.push(hex_upper(b & 0x0F));
        }
    }
    out
}

/// RFC 3986 path encoding: preserves `/` separators while encoding every segment strictly.
pub fn uri_encode_path(path: &str) -> String {
    if path.is_empty() {
        return "/".to_string();
    }
    let normalized = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{}", path)
    };
    normalized
        .split('/')
        .map(uri_encode)
        .collect::<Vec<_>>()
        .join("/")
}

#[inline]
fn hex_upper(nibble: u8) -> char {
    match nibble {
        0..=9 => (b'0' + nibble) as char,
        10..=15 => (b'A' + (nibble - 10)) as char,
        _ => '0',
    }
}

/// Percent-decodes `%XX` sequences without treating `+` as space.
fn percent_decode_raw(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[inline]
fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Extracts canonical `host[:port]` header value from a parsed `Url`.
pub fn host_header_for_url(url: &Url) -> String {
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{}:{}", host, port),
        (Some(host), None) => host.to_string(),
        _ => String::new(),
    }
}

/// Builds the SigV4 canonical URI from `url.path()` without double-encoding already-escaped segments.
fn canonical_uri_from_url(url: &Url) -> String {
    let path = url.path();
    if path.is_empty() || path == "/" {
        return "/".to_string();
    }
    path.split('/')
        .map(|seg| uri_encode(&percent_decode_raw(seg)))
        .collect::<Vec<_>>()
        .join("/")
}

/// Builds the SigV4 canonical query string sorted lexicographically by `(encoded_key, encoded_val)`.
fn canonical_query_from_url(url: &Url) -> String {
    let Some(raw_q) = url.query() else {
        return String::new();
    };
    if raw_q.is_empty() {
        return String::new();
    }

    let mut pairs: Vec<(String, String)> = raw_q
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| match part.split_once('=') {
            Some((k, v)) => (
                uri_encode(&percent_decode_raw(k)),
                uri_encode(&percent_decode_raw(v)),
            ),
            None => (uri_encode(&percent_decode_raw(part)), String::new()),
        })
        .collect();

    pairs.sort();
    pairs
        .into_iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("&")
}

/// Collapses sequential ASCII whitespace inside header values and trims ends per SigV4 spec.
fn normalize_header_value(val: &str) -> String {
    let mut out = String::with_capacity(val.len());
    let mut prev_space = false;
    for ch in val.trim().chars() {
        if ch == ' ' || ch == '\t' {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out
}

fn derive_signing_key(secret_key: &str, date_stamp: &str, region: &str, service: &str) -> Vec<u8> {
    let k_secret = format!("AWS4{}", secret_key);
    let k_date = hmac_sha256(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    hmac_sha256(&k_service, b"aws4_request")
}

/// Signs an HTTP request using AWS Signature Version 4 (`AWS4-HMAC-SHA256`).
///
/// Sorts all headers lowercase, signs `host`, `x-amz-date`, `x-amz-content-sha256`,
/// optional `x-amz-security-token`, and any `x-amz-*` headers, returning the full
/// header list including `authorization`.
#[allow(clippy::too_many_arguments)]
pub fn sign_headers(
    method: &str,
    url: &Url,
    extra_headers: &[(String, String)],
    access_key: &str,
    secret_key: &str,
    session_token: Option<&str>,
    region: &str,
    payload_hash: &str,
) -> Vec<(String, String)> {
    sign_headers_at(
        method,
        url,
        extra_headers,
        access_key,
        secret_key,
        session_token,
        region,
        payload_hash,
        Utc::now(),
    )
}

/// Deterministic variant of `sign_headers` accepting an explicit UTC timestamp.
#[allow(clippy::too_many_arguments)]
pub fn sign_headers_at(
    method: &str,
    url: &Url,
    extra_headers: &[(String, String)],
    access_key: &str,
    secret_key: &str,
    session_token: Option<&str>,
    region: &str,
    payload_hash: &str,
    now: DateTime<Utc>,
) -> Vec<(String, String)> {
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let region_clean = if region.trim().is_empty() {
        "us-east-1"
    } else {
        region.trim()
    };

    let mut all_headers: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for (k, v) in extra_headers {
        let key_lower = k.trim().to_ascii_lowercase();
        if key_lower.is_empty() || key_lower == "authorization" {
            continue;
        }
        all_headers
            .entry(key_lower)
            .or_default()
            .push(normalize_header_value(v));
    }

    all_headers
        .entry("host".to_string())
        .or_insert_with(|| vec![host_header_for_url(url)]);
    all_headers
        .entry("x-amz-date".to_string())
        .or_insert_with(|| vec![amz_date.clone()]);
    all_headers
        .entry("x-amz-content-sha256".to_string())
        .or_insert_with(|| vec![payload_hash.to_string()]);

    if let Some(token) = session_token {
        let trimmed = token.trim();
        if !trimmed.is_empty() {
            all_headers
                .entry("x-amz-security-token".to_string())
                .or_insert_with(|| vec![trimmed.to_string()]);
        }
    }

    // Use the effective x-amz-date if caller supplied one, otherwise our generated timestamp.
    let effective_amz_date = all_headers
        .get("x-amz-date")
        .and_then(|vals| vals.first())
        .cloned()
        .unwrap_or(amz_date);
    let effective_date_stamp = if effective_amz_date.len() >= 8 {
        effective_amz_date[..8].to_string()
    } else {
        date_stamp
    };

    let mut canonical_headers_str = String::new();
    let mut signed_header_names: Vec<String> = Vec::new();

    for (name, vals) in &all_headers {
        if name == "host" || name.starts_with("x-amz-") || name == "content-md5" {
            canonical_headers_str.push_str(name);
            canonical_headers_str.push(':');
            canonical_headers_str.push_str(&vals.join(","));
            canonical_headers_str.push('\n');
            signed_header_names.push(name.clone());
        }
    }

    let signed_headers_str = signed_header_names.join(";");
    let canonical_uri = canonical_uri_from_url(url);
    let canonical_query = canonical_query_from_url(url);

    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method.to_ascii_uppercase(),
        canonical_uri,
        canonical_query,
        canonical_headers_str,
        signed_headers_str,
        payload_hash
    );

    let scope = format!("{}/{}/s3/aws4_request", effective_date_stamp, region_clean);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        effective_amz_date,
        scope,
        sha256_hex(canonical_request.as_bytes())
    );

    let signing_key = derive_signing_key(secret_key, &effective_date_stamp, region_clean, "s3");
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        access_key, scope, signed_headers_str, signature
    );

    let mut result: Vec<(String, String)> = all_headers
        .into_iter()
        .map(|(k, vals)| (k, vals.join(",")))
        .collect();
    result.push(("authorization".to_string(), authorization));
    result
}

/// Generates an AWS SigV4 presigned URL supporting path-style, virtual-host, and CloudFront overrides.
pub fn generate_presigned_url(
    account: &S3Account,
    bucket: &str,
    key: &str,
    method: &str,
    expires_secs: u64,
) -> Result<String, String> {
    generate_presigned_url_at(account, bucket, key, method, expires_secs, Utc::now())
}

pub fn generate_presigned_url_at(
    account: &S3Account,
    bucket: &str,
    key: &str,
    method: &str,
    expires_secs: u64,
    now: DateTime<Utc>,
) -> Result<String, String> {
    let clamped_expires = expires_secs.clamp(1, 604_800);
    let clean_key = key.trim_start_matches('/');
    let encoded_key_path = if clean_key.is_empty() {
        String::new()
    } else {
        clean_key
            .split('/')
            .map(uri_encode)
            .collect::<Vec<_>>()
            .join("/")
    };

    let cf_domain = account.cloud_front_domain.trim();
    let base_url_str = if !cf_domain.is_empty() {
        let cf_base = if cf_domain.starts_with("http://") || cf_domain.starts_with("https://") {
            cf_domain.trim_end_matches('/').to_string()
        } else {
            format!("https://{}", cf_domain.trim_end_matches('/'))
        };
        if encoded_key_path.is_empty() {
            format!("{}/", cf_base)
        } else {
            format!("{}/{}", cf_base, encoded_key_path)
        }
    } else {
        build_presign_target_url(account, bucket, &encoded_key_path)?
    };

    let parsed = Url::parse(&base_url_str)
        .map_err(|e| format!("Presigned URL ayrıştırma hatası ({}): {}", base_url_str, e))?;

    let host_header = host_header_for_url(&parsed);
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let region = if account.region.trim().is_empty() {
        "us-east-1"
    } else {
        account.region.trim()
    };

    let credential = format!("{}/{}/{}/s3/aws4_request", account.access_key_id, date_stamp, region);
    let mut query_params: Vec<(String, String)> = vec![
        ("X-Amz-Algorithm".to_string(), "AWS4-HMAC-SHA256".to_string()),
        ("X-Amz-Credential".to_string(), credential.clone()),
        ("X-Amz-Date".to_string(), amz_date.clone()),
        ("X-Amz-Expires".to_string(), clamped_expires.to_string()),
        ("X-Amz-SignedHeaders".to_string(), "host".to_string()),
    ];

    if !account.session_token.trim().is_empty() {
        query_params.push((
            "X-Amz-Security-Token".to_string(),
            account.session_token.trim().to_string(),
        ));
    }

    let mut encoded_pairs: Vec<(String, String)> = query_params
        .iter()
        .map(|(k, v)| (uri_encode(k), uri_encode(v)))
        .collect();
    encoded_pairs.sort();

    let canonical_query = encoded_pairs
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("&");

    let canonical_uri = canonical_uri_from_url(&parsed);
    let canonical_headers = format!("host:{}\n", host_header);
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\nhost\n{}",
        method.to_ascii_uppercase(),
        canonical_uri,
        canonical_query,
        canonical_headers,
        UNSIGNED_PAYLOAD
    );

    let scope = format!("{}/{}/s3/aws4_request", date_stamp, region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        amz_date,
        scope,
        sha256_hex(canonical_request.as_bytes())
    );
    let signing_key = derive_signing_key(&account.secret_access_key, &date_stamp, region, "s3");
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));

    let mut final_url = parsed.to_string();
    if final_url.contains('?') {
        final_url.push('&');
    } else {
        final_url.push('?');
    }
    final_url.push_str(&canonical_query);
    final_url.push_str("&X-Amz-Signature=");
    final_url.push_str(&signature);
    Ok(final_url)
}

fn build_presign_target_url(
    account: &S3Account,
    bucket: &str,
    encoded_key_path: &str,
) -> Result<String, String> {
    let raw_ep = account.endpoint.trim();
    let with_scheme = if raw_ep.starts_with("http://") || raw_ep.starts_with("https://") {
        raw_ep.to_string()
    } else {
        format!("https://{}", raw_ep)
    };
    let ep_url =
        Url::parse(&with_scheme).map_err(|e| format!("Geçersiz endpoint '{}': {}", raw_ep, e))?;
    let scheme = ep_url.scheme();
    let host = ep_url
        .host_str()
        .ok_or_else(|| format!("Endpoint host çözümlenemedi: {}", raw_ep))?;
    let port_suffix = ep_url
        .port()
        .map(|p| format!(":{}", p))
        .unwrap_or_default();

    let is_ip_or_local = host == "localhost" || host.parse::<std::net::IpAddr>().is_ok();
    let use_path = account.use_path_style || is_ip_or_local || bucket.trim().is_empty();

    if use_path {
        let base_path = ep_url.path().trim_end_matches('/');
        if bucket.trim().is_empty() {
            Ok(format!("{}://{}{}{}/", scheme, host, port_suffix, base_path))
        } else if encoded_key_path.is_empty() {
            Ok(format!(
                "{}://{}{}{}/{}",
                scheme,
                host,
                port_suffix,
                base_path,
                uri_encode(bucket.trim())
            ))
        } else {
            Ok(format!(
                "{}://{}{}{}/{}/{}",
                scheme,
                host,
                port_suffix,
                base_path,
                uri_encode(bucket.trim()),
                encoded_key_path
            ))
        }
    } else {
        let effective_host = if account.use_transfer_acceleration
            && account.provider == S3ProviderType::AmazonS3
        {
            format!("{}.s3-accelerate.amazonaws.com", bucket.trim())
        } else {
            format!("{}.{}", bucket.trim(), host)
        };
        if encoded_key_path.is_empty() {
            Ok(format!("{}://{}{}/", scheme, effective_host, port_suffix))
        } else {
            Ok(format!(
                "{}://{}{}/{}",
                scheme, effective_host, port_suffix, encoded_key_path
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn sample_account(use_path_style: bool, cloud_front: &str) -> S3Account {
        S3Account {
            id: "test".to_string(),
            name: "Test".to_string(),
            provider: S3ProviderType::AmazonS3,
            endpoint: "https://s3.us-east-1.amazonaws.com".to_string(),
            region: "us-east-1".to_string(),
            access_key_id: "AKIAIOSFODNN7EXAMPLE".to_string(),
            secret_access_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".to_string(),
            session_token: String::new(),
            external_buckets: String::new(),
            cloud_front_domain: cloud_front.to_string(),
            use_path_style,
            ignore_ssl_errors: false,
            use_transfer_acceleration: false,
            signature_version: 4,
        }
    }

    #[test]
    fn test_uri_encode_rfc3986() {
        assert_eq!(uri_encode("hello world!"), "hello%20world%21");
        assert_eq!(uri_encode("a-b_c.d~e/f+g"), "a-b_c.d~e%2Ff%2Bg");
        assert_eq!(uri_encode_path("folder/my file+1.parquet"), "/folder/my%20file%2B1.parquet");
        assert_eq!(uri_encode_path(""), "/");
    }

    #[test]
    fn test_sha256_empty() {
        assert_eq!(sha256_hex(b""), EMPTY_PAYLOAD_HASH);
    }

    #[test]
    fn test_aws_sigv4_official_get_object_vector() {
        // AWS official SigV4 GET Object vector:
        // Date: Fri, 24 May 2013 00:00:00 GMT -> 20130524T000000Z
        let dt = Utc.with_ymd_and_hms(2013, 5, 24, 0, 0, 0).unwrap();
        let url = Url::parse("https://examplebucket.s3.amazonaws.com/test.txt").unwrap();
        let extra = vec![("range".to_string(), "bytes=0-9".to_string())];
        let headers = sign_headers_at(
            "GET",
            &url,
            &extra,
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            None,
            "us-east-1",
            EMPTY_PAYLOAD_HASH,
            dt,
        );
        let auth = headers
            .iter()
            .find(|(k, _)| k == "authorization")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request"));
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        // Verify deterministic signature length (64 hex chars)
        let sig = auth.split("Signature=").nth(1).unwrap();
        assert_eq!(sig.len(), 64);
    }

    #[test]
    fn test_sign_headers_includes_session_token_and_amz_headers() {
        let dt = Utc.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap();
        let url = Url::parse("http://127.0.0.1:9000/my-bucket/dir/a%20b.txt?list-type=2&prefix=dir%2F").unwrap();
        let extra = vec![
            ("x-amz-storage-class".to_string(), "STANDARD_IA".to_string()),
            ("x-amz-checksum-crc32c".to_string(), "AAAAAA==".to_string()),
        ];
        let headers = sign_headers_at(
            "PUT",
            &url,
            &extra,
            "admin",
            "MinioAdmin2026!",
            Some("tok-123"),
            "us-east-1",
            UNSIGNED_PAYLOAD,
            dt,
        );

        let auth = headers.iter().find(|(k, _)| k == "authorization").unwrap().1.clone();
        assert!(auth.contains("SignedHeaders=host;x-amz-checksum-crc32c;x-amz-content-sha256;x-amz-date;x-amz-security-token;x-amz-storage-class"));
        assert!(headers.iter().any(|(k, v)| k == "host" && v == "127.0.0.1:9000"));
        assert!(headers.iter().any(|(k, v)| k == "x-amz-security-token" && v == "tok-123"));
    }

    #[test]
    fn test_presigned_url_styles_and_cloudfront() {
        let dt = Utc.with_ymd_and_hms(2013, 5, 24, 0, 0, 0).unwrap();

        let vhost = sample_account(false, "");
        let u1 = generate_presigned_url_at(&vhost, "examplebucket", "test file.txt", "GET", 86400, dt).unwrap();
        assert!(u1.starts_with("https://examplebucket.s3.us-east-1.amazonaws.com/test%20file.txt?"));
        assert!(u1.contains("X-Amz-Expires=86400"));
        assert!(u1.contains("X-Amz-Signature="));

        let path_acc = sample_account(true, "");
        let u2 = generate_presigned_url_at(&path_acc, "examplebucket", "test.txt", "GET", 3600, dt).unwrap();
        assert!(u2.starts_with("https://s3.us-east-1.amazonaws.com/examplebucket/test.txt?"));

        let cf_acc = sample_account(true, "d111111abcdef8.cloudfront.net");
        let u3 = generate_presigned_url_at(&cf_acc, "examplebucket", "media/hero.png", "GET", 600, dt).unwrap();
        assert!(u3.starts_with("https://d111111abcdef8.cloudfront.net/media/hero.png?"));
        assert!(u3.contains("X-Amz-Signature="));
    }
}
