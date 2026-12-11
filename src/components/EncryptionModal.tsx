import { useEffect, useState } from "react";
import { Check, Eye, EyeOff, Lock, X } from "lucide-react";
import { saveFileDialog } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";

export function EncryptionModal() {
  const { open, mode, targetKey, localPaths } = useNovaStore((s) => s.encryptionModal);
  const closeEncryptionModal = useNovaStore((s) => s.closeEncryptionModal);
  const startUploadFiles = useNovaStore((s) => s.startUploadFiles);
  const startDownloadObject = useNovaStore((s) => s.startDownloadObject);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setShowPassword(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeEncryptionModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeEncryptionModal]);

  if (!open) return null;

  const passwordsMatch = mode === "upload" && password.length > 0 && password === confirm;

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
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={closeEncryptionModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[8px] bg-[#0E1016] border border-[#2A3142] shadow-2xl overflow-hidden animate-modal-in"
      >
        <div className="h-10 px-4 border-b border-[#1D2230] bg-[#0A0B0F] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#EEF0F4]">
            <Lock className="w-4 h-4 text-[#3B82F6]" />
            <span>
              {mode === "upload"
                ? "AES-256-GCM (NS3G) Şifreli Yükleme"
                : "Şifreli Nesneyi Çöz ve İndir"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Kapat"
            onClick={closeEncryptionModal}
            className="w-6 h-6 rounded hover:bg-[#1A1F2B] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3 text-[12px]">
          <div className="p-2.5 rounded-[5px] bg-[#141720] border border-[#1D2230] text-[11.5px] text-[#98A0B0]">
            {mode === "upload" ? (
              <span>
                <strong className="text-[#EEF0F4]">{localPaths.length} dosya</strong> 64 KiB
                bloklar halinde Argon2id + AES-256-GCM (NS3G v2) ile şifrelenerek yüklenecek.
              </span>
            ) : (
              <span className="font-mono-num break-all text-[#EEF0F4]">{targetKey}</span>
            )}
          </div>

          <div>
            <label className="block text-[11px] text-[#98A0B0] mb-1">Şifreleme Parolası</label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-8 pl-2.5 pr-8 rounded-[5px] bg-[#0A0B0F] border border-[#2A3142] text-[#EEF0F4]"
              />
              <button
                type="button"
                aria-label={showPassword ? "Parolayı Gizle" : "Parolayı Göster"}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {mode === "upload" && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-[#98A0B0]">Parolayı Onayla</label>
                {confirm.length > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10.5px] ${
                      passwordsMatch ? "text-[#86EFAC]" : "text-[#FCA5A5]"
                    }`}
                  >
                    {passwordsMatch && <Check className="w-3 h-3" />}
                    <span>{passwordsMatch ? "Eşleşiyor" : "Eşleşmiyor"}</span>
                  </span>
                )}
              </div>
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full h-8 px-2.5 rounded-[5px] bg-[#0A0B0F] border border-[#2A3142] text-[#EEF0F4]"
              />
            </div>
          )}

          {error && <div className="text-[11.5px] text-[#FCA5A5]">{error}</div>}

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeEncryptionModal}
              className="h-8 px-3 rounded-[5px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[#98A0B0] hover:text-[#EEF0F4] cursor-pointer"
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
