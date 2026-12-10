import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BarChart3,
  Command,
  DatabaseZap,
  FolderSync,
  Minus,
  Plus,
  ShieldCheck,
  Square,
  Copy,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";

export function TitleBar() {
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const currentPrefix = useNovaStore((s) => s.currentPrefix);
  const openAccountModal = useNovaStore((s) => s.openAccountModal);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const openAnalyticsModal = useNovaStore((s) => s.openAnalyticsModal);
  const setCommandPaletteOpen = useNovaStore((s) => s.setCommandPaletteOpen);

  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
  }, []);

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    const max = await win.isMaximized();
    setIsMaximized(max);
  };

  const handleClose = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().close();
  };

  return (
    <header
      data-tauri-drag-region
      className="h-[38px] shrink-0 bg-[#0A0B0E] border-b border-[#1C202B] flex items-center justify-between px-3 select-none"
    >
      {/* Left: App Icon + Name + Active Path Context */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0">
        <div
          data-tauri-drag-region
          className="w-5 h-5 rounded-[4px] bg-[#13161F] border border-[#262B38] flex items-center justify-center shrink-0"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M8 1.5L14 5V11L8 14.5L2 11V5L8 1.5Z"
              stroke="#3B82F6"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M8 5.2L11 7V10.5L8 12.3L5 10.5V7L8 5.2Z"
              fill="#3B82F6"
              fillOpacity="0.25"
              stroke="#ECEEF2"
              strokeWidth="1.1"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <span data-tauri-drag-region className="text-[13px] font-semibold tracking-tight text-[#ECEEF2]">
          NovaS3
        </span>

        {activeBucket && (
          <div
            data-tauri-drag-region
            className="hidden sm:flex items-center gap-1.5 pl-2 ml-1 border-l border-[#1C202B] text-[11.5px] font-mono-num text-[#7A8090] truncate max-w-[340px]"
          >
            <span className="text-[#555B69]">s3://</span>
            <span className="text-[#ECEEF2]">{activeBucket}</span>
            {currentPrefix && <span className="truncate">/{currentPrefix}</span>}
          </div>
        )}
      </div>

      {/* Center / Right Action Strip */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => openAccountModal(null)}
          className="h-[26px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[11.5px] text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 text-[#7A8090]" />
          <span>Hesap Ekle</span>
        </button>

        <button
          type="button"
          onClick={() => setInspectorTab("bucket-config")}
          className="h-[26px] px-2.5 rounded-[5px] hover:bg-[#161923] border border-transparent hover:border-[#1C202B] text-[11.5px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#7A8090]" />
          <span className="hidden md:inline">Kova Politikaları</span>
        </button>

        <button
          type="button"
          onClick={() => setInspectorTab("sync")}
          className="h-[26px] px-2.5 rounded-[5px] hover:bg-[#161923] border border-transparent hover:border-[#1C202B] text-[11.5px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <FolderSync className="w-3.5 h-3.5 text-[#7A8090]" />
          <span className="hidden lg:inline">Klasör Eşitleme</span>
        </button>

        <button
          type="button"
          onClick={() => void openAnalyticsModal()}
          className="h-[26px] px-2.5 rounded-[5px] hover:bg-[#161923] border border-transparent hover:border-[#1C202B] text-[11.5px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <BarChart3 className="w-3.5 h-3.5 text-[#7A8090]" />
          <span className="hidden lg:inline">Depolama Analizi</span>
        </button>

        <button
          type="button"
          onClick={() => setInspectorTab("duckdb")}
          className="h-[26px] px-2.5 rounded-[5px] hover:bg-[#161923] border border-transparent hover:border-[#1C202B] text-[11.5px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <DatabaseZap className="w-3.5 h-3.5 text-[#3B82F6]" />
          <span>DuckDB SQL</span>
        </button>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="h-[26px] px-2.5 rounded-[5px] bg-[#13161F] hover:bg-[#191D28] border border-[#1C202B] text-[11.5px] text-[#9499A6] hover:text-[#ECEEF2] flex items-center gap-1.5 transition-colors cursor-pointer ml-0.5"
        >
          <Command className="w-3.5 h-3.5 text-[#7A8090]" />
          <span className="hidden sm:inline">Komutlar</span>
          <kbd className="text-[10px] font-mono-num text-[#7A8090] bg-[#0A0B0E] border border-[#1C202B] rounded px-1 py-0.2">
            Ctrl+K
          </kbd>
        </button>

        {/* Window Caption Controls */}
        <div className="flex items-center ml-2 pl-2 border-l border-[#1C202B]">
          <button
            type="button"
            title="Küçült"
            onClick={handleMinimize}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={isMaximized ? "Önceki Boyut" : "Ekranı Kapla"}
            onClick={() => void handleToggleMaximize()}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#7A8090] hover:text-[#ECEEF2] hover:bg-[#161923] transition-colors cursor-pointer"
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            title="Kapat"
            onClick={handleClose}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#7A8090] hover:text-white hover:bg-[#DC2626] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
