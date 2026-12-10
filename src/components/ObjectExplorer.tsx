import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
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
    return <Lock className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "parquet" || ext === "csv" || ext === "tsv") {
    return <FileSpreadsheet className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "json") {
    return <FileJson className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "sql" || ext === "rs" || ext === "ts" || ext === "tsx" || ext === "py" || ext === "xml") {
    return <FileCode className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "svg" || ext === "gif") {
    return <Image className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "zip" || ext === "gz" || ext === "tar" || ext === "zst") {
    return <FileArchive className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  if (ext === "md" || ext === "txt" || ext === "log") {
    return <FileText className="w-4 h-4 text-[#9499A6] shrink-0" />;
  }
  return <File className="w-4 h-4 text-[#7A8090] shrink-0" />;
}

function getTypeLabel(obj: S3ObjectItem): string {
  if (obj.isFolder) return "Klasör";
  const ext = getFileExtension(obj.name);
  return ext ? ext.toUpperCase() : "DOSYA";
}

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

  const scrollParentRef = useRef<HTMLDivElement>(null);

  const filteredObjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return objects;
    return objects.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        o.key.toLowerCase().includes(q) ||
        o.storageClass.toLowerCase().includes(q),
    );
  }, [objects, searchQuery]);

  const rowVirtualizer = useVirtualizer({
    count: filteredObjects.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 32,
    overscan: 14,
  });

  const prefixParts = useMemo(
    () => currentPrefix.split("/").filter(Boolean),
    [currentPrefix],
  );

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
    const isEnc = target.name.endsWith(".enc") || target.encryption === "NS3G" || target.encryption === "NS3E";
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

  const hasFileSelected = Boolean(selectedObject && !selectedObject.isFolder);

  return (
    <div
      className="flex-1 min-h-0 flex flex-col bg-[#0A0B0E] relative"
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
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0D0F14] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0 text-[12px] overflow-x-auto">
          <button
            type="button"
            onClick={() => void navigatePrefix("")}
            disabled={!activeBucket}
            className="font-mono-num text-[#ECEEF2] hover:text-[#3B82F6] font-medium px-1.5 py-0.5 rounded hover:bg-[#161923] transition-colors shrink-0 cursor-pointer"
          >
            s3://{activeBucket || "..."}
          </button>

          {prefixParts.map((part, idx) => {
            const targetPrefix = prefixParts.slice(0, idx + 1).join("/") + "/";
            return (
              <div key={targetPrefix} className="flex items-center gap-1 shrink-0">
                <ChevronRight className="w-3.5 h-3.5 text-[#555B69]" />
                <button
                  type="button"
                  onClick={() => void navigatePrefix(targetPrefix)}
                  className="font-mono-num text-[#9499A6] hover:text-[#ECEEF2] px-1.5 py-0.5 rounded hover:bg-[#161923] transition-colors cursor-pointer"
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
            className="h-6 px-2 rounded-[4px] text-[11px] text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] flex items-center gap-1 cursor-pointer"
          >
            <Copy className="w-3 h-3" />
            <span className="hidden sm:inline">URI</span>
          </button>
          <button
            type="button"
            title="Yer İmlerine Ekle"
            onClick={() => void addBookmarkForCurrentPath()}
            disabled={!activeBucket}
            className="h-6 px-2 rounded-[4px] text-[11px] text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] flex items-center gap-1 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Listeyi Yenile"
            onClick={() => void refreshObjects()}
            disabled={!activeBucket}
            className="h-6 w-6 rounded-[4px] text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingObjects ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="px-3 py-2 border-b border-[#1C202B] bg-[#0F1117] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Primary CTA */}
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
            className="h-[28px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] disabled:opacity-40 text-[#ECEEF2] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-[#7A8090]" />
            <span>AES-256-GCM Yükle</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadSelected()}
            disabled={!hasFileSelected}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] disabled:opacity-40 text-[#ECEEF2] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#7A8090]" />
            <span>İndir</span>
          </button>

          <button
            type="button"
            onClick={() => setCreatingFolder((v) => !v)}
            disabled={!activeBucket}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] disabled:opacity-40 text-[#ECEEF2] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#7A8090]" />
            <span>Yeni Klasör</span>
          </button>

          <button
            type="button"
            onClick={() => selectedObject && openObjectInDuckDb(selectedObject)}
            disabled={!hasFileSelected}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] disabled:opacity-40 text-[#ECEEF2] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <DatabaseZap className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span>DuckDB&apos;de Sorgula</span>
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
            className="h-[28px] px-2 rounded-[5px] bg-[#13161F] border border-[#262B38] disabled:opacity-40 text-[11.5px] font-mono-num text-[#9499A6] focus:border-[#3B82F6] outline-none cursor-pointer"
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
            className="h-[28px] px-2 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] disabled:opacity-40 text-[#9499A6] hover:text-[#ECEEF2] text-[12px] flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => selectedKeys.length > 0 && void deleteObjects(selectedKeys)}
            disabled={selectedKeys.length === 0}
            className="h-[28px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#2A1619] border border-[#262B38] hover:border-[#7F1D1D] disabled:opacity-40 text-[#9499A6] hover:text-[#FCA5A5] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Sil</span>
          </button>
        </div>

        {/* Search Input */}
        <div className="relative w-[220px]">
          <Search className="w-3.5 h-3.5 text-[#7A8090] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Prefix veya nesne ara..."
            className="w-full h-[28px] pl-8 pr-7 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] text-[12px] text-[#ECEEF2] placeholder:text-[#555B69] focus:border-[#3B82F6] outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7A8090] hover:text-[#ECEEF2] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Inline New Folder Bar */}
      {creatingFolder && (
        <div className="px-3 py-1.5 bg-[#13161F] border-b border-[#1C202B] flex items-center gap-2 shrink-0">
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
            className="w-64 h-6 px-2 bg-[#0A0B0E] border border-[#262B38] rounded-[4px] text-[12px] text-[#ECEEF2] placeholder:text-[#555B69]"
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
            className="h-6 px-2 rounded-[4px] text-[#7A8090] hover:text-[#ECEEF2] text-[11.5px] cursor-pointer"
          >
            Vazgeç
          </button>
        </div>
      )}

      {/* Virtualized Table Header */}
      <div className="h-[28px] shrink-0 bg-[#0D0F14] border-b border-[#1C202B] grid grid-cols-[minmax(220px,1fr)_72px_96px_118px_92px_156px] items-center px-3 text-[11px] font-medium uppercase tracking-wider text-[#7A8090]">
        <div>Nesne Adı</div>
        <div>Tür</div>
        <div className="text-right pr-3">Boyut</div>
        <div>Storage Class</div>
        <div>Şifreleme</div>
        <div className="text-right">Son Değişiklik</div>
      </div>

      {/* Virtualized Rows Container */}
      <div ref={scrollParentRef} className="flex-1 overflow-y-auto relative">
        {filteredObjects.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-[#555B69] py-12">
            <File className="w-8 h-8 mb-2 opacity-40" />
            <span className="text-[12.5px]">
              {isLoadingObjects
                ? "Nesneler yükleniyor..."
                : activeBucket
                  ? "Bu konumda nesne bulunamadı."
                  : "Başlamak için soldan bir kova seçin."}
            </span>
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
              const item = filteredObjects[vRow.index];
              const isSelected = selectedKeys.includes(item.key);
              return (
                <div
                  key={item.key}
                  onClick={(e) => void selectObject(item, e.ctrlKey || e.metaKey)}
                  onDoubleClick={() => {
                    if (item.isFolder) {
                      void navigatePrefix(item.key);
                    } else {
                      setInspectorTab("preview");
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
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
                  className={`grid grid-cols-[minmax(220px,1fr)_72px_96px_118px_92px_156px] items-center px-3 border-b border-[#161821] border-l-2 cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-[#192338] border-l-[#3B82F6] text-[#ECEEF2]"
                      : "border-l-transparent hover:bg-[#161923] text-[#ECEEF2]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 pr-2">
                    {renderObjectIcon(item)}
                    <span className="truncate text-[12.5px]">{item.name}</span>
                  </div>
                  <div className="text-[11px] font-mono-num text-[#7A8090]">
                    {getTypeLabel(item)}
                  </div>
                  <div className="text-right pr-3 text-[11.5px] font-mono-num text-[#9499A6]">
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
                      <span className="text-[11px] text-[#555B69]">-</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono-num text-[#7A8090]">
                    {item.encryption && item.encryption !== "-" ? (
                      <span className="inline-flex items-center gap-1 text-[#9499A6]">
                        <Lock className="w-3 h-3 text-[#3B82F6]" />
                        {item.encryption}
                      </span>
                    ) : (
                      "-"
                    )}
                  </div>
                  <div className="text-right text-[11.5px] font-mono-num text-[#7A8090]">
                    {formatDateShort(item.lastModified)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ContinuationToken Pagination Banner */}
        {isTruncated && (
          <div className="p-2.5 bg-[#0F1117] border-t border-[#1C202B] flex items-center justify-center">
            <button
              type="button"
              onClick={() => void loadMoreObjects()}
              disabled={isLoadingObjects}
              className="h-[28px] px-4 rounded-[5px] bg-[#13161F] hover:bg-[#191D28] border border-[#262B38] text-[12px] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingObjects ? "animate-spin" : ""}`} />
              <span>Daha Fazla Yükle (ContinuationToken)</span>
            </button>
          </div>
        )}
      </div>

      {/* Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-0 bg-[#0A0B0E]/85 border-2 border-dashed border-[#3B82F6] z-30 flex flex-col items-center justify-center pointer-events-none">
          <HardDriveUpload className="w-10 h-10 text-[#3B82F6] mb-2" />
          <div className="text-[14px] font-medium text-[#ECEEF2]">
            Dosyaları S3 Kovasına Yüklemek İçin Bırakın
          </div>
          <div className="text-[12px] font-mono-num text-[#7A8090] mt-1">
            s3://{activeBucket}/{currentPrefix}
          </div>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{
            top: Math.min(contextMenu.y, window.innerHeight - 250),
            left: Math.min(contextMenu.x, window.innerWidth - 220),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-[210px] py-1 rounded-[6px] bg-[#13161F] border border-[#262B38] shadow-2xl text-[12px]"
        >
          {!contextMenu.item.isFolder ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setInspectorTab("preview");
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[#7A8090]" />
                <span>Önizle</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu.item;
                  setContextMenu(null);
                  void handleDownloadSelected(target);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#7A8090]" />
                <span>İndir</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  openEncryptionModal("download", contextMenu.item.key, []);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#7A8090]" />
                <span>Şifreli İndir (CSE)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  openObjectInDuckDb(contextMenu.item);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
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
                className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#7A8090]" />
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
              className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
            >
              <Folder className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>Klasöre Gir</span>
            </button>
          )}
          <div className="my-1 border-t border-[#1C202B]" />
          <button
            type="button"
            onClick={() => {
              void handleCopyUri(contextMenu.item);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#192338] text-[#ECEEF2] flex items-center gap-2 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[#7A8090]" />
            <span>S3 URI Kopyala</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void deleteObjects([contextMenu.item.key]);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-[#2A1619] text-[#FCA5A5] flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Sil</span>
          </button>
        </div>
      )}
    </div>
  );
}
