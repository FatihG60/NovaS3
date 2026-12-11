import { useEffect, useState } from "react";
import { RefreshCw, Save, Settings2 } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import type { S3BucketConfig } from "../types/s3";
import { CodeEditor } from "./CodeEditor";
import { ToggleSwitch } from "./ToggleSwitch";

type ConfigSubTab = "policy" | "cors" | "lifecycle" | "options";

export function BucketConfigPanel() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const bucketConfig = useNovaStore((s) => s.bucketConfig);
  const isLoading = useNovaStore((s) => s.isLoadingInspectorDetail);
  const loadBucketConfig = useNovaStore((s) => s.loadBucketConfig);
  const saveBucketConfigItem = useNovaStore((s) => s.saveBucketConfigItem);

  const [subTab, setSubTab] = useState<ConfigSubTab>("policy");
  const [draft, setDraft] = useState<S3BucketConfig | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (bucketConfig) {
      setDraft({ ...bucketConfig });
      setIsDirty(false);
    }
  }, [bucketConfig]);

  if (!activeBucket) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <Settings2 className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">Ayarları görüntülemek için soldan bir kova seçin.</span>
      </div>
    );
  }

  if (isLoading && !draft) {
    return (
      <div className="h-full p-3 space-y-2 bg-[#0A0B0F]">
        <div className="h-7 w-80 rounded-[5px] skeleton-shimmer" />
        <div className="flex-1 h-[calc(100%-36px)] rounded-[6px] skeleton-shimmer opacity-70" />
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#98A0B0]">
        <button
          type="button"
          onClick={() => void loadBucketConfig()}
          className="h-7 px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[#EEF0F4] cursor-pointer"
        >
          Yapılandırmayı Yükle
        </button>
      </div>
    );
  }

  const updateDraft = (patch: Partial<S3BucketConfig>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setIsDirty(true);
  };

  const handleSave = async () => {
    const ok = await saveBucketConfigItem(draft);
    if (ok) setIsDirty(false);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      {/* Sub-Header */}
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { id: "policy" as const, label: "Kova Politikası (JSON)" },
            { id: "cors" as const, label: "CORS (XML)" },
            { id: "lifecycle" as const, label: "Yaşam Döngüsü (XML)" },
            { id: "options" as const, label: "Sürümleme & Kilit" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`h-6 px-2.5 rounded-[4px] border text-[11.5px] whitespace-nowrap cursor-pointer transition-colors ${
                subTab === t.id
                  ? "bg-[#18253C] text-[#EEF0F4] border-[#3B82F6]/40"
                  : "border-transparent text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isDirty && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-[#FCD34D] mr-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FCD34D]" />
              <span>Kaydedilmedi</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadBucketConfig()}
            className="h-6 px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Yenile</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Kova Ayarlarını Kaydet</span>
          </button>
        </div>
      </div>

      {/* Editor or Options */}
      <div className="flex-1 min-h-0">
        {subTab === "policy" && (
          <CodeEditor
            value={draft.bucketPolicyJson}
            language="json"
            onChange={(val) => updateDraft({ bucketPolicyJson: val })}
          />
        )}
        {subTab === "cors" && (
          <CodeEditor
            value={draft.corsXml}
            language="xml"
            onChange={(val) => updateDraft({ corsXml: val })}
          />
        )}
        {subTab === "lifecycle" && (
          <CodeEditor
            value={draft.lifecycleXml}
            language="xml"
            onChange={(val) => updateDraft({ lifecycleXml: val })}
          />
        )}
        {subTab === "options" && (
          <div className="p-4 overflow-y-auto h-full grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
            <div className="p-3.5 rounded-[7px] bg-[#0E1016] border border-[#1D2230] space-y-2">
              <div className="text-[11px] uppercase tracking-wider text-[#848D9F] font-medium mb-1">
                Sürümleme &amp; Object Lock
              </div>
              <ToggleSwitch
                label="Kova Sürümleme (Versioning)"
                checked={draft.versioningEnabled}
                onChange={(v) => updateDraft({ versioningEnabled: v })}
              />
              <ToggleSwitch
                label="MFA Delete Koruması"
                checked={draft.mfaDeleteEnabled}
                onChange={(v) => updateDraft({ mfaDeleteEnabled: v })}
              />
              <ToggleSwitch
                label="Object Lock (WORM)"
                checked={draft.objectLockEnabled}
                onChange={(v) => updateDraft({ objectLockEnabled: v })}
              />
              {draft.objectLockEnabled && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1D2230]">
                  <div>
                    <label className="block text-[11px] text-[#98A0B0] mb-1">Kilit Modu</label>
                    <select
                      value={draft.objectLockMode}
                      onChange={(e) => updateDraft({ objectLockMode: e.target.value })}
                      className="w-full h-7 px-2 rounded bg-[#141720] border border-[#2A3142] text-[#EEF0F4] font-mono-num text-[11.5px]"
                    >
                      <option value="GOVERNANCE">GOVERNANCE</option>
                      <option value="COMPLIANCE">COMPLIANCE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#98A0B0] mb-1">Saklama (Gün)</label>
                    <input
                      type="number"
                      min={1}
                      value={draft.objectLockRetentionDays}
                      onChange={(e) =>
                        updateDraft({
                          objectLockRetentionDays: Number.parseInt(e.target.value, 10) || 1,
                        })
                      }
                      className="w-full h-7 px-2 rounded bg-[#141720] border border-[#2A3142] text-[#EEF0F4] font-mono-num text-[11.5px]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-[7px] bg-[#0E1016] border border-[#1D2230] space-y-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#848D9F] font-medium">
                Statik Web Barındırma
              </div>
              <ToggleSwitch
                label="Static Website Hosting"
                checked={draft.staticWebsiteEnabled}
                onChange={(v) => updateDraft({ staticWebsiteEnabled: v })}
              />
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-[11px] text-[#98A0B0] mb-1">Index Belgesi</label>
                  <input
                    type="text"
                    value={draft.indexDocument}
                    onChange={(e) => updateDraft({ indexDocument: e.target.value })}
                    className="w-full h-7 px-2 rounded bg-[#141720] border border-[#2A3142] text-[#EEF0F4] font-mono-num text-[11.5px]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#98A0B0] mb-1">Hata Belgesi</label>
                  <input
                    type="text"
                    value={draft.errorDocument}
                    onChange={(e) => updateDraft({ errorDocument: e.target.value })}
                    className="w-full h-7 px-2 rounded bg-[#141720] border border-[#2A3142] text-[#EEF0F4] font-mono-num text-[11.5px]"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
