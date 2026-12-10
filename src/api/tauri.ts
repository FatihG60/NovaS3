import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import type {
  BucketAnalytics,
  DataPreviewResult,
  DuckDbQueryResult,
  ListObjectsPage,
  MinioHealthTelemetry,
  S3Account,
  S3AclGrant,
  S3Bookmark,
  S3BucketConfig,
  S3BucketItem,
  S3MetadataEntry,
  S3ObjectItem,
  S3ObjectVersion,
  S3SyncComparisonItem,
  S3TagEntry,
  TransferEvent,
  TransferTask,
  WireLogEntry,
} from "../types/s3";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// ============================================================================
// Browser Preview Mock Backend (used automatically outside Tauri runtime)
// ============================================================================

const mockListeners = new Set<(task: TransferTask) => void>();

function emitMockTransfer(task: TransferTask) {
  for (const cb of mockListeners) {
    cb(task);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function formatHexPreview(text: string): string {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(text).slice(0, 512);
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const slice = bytes.slice(offset, offset + 16);
    const hexParts: string[] = [];
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (i < slice.length) {
        const b = slice[i];
        hexParts.push(b.toString(16).padStart(2, "0").toUpperCase());
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hexParts.push("  ");
        ascii += " ";
      }
      if (i === 7) hexParts.push("");
    }
    lines.push(
      `${offset.toString(16).padStart(8, "0").toUpperCase()}  ${hexParts.join(" ")}  |${ascii}|`,
    );
  }
  return lines.join("\n");
}

function createSampleSvgDataUrl(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320">
    <rect width="640" height="320" fill="#0F1117"/>
    <rect x="24" y="24" width="592" height="272" rx="6" fill="#13161F" stroke="#1C202B"/>
    <rect x="48" y="64" width="140" height="72" rx="4" fill="#192338" stroke="#3B82F6"/>
    <text x="118" y="96" fill="#ECEEF2" font-family="monospace" font-size="12" text-anchor="middle">NovaS3 v3</text>
    <text x="118" y="116" fill="#7A8090" font-family="monospace" font-size="10" text-anchor="middle">SigV4 + Tauri</text>
    <path d="M188 100 L248 100" stroke="#3B82F6" stroke-width="2"/>
    <rect x="248" y="64" width="140" height="72" rx="4" fill="#161922" stroke="#262B38"/>
    <text x="318" y="96" fill="#ECEEF2" font-family="monospace" font-size="12" text-anchor="middle">MinIO EC:2</text>
    <text x="318" y="116" fill="#7A8090" font-family="monospace" font-size="10" text-anchor="middle">4 Disk Pool</text>
    <path d="M388 100 L448 100" stroke="#3B82F6" stroke-width="2"/>
    <rect x="448" y="64" width="144" height="72" rx="4" fill="#161922" stroke="#262B38"/>
    <text x="520" y="96" fill="#ECEEF2" font-family="monospace" font-size="12" text-anchor="middle">DuckDB httpfs</text>
    <text x="520" y="116" fill="#7A8090" font-family="monospace" font-size="10" text-anchor="middle">Parquet Zero-Copy</text>
    <rect x="48" y="172" width="544" height="96" rx="4" fill="#0A0B0E" stroke="#1C202B"/>
    <text x="68" y="202" fill="#7A8090" font-family="monospace" font-size="11">STREAMING ARCHITECTURE: 64 KiB NS3G AES-256-GCM + Argon2id</text>
    <text x="68" y="226" fill="#3B82F6" font-family="monospace" font-size="11">SELECT Region, COUNT(*), AVG(BandwidthGbps) FROM read_parquet('s3://...')</text>
    <text x="68" y="250" fill="#7A8090" font-family="monospace" font-size="11">SQLite WAL Multipart Queue · 8x Parallel Byte-Range Download</text>
  </svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

const MOCK_TELEMETRY_PARQUET_ROWS: string[][] = [
  ["eu-central-1", "node-fra-01", "24.8", "14200", "41.2", "ONLINE"],
  ["eu-central-1", "node-fra-02", "23.9", "13890", "39.8", "ONLINE"],
  ["eu-central-1", "node-fra-03", "25.4", "15100", "44.0", "ONLINE"],
  ["us-east-1", "node-iad-01", "19.2", "11450", "52.1", "ONLINE"],
  ["us-east-1", "node-iad-02", "20.1", "11820", "48.6", "ONLINE"],
  ["ap-southeast-1", "node-sin-01", "16.8", "9240", "63.4", "DEGRADED"],
  ["eu-west-1", "node-dub-01", "22.5", "12900", "36.7", "ONLINE"],
  ["eu-west-1", "node-dub-02", "22.1", "12740", "37.2", "ONLINE"],
];

const MOCK_ORDERS_PARQUET_ROWS: string[][] = [
  ["ORD-9001", "2026-12-01", "eu-central-1", "Enterprise Tier", "14800.00", "SETTLED"],
  ["ORD-9002", "2026-12-02", "us-east-1", "DataLake Sync", "6420.50", "SETTLED"],
  ["ORD-9003", "2026-12-03", "eu-west-1", "MinIO Cluster", "29500.00", "PENDING"],
  ["ORD-9004", "2026-12-04", "eu-central-1", "Cold Archive", "3120.75", "SETTLED"],
  ["ORD-9005", "2026-12-05", "ap-southeast-1", "Edge Cache", "8940.00", "SETTLED"],
];

const MOCK_CSV_CONTENT = [
  "timestamp,service,level,latency_ms,region,status",
  "2026-12-10T18:10:02Z,sigv4-signer,INFO,2.1,eu-central-1,200",
  "2026-12-10T18:10:05Z,multipart-worker,INFO,18.4,eu-central-1,200",
  "2026-12-10T18:10:09Z,duckdb-httpfs,INFO,41.7,us-east-1,200",
  "2026-12-10T18:10:12Z,minio-erasure,WARN,94.2,eu-central-1,206",
  "2026-12-10T18:10:18Z,ns3g-crypto,INFO,5.6,eu-west-1,200",
].join("\n");

const MOCK_JSON_CONTENT = JSON.stringify(
  {
    pipeline: "novas3-datalake-ingest",
    version: "3.0.0",
    storage: {
      engine: "MinIO EC:2",
      partSizeBytes: 8388608,
      checksumAlgorithm: "CRC32C",
      encryption: "NS3G-AES-256-GCM-Argon2id",
    },
    duckdb: {
      httpfsEnabled: true,
      urlStyle: "path",
      parquetCompression: "ZSTD",
    },
  },
  null,
  2,
);

const MOCK_MD_CONTENT = `# NovaS3 v3 Veri Gölü Mimarisi

Bu kova, DuckDB \`httpfs\` üzerinden doğrudan sorgulanabilen Apache Parquet veri setlerini ve şifreli NS3G arşivlerini barındırır.

## Örnek Sorgular
- \`telemetry/cluster_metrics_2026.parquet\`
- \`orders/enterprise_orders_2026.parquet\`

## Güvenlik
İstemci taraflı şifreleme (\`NS3G\`), 64 KiB bloklar halinde Argon2id + AES-256-GCM ile akış tabanlı uygulanır.
`;

interface MockState {
  accounts: S3Account[];
  bookmarks: S3Bookmark[];
  bucketsByAccount: Record<string, S3BucketItem[]>;
  objectsByBucket: Record<string, S3ObjectItem[]>;
  textContents: Record<string, string>;
  metadataByObject: Record<string, S3MetadataEntry[]>;
  aclByObject: Record<string, S3AclGrant[]>;
  versionsByObject: Record<string, S3ObjectVersion[]>;
  tagsByObject: Record<string, S3TagEntry[]>;
  bucketConfigs: Record<string, S3BucketConfig>;
  transfers: TransferTask[];
  wireLogs: WireLogEntry[];
  bandwidthLimitKbps: number;
  verifyIntegrity: boolean;
}

const mockState: MockState = {
  accounts: [
    {
      id: "local-minio",
      name: "Yerel MinIO Sunucusu (D:\\MinIO)",
      provider: "MinIO",
      endpoint: "http://127.0.0.1:9000",
      region: "us-east-1",
      accessKeyId: "admin",
      secretAccessKey: "MinioAdmin2026!",
      sessionToken: "",
      externalBuckets: "",
      cloudFrontDomain: "",
      usePathStyle: true,
      ignoreSslErrors: false,
      useTransferAcceleration: false,
      signatureVersion: 4,
    },
    {
      id: "demo-datalake",
      name: "Yerel Veri Gölü Simülasyonu",
      provider: "DemoDataLake",
      endpoint: "https://s3.datalake.novas3.local",
      region: "eu-central-1",
      accessKeyId: "AKIANOVAS3DEMOLAKE26",
      secretAccessKey: "NovaS3DemoSecretKey2026!DataLake#SigV4",
      sessionToken: "",
      externalBuckets: "partner-shared-feeds",
      cloudFrontDomain: "",
      usePathStyle: true,
      ignoreSslErrors: false,
      useTransferAcceleration: false,
      signatureVersion: 4,
    },
  ],
  bookmarks: [
    {
      id: "bm-1",
      title: "Parquet Telemetri",
      accountId: "local-minio",
      bucketName: "analytics-datalake-2026",
      prefix: "telemetry/",
    },
    {
      id: "bm-2",
      title: "Sipariş Veri Seti",
      accountId: "local-minio",
      bucketName: "analytics-datalake-2026",
      prefix: "orders/",
    },
  ],
  bucketsByAccount: {
    "local-minio": [
      {
        name: "analytics-datalake-2026",
        creationDate: "2026-01-14T09:15:00Z",
        region: "us-east-1",
        objectCount: 9,
        totalSize: 189_420_112,
        isExternal: false,
        versioningEnabled: true,
      },
      {
        name: "raw-telemetry-ingest",
        creationDate: "2026-03-02T14:30:00Z",
        region: "us-east-1",
        objectCount: 3,
        totalSize: 54_120_800,
        isExternal: false,
        versioningEnabled: false,
      },
      {
        name: "backup-vault-cold",
        creationDate: "2026-06-18T11:05:00Z",
        region: "us-east-1",
        objectCount: 2,
        totalSize: 412_880_000,
        isExternal: false,
        versioningEnabled: true,
      },
    ],
    "demo-datalake": [
      {
        name: "analytics-datalake-2026",
        creationDate: "2026-02-10T08:00:00Z",
        region: "eu-central-1",
        objectCount: 9,
        totalSize: 189_420_112,
        isExternal: false,
        versioningEnabled: true,
      },
      {
        name: "partner-shared-feeds",
        creationDate: "2026-05-22T16:40:00Z",
        region: "eu-central-1",
        objectCount: 1,
        totalSize: 4_194_304,
        isExternal: true,
        versioningEnabled: false,
      },
    ],
  },
  objectsByBucket: {
    "analytics-datalake-2026": [
      {
        key: "telemetry/",
        name: "telemetry/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-10T18:00:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "orders/",
        name: "orders/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-10T17:45:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "configs/",
        name: "configs/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-09T12:20:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "logs/",
        name: "logs/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-10T18:10:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "secrets/",
        name: "secrets/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-08T09:10:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "assets/",
        name: "assets/",
        isFolder: true,
        size: 0,
        lastModified: "2026-12-07T15:30:00Z",
        etag: "",
        storageClass: "STANDARD",
        contentType: "application/x-directory",
        encryption: "-",
        versionCount: 0,
      },
      {
        key: "telemetry/cluster_metrics_2026.parquet",
        name: "cluster_metrics_2026.parquet",
        isFolder: false,
        size: 68_421_120,
        lastModified: "2026-12-10T18:05:14Z",
        etag: "7f9a3d10c84b2a19e4102b8e4c1d9011-9",
        storageClass: "STANDARD",
        contentType: "application/vnd.apache.parquet",
        encryption: "SSE-S3",
        versionCount: 2,
      },
      {
        key: "telemetry/edge_latency_rollups.parquet",
        name: "edge_latency_rollups.parquet",
        isFolder: false,
        size: 42_180_440,
        lastModified: "2026-12-10T16:40:02Z",
        etag: "4a18c2e79d33f5a10042bc91a20e3112-6",
        storageClass: "STANDARD_IA",
        contentType: "application/vnd.apache.parquet",
        encryption: "SSE-S3",
        versionCount: 1,
      },
      {
        key: "orders/enterprise_orders_2026.parquet",
        name: "enterprise_orders_2026.parquet",
        isFolder: false,
        size: 54_901_320,
        lastModified: "2026-12-10T17:42:30Z",
        etag: "b901f23c84a21e77c9012b44e881a014-7",
        storageClass: "STANDARD",
        contentType: "application/vnd.apache.parquet",
        encryption: "SSE-S3",
        versionCount: 3,
      },
      {
        key: "configs/pipeline_manifest.json",
        name: "pipeline_manifest.json",
        isFolder: false,
        size: MOCK_JSON_CONTENT.length,
        lastModified: "2026-12-09T12:20:11Z",
        etag: "91d4a7c22b8e04f183d209c1e5a147b0",
        storageClass: "STANDARD",
        contentType: "application/json",
        encryption: "-",
        versionCount: 2,
      },
      {
        key: "logs/ingest_events.csv",
        name: "ingest_events.csv",
        isFolder: false,
        size: MOCK_CSV_CONTENT.length,
        lastModified: "2026-12-10T18:10:19Z",
        etag: "3c8e21a09f44d1e2b870c9a21f4e8123",
        storageClass: "STANDARD",
        contentType: "text/csv",
        encryption: "-",
        versionCount: 1,
      },
      {
        key: "secrets/vault_backup.bin.enc",
        name: "vault_backup.bin.enc",
        isFolder: false,
        size: 23_890_432,
        lastModified: "2026-12-08T09:14:44Z",
        etag: "e21c840a1f993b71d002a8c1f74b2190-3",
        storageClass: "GLACIER",
        contentType: "application/octet-stream",
        encryption: "NS3G",
        versionCount: 1,
      },
      {
        key: "assets/architecture_diagram.svg",
        name: "architecture_diagram.svg",
        isFolder: false,
        size: 1_824,
        lastModified: "2026-12-07T15:32:00Z",
        etag: "84b10c92e711f402a981d2c7710e4a11",
        storageClass: "STANDARD",
        contentType: "image/svg+xml",
        encryption: "-",
        versionCount: 1,
      },
      {
        key: "README_DATALAKE.md",
        name: "README_DATALAKE.md",
        isFolder: false,
        size: MOCK_MD_CONTENT.length,
        lastModified: "2026-12-06T10:12:00Z",
        etag: "5d910a8b74e2c10938f120b7c84e1902",
        storageClass: "STANDARD",
        contentType: "text/markdown",
        encryption: "-",
        versionCount: 1,
      },
      {
        key: "snapshot_checkpoint.bin",
        name: "snapshot_checkpoint.bin",
        isFolder: false,
        size: 24_976,
        lastModified: "2026-12-05T22:00:00Z",
        etag: "1109f4e2a78c3d90b218e4a7c910f234",
        storageClass: "DEEP_ARCHIVE",
        contentType: "application/octet-stream",
        encryption: "-",
        versionCount: 1,
      },
    ],
    "raw-telemetry-ingest": [
      {
        key: "2026-12-10_batch_01.parquet",
        name: "2026-12-10_batch_01.parquet",
        isFolder: false,
        size: 31_457_280,
        lastModified: "2026-12-10T17:00:00Z",
        etag: "a82f910c3e44b192d004f812a9c01e42-4",
        storageClass: "STANDARD",
        contentType: "application/vnd.apache.parquet",
        encryption: "SSE-S3",
        versionCount: 1,
      },
      {
        key: "2026-12-10_batch_02.csv",
        name: "2026-12-10_batch_02.csv",
        isFolder: false,
        size: 22_663_520,
        lastModified: "2026-12-10T17:30:00Z",
        etag: "c19d820f4a11e730b912a40e7c19f821-3",
        storageClass: "STANDARD",
        contentType: "text/csv",
        encryption: "-",
        versionCount: 1,
      },
    ],
    "backup-vault-cold": [
      {
        key: "pg_dump_20261209.sql.enc",
        name: "pg_dump_20261209.sql.enc",
        isFolder: false,
        size: 412_880_000,
        lastModified: "2026-12-09T03:00:00Z",
        etag: "f440a81c92e1d703b819c024e8a12d99-50",
        storageClass: "GLACIER",
        contentType: "application/octet-stream",
        encryption: "NS3G",
        versionCount: 1,
      },
    ],
    "partner-shared-feeds": [
      {
        key: "partner_events_q4.parquet",
        name: "partner_events_q4.parquet",
        isFolder: false,
        size: 4_194_304,
        lastModified: "2026-12-08T14:10:00Z",
        etag: "d9102c84e71a9042b81c440e91a204f1",
        storageClass: "STANDARD",
        contentType: "application/vnd.apache.parquet",
        encryption: "-",
        versionCount: 1,
      },
    ],
  },
  textContents: {
    "configs/pipeline_manifest.json": MOCK_JSON_CONTENT,
    "logs/ingest_events.csv": MOCK_CSV_CONTENT,
    "README_DATALAKE.md": MOCK_MD_CONTENT,
  },
  metadataByObject: {},
  aclByObject: {},
  versionsByObject: {},
  tagsByObject: {},
  bucketConfigs: {},
  transfers: [
    {
      id: "tr-demo-1",
      accountId: "local-minio",
      bucketName: "analytics-datalake-2026",
      objectKey: "telemetry/cluster_metrics_2026.parquet",
      localPath: "D:\\Datasets\\cluster_metrics_2026.parquet",
      fileName: "cluster_metrics_2026.parquet",
      direction: "Upload",
      state: "Completed",
      totalBytes: 68_421_120,
      transferredBytes: 68_421_120,
      progress: 100,
      partCount: 9,
      completedParts: 9,
      speedBytesPerSec: 184_200_000,
      integrityHash: "sha256:9f4a82c1d07e...b841",
      encryptedCse: false,
      statusText: "Tamamlandı (Multipart + CRC32C doğrulandı)",
      createdAt: "2026-12-10T18:04:50Z",
      updatedAt: "2026-12-10T18:05:14Z",
    },
  ],
  wireLogs: [
    {
      id: "wl-1",
      timestamp: "18:05:12.401",
      method: "GET",
      uri: "http://127.0.0.1:9000/analytics-datalake-2026?list-type=2&delimiter=%2F&max-keys=500",
      status: "200 OK",
      durationMs: 11,
    },
    {
      id: "wl-2",
      timestamp: "18:05:14.118",
      method: "GET",
      uri: "http://127.0.0.1:9000/minio/health/enterprise",
      status: "200 OK",
      durationMs: 4,
    },
  ],
  bandwidthLimitKbps: 0,
  verifyIntegrity: true,
};

function appendWireLog(method: string, uri: string, status = "200 OK", durationMs = 9) {
  const d = new Date();
  const timestamp = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(
    d.getSeconds(),
  ).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  mockState.wireLogs.unshift({
    id: `wl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp,
    method,
    uri,
    status,
    durationMs,
  });
  if (mockState.wireLogs.length > 500) {
    mockState.wireLogs.length = 500;
  }
}

function getEndpointForAccount(accountId: string): string {
  return mockState.accounts.find((a) => a.id === accountId)?.endpoint ?? "http://127.0.0.1:9000";
}

// ============================================================================
// IPC Invoker Wrapper
// ============================================================================

async function callCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

// ============================================================================
// Exported Typed Backend API
// ============================================================================

export async function listAccounts(): Promise<S3Account[]> {
  if (isTauriRuntime()) return callCommand("list_accounts");
  return [...mockState.accounts];
}

export async function saveAccount(account: S3Account): Promise<S3Account[]> {
  if (isTauriRuntime()) return callCommand("save_account", { account });
  const idx = mockState.accounts.findIndex((a) => a.id === account.id);
  if (idx >= 0) {
    mockState.accounts[idx] = account;
  } else {
    mockState.accounts.push(account);
    mockState.bucketsByAccount[account.id] = mockState.bucketsByAccount[account.id] ?? [];
  }
  appendWireLog("PUT", `vault://accounts/${account.id}`, "200 OK", 3);
  return [...mockState.accounts];
}

export async function deleteAccount(accountId: string): Promise<S3Account[]> {
  if (isTauriRuntime()) return callCommand("delete_account", { accountId });
  mockState.accounts = mockState.accounts.filter((a) => a.id !== accountId);
  return [...mockState.accounts];
}

export async function listBookmarks(): Promise<S3Bookmark[]> {
  if (isTauriRuntime()) return callCommand("list_bookmarks");
  return [...mockState.bookmarks];
}

export async function saveBookmark(bookmark: S3Bookmark): Promise<S3Bookmark[]> {
  if (isTauriRuntime()) return callCommand("save_bookmark", { bookmark });
  const idx = mockState.bookmarks.findIndex((b) => b.id === bookmark.id);
  if (idx >= 0) mockState.bookmarks[idx] = bookmark;
  else mockState.bookmarks.push(bookmark);
  return [...mockState.bookmarks];
}

export async function deleteBookmark(bookmarkId: string): Promise<S3Bookmark[]> {
  if (isTauriRuntime()) return callCommand("delete_bookmark", { bookmarkId });
  mockState.bookmarks = mockState.bookmarks.filter((b) => b.id !== bookmarkId);
  return [...mockState.bookmarks];
}

export async function listBuckets(accountId: string): Promise<S3BucketItem[]> {
  if (isTauriRuntime()) return callCommand("list_buckets", { accountId });
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/`, "200 OK", 12);
  return [...(mockState.bucketsByAccount[accountId] ?? [])];
}

export async function createBucket(accountId: string, bucket: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("create_bucket", { accountId, bucket });
  const list = mockState.bucketsByAccount[accountId] ?? [];
  if (!list.some((b) => b.name === bucket)) {
    list.push({
      name: bucket,
      creationDate: nowIso(),
      region: "us-east-1",
      objectCount: 0,
      totalSize: 0,
      isExternal: false,
      versioningEnabled: false,
    });
    mockState.bucketsByAccount[accountId] = list;
    mockState.objectsByBucket[bucket] = [];
  }
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}`, "200 OK", 18);
}

export async function deleteBucket(accountId: string, bucket: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("delete_bucket", { accountId, bucket });
  mockState.bucketsByAccount[accountId] = (mockState.bucketsByAccount[accountId] ?? []).filter(
    (b) => b.name !== bucket,
  );
  delete mockState.objectsByBucket[bucket];
  appendWireLog("DELETE", `${getEndpointForAccount(accountId)}/${bucket}`, "204 No Content", 14);
}

export async function computeBucketAnalytics(
  accountId: string,
  bucket: string,
): Promise<BucketAnalytics> {
  if (isTauriRuntime()) return callCommand("compute_bucket_analytics", { accountId, bucket });
  const items = (mockState.objectsByBucket[bucket] ?? []).filter((o) => !o.isFolder);
  const classPrices: Record<string, number> = {
    STANDARD: 0.023,
    STANDARD_IA: 0.0125,
    GLACIER: 0.004,
    DEEP_ARCHIVE: 0.00099,
  };
  const classMap = new Map<string, { count: number; bytes: number }>();
  const extMap = new Map<string, { count: number; bytes: number }>();
  let totalBytes = 0;
  for (const item of items) {
    totalBytes += item.size;
    const sc = item.storageClass || "STANDARD";
    const cEntry = classMap.get(sc) ?? { count: 0, bytes: 0 };
    cEntry.count += 1;
    cEntry.bytes += item.size;
    classMap.set(sc, cEntry);

    const ext = item.name.includes(".") ? `.${item.name.split(".").pop()}` : "(yok)";
    const eEntry = extMap.get(ext) ?? { count: 0, bytes: 0 };
    eEntry.count += 1;
    eEntry.bytes += item.size;
    extMap.set(ext, eEntry);
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}?list-type=2`, "200 OK", 21);
  return {
    bucketName: bucket,
    totalObjects: items.length,
    totalBytes,
    byStorageClass: Array.from(classMap.entries()).map(([storageClass, v]) => ({
      storageClass,
      objectCount: v.count,
      totalBytes: v.bytes,
      estimatedMonthlyUsd: (v.bytes / (1024 * 1024 * 1024)) * (classPrices[storageClass] ?? 0.023),
    })),
    byExtension: Array.from(extMap.entries())
      .map(([extension, v]) => ({ extension, count: v.count, totalBytes: v.bytes }))
      .sort((a, b) => b.totalBytes - a.totalBytes),
  };
}

export async function getMinioTelemetry(accountId: string): Promise<MinioHealthTelemetry> {
  if (isTauriRuntime()) return callCommand("get_minio_telemetry", { accountId });
  const account = mockState.accounts.find((a) => a.id === accountId);
  const isMinio = Boolean(
    account?.provider === "MinIO" || account?.endpoint.includes("127.0.0.1"),
  );
  return {
    online: isMinio,
    engineName: isMinio ? "MinIO Erasure Engine" : "Demo DataLake FS",
    releaseTag: "RELEASE.2026-02-18T19-42-00Z",
    goVersion: "go1.24.0",
    numGoroutines: 184,
    erasureSetDriveCount: 4,
    standardScDataDrives: 2,
    standardScParity: 2,
    kmsEnabled: false,
    autoEncryptionEnabled: false,
    freeDiskSpaceBytes: 842_150_400_000,
    totalDiskSpaceBytes: 1_000_000_000_000,
    usedDiskSpaceBytes: 157_849_600_000,
    bucketCount: (mockState.bucketsByAccount[accountId] ?? []).length,
  };
}

export async function listObjectsPage(
  accountId: string,
  bucket: string,
  prefix: string,
  continuationToken: string | null,
  maxKeys = 500,
): Promise<ListObjectsPage> {
  if (isTauriRuntime()) {
    return callCommand("list_objects_page", {
      accountId,
      bucket,
      prefix,
      continuationToken,
      maxKeys,
    });
  }
  const all = mockState.objectsByBucket[bucket] ?? [];
  const normPrefix = prefix ? (prefix.endsWith("/") ? prefix : `${prefix}/`) : "";
  const directItems: S3ObjectItem[] = [];
  const seenFolders = new Set<string>();

  for (const obj of all) {
    if (!obj.key.startsWith(normPrefix)) continue;
    const rest = obj.key.slice(normPrefix.length);
    if (!rest) continue;
    const slashIdx = rest.indexOf("/");
    if (slashIdx >= 0) {
      const folderName = rest.slice(0, slashIdx + 1);
      const folderKey = `${normPrefix}${folderName}`;
      if (!seenFolders.has(folderKey)) {
        seenFolders.add(folderKey);
        directItems.push({
          key: folderKey,
          name: folderName,
          isFolder: true,
          size: 0,
          lastModified: obj.lastModified,
          etag: "",
          storageClass: "STANDARD",
          contentType: "application/x-directory",
          encryption: "-",
          versionCount: 0,
        });
      }
    } else if (!obj.isFolder) {
      directItems.push({ ...obj, name: rest });
    }
  }

  directItems.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const offset = continuationToken ? Number.parseInt(continuationToken, 10) || 0 : 0;
  const page = directItems.slice(offset, offset + maxKeys);
  const nextOffset = offset + page.length;
  const isTruncated = nextOffset < directItems.length;

  appendWireLog(
    "GET",
    `${getEndpointForAccount(accountId)}/${bucket}?list-type=2&prefix=${encodeURIComponent(normPrefix)}&delimiter=%2F&max-keys=${maxKeys}`,
    "200 OK",
    8,
  );

  return {
    items: page,
    nextContinuationToken: isTruncated ? String(nextOffset) : null,
    isTruncated,
    prefix: normPrefix,
    keyCount: page.length,
  };
}

export async function createFolder(
  accountId: string,
  bucket: string,
  prefix: string,
): Promise<void> {
  if (isTauriRuntime()) return callCommand("create_folder", { accountId, bucket, prefix });
  const norm = prefix.endsWith("/") ? prefix : `${prefix}/`;
  const list = mockState.objectsByBucket[bucket] ?? [];
  if (!list.some((o) => o.key === norm)) {
    list.push({
      key: norm,
      name: norm.split("/").filter(Boolean).pop() + "/",
      isFolder: true,
      size: 0,
      lastModified: nowIso(),
      etag: "",
      storageClass: "STANDARD",
      contentType: "application/x-directory",
      encryption: "-",
      versionCount: 0,
    });
    mockState.objectsByBucket[bucket] = list;
  }
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${norm}`, "200 OK", 10);
}

export async function deleteObject(accountId: string, bucket: string, key: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("delete_object", { accountId, bucket, key });
  mockState.objectsByBucket[bucket] = (mockState.objectsByBucket[bucket] ?? []).filter(
    (o) => o.key !== key && !(key.endsWith("/") && o.key.startsWith(key)),
  );
  appendWireLog("DELETE", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "204 No Content", 11);
}

export async function getObjectBytes(
  accountId: string,
  bucket: string,
  key: string,
  maxBytes?: number,
): Promise<Uint8Array> {
  if (isTauriRuntime()) {
    const arr = await callCommand<number[]>("get_object_bytes", {
      accountId,
      bucket,
      key,
      maxBytes: maxBytes ?? 16_777_216,
    });
    return new Uint8Array(arr);
  }
  const text = mockState.textContents[key] ?? `NovaS3 Mock Object: s3://${bucket}/${key}`;
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 7);
  return new TextEncoder().encode(text);
}

export async function saveObjectBytes(
  accountId: string,
  bucket: string,
  key: string,
  bytes: Uint8Array | number[],
  contentType?: string,
): Promise<void> {
  const byteArr = Array.isArray(bytes) ? bytes : Array.from(bytes);
  if (isTauriRuntime()) {
    return callCommand("save_object_bytes", {
      accountId,
      bucket,
      key,
      bytes: byteArr,
      contentType: contentType ?? "application/octet-stream",
    });
  }
  mockState.textContents[key] = new TextDecoder().decode(new Uint8Array(byteArr));
  const list = mockState.objectsByBucket[bucket] ?? [];
  const existing = list.find((o) => o.key === key);
  if (existing) {
    existing.size = byteArr.length;
    existing.lastModified = nowIso();
  } else {
    list.push({
      key,
      name: key.split("/").pop() || key,
      isFolder: false,
      size: byteArr.length,
      lastModified: nowIso(),
      etag: Math.random().toString(16).slice(2).padEnd(32, "0").slice(0, 32),
      storageClass: "STANDARD",
      contentType: contentType ?? "text/plain",
      encryption: "-",
      versionCount: 1,
    });
    mockState.objectsByBucket[bucket] = list;
  }
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 15);
}

export async function previewObject(
  accountId: string,
  bucket: string,
  key: string,
): Promise<DataPreviewResult> {
  if (isTauriRuntime()) return callCommand("preview_object", { accountId, bucket, key });
  const item = (mockState.objectsByBucket[bucket] ?? []).find((o) => o.key === key);
  const name = key.split("/").pop() || key;
  const lower = name.toLowerCase();
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 14);

  if (lower.endsWith(".parquet")) {
    const isOrders = lower.includes("orders");
    const columns = isOrders
      ? ["OrderId", "OrderDate", "Region", "ServiceTier", "AmountUsd", "Status"]
      : ["Region", "NodeId", "BandwidthGbps", "ReadIops", "LatencyMs", "State"];
    const columnTypes = isOrders
      ? ["Utf8", "Utf8", "Utf8", "Utf8", "Float64", "Utf8"]
      : ["Utf8", "Utf8", "Float64", "Int64", "Float64", "Utf8"];
    const rows = isOrders ? MOCK_ORDERS_PARQUET_ROWS : MOCK_TELEMETRY_PARQUET_ROWS;
    const summaryText = [columns.join(","), ...rows.map((r) => r.join(","))].join("\n");
    return {
      kind: "Table",
      title: name,
      subtitle: `Apache Parquet · ZSTD · ${rows.length} satır önizleme`,
      schemaSummary: columns.map((c, i) => `${c}: ${columnTypes[i]}`).join("  |  "),
      columns,
      columnTypes,
      rows,
      totalRowEstimate: isOrders ? 124_500 : 482_100,
      textContent: summaryText,
      language: "plaintext",
      hexDumpContent: formatHexPreview(`PAR1\n${summaryText}`),
      imageDataUrl: null,
      isEditableText: false,
      byteLength: item?.size ?? 68_421_120,
    };
  }

  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const text = mockState.textContents[key] ?? MOCK_CSV_CONTENT;
    const lines = text.trim().split(/\r?\n/);
    const delimiter = lower.endsWith(".tsv") ? "\t" : ",";
    const columns = (lines[0] ?? "").split(delimiter);
    const rows = lines.slice(1).map((l) => l.split(delimiter));
    return {
      kind: "Table",
      title: name,
      subtitle: `CSV Tablo · ${rows.length} satır`,
      schemaSummary: columns.map((c) => `${c}: Utf8`).join("  |  "),
      columns,
      columnTypes: columns.map(() => "Utf8"),
      rows,
      totalRowEstimate: rows.length,
      textContent: text,
      language: "plaintext",
      hexDumpContent: formatHexPreview(text),
      imageDataUrl: null,
      isEditableText: true,
      byteLength: text.length,
    };
  }

  if (lower.endsWith(".enc")) {
    const headerDump =
      "4E 53 33 47 02 A9 1F 44 8C 02 11 E4 9A B0 71 33  NS3G..D.....q3\n" +
      "C8 72 55 01 9E 11 4B 2A 80 F3 12 6C 00 00 01 00  .rU...K*...l....";
    return {
      kind: "Encrypted",
      title: name,
      subtitle: "NovaS3 NS3G v2 Şifreli Dosya (AES-256-GCM + Argon2id)",
      schemaSummary: "Algoritma: AES-256-GCM · KDF: Argon2id · Chunk: 65536 B · AAD Doğrulamalı",
      columns: [],
      columnTypes: [],
      rows: [],
      totalRowEstimate: 0,
      textContent:
        "Bu dosya istemci taraflı AES-256-GCM (NS3G v2) ile şifrelenmiştir.\nDeşifre etmek ve indirmek için üst araç çubuğundan veya sağ tık menüsünden 'Şifreli İndir (CSE)' seçin.",
      language: "plaintext",
      hexDumpContent: headerDump,
      imageDataUrl: null,
      isEditableText: false,
      byteLength: item?.size ?? 23_890_432,
    };
  }

  if (lower.endsWith(".svg") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".webp")) {
    const svgUrl = createSampleSvgDataUrl();
    return {
      kind: "Image",
      title: name,
      subtitle: "640 x 320 px · Vektör / Görüntü",
      schemaSummary: "640x320 · sRGB",
      columns: [],
      columnTypes: [],
      rows: [],
      totalRowEstimate: 0,
      textContent: lower.endsWith(".svg") ? atob(svgUrl.split(",")[1]) : "",
      language: "xml",
      hexDumpContent: formatHexPreview("SVG/PNG binary stream preview"),
      imageDataUrl: svgUrl,
      isEditableText: lower.endsWith(".svg"),
      byteLength: item?.size ?? 1824,
    };
  }

  if (
    lower.endsWith(".json") ||
    lower.endsWith(".md") ||
    lower.endsWith(".txt") ||
    lower.endsWith(".sql") ||
    lower.endsWith(".xml") ||
    lower.endsWith(".yaml") ||
    lower.endsWith(".yml") ||
    lower.endsWith(".log")
  ) {
    const text =
      mockState.textContents[key] ??
      (lower.endsWith(".json") ? MOCK_JSON_CONTENT : MOCK_MD_CONTENT);
    const language = lower.endsWith(".json")
      ? "json"
      : lower.endsWith(".md")
        ? "markdown"
        : lower.endsWith(".sql")
          ? "sql"
          : lower.endsWith(".xml")
            ? "xml"
            : "plaintext";
    return {
      kind: "Text",
      title: name,
      subtitle: `${language.toUpperCase()} · ${text.length} bayt`,
      schemaSummary: `UTF-8 · ${language}`,
      columns: [],
      columnTypes: [],
      rows: [],
      totalRowEstimate: text.split("\n").length,
      textContent: text,
      language,
      hexDumpContent: formatHexPreview(text),
      imageDataUrl: null,
      isEditableText: true,
      byteLength: text.length,
    };
  }

  return {
    kind: "Binary",
    title: name,
    subtitle: `İkili Dosya · ${item?.size ?? 24976} bayt`,
    schemaSummary: "application/octet-stream",
    columns: [],
    columnTypes: [],
    rows: [],
    totalRowEstimate: 0,
    textContent: "",
    language: "plaintext",
    hexDumpContent: formatHexPreview(
      `NOVAS3_CHECKPOINT_V3\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09MinIO-EC2-Stripe-Header-CRC32C-OK`,
    ),
    imageDataUrl: null,
    isEditableText: false,
    byteLength: item?.size ?? 24976,
  };
}

export async function enqueueUpload(
  accountId: string,
  bucket: string,
  key: string,
  localPath: string,
  csePassword?: string | null,
): Promise<TransferTask> {
  if (isTauriRuntime()) {
    return callCommand("enqueue_upload", {
      accountId,
      bucket,
      key,
      localPath,
      csePassword: csePassword ?? null,
    });
  }
  const finalKey = csePassword && !key.endsWith(".enc") ? `${key}.enc` : key;
  const totalBytes = 33_554_432;
  const task: TransferTask = {
    id: `tr-${Date.now()}`,
    accountId,
    bucketName: bucket,
    objectKey: finalKey,
    localPath,
    fileName: finalKey.split("/").pop() || finalKey,
    direction: "Upload",
    state: "Running",
    totalBytes,
    transferredBytes: 0,
    progress: 0,
    partCount: 4,
    completedParts: 0,
    speedBytesPerSec: 64_000_000,
    integrityHash: "",
    encryptedCse: Boolean(csePassword),
    statusText: csePassword ? "NS3G AES-256-GCM şifreleniyor..." : "Multipart yükleniyor (0/4)...",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  mockState.transfers.unshift(task);
  emitMockTransfer({ ...task });

  let part = 0;
  const timer = window.setInterval(() => {
    const current = mockState.transfers.find((t) => t.id === task.id);
    if (!current || current.state === "Paused" || current.state === "Cancelled") {
      if (!current || current.state === "Cancelled") window.clearInterval(timer);
      return;
    }
    part += 1;
    current.completedParts = part;
    current.transferredBytes = Math.min(totalBytes, part * 8_388_608);
    current.progress = Math.round((current.transferredBytes / totalBytes) * 100);
    if (part >= 4) {
      current.state = "Completed";
      current.progress = 100;
      current.integrityHash = "sha256:4a90c2f1...e81d";
      current.statusText = csePassword
        ? "Tamamlandı (NS3G AES-256-GCM + Multipart)"
        : "Tamamlandı (4/4 parça CRC32C doğrulandı)";
      window.clearInterval(timer);
      const list = mockState.objectsByBucket[bucket] ?? [];
      if (!list.some((o) => o.key === finalKey)) {
        list.push({
          key: finalKey,
          name: finalKey.split("/").pop() || finalKey,
          isFolder: false,
          size: totalBytes,
          lastModified: nowIso(),
          etag: "a1b2c3d4e5f60718293a4b5c6d7e8f90-4",
          storageClass: "STANDARD",
          contentType: csePassword ? "application/octet-stream" : "application/octet-stream",
          encryption: csePassword ? "NS3G" : "SSE-S3",
          versionCount: 1,
        });
      }
      appendWireLog("POST", `${getEndpointForAccount(accountId)}/${bucket}/${finalKey}?uploadId=mock`, "200 OK", 42);
    } else {
      current.statusText = `Multipart yükleniyor (${part}/4)...`;
    }
    current.updatedAt = nowIso();
    emitMockTransfer({ ...current });
  }, 450);

  return { ...task };
}

export async function enqueueDownload(
  accountId: string,
  bucket: string,
  key: string,
  localPath: string,
  csePassword?: string | null,
): Promise<TransferTask> {
  if (isTauriRuntime()) {
    return callCommand("enqueue_download", {
      accountId,
      bucket,
      key,
      localPath,
      csePassword: csePassword ?? null,
    });
  }
  const obj = (mockState.objectsByBucket[bucket] ?? []).find((o) => o.key === key);
  const totalBytes = obj?.size || 16_777_216;
  const task: TransferTask = {
    id: `tr-${Date.now()}`,
    accountId,
    bucketName: bucket,
    objectKey: key,
    localPath,
    fileName: key.split("/").pop() || key,
    direction: "Download",
    state: "Running",
    totalBytes,
    transferredBytes: 0,
    progress: 0,
    partCount: 4,
    completedParts: 0,
    speedBytesPerSec: 112_000_000,
    integrityHash: "",
    encryptedCse: Boolean(csePassword),
    statusText: "Paralel Byte-Range indiriliyor...",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  mockState.transfers.unshift(task);
  emitMockTransfer({ ...task });

  let step = 0;
  const timer = window.setInterval(() => {
    const current = mockState.transfers.find((t) => t.id === task.id);
    if (!current || current.state === "Cancelled" || current.state === "Paused") {
      if (!current || current.state === "Cancelled") window.clearInterval(timer);
      return;
    }
    step += 1;
    current.completedParts = step;
    current.transferredBytes = Math.round((totalBytes * step) / 4);
    current.progress = step * 25;
    if (step >= 4) {
      current.state = "Completed";
      current.progress = 100;
      current.integrityHash = "sha256:88c1e0a4...92f1";
      current.statusText = csePassword ? "Tamamlandı (NS3G Deşifre Edildi)" : "Tamamlandı (Byte-Range Doğrulandı)";
      window.clearInterval(timer);
      appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "206 Partial Content", 26);
    }
    current.updatedAt = nowIso();
    emitMockTransfer({ ...current });
  }, 350);

  return { ...task };
}

export async function listTransfers(): Promise<TransferTask[]> {
  if (isTauriRuntime()) return callCommand("list_transfers");
  return mockState.transfers.map((t) => ({ ...t }));
}

export async function pauseTransfer(taskId: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("pause_transfer", { taskId });
  const t = mockState.transfers.find((x) => x.id === taskId);
  if (t && t.state === "Running") {
    t.state = "Paused";
    t.statusText = "Duraklatıldı";
    emitMockTransfer({ ...t });
  }
}

export async function resumeTransfer(taskId: string, accountId: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("resume_transfer", { taskId, accountId });
  const t = mockState.transfers.find((x) => x.id === taskId);
  if (t && t.state === "Paused") {
    t.state = "Running";
    t.statusText = "Devam ediyor...";
    emitMockTransfer({ ...t });
  }
}

export async function cancelTransfer(taskId: string): Promise<void> {
  if (isTauriRuntime()) return callCommand("cancel_transfer", { taskId });
  const t = mockState.transfers.find((x) => x.id === taskId);
  if (t) {
    t.state = "Cancelled";
    t.statusText = "İptal edildi";
    emitMockTransfer({ ...t });
  }
}

export async function clearFinishedTransfers(): Promise<void> {
  if (isTauriRuntime()) return callCommand("clear_finished_transfers");
  mockState.transfers = mockState.transfers.filter(
    (t) => t.state === "Running" || t.state === "Queued" || t.state === "Paused",
  );
}

export async function setTransferSettings(
  bandwidthLimitKbps: number,
  verifyIntegrity: boolean,
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("set_transfer_settings", { bandwidthLimitKbps, verifyIntegrity });
  }
  mockState.bandwidthLimitKbps = bandwidthLimitKbps;
  mockState.verifyIntegrity = verifyIntegrity;
}

export async function getObjectMetadata(
  accountId: string,
  bucket: string,
  key: string,
): Promise<S3MetadataEntry[]> {
  if (isTauriRuntime()) return callCommand("get_object_metadata", { accountId, bucket, key });
  const cacheKey = `${bucket}/${key}`;
  if (!mockState.metadataByObject[cacheKey]) {
    const item = (mockState.objectsByBucket[bucket] ?? []).find((o) => o.key === key);
    mockState.metadataByObject[cacheKey] = [
      { key: "Content-Type", value: item?.contentType || "application/octet-stream", category: "System" },
      { key: "Cache-Control", value: "public, max-age=3600", category: "System" },
      { key: "x-amz-storage-class", value: item?.storageClass || "STANDARD", category: "System" },
      { key: "x-amz-meta-pipeline", value: "novas3-datalake-v3", category: "User" },
      { key: "x-amz-meta-owner", value: "platform-engineering", category: "User" },
    ];
  }
  appendWireLog("HEAD", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 5);
  return [...mockState.metadataByObject[cacheKey]];
}

export async function updateObjectMetadata(
  accountId: string,
  bucket: string,
  key: string,
  entries: S3MetadataEntry[],
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("update_object_metadata", { accountId, bucket, key, entries });
  }
  mockState.metadataByObject[`${bucket}/${key}`] = entries;
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 12);
}

export async function changeStorageClass(
  accountId: string,
  bucket: string,
  key: string,
  storageClass: string,
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("change_storage_class", { accountId, bucket, key, storageClass });
  }
  const item = (mockState.objectsByBucket[bucket] ?? []).find((o) => o.key === key);
  if (item) item.storageClass = storageClass;
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}`, "200 OK", 14);
}

export async function getObjectAcl(
  accountId: string,
  bucket: string,
  key: string,
): Promise<S3AclGrant[]> {
  if (isTauriRuntime()) return callCommand("get_object_acl", { accountId, bucket, key });
  const cacheKey = `${bucket}/${key}`;
  if (!mockState.aclByObject[cacheKey]) {
    mockState.aclByObject[cacheKey] = [
      {
        grantee: "CanonicalUser (Owner)",
        granteeType: "CanonicalUser",
        description: "Kova Sahibi",
        read: true,
        write: true,
        readAcp: true,
        writeAcp: true,
        fullControl: true,
      },
      {
        grantee: "AllUsers (Public)",
        granteeType: "Group",
        description: "http://acs.amazonaws.com/groups/global/AllUsers",
        read: false,
        write: false,
        readAcp: false,
        writeAcp: false,
        fullControl: false,
      },
    ];
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}/${key}?acl`, "200 OK", 7);
  return [...mockState.aclByObject[cacheKey]];
}

export async function putObjectAcl(
  accountId: string,
  bucket: string,
  key: string,
  cannedAcl: string | null,
  grants: S3AclGrant[],
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("put_object_acl", { accountId, bucket, key, cannedAcl, grants });
  }
  mockState.aclByObject[`${bucket}/${key}`] = grants;
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}?acl`, "200 OK", 11);
}

export async function listObjectVersions(
  accountId: string,
  bucket: string,
  key: string,
): Promise<S3ObjectVersion[]> {
  if (isTauriRuntime()) return callCommand("list_object_versions", { accountId, bucket, key });
  const cacheKey = `${bucket}/${key}`;
  if (!mockState.versionsByObject[cacheKey]) {
    const item = (mockState.objectsByBucket[bucket] ?? []).find((o) => o.key === key);
    mockState.versionsByObject[cacheKey] = [
      {
        versionId: "v3-8f19c2a04b7d",
        key,
        isLatest: true,
        isDeleteMarker: false,
        size: item?.size ?? 1024,
        lastModified: item?.lastModified ?? nowIso(),
        etag: item?.etag || "7f9a3d10c84b2a19",
        storageClass: item?.storageClass || "STANDARD",
      },
      {
        versionId: "v2-4a02d91e7710",
        key,
        isLatest: false,
        isDeleteMarker: false,
        size: Math.max(512, (item?.size ?? 1024) - 4096),
        lastModified: "2026-12-08T11:20:00Z",
        etag: "2e81b440a19c8310",
        storageClass: "STANDARD",
      },
    ];
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}?versions&prefix=${encodeURIComponent(key)}`, "200 OK", 9);
  return [...mockState.versionsByObject[cacheKey]];
}

export async function restoreObjectVersion(
  accountId: string,
  bucket: string,
  key: string,
  versionId: string,
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("restore_object_version", { accountId, bucket, key, versionId });
  }
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}?versionId=${versionId}`, "200 OK", 16);
}

export async function deleteObjectVersion(
  accountId: string,
  bucket: string,
  key: string,
  versionId: string,
): Promise<void> {
  if (isTauriRuntime()) {
    return callCommand("delete_object_version", { accountId, bucket, key, versionId });
  }
  const cacheKey = `${bucket}/${key}`;
  mockState.versionsByObject[cacheKey] = (mockState.versionsByObject[cacheKey] ?? []).filter(
    (v) => v.versionId !== versionId,
  );
  appendWireLog("DELETE", `${getEndpointForAccount(accountId)}/${bucket}/${key}?versionId=${versionId}`, "204 No Content", 10);
}

export async function getObjectTags(
  accountId: string,
  bucket: string,
  key: string,
): Promise<S3TagEntry[]> {
  if (isTauriRuntime()) return callCommand("get_object_tags", { accountId, bucket, key });
  const cacheKey = `${bucket}/${key}`;
  if (!mockState.tagsByObject[cacheKey]) {
    mockState.tagsByObject[cacheKey] = [
      { key: "env", value: "production" },
      { key: "engine", value: "duckdb-httpfs" },
    ];
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}/${key}?tagging`, "200 OK", 6);
  return [...mockState.tagsByObject[cacheKey]];
}

export async function putObjectTags(
  accountId: string,
  bucket: string,
  key: string,
  tags: S3TagEntry[],
): Promise<void> {
  if (isTauriRuntime()) return callCommand("put_object_tags", { accountId, bucket, key, tags });
  mockState.tagsByObject[`${bucket}/${key}`] = tags;
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}/${key}?tagging`, "200 OK", 9);
}

export async function getBucketConfig(
  accountId: string,
  bucket: string,
): Promise<S3BucketConfig> {
  if (isTauriRuntime()) return callCommand("get_bucket_config", { accountId, bucket });
  if (!mockState.bucketConfigs[bucket]) {
    mockState.bucketConfigs[bucket] = {
      versioningEnabled: true,
      mfaDeleteEnabled: false,
      objectLockEnabled: false,
      objectLockMode: "GOVERNANCE",
      objectLockRetentionDays: 30,
      staticWebsiteEnabled: false,
      indexDocument: "index.html",
      errorDocument: "error.html",
      bucketPolicyJson: JSON.stringify(
        {
          Version: "2012-10-17",
          Statement: [
            {
              Sid: "NovaS3ReadAnalytics",
              Effect: "Allow",
              Principal: { AWS: ["*"] },
              Action: ["s3:GetObject"],
              Resource: [`arn:aws:s3:::${bucket}/public/*`],
            },
          ],
        },
        null,
        2,
      ),
      corsXml: `<CORSConfiguration>\n  <CORSRule>\n    <AllowedOrigin>*</AllowedOrigin>\n    <AllowedMethod>GET</AllowedMethod>\n    <AllowedMethod>HEAD</AllowedMethod>\n    <AllowedHeader>*</AllowedHeader>\n  </CORSRule>\n</CORSConfiguration>`,
      lifecycleXml: `<LifecycleConfiguration>\n  <Rule>\n    <ID>archive-old-telemetry</ID>\n    <Status>Enabled</Status>\n    <Filter><Prefix>telemetry/</Prefix></Filter>\n    <Transition>\n      <Days>90</Days>\n      <StorageClass>GLACIER</StorageClass>\n    </Transition>\n  </Rule>\n</LifecycleConfiguration>`,
    };
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}?policy`, "200 OK", 8);
  return { ...mockState.bucketConfigs[bucket] };
}

export async function saveBucketConfig(
  accountId: string,
  bucket: string,
  config: S3BucketConfig,
): Promise<void> {
  if (isTauriRuntime()) return callCommand("save_bucket_config", { accountId, bucket, config });
  mockState.bucketConfigs[bucket] = { ...config };
  appendWireLog("PUT", `${getEndpointForAccount(accountId)}/${bucket}?policy`, "204 No Content", 15);
}

export async function compareSyncFolder(
  accountId: string,
  bucket: string,
  prefix: string,
  localFolder: string,
): Promise<S3SyncComparisonItem[]> {
  if (isTauriRuntime()) {
    return callCommand("compare_sync_folder", { accountId, bucket, prefix, localFolder });
  }
  appendWireLog("GET", `${getEndpointForAccount(accountId)}/${bucket}?list-type=2&prefix=${encodeURIComponent(prefix)}`, "200 OK", 12);
  return [
    {
      selected: true,
      relativeKey: `${prefix}telemetry/cluster_metrics_2026_v2.parquet`,
      localPath: `${localFolder}\\telemetry\\cluster_metrics_2026_v2.parquet`,
      localSize: 18_432_000,
      remoteSize: 0,
      localHash: "a1c8e20f4b11",
      remoteEtag: "-",
      status: "NewLocal",
      statusLabel: "Yeni Yerel",
      actionText: "S3'e Yükle",
    },
    {
      selected: true,
      relativeKey: `${prefix}configs/pipeline_manifest.json`,
      localPath: `${localFolder}\\configs\\pipeline_manifest.json`,
      localSize: 412,
      remoteSize: MOCK_JSON_CONTENT.length,
      localHash: "49b21e0c881a",
      remoteEtag: "91d4a7c22b8e",
      status: "Modified",
      statusLabel: "Değiştirilmiş",
      actionText: "Üzerine Yaz",
    },
    {
      selected: false,
      relativeKey: `${prefix}logs/ingest_events.csv`,
      localPath: `${localFolder}\\logs\\ingest_events.csv`,
      localSize: MOCK_CSV_CONTENT.length,
      remoteSize: MOCK_CSV_CONTENT.length,
      localHash: "3c8e21a09f44",
      remoteEtag: "3c8e21a09f44",
      status: "Equal",
      statusLabel: "Eşit",
      actionText: "Atla",
    },
  ];
}

export async function executeSyncUpload(
  accountId: string,
  bucket: string,
  prefix: string,
  items: S3SyncComparisonItem[],
): Promise<TransferTask[]> {
  if (isTauriRuntime()) {
    return callCommand("execute_sync_upload", { accountId, bucket, prefix, items });
  }
  const tasks: TransferTask[] = [];
  for (const item of items.filter((i) => i.selected && i.status !== "Equal")) {
    const t = await enqueueUpload(accountId, bucket, item.relativeKey, item.localPath, null);
    tasks.push(t);
  }
  return tasks;
}

export async function executeDuckDbSql(
  accountId: string,
  sql: string,
  maxRows = 500,
): Promise<DuckDbQueryResult> {
  if (isTauriRuntime()) return callCommand("execute_duckdb_sql", { accountId, sql, maxRows });

  const start = performance.now();
  const normalized = sql.trim();
  const lower = normalized.toLowerCase();
  const isOrders = lower.includes("orders");
  const isGroupByRegion = lower.includes("group by") && lower.includes("region");

  appendWireLog("POST", `duckdb://httpfs/query`, "200 OK", 28);

  if (isGroupByRegion) {
    const rows = isOrders
      ? [
          ["eu-central-1", "2", "17920.75"],
          ["us-east-1", "1", "6420.50"],
          ["eu-west-1", "1", "29500.00"],
          ["ap-southeast-1", "1", "8940.00"],
        ]
      : [
          ["eu-central-1", "3", "24.70", "43190"],
          ["eu-west-1", "2", "22.30", "25640"],
          ["us-east-1", "2", "19.65", "23270"],
          ["ap-southeast-1", "1", "16.80", "9240"],
        ];
    const columns = isOrders
      ? [
          { name: "Region", dataType: "VARCHAR" },
          { name: "order_count", dataType: "BIGINT" },
          { name: "total_usd", dataType: "DOUBLE" },
        ]
      : [
          { name: "Region", dataType: "VARCHAR" },
          { name: "node_count", dataType: "BIGINT" },
          { name: "avg_gbps", dataType: "DOUBLE" },
          { name: "total_iops", dataType: "BIGINT" },
        ];
    return {
      columns,
      rows: rows.slice(0, maxRows),
      rowCount: rows.length,
      executionMs: Math.max(12, Math.round(performance.now() - start + 18)),
      engineInfo: "DuckDB v1.2.1 (Tarayıcı Önizleme Simülatörü)",
      sqlExecuted: normalized,
      usedRemoteHttpfs: accountId === "local-minio",
    };
  }

  const columns = isOrders
    ? [
        { name: "OrderId", dataType: "VARCHAR" },
        { name: "OrderDate", dataType: "VARCHAR" },
        { name: "Region", dataType: "VARCHAR" },
        { name: "ServiceTier", dataType: "VARCHAR" },
        { name: "AmountUsd", dataType: "DOUBLE" },
        { name: "Status", dataType: "VARCHAR" },
      ]
    : [
        { name: "Region", dataType: "VARCHAR" },
        { name: "NodeId", dataType: "VARCHAR" },
        { name: "BandwidthGbps", dataType: "DOUBLE" },
        { name: "ReadIops", dataType: "BIGINT" },
        { name: "LatencyMs", dataType: "DOUBLE" },
        { name: "State", dataType: "VARCHAR" },
      ];
  const baseRows = isOrders ? MOCK_ORDERS_PARQUET_ROWS : MOCK_TELEMETRY_PARQUET_ROWS;
  const rows = baseRows.slice(0, maxRows);

  return {
    columns,
    rows,
    rowCount: rows.length,
    executionMs: Math.max(8, Math.round(performance.now() - start + 14)),
    engineInfo: "DuckDB v1.2.1 (Tarayıcı Önizleme Simülatörü)",
    sqlExecuted: normalized,
    usedRemoteHttpfs: accountId === "local-minio",
  };
}

export async function executeCliCommand(
  accountId: string,
  currentBucket: string,
  command: string,
): Promise<string> {
  if (isTauriRuntime()) {
    return callCommand("execute_cli_command", { accountId, currentBucket, command });
  }
  const cmd = command.trim();
  const lower = cmd.toLowerCase();
  if (lower === "help" || lower === "/help") {
    return [
      "NovaS3 S3/MinIO CLI Komutları (17 Komut):",
      "  /minio status        - Yerel MinIO sağlık & erasure bilgisi",
      "  /prometheus          - MinIO Prometheus metrik özeti",
      "  /account list        - Kayıtlı S3 hesaplarını listele",
      "  /bucket list         - Aktif hesaptaki kovaları listele",
      "  /file list [prefix]  - Aktif kovadaki nesneleri listele",
      "  /transfer            - Aktif transfer kuyruğu özeti",
      "  /queueing            - SQLite WAL kuyruk durumu",
      "  /throttling          - Bant genişliği sınırı bilgisi",
      "  /data-integrity      - CRC32C & SHA-256 doğrulama politikası",
      "  /ui stats            - Arayüz & Wire Log telemetrisi",
      "  ls / pwd / clear     - Klasik S3 kabuk yardımcıları",
    ].join("\n");
  }
  if (lower === "/minio status") {
    return "MinIO Online | EC:2 (2 Data + 2 Parity, 4 Disk) | 842.15 GB Free / 1.00 TB Total | Goroutines: 184";
  }
  if (lower === "/account list") {
    return mockState.accounts
      .map((a) => `${a.id.padEnd(16)} | ${a.provider.padEnd(14)} | ${a.endpoint}`)
      .join("\n");
  }
  if (lower.startsWith("/file list") || lower === "ls") {
    const items = mockState.objectsByBucket[currentBucket] ?? [];
    return items
      .map((i) => `${(i.isFolder ? "<DIR>" : `${i.size} B`).padStart(12)}  ${i.key}`)
      .join("\n");
  }
  if (lower === "/prometheus") {
    return "minio_cluster_capacity_usable_free_bytes 842150400000\nminio_s3_requests_incoming_total 1428\nminio_cluster_drive_online_total 4";
  }
  if (lower === "/transfer" || lower === "/queueing") {
    return `Kuyruktaki toplam görev: ${mockState.transfers.length} | SQLite WAL aktif`;
  }
  if (lower === "/throttling") {
    return `Bant genişliği sınırı: ${mockState.bandwidthLimitKbps === 0 ? "Sınırsız" : `${mockState.bandwidthLimitKbps} KB/s`}`;
  }
  if (lower === "/data-integrity") {
    return `Bütünlük doğrulama (CRC32C + SHA-256): ${mockState.verifyIntegrity ? "AÇIK" : "KAPALI"}`;
  }
  if (lower === "/ui stats") {
    return `Aktif Kova: ${currentBucket || "(yok)"} | Wire Log Kayıtları: ${mockState.wireLogs.length}`;
  }
  return `[${accountId}] Komut çalıştırıldı: ${cmd}`;
}

export async function generatePresignedUrl(
  accountId: string,
  bucket: string,
  key: string,
  expiresSeconds: number,
): Promise<string> {
  if (isTauriRuntime()) {
    return callCommand("generate_presigned_url", { accountId, bucket, key, expiresSeconds });
  }
  const acc = mockState.accounts.find((a) => a.id === accountId);
  const base = acc?.cloudFrontDomain
    ? `https://${acc.cloudFrontDomain}/${key}`
    : `${acc?.endpoint ?? "http://127.0.0.1:9000"}/${bucket}/${key}`;
  const amzDate = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  return `${base}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=${encodeURIComponent(
    acc?.accessKeyId ?? "admin",
  )}%2F20261210%2F${acc?.region ?? "us-east-1"}%2Fs3%2Faws4_request&X-Amz-Date=${amzDate}&X-Amz-Expires=${expiresSeconds}&X-Amz-SignedHeaders=host&X-Amz-Signature=9f82c10a7d44e19b30f4c2a189e71b24`;
}

export async function getWireLogs(): Promise<WireLogEntry[]> {
  if (isTauriRuntime()) return callCommand("get_wire_logs");
  return [...mockState.wireLogs];
}

export async function clearWireLogs(): Promise<void> {
  if (isTauriRuntime()) return callCommand("clear_wire_logs");
  mockState.wireLogs = [];
}

export async function onTransferProgress(
  cb: (task: TransferTask) => void,
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<TransferEvent>("transfer-progress", (event) => {
      if (event.payload?.task) {
        cb(event.payload.task);
      }
    });
  }
  mockListeners.add(cb);
  return () => {
    mockListeners.delete(cb);
  };
}

// ============================================================================
// Dialog Helpers (Tauri plugin-dialog with browser fallbacks)
// ============================================================================

export async function pickFilesDialog(multiple = true): Promise<string[]> {
  if (isTauriRuntime()) {
    const selected = await dialogOpen({ multiple, directory: false });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.onchange = () => {
      const files = Array.from(input.files ?? []).map((f) => f.name);
      resolve(files);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickFolderDialog(): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogOpen({ multiple: false, directory: true });
    return typeof selected === "string" ? selected : null;
  }
  return "D:\\Datasets\\NovaS3_Sync_Preview";
}

export async function saveFileDialog(defaultName: string): Promise<string | null> {
  if (isTauriRuntime()) {
    const selected = await dialogSave({ defaultPath: defaultName });
    return selected ?? null;
  }
  return `D:\\Downloads\\${defaultName}`;
}
