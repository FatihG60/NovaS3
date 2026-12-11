import { useEffect, useRef } from "react";
import {
  Activity,
  ChevronDown,
  DatabaseZap,
  Eye,
  FileCode2,
  FolderSync,
  History,
  Maximize2,
  Minimize2,
  Settings2,
  Shield,
  Tag,
} from "lucide-react";
import { type InspectorTabId, useNovaStore } from "../store/useNovaStore";
import { BucketConfigPanel } from "./BucketConfigPanel";
import { DuckDbLab } from "./DuckDbLab";
import { AclTab, HeadersTab, TagsTab, VersionsTab } from "./ObjectDetailTabs";
import { PreviewTab } from "./PreviewTab";
import { SyncPanel } from "./SyncPanel";
import { TransferCliPanel } from "./TransferCliPanel";

const TABS: Array<{ id: InspectorTabId; label: string; icon: typeof Eye }> = [
  { id: "preview", label: "Önizleme", icon: Eye },
  { id: "duckdb", label: "DuckDB SQL", icon: DatabaseZap },
  { id: "headers", label: "Başlıklar", icon: FileCode2 },
  { id: "acl", label: "ACL", icon: Shield },
  { id: "versions", label: "Sürümler", icon: History },
  { id: "tags", label: "Etiketler", icon: Tag },
  { id: "bucket-config", label: "Kova Ayarları", icon: Settings2 },
  { id: "sync", label: "Eşitleme", icon: FolderSync },
  { id: "transfers", label: "Transfer & CLI", icon: Activity },
];

export function InspectorPane() {
  const inspectorOpen = useNovaStore((s) => s.inspectorOpen);
  const inspectorMaximized = useNovaStore((s) => s.inspectorMaximized);
  const inspectorTab = useNovaStore((s) => s.inspectorTab);
  const inspectorHeight = useNovaStore((s) => s.inspectorHeight);
  const selectedObject = useNovaStore((s) => s.selectedObject);
  const objectMetadata = useNovaStore((s) => s.objectMetadata);
  const objectVersions = useNovaStore((s) => s.objectVersions);
  const objectTags = useNovaStore((s) => s.objectTags);
  const transfers = useNovaStore((s) => s.transfers);

  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const setInspectorHeight = useNovaStore((s) => s.setInspectorHeight);
  const toggleInspector = useNovaStore((s) => s.toggleInspector);
  const toggleInspectorMaximized = useNovaStore((s) => s.toggleInspectorMaximized);

  const dragStartY = useRef(0);
  const dragStartHeight = useRef(inspectorHeight);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  if (!inspectorOpen) return null;

  const activeTransfers = transfers.filter(
    (t) => t.state === "Running" || t.state === "Queued",
  ).length;

  const getTabBadge = (id: InspectorTabId): number | null => {
    if (id === "transfers" && activeTransfers > 0) return activeTransfers;
    if (id === "headers" && objectMetadata.length > 0) return objectMetadata.length;
    if (id === "versions" && objectVersions.length > 0) return objectVersions.length;
    if (id === "tags" && objectTags.length > 0) return objectTags.length;
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (inspectorMaximized) return;
    e.preventDefault();
    dragStartY.current = e.clientY;
    dragStartHeight.current = inspectorHeight;
    document.body.classList.add("resizing-row");

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = dragStartY.current - moveEvent.clientY;
      setInspectorHeight(dragStartHeight.current + delta);
    };

    const cleanup = () => {
      document.body.classList.remove("resizing-row");
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", cleanup);
  };

  return (
    <section
      style={inspectorMaximized ? undefined : { height: `${inspectorHeight}px` }}
      className={`bg-[#0E1016] border-t border-[#1D2230] flex flex-col min-h-[180px] ${
        inspectorMaximized ? "flex-1 min-h-0" : "shrink-0"
      }`}
    >
      {/* Vertical Resize Handle with Centered Grip Bar */}
      {!inspectorMaximized && (
        <div
          onMouseDown={handleMouseDown}
          onDoubleClick={toggleInspectorMaximized}
          title="Sürükleyerek boyutlandır veya çift tıklayarak büyüt"
          className="group h-[6px] shrink-0 cursor-ns-resize flex items-center justify-center bg-[#0D0F15] hover:bg-[#141720] transition-colors"
        >
          <span className="w-10 h-[2px] rounded-full bg-[#2A3142] group-hover:bg-[#3B82F6] transition-colors" />
        </div>
      )}

      {/* Clean Horizontal Underline Tab Strip + Utility Actions */}
      <div className="h-[34px] shrink-0 border-b border-[#1D2230] bg-[#0D0F15] flex items-center justify-between px-2 gap-2">
        <div className="flex items-center h-full overflow-x-auto min-w-0">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = inspectorTab === tab.id;
            const badge = getTabBadge(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInspectorTab(tab.id)}
                className={`relative h-full px-2 flex items-center gap-1.5 text-[11.5px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? "text-[#EEF0F4] font-medium"
                    : "text-[#98A0B0] hover:text-[#EEF0F4]"
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 ${isActive ? "text-[#3B82F6]" : "text-[#848D9F]"}`}
                />
                <span>{tab.label}</span>
                {badge !== null && (
                  <span
                    className={`ml-0.5 px-1.5 py-px rounded-full text-[10px] font-mono-num ${
                      tab.id === "transfers"
                        ? "bg-[#3B82F6]/20 text-[#93C5FD]"
                        : "bg-[#141720] border border-[#2A3142] text-[#98A0B0]"
                    }`}
                  >
                    {badge}
                  </span>
                )}
                {isActive && (
                  <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#3B82F6] rounded-t" />
                )}
              </button>
            );
          })}
        </div>

        {/* Right Controls: Selected File Mini-Pill + Maximize + Collapse */}
        <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-[#1D2230]">
          {selectedObject && !selectedObject.isFolder && (
            <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded-[4px] bg-[#141720] border border-[#1D2230] text-[10.5px] font-mono-num text-[#98A0B0] max-w-[160px] truncate mr-1">
              {selectedObject.name}
            </span>
          )}
          <button
            type="button"
            onClick={toggleInspectorMaximized}
            title={inspectorMaximized ? "Normal Boyut" : "Paneli Tam Ekran Yap"}
            aria-label={inspectorMaximized ? "Normal Boyut" : "Paneli Tam Ekran Yap"}
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] transition-colors cursor-pointer"
          >
            {inspectorMaximized ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleInspector}
            title="Paneli Gizle (Ctrl+J)"
            aria-label="Paneli Gizle"
            className="w-6 h-6 rounded-[4px] flex items-center justify-center text-[#98A0B0] hover:text-[#EEF0F4] hover:bg-[#1A1F2B] transition-colors cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {inspectorTab === "preview" && <PreviewTab />}
        {inspectorTab === "duckdb" && <DuckDbLab />}
        {inspectorTab === "headers" && <HeadersTab />}
        {inspectorTab === "acl" && <AclTab />}
        {inspectorTab === "versions" && <VersionsTab />}
        {inspectorTab === "tags" && <TagsTab />}
        {inspectorTab === "bucket-config" && <BucketConfigPanel />}
        {inspectorTab === "sync" && <SyncPanel />}
        {inspectorTab === "transfers" && <TransferCliPanel />}
      </div>
    </section>
  );
}
