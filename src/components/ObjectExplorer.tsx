import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  ChevronRight,
  Copy,
  DatabaseZap,
  Download,
  Eye,
  File,
  FileArchive,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  HardDriveUpload,
  Image,
  Link2,
  Lock,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { pickFilesDialog, saveFileDialog } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";
import type { S3ObjectItem } from "../types/s3";
import {
  formatBytes,
  formatDateShort,
  getFileExtension,
  getStorageClassBadgeStyle,
} from "./format";

function renderObjectIcon(obj: S3ObjectItem) {
  if (obj.isFolder) {
    return <Folder className="w-4 h-4 text-[#3B82F6] shrink-0" />;
  }
  const ext = getFileExtension(obj.name);
  if (ext === "enc" || obj.encryption === "NS3G" || obj.encryption === "NS3E") {
    return <Lock className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (ext === "parquet" || ext === "csv" || ext === "tsv") {
    return <FileSpreadsheet className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (ext === "json") {
    return <FileJson className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (
    ext === "sql" ||
    ext === "rs" ||
    ext === "ts" ||
    ext === "tsx" ||
    ext === "py" ||
    ext === "xml"
  ) {
    return <FileCode className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (
    ext === "png" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "webp" ||
    ext === "svg" ||
    ext === "gif"
  ) {
    return <Image className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (ext === "zip" || ext === "gz" || ext === "tar" || ext === "zst") {
    return <FileArchive className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  if (ext === "md" || ext === "txt" || ext === "log") {
    return <FileText className="w-4 h-4 text-[#98A0B0] shrink-0" />;
  }
  return <File className="w-4 h-4 text-[#848D9F] shrink-0" />;
}

function getTypeLabel(obj: S3ObjectItem): string {
  if (obj.isFolder) return "Klasör";
  const ext = getFileExtension(obj.name);
  return ext ? ext.toUpperCase() : "DOSYA";
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (target.closest(".monaco-editor")) return true;
  return false;
}

type SortKey = "name" | "type" | "size" | "storageClass" | "encryption" | "lastModified";
type SortDir = "asc" | "desc";

interface ContextMenuState {
  x: number;
  y: number;
  item: S3ObjectItem;
}

export function ObjectExplorer() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const currentPrefix = useNovaStore((s) => s.currentPrefix);
  const objects = useNovaStore((s) => s.objects);
  const isTruncated = useNovaStore((s) => s.isTruncated);
  const isLoadingObjects = useNovaStore((s) => s.isLoadingObjects);
  const searchQuery = useNovaStore((s) => s.searchQuery);
  const selectedKeys = useNovaStore((s) => s.selectedKeys);
  const selectedObject = useNovaStore((s) => s.selectedObject);

  const setSearchQuery = useNovaStore((s) => s.setSearchQuery);
  const refreshObjects = useNovaStore((s) => s.refreshObjects);
  const loadMoreObjects = useNovaStore((s) => s.loadMoreObjects);
  const navigatePrefix = useNovaStore((s) => s.navigatePrefix);
  const selectObject = useNovaStore((s) => s.selectObject);
  const setSelectedKeys = useNovaStore((s) => s.setSelectedKeys);
  const createFolderItem = useNovaStore((s) => s.createFolderItem);
  const deleteObjects = useNovaStore((s) => s.deleteObjects);
  const startUploadFiles = useNovaStore((s) => s.startUploadFiles);
  const startDownloadObject = useNovaStore((s) => s.startDownloadObject);
  const changeObjectStorageClass = useNovaStore((s) => s.changeObjectStorageClass);
  const openEncryptionModal = useNovaStore((s) => s.openEncryptionModal);
  const openObjectInDuckDb = useNovaStore((s) => s.openObjectInDuckDb);
  const addBookmarkForCurrentPath = useNovaStore((s) => s.addBookmarkForCurrentPath);
  const createPresignedUrlModal = useNovaStore((s) => s.createPresignedUrlModal);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const pushToast = useNovaStore((s) => s.pushToast);

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [copiedUriFeedback, setCopiedUriFeedback] = useState(false);
  const [pendingDeleteKeys, setPendingDeleteKeys] = useState<string[] | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const scrollParentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastAnchorIdxRef = useRef<number | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setPendingDeleteKeys(null);
    lastAnchorIdxRef.current = null;
  }, [activeBucket, currentPrefix]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const state = useNovaStore.getState();
      const anyModalOpen =
        state.accountModal.open ||
        state.encryptionModal.open ||
        state.analyticsModalOpen ||
        state.presignedModal.open ||
        state.commandPaletteOpen;
      if (anyModalOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        if (isEditableElement(e.target) && e.target !== searchInputRef.current) {
          return;
        }
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "Escape") {
        if (pendingDeleteKeys) {
          setPendingDeleteKeys(null);
        } else if (contextMenu) {
          setContextMenu(null);
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [pendingDeleteKeys, contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    window.addEventListener("mousedown", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("mousedown", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [contextMenu]);

  const sortedAndFilteredObjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? objects.filter(
          (o) =>
            o.name.toLowerCase().includes(q) ||
            o.key.toLowerCase().includes(q) ||
            o.storageClass.toLowerCase().includes(q),
        )
      : [...objects];

    filtered.sort((a, b) => {
      // Keep folders grouped at top cleanly
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;

      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.name.localeCompare(b.name, "tr", { sensitivity: "base" });
          break;
        case "type":
          cmp = getTypeLabel(a).localeCompare(getTypeLabel(b), "tr");
          break;
        case "size":
          cmp = a.size - b.size;
          break;
        case "storageClass":
          cmp = (a.storageClass || "").localeCompare(b.storageClass || "");
          break;
        case "encryption":
          cmp = (a.encryption || "").localeCompare(b.encryption || "");
          break;
        case "lastModified":
          cmp = (a.lastModified || "").localeCompare(b.lastModified || "");
          break;
      }
      if (cmp === 0) {
        cmp = a.name.localeCompare(b.name, "tr", { sensitivity: "base" });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });

    return filtered;
  }, [objects, searchQuery, sortKey, sortDir]);

  const rowVirtualizer = useVirtualizer({
    count: sortedAndFilteredObjects.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 34,
    overscan: 14,
  });

  const prefixParts = useMemo(
    () => currentPrefix.split("/").filter(Boolean),
    [currentPrefix],
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const navigateUpOneLevel = () => {
    if (!currentPrefix) return;
    if (prefixParts.length <= 1) {
      void navigatePrefix("");
    } else {
      const parent = prefixParts.slice(0, -1).join("/") + "/";
      void navigatePrefix(parent);
    }
  };

  const handleUploadPlain = async () => {
    const paths = await pickFilesDialog(true);
    if (paths.length > 0) {
      await startUploadFiles(paths, null);
    }
  };

  const handleUploadEncrypted = async () => {
    const paths = await pickFilesDialog(true);
    if (paths.length > 0) {
      openEncryptionModal("upload", "", paths);
    }
  };

  const handleDownloadSelected = async (item?: S3ObjectItem) => {
    const target = item ?? selectedObject;
    if (!target || target.isFolder) return;
    const isEnc =
      target.name.endsWith(".enc") ||
      target.encryption === "NS3G" ||
      target.encryption === "NS3E";
    if (isEnc) {
      openEncryptionModal("download", target.key, []);
      return;
    }
    const savePath = await saveFileDialog(target.name);
    if (savePath) {
      await startDownloadObject(target.key, savePath, null);
    }
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    await createFolderItem(newFolderName);
    setNewFolderName("");
    setCreatingFolder(false);
  };

  const handleCopyUri = async (item?: S3ObjectItem) => {
    const key = item ? item.key : currentPrefix;
    const uri = `s3://${activeBucket}/${key}`;
    try {
      await navigator.clipboard.writeText(uri);
      if (!item) {
        if (copyFeedbackTimerRef.current !== null) {
          window.clearTimeout(copyFeedbackTimerRef.current);
        }
        setCopiedUriFeedback(true);
        copyFeedbackTimerRef.current = window.setTimeout(() => {
          setCopiedUriFeedback(false);
          copyFeedbackTimerRef.current = null;
        }, 1500);
      }
      pushToast(`Kopyalandı: ${uri}`, "success");
    } catch {
      pushToast(uri, "info");
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;
    const paths = files.map((f) => (f as File & { path?: string }).path || f.name);
    await startUploadFiles(paths, null);
  };

  const handleRowClick = (
    e: React.MouseEvent<HTMLDivElement>,
    item: S3ObjectItem,
    index: number,
  ) => {
    if (e.shiftKey && lastAnchorIdxRef.current !== null) {
      const start = Math.min(lastAnchorIdxRef.current, index);
      const end = Math.max(lastAnchorIdxRef.current, index);
      const rangeKeys = sortedAndFilteredObjects.slice(start, end + 1).map((o) => o.key);
      void setSelectedKeys(rangeKeys, item);
      return;
    }
    lastAnchorIdxRef.current = index;
    void selectObject(item, e.ctrlKey || e.metaKey);
  };

  const handleToggleCheckbox = (item: S3ObjectItem, index: number) => {
    lastAnchorIdxRef.current = index;
    const exists = selectedKeys.includes(item.key);
    const next = exists
      ? selectedKeys.filter((k) => k !== item.key)
      : [...selectedKeys, item.key];
    void setSelectedKeys(next, exists ? null : item);
  };

  const allSelected =
    sortedAndFilteredObjects.length > 0 &&
    sortedAndFilteredObjects.every((o) => selectedKeys.includes(o.key));

  const handleToggleSelectAll = () => {
    if (allSelected) {
      void setSelectedKeys([], null);
    } else {
      const allKeys = sortedAndFilteredObjects.map((o) => o.key);
      void setSelectedKeys(allKeys, sortedAndFilteredObjects[0] ?? null);
    }
  };

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isEditableElement(e.target)) return;
    if (sortedAndFilteredObjects.length === 0 && e.key !== "Backspace") return;

    const currentIdx = selectedObject
      ? sortedAndFilteredObjects.findIndex((o) => o.key === selectedObject.key)
      : -1;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx =
        currentIdx < sortedAndFilteredObjects.length - 1 ? currentIdx + 1 : 0;
      const nextItem = sortedAndFilteredObjects[nextIdx];
      if (nextItem) {
        lastAnchorIdxRef.current = nextIdx;
        void selectObject(nextItem, false);
        rowVirtualizer.scrollToIndex(nextIdx, { align: "auto" });
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx =
        currentIdx > 0 ? currentIdx - 1 : sortedAndFilteredObjects.length - 1;
      const prevItem = sortedAndFilteredObjects[prevIdx];
      if (prevItem) {
        lastAnchorIdxRef.current = prevIdx;
        void selectObject(prevItem, false);
        rowVirtualizer.scrollToIndex(prevIdx, { align: "auto" });
      }
    } else if (e.key === "Enter" && selectedObject) {
      e.preventDefault();
      if (selectedObject.isFolder) {
        void navigatePrefix(selectedObject.key);
      } else {
        setInspectorTab("preview");
      }
    } else if (e.key === "Backspace" && currentPrefix) {
      e.preventDefault();
      navigateUpOneLevel();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      const allKeys = sortedAndFilteredObjects.map((o) => o.key);
      void setSelectedKeys(allKeys, selectedObject ?? sortedAndFilteredObjects[0] ?? null);
    } else if (e.key === "Delete" && selectedKeys.length > 0) {
      e.preventDefault();
      setPendingDeleteKeys([...selectedKeys]);
    } else if (e.key === "Escape") {
      if (pendingDeleteKeys) setPendingDeleteKeys(null);
      else if (contextMenu) setContextMenu(null);
      else if (searchQuery) setSearchQuery("");
    }
  };

  const confirmPendingDelete = async () => {
    if (!pendingDeleteKeys || pendingDeleteKeys.length === 0) return;
    const keysToDelete = [...pendingDeleteKeys];
    setPendingDeleteKeys(null);
    await deleteObjects(keysToDelete);
  };

  const hasFileSelected = Boolean(selectedObject && !selectedObject.isFolder);

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 text-[#3B82F6] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#3B82F6] shrink-0" />
    );
  };

  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0A0B0F] relative"
      onClick={() => contextMenu && setContextMenu(null)}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Breadcrumb Bar */}
      <div className="h-[36px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0D0F15] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0 text-[12px] overflow-x-auto">
          <button
            type="button"
            onClick={navigateUpOneLevel}
            disabled={!activeBucket || !currentPrefix}
            title="Üst Klasör (Backspace)"
            aria-label="Üst Klasöre Git"
            className="w-6 h-6 rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] disabled:opacity-30 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void navigatePrefix("")}
            disabled={!activeBucket}
            className={`font-mono-num px-1.5 py-0.5 rounded-[4px] hover:bg-[#1A1F2B] transition-colors shrink-0 cursor-pointer ${
              prefixParts.length === 0
                ? "text-[#EEF0F4] font-medium"
                : "text-[#98A0B0] hover:text-[#EEF0F4]"
            }`}
          >
            s3://{activeBucket || "..."}
          </button>

          {prefixParts.map((part, idx) => {
            const targetPrefix = prefixParts.slice(0, idx + 1).join("/") + "/";
            const isLast = idx === prefixParts.length - 1;
            return (
              <div key={targetPrefix} className="flex items-center gap-1 shrink-0">
                <ChevronRight className="w-3.5 h-3.5 text-[#848D9F]" />
                <button
                  type="button"
                  onClick={() => void navigatePrefix(targetPrefix)}
                  className={`font-mono-num px-1.5 py-0.5 rounded-[4px] hover:bg-[#1A1F2B] transition-colors cursor-pointer ${
                    isLast
                      ? "text-[#EEF0F4] font-medium"
                      : "text-[#98A0B0] hover:text-[#EEF0F4]"
                  }`}
                >
                  {part}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="S3 URI Kopyala"
            onClick={() => void handleCopyUri()}
            disabled={!activeBucket}
            className="h-6 px-2 rounded-[4px] text-[11px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] disabled:opacity-40 flex items-center gap-1 cursor-pointer transition-colors"
          >
            {copiedUriFeedback ? (
              <Check className="w-3 h-3 text-[#4ADE80]" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span className="hidden sm:inline">
              {copiedUriFeedback ? "Kopyalandı" : "URI"}
            </span>
          </button>
          <button
            type="button"
            title="Yer İmlerine Ekle"
            onClick={() => void addBookmarkForCurrentPath()}
            disabled={!activeBucket}
            className="h-6 w-6 rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Listeyi Yenile"
            onClick={() => void refreshObjects()}
            disabled={!activeBucket}
            className="h-6 w-6 rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] disabled:opacity-40 flex items-center justify-center cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingObjects ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Grouped Action Toolbar */}
      <div className="px-3 py-2 border-b border-[#1D2230] bg-[#0E1016] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Group 1: Upload / Create */}
          <button
            type="button"
            onClick={() => void handleUploadPlain()}
            disabled={!activeBucket}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 text-white text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Yükle</span>
          </button>

          <button
            type="button"
            onClick={() => void handleUploadEncrypted()}
            disabled={!activeBucket}
            title="AES-256-GCM (NS3G) Şifreli Yükle"
            className="h-[28px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[#EEF0F4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-[#98A0B0]" />
            <span>Şifreli Yükle</span>
          </button>

          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            disabled={!activeBucket}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[#EEF0F4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#98A0B0]" />
            <span>Yeni Klasör</span>
          </button>

          <div className="h-4 w-[1px] bg-[#1D2230] mx-0.5 hidden sm:block" />

          {/* Group 2: Selection Actions */}
          <button
            type="button"
            onClick={() => void handleDownloadSelected()}
            disabled={!hasFileSelected}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[#EEF0F4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#98A0B0]" />
            <span>İndir</span>
          </button>

          <button
            type="button"
            onClick={() => selectedObject && openObjectInDuckDb(selectedObject)}
            disabled={!hasFileSelected}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[#EEF0F4] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <DatabaseZap className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span>DuckDB</span>
          </button>

          <select
            aria-label="Storage Class"
            disabled={!hasFileSelected}
            value={selectedObject?.storageClass ?? "STANDARD"}
            onChange={(e) => {
              if (selectedKeys.length > 0) {
                void changeObjectStorageClass(selectedKeys, e.target.value);
              }
            }}
            className="h-[28px] px-2 rounded-[5px] bg-[#141720] border border-[#2A3142] disabled:opacity-40 text-[11.5px] font-mono-num text-[#98A0B0] focus:border-[#3B82F6] outline-none cursor-pointer"
          >
            <option value="STANDARD">STANDARD</option>
            <option value="STANDARD_IA">STANDARD_IA</option>
            <option value="GLACIER">GLACIER</option>
            <option value="DEEP_ARCHIVE">DEEP_ARCHIVE</option>
          </select>

          <button
            type="button"
            onClick={() => selectedObject && void createPresignedUrlModal(selectedObject.key)}
            disabled={!hasFileSelected}
            title="Presigned URL Oluştur"
            className="h-[28px] px-2 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[#98A0B0] hover:text-[#EEF0F4] text-[12px] flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              selectedKeys.length > 0 && setPendingDeleteKeys([...selectedKeys])
            }
            disabled={selectedKeys.length === 0}
            title="Seçili Öğeleri Sil (Delete)"
            className="h-[28px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#221316] border border-[#2A3142] hover:border-[#7F1D1D] disabled:opacity-40 text-[#98A0B0] hover:text-[#FCA5A5] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Sil</span>
          </button>

          {selectedKeys.length > 1 && (
            <div className="h-[26px] px-2 rounded-[5px] bg-[#18253C] border border-[#3B82F6]/30 text-[11px] font-mono-num text-[#EEF0F4] flex items-center gap-1.5">
              <span>{selectedKeys.length} seçili</span>
              <button
                type="button"
                title="Seçimi Temizle"
                onClick={() => void setSelectedKeys([], null)}
                className="text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* Search Input */}
        <div className="relative w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#848D9F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearchQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Prefix veya nesne ara..."
            className="w-full h-[28px] pl-8 pr-14 rounded-[5px] bg-[#0A0B0F] border border-[#2A3142] text-[12px] text-[#EEF0F4] placeholder:text-[#848D9F] focus:border-[#3B82F6] outline-none"
          />
          {searchQuery ? (
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              <span className="text-[10px] font-mono-num text-[#848D9F]">
                {sortedAndFilteredObjects.length}/{objects.length}
              </span>
              <button
                type="button"
                aria-label="Aramayı Temizle"
                onClick={() => setSearchQuery("")}
                className="text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <kbd className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono-num text-[#848D9F] bg-[#141720] border border-[#1D2230] rounded px-1 pointer-events-none">
              Ctrl+F
            </kbd>
          )}
        </div>
      </div>

      {/* Inline New Folder Bar */}
      {creatingFolder && (
        <div className="px-3 py-1.5 bg-[#141720] border-b border-[#1D2230] flex items-center gap-2 shrink-0">
          <FolderPlus className="w-3.5 h-3.5 text-[#3B82F6]" />
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleCreateFolder();
              if (e.key === "Escape") setCreatingFolder(false);
            }}
            placeholder="Yeni klasör adı..."
            autoFocus
            className="w-64 h-6 px-2 bg-[#0A0B0F] border border-[#2A3142] rounded-[4px] text-[12px] text-[#EEF0F4] placeholder:text-[#848D9F]"
          />
          <button
            type="button"
            onClick={() => void handleCreateFolder()}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11.5px] flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3 h-3" />
            Oluştur
          </button>
          <button
            type="button"
            onClick={() => setCreatingFolder(false)}
            className="h-6 px-2 rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] text-[11.5px] cursor-pointer"
          >
            Vazgeç
          </button>
        </div>
      )}

      {/* Inline Delete Confirmation Banner */}
      {pendingDeleteKeys && pendingDeleteKeys.length > 0 && (
        <div className="px-3 py-2 bg-[#221316] border-b border-[#7F1D1D]/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-[12px] text-[#FCA5A5] min-w-0">
            <Trash2 className="w-4 h-4 shrink-0 text-[#F87171]" />
            <span className="truncate">
              {pendingDeleteKeys.length === 1 ? (
                <>
                  <strong className="font-mono-num text-[#EEF0F4]">
                    {pendingDeleteKeys[0]}
                  </strong>{" "}
                  kalıcı olarak silinsin mi?
                </>
              ) : (
                <>
                  Seçili{" "}
                  <strong className="font-mono-num text-[#EEF0F4]">
                    {pendingDeleteKeys.length} öğe
                  </strong>{" "}
                  kalıcı olarak silinsin mi?
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setPendingDeleteKeys(null)}
              className="h-6 px-2.5 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11.5px] text-[#EEF0F4] cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="button"
              onClick={() => void confirmPendingDelete()}
              className="h-6 px-3 rounded-[4px] bg-[#DC2626] hover:bg-[#B91C1C] text-white text-[11.5px] font-medium cursor-pointer"
            >
              Kalıcı Olarak Sil
            </button>
          </div>
        </div>
      )}

      {/* Unified Horizontal + Vertical Scroll Table Region */}
      <div
        ref={scrollParentRef}
        tabIndex={0}
        onKeyDown={handleTableKeyDown}
        className="flex-1 overflow-auto relative outline-none"
      >
        <div className="min-w-[730px] flex flex-col min-h-full">
          {/* Virtualized Table Header */}
          <div className="sticky top-0 z-10 h-[30px] shrink-0 bg-[#0D0F15] border-b border-[#1D2230] grid grid-cols-[32px_minmax(180px,1fr)_64px_88px_108px_84px_148px] items-center px-3 text-[11px] font-medium uppercase tracking-wider text-[#848D9F]">
            <div className="flex items-center justify-center">
              <input
                type="checkbox"
                aria-label="Tümünü Seç"
                checked={allSelected}
                disabled={sortedAndFilteredObjects.length === 0}
                onChange={handleToggleSelectAll}
                className="accent-[#3B82F6] cursor-pointer"
              />
            </div>
            <button
              type="button"
              onClick={() => toggleSort("name")}
              className="flex items-center gap-1 text-left hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              <span>Nesne Adı</span>
              {renderSortIcon("name")}
            </button>
            <button
              type="button"
              onClick={() => toggleSort("type")}
              className="flex items-center gap-1 text-left hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              <span>Tür</span>
              {renderSortIcon("type")}
            </button>
            <button
              type="button"
              onClick={() => toggleSort("size")}
              className="flex items-center justify-end gap-1 pr-3 hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              {renderSortIcon("size")}
              <span>Boyut</span>
            </button>
            <button
              type="button"
              onClick={() => toggleSort("storageClass")}
              className="flex items-center gap-1 text-left hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              <span>Storage Class</span>
              {renderSortIcon("storageClass")}
            </button>
            <button
              type="button"
              onClick={() => toggleSort("encryption")}
              className="flex items-center gap-1 text-left hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              <span>Şifreleme</span>
              {renderSortIcon("encryption")}
            </button>
            <button
              type="button"
              onClick={() => toggleSort("lastModified")}
              className="flex items-center justify-end gap-1 hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              {renderSortIcon("lastModified")}
              <span>Son Değişiklik</span>
            </button>
          </div>

          {isLoadingObjects && sortedAndFilteredObjects.length === 0 ? (
            <div className="p-2 space-y-1">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div
                  key={i}
                  className="h-[32px] rounded-[4px] skeleton-shimmer opacity-80"
                  style={{ animationDelay: `${i * 75}ms` }}
                />
              ))}
            </div>
          ) : sortedAndFilteredObjects.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-[#98A0B0] py-12 gap-2.5">
              <File className="w-8 h-8 text-[#848D9F] opacity-60" />
              <span className="text-[12.5px]">
                {searchQuery
                  ? "Aramanızla eşleşen nesne bulunamadı."
                  : activeBucket
                    ? "Bu konum henüz boş."
                    : "Başlamak için soldan bir kova seçin."}
              </span>
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="h-7 px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[12px] text-[#EEF0F4] cursor-pointer"
                >
                  Aramayı Temizle
                </button>
              ) : (
                activeBucket && (
                  <div className="flex items-center gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => void handleUploadPlain()}
                      className="h-7 px-3 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Dosya Yükle</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingFolder(true)}
                      className="h-7 px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[#EEF0F4] text-[12px] flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-[#98A0B0]" />
                      <span>Yeni Klasör</span>
                    </button>
                  </div>
                )
              )}
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const item = sortedAndFilteredObjects[vRow.index];
                const isSelected = selectedKeys.includes(item.key);
                return (
                  <div
                    key={item.key}
                    onClick={(e) => handleRowClick(e, item, vRow.index)}
                    onDoubleClick={() => {
                      if (item.isFolder) {
                        void navigatePrefix(item.key);
                      } else {
                        setInspectorTab("preview");
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      lastAnchorIdxRef.current = vRow.index;
                      void selectObject(item, false);
                      setContextMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className={`group grid grid-cols-[32px_minmax(180px,1fr)_64px_88px_108px_84px_148px] items-center px-3 border-b border-[#151822] cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-[#18253C] text-[#EEF0F4]"
                        : "hover:bg-[#171B26] text-[#EEF0F4]"
                    }`}
                  >
                    <div
                      className="flex items-center justify-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`${item.name} seç`}
                        checked={isSelected}
                        onChange={() => handleToggleCheckbox(item, vRow.index)}
                        className="accent-[#3B82F6] cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 min-w-0 pr-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {renderObjectIcon(item)}
                        <span className="truncate text-[12.5px]">{item.name}</span>
                      </div>

                      {/* Hover-revealed Quick Row Actions */}
                      <div
                        className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0 transition-opacity"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!item.isFolder && (
                          <>
                            <button
                              type="button"
                              title="Önizle"
                              onClick={() => {
                                void selectObject(item, false);
                                setInspectorTab("preview");
                              }}
                              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#222838] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="İndir"
                              onClick={() => void handleDownloadSelected(item)}
                              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#222838] cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          title="S3 URI Kopyala"
                          onClick={() => void handleCopyUri(item)}
                          className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#222838] cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono-num text-[#98A0B0]">
                      {getTypeLabel(item)}
                    </div>
                    <div className="text-right pr-3 text-[11.5px] font-mono-num text-[#98A0B0]">
                      {item.isFolder ? "-" : formatBytes(item.size)}
                    </div>
                    <div>
                      {!item.isFolder ? (
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-[4px] border text-[10px] font-mono-num ${getStorageClassBadgeStyle(
                            item.storageClass,
                          )}`}
                        >
                          {item.storageClass}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#848D9F]">-</span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#98A0B0]">
                      {item.encryption && item.encryption !== "-" ? (
                        <span className="inline-flex items-center gap-1 text-[#EEF0F4]">
                          <Lock className="w-3 h-3 text-[#3B82F6]" />
                          {item.encryption}
                        </span>
                      ) : (
                        "-"
                      )}
                    </div>
                    <div className="text-right text-[11.5px] font-mono-num text-[#98A0B0]">
                      {formatDateShort(item.lastModified)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ContinuationToken Pagination Banner */}
          {isTruncated && (
            <div className="p-2.5 bg-[#0E1016] border-t border-[#1D2230] flex items-center justify-center">
              <button
                type="button"
                onClick={() => void loadMoreObjects()}
                disabled={isLoadingObjects}
                className="h-[28px] px-4 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[12px] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingObjects ? "animate-spin" : ""}`} />
                <span>Daha Fazla Yükle (ContinuationToken)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-0 bg-[#0A0B0F]/85 border-2 border-dashed border-[#3B82F6] z-30 flex flex-col items-center justify-center pointer-events-none">
          <HardDriveUpload className="w-10 h-10 text-[#3B82F6] mb-2" />
          <div className="text-[14px] font-medium text-[#EEF0F4]">
            Dosyaları S3 Kovasına Yüklemek İçin Bırakın
          </div>
          <div className="text-[12px] font-mono-num text-[#98A0B0] mt-1">
            s3://{activeBucket}/{currentPrefix}
          </div>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 250)),
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 224)),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-[216px] py-1 rounded-[7px] bg-[#141720] border border-[#2A3142] shadow-2xl text-[12px] animate-popover-in"
        >
          {!contextMenu.item.isFolder ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setInspectorTab("preview");
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[#98A0B0]" />
                <span>Önizle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu.item;
                  setContextMenu(null);
                  void handleDownloadSelected(target);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#98A0B0]" />
                <span>İndir</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  openEncryptionModal("download", contextMenu.item.key, []);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#98A0B0]" />
                <span>Şifreli İndir (CSE)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  openObjectInDuckDb(contextMenu.item);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <DatabaseZap className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>DuckDB&apos;de Sorgula</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void createPresignedUrlModal(contextMenu.item.key);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#98A0B0]" />
                <span>Presigned URL Oluştur</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                void navigatePrefix(contextMenu.item.key);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
            >
              <Folder className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>Klasöre Gir</span>
            </button>
          )}
          <div className="my-1 border-t border-[#1D2230]" />
          <button
            type="button"
            onClick={() => {
              void handleCopyUri(contextMenu.item);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#18253C] text-[#EEF0F4] flex items-center gap-2 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[#98A0B0]" />
            <span>S3 URI Kopyala</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingDeleteKeys([contextMenu.item.key]);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#221316] text-[#FCA5A5] flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Sil</span>
          </button>
        </div>
      )}
    </div>
  );
}
