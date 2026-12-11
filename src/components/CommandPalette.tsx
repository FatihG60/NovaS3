import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Database,
  DatabaseZap,
  File,
  FolderSync,
  PanelBottom,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useNovaStore } from "../store/useNovaStore";

interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  icon: typeof Search;
  run: () => void;
}

export function CommandPalette() {
  const open = useNovaStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useNovaStore((s) => s.setCommandPaletteOpen);
  const accounts = useNovaStore((s) => s.accounts);
  const buckets = useNovaStore((s) => s.buckets);
  const objects = useNovaStore((s) => s.objects);

  const openAccountModal = useNovaStore((s) => s.openAccountModal);
  const setInspectorTab = useNovaStore((s) => s.setInspectorTab);
  const openAnalyticsModal = useNovaStore((s) => s.openAnalyticsModal);
  const refreshObjects = useNovaStore((s) => s.refreshObjects);
  const selectAccount = useNovaStore((s) => s.selectAccount);
  const selectBucket = useNovaStore((s) => s.selectBucket);
  const selectObject = useNovaStore((s) => s.selectObject);
  const navigatePrefix = useNovaStore((s) => s.navigatePrefix);
  const toggleSidebar = useNovaStore((s) => s.toggleSidebar);
  const toggleInspector = useNovaStore((s) => s.toggleInspector);

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setCommandPaletteOpen]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [
      {
        id: "act-account",
        label: "Yeni S3 Hesabı Ekle",
        category: "Eylemler",
        icon: Plus,
        run: () => openAccountModal(null),
      },
      {
        id: "act-duckdb",
        label: "DuckDB SQL Lab'ı Aç",
        category: "Eylemler",
        icon: DatabaseZap,
        run: () => setInspectorTab("duckdb"),
      },
      {
        id: "act-sync",
        label: "Klasör Eşitleme Panelini Aç",
        category: "Eylemler",
        icon: FolderSync,
        run: () => setInspectorTab("sync"),
      },
      {
        id: "act-policy",
        label: "Kova Politikaları & Ayarları",
        category: "Eylemler",
        icon: ShieldCheck,
        run: () => setInspectorTab("bucket-config"),
      },
      {
        id: "act-analytics",
        label: "Depolama ve Maliyet Analizini Hesapla",
        category: "Eylemler",
        icon: BarChart3,
        run: () => void openAnalyticsModal(),
      },
      {
        id: "act-transfers",
        label: "Transfer Kuyruğu, CLI & Wire Log",
        category: "Eylemler",
        icon: Activity,
        run: () => setInspectorTab("transfers"),
      },
      {
        id: "act-refresh",
        label: "Mevcut Nesne Listesini Yenile",
        category: "Eylemler",
        icon: RefreshCw,
        run: () => void refreshObjects(),
      },
      {
        id: "act-sidebar",
        label: "Kenar Çubuğunu Göster / Gizle",
        category: "Eylemler",
        shortcut: "Ctrl+B",
        icon: PanelLeft,
        run: () => toggleSidebar(),
      },
      {
        id: "act-inspector",
        label: "İnceleme Panelini Göster / Gizle",
        category: "Eylemler",
        shortcut: "Ctrl+J",
        icon: PanelBottom,
        run: () => toggleInspector(),
      },
    ];

    for (const acc of accounts) {
      items.push({
        id: `acc-${acc.id}`,
        label: `Hesaba Geç: ${acc.name}`,
        category: "Hesaplar",
        icon: Server,
        run: () => void selectAccount(acc.id),
      });
    }

    for (const b of buckets) {
      items.push({
        id: `bkt-${b.name}`,
        label: `Kovaya Git: s3://${b.name}`,
        category: "Kovalar",
        icon: Database,
        run: () => void selectBucket(b.name, ""),
      });
    }

    for (const o of objects.slice(0, 40)) {
      items.push({
        id: `obj-${o.key}`,
        label: o.key,
        category: o.isFolder ? "Klasörler" : "Nesneler",
        icon: File,
        run: () => {
          if (o.isFolder) void navigatePrefix(o.key);
          else void selectObject(o, false);
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 24);
    return items
      .filter((c) => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))
      .slice(0, 24);
  }, [
    accounts,
    buckets,
    objects,
    query,
    openAccountModal,
    setInspectorTab,
    openAnalyticsModal,
    refreshObjects,
    selectAccount,
    selectBucket,
    selectObject,
    navigatePrefix,
    toggleSidebar,
    toggleInspector,
  ]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!open) return null;

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    setCommandPaletteOpen(false);
    cmd.run();
  };

  // Group commands by category in appearance order
  const groups: Array<{ category: string; items: Array<{ cmd: PaletteCommand; idx: number }> }> =
    [];
  const groupMap = new Map<string, Array<{ cmd: PaletteCommand; idx: number }>>();
  commands.forEach((cmd, idx) => {
    let arr = groupMap.get(cmd.category);
    if (!arr) {
      arr = [];
      groupMap.set(cmd.category, arr);
      groups.push({ category: cmd.category, items: arr });
    }
    arr.push({ cmd, idx });
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-start justify-center pt-[14vh] p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] rounded-[8px] bg-[#0E1016] border border-[#2A3142] shadow-2xl overflow-hidden animate-modal-in"
      >
        <div className="h-11 px-3 border-b border-[#1D2230] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#848D9F]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(commands.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(commands[selectedIndex]);
              } else if (e.key === "Escape") {
                setCommandPaletteOpen(false);
              }
            }}
            placeholder="Komut, kova, hesap veya nesne ara..."
            className="flex-1 bg-transparent text-[13px] text-[#EEF0F4] placeholder:text-[#848D9F] outline-none"
          />
          <kbd className="text-[10px] font-mono-num text-[#98A0B0] px-1.5 py-0.5 rounded bg-[#141720] border border-[#1D2230]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto py-1.5">
          {groups.map((grp) => (
            <div key={grp.category} className="mb-1 last:mb-0">
              <div className="px-3 py-1 text-[10.5px] font-medium uppercase tracking-wider text-[#848D9F]">
                {grp.category}
              </div>
              {grp.items.map(({ cmd, idx }) => {
                const Icon = cmd.icon;
                const active = idx === selectedIndex;
                return (
                  <button
                    key={cmd.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => execute(cmd)}
                    className={`w-full px-3 py-1.5 flex items-center justify-between text-left text-[12.5px] cursor-pointer transition-colors ${
                      active
                        ? "bg-[#18253C] text-[#EEF0F4]"
                        : "text-[#98A0B0] hover:bg-[#171B26]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          active ? "text-[#3B82F6]" : "text-[#848D9F]"
                        }`}
                      />
                      <span className="truncate">{cmd.label}</span>
                    </div>
                    {cmd.shortcut && (
                      <kbd className="text-[10px] font-mono-num text-[#98A0B0] px-1.5 py-0.5 rounded bg-[#141720] border border-[#2A3142] shrink-0 ml-2">
                        {cmd.shortcut}
                      </kbd>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          {commands.length === 0 && (
            <div className="py-8 text-center text-[12px] text-[#848D9F]">
              Eşleşen komut bulunamadı.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
