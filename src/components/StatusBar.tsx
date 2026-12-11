import { Activity } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes, formatSpeed, getProviderLabel } from "./format";

export function StatusBar() {
  const accounts = useNovaStore((s) => s.accounts);
  const activeAccountId = useNovaStore((s) => s.activeAccountId);
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const objects = useNovaStore((s) => s.objects);
  const selectedKeys = useNovaStore((s) => s.selectedKeys);
  const transfers = useNovaStore((s) => s.transfers);
  const minioTelemetry = useNovaStore((s) => s.minioTelemetry);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);

  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;

  const totalSize = objects.reduce((acc, o) => acc + (o.isFolder ? 0 : o.size), 0);
  const selectedSize = objects
    .filter((o) => selectedKeys.includes(o.key) && !o.isFolder)
    .reduce((acc, o) => acc + o.size, 0);

  const runningTransfers = transfers.filter(
    (t) => t.state === "Running" || t.state === "Queued",
  );
  const totalSpeed = runningTransfers.reduce((acc, t) => acc + (t.speedBytesPerSec || 0), 0);

  return (
    <footer className="h-[24px] shrink-0 bg-[#0D0F15] border-t border-[#1D2230] px-3 flex items-center justify-between text-[11px] text-[#98A0B0] select-none">
      {/* Left: Connection + Folder/Selection Summary */}
      <div className="flex items-center gap-3 min-w-0">
        {activeAccount && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                minioTelemetry?.online ? "bg-[#22C55E]" : "bg-[#3B82F6]"
              }`}
            />
            <span className="text-[#EEF0F4] font-medium">
              {getProviderLabel(activeAccount.provider)}
            </span>
            <span className="font-mono-num text-[#848D9F]">{activeAccount.region}</span>
          </div>
        )}

        <div className="h-3 w-[1px] bg-[#1D2230]" />

        <div className="font-mono-num truncate">
          {!activeBucket ? (
            <span className="text-[#848D9F]">Kova seçilmedi</span>
          ) : selectedKeys.length > 0 ? (
            <span className="text-[#EEF0F4]">
              {selectedKeys.length} seçili · {formatBytes(selectedSize)}
            </span>
          ) : (
            <span>
              {objects.length} öğe · {formatBytes(totalSize)}
            </span>
          )}
        </div>
      </div>

      {/* Right: Transfer Pill + Shortcut Hints */}
      <div className="flex items-center gap-3 shrink-0">
        {transfers.length > 0 && (
          <button
            type="button"
            onClick={() => setInspectorTab("transfers")}
            className="h-[18px] px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] flex items-center gap-1.5 text-[10.5px] font-mono-num text-[#EEF0F4] transition-colors cursor-pointer"
          >
            <Activity
              className={`w-3 h-3 ${
                runningTransfers.length > 0 ? "text-[#3B82F6] animate-pulse" : "text-[#98A0B0]"
              }`}
            />
            {runningTransfers.length > 0 ? (
              <span>
                {runningTransfers.length} aktif transfer · {formatSpeed(totalSpeed)}
              </span>
            ) : (
              <span>{transfers.length} transfer</span>
            )}
          </button>
        )}

        <div className="hidden md:flex items-center gap-2.5 text-[10.5px] text-[#848D9F] font-mono-num">
          <span>Ctrl+K Komutlar</span>
          <span>·</span>
          <span>Ctrl+B Kenar Çubuğu</span>
          <span>·</span>
          <span>Ctrl+J İnceleme</span>
        </div>
      </div>
    </footer>
  );
}
