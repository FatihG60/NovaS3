import { create } from "zustand";
import * as api from "../api/tauri";
import type {
  BucketAnalytics,
  DataPreviewResult,
  DuckDbQueryResult,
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
  TransferTask,
  WireLogEntry,
} from "../types/s3";

export type InspectorTabId =
  | "preview"
  | "duckdb"
  | "headers"
  | "acl"
  | "versions"
  | "tags"
  | "bucket-config"
  | "sync"
  | "transfers";

export interface CliHistoryEntry {
  id: string;
  command: string;
  output: string;
  isError: boolean;
  timestamp: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  kind: "info" | "success" | "error";
}

export interface EncryptionModalState {
  open: boolean;
  mode: "upload" | "download";
  targetKey: string;
  localPaths: string[];
}

export interface AccountModalState {
  open: boolean;
  editingAccount: S3Account | null;
}

export interface PresignedModalState {
  open: boolean;
  key: string;
  url: string;
  expiresSeconds: number;
}

interface NovaStoreState {
  // Core connection & navigation
  accounts: S3Account[];
  activeAccountId: string;
  bookmarks: S3Bookmark[];
  buckets: S3BucketItem[];
  activeBucket: string;
  currentPrefix: string;
  objects: S3ObjectItem[];
  nextContinuationToken: string | null;
  isTruncated: boolean;
  isLoadingBuckets: boolean;
  isLoadingObjects: boolean;
  searchQuery: string;

  // Selection & Preview
  selectedObject: S3ObjectItem | null;
  selectedKeys: string[];
  previewResult: DataPreviewResult | null;
  isLoadingPreview: boolean;

  // Workspace layout & ergonomics
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  inspectorMaximized: boolean;

  // Inspector
  inspectorTab: InspectorTabId;
  inspectorHeight: number;
  objectMetadata: S3MetadataEntry[];
  objectAcl: S3AclGrant[];
  objectVersions: S3ObjectVersion[];
  objectTags: S3TagEntry[];
  bucketConfig: S3BucketConfig | null;
  isLoadingInspectorDetail: boolean;

  // Sync
  syncLocalFolder: string;
  syncItems: S3SyncComparisonItem[];
  isSyncLoading: boolean;

  // Transfers, CLI & Wire Logs
  transfers: TransferTask[];
  bandwidthLimitKbps: number;
  verifyIntegrity: boolean;
  wireLogs: WireLogEntry[];
  minioTelemetry: MinioHealthTelemetry | null;
  cliHistory: CliHistoryEntry[];
  isRunningCli: boolean;

  // DuckDB SQL Lab
  duckdbSql: string;
  duckdbResult: DuckDbQueryResult | null;
  isRunningSql: boolean;

  // Modals & UI feedback
  accountModal: AccountModalState;
  encryptionModal: EncryptionModalState;
  analyticsModalOpen: boolean;
  analyticsData: BucketAnalytics | null;
  isLoadingAnalytics: boolean;
  commandPaletteOpen: boolean;
  presignedModal: PresignedModalState;
  toasts: ToastMessage[];

  // Actions
  initialize: () => Promise<void>;
  pushToast: (text: string, kind?: ToastMessage["kind"]) => void;
  dismissToast: (id: string) => void;

  setSearchQuery: (q: string) => void;
  setSidebarWidth: (width: number) => void;
  toggleSidebar: () => void;
  toggleInspector: () => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspectorMaximized: () => void;
  setInspectorTab: (tab: InspectorTabId) => void;
  setInspectorHeight: (height: number) => void;

  selectAccount: (accountId: string) => Promise<void>;
  saveAccountItem: (account: S3Account) => Promise<void>;
  deleteAccountItem: (accountId: string) => Promise<void>;

  addBookmarkForCurrentPath: (title?: string) => Promise<void>;
  removeBookmark: (bookmarkId: string) => Promise<void>;
  jumpToBookmark: (bookmark: S3Bookmark) => Promise<void>;

  refreshBuckets: () => Promise<void>;
  selectBucket: (bucket: string, initialPrefix?: string) => Promise<void>;
  createBucketItem: (bucket: string) => Promise<void>;
  deleteBucketItem: (bucket: string) => Promise<void>;

  refreshObjects: () => Promise<void>;
  loadMoreObjects: () => Promise<void>;
  navigatePrefix: (prefix: string) => Promise<void>;
  createFolderItem: (folderName: string) => Promise<void>;
  deleteObjects: (keys: string[]) => Promise<void>;

  selectObject: (obj: S3ObjectItem | null, toggleMulti?: boolean) => Promise<void>;
  setSelectedKeys: (keys: string[], primary?: S3ObjectItem | null) => Promise<void>;
  refreshPreview: (key?: string) => Promise<void>;
  saveTextToS3: (key: string, text: string, contentType?: string) => Promise<boolean>;

  // Inspector detail loaders & savers
  loadMetadata: () => Promise<void>;
  saveMetadata: (entries: S3MetadataEntry[]) => Promise<boolean>;
  changeObjectStorageClass: (keys: string[], storageClass: string) => Promise<void>;
  loadAcl: () => Promise<void>;
  saveAcl: (cannedAcl: string | null, grants: S3AclGrant[]) => Promise<void>;
  loadVersions: () => Promise<void>;
  restoreVersion: (versionId: string) => Promise<void>;
  deleteVersion: (versionId: string) => Promise<void>;
  loadTags: () => Promise<void>;
  saveTags: (tags: S3TagEntry[]) => Promise<boolean>;
  loadBucketConfig: () => Promise<void>;
  saveBucketConfigItem: (config: S3BucketConfig) => Promise<boolean>;

  // Sync
  setSyncLocalFolder: (folder: string) => void;
  setSyncItems: (items: S3SyncComparisonItem[]) => void;
  compareSync: (folder: string) => Promise<void>;
  runSyncUpload: () => Promise<void>;

  // DuckDB
  setDuckdbSql: (sql: string) => void;
  runDuckDbSql: (overrideSql?: string) => Promise<void>;
  openObjectInDuckDb: (obj: S3ObjectItem) => void;

  // Transfers
  startUploadFiles: (paths: string[], csePassword?: string | null) => Promise<void>;
  startDownloadObject: (key: string, localPath: string, csePassword?: string | null) => Promise<void>;
  applyTransferUpdate: (task: TransferTask) => void;
  pauseTransferItem: (taskId: string) => Promise<void>;
  resumeTransferItem: (taskId: string) => Promise<void>;
  cancelTransferItem: (taskId: string) => Promise<void>;
  clearFinishedTransferItems: () => Promise<void>;
  updateTransferSettings: (bandwidthKbps: number, verifyIntegrity: boolean) => Promise<void>;

  // CLI & Wire logs
  runCliCommand: (command: string) => Promise<void>;
  clearCliHistory: () => void;
  refreshWireLogs: () => Promise<void>;
  clearWireLogEntries: () => Promise<void>;

  // Modals
  openAccountModal: (editingAccount?: S3Account | null) => void;
  closeAccountModal: () => void;
  openEncryptionModal: (mode: "upload" | "download", targetKey: string, localPaths: string[]) => void;
  closeEncryptionModal: () => void;
  openAnalyticsModal: () => Promise<void>;
  closeAnalyticsModal: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  createPresignedUrlModal: (key: string, expiresSeconds?: number) => Promise<void>;
  closePresignedModal: () => void;
}

const DEFAULT_SQL = `SELECT Region, COUNT(*) AS nodes, ROUND(AVG(BandwidthGbps), 2) AS avg_gbps, SUM(ReadIops) AS total_iops
FROM read_parquet('s3://analytics-datalake-2026/telemetry/cluster_metrics_2026.parquet')
GROUP BY Region
ORDER BY nodes DESC
LIMIT 200;`;

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readStoredNum(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) return Math.max(min, Math.min(max, parsed));
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export const useNovaStore = create<NovaStoreState>((set, get) => ({
  accounts: [],
  activeAccountId: "",
  bookmarks: [],
  buckets: [],
  activeBucket: "",
  currentPrefix: "",
  objects: [],
  nextContinuationToken: null,
  isTruncated: false,
  isLoadingBuckets: false,
  isLoadingObjects: false,
  searchQuery: "",

  selectedObject: null,
  selectedKeys: [],
  previewResult: null,
  isLoadingPreview: false,

  sidebarWidth: readStoredNum("novas3.sidebarWidth", 256, 200, 380),
  sidebarCollapsed: readStoredBool("novas3.sidebarCollapsed", false),
  inspectorOpen: readStoredBool("novas3.inspectorOpen", true),
  inspectorMaximized: false,

  inspectorTab: "preview",
  inspectorHeight: readStoredNum("novas3.inspectorHeight", 330, 180, 620),
  objectMetadata: [],
  objectAcl: [],
  objectVersions: [],
  objectTags: [],
  bucketConfig: null,
  isLoadingInspectorDetail: false,

  syncLocalFolder: "",
  syncItems: [],
  isSyncLoading: false,

  transfers: [],
  bandwidthLimitKbps: 0,
  verifyIntegrity: true,
  wireLogs: [],
  minioTelemetry: null,
  cliHistory: [
    {
      id: "cli-welcome",
      command: "help",
      output: "NovaS3 CLI hazır. Komutları görmek için 'help' veya '/minio status' yazın.",
      isError: false,
      timestamp: new Date().toTimeString().slice(0, 8),
    },
  ],
  isRunningCli: false,

  duckdbSql: DEFAULT_SQL,
  duckdbResult: null,
  isRunningSql: false,

  accountModal: { open: false, editingAccount: null },
  encryptionModal: { open: false, mode: "upload", targetKey: "", localPaths: [] },
  analyticsModalOpen: false,
  analyticsData: null,
  isLoadingAnalytics: false,
  commandPaletteOpen: false,
  presignedModal: { open: false, key: "", url: "", expiresSeconds: 3600 },
  toasts: [],

  pushToast: (text, kind = "info") => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4000);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setSearchQuery: (searchQuery) => set({ searchQuery }),

  setSidebarWidth: (width) => {
    const clamped = Math.max(200, Math.min(380, Math.round(width)));
    writeStored("novas3.sidebarWidth", String(clamped));
    set({ sidebarWidth: clamped });
  },

  toggleSidebar: () => {
    const next = !get().sidebarCollapsed;
    writeStored("novas3.sidebarCollapsed", String(next));
    set({ sidebarCollapsed: next });
  },

  toggleInspector: () => {
    const next = !get().inspectorOpen;
    writeStored("novas3.inspectorOpen", String(next));
    set({ inspectorOpen: next, inspectorMaximized: next ? get().inspectorMaximized : false });
  },

  setInspectorOpen: (open) => {
    writeStored("novas3.inspectorOpen", String(open));
    set({ inspectorOpen: open, inspectorMaximized: open ? get().inspectorMaximized : false });
  },

  toggleInspectorMaximized: () => {
    set((s) => ({
      inspectorOpen: true,
      inspectorMaximized: !s.inspectorMaximized,
    }));
  },

  setInspectorTab: (inspectorTab) => {
    writeStored("novas3.inspectorOpen", "true");
    set({ inspectorTab, inspectorOpen: true });
    const state = get();
    if (inspectorTab === "headers") void state.loadMetadata();
    else if (inspectorTab === "acl") void state.loadAcl();
    else if (inspectorTab === "versions") void state.loadVersions();
    else if (inspectorTab === "tags") void state.loadTags();
    else if (inspectorTab === "bucket-config") void state.loadBucketConfig();
    else if (inspectorTab === "transfers") void state.refreshWireLogs();
  },

  setInspectorHeight: (height) => {
    const clamped = Math.max(180, Math.min(620, Math.round(height)));
    writeStored("novas3.inspectorHeight", String(clamped));
    set({ inspectorHeight: clamped });
  },

  initialize: async () => {
    try {
      const [accounts, bookmarks, transfers, wireLogs] = await Promise.all([
        api.listAccounts(),
        api.listBookmarks(),
        api.listTransfers(),
        api.getWireLogs(),
      ]);
      const firstId = accounts[0]?.id ?? "";
      set({ accounts, bookmarks, transfers, wireLogs });
      if (firstId) {
        await get().selectAccount(firstId);
      }
    } catch (err) {
      get().pushToast(`Başlatma hatası: ${String(err)}`, "error");
    }
  },

  selectAccount: async (accountId) => {
    set({
      activeAccountId: accountId,
      buckets: [],
      activeBucket: "",
      currentPrefix: "",
      objects: [],
      selectedObject: null,
      selectedKeys: [],
      previewResult: null,
      isLoadingBuckets: true,
    });
    try {
      const [buckets, telemetry] = await Promise.all([
        api.listBuckets(accountId),
        api.getMinioTelemetry(accountId).catch(() => null),
      ]);
      set({ buckets, minioTelemetry: telemetry, isLoadingBuckets: false });
      const preferred =
        buckets.find((b) => b.name === "analytics-datalake-2026") ?? buckets[0];
      if (preferred) {
        await get().selectBucket(preferred.name, "");
      }
      void get().refreshWireLogs();
    } catch (err) {
      set({ isLoadingBuckets: false });
      get().pushToast(`Kovalar yüklenemedi: ${String(err)}`, "error");
    }
  },

  saveAccountItem: async (account) => {
    const accounts = await api.saveAccount(account);
    set({ accounts, accountModal: { open: false, editingAccount: null } });
    get().pushToast(`Hesap kaydedildi: ${account.name}`, "success");
    await get().selectAccount(account.id);
  },

  deleteAccountItem: async (accountId) => {
    const accounts = await api.deleteAccount(accountId);
    set({ accounts });
    get().pushToast("Hesap silindi", "info");
    if (get().activeAccountId === accountId && accounts[0]) {
      await get().selectAccount(accounts[0].id);
    }
  },

  addBookmarkForCurrentPath: async (title) => {
    const { activeAccountId, activeBucket, currentPrefix } = get();
    if (!activeAccountId || !activeBucket) return;
    const bm: S3Bookmark = {
      id: `bm-${Date.now()}`,
      title: title?.trim() || (currentPrefix ? `${activeBucket}/${currentPrefix}` : activeBucket),
      accountId: activeAccountId,
      bucketName: activeBucket,
      prefix: currentPrefix,
    };
    const bookmarks = await api.saveBookmark(bm);
    set({ bookmarks });
    get().pushToast(`Yer imi eklendi: ${bm.title}`, "success");
  },

  removeBookmark: async (bookmarkId) => {
    const bookmarks = await api.deleteBookmark(bookmarkId);
    set({ bookmarks });
  },

  jumpToBookmark: async (bm) => {
    if (bm.accountId !== get().activeAccountId) {
      await get().selectAccount(bm.accountId);
    }
    await get().selectBucket(bm.bucketName, bm.prefix);
  },

  refreshBuckets: async () => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    set({ isLoadingBuckets: true });
    try {
      const [buckets, telemetry] = await Promise.all([
        api.listBuckets(activeAccountId),
        api.getMinioTelemetry(activeAccountId).catch(() => null),
      ]);
      set({ buckets, minioTelemetry: telemetry, isLoadingBuckets: false });
    } catch (err) {
      set({ isLoadingBuckets: false });
      get().pushToast(`Kova listesi hatası: ${String(err)}`, "error");
    }
  },

  selectBucket: async (bucket, initialPrefix = "") => {
    set({
      activeBucket: bucket,
      currentPrefix: initialPrefix,
      objects: [],
      nextContinuationToken: null,
      isTruncated: false,
      selectedObject: null,
      selectedKeys: [],
      previewResult: null,
      bucketConfig: null,
    });
    await get().refreshObjects();
    if (get().inspectorTab === "bucket-config") {
      void get().loadBucketConfig();
    }
  },

  createBucketItem: async (bucket) => {
    const { activeAccountId } = get();
    if (!activeAccountId || !bucket.trim()) return;
    try {
      await api.createBucket(activeAccountId, bucket.trim());
      await get().refreshBuckets();
      await get().selectBucket(bucket.trim(), "");
      get().pushToast(`Kova oluşturuldu: ${bucket.trim()}`, "success");
    } catch (err) {
      get().pushToast(`Kova oluşturulamadı: ${String(err)}`, "error");
    }
  },

  deleteBucketItem: async (bucket) => {
    const { activeAccountId } = get();
    if (!activeAccountId) return;
    try {
      await api.deleteBucket(activeAccountId, bucket);
      await get().refreshBuckets();
      if (get().activeBucket === bucket) {
        const next = get().buckets[0];
        if (next) await get().selectBucket(next.name, "");
        else set({ activeBucket: "", objects: [] });
      }
      get().pushToast(`Kova silindi: ${bucket}`, "info");
    } catch (err) {
      get().pushToast(`Kova silinemedi: ${String(err)}`, "error");
    }
  },

  refreshObjects: async () => {
    const { activeAccountId, activeBucket, currentPrefix } = get();
    if (!activeAccountId || !activeBucket) return;
    set({ isLoadingObjects: true });
    try {
      const page = await api.listObjectsPage(activeAccountId, activeBucket, currentPrefix, null, 500);
      set({
        objects: page.items,
        nextContinuationToken: page.nextContinuationToken,
        isTruncated: page.isTruncated,
        isLoadingObjects: false,
      });
      void get().refreshWireLogs();
    } catch (err) {
      set({ isLoadingObjects: false });
      get().pushToast(`Nesneler listelenemedi: ${String(err)}`, "error");
    }
  },

  loadMoreObjects: async () => {
    const { activeAccountId, activeBucket, currentPrefix, nextContinuationToken, isTruncated } = get();
    if (!activeAccountId || !activeBucket || !isTruncated || !nextContinuationToken) return;
    set({ isLoadingObjects: true });
    try {
      const page = await api.listObjectsPage(
        activeAccountId,
        activeBucket,
        currentPrefix,
        nextContinuationToken,
        500,
      );
      set((s) => ({
        objects: [...s.objects, ...page.items],
        nextContinuationToken: page.nextContinuationToken,
        isTruncated: page.isTruncated,
        isLoadingObjects: false,
      }));
    } catch (err) {
      set({ isLoadingObjects: false });
      get().pushToast(`Sayfalama hatası: ${String(err)}`, "error");
    }
  },

  navigatePrefix: async (prefix) => {
    set({
      currentPrefix: prefix,
      selectedObject: null,
      selectedKeys: [],
      previewResult: null,
    });
    await get().refreshObjects();
  },

  createFolderItem: async (folderName) => {
    const { activeAccountId, activeBucket, currentPrefix } = get();
    const clean = folderName.trim().replace(/^\/+|\/+$/g, "");
    if (!activeAccountId || !activeBucket || !clean) return;
    const prefix = `${currentPrefix}${clean}/`;
    try {
      await api.createFolder(activeAccountId, activeBucket, prefix);
      await get().refreshObjects();
      get().pushToast(`Klasör oluşturuldu: ${clean}/`, "success");
    } catch (err) {
      get().pushToast(`Klasör hatası: ${String(err)}`, "error");
    }
  },

  deleteObjects: async (keys) => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket || keys.length === 0) return;
    try {
      for (const k of keys) {
        await api.deleteObject(activeAccountId, activeBucket, k);
      }
      set((s) => ({
        selectedObject: s.selectedObject && keys.includes(s.selectedObject.key) ? null : s.selectedObject,
        selectedKeys: s.selectedKeys.filter((k) => !keys.includes(k)),
      }));
      await get().refreshObjects();
      get().pushToast(`${keys.length} öğe silindi`, "info");
    } catch (err) {
      get().pushToast(`Silme hatası: ${String(err)}`, "error");
    }
  },

  selectObject: async (obj, toggleMulti = false) => {
    if (!obj) {
      set({ selectedObject: null, selectedKeys: [], previewResult: null });
      return;
    }
    if (toggleMulti) {
      set((s) => {
        const exists = s.selectedKeys.includes(obj.key);
        const nextKeys = exists
          ? s.selectedKeys.filter((k) => k !== obj.key)
          : [...s.selectedKeys, obj.key];
        return { selectedObject: obj, selectedKeys: nextKeys };
      });
    } else {
      set({ selectedObject: obj, selectedKeys: [obj.key] });
    }

    if (obj.isFolder) {
      set({
        previewResult: null,
        objectMetadata: [],
        objectAcl: [],
        objectVersions: [],
        objectTags: [],
      });
      return;
    }

    await get().refreshPreview(obj.key);
    const tab = get().inspectorTab;
    if (tab === "headers") void get().loadMetadata();
    else if (tab === "acl") void get().loadAcl();
    else if (tab === "versions") void get().loadVersions();
    else if (tab === "tags") void get().loadTags();
  },

  setSelectedKeys: async (keys, primary = null) => {
    const { objects, selectedObject } = get();
    const resolvedPrimary =
      primary !== undefined && primary !== null
        ? primary
        : keys.length > 0
          ? objects.find((o) => o.key === keys[keys.length - 1]) ?? null
          : null;
    const prevKey = selectedObject?.key ?? null;
    set({ selectedKeys: keys, selectedObject: resolvedPrimary });

    if (!resolvedPrimary || resolvedPrimary.isFolder) {
      if (!resolvedPrimary || resolvedPrimary.isFolder) {
        set({
          previewResult: null,
          objectMetadata: [],
          objectAcl: [],
          objectVersions: [],
          objectTags: [],
        });
      }
      return;
    }

    if (resolvedPrimary.key !== prevKey) {
      await get().refreshPreview(resolvedPrimary.key);
      const tab = get().inspectorTab;
      if (tab === "headers") void get().loadMetadata();
      else if (tab === "acl") void get().loadAcl();
      else if (tab === "versions") void get().loadVersions();
      else if (tab === "tags") void get().loadTags();
    }
  },

  refreshPreview: async (key) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    const targetKey = key ?? selectedObject?.key;
    if (!activeAccountId || !activeBucket || !targetKey) return;
    set({ isLoadingPreview: true });
    try {
      const preview = await api.previewObject(activeAccountId, activeBucket, targetKey);
      set({ previewResult: preview, isLoadingPreview: false });
      void get().refreshWireLogs();
    } catch (err) {
      set({ isLoadingPreview: false });
      get().pushToast(`Önizleme hatası: ${String(err)}`, "error");
    }
  },

  saveTextToS3: async (key, text, contentType = "text/plain") => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return false;
    try {
      const bytes = new TextEncoder().encode(text);
      await api.saveObjectBytes(activeAccountId, activeBucket, key, bytes, contentType);
      await get().refreshPreview(key);
      await get().refreshObjects();
      get().pushToast(`S3'e kaydedildi: ${key}`, "success");
      return true;
    } catch (err) {
      get().pushToast(`Kaydetme hatası: ${String(err)}`, "error");
      return false;
    }
  },

  loadMetadata: async () => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject || selectedObject.isFolder) return;
    set({ isLoadingInspectorDetail: true });
    try {
      const entries = await api.getObjectMetadata(activeAccountId, activeBucket, selectedObject.key);
      set({ objectMetadata: entries, isLoadingInspectorDetail: false });
    } catch (err) {
      set({ isLoadingInspectorDetail: false });
      get().pushToast(`Başlıklar okunamadı: ${String(err)}`, "error");
    }
  },

  saveMetadata: async (entries) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject) return false;
    try {
      await api.updateObjectMetadata(activeAccountId, activeBucket, selectedObject.key, entries);
      set({ objectMetadata: entries });
      get().pushToast("HTTP başlıkları güncellendi", "success");
      return true;
    } catch (err) {
      get().pushToast(`Başlık güncelleme hatası: ${String(err)}`, "error");
      return false;
    }
  },

  changeObjectStorageClass: async (keys, storageClass) => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket || keys.length === 0) return;
    try {
      for (const k of keys) {
        if (!k.endsWith("/")) {
          await api.changeStorageClass(activeAccountId, activeBucket, k, storageClass);
        }
      }
      await get().refreshObjects();
      get().pushToast(`Storage Class güncellendi -> ${storageClass}`, "success");
    } catch (err) {
      get().pushToast(`Storage Class hatası: ${String(err)}`, "error");
    }
  },

  loadAcl: async () => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject || selectedObject.isFolder) return;
    set({ isLoadingInspectorDetail: true });
    try {
      const grants = await api.getObjectAcl(activeAccountId, activeBucket, selectedObject.key);
      set({ objectAcl: grants, isLoadingInspectorDetail: false });
    } catch (err) {
      set({ isLoadingInspectorDetail: false });
      get().pushToast(`ACL okunamadı: ${String(err)}`, "error");
    }
  },

  saveAcl: async (cannedAcl, grants) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject) return;
    try {
      await api.putObjectAcl(activeAccountId, activeBucket, selectedObject.key, cannedAcl, grants);
      set({ objectAcl: grants });
      get().pushToast("ACL izinleri kaydedildi", "success");
    } catch (err) {
      get().pushToast(`ACL kaydetme hatası: ${String(err)}`, "error");
    }
  },

  loadVersions: async () => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject || selectedObject.isFolder) return;
    set({ isLoadingInspectorDetail: true });
    try {
      const versions = await api.listObjectVersions(activeAccountId, activeBucket, selectedObject.key);
      set({ objectVersions: versions, isLoadingInspectorDetail: false });
    } catch (err) {
      set({ isLoadingInspectorDetail: false });
      get().pushToast(`Sürümler okunamadı: ${String(err)}`, "error");
    }
  },

  restoreVersion: async (versionId) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject) return;
    try {
      await api.restoreObjectVersion(activeAccountId, activeBucket, selectedObject.key, versionId);
      await get().loadVersions();
      await get().refreshObjects();
      get().pushToast(`Sürüm geri yüklendi: ${versionId}`, "success");
    } catch (err) {
      get().pushToast(`Sürüm geri yükleme hatası: ${String(err)}`, "error");
    }
  },

  deleteVersion: async (versionId) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject) return;
    try {
      await api.deleteObjectVersion(activeAccountId, activeBucket, selectedObject.key, versionId);
      await get().loadVersions();
      get().pushToast(`Sürüm silindi: ${versionId}`, "info");
    } catch (err) {
      get().pushToast(`Sürüm silme hatası: ${String(err)}`, "error");
    }
  },

  loadTags: async () => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject || selectedObject.isFolder) return;
    set({ isLoadingInspectorDetail: true });
    try {
      const tags = await api.getObjectTags(activeAccountId, activeBucket, selectedObject.key);
      set({ objectTags: tags, isLoadingInspectorDetail: false });
    } catch (err) {
      set({ isLoadingInspectorDetail: false });
      get().pushToast(`Etiketler okunamadı: ${String(err)}`, "error");
    }
  },

  saveTags: async (tags) => {
    const { activeAccountId, activeBucket, selectedObject } = get();
    if (!activeAccountId || !activeBucket || !selectedObject) return false;
    try {
      await api.putObjectTags(activeAccountId, activeBucket, selectedObject.key, tags);
      set({ objectTags: tags });
      get().pushToast("Etiketler kaydedildi", "success");
      return true;
    } catch (err) {
      get().pushToast(`Etiket hatası: ${String(err)}`, "error");
      return false;
    }
  },

  loadBucketConfig: async () => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return;
    set({ isLoadingInspectorDetail: true });
    try {
      const bucketConfig = await api.getBucketConfig(activeAccountId, activeBucket);
      set({ bucketConfig, isLoadingInspectorDetail: false });
    } catch (err) {
      set({ isLoadingInspectorDetail: false });
      get().pushToast(`Kova ayarları okunamadı: ${String(err)}`, "error");
    }
  },

  saveBucketConfigItem: async (config) => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return false;
    try {
      await api.saveBucketConfig(activeAccountId, activeBucket, config);
      set({ bucketConfig: config });
      get().pushToast(`Kova yapılandırması kaydedildi: ${activeBucket}`, "success");
      return true;
    } catch (err) {
      get().pushToast(`Kova yapılandırma hatası: ${String(err)}`, "error");
      return false;
    }
  },

  setSyncLocalFolder: (syncLocalFolder) => set({ syncLocalFolder }),
  setSyncItems: (syncItems) => set({ syncItems }),

  compareSync: async (folder) => {
    const { activeAccountId, activeBucket, currentPrefix } = get();
    if (!activeAccountId || !activeBucket || !folder) return;
    set({ isSyncLoading: true, syncLocalFolder: folder });
    try {
      const syncItems = await api.compareSyncFolder(
        activeAccountId,
        activeBucket,
        currentPrefix,
        folder,
      );
      set({ syncItems, isSyncLoading: false });
    } catch (err) {
      set({ isSyncLoading: false });
      get().pushToast(`Karşılaştırma hatası: ${String(err)}`, "error");
    }
  },

  runSyncUpload: async () => {
    const { activeAccountId, activeBucket, currentPrefix, syncItems } = get();
    if (!activeAccountId || !activeBucket) return;
    const chosen = syncItems.filter((i) => i.selected && i.status !== "Equal");
    if (chosen.length === 0) {
      get().pushToast("Eşitlenecek seçili fark bulunamadı", "info");
      return;
    }
    try {
      const tasks = await api.executeSyncUpload(activeAccountId, activeBucket, currentPrefix, chosen);
      set((s) => ({
        transfers: [...tasks, ...s.transfers],
        inspectorTab: "transfers",
        inspectorOpen: true,
      }));
      get().pushToast(`${tasks.length} eşitleme transferi kuyruğa eklendi`, "success");
    } catch (err) {
      get().pushToast(`Eşitleme hatası: ${String(err)}`, "error");
    }
  },

  setDuckdbSql: (duckdbSql) => set({ duckdbSql }),

  runDuckDbSql: async (overrideSql) => {
    const { activeAccountId, duckdbSql } = get();
    const sql = (overrideSql ?? duckdbSql).trim();
    if (!activeAccountId || !sql) return;
    set({ isRunningSql: true });
    try {
      const result = await api.executeDuckDbSql(activeAccountId, sql, 500);
      set({ duckdbResult: result, isRunningSql: false });
      void get().refreshWireLogs();
    } catch (err) {
      set({ isRunningSql: false });
      get().pushToast(`DuckDB SQL hatası: ${String(err)}`, "error");
    }
  },

  openObjectInDuckDb: (obj) => {
    const { activeBucket } = get();
    if (!activeBucket || obj.isFolder) return;
    const lower = obj.name.toLowerCase();
    const readerFn = lower.endsWith(".csv")
      ? "read_csv_auto"
      : lower.endsWith(".json")
        ? "read_json_auto"
        : "read_parquet";
    const sql = `SELECT *\nFROM ${readerFn}('s3://${activeBucket}/${obj.key}')\nLIMIT 200;`;
    writeStored("novas3.inspectorOpen", "true");
    set({ duckdbSql: sql, inspectorTab: "duckdb", inspectorOpen: true });
    void get().runDuckDbSql(sql);
  },

  startUploadFiles: async (paths, csePassword = null) => {
    const { activeAccountId, activeBucket, currentPrefix } = get();
    if (!activeAccountId || !activeBucket || paths.length === 0) return;
    try {
      for (const localPath of paths) {
        const fileName = localPath.split(/[\\/]/).pop() || "upload.bin";
        const key = `${currentPrefix}${fileName}`;
        const task = await api.enqueueUpload(activeAccountId, activeBucket, key, localPath, csePassword);
        get().applyTransferUpdate(task);
      }
      writeStored("novas3.inspectorOpen", "true");
      set({ inspectorTab: "transfers", inspectorOpen: true });
      get().pushToast(`${paths.length} dosya transfer kuyruğuna eklendi`, "success");
    } catch (err) {
      get().pushToast(`Yükleme hatası: ${String(err)}`, "error");
    }
  },

  startDownloadObject: async (key, localPath, csePassword = null) => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return;
    try {
      const task = await api.enqueueDownload(activeAccountId, activeBucket, key, localPath, csePassword);
      get().applyTransferUpdate(task);
      writeStored("novas3.inspectorOpen", "true");
      set({ inspectorTab: "transfers", inspectorOpen: true });
      get().pushToast(`İndirme başlatıldı: ${key}`, "info");
    } catch (err) {
      get().pushToast(`İndirme hatası: ${String(err)}`, "error");
    }
  },

  applyTransferUpdate: (task) => {
    set((s) => {
      const idx = s.transfers.findIndex((t) => t.id === task.id);
      if (idx >= 0) {
        const next = [...s.transfers];
        next[idx] = task;
        return { transfers: next };
      }
      return { transfers: [task, ...s.transfers] };
    });
    if (task.state === "Completed" && task.direction === "Upload") {
      void get().refreshObjects();
    }
  },

  pauseTransferItem: async (taskId) => {
    await api.pauseTransfer(taskId);
    const transfers = await api.listTransfers();
    set({ transfers });
  },

  resumeTransferItem: async (taskId) => {
    await api.resumeTransfer(taskId, get().activeAccountId);
    const transfers = await api.listTransfers();
    set({ transfers });
  },

  cancelTransferItem: async (taskId) => {
    await api.cancelTransfer(taskId);
    const transfers = await api.listTransfers();
    set({ transfers });
  },

  clearFinishedTransferItems: async () => {
    await api.clearFinishedTransfers();
    const transfers = await api.listTransfers();
    set({ transfers });
  },

  updateTransferSettings: async (bandwidthLimitKbps, verifyIntegrity) => {
    set({ bandwidthLimitKbps, verifyIntegrity });
    await api.setTransferSettings(bandwidthLimitKbps, verifyIntegrity);
  },

  runCliCommand: async (command) => {
    const trimmed = command.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === "clear") {
      set({ cliHistory: [] });
      return;
    }
    const { activeAccountId, activeBucket } = get();
    set({ isRunningCli: true });
    try {
      const output = await api.executeCliCommand(activeAccountId, activeBucket, trimmed);
      set((s) => ({
        isRunningCli: false,
        cliHistory: [
          ...s.cliHistory,
          {
            id: `cli-${Date.now()}`,
            command: trimmed,
            output,
            isError: false,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ],
      }));
    } catch (err) {
      set((s) => ({
        isRunningCli: false,
        cliHistory: [
          ...s.cliHistory,
          {
            id: `cli-${Date.now()}`,
            command: trimmed,
            output: String(err),
            isError: true,
            timestamp: new Date().toTimeString().slice(0, 8),
          },
        ],
      }));
    }
  },

  clearCliHistory: () => set({ cliHistory: [] }),

  refreshWireLogs: async () => {
    const wireLogs = await api.getWireLogs();
    set({ wireLogs });
  },

  clearWireLogEntries: async () => {
    await api.clearWireLogs();
    set({ wireLogs: [] });
  },

  openAccountModal: (editingAccount = null) =>
    set({ accountModal: { open: true, editingAccount } }),
  closeAccountModal: () => set({ accountModal: { open: false, editingAccount: null } }),

  openEncryptionModal: (mode, targetKey, localPaths) =>
    set({ encryptionModal: { open: true, mode, targetKey, localPaths } }),
  closeEncryptionModal: () =>
    set({ encryptionModal: { open: false, mode: "upload", targetKey: "", localPaths: [] } }),

  openAnalyticsModal: async () => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return;
    set({ analyticsModalOpen: true, isLoadingAnalytics: true });
    try {
      const analyticsData = await api.computeBucketAnalytics(activeAccountId, activeBucket);
      set({ analyticsData, isLoadingAnalytics: false });
    } catch (err) {
      set({ isLoadingAnalytics: false });
      get().pushToast(`Analiz hesaplanamadı: ${String(err)}`, "error");
    }
  },
  closeAnalyticsModal: () => set({ analyticsModalOpen: false }),

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),

  createPresignedUrlModal: async (key, expiresSeconds = 3600) => {
    const { activeAccountId, activeBucket } = get();
    if (!activeAccountId || !activeBucket) return;
    try {
      const url = await api.generatePresignedUrl(activeAccountId, activeBucket, key, expiresSeconds);
      set({ presignedModal: { open: true, key, url, expiresSeconds } });
    } catch (err) {
      get().pushToast(`Presigned URL hatası: ${String(err)}`, "error");
    }
  },
  closePresignedModal: () =>
    set((s) => ({ presignedModal: { ...s.presignedModal, open: false } })),
}));
