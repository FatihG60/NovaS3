import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BarChart3,
  Copy,
  DatabaseZap,
  Minus,
  PanelBottom,
  PanelLeft,
  Search,
  Square,
  X,
} from "lucide-react";
import { isTauriRuntime } from "../api/tauri";
import { useNovaStore } from "../store/useNovaStore";

export function TitleBar() {
  const accounts = useNovaStore((s) => s.accounts);
  const activeAccountId = useNovaStore((s) => s.activeAccountId);
  const activeBucket = useNovaStore((s) => s.activeBucket);
  const sidebarCollapsed = useNovaStore((s) => s.sidebarCollapsed);
  const inspectorOpen = useNovaStore((s) => s.inspectorOpen);
  const inspectorTab = useNovaStore((s) => s.inspectorTab);
  const minioTelemetry = useNovaStore((s) => s.minioTelemetry);

  const toggleSidebar = useNovaStore((s) => s.toggleSidebar);
  const toggleInspector = useNovaStore((s) => s.toggleInspector);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const openAnalyticsModal = useNovaStore((s) => s.openAnalyticsModal);
  const setCommandPaletteOpen = useNovaStore((s) => s.setCommandPaletteOpen);

  const [isMaximized, setIsMaximized] = useState(false);

  const activeAccount = accounts.find((a) => a.id === activeAccountId) ?? null;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setIsMaximized).catch(() => {});
    let unlisten: (() => void) | undefined;
    void win
      .onResized(() => {
        void win.isMaximized().then(setIsMaximized).catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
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

  const isDuckDbActive = inspectorOpen && inspectorTab === "duckdb";

  return (
    <header
      data-tauri-drag-region
      className="h-[38px] shrink-0 bg-[#0A0B0F] border-b border-[#1D2230] flex items-center justify-between px-2.5 select-none gap-3"
    >
      {/* Left: Sidebar Toggle + NovaS3 3-Layer Hex Mark + Active Context */}
      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={toggleSidebar}
          title="Kenar Çubuğunu Göster/Gizle (Ctrl+B)"
          aria-label="Kenar Çubuğunu Göster/Gizle"
          className={`w-7 h-7 rounded-[5px] flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            !sidebarCollapsed
              ? "text-[#EEF0F4] hover:bg-[#171B26]"
              : "text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#171B26]"
          }`}
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <div data-tauri-drag-region className="flex items-center gap-2 shrink-0">
          <div
            data-tauri-drag-region
            className="w-[22px] h-[22px] rounded-[5px] bg-[#141720] border border-[#2A3142] flex items-center justify-center shrink-0"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M8 1.5L13.5 4.2L8 6.9L2.5 4.2L8 1.5Z"
                fill="#3B82F6"
                fillOpacity="0.28"
                stroke="#CBD5E1"
                strokeWidth="1.15"
                strokeLinejoin="round"
              />
              <path
                d="M2.5 8L8 10.7L13.5 8"
                stroke="#60A5FA"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M2.5 11.6L8 14.3L13.5 11.6"
                stroke="#94A3B8"
                strokeWidth="1.15"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span
            data-tauri-drag-region
            className="text-[13px] font-semibold tracking-tight text-[#EEF0F4]"
          >
            NovaS3
          </span>
        </div>

        {(activeAccount || activeBucket) && (
          <div
            data-tauri-drag-region
            className="hidden lg:flex items-center gap-1.5 pl-2.5 ml-0.5 border-l border-[#1D2230] text-[11.5px] text-[#98A0B0] truncate max-w-[320px]"
          >
            {activeAccount && (
              <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-[4px] bg-[#141720] border border-[#1D2230] text-[#EEF0F4] text-[11px] truncate">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    minioTelemetry?.online ? "bg-[#22C55E]" : "bg-[#3B82F6]"
                  }`}
                />
                <span className="truncate max-w-[150px]">{activeAccount.name}</span>
              </span>
            )}
            {activeBucket && (
              <span className="font-mono-num text-[11px] text-[#98A0B0] truncate">
                {activeBucket}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Center: Tactile Command Palette Trigger */}
      <div data-tauri-drag-region className="flex-1 flex justify-center min-w-0 px-2">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="h-[26px] w-full max-w-[340px] px-2.5 rounded-[6px] bg-[#141720] hover:bg-[#1A1F2B] border border-[#2A3142] text-[11.5px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center justify-between gap-2 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#848D9F] shrink-0" />
            <span className="truncate">Komut, kova veya nesne ara...</span>
          </span>
          <kbd className="text-[10px] font-mono-num text-[#98A0B0] bg-[#0A0B0F] border border-[#1D2230] rounded px-1.5 py-px shrink-0">
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right: Workspace Tools + Window Caption Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => void openAnalyticsModal()}
          disabled={!activeBucket}
          title="Depolama ve Maliyet Analizi"
          className="h-[26px] px-2.5 rounded-[5px] hover:bg-[#171B26] border border-transparent hover:border-[#1D2230] disabled:opacity-40 text-[11.5px] text-[#98A0B0] hover:text-[#EEF0F4] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <BarChart3 className="w-3.5 h-3.5 text-[#98A0B0]" />
          <span className="hidden md:inline">Analiz</span>
        </button>

        <button
          type="button"
          onClick={() => setInspectorTab("duckdb")}
          title="DuckDB SQL Lab"
          className={`h-[26px] px-2.5 rounded-[5px] border text-[11.5px] flex items-center gap-1.5 transition-colors cursor-pointer ${
            isDuckDbActive
              ? "bg-[#18253C] border-[#3B82F6]/40 text-[#EEF0F4]"
              : "border-transparent hover:bg-[#171B26] hover:border-[#1D2230] text-[#98A0B0] hover:text-[#EEF0F4]"
          }`}
        >
          <DatabaseZap className="w-3.5 h-3.5 text-[#3B82F6]" />
          <span className="hidden sm:inline">DuckDB SQL</span>
        </button>

        <button
          type="button"
          onClick={toggleInspector}
          title="İnceleme Panelini Göster/Gizle (Ctrl+J)"
          aria-label="İnceleme Panelini Göster/Gizle"
          className={`w-7 h-[26px] rounded-[5px] border flex items-center justify-center transition-colors cursor-pointer ${
            inspectorOpen
              ? "bg-[#141720] border-[#2A3142] text-[#EEF0F4]"
              : "border-transparent text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#171B26]"
          }`}
        >
          <PanelBottom className="w-3.5 h-3.5" />
        </button>

        {/* Window Caption Controls */}
        <div className="flex items-center ml-1.5 pl-1.5 border-l border-[#1D2230]">
          <button
            type="button"
            title="Küçült"
            aria-label="Küçült"
            onClick={handleMinimize}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#171B26] transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={isMaximized ? "Önceki Boyut" : "Ekranı Kapla"}
            aria-label={isMaximized ? "Önceki Boyut" : "Ekranı Kapla"}
            onClick={() => void handleToggleMaximize()}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#171B26] transition-colors cursor-pointer"
          >
            {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            title="Kapat"
            aria-label="Kapat"
            onClick={handleClose}
            className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[#98A0B0] hover:text-white hover:bg-[#DC2626] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
