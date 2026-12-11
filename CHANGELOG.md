# Changelog

All notable changes to **NovaS3 v3** are documented in this file.

## [3.0.0] - 2026-12-11

### Added
- **Clean-Room Rust S3 Core & SigV4 Signer (`sigv4.rs`, `s3_client.rs`)**: RFC 3986 URI encoding, `AWS4-HMAC-SHA256` signing, presigned URL generation, `ContinuationToken` pagination, ACLs, tagging, versioning, bucket policies, CORS, lifecycle, static website, and object-lock APIs across 13 S3-compatible providers.
- **Persistent Multipart & Byte-Range Transfer Engine (`transfer.rs`)**: SQLite WAL queue (`transfers.db`) with pause/resume/cancel, parallel byte-range downloads, CRC32C / SHA-256 verification, and atomic bandwidth throttling.
- **Client-Side Streaming Encryption (`crypto.rs`)**: Chunked `NS3G v2` (`Argon2id` + `AES-256-GCM`, 64 KiB blocks with AAD binding) and backward-compatible `NS3E v1` (`PBKDF2` + `AES-256-CBC`) decryption.
- **Embedded DuckDB SQL Lab & Native Previewer (`duckdb_engine.rs`)**: Direct `s3://` SQL analytics via `httpfs` + `parquet`, Parquet/CSV/TSV table previews, Monaco text/code editor, image zoom preview, and 16-byte hex dumps.
- **Operate-Mode Desktop UI/UX (`src/`)**: Frameless dark obsidian interface (`#0A0B0F`) with custom Account Switcher popover, resizable Sidebar (`Ctrl+B`) and Inspector (`Ctrl+J`), sortable virtualized object table, multi-select (`Shift+Click` / `Ctrl+A`), inline safe delete confirmation, grouped Command Palette (`Ctrl+K`), Storage Analytics modal, and bottom Status Bar.
- **Desktop Branding & Windows Packaging**: Stacked titanium-sapphire hexagonal squircle icon (`16px`–`512px`), `build-installers.ps1` (NSIS `.exe` + WiX `.msi` + `SHA256SUMS.txt`), `install-local.ps1`, and automated GitHub Actions release workflow (`.github/workflows/release.yml`).
