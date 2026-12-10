import { useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes, formatSpeed } from "./format";

type SubView = "queue" | "cli" | "wire";

export function TransferCliPanel() {
  const transfers = useNovaStore((s) => s.transfers);
  const bandwidthLimitKbps = useNovaStore((s) => s.bandwidthLimitKbps);
  const verifyIntegrity = useNovaStore((s) => s.verifyIntegrity);
  const wireLogs = useNovaStore((s) => s.wireLogs);
  const cliHistory = useNovaStore((s) => s.cliHistory);
  const isRunningCli = useNovaStore((s) => s.isRunningCli);

  const pauseTransferItem = useNovaStore((s) => s.pauseTransferItem);
  const resumeTransferItem = useNovaStore((s) => s.resumeTransferItem);
  const cancelTransferItem = useNovaStore((s) => s.cancelTransferItem);
  const clearFinishedTransferItems = useNovaStore((s) => s.clearFinishedTransferItems);
  const updateTransferSettings = useNovaStore((s) => s.updateTransferSettings);
  const runCliCommand = useNovaStore((s) => s.runCliCommand);
  const clearCliHistory = useNovaStore((s) => s.clearCliHistory);
  const refreshWireLogs = useNovaStore((s) => s.refreshWireLogs);
  const clearWireLogEntries = useNovaStore((s) => s.clearWireLogEntries);

  const [subView, setSubView] = useState<SubView>("queue");
  const [cliInput, setCliInput] = useState("");
  const [bwInput, setBwInput] = useState(String(bandwidthLimitKbps));

  const activeCount = transfers.filter(
    (t) => t.state === "Running" || t.state === "Queued" || t.state === "Paused",
  ).length;

  const handleRunCli = async () => {
    const cmd = cliInput.trim();
    if (!cmd) return;
    setCliInput("");
    await runCliCommand(cmd);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      {/* Sub-Navigation + Controls */}
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSubView("queue")}
            className={`h-6 px-2.5 rounded-[4px] text-[11.5px] flex items-center gap-1.5 cursor-pointer ${
              subView === "queue"
                ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
            }`}
          >
            <ArrowUp className="w-3 h-3" />
            <span>Transfer Kuyruğu</span>
            <span className="font-mono-num text-[10.5px] text-[#9499A6]">
              ({activeCount}/{transfers.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubView("cli")}
            className={`h-6 px-2.5 rounded-[4px] text-[11.5px] flex items-center gap-1.5 cursor-pointer ${
              subView === "cli"
                ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
            }`}
          >
            <Terminal className="w-3 h-3" />
            <span>S3 / MinIO CLI</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSubView("wire");
              void refreshWireLogs();
            }}
            className={`h-6 px-2.5 rounded-[4px] text-[11.5px] flex items-center gap-1.5 cursor-pointer ${
              subView === "wire"
                ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
            }`}
          >
            <Activity className="w-3 h-3" />
            <span>Wire Log</span>
            <span className="font-mono-num text-[10.5px] text-[#9499A6]">({wireLogs.length})</span>
          </button>
        </div>

        {/* Right Controls per Sub-View */}
        {subView === "queue" && (
          <div className="flex items-center gap-2 text-[11px]">
            <label className="flex items-center gap-1.5 text-[#9499A6]">
              <span>Hız Sınırı (KB/s):</span>
              <input
                type="number"
                min={0}
                value={bwInput}
                onChange={(e) => setBwInput(e.target.value)}
                onBlur={() =>
                  void updateTransferSettings(
                    Math.max(0, Number.parseInt(bwInput, 10) || 0),
                    verifyIntegrity,
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void updateTransferSettings(
                      Math.max(0, Number.parseInt(bwInput, 10) || 0),
                      verifyIntegrity,
                    );
                  }
                }}
                className="w-16 h-6 px-1.5 rounded bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11px]"
              />
            </label>

            <label className="flex items-center gap-1 text-[#9499A6] cursor-pointer">
              <input
                type="checkbox"
                checked={verifyIntegrity}
                onChange={(e) => void updateTransferSettings(bandwidthLimitKbps, e.target.checked)}
                className="accent-[#3B82F6]"
              />
              <ShieldCheck className="w-3.5 h-3.5 text-[#7A8090]" />
              <span>CRC32C/SHA-256</span>
            </label>

            <button
              type="button"
              onClick={() => void clearFinishedTransferItems()}
              className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Bitenleri Temizle</span>
            </button>
          </div>
        )}

        {subView === "cli" && (
          <div className="flex items-center gap-1">
            {["/minio status", "/prometheus", "/account list", "/file list", "help"].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => void runCliCommand(c)}
                className="hidden md:inline-flex h-6 px-2 rounded bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[10.5px] font-mono-num text-[#9499A6] cursor-pointer"
              >
                {c}
              </button>
            ))}
            <button
              type="button"
              onClick={clearCliHistory}
              className="h-6 px-2 rounded bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] cursor-pointer"
            >
              Temizle
            </button>
          </div>
        )}

        {subView === "wire" && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshWireLogs()}
              className="h-6 px-2 rounded bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Yenile</span>
            </button>
            <button
              type="button"
              onClick={() => void clearWireLogEntries()}
              className="h-6 px-2 rounded bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Temizle</span>
            </button>
          </div>
        )}
      </div>

      {/* Sub-View Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {subView === "queue" && (
          <div className="h-full overflow-y-auto">
            {transfers.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
                Aktif veya geçmiş transfer görevi yok.
              </div>
            ) : (
              <div className="divide-y divide-[#161821]">
                {transfers.map((t) => {
                  const pct = Math.min(100, Math.max(0, Math.round(t.progress)));
                  return (
                    <div
                      key={t.id}
                      className="px-3 py-2 hover:bg-[#161923] flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {t.direction === "Upload" ? (
                            <ArrowUp className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
                          ) : (
                            <ArrowDown className="w-3.5 h-3.5 text-[#9499A6] shrink-0" />
                          )}
                          <span className="text-[12px] font-medium text-[#ECEEF2] truncate">
                            {t.fileName}
                          </span>
                          <span className="text-[11px] font-mono-num text-[#7A8090] truncate">
                            s3://{t.bucketName}/{t.objectKey}
                          </span>
                          {t.encryptedCse && (
                            <span className="text-[10px] font-mono-num px-1.5 py-0.2 rounded bg-[#192338] border border-[#3B82F6]/30 text-[#93C5FD]">
                              NS3G
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center gap-3">
                          <div className="flex-1 h-1.5 rounded-full bg-[#1C202B] overflow-hidden max-w-[280px]">
                            <div
                              className={`h-full transition-all ${
                                t.state === "Failed"
                                  ? "bg-[#EF4444]"
                                  : t.state === "Completed"
                                    ? "bg-[#22C55E]"
                                    : "bg-[#3B82F6]"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono-num text-[#ECEEF2] w-10">
                            %{pct}
                          </span>
                          <span className="text-[11px] font-mono-num text-[#7A8090]">
                            {formatBytes(t.transferredBytes)} / {formatBytes(t.totalBytes)}
                          </span>
                          <span className="text-[11px] font-mono-num text-[#7A8090]">
                            Parça: {t.completedParts}/{t.partCount}
                          </span>
                          {t.state === "Running" && (
                            <span className="text-[11px] font-mono-num text-[#9499A6]">
                              {formatSpeed(t.speedBytesPerSec)}
                            </span>
                          )}
                          <span className="text-[11px] text-[#7A8090] truncate">
                            {t.statusText}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {t.state === "Running" && (
                          <button
                            type="button"
                            title="Duraklat"
                            onClick={() => void pauseTransferItem(t.id)}
                            className="w-6 h-6 rounded bg-[#13161F] hover:bg-[#1C202B] border border-[#262B38] flex items-center justify-center text-[#ECEEF2] cursor-pointer"
                          >
                            <Pause className="w-3 h-3" />
                          </button>
                        )}
                        {t.state === "Paused" && (
                          <button
                            type="button"
                            title="Devam Et"
                            onClick={() => void resumeTransferItem(t.id)}
                            className="w-6 h-6 rounded bg-[#13161F] hover:bg-[#1C202B] border border-[#262B38] flex items-center justify-center text-[#3B82F6] cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                        )}
                        {(t.state === "Running" || t.state === "Queued" || t.state === "Paused") && (
                          <button
                            type="button"
                            title="İptal Et"
                            onClick={() => void cancelTransferItem(t.id)}
                            className="w-6 h-6 rounded bg-[#13161F] hover:bg-[#2A1619] border border-[#262B38] flex items-center justify-center text-[#9499A6] hover:text-[#FCA5A5] cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subView === "cli" && (
          <div className="h-full flex flex-col">
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 font-mono-num text-[11.5px]">
              {cliHistory.map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="flex items-center gap-2 text-[#9499A6]">
                    <span className="text-[#555B69]">[{entry.timestamp}]</span>
                    <span className="text-[#3B82F6]">novas3&gt;</span>
                    <span className="text-[#ECEEF2]">{entry.command}</span>
                  </div>
                  <pre
                    className={`m-0 pl-4 whitespace-pre-wrap leading-5 ${
                      entry.isError ? "text-[#FCA5A5]" : "text-[#9499A6]"
                    }`}
                  >
                    {entry.output}
                  </pre>
                </div>
              ))}
            </div>
            <div className="h-9 px-3 border-t border-[#1C202B] bg-[#0F1117] flex items-center gap-2 shrink-0">
              <span className="font-mono-num text-[12px] text-[#3B82F6]">novas3&gt;</span>
              <input
                type="text"
                value={cliInput}
                onChange={(e) => setCliInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleRunCli();
                }}
                placeholder="Komut yazın (ör. /minio status, /file list, help)..."
                disabled={isRunningCli}
                className="flex-1 bg-transparent text-[12px] font-mono-num text-[#ECEEF2] placeholder:text-[#555B69] outline-none"
              />
            </div>
          </div>
        )}

        {subView === "wire" && (
          <div className="h-full overflow-y-auto">
            <table className="w-full text-left border-collapse text-[11.5px] font-mono-num">
              <thead className="sticky top-0 bg-[#0F1117] border-b border-[#1C202B] text-[10.5px] uppercase text-[#7A8090]">
                <tr>
                  <th className="px-3 py-1.5 w-28">Zaman</th>
                  <th className="px-2 py-1.5 w-20">Metod</th>
                  <th className="px-2 py-1.5">URI</th>
                  <th className="px-2 py-1.5 w-32">Durum</th>
                  <th className="px-3 py-1.5 w-20 text-right">Süre</th>
                </tr>
              </thead>
              <tbody>
                {wireLogs.map((log) => (
                  <tr key={log.id} className="border-b border-[#161821] hover:bg-[#161923]">
                    <td className="px-3 py-1 text-[#7A8090]">{log.timestamp}</td>
                    <td className="px-2 py-1 text-[#3B82F6] font-medium">{log.method}</td>
                    <td className="px-2 py-1 text-[#ECEEF2] truncate max-w-[460px]">{log.uri}</td>
                    <td className="px-2 py-1 text-[#9499A6]">{log.status}</td>
                    <td className="px-3 py-1 text-right text-[#7A8090]">{log.durationMs} ms</td>
                  </tr>
                ))}
                {wireLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#555B69]">
                      Henüz HTTP Wire Log kaydı yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
