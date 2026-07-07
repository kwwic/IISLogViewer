import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, FolderOpen, Trash2, X } from "lucide-react";
import type { IngestProgress, WsServerMessage } from "@iis/shared";
import { api } from "../api/client";
import { useApp } from "../state/AppState";
import { useWsMessages } from "../api/ws";
import { fmtBytes, fmtNum } from "../utils/format";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function SourcesView() {
  const qc = useQueryClient();
  const { setView } = useApp();
  const [rootInput, setRootInput] = useState("");
  const [appliedRoot, setAppliedRoot] = useState<string>("");
  const [selectedSite, setSelectedSite] = useState<string | null>(null);

  const sitesQuery = useQuery({
    queryKey: ["sites", appliedRoot],
    queryFn: () => api.listSites(appliedRoot || undefined),
  });

  const filesQuery = useQuery({ queryKey: ["files"], queryFn: api.listFiles });
  const [busy, setBusy] = useState(false);

  async function removeFile(id: number, name: string) {
    if (!window.confirm(`Delete loaded data "${name}"? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api.deleteFile(id);
      await qc.invalidateQueries();
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    const total = filesQuery.data?.reduce((a, f) => a + f.entryCount, 0) ?? 0;
    if (!window.confirm(`Clear ALL loaded data (${total.toLocaleString()} entries)? This cannot be undone.`))
      return;
    setBusy(true);
    try {
      await api.clearAllData();
      setSelectedSite(null);
      await qc.invalidateQueries();
    } finally {
      setBusy(false);
    }
  }

  // Prefill the input with the resolved root once we know it.
  useEffect(() => {
    if (sitesQuery.data && !rootInput) setRootInput(sitesQuery.data.root);
  }, [sitesQuery.data, rootInput]);

  const datesQuery = useQuery({
    queryKey: ["site-dates", appliedRoot, selectedSite],
    queryFn: () => api.listSiteDates(selectedSite!, appliedRoot || undefined),
    enabled: !!selectedSite,
  });

  // Track ingest jobs started from this view for inline progress.
  const [jobs, setJobs] = useState<Record<string, IngestProgress>>({});
  const tracked = useRef<Set<string>>(new Set());
  const onMsg = useCallback(
    (msg: WsServerMessage) => {
      if (msg.type !== "ingest" || !tracked.current.has(msg.progress.jobId)) return;
      setJobs((j) => ({ ...j, [msg.progress.jobId]: msg.progress }));
      if (msg.progress.phase === "done") {
        qc.invalidateQueries();
        setTimeout(() => {
          setJobs((j) => {
            const { [msg.progress.jobId]: _drop, ...rest } = j;
            return rest;
          });
          tracked.current.delete(msg.progress.jobId);
        }, 3000);
      }
    },
    [qc],
  );
  useWsMessages(onMsg);

  async function load(site: string, date?: string) {
    const { jobId } = await api.ingestSite(site, date, appliedRoot || undefined);
    tracked.current.add(jobId);
    setJobs((j) => ({
      ...j,
      [jobId]: {
        jobId,
        fileName: date ? `${site} · ${date}` : `${site} · all dates`,
        phase: "queued",
        bytesProcessed: 0,
        bytesTotal: 0,
        linesParsed: 0,
        entriesInserted: 0,
        errorCount: 0,
      },
    }));
  }

  function scan() {
    setSelectedSite(null);
    setAppliedRoot(rootInput.trim());
    void qc.invalidateQueries({ queryKey: ["sites"] });
  }

  const activeJobs = Object.values(jobs);
  const sites = sitesQuery.data;

  const files = filesQuery.data ?? [];
  const totalEntries = files.reduce((a, f) => a + f.entryCount, 0);

  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Local IIS log directory</CardTitle>
        </CardHeader>
        <CardContent className="px-4">
          <div className="mb-2 text-xs text-muted-foreground">
            Point at a folder that contains one subfolder per IIS site (e.g.{" "}
            <span className="font-mono">W3SVC1</span>), each holding daily{" "}
            <span className="font-mono">u_exYYMMDD.log</span> files. Load any site/date on demand.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="h-9 min-w-[320px] flex-1"
              placeholder="Absolute path to the IIS log root…"
              value={rootInput}
              onChange={(e) => setRootInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && scan()}
            />
            <Button onClick={scan}>Scan</Button>
          </div>
          {sites && !sites.exists && (
            <div className="mt-2 text-sm" style={{ color: "var(--warn)" }}>
              Directory not found: <span className="font-mono">{sites.root}</span>
              <div className="mt-1">
                Tip: run <span className="font-mono">npm run gen:sites</span> to create a sample archive.
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {activeJobs.length > 0 && (
        <Card className="py-3">
          <CardContent className="flex flex-col gap-1 px-4">
            {activeJobs.map((j) => (
              <div key={j.jobId} className="flex items-center gap-2 text-sm">
                <span
                  className="size-2 rounded-full"
                  style={{ background: j.phase === "done" ? "var(--ok)" : "var(--muted-foreground)" }}
                />
                <span className="font-mono">{j.fileName}</span>
                <span className="text-muted-foreground">
                  {j.phase === "done"
                    ? `✓ ${fmtNum(j.entriesInserted)} rows ingested`
                    : j.phase === "indexing"
                      ? "indexing…"
                      : `${fmtNum(j.entriesInserted)} rows…`}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {sites?.exists && (
        <div className="grid grid-cols-[300px_1fr] gap-4">
          <Card className="gap-3 py-4">
            <CardHeader className="px-4">
              <CardTitle className="text-sm">Sites ({sites.sites.length})</CardTitle>
            </CardHeader>
            <CardContent className="px-4">
              {sites.sites.length === 0 && (
                <div className="text-muted-foreground">No site folders with logs found.</div>
              )}
              <ul className="flex flex-col">
                {sites.sites.map((s) => {
                  const active = selectedSite === s.name;
                  return (
                    <li
                      key={s.name}
                      className={cn(
                        "cursor-pointer rounded-md border-b px-2 py-1.5 last:border-0 hover:bg-muted/50",
                        active && "bg-muted",
                      )}
                      onClick={() => setSelectedSite(s.name)}
                    >
                      <div className="flex items-center gap-2">
                        <FolderOpen className="size-4 text-muted-foreground" />
                        <b className={active ? "text-foreground" : ""}>{s.name}</b>
                        <span className="flex-1" />
                        <span className="text-xs text-muted-foreground">
                          {s.dateCount}d · {fmtBytes(s.totalBytes)}
                        </span>
                      </div>
                      <div className="pl-6 text-xs text-muted-foreground">
                        {s.firstDate} → {s.lastDate}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>

          <Card className="gap-3 py-4">
            <CardContent className="px-4">
              {!selectedSite && (
                <div className="text-muted-foreground">Select a site to view its archive dates.</div>
              )}
              {selectedSite && (
                <>
                  <div className="mb-2 flex items-center gap-2">
                    <h3 className="text-sm font-semibold">{selectedSite} — dates</h3>
                    <span className="flex-1" />
                    <Button variant="outline" size="sm" onClick={() => load(selectedSite)}>
                      <Download /> Load all dates
                    </Button>
                  </div>
                  <ul className="flex flex-col">
                    {datesQuery.data?.dates.map((d) => (
                      <li key={d.date} className="flex items-center gap-2 border-b py-1.5 text-sm last:border-0">
                        <span className="flex-1 font-mono">{d.date}</span>
                        <span className="w-[130px] text-right text-xs text-muted-foreground">
                          {d.files.length} file{d.files.length > 1 ? "s" : ""} · {fmtBytes(d.totalBytes)}
                        </span>
                        {d.loaded ? (
                          <Badge variant="secondary" className="w-[92px] justify-center gap-1">
                            <Check className="size-3" /> loaded
                          </Badge>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="w-[92px]"
                            onClick={() => load(selectedSite, d.date)}
                          >
                            <Download /> Load
                          </Button>
                        )}
                      </li>
                    ))}
                    {datesQuery.data && datesQuery.data.dates.length === 0 ? (
                      <li className="text-muted-foreground">No dated log files in this folder.</li>
                    ) : null}
                  </ul>
                  <div className="mt-2.5 text-xs text-muted-foreground">
                    Loaded data appears in every view. Jump to the{" "}
                    <button
                      className="cursor-pointer text-primary underline-offset-4 hover:underline"
                      onClick={() => setView("logs")}
                    >
                      Log Explorer
                    </button>{" "}
                    or filter by this source via the file dropdown.
                  </div>
                  <Button variant="ghost" size="sm" className="mt-2" onClick={() => setView("logs")}>
                    Open Log Explorer
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {files.length > 0 && (
        <Card className="gap-3 py-4">
          <CardHeader className="flex flex-row items-center gap-2 px-4">
            <CardTitle className="text-sm">
              Loaded data{" "}
              <span className="font-normal text-muted-foreground">
                ({files.length} · {fmtNum(totalEntries)} entries)
              </span>
            </CardTitle>
            <span className="flex-1" />
            <Button variant="ghost" size="sm" disabled={busy} onClick={clearAll} className="text-destructive hover:text-destructive">
              <Trash2 /> Clear all data
            </Button>
          </CardHeader>
          <CardContent className="px-4">
            <ul className="flex flex-col">
              {files.map((f) => (
                <li key={f.id} className="flex items-center gap-2 border-b py-1.5 text-sm last:border-0">
                  <span className="flex-1 truncate font-mono" title={f.path ?? f.name}>
                    {f.name}
                  </span>
                  <span className="w-[180px] text-right text-xs text-muted-foreground">
                    {fmtNum(f.entryCount)} rows · {fmtBytes(f.sizeBytes)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    disabled={busy}
                    title="Delete this dataset"
                    onClick={() => removeFile(f.id, f.name)}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
