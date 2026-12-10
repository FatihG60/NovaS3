# NovaS3 v3

**Modern Rust + Tauri v2 + DuckDB S3 Object Storage & Data Lake Workstation**

NovaS3 v3 is a high-performance, native desktop S3 client and embedded DuckDB SQL workbench engineered in **Rust**, **Tauri v2**, **React 19**, **TypeScript**, and **Tailwind CSS v4**. It replaces heavyweight managed runtimes with zero-RAM streaming transfers, chunked `AES-256-GCM + Argon2id` client-side encryption, SQLite WAL transfer persistence, and native Apache Parquet + `httpfs` SQL analytics.

---

## Key Capabilities

- **Clean-Room AWS SigV4 Signer (`sigv4.rs`)**: Strict RFC 3986 URI encoding, `AWS4-HMAC-SHA256` request signing, `x-amz-*` header canonicalization, and presigned URL generation supporting path-style, virtual-hosted-style, and CloudFront overrides.
- **13 S3 & Compatible Providers**: Local MinIO (with automatic health check & detached local process startup), Demo Data Lake simulation, Amazon S3, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces, Ceph RGW, AWS GovCloud, AWS China, STS AssumeRole, Environment Credentials, and Custom S3-Compatible endpoints.
- **Streaming Multipart & Parallel Byte-Range Transfers (`transfer.rs`)**:
  - Persistent **SQLite WAL** queue (`transfers.db`) with resumable part tracking across pauses/restarts.
  - Streaming S3 Multipart Uploads (`InitiateMultipartUpload` -> parallel part uploads -> `CompleteMultipartUpload` / `AbortMultipartUpload`) without loading full files into RAM.
  - Parallel Byte-Range Downloads (`Range: bytes=start-end`) with atomic `.novas3part` assembly, CRC32C / SHA-256 verification, and shared atomic bandwidth throttling.
- **Chunked Authenticated Encryption (`crypto.rs`)**:
  - **NS3G v2**: Streaming `AES-256-GCM` with `Argon2id` key derivation, 64 KiB chunks, per-chunk XOR nonces, and AAD binding (`NS3G` + version + `chunk_index` + `is_final`) to prevent reordering or truncation.
  - Backward-compatible **NS3E v1** (`AES-256-CBC` + `PBKDF2-HMAC-SHA256`) auto-detection for decryption.
- **Embedded DuckDB SQL Engine & Native Previews (`duckdb_engine.rs`)**:
  - Auto-provisions official `duckdb.exe` (with `httpfs` + `parquet` + `json`) and executes S3 SQL queries directly via `CREATE SECRET` (`s3://...`) or Demo Data Lake local path rewriting.
  - Native previewer using `arrow`/`parquet`, `csv`, and `image` crates for Parquet schemas & rows, CSV/TSV tables, Monaco-editable JSON/XML/SQL/Markdown/code, images, encrypted file headers, and 16-byte hex dumps.
- **Complete S3 Management & System Integration**:
  - Real S3 REST XML APIs for `ContinuationToken` pagination, `?tagging`, `?acl`, `?versions`, `?versioning`, `?policy`, `?cors`, `?lifecycle`, `?website`, and `?object-lock`.
  - Folder sync diffing (`sync_engine.rs`), 17-command S3/MinIO CLI (`cli_engine.rs`), wire protocol logging, Windows Credential Manager secret storage (`vault.rs`), and native System Tray (`Show` / `Hide` / `Exit`).

---

## Architecture

```text
React 19 + TypeScript + Zustand + Monaco + @tanstack/react-virtual
                         |
                   Tauri v2 IPC
                         |
        +----------------+----------------+
        |                |                |
   s3_client.rs     transfer.rs     duckdb_engine.rs
   (SigV4 + XML)   (SQLite WAL +    (Arrow/Parquet +
                    Multipart/Range  httpfs DuckDB)
                         |
                     crypto.rs
              (NS3G AES-256-GCM + Argon2id)
```

---

## Prerequisites

- **Rust** (`stable` toolchain via `rustup`)
- **Node.js** (v20+ / npm)
- **WebView2 Runtime** (preinstalled on Windows 11 / 10)
- Optional: **Local MinIO** (`D:\MinIO\bin\minio.exe` on `127.0.0.1:9000`) for live S3 integration tests

---

## Development & Verification

```powershell
# Install frontend dependencies
npm install

# Type-check and build frontend
npx tsc --noEmit
npm run build

# Run Tauri dev mode (Vite + Rust)
npx tauri dev

# Run Rust linter and unit tests
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml --lib

# Run live MinIO + DuckDB E2E integration tests (requires local MinIO or D:\MinIO\bin\minio.exe)
cargo test --manifest-path src-tauri/Cargo.toml --test e2e_minio_duckdb -- --nocapture

# Build release binary (no installer bundle)
npx tauri build --no-bundle
```

---

## Local Windows Installation

Use `install-local.ps1` to build `novas3.exe`, install `NovaS3.exe` to `%LOCALAPPDATA%\Programs\NovaS3\NovaS3.exe`, create Start Menu and Desktop shortcuts, and register the Windows Apps & Features Uninstall entry:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-local.ps1
```

Skip rebuilding if `src-tauri\target\release\novas3.exe` is already built:

```powershell
powershell -ExecutionPolicy Bypass -File .\install-local.ps1 -SkipBuild
```
