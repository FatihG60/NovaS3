import { FolderOpen, FolderSync, Play, RefreshCw } from "lucide-react";
import { pickFolderDialog } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes } from "./format";

export function SyncPanel() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const currentPrefix = useNovaStore((s) => s.currentPrefix);
  const syncLocalFolder = useNovaStore((s) => s.syncLocalFolder);
  const syncItems = useNovaStore((s) => s.syncItems);
  const isSyncLoading = useNovaStore((s) => s.isSyncLoading);

  const setSyncItems = useNovaStore((s) => s.setSyncItems);
  const compareSync = useNovaStore((s) => s.compareSync);
  const runSyncUpload = useNovaStore((s) => s.runSyncUpload);

  const handlePickFolder = async () => {
    const folder = await pickFolderDialog();
    if (folder) {
      await compareSync(folder);
    }
  };

  const toggleItem = (idx: number) => {
    const next = syncItems.map((item, i) =>
      i === idx ? { ...item, selected: !item.selected } : item,
    );
    setSyncItems(next);
  };

  const selectedCount = syncItems.filter((i) => i.selected && i.status !== "Equal").length;

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      {/* Toolbar */}
      <div className="px-3 py-1.5 border-b border-[#1C202B] bg-[#0F1117] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => void handlePickFolder()}
            disabled={!activeBucket}
            className="h-[26px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11.5px] text-[#ECEEF2] flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#7A8090]" />
            <span>Yerel Klasör Seç</span>
          </button>

          {syncLocalFolder && (
            <span className="text-[11.5px] font-mono-num text-[#9499A6] truncate max-w-[320px]">
              {syncLocalFolder} → s3://{activeBucket}/{currentPrefix}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {syncLocalFolder && (
            <button
              type="button"
              onClick={() => void compareSync(syncLocalFolder)}
              disabled={isSyncLoading}
              className="h-[26px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11.5px] text-[#ECEEF2] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncLoading ? "animate-spin" : ""}`} />
              <span>Karşılaştır</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void runSyncUpload()}
            disabled={selectedCount === 0}
            className="h-[26px] px-3 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 text-white text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>Eşitlemeyi Başlat ({selectedCount})</span>
          </button>
        </div>
      </div>

      {/* Diff Table */}
      <div className="flex-1 overflow-auto">
        {syncItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-[#555B69] text-[12px]">
            <FolderSync className="w-7 h-7 mb-2 opacity-40" />
            <span>Fark analizi için bir yerel klasör seçin.</span>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[12px]">
            <thead className="sticky top-0 bg-[#0F1117] border-b border-[#1C202B] text-[11px] uppercase tracking-wider text-[#7A8090]">
              <tr>
                <th className="w-9 px-3 py-1.5">Seç</th>
                <th className="px-2 py-1.5">Anahtar (Key)</th>
                <th className="px-2 py-1.5">Durum</th>
                <th className="px-2 py-1.5 text-right">Yerel</th>
                <th className="px-2 py-1.5 text-right">Uzak</th>
                <th className="px-3 py-1.5">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {syncItems.map((item, idx) => (
                <tr
                  key={item.relativeKey}
                  className="border-b border-[#161821] hover:bg-[#161923]"
                >
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      disabled={item.status === "Equal"}
                      onChange={() => toggleItem(idx)}
                      className="accent-[#3B82F6]"
                    />
                  </td>
                  <td className="px-2 py-1.5 font-mono-num text-[#ECEEF2]">{item.relativeKey}</td>
                  <td className="px-2 py-1.5">
                    <span
                      className={`inline-flex px-1.5 py-0.5 rounded-[4px] border text-[10.5px] font-mono-num ${
                        item.status === "NewLocal"
                          ? "bg-[#192338] border-[#3B82F6]/40 text-[#93C5FD]"
                          : item.status === "Modified"
                            ? "bg-[#231E14] border-[#854D0E]/50 text-[#FCD34D]"
                            : "bg-[#13161F] border-[#1C202B] text-[#7A8090]"
                      }`}
                    >
                      {item.statusLabel}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono-num text-[#9499A6]">
                    {item.localSize > 0 ? formatBytes(item.localSize) : "-"}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono-num text-[#9499A6]">
                    {item.remoteSize > 0 ? formatBytes(item.remoteSize) : "-"}
                  </td>
                  <td className="px-3 py-1.5 text-[#9499A6]">{item.actionText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
