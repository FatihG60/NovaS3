import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Download, Play, Sparkles } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { CodeEditor } from "./CodeEditor";

export function DuckDbLab() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const duckdbSql = useNovaStore((s) => s.duckdbSql);
  const duckdbResult = useNovaStore((s) => s.duckdbResult);
  const isRunningSql = useNovaStore((s) => s.isRunningSql);
  const setDuckdbSql = useNovaStore((s) => s.setDuckdbSql);
  const runDuckDbSql = useNovaStore((s) => s.runDuckDbSql);

  const tableScrollRef = useRef<HTMLDivElement>(null);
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
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      {/* Toolbar & Template Chips */}
      <div className="px-3 py-1.5 border-b border-[#1C202B] bg-[#0F1117] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void runDuckDbSql()}
            disabled={isRunningSql}
            className="h-[26px] px-3 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{isRunningSql ? "Çalışıyor..." : "Çalıştır"}</span>
            <kbd className="text-[10px] font-mono-num opacity-80 ml-0.5">Ctrl+Enter</kbd>
          </button>

          <div className="h-4 w-[1px] bg-[#1C202B] mx-0.5" />

          {templates.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => setDuckdbSql(tpl.sql)}
              className="h-[24px] px-2 rounded-[4px] bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[11px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3 text-[#7A8090]" />
              <span>{tpl.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {duckdbResult && (
            <>
              <span className="text-[11px] font-mono-num px-1.5 py-0.5 rounded bg-[#13161F] border border-[#1C202B] text-[#9499A6]">
                {duckdbResult.usedRemoteHttpfs ? "httpfs Range" : "Local"}
              </span>
              <span className="text-[11px] font-mono-num text-[#7A8090]">
                {duckdbResult.rowCount} satır · {duckdbResult.executionMs} ms
              </span>
              <button
                type="button"
                onClick={() => handleExport("csv")}
                className="h-[24px] px-2 rounded-[4px] bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[11px] text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#7A8090]" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport("json")}
                className="h-[24px] px-2 rounded-[4px] bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[11px] text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3 text-[#7A8090]" />
                <span>JSON</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Split Editor + Results */}
      <div className="flex-1 min-h-0 grid grid-rows-[135px_1fr]">
        <div className="border-b border-[#1C202B] min-h-0">
          <CodeEditor
            value={duckdbSql}
            language="sql"
            onChange={setDuckdbSql}
            onCtrlEnter={() => void runDuckDbSql()}
          />
        </div>

        <div className="min-h-0 flex flex-col">
          {!duckdbResult ? (
            <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
              S3 üzerindeki Parquet, CSV veya JSON dosyalarını sorgulamak için Çalıştır&apos;a basın.
            </div>
          ) : (
            <>
              <div ref={tableScrollRef} className="flex-1 overflow-auto">
                <div className="min-w-max">
                  <div
                    className="sticky top-0 z-10 bg-[#0F1117] border-b border-[#1C202B] grid text-[11px] font-medium text-[#9499A6]"
                    style={{
                      gridTemplateColumns: `46px repeat(${columns.length}, minmax(130px, 1fr))`,
                    }}
                  >
                    <div className="px-2 py-1.5 border-r border-[#1C202B] font-mono-num text-[#555B69] text-right">
                      #
                    </div>
                    {columns.map((c) => (
                      <div
                        key={c.name}
                        className="px-2.5 py-1.5 border-r border-[#1C202B] flex items-center justify-between gap-2 truncate"
                      >
                        <span className="truncate text-[#ECEEF2]">{c.name}</span>
                        <span className="text-[10px] font-mono-num text-[#555B69]">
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
                          className="grid border-b border-[#161821] hover:bg-[#161923] text-[12px] font-mono-num"
                        >
                          <div className="px-2 flex items-center justify-end border-r border-[#161821] text-[11px] text-[#555B69]">
                            {vRow.index + 1}
                          </div>
                          {row.map((val, idx) => (
                            <div
                              key={idx}
                              className="px-2.5 flex items-center border-r border-[#161821] text-[#ECEEF2] truncate"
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
              <div className="h-[24px] shrink-0 px-3 bg-[#0F1117] border-t border-[#1C202B] flex items-center justify-between text-[11px] font-mono-num text-[#7A8090]">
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
