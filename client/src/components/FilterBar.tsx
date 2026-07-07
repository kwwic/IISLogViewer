import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, startOfDay, addDays } from "date-fns";
import type { DateRange } from "react-day-picker";
import {
  ArrowRightLeft,
  CalendarDays,
  CircleDot,
  FileText,
  Globe,
  Link2,
  ListFilter,
  Search,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { LogQuery } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const METHODS = ["GET", "POST", "PUT", "DELETE", "HEAD", "OPTIONS"];
const STATUS_PRESETS = ["2xx", "3xx", "4xx", "5xx", "404", "500"];

// Addable filters (everything except the always-on search box). Order = display order.
type FilterKey = "method" | "status" | "file" | "date" | "uri" | "ip";
const ORDER: FilterKey[] = ["date", "method", "status", "file", "uri", "ip"];
const META: Record<FilterKey, { label: string; icon: LucideIcon }> = {
  date: { label: "Date range", icon: CalendarDays },
  method: { label: "Method", icon: ArrowRightLeft },
  status: { label: "Status", icon: CircleDot },
  file: { label: "File", icon: FileText },
  uri: { label: "URI", icon: Link2 },
  ip: { label: "Client IP", icon: Globe },
};

export function FilterBar() {
  const { filter, patchFilter, clearFilter } = useApp();
  const { data: files } = useQuery({ queryKey: ["files"], queryFn: api.listFiles });

  // Which filter editor (if any) is open. A filter chip is shown when it either
  // holds a value or is currently being edited (so transient empty ones vanish).
  const [openKey, setOpenKey] = useState<FilterKey | "add" | null>(null);

  // Debounce the free-text search so we don't refetch on every keystroke.
  const [search, setSearch] = useState(filter.search ?? "");
  useEffect(() => setSearch(filter.search ?? ""), [filter.search]);
  useEffect(() => {
    const id = setTimeout(() => {
      if ((filter.search ?? "") !== search) patchFilter({ search: search || undefined });
    }, 300);
    return () => clearTimeout(id);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  function hasValue(key: FilterKey): boolean {
    switch (key) {
      case "method": return !!filter.method;
      case "status": return !!filter.status;
      case "file": return filter.fileId != null;
      case "date": return filter.from != null || filter.to != null;
      case "uri": return !!filter.uriContains;
      case "ip": return !!filter.clientIp;
    }
  }

  function clearKey(key: FilterKey) {
    const patch: Partial<LogQuery> =
      key === "date"
        ? { from: undefined, to: undefined }
        : key === "method"
          ? { method: undefined }
          : key === "status"
            ? { status: undefined }
            : key === "file"
              ? { fileId: undefined }
              : key === "uri"
                ? { uriContains: undefined }
                : { clientIp: undefined };
    patchFilter(patch);
    if (openKey === key) setOpenKey(null);
  }

  const shownKeys = ORDER.filter((k) => hasValue(k) || openKey === k);
  const availableKeys = ORDER.filter((k) => !hasValue(k));
  const hasActive = shownKeys.length > 0 || !!filter.search || !!filter.country;

  return (
    <div className="flex flex-1 flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="h-8 w-[220px] pl-8"
          placeholder="Search URI / UA / referer…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {shownKeys.map((key) => (
        <FilterChip
          key={key}
          filterKey={key}
          open={openKey === key}
          onOpenChange={(o) => setOpenKey(o ? key : openKey === key ? null : openKey)}
          filter={filter}
          files={files}
          patch={patchFilter}
          onRemove={() => clearKey(key)}
        />
      ))}

      <Popover open={openKey === "add"} onOpenChange={(o) => setOpenKey(o ? "add" : openKey === "add" ? null : openKey)}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="border-dashed">
            <ListFilter /> Filter
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-44 p-1">
          {availableKeys.length === 0 && (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">All filters added</div>
          )}
          {availableKeys.map((k) => {
            const Icon = META[k].icon;
            return (
              <button
                key={k}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground"
                onClick={() => setOpenKey(k)}
              >
                <Icon className="size-4 text-muted-foreground" />
                {META[k].label}
              </button>
            );
          })}
        </PopoverContent>
      </Popover>

      {filter.country && (
        <Chip label="country" value={filter.country} onRemove={() => patchFilter({ country: undefined })} />
      )}

      {hasActive && (
        <Button variant="ghost" size="sm" onClick={() => { clearFilter(); setOpenKey(null); }}>
          Clear
        </Button>
      )}
    </div>
  );
}

function FilterChip({
  filterKey,
  open,
  onOpenChange,
  filter,
  files,
  patch,
  onRemove,
}: {
  filterKey: FilterKey;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  filter: LogQuery;
  files?: { id: number; name: string }[];
  patch: (p: Partial<LogQuery>) => void;
  onRemove: () => void;
}) {
  const { label, icon: Icon } = META[filterKey];
  const value = displayValue(filterKey, filter, files);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <div className="inline-flex h-8 items-center rounded-md border bg-card text-sm">
        <PopoverTrigger asChild>
          <button className="flex h-full items-center gap-1.5 rounded-l-md px-2 hover:bg-accent">
            <Icon className="size-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">{label}</span>
            {value ? (
              <>
                <span className="text-muted-foreground/60">:</span>
                <span className="font-medium">{value}</span>
              </>
            ) : null}
          </button>
        </PopoverTrigger>
        <button
          onClick={onRemove}
          className="flex h-full items-center rounded-r-md border-l px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={`Remove ${label} filter`}
        >
          <X className="size-3.5" />
        </button>
      </div>
      <PopoverContent align="start" className={filterKey === "date" ? "w-auto p-0" : "w-56"}>
        <FilterEditor
          filterKey={filterKey}
          filter={filter}
          files={files}
          patch={patch}
          close={() => onOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

function FilterEditor({
  filterKey,
  filter,
  files,
  patch,
  close,
}: {
  filterKey: FilterKey;
  filter: LogQuery;
  files?: { id: number; name: string }[];
  patch: (p: Partial<LogQuery>) => void;
  close: () => void;
}) {
  if (filterKey === "date") {
    const selected: DateRange | undefined =
      filter.from != null
        ? { from: new Date(filter.from), to: filter.to != null ? new Date(filter.to - 1) : undefined }
        : undefined;
    return (
      <Calendar
        mode="range"
        numberOfMonths={2}
        defaultMonth={selected?.from}
        selected={selected}
        onSelect={(range) => {
          if (!range?.from) return patch({ from: undefined, to: undefined });
          const from = startOfDay(range.from).getTime();
          // Leave `to` open until the end day is picked, so the calendar keeps
          // the range "in progress" and the next click extends it. Clicking the
          // same day twice yields range.to === range.from → a single-day filter.
          const to = range.to ? startOfDay(addDays(range.to, 1)).getTime() : undefined;
          patch({ from, to });
        }}
      />
    );
  }

  if (filterKey === "method") {
    return (
      <OptionList
        options={[{ value: "", label: "Any method" }, ...METHODS.map((m) => ({ value: m, label: m }))]}
        current={filter.method ?? ""}
        onPick={(v) => { patch({ method: v || undefined }); close(); }}
      />
    );
  }

  if (filterKey === "file") {
    return (
      <OptionList
        options={[{ value: "", label: "All files" }, ...(files ?? []).map((f) => ({ value: String(f.id), label: f.name }))]}
        current={filter.fileId != null ? String(filter.fileId) : ""}
        onPick={(v) => { patch({ fileId: v ? Number(v) : undefined }); close(); }}
        scroll
      />
    );
  }

  if (filterKey === "status") {
    return (
      <div className="flex flex-col gap-2">
        <Input
          autoFocus
          className="h-8"
          placeholder="e.g. 404 or 4xx"
          defaultValue={filter.status ?? ""}
          onKeyDown={(e) => {
            if (e.key === "Enter") { patch({ status: (e.target as HTMLInputElement).value || undefined }); close(); }
          }}
          onBlur={(e) => patch({ status: e.target.value || undefined })}
        />
        <div className="flex flex-wrap gap-1">
          {STATUS_PRESETS.map((s) => (
            <button
              key={s}
              className="rounded-md border px-2 py-0.5 text-xs hover:bg-accent"
              onClick={() => { patch({ status: s }); close(); }}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // uri / ip — free text
  const isUri = filterKey === "uri";
  return (
    <Input
      autoFocus
      className="h-8"
      placeholder={isUri ? "URI contains…" : "Client IP address…"}
      defaultValue={(isUri ? filter.uriContains : filter.clientIp) ?? ""}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          const v = (e.target as HTMLInputElement).value || undefined;
          patch(isUri ? { uriContains: v } : { clientIp: v });
          close();
        }
      }}
      onBlur={(e) => {
        const v = e.target.value || undefined;
        patch(isUri ? { uriContains: v } : { clientIp: v });
      }}
    />
  );
}

function OptionList({
  options,
  current,
  onPick,
  scroll,
}: {
  options: { value: string; label: string }[];
  current: string;
  onPick: (value: string) => void;
  scroll?: boolean;
}) {
  return (
    <div className={cn("flex flex-col", scroll && "max-h-64 overflow-auto")}>
      {options.map((o) => (
        <button
          key={o.value}
          className={cn(
            "flex items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground",
            current === o.value && "font-medium text-primary",
          )}
          onClick={() => onPick(o.value)}
        >
          <span className="truncate">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function displayValue(key: FilterKey, filter: LogQuery, files?: { id: number; name: string }[]): string {
  switch (key) {
    case "method": return filter.method ?? "";
    case "status": return filter.status ?? "";
    case "file": return files?.find((f) => f.id === filter.fileId)?.name ?? (filter.fileId != null ? `#${filter.fileId}` : "");
    case "uri": return filter.uriContains ?? "";
    case "ip": return filter.clientIp ?? "";
    case "date": {
      if (filter.from == null) return "";
      const from = new Date(filter.from);
      const toIncl = filter.to != null ? new Date(filter.to - 1) : null;
      if (!toIncl || format(toIncl, "yyyy-MM-dd") === format(from, "yyyy-MM-dd")) return format(from, "MMM d");
      return `${format(from, "MMM d")} – ${format(toIncl, "MMM d")}`;
    }
  }
}

function Chip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <div className="inline-flex h-8 items-center rounded-md border bg-card text-sm">
      <span className="flex h-full items-center gap-1.5 px-2">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{value}</span>
      </span>
      <button
        onClick={onRemove}
        className="flex h-full items-center rounded-r-md border-l px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
