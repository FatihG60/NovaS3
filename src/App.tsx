import { useEffect } from "react";
import "./index.css";
import { X } from "lucide-react";
import { onTransferProgress } from "./api/tauri";
import { AccountModal } from "./components/AccountModal";
import { AnalyticsModal } from "./components/AnalyticsModal";
import { CommandPalette } from "./components/CommandPalette";
import { EncryptionModal } from "./components/EncryptionModal";
import { InspectorPane } from "./components/InspectorPane";
import { ObjectExplorer } from "./components/ObjectExplorer";
import { PresignedModal } from "./components/PresignedModal";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { useNovaStore } from "./store/useNovaStore";

export default function App() {
  const initialize = useNovaStore((s) => s.initialize);
  const applyTransferUpdate = useNovaStore((s) => s.applyTransferUpdate);
  const setCommandPaletteOpen = useNovaStore((s) => s.setCommandPaletteOpen);
  const toasts = useNovaStore((s) => s.toasts);
  const dismissToast = useNovaStore((s) => s.dismissToast);

  useEffect(() => {
    void initialize();

    let unlisten: (() => void) | undefined;
    void onTransferProgress((task) => {
      applyTransferUpdate(task);
    }).then((fn) => {
      unlisten = fn;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!useNovaStore.getState().commandPaletteOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlisten?.();
    };
  }, [initialize, applyTransferUpdate, setCommandPaletteOpen]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0A0B0E] text-[#ECEEF2] overflow-hidden">
      <TitleBar />

      <div className="flex-1 min-h-0 flex">
        <Sidebar />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          <ObjectExplorer />
          <InspectorPane />
        </main>
      </div>

      {/* Modals */}
      <AccountModal />
      <EncryptionModal />
      <AnalyticsModal />
      <CommandPalette />
      <PresignedModal />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-1.5 max-w-[360px]">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`px-3 py-2 rounded-[6px] border shadow-lg flex items-center justify-between gap-2 text-[12px] ${
                toast.kind === "error"
                  ? "bg-[#2A1619] border-[#7F1D1D] text-[#FCA5A5]"
                  : toast.kind === "success"
                    ? "bg-[#131C18] border-[#166534] text-[#86EFAC]"
                    : "bg-[#13161F] border-[#262B38] text-[#ECEEF2]"
              }`}
            >
              <span className="truncate">{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="text-[#7A8090] hover:text-[#ECEEF2] shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
