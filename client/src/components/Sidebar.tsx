import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  FolderOpen,
  Globe,
  LineChart,
  Table2,
  Radio,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import { api } from "../api/client";
import { useApp, type View } from "../state/AppState";
import { Badge } from "@/components/ui/badge";
import { ModeToggle } from "./ModeToggle";
import { cn } from "@/lib/utils";

const NAV: { view: View; label: string; icon: LucideIcon }[] = [
  { view: "logs", label: "Log Explorer", icon: Table2 },
  { view: "sources", label: "Sources", icon: FolderOpen },
  { view: "analytics", label: "Analytics", icon: LineChart },
  { view: "map", label: "GeoIP Map", icon: Globe },
  { view: "security", label: "Security", icon: ShieldAlert },
  { view: "live", label: "Live Tail", icon: Radio },
];

export function Sidebar() {
  const { view, setView } = useApp();
  const { data: security } = useQuery({
    queryKey: ["security-count"],
    queryFn: api.security,
    refetchInterval: 8000,
  });
  const criticalCount = security?.findings.filter(
    (f) => f.severity === "critical" || f.severity === "high",
  ).length;

  return (
    <aside className="flex h-screen flex-col gap-1 overflow-y-auto border-r bg-sidebar p-3 text-sidebar-foreground">
      <div className="flex items-center gap-2.5 px-2 pb-3 pt-1">
        <div className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
          <Activity className="size-4" />
        </div>
        <div className="leading-tight">
          <div className="text-[15px] font-bold tracking-tight">IIS Log Viewer</div>
          <div className="text-xs text-muted-foreground">W3C analytics &amp; security</div>
        </div>
      </div>

      {NAV.map((n) => {
        const active = view === n.view;
        return (
          <button
            key={n.view}
            onClick={() => setView(n.view)}
            className={cn(
              "flex items-center gap-2.5 rounded-md border-l-2 px-3 py-2 text-sm transition-colors",
              active
                ? "border-primary bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                : "border-transparent text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
            )}
          >
            <n.icon className="size-4 shrink-0" />
            <span>{n.label}</span>
            {n.view === "security" && criticalCount ? (
              <Badge
                variant="destructive"
                className="ml-auto h-5 min-w-5 justify-center px-1 tabular-nums"
              >
                {criticalCount}
              </Badge>
            ) : null}
          </button>
        );
      })}

      <div className="flex-1" />
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[10px] text-muted-foreground">Phase 1–4 · SQLite + FTS5</span>
        <ModeToggle />
      </div>
    </aside>
  );
}
