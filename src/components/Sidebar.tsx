import { useState } from "react";
import {
  Bookmark,
  Check,
  Database,
  Edit3,
  HardDrive,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes, getProviderLabel } from "./format";

export function Sidebar() {
  const accounts = useNovaStore((s) => s.accounts);
  const activeAccountId = useNovaStore((s) => s.activeAccountId);
  const buckets = useNovaStore((s) => s.buckets);
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const bookmarks = useNovaStore((s) => s.bookmarks);
  const minioTelemetry = useNovaStore((s) => s.minioTelemetry);
  const isLoadingBuckets = useNovaStore((s) => s.isLoadingBuckets);

  const selectAccount = useNovaStore((s) => s.selectAccount);
  const openAccountModal = useNovaStore((s) => s.openAccountModal);
  const deleteAccountItem = useNovaStore((s) => s.deleteAccountItem);
  const selectBucket = useNovaStore((s) => s.selectBucket);
  const createBucketItem = useNovaStore((s) => s.createBucketItem);
  const deleteBucketItem = useNovaStore((s) => s.deleteBucketItem);
  const refreshBuckets = useNovaStore((s) => s.refreshBuckets);
  const addBookmarkForCurrentPath = useNovaStore((s) => s.addBookmarkForCurrentPath);
  const removeBookmark = useNovaStore((s) => s.removeBookmark);
  const jumpToBookmark = useNovaStore((s) => s.jumpToBookmark);

  const [creatingBucket, setCreatingBucket] = useState(false);
  const [newBucketName, setNewBucketName] = useState("");
  const [confirmDeleteBucket, setConfirmDeleteBucket] = useState<string | null>(null);

  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;

  const handleCreateBucket = async () => {
    const clean = newBucketName.trim().toLowerCase();
    if (!clean) return;
    await createBucketItem(clean);
    setNewBucketName("");
    setCreatingBucket(false);
  };

  const usedPct =
    minioTelemetry && minioTelemetry.totalDiskSpaceBytes > 0
      ? Math.min(
          100,
          Math.round(
            (minioTelemetry.usedDiskSpaceBytes / minioTelemetry.totalDiskSpaceBytes) * 100,
          ),
        )
      : 0;

  return (
    <aside className="w-[252px] shrink-0 bg-[#0F1117] border-r border-[#1C202B] flex flex-col h-full select-none">
      {/* Account Selector */}
      <div className="p-2.5 border-b border-[#1C202B] space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#7A8090]">
            Hesap Bağlantısı
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="Yeni Hesap Ekle"
              onClick={() => openAccountModal(null)}
              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {activeAccount && (
              <>
                <button
                  type="button"
                  title="Hesabı Düzenle"
                  onClick={() => openAccountModal(activeAccount)}
                  className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                {accounts.length > 1 && (
                  <button
                    type="button"
                    title="Hesabı Sil"
                    onClick={() => void deleteAccountItem(activeAccount.id)}
                    className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#F87171] hover:bg-[#161923] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <select
          value={activeAccountId}
          onChange={(e) => void selectAccount(e.target.value)}
          className="w-full h-[30px] px-2 rounded-[5px] bg-[#13161F] border border-[#262B38] text-[12px] text-[#ECEEF2] focus:border-[#3B82F6] outline-none cursor-pointer"
        >
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id} className="bg-[#13161F] text-[#ECEEF2]">
              {acc.name}
            </option>
          ))}
        </select>

        {activeAccount && (
          <div className="flex items-center justify-between text-[11px] text-[#7A8090] px-0.5">
            <span className="truncate">{getProviderLabel(activeAccount.provider)}</span>
            <span className="font-mono-num text-[#555B69]">{activeAccount.region}</span>
          </div>
        )}
      </div>

      {/* Buckets & Bookmarks Scrollable Region */}
      <div className="flex-1 overflow-y-auto py-2">
        {/* Buckets Header */}
        <div className="px-3 py-1 flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#7A8090]">
            Kovalar ({buckets.length})
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="Kovaları Yenile"
              onClick={() => void refreshBuckets()}
              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBuckets ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              title="Yeni Kova Oluştur"
              onClick={() => setCreatingBucket((v) => !v)}
              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Inline New Bucket Prompt */}
        {creatingBucket && (
          <div className="mx-2.5 mb-2 p-1.5 rounded-[5px] bg-[#13161F] border border-[#262B38] flex items-center gap-1">
            <input
              type="text"
              value={newBucketName}
              onChange={(e) => setNewBucketName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateBucket();
                if (e.key === "Escape") setCreatingBucket(false);
              }}
              placeholder="kova-adi-2026"
              autoFocus
              className="flex-1 min-w-0 h-6 px-1.5 bg-[#0A0B0E] border border-[#1C202B] rounded-[4px] text-[12px] font-mono-num text-[#ECEEF2] placeholder:text-[#555B69]"
            />
            <button
              type="button"
              onClick={() => void handleCreateBucket()}
              className="w-6 h-6 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white flex items-center justify-center cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCreatingBucket(false)}
              className="w-6 h-6 rounded-[4px] text-[#7A8090] hover:text-[#ECEEF2] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Buckets List */}
        <div className="space-y-0.5">
          {buckets.map((bucket) => {
            const isSelected = bucket.name === activeBucket;
            const isConfirming = confirmDeleteBucket === bucket.name;
            return (
              <div
                key={bucket.name}
                onClick={() => void selectBucket(bucket.name, "")}
                className={`group relative flex items-center justify-between px-3 py-1.5 cursor-pointer transition-colors border-l-2 ${
                  isSelected
                    ? "bg-[#192338]/70 border-l-[#3B82F6] text-[#ECEEF2]"
                    : "border-l-transparent text-[#9499A6] hover:bg-[#161923] hover:text-[#ECEEF2]"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Database
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isSelected ? "text-[#3B82F6]" : "text-[#7A8090]"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12.5px] font-medium truncate">{bucket.name}</span>
                      {bucket.isExternal && (
                        <span className="text-[9.5px] px-1 py-0.2 rounded bg-[#13161F] border border-[#262B38] text-[#7A8090]">
                          EXT
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono-num text-[#7A8090] flex items-center gap-2">
                      <span>{bucket.objectCount} nesne</span>
                      <span>·</span>
                      <span>{formatBytes(bucket.totalSize)}</span>
                    </div>
                  </div>
                </div>

                {isConfirming ? (
                  <div
                    className="flex items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title="Silmeyi Onayla"
                      onClick={() => {
                        setConfirmDeleteBucket(null);
                        void deleteBucketItem(bucket.name);
                      }}
                      className="w-5 h-5 rounded bg-[#DC2626] text-white flex items-center justify-center cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Vazgeç"
                      onClick={() => setConfirmDeleteBucket(null)}
                      className="w-5 h-5 rounded bg-[#1C202B] text-[#ECEEF2] flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    title="Kovayı Sil"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteBucket(bucket.name);
                    }}
                    className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#7A8090] hover:text-[#F87171] hover:bg-[#1C202B] transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          {!isLoadingBuckets && buckets.length === 0 && (
            <div className="px-3 py-3 text-[11.5px] text-[#555B69]">
              Bu hesapta kova bulunamadı.
            </div>
          )}
        </div>

        {/* Bookmarks Section */}
        <div className="mt-4 pt-3 border-t border-[#1C202B]">
          <div className="px-3 py-1 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#7A8090]">
              Yer İmleri ({bookmarks.length})
            </span>
            <button
              type="button"
              title="Mevcut Konumu Yer İmlerine Ekle"
              onClick={() => void addBookmarkForCurrentPath()}
              disabled={!activeBucket}
              className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5 mt-0.5">
            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                onClick={() => void jumpToBookmark(bm)}
                className="group flex items-center justify-between px-3 py-1.5 text-[#9499A6] hover:bg-[#161923] hover:text-[#ECEEF2] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Bookmark className="w-3.5 h-3.5 shrink-0 text-[#7A8090]" />
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{bm.title}</div>
                    <div className="text-[10.5px] font-mono-num text-[#555B69] truncate">
                      {bm.bucketName}/{bm.prefix}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  title="Yer İmini Kaldır"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeBookmark(bm.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#7A8090] hover:text-[#F87171] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* MinIO Live Status Footer */}
      <div className="p-2.5 border-t border-[#1C202B] bg-[#0B0D12]">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                minioTelemetry?.online ? "bg-[#22C55E]" : "bg-[#555B69]"
              }`}
            />
            <Server className="w-3.5 h-3.5 text-[#7A8090]" />
            <span className="text-[11.5px] font-medium text-[#ECEEF2] truncate max-w-[115px]">
              {minioTelemetry?.online ? "Yerel MinIO" : minioTelemetry?.engineName ?? "S3 Uç Nokta"}
            </span>
          </div>
          {minioTelemetry && (
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-[#13161F] border border-[#1C202B] text-[#9499A6]">
              EC:{minioTelemetry.standardScParity} · {minioTelemetry.erasureSetDriveCount} Disk
            </span>
          )}
        </div>

        {minioTelemetry && (
          <div className="space-y-1">
            <div className="w-full h-1 rounded-full bg-[#1C202B] overflow-hidden">
              <div
                className="h-full bg-[#3B82F6] transition-all"
                style={{ width: `${usedPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10.5px] font-mono-num text-[#7A8090]">
              <span className="flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-[#555B69]" />
                {formatBytes(minioTelemetry.freeDiskSpaceBytes)} boş
              </span>
              <span>{minioTelemetry.numGoroutines} goroutine</span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
