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

  const actionableItems = syncItems.filter((i) => i.status !== "Equal");
  const allActionableSelected =
    actionableItems.length > 0 && actionableItems.every((i) => i.selected);

  const toggleSelectAll = () => {
    const targetState = !allActionableSelected;
    setSyncItems(
      syncItems.map((item) =>
        item.status === "Equal" ? item : { ...item, selected: targetState },
      ),
    );
  };

  const newCount = syncItems.filter((i) => i.status === "NewLocal").length;
  const modCount = syncItems.filter((i) => i.status === "Modified").length;
  const equalCount = syncItems.filter((i) => i.status === "Equal").length;
  const selectedCount = syncItems.filter((i) => i.selected && i.status !== "Equal").length;

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      {/* Toolbar */}
      <div className="px-3 py-1.5 border-b border-[#1D2230] bg-[#0E1016] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => void handlePickFolder()}
            disabled={!activeBucket}
            className="h-[26px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] disabled:opacity-40 text-[11.5px] text-[#EEF0F4] flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#98A0B0]" />
            <span>Yerel Klasör Seç</span>
          </button>

          {syncLocalFolder && (
            <span className="text-[11.5px] font-mono-num text-[#98A0B0] truncate max-w-[320px]">
              {syncLocalFolder} → s3://{activeBucket}/{currentPrefix}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {syncItems.length > 0 && (
            <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono-num">
              <span className="px-1.5 py-0.5 rounded bg-[#18253C] border border-[#3B82F6]/40 text-[#93C5FD]">
                {newCount} Yeni
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#231E14] border border-[#854D0E]/50 text-[#FCD34D]">
                {modCount} Değişen
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141720] border border-[#1D2230] text-[#98A0B0]">
                {equalCount} Eşit
              </span>
            </div>
          )}

          {syncLocalFolder && (
            <button
              type="button"
              onClick={() => void compareSync(syncLocalFolder)}
              disabled={isSyncLoading}
              className="h-[26px] px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11.5px] text-[#EEF0F4] flex items-center gap-1.5 cursor-pointer"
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
          <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-2 text-[12px]">
            <FolderSync className="w-7 h-7 text-[#848D9F] opacity-70" />
            <span>Yerel klasör ile hedef S3 prefix&apos;i karşılaştırmak için klasör seçin.</span>
            {activeBucket && (
              <button
                type="button"
                onClick={() => void handlePickFolder()}
                className="h-7 px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[#EEF0F4] text-[11.5px] flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#98A0B0]" />
                <span>Yerel Klasör Seç</span>
              </button>
            )}
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[12px]">
            <thead className="sticky top-0 bg-[#0E1016] border-b border-[#1D2230] text-[11px] uppercase tracking-wider text-[#848D9F]">
              <tr>
                <th className="w-9 px-3 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Değişikliklerin Tümünü Seç"
                    checked={allActionableSelected}
                    disabled={actionableItems.length === 0}
                    onChange={toggleSelectAll}
                    className="accent-[#3B82F6] cursor-pointer"
                  />
                </th>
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
                  className="border-b border-[#151822] hover:bg-[#171B26]"
                >
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      disabled={item.status === "Equal"}
                      onChange={() => toggleItem(idx)}
                      className="accent-[#3B82F6] cursor-pointer"
                    />
                  </td>
                  <td className="px-2 py-1.5 font-mono-num text-[#EEF0F4]">{item.relativeKey}</td>
                  <td className="px-2 py-1.5">
                    <span
                      className={`inline-flex px-1.5 py-0.5 rounded-[4px] border text-[10.5px] font-mono-num ${
                        item.status === "NewLocal"
                          ? "bg-[#18253C] border-[#3B82F6]/40 text-[#93C5FD]"
                          : item.status === "Modified"
                            ? "bg-[#231E14] border-[#854D0E]/50 text-[#FCD34D]"
                            : "bg-[#141720] border-[#1D2230] text-[#98A0B0]"
                      }`}
                    >
                      {item.statusLabel}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono-num text-[#98A0B0]">
                    {item.localSize > 0 ? formatBytes(item.localSize) : "-"}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono-num text-[#98A0B0]">
                    {item.remoteSize > 0 ? formatBytes(item.remoteSize) : "-"}
                  </td>
                  <td className="px-3 py-1.5 text-[#98A0B0]">{item.actionText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
