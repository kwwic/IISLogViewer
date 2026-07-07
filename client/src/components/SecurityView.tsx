import { useQuery } from "@tanstack/react-query";
import type { AttackFinding } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { fmtNum, fmtTime, severityColor } from "../utils/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

const TYPE_LABEL: Record<string, string> = {
  "rate-spike": "Rate spike",
  "path-probing": "Path probing",
  "scanner-ua": "Scanner UA",
  "auth-brute-force": "Brute force",
};

export function SecurityView() {
  const { focusIp } = useApp();
  const { data } = useQuery({ queryKey: ["security"], queryFn: api.security, refetchInterval: 8000 });

  if (!data) return <div className="text-muted-foreground">Analysing…</div>;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Findings ({data.findings.length})</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          {data.findings.length === 0 && (
            <div className="text-muted-foreground">No notable findings. 🎉</div>
          )}
          {data.findings.map((f, i) => (
            <FindingCard key={i} f={f} onIp={focusIp} />
          ))}
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">
            Rate offenders{" "}
            <span className="font-normal text-muted-foreground">(≥ {data.rateThreshold} req / 60s)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <ul className="flex flex-col text-xs">
            <li className="flex items-center gap-2 pb-1 text-[11px] text-muted-foreground">
              <span className="flex-1">Client IP</span>
              <span className="w-[90px] text-right">peak/60s</span>
              <span className="w-[70px] text-right">total</span>
            </li>
            {data.offenders.map((o) => (
              <li key={o.clientIp} className="flex items-center gap-2 border-b py-1 font-mono last:border-0">
                <span
                  className="flex-1 cursor-pointer truncate hover:underline"
                  style={{ color: "var(--info)" }}
                  onClick={() => focusIp(o.clientIp)}
                >
                  {o.clientIp}
                  {o.country ? <span className="text-muted-foreground"> · {o.country}</span> : null}
                </span>
                <span className="w-[90px] text-right font-bold" style={{ color: "var(--err)" }}>
                  {fmtNum(o.peakRps60)}
                </span>
                <span className="w-[70px] text-right tabular-nums text-muted-foreground">
                  {fmtNum(o.totalRequests)}
                </span>
              </li>
            ))}
            {data.offenders.length === 0 ? (
              <li className="text-muted-foreground">None above threshold</li>
            ) : null}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function FindingCard({ f, onIp }: { f: AttackFinding; onIp: (ip: string) => void }) {
  return (
    <div
      className="mb-2.5 rounded-md border border-l-4 bg-muted/30 px-3 py-2.5 last:mb-0"
      style={{ borderLeftColor: severityColor(f.severity) }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          className="border-transparent text-[10px] font-bold uppercase text-white"
          style={{ backgroundColor: severityColor(f.severity) }}
        >
          {f.severity}
        </Badge>
        <Badge variant="outline">{TYPE_LABEL[f.type] ?? f.type}</Badge>
        <span className="font-medium">{f.title}</span>
        <button
          className="ml-auto cursor-pointer font-mono text-sm hover:underline"
          style={{ color: "var(--info)" }}
          onClick={() => onIp(f.clientIp)}
        >
          {f.clientIp} →
        </button>
      </div>
      <div className="mt-1.5 text-muted-foreground">{f.detail}</div>
      <div className="mt-1 text-xs text-muted-foreground">
        {fmtTime(f.firstTs)} → {fmtTime(f.lastTs)}
        {f.country ? ` · ${f.country}` : ""}
      </div>
      {f.samples.length > 0 && (
        <div className="mt-1.5 max-h-[90px] overflow-auto font-mono text-[11px] text-muted-foreground">
          {f.samples.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
        </div>
      )}
    </div>
  );
}
