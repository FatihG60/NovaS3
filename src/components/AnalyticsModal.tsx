import { BarChart3, X } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import { formatBytes } from "./format";

export function AnalyticsModal() {
  const open = useNovaStore((s) => s.analyticsModalOpen);
  const data = useNovaStore((s) => s.analyticsData);
  const isLoading = useNovaStore((s) => s.isLoadingAnalytics);
  const closeAnalyticsModal = useNovaStore((s) => s.closeAnalyticsModal);

  if (!open) return null;

  const totalMonthlyCost =
    data?.byStorageClass.reduce((acc, sc) => acc + sc.estimatedMonthlyUsd, 0) ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={closeAnalyticsModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[660px] rounded-[8px] bg-[#0F1117] border border-[#262B38] shadow-2xl overflow-hidden"
      >
        <div className="h-10 px-4 border-b border-[#1C202B] bg-[#0A0B0E] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#ECEEF2]">
            <BarChart3 className="w-4 h-4 text-[#3B82F6]" />
            <span>Depolama ve Maliyet Analizi</span>
            {data && (
              <span className="font-mono-num text-[11.5px] text-[#7A8090]">
                · {data.bucketName}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={closeAnalyticsModal}
            className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto text-[12px]">
          {isLoading || !data ? (
            <div className="py-12 text-center text-[#7A8090]">
              Kova nesneleri taranıyor ve analiz hesaplanıyor...
            </div>
          ) : (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-[6px] bg-[#13161F] border border-[#1C202B]">
                  <div className="text-[11px] text-[#7A8090]">Toplam Nesne</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#ECEEF2] mt-0.5">
                    {data.totalObjects.toLocaleString("tr-TR")}
                  </div>
                </div>
                <div className="p-3 rounded-[6px] bg-[#13161F] border border-[#1C202B]">
                  <div className="text-[11px] text-[#7A8090]">Toplam Boyut</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#ECEEF2] mt-0.5">
                    {formatBytes(data.totalBytes)}
                  </div>
                </div>
                <div className="p-3 rounded-[6px] bg-[#13161F] border border-[#1C202B]">
                  <div className="text-[11px] text-[#7A8090]">Tahmini Aylık Maliyet</div>
                  <div className="text-[18px] font-semibold font-mono-num text-[#3B82F6] mt-0.5">
                    ${totalMonthlyCost.toFixed(4)}
                  </div>
                </div>
              </div>

              {/* Storage Class Table */}
              <div className="rounded-[6px] border border-[#1C202B] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#13161F] border-b border-[#1C202B] text-[11px] uppercase tracking-wider text-[#7A8090]">
                  Storage Class Dağılımı
                </div>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[#0A0B0E] border-b border-[#1C202B] text-[11px] text-[#7A8090]">
                    <tr>
                      <th className="px-3 py-1.5">Sınıf</th>
                      <th className="px-2 py-1.5 text-right">Nesne</th>
                      <th className="px-2 py-1.5 text-right">Boyut</th>
                      <th className="px-3 py-1.5 text-right">Tahmini USD/Ay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byStorageClass.map((sc) => (
                      <tr key={sc.storageClass} className="border-b border-[#161821]">
                        <td className="px-3 py-1.5 font-mono-num text-[#ECEEF2]">
                          {sc.storageClass}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num text-[#9499A6]">
                          {sc.objectCount}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono-num text-[#9499A6]">
                          {formatBytes(sc.totalBytes)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono-num text-[#ECEEF2]">
                          ${sc.estimatedMonthlyUsd.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Extension Breakdown */}
              <div className="rounded-[6px] border border-[#1C202B] overflow-hidden">
                <div className="px-3 py-1.5 bg-[#13161F] border-b border-[#1C202B] text-[11px] uppercase tracking-wider text-[#7A8090]">
                  Dosya Uzantı Dağılımı
                </div>
                <div className="p-3 space-y-2 bg-[#0A0B0E]">
                  {data.byExtension.map((ext) => {
                    const pct =
                      data.totalBytes > 0
                        ? Math.max(2, Math.round((ext.totalBytes / data.totalBytes) * 100))
                        : 0;
                    return (
                      <div key={ext.extension} className="space-y-1">
                        <div className="flex items-center justify-between text-[11.5px] font-mono-num">
                          <span className="text-[#ECEEF2]">{ext.extension}</span>
                          <span className="text-[#7A8090]">
                            {ext.count} dosya · {formatBytes(ext.totalBytes)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[#1C202B] overflow-hidden">
                          <div
                            className="h-full bg-[#3B82F6]"
                            style={{ width: `${pct}%` }}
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
