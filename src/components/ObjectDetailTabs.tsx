import { useEffect, useRef, useState } from "react";
import { FileCode2, History, Plus, RefreshCw, RotateCcw, Save, Shield, Tag, Trash2 } from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";
import type { S3AclGrant, S3MetadataEntry, S3TagEntry } from "../types/s3";
import { formatBytes, formatDateShort } from "./format";

type KeyedMeta = S3MetadataEntry & { _uid: number };
type KeyedTag = S3TagEntry & { _uid: number };

export function HeadersTab() {
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectMetadata = useNovaStore((s) => s.objectMetadata);
  const loadMetadata = useNovaStore((s) => s.loadMetadata);
  const saveMetadata = useNovaStore((s) => s.saveMetadata);

  const uidRef = useRef(1);
  const [entries, setEntries] = useState<KeyedMeta[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    setEntries(objectMetadata.map((m) => ({ ...m, _uid: uidRef.current++ })));
    setIsDirty(false);
  }, [objectMetadata]);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <FileCode2 className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">HTTP başlıklarını düzenlemek için bir dosya seçin.</span>
      </div>
    );
  }

  const handleSave = async () => {
    const ok = await saveMetadata(entries.map(({ _uid: _ignored, ...rest }) => rest));
    if (ok) setIsDirty(false);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between gap-2">
        <span className="text-[12px] font-mono-num text-[#98A0B0] truncate">
          {selectedObject.key}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {isDirty && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-[#FCD34D] mr-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FCD34D]" />
              <span>Kaydedilmedi</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setEntries([
                ...entries,
                { key: "x-amz-meta-custom", value: "", category: "User", _uid: uidRef.current++ },
              ]);
              setIsDirty(true);
            }}
            className="h-6 px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Başlık Ekle</span>
          </button>
          <button
            type="button"
            title="Yenile"
            onClick={() => void loadMetadata()}
            className="h-6 px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Kaydet</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {entries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-[#98A0B0] py-6">
            <span className="text-[12px]">Bu nesnede özel HTTP başlığı bulunamadı.</span>
            <button
              type="button"
              onClick={() => {
                setEntries([
                  { key: "x-amz-meta-custom", value: "", category: "User", _uid: uidRef.current++ },
                ]);
                setIsDirty(true);
              }}
              className="h-7 px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11.5px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Başlık Ekle</span>
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-[220px_1fr_90px_30px] gap-2 px-0.5 text-[10.5px] uppercase tracking-wider text-[#848D9F] font-medium">
              <span>Anahtar</span>
              <span>Değer</span>
              <span className="text-center">Kategori</span>
              <span />
            </div>
            {entries.map((entry, idx) => (
              <div key={entry._uid} className="grid grid-cols-[220px_1fr_90px_30px] gap-2 items-center">
                <input
                  type="text"
                  value={entry.key}
                  onChange={(e) => {
                    const next = [...entries];
                    next[idx] = { ...entry, key: e.target.value };
                    setEntries(next);
                    setIsDirty(true);
                  }}
                  className="h-7 px-2 rounded-[4px] bg-[#141720] border border-[#2A3142] text-[12px] font-mono-num text-[#EEF0F4]"
                />
                <input
                  type="text"
                  value={entry.value}
                  onChange={(e) => {
                    const next = [...entries];
                    next[idx] = { ...entry, value: e.target.value };
                    setEntries(next);
                    setIsDirty(true);
                  }}
                  className="h-7 px-2 rounded-[4px] bg-[#0E1016] border border-[#2A3142] text-[12px] font-mono-num text-[#EEF0F4]"
                />
                <span className="text-[10.5px] font-mono-num text-[#98A0B0] text-center">
                  {entry.category}
                </span>
                <button
                  type="button"
                  title="Başlığı Sil"
                  onClick={() => {
                    setEntries(entries.filter((_, i) => i !== idx));
                    setIsDirty(true);
                  }}
                  className="w-7 h-7 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#FCA5A5] hover:bg-[#221316] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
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
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <Shield className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">ACL izinlerini görüntülemek için bir dosya seçin.</span>
      </div>
    );
  }

  const togglePerm = (
    idx: number,
    field: "read" | "write" | "readAcp" | "writeAcp" | "fullControl",
  ) => {
    const next = [...grants];
    next[idx] = { ...next[idx], [field]: !next[idx][field] };
    setGrants(next);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void saveAcl("private", grants)}
            className="h-6 px-2.5 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] cursor-pointer"
          >
            Ön Ayar: Private
          </button>
          <button
            type="button"
            onClick={() => void saveAcl("public-read", grants)}
            className="h-6 px-2.5 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] cursor-pointer"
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
          <thead className="sticky top-0 bg-[#0E1016] border-b border-[#1D2230] text-[11px] uppercase text-[#848D9F]">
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
              <tr key={idx} className="border-b border-[#151822] hover:bg-[#171B26]">
                <td className="px-3 py-2">
                  <div className="text-[#EEF0F4]">{g.grantee}</div>
                  <div className="text-[10.5px] font-mono-num text-[#848D9F]">{g.description}</div>
                </td>
                <td className="px-2 py-2 font-mono-num text-[11px] text-[#98A0B0]">
                  {g.granteeType}
                </td>
                {(["read", "write", "readAcp", "writeAcp", "fullControl"] as const).map((field) => (
                  <td key={field} className="px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={g[field]}
                      onChange={() => togglePerm(idx, field)}
                      className="accent-[#3B82F6] cursor-pointer"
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
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <History className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">Sürüm geçmişini görmek için bir dosya seçin.</span>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between">
        <span className="text-[12px] font-mono-num text-[#98A0B0] truncate">
          {selectedObject.key} ({objectVersions.length} sürüm)
        </span>
        <button
          type="button"
          onClick={() => void loadVersions()}
          className="h-6 px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Yenile</span>
        </button>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 bg-[#0E1016] border-b border-[#1D2230] text-[11px] uppercase text-[#848D9F]">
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
              <tr key={v.versionId} className="border-b border-[#151822] hover:bg-[#171B26]">
                <td className="px-3 py-1.5 font-mono-num text-[#EEF0F4]">{v.versionId}</td>
                <td className="px-2 py-1.5">
                  {v.isLatest ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#18253C] border border-[#3B82F6]/40 text-[10.5px] text-[#93C5FD]">
                      Güncel
                    </span>
                  ) : v.isDeleteMarker ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#221316] border border-[#7F1D1D] text-[10.5px] text-[#FCA5A5]">
                      DeleteMarker
                    </span>
                  ) : (
                    <span className="text-[11px] text-[#98A0B0]">Eski</span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right font-mono-num text-[#98A0B0]">
                  {formatBytes(v.size)}
                </td>
                <td className="px-2 py-1.5 font-mono-num text-[#98A0B0]">{v.etag}</td>
                <td className="px-2 py-1.5 font-mono-num text-[#98A0B0]">
                  {formatDateShort(v.lastModified)}
                </td>
                <td className="px-3 py-1.5 text-right space-x-1">
                  {!v.isLatest && !v.isDeleteMarker && (
                    <button
                      type="button"
                      onClick={() => void restoreVersion(v.versionId)}
                      className="h-6 px-2 rounded bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Geri Yükle</span>
                    </button>
                  )}
                  <button
                    type="button"
                    title="Sürümü Sil"
                    onClick={() => void deleteVersion(v.versionId)}
                    className="h-6 px-2 rounded bg-[#141720] hover:bg-[#221316] border border-[#2A3142] text-[11px] text-[#FCA5A5] inline-flex items-center gap-1 cursor-pointer"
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

  const uidRef = useRef(1);
  const [tags, setTags] = useState<KeyedTag[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    setTags(objectTags.map((t) => ({ ...t, _uid: uidRef.current++ })));
    setIsDirty(false);
  }, [objectTags]);

  if (!selectedObject || selectedObject.isFolder) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-[#98A0B0] gap-1.5">
        <Tag className="w-6 h-6 text-[#848D9F] opacity-70" />
        <span className="text-[12px]">S3 etiketlerini düzenlemek için bir dosya seçin.</span>
      </div>
    );
  }

  const handleSave = async () => {
    const clean = tags
      .filter((t) => t.key.trim().length > 0)
      .map(({ _uid: _ignored, ...rest }) => rest);
    const ok = await saveTags(clean);
    if (ok) setIsDirty(false);
  };

  return (
    <div className="h-full flex flex-col bg-[#0A0B0F]">
      <div className="h-[34px] shrink-0 px-3 border-b border-[#1D2230] bg-[#0E1016] flex items-center justify-between gap-2">
        <span className="text-[12px] font-mono-num text-[#98A0B0] truncate">
          x-amz-tagging · {selectedObject.key}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {isDirty && (
            <span className="inline-flex items-center gap-1 text-[10.5px] text-[#FCD34D] mr-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FCD34D]" />
              <span>Kaydedilmedi</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setTags([...tags, { key: "", value: "", _uid: uidRef.current++ }]);
              setIsDirty(true);
            }}
            className="h-6 px-2 rounded-[4px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>Etiket Ekle</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="h-6 px-2.5 rounded-[4px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3 h-3" />
            <span>Etiketleri Kaydet</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {tags.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-[#98A0B0] py-6">
            <span className="text-[12px]">Henüz etiket tanımlanmamış.</span>
            <button
              type="button"
              onClick={() => {
                setTags([{ key: "", value: "", _uid: uidRef.current++ }]);
                setIsDirty(true);
              }}
              className="h-7 px-2.5 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11.5px] text-[#EEF0F4] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Etiket Ekle</span>
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-[220px_1fr_30px] gap-2 px-0.5 text-[10.5px] uppercase tracking-wider text-[#848D9F] font-medium">
              <span>Anahtar</span>
              <span>Değer</span>
              <span />
            </div>
            {tags.map((tag, idx) => (
              <div key={tag._uid} className="grid grid-cols-[220px_1fr_30px] gap-2 items-center">
                <input
                  type="text"
                  value={tag.key}
                  placeholder="Anahtar"
                  onChange={(e) => {
                    const next = [...tags];
                    next[idx] = { ...tag, key: e.target.value };
                    setTags(next);
                    setIsDirty(true);
                  }}
                  className="h-7 px-2 rounded-[4px] bg-[#141720] border border-[#2A3142] text-[12px] font-mono-num text-[#EEF0F4] placeholder:text-[#848D9F]"
                />
                <input
                  type="text"
                  value={tag.value}
                  placeholder="Değer"
                  onChange={(e) => {
                    const next = [...tags];
                    next[idx] = { ...tag, value: e.target.value };
                    setTags(next);
                    setIsDirty(true);
                  }}
                  className="h-7 px-2 rounded-[4px] bg-[#0E1016] border border-[#2A3142] text-[12px] font-mono-num text-[#EEF0F4] placeholder:text-[#848D9F]"
                />
                <button
                  type="button"
                  title="Etiketi Sil"
                  onClick={() => {
                    setTags(tags.filter((_, i) => i !== idx));
                    setIsDirty(true);
                  }}
                  className="w-7 h-7 rounded flex items-center justify-center text-[#98A0B0] hover:text-[#FCA5A5] hover:bg-[#221316] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
