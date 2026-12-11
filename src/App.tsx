import { useEffect } from "react";
import "./index.css";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { onTransferProgress } from "./api/tauri";
import { AccountModal } from "./components/AccountModal";
import { AnalyticsModal } from "./components/AnalyticsModal";
import { CommandPalette } from "./components/CommandPalette";
import { EncryptionModal } from "./components/EncryptionModal";
import { InspectorPane } from "./components/InspectorPane";
import { ObjectExplorer } from "./components/ObjectExplorer";
import { PresignedModal } from "./components/PresignedModal";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { useNovaStore } from "./store/useNovaStore";

export default function App() {
  const initialize = useNovaStore((s) => s.initialize);
  const applyTransferUpdate = useNovaStore((s) => s.applyTransferUpdate);
  const setCommandPaletteOpen = useNovaStore((s) => s.setCommandPaletteOpen);
  const toggleSidebar = useNovaStore((s) => s.toggleSidebar);
  const toggleInspector = useNovaStore((s) => s.toggleInspector);
  const inspectorOpen = useNovaStore((s) => s.inspectorOpen);
  const inspectorMaximized = useNovaStore((s) => s.inspectorMaximized);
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
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const state = useNovaStore.getState();
      const anyBlockingModalOpen =
        state.accountModal.open ||
        state.encryptionModal.open ||
        state.analyticsModalOpen ||
        state.presignedModal.open;
      if (anyBlockingModalOpen) return;

      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!state.commandPaletteOpen);
        return;
      }

      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(target.closest(".monaco-editor")));
      if (inEditable) return;

      if (key === "b") {
        e.preventDefault();
        toggleSidebar();
      } else if (key === "j") {
        e.preventDefault();
        toggleInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlisten?.();
    };
  }, [initialize, applyTransferUpdate, setCommandPaletteOpen, toggleSidebar, toggleInspector]);

  const hideExplorer = inspectorOpen && inspectorMaximized;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0A0B0F] text-[#EEF0F4] overflow-hidden">
      <TitleBar />

      <div className="flex-1 min-h-0 flex">
        <Sidebar />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {!hideExplorer && <ObjectExplorer />}
          <InspectorPane />
        </main>
      </div>

      <StatusBar />

      {/* Modals */}
      <AccountModal />
      <EncryptionModal />
      <AnalyticsModal />
      <CommandPalette />
      <PresignedModal />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-8 right-4 z-50 flex flex-col gap-1.5 max-w-[380px]">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`animate-toast-in px-3 py-2 rounded-[6px] border shadow-xl flex items-start justify-between gap-2.5 text-[12px] ${
                toast.kind === "error"
                  ? "bg-[#221316] border-[#7F1D1D] text-[#FCA5A5]"
                  : toast.kind === "success"
                    ? "bg-[#111D17] border-[#166534] text-[#86EFAC]"
                    : "bg-[#141720] border-[#2A3142] text-[#EEF0F4]"
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {toast.kind === "error" ? (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                ) : toast.kind === "success" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#4ADE80]" />
                ) : (
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#3B82F6]" />
                )}
                <span className="line-clamp-2 break-words">{toast.text}</span>
              </div>
              <button
                type="button"
                aria-label="Bildirimi Kapat"
                onClick={() => dismissToast(toast.id)}
                className="text-[#98A0B0] hover:text-[#EEF0F4] shrink-0 mt-0.5 cursor-pointer"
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
