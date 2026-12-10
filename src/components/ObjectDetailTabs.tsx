import { useEffect, useState } from "react";
import { Plus, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import type { S3AclGrant, S3MetadataEntry, S3TagEntry } from "../types/s3";
import { formatBytes, formatDateShort } from "./format";

export function HeadersTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectMetadata = useNovaStore((s) => s.objectMetadata);
  const loadMetadata = useNovaStore((s) => s.loadMetadata);
  const saveMetadata = useNovaStore((s) => s.saveMetadata);

  const [entries, setEntries] = useState<S3MetadataEntry[]>([]);

  useEffect(() => {
    setEntries(objectMetadata);
  }, [objectMetadata]);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        HTTP başlıklarını düzenlemek için bir dosya seçin.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between">
        <span className="text-[12px] font-mono-num text-[#9499A6] truncate">
          {selectedObject.key}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setEntries([
                ...entries,
                { key: "x-amz-meta-custom", value: "", category: "User" },
              ])
            }
            className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Başlık Ekle</span>
          </button>
          <button
            type="button"
            onClick={() => void loadMetadata()}
            className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => void saveMetadata(entries)}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Kaydet</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
        {entries.map((entry, idx) => (
          <div key={idx} className="grid grid-cols-[220px_1fr_90px_30px] gap-2 items-center">
            <input
              type="text"
              value={entry.key}
              onChange={(e) => {
                const next = [...entries];
                next[idx] = { ...entry, key: e.target.value };
                setEntries(next);
              }}
              className="h-7 px-2 rounded-[4px] bg-[#13161F] border border-[#262B38] text-[12px] font-mono-num text-[#ECEEF2]"
            />
            <input
              type="text"
              value={entry.value}
              onChange={(e) => {
                const next = [...entries];
                next[idx] = { ...entry, value: e.target.value };
                setEntries(next);
              }}
              className="h-7 px-2 rounded-[4px] bg-[#0F1117] border border-[#262B38] text-[12px] font-mono-num text-[#ECEEF2]"
            />
            <span className="text-[10.5px] font-mono-num text-[#7A8090] text-center">
              {entry.category}
            </span>
            <button
              type="button"
              onClick={() => setEntries(entries.filter((_, i) => i !== idx))}
              className="w-7 h-7 rounded flex items-center justify-center text-[#7A8090] hover:text-[#F87171] hover:bg-[#161923] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AclTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectAcl = useNovaStore((s) => s.objectAcl);
  const saveAcl = useNovaStore((s) => s.saveAcl);

  const [grants, setGrants] = useState<S3AclGrant[]>([]);

  useEffect(() => {
    setGrants(objectAcl);
  }, [objectAcl]);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        ACL izinlerini görüntülemek için bir dosya seçin.
      </div>
    );
  }

  const togglePerm = (idx: number, field: "read" | "write" | "readAcp" | "writeAcp" | "fullControl") => {
    const next = [...grants];
    next[idx] = { ...next[idx], [field]: !next[idx][field] };
    setGrants(next);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void saveAcl("private", grants)}
            className="h-6 px-2.5 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#ECEEF2] cursor-pointer"
          >
            Ön Ayar: Private
          </button>
          <button
            type="button"
            onClick={() => void saveAcl("public-read", grants)}
            className="h-6 px-2.5 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#ECEEF2] cursor-pointer"
          >
            Ön Ayar: Public-Read
          </button>
        </div>

        <button
          type="button"
          onClick={() => void saveAcl(null, grants)}
          className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
        >
          <Save className="w-3 h-3" />
          <span>ACL Kaydet</span>
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 bg-[#0F1117] border-b border-[#1C202B] text-[11px] uppercase text-[#7A8090]">
            <tr>
              <th className="px-3 py-1.5">Hak Sahibi (Grantee)</th>
              <th className="px-2 py-1.5">Tür</th>
              <th className="px-2 py-1.5 text-center">Read</th>
              <th className="px-2 py-1.5 text-center">Write</th>
              <th className="px-2 py-1.5 text-center">Read ACP</th>
              <th className="px-2 py-1.5 text-center">Write ACP</th>
              <th className="px-2 py-1.5 text-center">Full Control</th>
            </tr>
          </thead>
          <tbody>
            {grants.map((g, idx) => (
              <tr key={idx} className="border-b border-[#161821] hover:bg-[#161923]">
                <td className="px-3 py-2">
                  <div className="text-[#ECEEF2]">{g.grantee}</div>
                  <div className="text-[10.5px] font-mono-num text-[#555B69]">{g.description}</div>
                </td>
                <td className="px-2 py-2 font-mono-num text-[11px] text-[#7A8090]">
                  {g.granteeType}
                </td>
                {(["read", "write", "readAcp", "writeAcp", "fullControl"] as const).map((field) => (
                  <td key={field} className="px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={g[field]}
                      onChange={() => togglePerm(idx, field)}
                      className="accent-[#3B82F6]"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function VersionsTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectVersions = useNovaStore((s) => s.objectVersions);
  const loadVersions = useNovaStore((s) => s.loadVersions);
  const restoreVersion = useNovaStore((s) => s.restoreVersion);
  const deleteVersion = useNovaStore((s) => s.deleteVersion);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        Sürüm geçmişini görmek için bir dosya seçin.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between">
        <span className="text-[12px] font-mono-num text-[#9499A6] truncate">
          {selectedObject.key} ({objectVersions.length} sürüm)
        </span>
        <button
          type="button"
          onClick={() => void loadVersions()}
          className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#9499A6] flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Yenile</span>
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 bg-[#0F1117] border-b border-[#1C202B] text-[11px] uppercase text-[#7A8090]">
            <tr>
              <th className="px-3 py-1.5">VersionId</th>
              <th className="px-2 py-1.5">Durum</th>
              <th className="px-2 py-1.5 text-right">Boyut</th>
              <th className="px-2 py-1.5">ETag</th>
              <th className="px-2 py-1.5">Son Değişiklik</th>
              <th className="px-3 py-1.5 text-right">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {objectVersions.map((v) => (
              <tr key={v.versionId} className="border-b border-[#161821] hover:bg-[#161923]">
                <td className="px-3 py-1.5 font-mono-num text-[#ECEEF2]">{v.versionId}</td>
                <td className="px-2 py-1.5">
                  {v.isLatest ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#192338] border border-[#3B82F6]/40 text-[10.5px] text-[#93C5FD]">
                      Güncel
                    </span>
                  ) : v.isDeleteMarker ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#2A1619] border border-[#7F1D1D] text-[10.5px] text-[#FCA5A5]">
                      DeleteMarker
                    </span>
                  ) : (
                    <span className="text-[11px] text-[#7A8090]">Eski</span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right font-mono-num text-[#9499A6]">
                  {formatBytes(v.size)}
                </td>
                <td className="px-2 py-1.5 font-mono-num text-[#7A8090]">{v.etag}</td>
                <td className="px-2 py-1.5 font-mono-num text-[#7A8090]">
                  {formatDateShort(v.lastModified)}
                </td>
                <td className="px-3 py-1.5 text-right space-x-1">
                  {!v.isLatest && !v.isDeleteMarker && (
                    <button
                      type="button"
                      onClick={() => void restoreVersion(v.versionId)}
                      className="h-6 px-2 rounded bg-[#13161F] hover:bg-[#191D28] border border-[#262B38] text-[11px] text-[#ECEEF2] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Geri Yükle</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteVersion(v.versionId)}
                    className="h-6 px-2 rounded bg-[#13161F] hover:bg-[#2A1619] border border-[#262B38] text-[11px] text-[#FCA5A5] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function TagsTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectTags = useNovaStore((s) => s.objectTags);
  const saveTags = useNovaStore((s) => s.saveTags);

  const [tags, setTags] = useState<S3TagEntry[]>([]);

  useEffect(() => {
    setTags(objectTags);
  }, [objectTags]);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#555B69]">
        S3 etiketlerini düzenlemek için bir dosya seçin.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0A0B0E]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1C202B] bg-[#0F1117] flex items-center justify-between">
        <span className="text-[12px] font-mono-num text-[#9499A6] truncate">
          x-amz-tagging · {selectedObject.key}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTags([...tags, { key: "", value: "" }])}
            className="h-6 px-2 rounded-[4px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[11px] text-[#ECEEF2] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Etiket Ekle</span>
          </button>
          <button
            type="button"
            onClick={() => void saveTags(tags.filter((t) => t.key.trim().length > 0))}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Etiketleri Kaydet</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
        {tags.map((tag, idx) => (
          <div key={idx} className="grid grid-cols-[220px_1fr_30px] gap-2 items-center">
            <input
              type="text"
              value={tag.key}
              placeholder="Anahtar"
              onChange={(e) => {
                const next = [...tags];
                next[idx] = { ...tag, key: e.target.value };
                setTags(next);
              }}
              className="h-7 px-2 rounded-[4px] bg-[#13161F] border border-[#262B38] text-[12px] font-mono-num text-[#ECEEF2]"
            />
            <input
              type="text"
              value={tag.value}
              placeholder="Değer"
              onChange={(e) => {
                const next = [...tags];
                next[idx] = { ...tag, value: e.target.value };
                setTags(next);
              }}
              className="h-7 px-2 rounded-[4px] bg-[#0F1117] border border-[#262B38] text-[12px] font-mono-num text-[#ECEEF2]"
            />
            <button
              type="button"
              onClick={() => setTags(tags.filter((_, i) => i !== idx))}
              className="w-7 h-7 rounded flex items-center justify-center text-[#7A8090] hover:text-[#F87171] hover:bg-[#161923] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
        {tags.length === 0 && (
          <div className="text-[12px] text-[#555B69] py-4">
            Henüz etiket tanımlanmamış. Eklemek için &quot;Etiket Ekle&quot; butonuna basın.
          </div>
        )}
      </div>
    </div>
  );
}
