import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { OverviewStats, TimelineInterval, TopItem } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { fmtBytes, fmtClock, fmtNum, fmtTime } from "../utils/format";
import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Averaging window for the traffic graph. "auto" lets the server pick a bucket
// size from the time span; the others force a minimum averaging duration.
const INTERVAL_OPTIONS: { value: TimelineInterval | "auto"; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "minute", label: "1 minute" },
  { value: "hour", label: "1 hour" },
  { value: "day", label: "1 day" },
];

export function AnalyticsView() {
  const { filter, patchFilter, focusIp } = useApp();
  const fk = JSON.stringify(filter);
  const [interval, setInterval] = useState<TimelineInterval | "auto">("auto");

  const { data: overview } = useQuery({
    queryKey: ["overview", fk],
    queryFn: () => api.overview(filter),
  });
  const { data: timeline } = useQuery({
    queryKey: ["timeline", fk, interval],
    queryFn: () => api.timeline(filter, interval === "auto" ? undefined : interval),
  });

  return (
    <div className="flex flex-col gap-4">
      {overview && <Cards o={overview} />}

      <Card className="gap-3 py-4">
        <CardHeader className="flex flex-row items-center gap-2 px-4">
          <CardTitle className="text-sm">
            Traffic over time {timeline ? `· per ${timeline.interval}` : ""}
          </CardTitle>
          <div className="flex-1" />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Average over
            <Select value={interval} onValueChange={(v) => setInterval(v as TimelineInterval | "auto")}>
              <SelectTrigger size="sm" className="w-[120px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVAL_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </CardHeader>
        <CardContent className="px-4">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={timeline?.buckets ?? []} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
                <CartesianGrid stroke="#888" strokeOpacity={0.2} vertical={false} />
                <XAxis dataKey="ts" tickFormatter={fmtClock} stroke="#888" fontSize={11} minTickGap={48} />
                <YAxis stroke="#888" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "var(--popover)",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    fontSize: 12,
                    color: "var(--popover-foreground)",
                  }}
                  labelFormatter={(v) => fmtTime(Number(v))}
                />
                {(timeline?.spikes ?? []).map((s, i) => (
                  <ReferenceArea key={i} x1={s.from} x2={s.to} fill="#d97706" fillOpacity={0.16} stroke="#d97706" strokeOpacity={0.5} />
                ))}
                <Area type="monotone" dataKey="requests" stroke="#3b82f6" fill="#3b82f633" strokeWidth={1.75} name="Requests" isAnimationActive={false} />
                <Line type="monotone" dataKey="errors" stroke="#ef4444" dot={false} strokeWidth={1.75} name="Errors (4xx/5xx)" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {(timeline?.spikes.length ?? 0) > 0 && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="inline-block size-2 rounded-full" style={{ background: "var(--chart-3)" }} />
              {timeline!.spikes.length} traffic spike(s) detected (amber bands) — peak{" "}
              {Math.max(...timeline!.spikes.map((s) => s.peakRpm)).toLocaleString()} req/min.
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TopList title="Top paths" items={overview?.topPaths} onClick={(k) => patchFilter({ uriContains: k })} />
        <TopList title="Top clients" items={overview?.topClients} onClick={focusIp} />
        <TopList title="Status codes" items={overview?.topStatus} onClick={(k) => patchFilter({ status: k })} />
        <TopList title="User agents" items={overview?.topUserAgents} />
      </div>
    </div>
  );
}

function Cards({ o }: { o: OverviewStats }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
      <StatCard label="Requests" value={fmtNum(o.totalRequests)} />
      <StatCard label="Unique clients" value={fmtNum(o.uniqueClients)} />
      <StatCard label="Error rate" value={`${(o.errorRate * 100).toFixed(2)}%`} sub="4xx + 5xx" />
      <StatCard label="Avg time-taken" value={`${o.avgTimeTaken.toFixed(0)} ms`} />
      <StatCard label="Bytes sent" value={fmtBytes(o.totalBytes)} />
      <StatCard
        label="Time range"
        value={o.firstTs ? fmtTime(o.firstTs).slice(5, 16) : "—"}
        sub={o.lastTs ? `→ ${fmtTime(o.lastTs).slice(5, 16)}` : ""}
      />
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="gap-0.5 py-3.5 transition-colors hover:border-primary/40">
      <CardHeader className="px-4">
        <CardDescription className="text-[11px] font-medium uppercase tracking-wider">
          {label}
        </CardDescription>
        <CardTitle className="text-[26px] font-semibold tabular-nums leading-tight">{value}</CardTitle>
        {sub ? <div className="text-xs text-muted-foreground">{sub}</div> : null}
      </CardHeader>
    </Card>
  );
}

function TopList({
  title,
  items,
  onClick,
}: {
  title: string;
  items?: TopItem[];
  onClick?: (key: string) => void;
}) {
  const max = items && items.length > 0 ? items[0].count : 1;
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-4">
        <ul className="flex flex-col">
          {items?.map((it) => (
            <li key={it.key} className="flex items-center gap-2 border-b py-1 font-mono text-xs last:border-0">
              <span
                className={cn("flex-1 truncate", onClick && "cursor-pointer hover:underline")}
                title={it.key}
                onClick={() => onClick?.(it.key)}
                style={onClick ? { color: "var(--info)" } : undefined}
              >
                {it.key}
              </span>
              <span
                className="h-1.5 rounded-full bg-primary"
                style={{ width: `${Math.max(4, (it.count / max) * 120)}px` }}
              />
              <span className="tabular-nums text-muted-foreground">{fmtNum(it.count)}</span>
            </li>
          ))}
          {items && items.length === 0 ? <li className="text-muted-foreground">No data</li> : null}
        </ul>
      </CardContent>
    </Card>
  );
}
