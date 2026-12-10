import { useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import type { S3BucketConfig } from "../types/s3";
import { CodeEditor } from "./CodeEditor";

type ConfigSubTab = "policy" | "cors" | "lifecycle" | "options";

export function BucketConfigPanel() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const bucketConfig = useNovaStore((s) => s.bucketConfig);
  const isLoading = useNovaStore((s) => s.isLoadingInspectorDetail);
  const loadBucketConfig = useNovaStore((s) => s.loadBucketConfig);
  const saveBucketConfigItem = useNovaStore((s) => s.saveBucketConfigItem);

  const [subTab, setSubTab] = useState<ConfigSubTab>("policy");
  const [draft, setDraft] = useState<S3BucketConfig | null>(null);

  useEffect(() => {
    if (bucketConfig) setDraft({ ...bucketConfig });
  }, [bucketConfig]);

  if (!activeBucket) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        Ayarları görüntülemek için soldan bir kova seçin.
      </div>
    );
  }

  if (isLoading && !draft) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#7A8090]">
        Kova yapılandırması yükleniyor...
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#7A8090]">
        <button
          type="button"
          onClick={() => void loadBucketConfig()}
          className="h-7 px-3 rounded bg-[#13161F] border border-[#262B38] text-[#ECEEF2] cursor-pointer"
        >
          Yapılandırmayı Yükle
        </button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      {/* Sub-Header */}
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between">
        <div className="flex items-center gap-1">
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
              className={`h-6 px-2.5 rounded-[4px] text-[11.5px] cursor-pointer transition-colors ${
                subTab === t.id
                  ? "bg-[#192338] text-[#ECEEF2] border border-[#3B82F6]/40"
                  : "text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadBucketConfig()}
            className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Yenile</span>
          </button>
          <button
            type="button"
            onClick={() => void saveBucketConfigItem(draft)}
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
            onChange={(val) => setDraft({ ...draft, bucketPolicyJson: val })}
          />
        )}
        {subTab === "cors" && (
          <CodeEditor
            value={draft.corsXml}
            language="xml"
            onChange={(val) => setDraft({ ...draft, corsXml: val })}
          />
        )}
        {subTab === "lifecycle" && (
          <CodeEditor
            value={draft.lifecycleXml}
            language="xml"
            onChange={(val) => setDraft({ ...draft, lifecycleXml: val })}
          />
        )}
        {subTab === "options" && (
          <div className="p-4 overflow-y-auto h-full grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
            <div className="p-3 rounded-[6px] bg-[#0F1117] border border-[#1C202B] space-y-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#7A8090] font-medium">
                Sürümleme & Object Lock
              </div>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-[#ECEEF2]">Kova Sürümleme (Versioning)</span>
                <input
                  type="checkbox"
                  checked={draft.versioningEnabled}
                  onChange={(e) => setDraft({ ...draft, versioningEnabled: e.target.checked })}
                  className="accent-[#3B82F6]"
                />
              </label>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-[#ECEEF2]">MFA Delete Koruması</span>
                <input
                  type="checkbox"
                  checked={draft.mfaDeleteEnabled}
                  onChange={(e) => setDraft({ ...draft, mfaDeleteEnabled: e.target.checked })}
                  className="accent-[#3B82F6]"
                />
              </label>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-[#ECEEF2]">Object Lock (WORM)</span>
                <input
                  type="checkbox"
                  checked={draft.objectLockEnabled}
                  onChange={(e) => setDraft({ ...draft, objectLockEnabled: e.target.checked })}
                  className="accent-[#3B82F6]"
                />
              </label>
              {draft.objectLockEnabled && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[11px] text-[#7A8090] mb-1">Kilit Modu</label>
                    <select
                      value={draft.objectLockMode}
                      onChange={(e) => setDraft({ ...draft, objectLockMode: e.target.value })}
                      className="w-full h-7 px-2 rounded bg-[#13161F] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11.5px]"
                    >
                      <option value="GOVERNANCE">GOVERNANCE</option>
                      <option value="COMPLIANCE">COMPLIANCE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#7A8090] mb-1">Saklama (Gün)</label>
                    <input
                      type="number"
                      min={1}
                      value={draft.objectLockRetentionDays}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          objectLockRetentionDays: Number.parseInt(e.target.value, 10) || 1,
                        })
                      }
                      className="w-full h-7 px-2 rounded bg-[#13161F] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11.5px]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 rounded-[6px] bg-[#0F1117] border border-[#1C202B] space-y-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#7A8090] font-medium">
                Statik Web Barındırma
              </div>
              <label className="flex items-center justify-between py-1 cursor-pointer">
                <span className="text-[#ECEEF2]">Static Website Hosting</span>
                <input
                  type="checkbox"
                  checked={draft.staticWebsiteEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, staticWebsiteEnabled: e.target.checked })
                  }
                  className="accent-[#3B82F6]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#7A8090] mb-1">Index Belgesi</label>
                  <input
                    type="text"
                    value={draft.indexDocument}
                    onChange={(e) => setDraft({ ...draft, indexDocument: e.target.value })}
                    className="w-full h-7 px-2 rounded bg-[#13161F] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11.5px]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#7A8090] mb-1">Hata Belgesi</label>
                  <input
                    type="text"
                    value={draft.errorDocument}
                    onChange={(e) => setDraft({ ...draft, errorDocument: e.target.value })}
                    className="w-full h-7 px-2 rounded bg-[#13161F] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11.5px]"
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
