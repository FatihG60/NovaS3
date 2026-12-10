import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Binary,
  Code2,
  Download,
  FileSpreadsheet,
  Lock,
  Save,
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

  const [viewMode, setViewMode] = useState<"primary" | "editor" | "hex">("primary");
  const [editedText, setEditedText] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [imageZoom, setImageZoom] = useState(100);

  const tableParentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!previewResult) return;
    setEditedText(previewResult.textContent || "");
    setIsDirty(false);
    setImageZoom(100);
    setViewMode(previewResult.kind === "Binary" ? "hex" : "primary");
  }, [previewResult]);

  const rows = previewResult?.rows ?? [];
  const columns = previewResult?.columns ?? [];

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableParentRef.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        Önizlemek için yukarıdaki listeden bir dosya seçin.
      </div>
    );
  }

  if (isLoadingPreview) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#7A8090]">
        Önizleme hazırlanıyor: {selectedObject.name}...
      </div>
    );
  }

  if (!previewResult) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        Önizleme verisi bulunamadı.
      </div>
    );
  }

  const handleSave = async () => {
    await saveTextToS3(selectedObject.key, editedText, selectedObject.contentType);
    setIsDirty(false);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      {/* Preview Sub-Header */}
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12px] font-medium text-[#ECEEF2] truncate">
            {previewResult.title}
          </span>
          <span className="text-[11px] font-mono-num text-[#7A8090] truncate">
            {previewResult.subtitle}
          </span>
          <span className="text-[10.5px] font-mono-num px-1.5 py-0.5 rounded bg-[#13161F] border border-[#1C202B] text-[#7A8090]">
            {formatBytes(previewResult.byteLength)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {previewResult.kind === "Table" && (
            <button
              type="button"
              onClick={() => setViewMode("primary")}
              className={`h-6 px-2 rounded-[4px] text-[11px] flex items-center gap-1 cursor-pointer ${
                viewMode === "primary"
                  ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                  : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Tablo</span>
            </button>
          )}

          {(previewResult.isEditableText || previewResult.kind === "Text") && (
            <button
              type="button"
              onClick={() => setViewMode(previewResult.kind === "Text" ? "primary" : "editor")}
              className={`h-6 px-2 rounded-[4px] text-[11px] flex items-center gap-1 cursor-pointer ${
                (previewResult.kind === "Text" && viewMode === "primary") || viewMode === "editor"
                  ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                  : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Editör</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setViewMode("hex")}
            className={`h-6 px-2 rounded-[4px] text-[11px] flex items-center gap-1 cursor-pointer ${
              viewMode === "hex"
                ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
            }`}
          >
            <Binary className="w-3.5 h-3.5" />
            <span>16-Byte Hex</span>
          </button>

          {previewResult.isEditableText && (
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!isDirty}
              className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-35 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer ml-1"
            >
              <Save className="w-3 h-3" />
              <span>S3&apos;e Kaydet</span>
            </button>
          )}
        </div>
      </div>

      {/* Schema / Crypto Summary Bar */}
      {previewResult.schemaSummary && (
        <div className="px-3 py-1 border-b border-[#1C202B] bg-[#0C0E13] text-[11px] font-mono-num text-[#7A8090] truncate shrink-0">
          {previewResult.schemaSummary}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {viewMode === "hex" ? (
          <pre className="h-full w-full overflow-auto p-3 m-0 text-[11.5px] font-mono-num text-[#9499A6] leading-5 bg-[#0A0B0E]">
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
                  className="sticky top-0 z-10 bg-[#0F1117] border-b border-[#1C202B] grid text-[11px] font-medium text-[#9499A6]"
                  style={{
                    gridTemplateColumns: `48px repeat(${columns.length}, minmax(130px, 1fr))`,
                  }}
                >
                  <div className="px-2 py-1.5 border-r border-[#1C202B] font-mono-num text-[#555B69] text-right">
                    #
                  </div>
                  {columns.map((col, idx) => (
                    <div
                      key={col}
                      className="px-2.5 py-1.5 border-r border-[#1C202B] flex items-center justify-between gap-2 truncate"
                    >
                      <span className="truncate text-[#ECEEF2]">{col}</span>
                      <span className="text-[10px] font-mono-num text-[#555B69]">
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
                    const row = rows[vRow.index];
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
                        className="grid border-b border-[#161821] hover:bg-[#161923] text-[12px] font-mono-num"
                      >
                        <div className="px-2 flex items-center justify-end border-r border-[#161821] text-[11px] text-[#555B69]">
                          {vRow.index + 1}
                        </div>
                        {row.map((cell, cIdx) => (
                          <div
                            key={cIdx}
                            className="px-2.5 flex items-center border-r border-[#161821] text-[#ECEEF2] truncate"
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
            <div className="h-[24px] shrink-0 px-3 bg-[#0F1117] border-t border-[#1C202B] flex items-center justify-between text-[11px] font-mono-num text-[#7A8090]">
              <span>Gösterilen: {rows.length} satır</span>
              <span>Tahmini Toplam Satır: {previewResult.totalRowEstimate.toLocaleString("tr-TR")}</span>
            </div>
          </div>
        ) : previewResult.kind === "Image" && previewResult.imageDataUrl ? (
          <div className="h-full flex flex-col">
            <div className="h-8 px-3 border-b border-[#1C202B] bg-[#0D0F14] flex items-center justify-end gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setImageZoom((z) => Math.max(25, z - 25))}
                className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#9499A6] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono-num text-[#9499A6] w-11 text-center">
                {imageZoom}%
              </span>
              <button
                type="button"
                onClick={() => setImageZoom((z) => Math.min(300, z + 25))}
                className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#9499A6] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-[#0A0B0E]">
              <img
                src={previewResult.imageDataUrl}
                alt={previewResult.title}
                style={{ transform: `scale(${imageZoom / 100})`, transformOrigin: "center" }}
                className="max-w-full max-h-full rounded border border-[#1C202B] transition-transform"
              />
            </div>
          </div>
        ) : previewResult.kind === "Encrypted" ? (
          <div className="h-full flex items-center justify-center p-6">
            <div className="max-w-md w-full p-4 rounded-[6px] bg-[#0F1117] border border-[#1C202B] space-y-3">
              <div className="flex items-center gap-2 text-[#ECEEF2]">
                <Lock className="w-4 h-4 text-[#3B82F6]" />
                <span className="text-[13px] font-medium">{previewResult.subtitle}</span>
              </div>
              <p className="text-[12px] text-[#9499A6] whitespace-pre-line">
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
                  className="h-[28px] px-3 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[#ECEEF2] text-[12px] cursor-pointer"
                >
                  Başlık Hex İncele
                </button>
              </div>
            </div>
          </div>
        ) : (
          <pre className="h-full w-full overflow-auto p-3 m-0 text-[11.5px] font-mono-num text-[#9499A6] leading-5">
            {previewResult.hexDumpContent}
          </pre>
        )}
      </div>
    </div>
  );
}
