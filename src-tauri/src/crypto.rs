use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use aes::Aes256;
use aes_gcm::{
    aead::{AeadInPlace, KeyInit},
    Aes256Gcm, Nonce, Tag,
};
use argon2::Argon2;
use cbc::cipher::{
    block_padding::{Pkcs7, RawPadding},
    BlockDecryptMut, BlockEncryptMut, KeyIvInit,
};
use pbkdf2::pbkdf2_hmac;
use rand::{rngs::OsRng, RngCore};
use sha2::Sha256;

pub const NS3G_MAGIC: &[u8; 4] = b"NS3G";
pub const NS3G_VERSION: u8 = 2;
pub const NS3G_HEADER_LEN: usize = 37;
pub const NS3G_DEFAULT_CHUNK_SIZE: u32 = 65_536; // 64 KiB
pub const NS3G_MAX_CHUNK_SIZE: u32 = 64 * 1024 * 1024; // 64 MiB safety cap
pub const GCM_TAG_LEN: usize = 16;

pub const NS3E_MAGIC: &[u8; 4] = b"NS3E";
pub const NS3E_HEADER_LEN: usize = 36; // 4B magic + 16B salt + 16B IV
pub const NS3E_PBKDF2_ITERATIONS: u32 = 100_000;

type Aes256CbcDec = cbc::Decryptor<Aes256>;
type Aes256CbcEnc = cbc::Encryptor<Aes256>;

/// Detects the encryption container format from a file header or buffer prefix.
pub fn detect_encryption_format(header: &[u8]) -> Option<&'static str> {
    if header.len() >= 5 && &header[0..4] == NS3G_MAGIC && header[4] == NS3G_VERSION {
        Some("NS3G-v2")
    } else if header.len() >= 4 && &header[0..4] == NS3E_MAGIC {
        Some("NS3E-v1")
    } else {
        None
    }
}

fn derive_ns3g_key(password: &str, salt: &[u8; 16]) -> Result<[u8; 32], String> {
    if password.is_empty() {
        return Err("Encryption password cannot be empty".to_string());
    }
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Argon2id key derivation failed: {e}"))?;
    Ok(key)
}

fn derive_ns3e_key(password: &str, salt: &[u8; 16]) -> Result<[u8; 32], String> {
    if password.is_empty() {
        return Err("Decryption password cannot be empty".to_string());
    }
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, NS3E_PBKDF2_ITERATIONS, &mut key);
    Ok(key)
}

/// Computes per-chunk 12-byte nonce = base_nonce XOR (chunk_index LE in last 8 bytes).
#[inline]
fn derive_chunk_nonce(base_nonce: &[u8; 12], chunk_index: u64) -> [u8; 12] {
    let mut nonce = *base_nonce;
    let idx_bytes = chunk_index.to_le_bytes();
    for i in 0..8 {
        nonce[4 + i] ^= idx_bytes[i];
    }
    nonce
}

/// Builds 14-byte AAD: ["NS3G", version, chunk_index.to_le_bytes(), is_final as u8].
#[inline]
fn build_ns3g_aad(version: u8, chunk_index: u64, is_final: bool) -> [u8; 14] {
    let mut aad = [0u8; 14];
    aad[0..4].copy_from_slice(NS3G_MAGIC);
    aad[4] = version;
    aad[5..13].copy_from_slice(&chunk_index.to_le_bytes());
    aad[13] = u8::from(is_final);
    aad
}

fn read_up_to<R: Read>(reader: &mut R, buf: &mut Vec<u8>, limit: usize) -> Result<(), String> {
    buf.clear();
    if buf.capacity() < limit {
        buf.reserve(limit - buf.capacity());
    }
    let mut tmp = [0u8; 8192];
    while buf.len() < limit {
        let want = (limit - buf.len()).min(tmp.len());
        match reader.read(&mut tmp[..want]) {
            Ok(0) => break,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(format!("I/O read error: {e}")),
        }
    }
    Ok(())
}

struct TempOutputGuard {
    temp_path: PathBuf,
    committed: bool,
}

impl TempOutputGuard {
    fn new(dst: &Path) -> Result<(Self, File), String> {
        if let Some(parent) = dst.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create output directory: {e}"))?;
            }
        }
        let file_name = dst
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("output");
        let nonce_suffix = uuid::Uuid::new_v4().simple().to_string();
        let temp_name = format!(".{file_name}.{nonce_suffix}.novas3tmp");
        let temp_path = dst.with_file_name(temp_name);
        let file = File::create(&temp_path)
            .map_err(|e| format!("Failed to create temporary output file: {e}"))?;
        Ok((
            Self {
                temp_path,
                committed: false,
            },
            file,
        ))
    }

    fn commit(mut self, dst: &Path) -> Result<(), String> {
        std::fs::rename(&self.temp_path, dst)
            .map_err(|e| format!("Failed to finalize output file {}: {e}", dst.display()))?;
        self.committed = true;
        Ok(())
    }
}

impl Drop for TempOutputGuard {
    fn drop(&mut self) {
        if !self.committed {
            let _ = std::fs::remove_file(&self.temp_path);
        }
    }
}

/// Streams `src` into `dst` using NS3G v2 chunked authenticated encryption
/// (AES-256-GCM + Argon2id) with bounded 64 KiB memory buffers.
/// Returns total encrypted output bytes written.
pub fn encrypt_file_streaming(src: &Path, dst: &Path, password: &str) -> Result<u64, String> {
    encrypt_file_streaming_with_chunk_size(src, dst, password, NS3G_DEFAULT_CHUNK_SIZE)
}

/// Same as `encrypt_file_streaming` with a configurable chunk size (for testing or tuning).
pub fn encrypt_file_streaming_with_chunk_size(
    src: &Path,
    dst: &Path,
    password: &str,
    chunk_size: u32,
) -> Result<u64, String> {
    if chunk_size == 0 || chunk_size > NS3G_MAX_CHUNK_SIZE {
        return Err(format!(
            "Invalid NS3G chunk size {chunk_size}: must be in 1..={NS3G_MAX_CHUNK_SIZE}"
        ));
    }

    let mut salt = [0u8; 16];
    let mut base_nonce = [0u8; 12];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut base_nonce);

    let mut key = derive_ns3g_key(password, &salt)?;
    let cipher = Aes256Gcm::new((&key).into());
    key.fill(0);

    let src_file =
        File::open(src).map_err(|e| format!("Failed to open source file {}: {e}", src.display()))?;
    let mut reader = BufReader::with_capacity(chunk_size as usize, src_file);

    let (guard, dst_file) = TempOutputGuard::new(dst)?;
    let mut writer = BufWriter::with_capacity(chunk_size as usize + GCM_TAG_LEN, dst_file);

    let mut header = [0u8; NS3G_HEADER_LEN];
    header[0..4].copy_from_slice(NS3G_MAGIC);
    header[4] = NS3G_VERSION;
    header[5..21].copy_from_slice(&salt);
    header[21..33].copy_from_slice(&base_nonce);
    header[33..37].copy_from_slice(&chunk_size.to_le_bytes());

    writer
        .write_all(&header)
        .map_err(|e| format!("Failed to write NS3G header: {e}"))?;
    let mut total_written = NS3G_HEADER_LEN as u64;

    let chunk_cap = chunk_size as usize;
    let mut curr_buf = Vec::with_capacity(chunk_cap);
    let mut next_buf = Vec::with_capacity(chunk_cap);

    read_up_to(&mut reader, &mut curr_buf, chunk_cap)?;

    let mut chunk_index: u64 = 0;
    loop {
        read_up_to(&mut reader, &mut next_buf, chunk_cap)?;
        let is_final = next_buf.is_empty();

        let chunk_nonce = derive_chunk_nonce(&base_nonce, chunk_index);
        let aad = build_ns3g_aad(NS3G_VERSION, chunk_index, is_final);
        let tag = cipher
            .encrypt_in_place_detached(Nonce::from_slice(&chunk_nonce), &aad, &mut curr_buf)
            .map_err(|e| format!("AES-256-GCM encryption failed at chunk {chunk_index}: {e}"))?;

        writer
            .write_all(&curr_buf)
            .map_err(|e| format!("Failed to write ciphertext chunk {chunk_index}: {e}"))?;
        writer
            .write_all(tag.as_slice())
            .map_err(|e| format!("Failed to write auth tag at chunk {chunk_index}: {e}"))?;
        total_written += (curr_buf.len() + GCM_TAG_LEN) as u64;

        if is_final {
            break;
        }
        chunk_index = chunk_index
            .checked_add(1)
            .ok_or_else(|| "NS3G chunk index overflow".to_string())?;
        std::mem::swap(&mut curr_buf, &mut next_buf);
    }

    writer
        .flush()
        .map_err(|e| format!("Failed to flush encrypted output: {e}"))?;
    drop(writer);
    guard.commit(dst)?;

    Ok(total_written)
}

/// Streams `src` (NS3G v2 format) into `dst` with bounded memory and full chunk authentication.
/// Returns total plaintext bytes written.
pub fn decrypt_file_streaming(src: &Path, dst: &Path, password: &str) -> Result<u64, String> {
    if password.is_empty() {
        return Err("Decryption password cannot be empty".to_string());
    }

    let src_file =
        File::open(src).map_err(|e| format!("Failed to open encrypted file {}: {e}", src.display()))?;
    let mut reader = BufReader::with_capacity(NS3G_DEFAULT_CHUNK_SIZE as usize + GCM_TAG_LEN, src_file);

    let mut header = [0u8; NS3G_HEADER_LEN];
    reader
        .read_exact(&mut header)
        .map_err(|e| format!("Invalid or truncated NS3G header: {e}"))?;

    if &header[0..4] != NS3G_MAGIC {
        return Err("Invalid magic bytes: expected NS3G".to_string());
    }
    let version = header[4];
    if version != NS3G_VERSION {
        return Err(format!("Unsupported NS3G version: {version}"));
    }

    let mut salt = [0u8; 16];
    salt.copy_from_slice(&header[5..21]);
    let mut base_nonce = [0u8; 12];
    base_nonce.copy_from_slice(&header[21..33]);
    let chunk_size = u32::from_le_bytes([header[33], header[34], header[35], header[36]]);
    if chunk_size == 0 || chunk_size > NS3G_MAX_CHUNK_SIZE {
        return Err(format!("Invalid NS3G chunk size in header: {chunk_size}"));
    }

    let mut key = derive_ns3g_key(password, &salt)?;
    let cipher = Aes256Gcm::new((&key).into());
    key.fill(0);

    let enc_chunk_cap = chunk_size as usize + GCM_TAG_LEN;
    let mut curr_buf = Vec::with_capacity(enc_chunk_cap);
    let mut next_buf = Vec::with_capacity(enc_chunk_cap);

    read_up_to(&mut reader, &mut curr_buf, enc_chunk_cap)?;
    if curr_buf.is_empty() {
        return Err("Truncated NS3G stream: missing encrypted chunks".to_string());
    }

    let (guard, dst_file) = TempOutputGuard::new(dst)?;
    let mut writer = BufWriter::with_capacity(chunk_size as usize, dst_file);
    let mut total_plaintext: u64 = 0;
    let mut chunk_index: u64 = 0;

    loop {
        read_up_to(&mut reader, &mut next_buf, enc_chunk_cap)?;
        let is_final = next_buf.is_empty();

        if !is_final && curr_buf.len() != enc_chunk_cap {
            return Err(format!(
                "Corrupted non-final NS3G chunk {chunk_index}: unexpected length {}",
                curr_buf.len()
            ));
        }
        if curr_buf.len() < GCM_TAG_LEN {
            return Err(format!(
                "Truncated NS3G chunk {chunk_index}: missing authentication tag"
            ));
        }

        let ct_len = curr_buf.len() - GCM_TAG_LEN;
        let (ciphertext, tag_slice) = curr_buf.split_at_mut(ct_len);
        let tag = Tag::from_slice(tag_slice);
        let chunk_nonce = derive_chunk_nonce(&base_nonce, chunk_index);
        let aad = build_ns3g_aad(version, chunk_index, is_final);

        cipher
            .decrypt_in_place_detached(Nonce::from_slice(&chunk_nonce), &aad, ciphertext, tag)
            .map_err(|_| {
                "NS3G decryption failed: wrong password, corrupted chunk, or tampered stream"
                    .to_string()
            })?;

        writer
            .write_all(ciphertext)
            .map_err(|e| format!("Failed to write decrypted plaintext: {e}"))?;
        total_plaintext += ct_len as u64;

        if is_final {
            break;
        }
        chunk_index = chunk_index
            .checked_add(1)
            .ok_or_else(|| "NS3G chunk index overflow".to_string())?;
        std::mem::swap(&mut curr_buf, &mut next_buf);
    }

    writer
        .flush()
        .map_err(|e| format!("Failed to flush decrypted output: {e}"))?;
    drop(writer);
    guard.commit(dst)?;

    Ok(total_plaintext)
}

/// Streams legacy NovaS3 v1 (`NS3E`) file decryption (AES-256-CBC + PBKDF2-HMAC-SHA256 100k + PKCS7)
/// with bounded memory.
fn decrypt_ns3e_file_streaming(src: &Path, dst: &Path, password: &str) -> Result<u64, String> {
    let src_file =
        File::open(src).map_err(|e| format!("Failed to open legacy NS3E file {}: {e}", src.display()))?;
    let mut reader = BufReader::with_capacity(65_536, src_file);

    let mut header = [0u8; NS3E_HEADER_LEN];
    reader
        .read_exact(&mut header)
        .map_err(|e| format!("Invalid or truncated NS3E header: {e}"))?;
    if &header[0..4] != NS3E_MAGIC {
        return Err("Invalid magic bytes: expected NS3E".to_string());
    }

    let mut salt = [0u8; 16];
    let mut iv = [0u8; 16];
    salt.copy_from_slice(&header[4..20]);
    iv.copy_from_slice(&header[20..36]);

    let mut key = derive_ns3e_key(password, &salt)?;
    let mut decryptor = Aes256CbcDec::new((&key).into(), (&iv).into());
    key.fill(0);

    const CBC_BUF_CAP: usize = 65_536; // multiple of 16
    let mut curr_buf = Vec::with_capacity(CBC_BUF_CAP);
    let mut next_buf = Vec::with_capacity(CBC_BUF_CAP);

    read_up_to(&mut reader, &mut curr_buf, CBC_BUF_CAP)?;
    if curr_buf.is_empty() || curr_buf.len() % 16 != 0 {
        return Err("Invalid NS3E ciphertext length: must be a non-empty multiple of 16 bytes".to_string());
    }

    let (guard, dst_file) = TempOutputGuard::new(dst)?;
    let mut writer = BufWriter::with_capacity(CBC_BUF_CAP, dst_file);
    let mut total_written: u64 = 0;

    loop {
        read_up_to(&mut reader, &mut next_buf, CBC_BUF_CAP)?;
        let is_final = next_buf.is_empty();
        if curr_buf.is_empty() || curr_buf.len() % 16 != 0 {
            return Err("Invalid NS3E ciphertext block alignment".to_string());
        }

        if is_final {
            let block_count = curr_buf.len() / 16;
            if block_count > 1 {
                let prefix_end = (block_count - 1) * 16;
                for chunk in curr_buf[..prefix_end].chunks_exact_mut(16) {
                    let block = cbc::cipher::Block::<Aes256CbcDec>::from_mut_slice(chunk);
                    decryptor.decrypt_block_mut(block);
                }
                writer
                    .write_all(&curr_buf[..prefix_end])
                    .map_err(|e| format!("Failed to write decrypted NS3E bytes: {e}"))?;
                total_written += prefix_end as u64;

                let last_block =
                    cbc::cipher::Block::<Aes256CbcDec>::from_mut_slice(&mut curr_buf[prefix_end..]);
                decryptor.decrypt_block_mut(last_block);
                let unpadded = Pkcs7::raw_unpad(&curr_buf[prefix_end..])
                    .map_err(|_| "NS3E decryption failed: invalid password or PKCS7 padding".to_string())?;
                writer
                    .write_all(unpadded)
                    .map_err(|e| format!("Failed to write final NS3E bytes: {e}"))?;
                total_written += unpadded.len() as u64;
            } else {
                let last_block = cbc::cipher::Block::<Aes256CbcDec>::from_mut_slice(&mut curr_buf);
                decryptor.decrypt_block_mut(last_block);
                let unpadded = Pkcs7::raw_unpad(&curr_buf)
                    .map_err(|_| "NS3E decryption failed: invalid password or PKCS7 padding".to_string())?;
                writer
                    .write_all(unpadded)
                    .map_err(|e| format!("Failed to write final NS3E bytes: {e}"))?;
                total_written += unpadded.len() as u64;
            }
            break;
        } else {
            for chunk in curr_buf.chunks_exact_mut(16) {
                let block = cbc::cipher::Block::<Aes256CbcDec>::from_mut_slice(chunk);
                decryptor.decrypt_block_mut(block);
            }
            writer
                .write_all(&curr_buf)
                .map_err(|e| format!("Failed to write decrypted NS3E bytes: {e}"))?;
            total_written += curr_buf.len() as u64;
            std::mem::swap(&mut curr_buf, &mut next_buf);
        }
    }

    writer
        .flush()
        .map_err(|e| format!("Failed to flush NS3E decrypted output: {e}"))?;
    drop(writer);
    guard.commit(dst)?;

    Ok(total_written)
}

/// Auto-detects `NS3G` (v2 AES-256-GCM + Argon2id) or legacy `NS3E` (v1 AES-256-CBC + PBKDF2)
/// and stream-decrypts `src` to `dst`. Returns plaintext byte count.
pub fn decrypt_auto_file(src: &Path, dst: &Path, password: &str) -> Result<u64, String> {
    let mut file =
        File::open(src).map_err(|e| format!("Failed to open encrypted file {}: {e}", src.display()))?;
    let mut magic = [0u8; 5];
    let n = file
        .read(&mut magic)
        .map_err(|e| format!("Failed to read file header {}: {e}", src.display()))?;
    drop(file);

    if n >= 4 && &magic[0..4] == NS3G_MAGIC {
        decrypt_file_streaming(src, dst, password)
    } else if n >= 4 && &magic[0..4] == NS3E_MAGIC {
        decrypt_ns3e_file_streaming(src, dst, password)
    } else {
        Err("Unrecognized encrypted file header (expected NS3G or NS3E)".to_string())
    }
}

/// Encrypts an in-memory slice into NS3G v2 format (`AES-256-GCM + Argon2id`).
pub fn encrypt_bytes_ns3g(plaintext: &[u8], password: &str) -> Result<Vec<u8>, String> {
    encrypt_bytes_ns3g_with_chunk_size(plaintext, password, NS3G_DEFAULT_CHUNK_SIZE)
}

pub fn encrypt_bytes_ns3g_with_chunk_size(
    plaintext: &[u8],
    password: &str,
    chunk_size: u32,
) -> Result<Vec<u8>, String> {
    if chunk_size == 0 || chunk_size > NS3G_MAX_CHUNK_SIZE {
        return Err(format!("Invalid NS3G chunk size: {chunk_size}"));
    }

    let mut salt = [0u8; 16];
    let mut base_nonce = [0u8; 12];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut base_nonce);

    let mut key = derive_ns3g_key(password, &salt)?;
    let cipher = Aes256Gcm::new((&key).into());
    key.fill(0);

    let chunk_cap = chunk_size as usize;
    let total_chunks = if plaintext.is_empty() {
        1
    } else {
        plaintext.len().div_ceil(chunk_cap)
    };
    let mut out = Vec::with_capacity(NS3G_HEADER_LEN + plaintext.len() + total_chunks * GCM_TAG_LEN);
    out.extend_from_slice(NS3G_MAGIC);
    out.push(NS3G_VERSION);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&base_nonce);
    out.extend_from_slice(&chunk_size.to_le_bytes());

    if plaintext.is_empty() {
        let aad = build_ns3g_aad(NS3G_VERSION, 0, true);
        let tag = cipher
            .encrypt_in_place_detached(Nonce::from_slice(&base_nonce), &aad, &mut [])
            .map_err(|e| format!("AES-256-GCM encryption failed: {e}"))?;
        out.extend_from_slice(tag.as_slice());
        return Ok(out);
    }

    let mut buf = Vec::with_capacity(chunk_cap);
    for (idx, chunk) in plaintext.chunks(chunk_cap).enumerate() {
        let chunk_index = idx as u64;
        let is_final = idx + 1 == total_chunks;
        buf.clear();
        buf.extend_from_slice(chunk);

        let chunk_nonce = derive_chunk_nonce(&base_nonce, chunk_index);
        let aad = build_ns3g_aad(NS3G_VERSION, chunk_index, is_final);
        let tag = cipher
            .encrypt_in_place_detached(Nonce::from_slice(&chunk_nonce), &aad, &mut buf)
            .map_err(|e| format!("AES-256-GCM encryption failed at chunk {chunk_index}: {e}"))?;
        out.extend_from_slice(&buf);
        out.extend_from_slice(tag.as_slice());
    }

    Ok(out)
}

/// Auto-detects `NS3G` v2 or legacy `NS3E` v1 in memory and decrypts.
pub fn decrypt_bytes_auto(ciphertext: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if ciphertext.len() >= 4 && &ciphertext[0..4] == NS3G_MAGIC {
        decrypt_bytes_ns3g(ciphertext, password)
    } else if ciphertext.len() >= 4 && &ciphertext[0..4] == NS3E_MAGIC {
        decrypt_bytes_ns3e(ciphertext, password)
    } else {
        Err("Unrecognized encrypted payload header (expected NS3G or NS3E)".to_string())
    }
}

fn decrypt_bytes_ns3g(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if data.len() < NS3G_HEADER_LEN + GCM_TAG_LEN {
        return Err("Truncated NS3G payload".to_string());
    }
    if data[4] != NS3G_VERSION {
        return Err(format!("Unsupported NS3G version: {}", data[4]));
    }

    let mut salt = [0u8; 16];
    let mut base_nonce = [0u8; 12];
    salt.copy_from_slice(&data[5..21]);
    base_nonce.copy_from_slice(&data[21..33]);
    let chunk_size = u32::from_le_bytes([data[33], data[34], data[35], data[36]]);
    if chunk_size == 0 || chunk_size > NS3G_MAX_CHUNK_SIZE {
        return Err(format!("Invalid NS3G chunk size in header: {chunk_size}"));
    }

    let mut key = derive_ns3g_key(password, &salt)?;
    let cipher = Aes256Gcm::new((&key).into());
    key.fill(0);

    let payload = &data[NS3G_HEADER_LEN..];
    let enc_chunk_cap = chunk_size as usize + GCM_TAG_LEN;
    let total_chunks = payload.len().div_ceil(enc_chunk_cap);
    let mut out = Vec::with_capacity(payload.len().saturating_sub(total_chunks * GCM_TAG_LEN));
    let mut buf = Vec::with_capacity(chunk_size as usize);

    for (idx, enc_chunk) in payload.chunks(enc_chunk_cap).enumerate() {
        let is_final = idx + 1 == total_chunks;
        if !is_final && enc_chunk.len() != enc_chunk_cap {
            return Err("Corrupted non-final NS3G chunk".to_string());
        }
        if enc_chunk.len() < GCM_TAG_LEN {
            return Err("Truncated NS3G chunk: missing tag".to_string());
        }
        let ct_len = enc_chunk.len() - GCM_TAG_LEN;
        buf.clear();
        buf.extend_from_slice(&enc_chunk[..ct_len]);
        let tag = Tag::from_slice(&enc_chunk[ct_len..]);

        let chunk_index = idx as u64;
        let chunk_nonce = derive_chunk_nonce(&base_nonce, chunk_index);
        let aad = build_ns3g_aad(NS3G_VERSION, chunk_index, is_final);
        cipher
            .decrypt_in_place_detached(Nonce::from_slice(&chunk_nonce), &aad, &mut buf, tag)
            .map_err(|_| "NS3G decryption failed: wrong password or tampered payload".to_string())?;
        out.extend_from_slice(&buf);
    }

    Ok(out)
}

fn decrypt_bytes_ns3e(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if data.len() < NS3E_HEADER_LEN + 16 {
        return Err("Truncated NS3E payload".to_string());
    }
    let mut salt = [0u8; 16];
    let mut iv = [0u8; 16];
    salt.copy_from_slice(&data[4..20]);
    iv.copy_from_slice(&data[20..36]);

    let mut key = derive_ns3e_key(password, &salt)?;
    let cipher_bytes = &data[NS3E_HEADER_LEN..];
    let mut buf = cipher_bytes.to_vec();
    let decrypted = Aes256CbcDec::new((&key).into(), (&iv).into())
        .decrypt_padded_mut::<Pkcs7>(&mut buf)
        .map_err(|_| "NS3E decryption failed: wrong password or invalid PKCS7 padding".to_string())?;
    key.fill(0);
    Ok(decrypted.to_vec())
}

/// Legacy NovaS3 v1 encryptor (retained for backward-compatibility tests & fixtures).
pub fn encrypt_bytes_legacy_ns3e(plaintext: &[u8], password: &str) -> Result<Vec<u8>, String> {
    if password.is_empty() {
        return Err("Encryption password cannot be empty".to_string());
    }
    let mut salt = [0u8; 16];
    let mut iv = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut iv);

    let mut key = derive_ns3e_key(password, &salt)?;
    let pad_len = 16 - (plaintext.len() % 16);
    let mut buf = Vec::with_capacity(NS3E_HEADER_LEN + plaintext.len() + pad_len);
    buf.extend_from_slice(NS3E_MAGIC);
    buf.extend_from_slice(&salt);
    buf.extend_from_slice(&iv);
    let msg_start = buf.len();
    buf.resize(msg_start + plaintext.len() + pad_len, 0);
    buf[msg_start..msg_start + plaintext.len()].copy_from_slice(plaintext);

    let enc_len = Aes256CbcEnc::new((&key).into(), (&iv).into())
        .encrypt_padded_mut::<Pkcs7>(&mut buf[msg_start..], plaintext.len())
        .map_err(|e| format!("Legacy NS3E encryption failed: {e}"))?
        .len();
    key.fill(0);
    buf.truncate(msg_start + enc_len);
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("novas3_crypto_test_{name}_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ns3g_multi_chunk_streaming_roundtrip_and_exact_boundary() {
        let dir = temp_test_dir("roundtrip");
        let chunk_sz: u32 = 4096;

        // Test 1: Multi-chunk non-aligned size (3 chunks + partial 4th = 13,579 bytes)
        let data: Vec<u8> = (0..13_579).map(|i| ((i * 31 + 7) % 251) as u8).collect();
        let src = dir.join("plain.bin");
        let enc = dir.join("plain.bin.enc");
        let dec = dir.join("plain.bin.dec");
        fs::write(&src, &data).unwrap();

        let enc_bytes = encrypt_file_streaming_with_chunk_size(&src, &enc, "S3cr3tP@ss!", chunk_sz).unwrap();
        assert_eq!(enc_bytes, fs::metadata(&enc).unwrap().len());
        assert_eq!(detect_encryption_format(&fs::read(&enc).unwrap()), Some("NS3G-v2"));

        let dec_bytes = decrypt_auto_file(&enc, &dec, "S3cr3tP@ss!").unwrap();
        assert_eq!(dec_bytes, data.len() as u64);
        assert_eq!(fs::read(&dec).unwrap(), data);

        // Test 2: Exact multiple of chunk_size (2 * 4096 = 8192 bytes)
        let exact_data = vec![0xABu8; (chunk_sz as usize) * 2];
        let src_exact = dir.join("exact.bin");
        let enc_exact = dir.join("exact.bin.enc");
        let dec_exact = dir.join("exact.bin.dec");
        fs::write(&src_exact, &exact_data).unwrap();
        let exact_enc_len =
            encrypt_file_streaming_with_chunk_size(&src_exact, &enc_exact, "ExactPass", chunk_sz).unwrap();
        // Should be header + 2 chunks * (4096 + 16), no extra empty trailing chunk
        assert_eq!(exact_enc_len as usize, NS3G_HEADER_LEN + 2 * (chunk_sz as usize + GCM_TAG_LEN));
        decrypt_file_streaming(&enc_exact, &dec_exact, "ExactPass").unwrap();
        assert_eq!(fs::read(&dec_exact).unwrap(), exact_data);

        // Test 3: Empty 0-byte file
        let src_empty = dir.join("empty.bin");
        let enc_empty = dir.join("empty.bin.enc");
        let dec_empty = dir.join("empty.bin.dec");
        fs::write(&src_empty, &[]).unwrap();
        encrypt_file_streaming(&src_empty, &enc_empty, "EmptyPass").unwrap();
        let dec_empty_len = decrypt_auto_file(&enc_empty, &dec_empty, "EmptyPass").unwrap();
        assert_eq!(dec_empty_len, 0);
        assert!(fs::read(&dec_empty).unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ns3g_wrong_password_bitflip_and_truncation_rejected() {
        let dir = temp_test_dir("security");
        let chunk_sz: u32 = 2048;
        let data: Vec<u8> = (0..5000).map(|i| (i % 256) as u8).collect();
        let src = dir.join("secret.dat");
        let enc = dir.join("secret.dat.enc");
        let dec = dir.join("secret.dat.dec");
        fs::write(&src, &data).unwrap();
        encrypt_file_streaming_with_chunk_size(&src, &enc, "RightPassword", chunk_sz).unwrap();

        // Wrong password
        let err_pw = decrypt_auto_file(&enc, &dec, "WrongPassword").unwrap_err();
        assert!(err_pw.contains("decryption failed") || err_pw.contains("wrong password"));
        assert!(!dec.exists(), "failed decryption must not leave partial output file");

        // Bit-flip tamper inside chunk 1
        let orig_enc = fs::read(&enc).unwrap();
        let mut tampered = orig_enc.clone();
        tampered[NS3G_HEADER_LEN + 100] ^= 0x01;
        let enc_tampered = dir.join("tampered.enc");
        fs::write(&enc_tampered, &tampered).unwrap();
        assert!(decrypt_file_streaming(&enc_tampered, &dec, "RightPassword").is_err());
        assert!(!dec.exists());

        // Truncation right on chunk 0 boundary (drops chunk 1 & chunk 2)
        let truncated = &orig_enc[..NS3G_HEADER_LEN + chunk_sz as usize + GCM_TAG_LEN];
        let enc_trunc = dir.join("trunc.enc");
        fs::write(&enc_trunc, truncated).unwrap();
        assert!(decrypt_file_streaming(&enc_trunc, &dec, "RightPassword").is_err());
        assert!(!dec.exists());

        // Prefix/chunk-swap attack (swap chunk 0 and chunk 1 of identical size)
        let c0_start = NS3G_HEADER_LEN;
        let c_len = chunk_sz as usize + GCM_TAG_LEN;
        let mut swapped = orig_enc.clone();
        let (first, rest) = swapped[c0_start..].split_at_mut(c_len);
        first.swap_with_slice(&mut rest[..c_len]);
        let enc_swapped = dir.join("swapped.enc");
        fs::write(&enc_swapped, &swapped).unwrap();
        assert!(decrypt_file_streaming(&enc_swapped, &dec, "RightPassword").is_err());

        // Extension attack (append forged trailing chunk after final chunk)
        let mut extended = orig_enc.clone();
        extended.extend_from_slice(&[0u8; 32]);
        let enc_ext = dir.join("extended.enc");
        fs::write(&enc_ext, &extended).unwrap();
        assert!(decrypt_file_streaming(&enc_ext, &dec, "RightPassword").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ns3g_and_legacy_ns3e_bytes_and_file_compat() {
        let dir = temp_test_dir("compat");
        let plaintext = b"NovaS3 v3 Lakehouse Telemetry & Encrypted Parquet Payload!";

        // NS3G bytes round-trip
        let ns3g_bytes = encrypt_bytes_ns3g_with_chunk_size(plaintext, "BytePass123", 1024).unwrap();
        assert_eq!(detect_encryption_format(&ns3g_bytes), Some("NS3G-v2"));
        let ns3g_plain = decrypt_bytes_auto(&ns3g_bytes, "BytePass123").unwrap();
        assert_eq!(ns3g_plain, plaintext);
        assert!(decrypt_bytes_auto(&ns3g_bytes, "BadPass").is_err());

        // Legacy NS3E bytes & streaming file auto-decryption
        let large_legacy: Vec<u8> = (0..140_000).map(|i| ((i * 13) % 253) as u8).collect();
        let ns3e_bytes = encrypt_bytes_legacy_ns3e(&large_legacy, "LegacyV1Pass!").unwrap();
        assert_eq!(detect_encryption_format(&ns3e_bytes), Some("NS3E-v1"));
        assert_eq!(decrypt_bytes_auto(&ns3e_bytes, "LegacyV1Pass!").unwrap(), large_legacy);

        let ns3e_file = dir.join("legacy_v1.enc");
        let ns3e_dec = dir.join("legacy_v1.dec");
        fs::write(&ns3e_file, &ns3e_bytes).unwrap();
        let written = decrypt_auto_file(&ns3e_file, &ns3e_dec, "LegacyV1Pass!").unwrap();
        assert_eq!(written, large_legacy.len() as u64);
        assert_eq!(fs::read(&ns3e_dec).unwrap(), large_legacy);

        // Wrong password on legacy NS3E file
        assert!(decrypt_auto_file(&ns3e_file, &dir.join("fail.dec"), "WrongLegacy").is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
