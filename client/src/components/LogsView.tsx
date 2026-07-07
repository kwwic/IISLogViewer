import { useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { LogEntry, SortableColumn } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { fmtBytes, fmtTime, statusColor } from "../utils/format";
import { cn } from "@/lib/utils";

const PAGE = 200;
const ROW_H = 30;

const COLS =
  "grid grid-cols-[160px_120px_64px_minmax(0,1fr)_64px_84px_64px] items-center";

const COLUMNS: { key: SortableColumn | "method" | "uri"; label: string; sortable?: SortableColumn }[] = [
  { key: "ts", label: "Timestamp", sortable: "ts" },
  { key: "clientIp", label: "Client IP", sortable: "clientIp" },
  { key: "method", label: "Method", sortable: "method" },
  { key: "uri", label: "URI", sortable: "uriStem" },
  { key: "status", label: "Status", sortable: "status" },
  { key: "scBytes", label: "Bytes", sortable: "scBytes" },
  { key: "timeTaken", label: "ms", sortable: "timeTaken" },
];

export function LogsView() {
  const { filter, focusIp, patchFilter } = useApp();
  const parentRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<Map<number, LogEntry>>(new Map());
  const loaded = useRef<Set<number>>(new Set());

  const filterKey = JSON.stringify({ ...filter, offset: undefined, limit: undefined });

  const loadPage = useCallback(async (page: number) => {
    if (loaded.current.has(page)) return;
    loaded.current.add(page);
    try {
      const res = await api.queryLogs({ ...filterRef.current, offset: page * PAGE, limit: PAGE });
      setTotal(res.total);
      setRows((prev) => {
        const next = new Map(prev);
        res.rows.forEach((r, i) => next.set(page * PAGE + i, r));
        return next;
      });
    } catch {
      loaded.current.delete(page); // allow retry
    }
  }, []);

  // Reset and load first page whenever the filter changes.
  useEffect(() => {
    loaded.current = new Set();
    setRows(new Map());
    setTotal(0);
    parentRef.current?.scrollTo({ top: 0 });
    void loadPage(0);
  }, [filterKey, loadPage]);

  const virtualizer = useVirtualizer({
    count: total,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 25,
  });
  const items = virtualizer.getVirtualItems();

  // Fetch any pages overlapping the visible range.
  useEffect(() => {
    if (items.length === 0) return;
    const startPage = Math.floor(items[0].index / PAGE);
    const endPage = Math.floor(items[items.length - 1].index / PAGE);
    for (let p = startPage; p <= endPage; p++) void loadPage(p);
  }, [items, loadPage]);

  function toggleSort(col: SortableColumn) {
    if (filter.sort === col) patchFilter({ dir: filter.dir === "asc" ? "desc" : "asc" });
    else patchFilter({ sort: col, dir: "desc" });
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div
        className={cn(
          COLS,
          "sticky top-0 z-10 border-b bg-muted/50 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
        )}
      >
        {COLUMNS.map((c) => (
          <div
            key={c.key}
            onClick={() => c.sortable && toggleSort(c.sortable)}
            className="cursor-pointer select-none truncate px-2.5 py-2 hover:text-foreground"
          >
            {c.label}
            {c.sortable && filter.sort === c.sortable ? (filter.dir === "asc" ? " ▲" : " ▼") : ""}
          </div>
        ))}
      </div>
      <div className="flex items-center px-2.5 py-1 text-[11px] text-muted-foreground">
        {total.toLocaleString()} rows
      </div>
      <div ref={parentRef} className="relative overflow-auto" style={{ height: "calc(100vh - 184px)" }}>
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {items.map((vi) => {
            const row = rows.get(vi.index);
            return (
              <div
                key={vi.key}
                className={cn(
                  COLS,
                  "absolute inset-x-0 border-b font-mono text-xs transition-colors hover:bg-accent/60",
                )}
                style={{ height: ROW_H, transform: `translateY(${vi.start}px)` }}
              >
                {row ? (
                  <>
                    <div className="truncate px-2.5">{fmtTime(row.ts)}</div>
                    <div
                      className="cursor-pointer truncate px-2.5 hover:underline"
                      style={{ color: "var(--info)" }}
                      onClick={() => row.clientIp && focusIp(row.clientIp)}
                    >
                      {row.clientIp ?? "—"}
                    </div>
                    <div className="truncate px-2.5">{row.method ?? "—"}</div>
                    <div
                      className="truncate px-2.5"
                      title={`${row.uriStem ?? ""}${row.uriQuery ? "?" + row.uriQuery : ""}`}
                    >
                      {row.uriStem ?? "—"}
                      {row.uriQuery ? <span className="text-muted-foreground">?{row.uriQuery}</span> : null}
                    </div>
                    <div className="truncate px-2.5 font-bold" style={{ color: statusColor(row.status) }}>
                      {row.status ?? "—"}
                    </div>
                    <div className="truncate px-2.5">{row.scBytes != null ? fmtBytes(row.scBytes) : "—"}</div>
                    <div className="truncate px-2.5">{row.timeTaken ?? "—"}</div>
                  </>
                ) : (
                  <div className="px-2.5 text-muted-foreground" style={{ gridColumn: "1 / -1" }}>
                    …
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
