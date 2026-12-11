import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { DatabaseZap, Download, Play } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { CodeEditor } from "./CodeEditor";

export function DuckDbLab() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const duckdbSql = useNovaStore((s) => s.duckdbSql);
  const duckdbResult = useNovaStore((s) => s.duckdbResult);
  const isRunningSql = useNovaStore((s) => s.isRunningSql);
  const setDuckdbSql = useNovaStore((s) => s.setDuckdbSql);
  const runDuckDbSql = useNovaStore((s) => s.runDuckDbSql);
  const pushToast = useNovaStore((s) => s.pushToast);

  const [editorHeight, setEditorHeight] = useState(145);
  const dragStartY = useRef(0);
  const dragStartH = useRef(editorHeight);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const rows = duckdbResult?.rows ?? [];
  const columns = duckdbResult?.columns ?? [];

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  const bucketName = activeBucket || "analytics-datalake-2026";

  const templates = [
    {
      label: "Telemetri Parquet",
      sql: `SELECT Region, COUNT(*) AS nodes, ROUND(AVG(BandwidthGbps), 2) AS avg_gbps, SUM(ReadIops) AS total_iops\nFROM read_parquet('s3://${bucketName}/telemetry/cluster_metrics_2026.parquet')\nGROUP BY Region\nORDER BY nodes DESC\nLIMIT 200;`,
    },
    {
      label: "Sipariş Özeti",
      sql: `SELECT Region, COUNT(*) AS order_count, ROUND(SUM(AmountUsd), 2) AS total_usd\nFROM read_parquet('s3://${bucketName}/orders/enterprise_orders_2026.parquet')\nGROUP BY Region\nORDER BY total_usd DESC\nLIMIT 200;`,
    },
    {
      label: "Tüm Satırlar",
      sql: `SELECT *\nFROM read_parquet('s3://${bucketName}/telemetry/cluster_metrics_2026.parquet')\nLIMIT 200;`,
    },
    {
      label: "CSV Logları",
      sql: `SELECT *\nFROM read_csv_auto('s3://${bucketName}/logs/ingest_events.csv')\nLIMIT 200;`,
    },
  ];

  const handleSplitMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStartY.current = e.clientY;
    dragStartH.current = editorHeight;
    document.body.classList.add("resizing-row");

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientY - dragStartY.current;
      setEditorHeight(Math.max(90, Math.min(380, dragStartH.current + delta)));
    };

    const cleanup = () => {
      document.body.classList.remove("resizing-row");
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", cleanup);
  };

  const handleCopyCell = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      pushToast(`Hücre kopyalandı: ${value.slice(0, 60)}`, "success");
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExport = (format: "csv" | "json") => {
    if (!duckdbResult) return;
    let content = "";
    let mime = "text/plain";
    if (format === "csv") {
      const header = duckdbResult.columns.map((c) => c.name).join(",");
      const body = duckdbResult.rows
        .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
        .join("\n");
      content = `${header}\n${body}`;
      mime = "text/csv;charset=utf-8;";
    } else {
      const objects = duckdbResult.rows.map((r) => {
        const obj: Record<string, string> = {};
        duckdbResult.columns.forEach((c, idx) => {
          obj[c.name] = r[idx] ?? "";
        });
        return obj;
      });
      content = JSON.stringify(objects, null, 2);
      mime = "application/json";
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `novas3_duckdb_result.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      {/* Toolbar & Template Chips */}
      <div className="px-3 py-1.5 border-b border-[#1D2230] bg-[#0E1016] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void runDuckDbSql()}
            disabled={isRunningSql}
            className="h-[26px] px-3 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Play className="w-3 h-3" />
            <span>{isRunningSql ? "Çalışıyor..." : "Çalıştır"}</span>
            <kbd className="text-[10px] font-mono-num opacity-85 ml-0.5">Ctrl+Enter</kbd>
          </button>

          <div className="h-4 w-[1px] bg-[#1D2230] mx-0.5" />

          <span className="text-[11px] text-[#848D9F] mr-0.5">Şablonlar:</span>

          {templates.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => setDuckdbSql(tpl.sql)}
              className="h-[24px] px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#98A0B0] hover:text-[#EEF0F4] transition-colors cursor-pointer"
            >
              {tpl.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {duckdbResult && (
            <>
              <span className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-[#141720] border border-[#1D2230] text-[#98A0B0]">
                {duckdbResult.usedRemoteHttpfs ? "httpfs Range" : "Local"}
              </span>
              <span className="text-[11px] font-mono-num text-[#98A0B0]">
                {duckdbResult.rowCount} satır · {duckdbResult.executionMs} ms
              </span>
              <button
                type="button"
                onClick={() => handleExport("csv")}
                className="h-[24px] px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#98A0B0]" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport("json")}
                className="h-[24px] px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#98A0B0]" />
                <span>JSON</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Draggable Split: Editor + Results */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div style={{ height: `${editorHeight}px` }} className="shrink-0 min-h-[90px]">
          <CodeEditor
            value={duckdbSql}
            language="sql"
            onChange={setDuckdbSql}
            onCtrlEnter={() => void runDuckDbSql()}
          />
        </div>

        {/* Draggable Split Handle */}
        <div
          onMouseDown={handleSplitMouseDown}
          title="SQL Editörü Yüksekliğini Ayarla"
          className="group h-[6px] shrink-0 border-y border-[#1D2230] bg-[#0D0F15] hover:bg-[#141720] cursor-ns-resize flex items-center justify-center transition-colors"
        >
          <span className="w-8 h-[2px] rounded-full bg-[#2A3142] group-hover:bg-[#3B82F6] transition-colors" />
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          {isRunningSql ? (
            <div className="p-2.5 space-y-1.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-7 rounded-[4px] skeleton-shimmer opacity-80" />
              ))}
            </div>
          ) : !duckdbResult ? (
            <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5 px-4 text-center">
              <DatabaseZap className="w-6 h-6 text-[#848D9F] opacity-70" />
              <span className="text-[12px]">
                S3 üzerindeki Parquet, CSV veya JSON dosyalarını sorgulamak için Çalıştır&apos;a
                basın veya{" "}
                <kbd className="text-[10.5px] font-mono-num px-1.5 py-0.5 rounded bg-[#141720] border border-[#2A3142] text-[#EEF0F4]">
                  Ctrl+Enter
                </kbd>{" "}
                kullanın.
              </span>
            </div>
          ) : (
            <>
              <div ref={tableScrollRef} className="flex-1 overflow-auto">
                <div className="min-w-max">
                  <div
                    className="sticky top-0 z-10 bg-[#0E1016] border-b border-[#1D2230] grid text-[11px] font-medium text-[#98A0B0]"
                    style={{
                      gridTemplateColumns: `46px repeat(${columns.length}, minmax(130px, 1fr))`,
                    }}
                  >
                    <div className="px-2 py-1.5 border-r border-[#1D2230] font-mono-num text-[#848D9F] text-right">
                      #
                    </div>
                    {columns.map((c, cIdx) => (
                      <div
                        key={`${c.name}-${cIdx}`}
                        className="px-2.5 py-1.5 border-r border-[#1D2230] flex items-center justify-between gap-2 truncate"
                      >
                        <span className="truncate text-[#EEF0F4]">{c.name}</span>
                        <span className="text-[10px] font-mono-num text-[#848D9F]">
                          {c.dataType}
                        </span>
                      </div>
                    ))}
                  </div>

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
                            gridTemplateColumns: `46px repeat(${columns.length}, minmax(130px, 1fr))`,
                          }}
                          className={`grid border-b border-[#151822] hover:bg-[#171B26] text-[12px] font-mono-num ${
                            vRow.index % 2 === 1 ? "bg-[#0D0F15]" : ""
                          }`}
                        >
                          <div className="px-2 flex items-center justify-end border-r border-[#151822] text-[11px] text-[#848D9F]">
                            {vRow.index + 1}
                          </div>
                          {row.map((val, idx) => (
                            <div
                              key={idx}
                              onClick={() => void handleCopyCell(val)}
                              title={`${val} (Kopyalamak için tıkla)`}
                              className="px-2.5 flex items-center border-r border-[#151822] text-[#EEF0F4] truncate cursor-pointer hover:bg-[#1D2230]/50"
                            >
                              {val}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="h-[24px] shrink-0 px-3 bg-[#0E1016] border-t border-[#1D2230] flex items-center justify-between text-[11px] font-mono-num text-[#98A0B0]">
                <span>{duckdbResult.engineInfo}</span>
                <span>{duckdbResult.rowCount} satır döndü</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
