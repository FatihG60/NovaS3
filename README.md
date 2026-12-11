<div align="center">

<img src="src-tauri/icons/128x128.png" width="88" height="88" alt="NovaS3 v3 logo" />

# NovaS3 v3

**Modern Rust + Tauri v2 + DuckDB S3 Object Storage & Data Lake Workstation.**

[![Version](https://img.shields.io/badge/release-v3.0.0-2563EB?style=flat-square)](https://github.com/FatihG60/NovaS3/releases/latest)
[![Rust](https://img.shields.io/badge/Rust-Edition_2021-0F172A?style=flat-square&logo=rust&logoColor=white)](src-tauri/Cargo.toml)
[![Tauri](https://img.shields.io/badge/Tauri-v2.13.0-1E293B?style=flat-square&logo=tauri&logoColor=24C8D8)](src-tauri/tauri.conf.json)
[![React](https://img.shields.io/badge/React-19.3-0F172A?style=flat-square&logo=react&logoColor=61DAFB)](package.json)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4.3-0F172A?style=flat-square&logo=tailwindcss&logoColor=38BDF8)](package.json)
[![DuckDB](https://img.shields.io/badge/DuckDB-httpfs_%2B_Parquet-0F172A?style=flat-square)](src-tauri/src/duckdb_engine.rs)
[![License: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](LICENSE)

[Download](https://github.com/FatihG60/NovaS3/releases/latest) · [Overview](#overview) · [Architecture](#architecture) · [Core Engines](#core-capabilities--engines) · [Desktop Interface](#desktop-interface--keyboard-shortcuts) · [Quick Start](#quick-start--verification) · [Windows Installers](#windows-installers--release-artifacts) · [Tech Stack](#technology-stack)

</div>

---

## Overview

**NovaS3 v3** pairs an asynchronous Rust + Tauri v2 backend with a frameless, Operate-Mode React 19 desktop interface (`#0A0B0F`) and an embedded DuckDB `httpfs` SQL engine. Instead of loading large objects into memory or relying on heavyweight runtimes, NovaS3 streams multipart uploads and parallel byte-range downloads directly through SQLite WAL persistence while providing native Parquet/CSV previews, client-side authenticated encryption, and full S3 bucket/object governance.

| Pillar | What NovaS3 v3 Delivers |
| :--- | :--- |
| **Clean-Room SigV4 & 13 S3 Providers** | Custom RFC 3986 `AWS4-HMAC-SHA256` signer supporting Local MinIO (with automatic health check), Demo Data Lake, Amazon S3, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean Spaces, Ceph RGW, GovCloud, China, STS AssumeRole, Env Vars, and custom S3 endpoints. |
| **Zero-RAM Streaming Transfers** | Persistent SQLite WAL queue (`transfers.db`) with pause/resume/cancel, S3 Multipart Uploads, parallel byte-range downloads, CRC32C / SHA-256 verification, and atomic bandwidth throttling. |
| **Chunked NS3G Encryption** | Streaming `AES-256-GCM` with `Argon2id` key derivation (`NS3G v2`, 64 KiB chunks with per-chunk XOR nonces and AAD binding) plus backward-compatible `NS3E v1` (`AES-256-CBC` + `PBKDF2`) decryption. |
| **Embedded DuckDB SQL & Previews** | Native Arrow/Parquet, CSV/TSV, image, hex, and Monaco code/text inspection alongside direct `s3://` SQL analytics via DuckDB `httpfs`. |

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 + TypeScript UI\nZustand · Monaco · Virtual Table"] <-->|"Tauri v2 IPC Commands & Events"| CMD["commands.rs & App State\nsrc-tauri/src/commands.rs"]
    TRAY["System Tray Keep-Alive\nShow / Hide / Exit"] --> UI

    CMD --> S3["s3_client.rs + sigv4.rs\nSigV4 Signing & S3 REST XML"]
    CMD --> XFER["transfer.rs\nMultipart & Byte-Range Queue"]
    CMD --> DUCK["duckdb_engine.rs\nArrow/Parquet + httpfs SQL"]
    CMD --> SYNC["sync_engine.rs & cli_engine.rs\nFolder Diff & 17-Cmd CLI"]

    XFER --> CRYPT["crypto.rs\nNS3G AES-256-GCM + Argon2id"]
    XFER --> DB["SQLite WAL\ntransfers.db"]
    S3 --> ENDPOINT["S3 / MinIO / R2 / B2\nObject Storage Endpoints"]
    CMD --> VAULT["vault.rs\nWindows Credential Manager"]
```

---

## Core Capabilities & Engines

| Module | File | Key Capabilities |
| :--- | :--- | :--- |
| **AWS SigV4 Signer** | [`sigv4.rs`](src-tauri/src/sigv4.rs) | Strict RFC 3986 URI encoding, `AWS4-HMAC-SHA256` request signing, `x-amz-*` header canonicalization, and SigV4 presigned URLs (path-style, virtual-hosted-style, and CloudFront overrides). |
| **S3 REST Client** | [`s3_client.rs`](src-tauri/src/s3_client.rs) | `ContinuationToken` pagination, bucket creation/deletion, `?tagging`, `?acl`, `?versions`, `?versioning`, `?policy`, `?cors`, `?lifecycle`, `?website`, `?object-lock`, and HTTP Wire Log capture. |
| **Transfer Engine** | [`transfer.rs`](src-tauri/src/transfer.rs) | Persistent SQLite WAL queue (`transfers.db`), streaming S3 multipart uploads, parallel byte-range downloads with `.novas3part` assembly, CRC32C/SHA-256 integrity checks, and rate limiting. |
| **Client-Side Crypto** | [`crypto.rs`](src-tauri/src/crypto.rs) | `NS3G v2` (`Argon2id` + `AES-256-GCM`, 64 KiB authenticated chunks preventing reordering/truncation) and `NS3E v1` (`PBKDF2-HMAC-SHA256` + `AES-256-CBC`) decryption. |
| **DuckDB & Previewer** | [`duckdb_engine.rs`](src-tauri/src/duckdb_engine.rs) | Auto-provisions `duckdb.exe` (`httpfs` + `parquet` + `json`), executes `s3://` SQL via `CREATE SECRET`, and powers Arrow/Parquet, CSV, image, encrypted header, and 16-byte hex previews. |
| **Folder Sync** | [`sync_engine.rs`](src-tauri/src/sync_engine.rs) | Compares local directories against S3 prefixes (`NewLocal`, `Modified`, `Equal`) and queues selective differential uploads. |
| **S3 / MinIO CLI** | [`cli_engine.rs`](src-tauri/src/cli_engine.rs) | Embedded command console (`/minio status`, `/prometheus`, `/account list`, `/file list`, `help`) with command history and live output logging. |
| **Credential Vault** | [`vault.rs`](src-tauri/src/vault.rs) | Stores S3 secrets in Windows Credential Manager via `keyring` (`3.6.3`) and manages local MinIO process detection/startup. |

---

## Desktop Interface & Keyboard Shortcuts

Designed for **Operate-Mode** clarity (`1480×900`, minimum `1100×700`) with a calm obsidian palette (`#0A0B0F` / `#0E1016`), single `#3B82F6` cobalt accent, WCAG AA contrast, and zero visual clutter:

- **TitleBar & Command Palette:** Custom stacked-hexagon SVG mark, active account/bucket context pill, centered Command Palette trigger (`Ctrl+K`) with categorized actions, accounts, buckets, and objects, plus one-click Storage Analytics and DuckDB SQL Lab launchers.
- **Resizable Sidebar & Account Switcher:** Custom opaque Account Switcher popover (with inline delete confirmation), filterable bucket list with skeleton loading, pinned path bookmarks, live MinIO erasure-set disk telemetry, and drag-resizable width (`200–380 px`).
- **Sortable Virtualized Explorer:** Multi-column sorting (folders grouped cleanly on top), checkbox + `Shift+Click` range selection, hover quick-actions (`Önizle`, `İndir`, `URI Kopyala`), drag-and-drop upload overlay, and a safe inline delete confirmation banner.
- **Resizable Inspector & Sub-Panels:** 9 compact tabs (`Önizleme`, `DuckDB SQL`, `Başlıklar`, `ACL`, `Sürümler`, `Etiketler`, `Kova Ayarları`, `Eşitleme`, `Transfer & CLI`) with maximize/collapse controls, `ResizeObserver`-backed Monaco editor, table row filtering with click-to-copy cells, draggable SQL split, custom toggle switches, CLI `↑`/`↓` history, and semantic HTTP Wire Log badges (`2xx`/`4xx`/`5xx`).

| Shortcut | Scope | Action |
| :--- | :--- | :--- |
| `Ctrl+K` | Global | Open / close Command Palette |
| `Ctrl+B` | Global (outside inputs) | Show / hide Sidebar |
| `Ctrl+J` | Global (outside inputs) | Show / hide bottom Inspector Pane |
| `Ctrl+F` | Object Explorer | Focus object/prefix filter search |
| `Ctrl+S` | Text Preview Editor | Save edited text/JSON/SQL/Markdown directly back to S3 |
| `Ctrl+Enter` | DuckDB SQL Lab | Execute active SQL query |
| `ArrowUp` / `ArrowDown` | Object Table / CLI | Move selection row (table) or cycle command history (CLI) |
| `Enter` / `Backspace` | Object Table | Open folder or preview file / Navigate up one prefix level |
| `Ctrl+A` / `Delete` | Object Table | Select all filtered items / Trigger inline delete confirmation |

---

## Quick Start & Verification

### Prerequisites

- **Rust** (`stable` toolchain via `rustup`)
- **Node.js** (v20+ / npm)
- **WebView2 Runtime** (preinstalled on Windows 10 / 11)
- Optional: **Local MinIO** (`D:\MinIO\bin\minio.exe` on `127.0.0.1:9000`) for live S3 integration tests

### Development, Build & Tests

```powershell
git clone https://github.com/FatihG60/NovaS3.git
cd NovaS3

# Install frontend dependencies
npm install

# Type-check and build production frontend -> dist/
npm run build

# Run hot-reload React 19 UI + Rust Tauri v2 backend
npx tauri dev

# Run Rust linter and unit tests
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
cargo test --manifest-path src-tauri/Cargo.toml --lib

# Run live MinIO + DuckDB E2E integration tests (requires local MinIO)
cargo test --manifest-path src-tauri/Cargo.toml --test e2e_minio_duckdb -- --nocapture

# Compile standalone release binary -> src-tauri/target/release/novas3.exe
npx tauri build --no-bundle
```

---

## Windows Installers & Release Artifacts

> Pre-built Windows installers (`NovaS3_3.0.0_x64-setup.exe`, `NovaS3_3.0.0_x64_tr-TR.msi`) and `SHA256SUMS.txt` are published on the [Releases page](https://github.com/FatihG60/NovaS3/releases/latest) (automated via [`.github/workflows/release.yml`](.github/workflows/release.yml)).

| Task | Command | Output |
| :--- | :--- | :--- |
| **Build `.exe` (NSIS) & `.msi` (WiX)** | `powershell -NoProfile -ExecutionPolicy Bypass -File .\build-installers.ps1` | Stages `release/NovaS3_3.0.0_x64-setup.exe` (Turkish/English selector), `release/NovaS3_3.0.0_x64_tr-TR.msi`, and `release/SHA256SUMS.txt`. |
| **Local Windows Install** | `powershell -NoProfile -ExecutionPolicy Bypass -File .\install-local.ps1` | Builds `novas3.exe`, installs to `%LOCALAPPDATA%\Programs\NovaS3\NovaS3.exe` with `NovaS3.ico`, creates Start Menu & Desktop shortcuts, refreshes Windows icon cache, and registers Control Panel Uninstall metadata (pass `-SkipBuild` to reuse an existing binary). |

---

## Technology Stack

| Layer | Technologies & Verified Versions |
| :--- | :--- |
| **Desktop Host & IPC** | Tauri `2.13.0` (`tray-icon`, `dialog`, `fs`, `shell`) |
| **Rust Core & Storage** | Rust Edition `2021`, Tokio `1.54.1`, Reqwest `0.12.28` (`native-tls`, `http2`), Quick-XML `0.37.5`, Rusqlite `0.32.1` (`bundled`) |
| **Data Lake & Media** | Apache Arrow `54.3.1`, Parquet `54.3.1`, CSV `1.x`, Image `0.25.10`, Zip `2.6.1`, Embedded DuckDB CLI (`httpfs`) |
| **Cryptography & Vault** | `aes-gcm` `0.10.3`, `argon2` `0.5.3`, `cbc` `0.1.2`, `pbkdf2` `0.12`, `sha2` `0.10`, `hmac` `0.12`, `crc32c` `0.6`, `keyring` `3.6.3` |
| **Frontend & Tooling** | React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4.3.5`, Vite `6.4.6`, Zustand `5.1.0`, Monaco Editor `0.52.2`, TanStack Virtual `3.14.34`, Lucide React `0.511.0` |

<details>
<summary><strong>Project Structure</strong></summary>

```text
├── src/                               # React 19 + Tailwind CSS v4 Operate-Mode UI
│   ├── api/tauri.ts                   # Typed Tauri v2 IPC client + browser preview mock backend
│   ├── store/useNovaStore.ts          # Zustand application & workspace layout state
│   ├── types/s3.ts                    # Shared S3, transfer, DuckDB & telemetry DTOs
│   └── components/                    # TitleBar, Sidebar, StatusBar, ObjectExplorer, InspectorPane,
│                                      # PreviewTab, DuckDbLab, ObjectDetailTabs, BucketConfigPanel,
│                                      # SyncPanel, TransferCliPanel, CodeEditor, CommandPalette, Modals
├── src-tauri/                         # Rust Backend & Tauri v2 Host
│   ├── Cargo.toml / Cargo.lock        # novas3 -> novas3.exe
│   ├── tauri.conf.json                # NSIS (.exe) & WiX (.msi) bundle configuration
│   ├── build.rs                       # Cargo rerun triggers for icon assets
│   ├── icons/                         # Multi-resolution PNGs (32–512px) & Windows ICO (16–256px)
│   ├── windows/                       # nsis-hooks.nsh, libunwind.wxs & wix-gnullvm.json
│   ├── resources/                     # Bundled duckdb.exe resource
│   ├── src/                           # commands, s3_client, sigv4, transfer, crypto, duckdb_engine,
│   │                                  # sync_engine, cli_engine, vault, models, lib, main
│   └── tests/e2e_minio_duckdb.rs      # Live MinIO + DuckDB E2E integration tests
├── .github/workflows/release.yml      # Tag-triggered Windows NSIS & MSI GitHub Release workflow
├── build-installers.ps1               # Local NSIS (.exe), WiX (.msi) & SHA256SUMS.txt builder
├── install-local.ps1                  # Per-user local Windows installer & shortcut setup
├── CHANGELOG.md                       # Version history
└── LICENSE                            # MIT License
```

</details>

---

## Security & Storage

- **Secrets:** S3 secret keys and session tokens are stored in **Windows Credential Manager** via `vault.rs` (`keyring`), keeping sensitive credentials out of plaintext frontend state.
- **Transfer Persistence:** Multipart upload part maps, byte-range download checkpoints, and queue states persist under SQLite WAL (`transfers.db`).
- **Authenticated Encryption:** Client-side `NS3G v2` encryption derives keys with `Argon2id` and authenticates every 64 KiB block using `AES-256-GCM` with `chunk_index` and `is_final` AAD bindings.

---

## License

Released under the [MIT License](LICENSE).
