import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { LogQuery } from "@iis/shared";

export type View = "logs" | "sources" | "analytics" | "map" | "security" | "live";

interface AppContextValue {
  filter: LogQuery;
  setFilter: (f: LogQuery) => void;
  /** Merge a partial filter (resets pagination offset). */
  patchFilter: (patch: Partial<LogQuery>) => void;
  clearFilter: () => void;
  view: View;
  setView: (v: View) => void;
  /** Convenience: jump to the grid filtered by an IP (used from Security/Map). */
  focusIp: (ip: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_FILTER: LogQuery = { sort: "ts", dir: "desc", limit: 100, offset: 0 };

export function AppProvider({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState<LogQuery>(DEFAULT_FILTER);
  const [view, setView] = useState<View>("logs");

  const value = useMemo<AppContextValue>(
    () => ({
      filter,
      setFilter,
      patchFilter: (patch) => setFilter((f) => ({ ...f, ...patch, offset: 0 })),
      clearFilter: () => setFilter(DEFAULT_FILTER),
      view,
      setView,
      focusIp: (ip) => {
        setFilter((f) => ({ ...f, clientIp: ip, offset: 0 }));
        setView("logs");
      },
    }),
    [filter, view],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
