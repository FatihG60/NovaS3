import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  ChevronDown,
  Database,
  Edit3,
  HardDrive,
  Plus,
  RefreshCw,
  Search,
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
  const sidebarWidth = useNovaStore((s) => s.sidebarWidth);
  const sidebarCollapsed = useNovaStore((s) => s.sidebarCollapsed);

  const setSidebarWidth = useNovaStore((s) => s.setSidebarWidth);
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

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);
  const [creatingBucket, setCreatingBucket] = useState(false);
  const [newBucketName, setNewBucketName] = useState("");
  const [confirmDeleteBucket, setConfirmDeleteBucket] = useState<string | null>(null);
  const [showBucketFilter, setShowBucketFilter] = useState(false);
  const [bucketFilter, setBucketFilter] = useState("");

  const accountMenuRef = useRef<HTMLDivElement>(null);
  const dragStartX = useRef(0);
  const dragStartW = useRef(sidebarWidth);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
        setConfirmDeleteAccountId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccountMenuOpen(false);
        setConfirmDeleteAccountId(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [accountMenuOpen]);

  const filteredBuckets = useMemo(() => {
    const q = bucketFilter.trim().toLowerCase();
    if (!q) return buckets;
    return buckets.filter((b) => b.name.toLowerCase().includes(q));
  }, [buckets, bucketFilter]);

  if (sidebarCollapsed) return null;

  const handleResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStartX.current = e.clientX;
    dragStartW.current = sidebarWidth;
    document.body.classList.add("resizing-col");

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - dragStartX.current;
      setSidebarWidth(dragStartW.current + delta);
    };

    const cleanup = () => {
      document.body.classList.remove("resizing-col");
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", cleanup);
  };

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
    <aside
      style={{ width: `${sidebarWidth}px` }}
      className="relative shrink-0 bg-[#0E1016] border-r border-[#1D2230] flex flex-col h-full select-none"
    >
      {/* Account Switcher Popover */}
      <div className="p-2.5 border-b border-[#1D2230] relative z-30" ref={accountMenuRef}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#848D9F]">
            Hesap Bağlantısı
          </span>
          <button
            type="button"
            title="Yeni Hesap Ekle"
            onClick={() => openAccountModal(null)}
            className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen((o) => !o);
              setConfirmDeleteAccountId(null);
            }}
            className="w-full px-2.5 py-1.5 rounded-[6px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  activeAccount
                    ? minioTelemetry?.online
                      ? "bg-[#22C55E]"
                      : "bg-[#3B82F6]"
                    : "bg-[#848D9F]"
                }`}
              />
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[#EEF0F4] truncate">
                  {activeAccount ? activeAccount.name : "Hesap Seçin"}
                </div>
                {activeAccount && (
                  <div className="text-[10.5px] text-[#98A0B0] truncate flex items-center gap-1.5">
                    <span>{getProviderLabel(activeAccount.provider)}</span>
                    <span className="text-[#848D9F]">·</span>
                    <span className="font-mono-num text-[#848D9F]">{activeAccount.region}</span>
                  </div>
                )}
              </div>
            </div>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#98A0B0] shrink-0 transition-transform duration-150 ${
                accountMenuOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {accountMenuOpen && (
            <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-40 rounded-[7px] bg-[#141720] border border-[#2A3142] shadow-2xl overflow-hidden animate-popover-in">
              <div className="max-h-[240px] overflow-y-auto p-1 space-y-0.5">
                {accounts.map((acc) => {
                  const isActive = acc.id === activeAccountId;
                  const isConfirming = confirmDeleteAccountId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setConfirmDeleteAccountId(null);
                        void selectAccount(acc.id);
                      }}
                      className={`group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-[5px] cursor-pointer transition-colors ${
                        isActive
                          ? "bg-[#18253C] text-[#EEF0F4]"
                          : "text-[#98A0B0] hover:bg-[#1A1F2B] hover:text-[#EEF0F4]"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Check
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? "text-[#3B82F6] opacity-100" : "opacity-0"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium truncate">{acc.name}</div>
                          <div className="text-[10.5px] text-[#848D9F] truncate">
                            {getProviderLabel(acc.provider)} · {acc.region}
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              title="Hesabı Kalıcı Sil"
                              onClick={() => {
                                setConfirmDeleteAccountId(null);
                                void deleteAccountItem(acc.id);
                              }}
                              className="w-5 h-5 rounded bg-[#DC2626] text-white flex items-center justify-center cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="Vazgeç"
                              onClick={() => setConfirmDeleteAccountId(null)}
                              className="w-5 h-5 rounded bg-[#1D2230] text-[#EEF0F4] flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              title="Düzenle"
                              onClick={() => {
                                setAccountMenuOpen(false);
                                openAccountModal(acc);
                              }}
                              className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#222838] transition-opacity cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            {accounts.length > 1 && (
                              <button
                                type="button"
                                title="Sil"
                                onClick={() => setConfirmDeleteAccountId(acc.id)}
                                className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#FCA5A5] hover:bg-[#2A1619] transition-opacity cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-1 border-t border-[#1D2230] bg-[#0E1016]">
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    openAccountModal(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-[5px] text-[11.5px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#3B82F6]" />
                  <span>Yeni S3 Hesabı Ekle</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Buckets & Bookmarks Scrollable Region */}
      <div className="flex-1 overflow-y-auto py-2.5">
        {/* Buckets Header */}
        <div className="px-3 py-1 flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#848D9F]">
            Kovalar ({buckets.length})
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="Kovaları Filtrele"
              onClick={() => {
                setShowBucketFilter((v) => !v);
                if (showBucketFilter) setBucketFilter("");
              }}
              className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors cursor-pointer ${
                showBucketFilter || bucketFilter
                  ? "text-[#EEF0F4] bg-[#1A1F2B]"
                  : "text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B]"
              }`}
            >
              <Search className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="Kovaları Yenile"
              onClick={() => void refreshBuckets()}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBuckets ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              title="Yeni Kova Oluştur"
              onClick={() => setCreatingBucket((v) => !v)}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Inline Bucket Filter */}
        {(showBucketFilter || bucketFilter) && (
          <div className="mx-2.5 mb-2 relative">
            <Search className="w-3 h-3 text-[#848D9F] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={bucketFilter}
              onChange={(e) => setBucketFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setBucketFilter("");
                  setShowBucketFilter(false);
                }
              }}
              placeholder="Kova ara..."
              autoFocus
              className="w-full h-7 pl-6 pr-6 rounded-[5px] bg-[#0A0B0F] border border-[#2A3142] text-[11.5px] text-[#EEF0F4] placeholder:text-[#848D9F]"
            />
            {bucketFilter && (
              <button
                type="button"
                onClick={() => setBucketFilter("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Inline New Bucket Prompt */}
        {creatingBucket && (
          <div className="mx-2.5 mb-2 p-1.5 rounded-[6px] bg-[#141720] border border-[#2A3142] flex items-center gap-1">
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
              className="flex-1 min-w-0 h-6 px-1.5 bg-[#0A0B0F] border border-[#1D2230] rounded-[4px] text-[12px] font-mono-num text-[#EEF0F4] placeholder:text-[#848D9F]"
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
              className="w-6 h-6 rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Buckets List */}
        <div className="space-y-0.5 mt-0.5">
          {isLoadingBuckets && buckets.length === 0 ? (
            <div className="px-2.5 space-y-1.5 py-1">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-[6px] skeleton-shimmer" />
              ))}
            </div>
          ) : (
            filteredBuckets.map((bucket) => {
              const isSelected = bucket.name === activeBucket;
              const isConfirming = confirmDeleteBucket === bucket.name;
              return (
                <div
                  key={bucket.name}
                  onClick={() => void selectBucket(bucket.name, "")}
                  className={`group relative mx-2 px-2.5 py-1.5 rounded-[6px] flex items-center justify-between cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-[#18253C] text-[#EEF0F4] ring-1 ring-[#3B82F6]/30"
                      : "text-[#98A0B0] hover:bg-[#1A1F2B] hover:text-[#EEF0F4]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Database
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? "text-[#3B82F6]" : "text-[#848D9F] group-hover:text-[#98A0B0]"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12.5px] font-medium truncate">{bucket.name}</span>
                        {bucket.isExternal && (
                          <span className="text-[9.5px] px-1 py-px rounded bg-[#141720] border border-[#2A3142] text-[#98A0B0]">
                            EXT
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-[10.5px] font-mono-num flex items-center gap-1.5 ${
                          isSelected ? "text-[#98A0B0]" : "text-[#848D9F]"
                        }`}
                      >
                        <span>{bucket.objectCount} nesne</span>
                        <span>·</span>
                        <span>{formatBytes(bucket.totalSize)}</span>
                      </div>
                    </div>
                  </div>

                  {isConfirming ? (
                    <div
                      className="flex items-center gap-0.5 shrink-0"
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
                        className="w-5 h-5 rounded bg-[#1D2230] text-[#EEF0F4] flex items-center justify-center cursor-pointer"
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
                      className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#FCA5A5] hover:bg-[#2A1619] transition-opacity cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
          {!isLoadingBuckets && filteredBuckets.length === 0 && (
            <div className="px-3 py-3 text-[11.5px] text-[#848D9F]">
              {bucketFilter ? "Filtreyle eşleşen kova yok." : "Bu hesapta kova bulunamadı."}
            </div>
          )}
        </div>

        {/* Bookmarks Section */}
        <div className="mt-4 pt-3 border-t border-[#1D2230]">
          <div className="px-3 py-1 flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#848D9F]">
              Yer İmleri ({bookmarks.length})
            </span>
            <button
              type="button"
              title="Mevcut Konumu Yer İmlerine Ekle"
              onClick={() => void addBookmarkForCurrentPath()}
              disabled={!activeBucket}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5 mt-0.5">
            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                onClick={() => void jumpToBookmark(bm)}
                className="group mx-2 px-2.5 py-1.5 rounded-[6px] flex items-center justify-between text-[#98A0B0] hover:bg-[#1A1F2B] hover:text-[#EEF0F4] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Bookmark className="w-3.5 h-3.5 shrink-0 text-[#848D9F] group-hover:text-[#3B82F6]" />
                  <div className="min-w-0">
                    <div className="text-[12px] truncate">{bm.title}</div>
                    <div className="text-[10.5px] font-mono-num text-[#848D9F] truncate">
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
                  className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#FCA5A5] hover:bg-[#2A1619] transition-opacity cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            {bookmarks.length === 0 && (
              <div className="px-3 py-2 text-[11px] text-[#848D9F]">
                Mevcut konumu sabitlemek için + tıklayın.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MinIO Live Status Footer */}
      <div className="p-2.5 border-t border-[#1D2230] bg-[#0C0E14]">
        <div className="flex items-center justify-between mb-1.5 gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                minioTelemetry?.online ? "bg-[#22C55E]" : "bg-[#848D9F]"
              }`}
            />
            <Server className="w-3.5 h-3.5 text-[#98A0B0] shrink-0" />
            <span className="text-[11.5px] font-medium text-[#EEF0F4] truncate">
              {minioTelemetry?.online ? "Yerel MinIO" : minioTelemetry?.engineName ?? "S3 Uç Nokta"}
            </span>
          </div>
          {minioTelemetry && (
            <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-[#141720] border border-[#1D2230] text-[#98A0B0] shrink-0">
              EC:{minioTelemetry.standardScParity} · {minioTelemetry.erasureSetDriveCount}D
            </span>
          )}
        </div>

        {minioTelemetry && (
          <div className="space-y-1">
            <div className="w-full h-1 rounded-full bg-[#1D2230] overflow-hidden">
              <div
                className="h-full bg-[#3B82F6] transition-all duration-200"
                style={{ width: `${usedPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10.5px] font-mono-num text-[#98A0B0]">
              <span className="flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-[#848D9F]" />
                {formatBytes(minioTelemetry.freeDiskSpaceBytes)} boş
              </span>
              <span className="text-[#848D9F]">{minioTelemetry.numGoroutines} goroutine</span>
            </div>
          </div>
        )}
      </div>

      {/* Right-Edge Column Resize Handle */}
      <div
        onMouseDown={handleResizeStart}
        title="Kenar Çubuğunu Yeniden Boyutlandır"
        className="absolute top-0 right-0 bottom-0 w-[4px] translate-x-1/2 z-20 cursor-col-resize bg-transparent hover:bg-[#3B82F6]/60 transition-colors"
      />
    </aside>
  );
}
