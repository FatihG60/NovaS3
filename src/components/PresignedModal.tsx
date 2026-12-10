import { Check, Copy, Link2, X } from "lucide-react";
import { useState } from "react";
import { useNovaStore } from "../store/useNovaStore";

export function PresignedModal() {
  const { open, key, url, expiresSeconds } = useNovaStore((s) => s.presignedModal);
  const closePresignedModal = useNovaStore((s) => s.closePresignedModal);
  const createPresignedUrlModal = useNovaStore((s) => s.createPresignedUrlModal);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors in headless mode
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={closePresignedModal}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] rounded-[8px] bg-[#0F1117] border border-[#262B38] shadow-2xl overflow-hidden"
      >
        <div className="h-10 px-4 border-b border-[#1C202B] bg-[#0A0B0E] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#ECEEF2]">
            <Link2 className="w-4 h-4 text-[#3B82F6]" />
            <span>Presigned URL (SigV4)</span>
          </div>
          <button
            type="button"
            onClick={closePresignedModal}
            className="w-6 h-6 rounded hover:bg-[#161923] flex items-center justify-center text-[#7A8090] hover:text-[#ECEEF2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-num text-[#9499A6] truncate">{key}</span>
            <select
              value={expiresSeconds}
              onChange={(e) =>
                void createPresignedUrlModal(key, Number.parseInt(e.target.value, 10) || 3600)
              }
              className="h-7 px-2 rounded bg-[#0A0B0E] border border-[#262B38] text-[#ECEEF2] font-mono-num text-[11.5px]"
            >
              <option value={300}>5 Dakika</option>
              <option value={3600}>1 Saat</option>
              <option value={86400}>24 Saat</option>
              <option value={604800}>7 Gün</option>
            </select>
          </div>

          <textarea
            readOnly
            rows={4}
            value={url}
            className="w-full p-2.5 rounded-[5px] bg-[#0A0B0E] border border-[#262B38] font-mono-num text-[11.5px] text-[#ECEEF2] resize-none"
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closePresignedModal}
              className="h-8 px-3 rounded-[5px] bg-[#13161F] hover:bg-[#161923] border border-[#262B38] text-[#9499A6] cursor-pointer"
            >
              Kapat
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="h-8 px-3.5 rounded-[5px] bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? "Kopyalandı" : "URL'yi Kopyala"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
