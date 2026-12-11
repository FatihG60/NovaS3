import { useEffect } from "react";
import { BarChart3, X } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes } from "./format";

export function AnalyticsModal() {
  const open = useNovaStore((s) => s.analyticsModalOpen);
  const data = useNovaStore((s) => s.analyticsData);
  const isLoading = useNovaStore((s) => s.isLoadingAnalytics);
  const closeAnalyticsModal = useNovaStore((s) => s.closeAnalyticsModal);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeAnalyticsModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeAnalyticsModal]);

  if (!open) return null;

  const totalMonthlyCost =
    data?.byStorageClass.reduce((acc, sc) => acc + sc.estimatedMonthlyUsd, 0) ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={closeAnalyticsModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[660px] rounded-[8px] bg-[#0E1016] border border-[#2A3142] shadow-2xl overflow-hidden animate-modal-in"
      >
        <div className="h-10 px-4 border-b border-[#1D2230] bg-[#0A0B0F] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#EEF0F4]">
            <BarChart3 className="w-4 h-4 text-[#3B82F6]" />
            <span>Depolama ve Maliyet Analizi</span>
            {data && (
              <span className="font-mono-num text-[11.5px] text-[#98A0B0]">
                · {data.bucketName}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Kapat"
            onClick={closeAnalyticsModal}
            className="w-6 h-6 rounded hover:bg-[#1A1F2B] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto text-[12px]">
          {isLoading || !data ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-16 rounded-[6px] skeleton-shimmer" />
                ))}
              </div>
              <div className="h-32 rounded-[6px] skeleton-shimmer opacity-80" />
              <div className="h-36 rounded-[6px] skeleton-shimmer opacity-70" />
            </div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-[6px] bg-[#141720] border border-[#1D2230]">
                  <div className="text-[11px] text-[#98A0B0]">Toplam Nesne</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#EEF0F4] mt-0.5 tabular-nums">
                    {data.totalObjects.toLocaleString("tr-TR")}
                  </div>
                </div>
                <div className="p-3 rounded-[6px] bg-[#141720] border border-[#1D2230]">
                  <div className="text-[11px] text-[#98A0B0]">Toplam Boyut</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#EEF0F4] mt-0.5 tabular-nums">
                    {formatBytes(data.totalBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-[6px] bg-[#141720] border border-[#1D2230]">
                  <div className="text-[11px] text-[#98A0B0]">Tahmini Aylık Maliyet</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#3B82F6] mt-0.5 tabular-nums">
                    ${totalMonthlyCost.toFixed(4)}
                  </div>
                </div>
              </div>

              {/* Storage Class Table */}
              <div className="rounded-[6px] border border-[#1D2230] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#141720] border-b border-[#1D2230] text-[11px] uppercase tracking-wider text-[#848D9F] font-medium">
                  Storage Class Dağılımı
                </div>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0A0B0F] border-b border-[#1D2230] text-[11px] text-[#848D9F]">
                    <tr>
                      <th className="px-3 py-1.5">Sınıf</th>
                      <th className="px-2 py-1.5 text-right">Nesne</th>
                      <th className="px-2 py-1.5 text-right">Boyut</th>
                      <th className="px-3 py-1.5 text-right">Tahmini USD/Ay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byStorageClass.map((sc) => (
                      <tr key={sc.storageClass} className="border-b border-[#151822]">
                        <td className="px-3 py-1.5 font-mono-num text-[#EEF0F4]">
                          {sc.storageClass}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num text-[#98A0B0] tabular-nums">
                          {sc.objectCount}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num text-[#98A0B0] tabular-nums">
                          {formatBytes(sc.totalBytes)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono-num text-[#EEF0F4] tabular-nums">
                          ${sc.estimatedMonthlyUsd.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Extension Breakdown */}
              <div className="rounded-[6px] border border-[#1D2230] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#141720] border-b border-[#1D2230] text-[11px] uppercase tracking-wider text-[#848D9F] font-medium">
                  Dosya Uzantı Dağılımı
                </div>
                <div className="p-3 space-y-2.5 bg-[#0A0B0F]">
                  {data.byExtension.map((ext) => {
                    const sharePct =
                      data.totalBytes > 0
                        ? Math.round((ext.totalBytes / data.totalBytes) * 100)
                        : 0;
                    const barPct = data.totalBytes > 0 ? Math.max(2, sharePct) : 0;
                    return (
                      <div key={ext.extension} className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px] font-mono-num">
                          <span className="text-[#EEF0F4]">{ext.extension}</span>
                          <span className="text-[#98A0B0] tabular-nums">
                            {ext.count} dosya · {formatBytes(ext.totalBytes)} ({sharePct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#1D2230] overflow-hidden">
                          <div
                            className="h-full bg-[#3B82F6] transition-all duration-200"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
