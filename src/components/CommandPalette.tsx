import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Database,
  DatabaseZap,
  File,
  FolderSync,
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

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
    }
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [
      {
        id: "act-account",
        label: "Yeni S3 Hesabı Ekle",
        category: "Eylem",
        icon: Plus,
        run: () => openAccountModal(null),
      },
      {
        id: "act-duckdb",
        label: "DuckDB SQL Lab'ı Aç",
        category: "Eylem",
        icon: DatabaseZap,
        run: () => setInspectorTab("duckdb"),
      },
      {
        id: "act-sync",
        label: "Klasör Eşitleme Panelini Aç",
        category: "Eylem",
        icon: FolderSync,
        run: () => setInspectorTab("sync"),
      },
      {
        id: "act-policy",
        label: "Kova Politikaları & Ayarları",
        category: "Eylem",
        icon: ShieldCheck,
        run: () => setInspectorTab("bucket-config"),
      },
      {
        id: "act-analytics",
        label: "Depolama ve Maliyet Analizini Hesapla",
        category: "Eylem",
        icon: BarChart3,
        run: () => void openAnalyticsModal(),
      },
      {
        id: "act-transfers",
        label: "Transfer Kuyruğu, CLI & Wire Log",
        category: "Eylem",
        icon: Activity,
        run: () => setInspectorTab("transfers"),
      },
      {
        id: "act-refresh",
        label: "Mevcut Nesne Listesini Yenile",
        category: "Eylem",
        icon: RefreshCw,
        run: () => void refreshObjects(),
      },
    ];

    for (const acc of accounts) {
      items.push({
        id: `acc-${acc.id}`,
        label: `Hesaba Geç: ${acc.name}`,
        category: "Hesap",
        icon: Server,
        run: () => void selectAccount(acc.id),
      });
    }

    for (const b of buckets) {
      items.push({
        id: `bkt-${b.name}`,
        label: `Kovaya Git: s3://${b.name}`,
        category: "Kova",
        icon: Database,
        run: () => void selectBucket(b.name, ""),
      });
    }

    for (const o of objects.slice(0, 40)) {
      items.push({
        id: `obj-${o.key}`,
        label: o.key,
        category: o.isFolder ? "Klasör" : "Nesne",
        icon: File,
        run: () => {
          if (o.isFolder) void navigatePrefix(o.key);
          else void selectObject(o, false);
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 20);
    return items
      .filter((c) => c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q))
      .slice(0, 20);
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
  ]);

  if (!open) return null;

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    setCommandPaletteOpen(false);
    cmd.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-start justify-center pt-[14vh] p-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] rounded-[8px] bg-[#0F1117] border border-[#262B38] shadow-2xl overflow-hidden"
      >
        <div className="h-11 px-3 border-b border-[#1C202B] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#7A8090]" />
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
            className="flex-1 bg-transparent text-[13px] text-[#ECEEF2] placeholder:text-[#555B69] outline-none"
          />
          <kbd className="text-[10px] font-mono-num text-[#7A8090] px-1.5 py-0.5 rounded bg-[#13161F] border border-[#1C202B]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto py-1">
          {commands.map((cmd, idx) => {
            const Icon = cmd.icon;
            const active = idx === selectedIndex;
            return (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => execute(cmd)}
                className={`w-full px-3 py-2 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                  active ? "bg-[#192338] text-[#ECEEF2]" : "text-[#9499A6] hover:bg-[#161923]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-[#3B82F6]" : "text-[#7A8090]"}`} />
                  <span className="truncate">{cmd.label}</span>
                </div>
                <span className="text-[10.5px] font-mono-num text-[#7A8090] shrink-0 ml-2">
                  {cmd.category}
                </span>
              </button>
            );
          })}
          {commands.length === 0 && (
            <div className="py-8 text-center text-[12px] text-[#555B69]">
              Eşleşen komut bulunamadı.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
