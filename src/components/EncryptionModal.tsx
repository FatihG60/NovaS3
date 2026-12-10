import { useState } from "react";
import { Lock, X } from "lucide-react";
import { saveFileDialog } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";

export function EncryptionModal() {
  const { open, mode, targetKey, localPaths } = useNovaStore((s) => s.encryptionModal);
  const closeEncryptionModal = useNovaStore((s) => s.closeEncryptionModal);
  const startUploadFiles = useNovaStore((s) => s.startUploadFiles);
  const startDownloadObject = useNovaStore((s) => s.startDownloadObject);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError("Parola boş bırakılamaz.");
      return;
    }
    if (mode === "upload" && password !== confirm) {
      setError("Parolalar eşleşmiyor.");
      return;
    }
    setError("");
    const pwd = password;
    setPassword("");
    setConfirm("");
    closeEncryptionModal();

    if (mode === "upload") {
      await startUploadFiles(localPaths, pwd);
    } else {
      const baseName = (targetKey.split("/").pop() || "dosya").replace(/\.enc$/i, "");
      const savePath = await saveFileDialog(baseName);
      if (savePath) {
        await startDownloadObject(targetKey, savePath, pwd);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={closeEncryptionModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[8px] bg-[#0F1117] border border-[#262B38] shadow-2xl overflow-hidden"
      >
        <div className="h-10 px-4 border-b border-[#1C202B] bg-[#0A0B0E] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#ECEEF2]">
            <Lock className="w-4 h-4 text-[#3B82F6]" />
            <span>
              {mode === "upload"
                ? "AES-256-GCM (NS3G) Şifreli Yükleme"
                : "Şifreli Nesneyi Çöz ve İndir"}
            </span>
          </div>
          <button
            type="button"
            onClick={closeEncryptionModal}
            className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3 text-[12px]">
          <div className="p-2.5 rounded-[5px] bg-[#13161F] border border-[#1C202B] text-[11.5px] text-[#9499A6]">
            {mode === "upload" ? (
              <span>
                <strong className="text-[#ECEEF2]">{localPaths.length} dosya</strong> 64 KiB
                bloklar halinde Argon2id + AES-256-GCM (NS3G v2) ile şifrelenerek yüklenecek.
              </span>
            ) : (
              <span className="font-mono-num break-all text-[#ECEEF2]">{targetKey}</span>
            )}
          </div>

          <div>
            <label className="block text-[11px] text-[#7A8090] mb-1">Şifreleme Parolası</label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2]"
            />
          </div>

          {mode === "upload" && (
            <div>
              <label className="block text-[11px] text-[#7A8090] mb-1">Parolayı Onayla</label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2]"
              />
            </div>
          )}

          {error && <div className="text-[11.5px] text-[#FCA5A5]">{error}</div>}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeEncryptionModal}
              className="h-8 px-3 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[#9499A6] cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="h-8 px-4 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium cursor-pointer"
            >
              {mode === "upload" ? "Şifrele ve Yükle" : "Çöz ve İndir"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
