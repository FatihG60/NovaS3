import { useRef } from "react";
import {
  Activity,
  DatabaseZap,
  Eye,
  FileCode2,
  FolderSync,
  History,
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
  { id: "preview", label: "Önizleme & Editör", icon: Eye },
  { id: "duckdb", label: "DuckDB SQL Lab", icon: DatabaseZap },
  { id: "headers", label: "HTTP Başlıkları", icon: FileCode2 },
  { id: "acl", label: "ACL İzinleri", icon: Shield },
  { id: "versions", label: "Sürümler", icon: History },
  { id: "tags", label: "Etiketler", icon: Tag },
  { id: "bucket-config", label: "Kova Ayarları", icon: Settings2 },
  { id: "sync", label: "Klasör Eşitleme", icon: FolderSync },
  { id: "transfers", label: "Kuyruk, CLI & Wire Log", icon: Activity },
];

export function InspectorPane() {
  const inspectorTab = useNovaStore((s) => s.inspectorTab);
  const inspectorHeight = useNovaStore((s) => s.inspectorHeight);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const setInspectorHeight = useNovaStore((s) => s.setInspectorHeight);
  const transfers = useNovaStore((s) => s.transfers);

  const dragStartY = useRef(0);
  const dragStartHeight = useRef(inspectorHeight);

  const activeTransfers = transfers.filter(
    (t) => t.state === "Running" || t.state === "Queued",
  ).length;

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStartY.current = e.clientY;
    dragStartHeight.current = inspectorHeight;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = dragStartY.current - moveEvent.clientY;
      setInspectorHeight(dragStartHeight.current + delta);
    };

    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  return (
    <section
      style={{ height: `${inspectorHeight}px` }}
      className="shrink-0 bg-[#0F1117] border-t border-[#1C202B] flex flex-col min-h-[180px]"
    >
      {/* Vertical Resize Handle */}
      <div
        onMouseDown={handleMouseDown}
        title="İnceleme Panelini Yeniden Boyutlandır"
        className="h-[4px] shrink-0 cursor-ns-resize bg-transparent hover:bg-[#3B82F6]/60 transition-colors"
      />

      {/* Clean Horizontal Underline Tab Strip */}
      <div className="h-[34px] shrink-0 border-b border-[#1C202B] bg-[#0D0F14] flex items-center px-2 overflow-x-auto">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = inspectorTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInspectorTab(tab.id)}
              className={`relative h-full px-3 flex items-center gap-1.5 text-[12px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? "text-[#ECEEF2] font-medium"
                  : "text-[#7A8090] hover:text-[#ECEEF2]"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? "text-[#3B82F6]" : "text-[#7A8090]"}`} />
              <span>{tab.label}</span>
              {tab.id === "transfers" && activeTransfers > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#3B82F6]/20 text-[#93C5FD] text-[10px] font-mono-num">
                  {activeTransfers}
                </span>
              )}
              {isActive && (
                <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#3B82F6] rounded-t" />
              )}
            </button>
          );
        })}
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
