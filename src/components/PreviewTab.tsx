import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Binary,
  Code2,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Save,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { CodeEditor } from "./CodeEditor";
import { formatBytes } from "./format";

export function PreviewTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const previewResult = useNovaStore((s) => s.previewResult);
  const isLoadingPreview = useNovaStore((s) => s.isLoadingPreview);
  const saveTextToS3 = useNovaStore((s) => s.saveTextToS3);
  const openEncryptionModal = useNovaStore((s) => s.openEncryptionModal);
  const pushToast = useNovaStore((s) => s.pushToast);

  const [viewMode, setViewMode] = useState<"primary" | "editor" | "hex">("primary");
  const [editedText, setEditedText] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [imageZoom, setImageZoom] = useState(100);
  const [tableFilter, setTableFilter] = useState("");

  const tableParentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!previewResult) return;
    setEditedText(previewResult.textContent || "");
    setIsDirty(false);
    setImageZoom(100);
    setTableFilter("");
    setViewMode(previewResult.kind === "Binary" ? "hex" : "primary");
  }, [previewResult]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        const state = useNovaStore.getState();
        const anyModalOpen =
          state.accountModal.open ||
          state.encryptionModal.open ||
          state.analyticsModalOpen ||
          state.presignedModal.open ||
          state.commandPaletteOpen;
        if (anyModalOpen) return;

        if (previewResult?.isEditableText && selectedObject && !selectedObject.isFolder) {
          e.preventDefault();
          if (isDirty) {
            void saveTextToS3(selectedObject.key, editedText, selectedObject.contentType).then(
              (ok) => {
                if (ok) setIsDirty(false);
              },
            );
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewResult, isDirty, selectedObject, editedText, saveTextToS3]);

  const rows = previewResult?.rows ?? [];
  const columns = previewResult?.columns ?? [];

  const filteredRows = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(q)));
  }, [rows, tableFilter]);

  const rowVirtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => tableParentRef.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <Eye className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">Önizlemek için yukarıdaki listeden bir dosya seçin.</span>
      </div>
    );
  }

  if (isLoadingPreview) {
    return (
      <div className="h-full flex flex-col bg-[#0A0B0F] p-3 space-y-2.5">
        <div className="h-7 w-72 rounded-[5px] skeleton-shimmer" />
        <div className="flex-1 rounded-[6px] skeleton-shimmer opacity-70" />
      </div>
    );
  }

  if (!previewResult) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#848D9F]">
        Önizleme verisi bulunamadı.
      </div>
    );
  }

  const handleSave = async () => {
    const ok = await saveTextToS3(selectedObject.key, editedText, selectedObject.contentType);
    if (ok) setIsDirty(false);
  };

  const handleCopyCell = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast(`Hücre kopyalandı: ${value.slice(0, 60)}`, "success");
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      {/* Preview Sub-Header */}
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-medium text-[#EEF0F4] truncate">
            {previewResult.title}
          </span>
          <span className="text-[11px] font-mono-num text-[#98A0B0] truncate">
            {previewResult.subtitle}
          </span>
          <span className="text-[10.5px] font-mono-num px-1.5 py-0.5 rounded bg-[#141720] border border-[#1D2230] text-[#98A0B0]">
            {formatBytes(previewResult.byteLength)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {previewResult.kind === "Table" && (
            <>
              <div className="relative w-36 mr-1 hidden sm:block">
                <Search className="w-3 h-3 text-[#848D9F] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setTableFilter("");
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Satırlarda ara..."
                  className="w-full h-6 pl-6 pr-5 rounded-[4px] bg-[#0A0B0F] border border-[#2A3142] text-[11px] text-[#EEF0F4] placeholder:text-[#848D9F]"
                />
                {tableFilter && (
                  <button
                    type="button"
                    onClick={() => setTableFilter("")}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setViewMode("primary")}
                className={`h-6 px-2 rounded-[4px] border text-[11px] flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "primary"
                    ? "bg-[#18253C] text-[#EEF0F4] border-[#3B82F6]/40"
                    : "border-transparent text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B]"
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Tablo</span>
              </button>
            </>
          )}

          {(previewResult.isEditableText || previewResult.kind === "Text") && (
            <button
              type="button"
              onClick={() => setViewMode(previewResult.kind === "Text" ? "primary" : "editor")}
              className={`h-6 px-2 rounded-[4px] border text-[11px] flex items-center gap-1 cursor-pointer transition-colors ${
                (previewResult.kind === "Text" && viewMode === "primary") || viewMode === "editor"
                  ? "bg-[#18253C] text-[#EEF0F4] border-[#3B82F6]/40"
                  : "border-transparent text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B]"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Editör</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setViewMode("hex")}
            className={`h-6 px-2 rounded-[4px] border text-[11px] flex items-center gap-1 cursor-pointer transition-colors ${
              viewMode === "hex"
                ? "bg-[#18253C] text-[#EEF0F4] border-[#3B82F6]/40"
                : "border-transparent text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B]"
            }`}
          >
            <Binary className="w-3.5 h-3.5" />
            <span>16-Byte Hex</span>
          </button>

          {previewResult.isEditableText && (
            <div className="flex items-center gap-1.5 ml-1">
              {isDirty && (
                <span className="inline-flex items-center gap-1 text-[10.5px] text-[#FCD34D] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FCD34D]" />
                  <span>Kaydedilmedi</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!isDirty}
                title="S3'e Kaydet (Ctrl+S)"
                className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-35 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Save className="w-3 h-3" />
                <span>S3&apos;e Kaydet</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Schema / Crypto Summary Bar */}
      {previewResult.schemaSummary && (
        <div className="px-3 py-1 border-b border-[#1D2230] bg-[#0C0E14] text-[11px] font-mono-num text-[#98A0B0] truncate shrink-0">
          {previewResult.schemaSummary}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {viewMode === "hex" ? (
          <pre className="h-full w-full overflow-auto p-3 m-0 text-[11.5px] font-mono-num text-[#98A0B0] leading-5 bg-[#0A0B0F]">
            {previewResult.hexDumpContent || "Hex verisi yok."}
          </pre>
        ) : (previewResult.kind === "Text" && viewMode === "primary") || viewMode === "editor" ? (
          <CodeEditor
            value={editedText}
            language={previewResult.language || "plaintext"}
            readOnly={!previewResult.isEditableText}
            onChange={(val) => {
              setEditedText(val);
              setIsDirty(true);
            }}
          />
        ) : previewResult.kind === "Table" ? (
          <div className="h-full flex flex-col">
            <div className="flex-1 overflow-auto" ref={tableParentRef}>
              <div className="min-w-max">
                {/* Table Header */}
                <div
                  className="sticky top-0 z-10 bg-[#0E1016] border-b border-[#1D2230] grid text-[11px] font-medium text-[#98A0B0]"
                  style={{
                    gridTemplateColumns: `48px repeat(${columns.length}, minmax(130px, 1fr))`,
                  }}
                >
                  <div className="px-2 py-1.5 border-r border-[#1D2230] font-mono-num text-[#848D9F] text-right">
                    #
                  </div>
                  {columns.map((col, idx) => (
                    <div
                      key={`${col}-${idx}`}
                      className="px-2.5 py-1.5 border-r border-[#1D2230] flex items-center justify-between gap-2 truncate"
                    >
                      <span className="truncate text-[#EEF0F4]">{col}</span>
                      <span className="text-[10px] font-mono-num text-[#848D9F]">
                        {previewResult.columnTypes[idx] ?? ""}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Virtualized Rows */}
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    position: "relative",
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = filteredRows[vRow.index];
                    return (
                      <div
                        key={vRow.index}
                        style={{
                          position: "absolute",
                          top: 0,
                          left: 0,
                          width: "100%",
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                          gridTemplateColumns: `48px repeat(${columns.length}, minmax(130px, 1fr))`,
                        }}
                        className={`grid border-b border-[#151822] hover:bg-[#171B26] text-[12px] font-mono-num ${
                          vRow.index % 2 === 1 ? "bg-[#0D0F15]" : ""
                        }`}
                      >
                        <div className="px-2 flex items-center justify-end border-r border-[#151822] text-[11px] text-[#848D9F]">
                          {vRow.index + 1}
                        </div>
                        {row.map((cell, cIdx) => (
                          <div
                            key={cIdx}
                            onClick={() => void handleCopyCell(cell)}
                            title={`${cell} (Kopyalamak için tıkla)`}
                            className="px-2.5 flex items-center border-r border-[#151822] text-[#EEF0F4] truncate cursor-pointer hover:bg-[#1D2230]/50"
                          >
                            {cell}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="h-[24px] shrink-0 px-3 bg-[#0E1016] border-t border-[#1D2230] flex items-center justify-between text-[11px] font-mono-num text-[#98A0B0]">
              <span>
                Gösterilen: {filteredRows.length}
                {tableFilter ? ` / ${rows.length}` : ""} satır
              </span>
              <span>
                Tahmini Toplam Satır: {previewResult.totalRowEstimate.toLocaleString("tr-TR")}
              </span>
            </div>
          </div>
        ) : previewResult.kind === "Image" && previewResult.imageDataUrl ? (
          <div className="h-full flex flex-col">
            <div className="h-8 px-3 border-b border-[#1D2230] bg-[#0D0F15] flex items-center justify-end gap-1 shrink-0">
              <button
                type="button"
                title="Uzaklaştır"
                onClick={() => setImageZoom((z) => Math.max(25, z - 25))}
                className="w-6 h-6 rounded hover:bg-[#1A1F2B] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="100% Sıfırla"
                onClick={() => setImageZoom(100)}
                className="h-6 px-1.5 rounded hover:bg-[#1A1F2B] text-[11px] font-mono-num text-[#98A0B0] hover:text-[#EEF0F4] min-w-[44px] text-center cursor-pointer"
              >
                {imageZoom}%
              </button>
              <button
                type="button"
                title="Yakınlaştır"
                onClick={() => setImageZoom((z) => Math.min(300, z + 25))}
                className="w-6 h-6 rounded hover:bg-[#1A1F2B] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto flex items-center justify-center p-4 checkerboard-bg">
              <img
                src={previewResult.imageDataUrl}
                alt={previewResult.title}
                style={{ transform: `scale(${imageZoom / 100})`, transformOrigin: "center" }}
                className="max-w-full max-h-full rounded border border-[#2A3142] shadow-lg transition-transform duration-150"
              />
            </div>
          </div>
        ) : previewResult.kind === "Encrypted" ? (
          <div className="h-full flex items-center justify-center p-6">
            <div className="max-w-md w-full p-4 rounded-[7px] bg-[#0E1016] border border-[#2A3142] space-y-3">
              <div className="flex items-center gap-2 text-[#EEF0F4]">
                <Lock className="w-4 h-4 text-[#3B82F6]" />
                <span className="text-[13px] font-medium">{previewResult.subtitle}</span>
              </div>
              <p className="text-[12px] text-[#98A0B0] whitespace-pre-line">
                {previewResult.textContent}
              </p>
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openEncryptionModal("download", selectedObject.key, [])}
                  className="h-[28px] px-3 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Şifreyi Çöz ve İndir</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("hex")}
                  className="h-[28px] px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[#EEF0F4] text-[12px] cursor-pointer"
                >
                  Başlık Hex İncele
                </button>
              </div>
            </div>
          </div>
        ) : (
          <pre className="h-full w-full overflow-auto p-3 m-0 text-[11.5px] font-mono-num text-[#98A0B0] leading-5">
            {previewResult.hexDumpContent}
          </pre>
        )}
      </div>
    </div>
  );
}
