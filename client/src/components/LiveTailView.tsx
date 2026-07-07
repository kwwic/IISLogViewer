import { useCallback, useEffect, useRef, useState } from "react";
import type { LogEntry, WsServerMessage } from "@iis/shared";
import { api } from "../api/client";
import { useWsMessages } from "../api/ws";
import { fmtClock, statusColor } from "../utils/format";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const MAX_LINES = 2000;

export function LiveTailView() {
  const [path, setPath] = useState("");
  const [watching, setWatching] = useState(false);
  const [watchPath, setWatchPath] = useState<string | null>(null);
  const [lines, setLines] = useState<LogEntry[]>([]);
  const viewRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const onMsg = useCallback((msg: WsServerMessage) => {
    if (msg.type === "tail-status") {
      setWatching(msg.watching);
      setWatchPath(msg.path);
    } else if (msg.type === "tail") {
      setLines((prev) => [...prev, ...msg.entries].slice(-MAX_LINES));
    }
  }, []);
  useWsMessages(onMsg);

  // Auto-scroll to bottom unless the user scrolled up.
  useEffect(() => {
    const el = viewRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  function onScroll() {
    const el = viewRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }

  async function start() {
    if (!path) return;
    await api.tailStart(path);
    setLines([]);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="py-4">
        <CardContent className="px-4">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "size-2 rounded-full",
                watching ? "shadow-[0_0_6px_var(--ok)]" : "",
              )}
              style={{ background: watching ? "var(--ok)" : "var(--muted-foreground)" }}
            />
            <span>{watching ? `Tailing ${watchPath}` : "Not watching"}</span>
            <div className="flex-1" />
            <Input
              className="h-8 w-[360px]"
              placeholder="Absolute path to a .log file to tail…"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && start()}
            />
            {watching ? (
              <Button variant="outline" size="sm" onClick={() => api.tailStop()}>
                Stop
              </Button>
            ) : (
              <Button size="sm" onClick={start}>
                Start tail
              </Button>
            )}
          </div>
          <div className="mt-2 text-xs text-muted-foreground">
            New lines appended to the file stream in via WebSocket and are also ingested into the database.
            Tip: tail <span className="font-mono">data/logs/sample-iis.log</span> and append lines to see it live.
          </div>
        </CardContent>
      </Card>

      <div
        ref={viewRef}
        onScroll={onScroll}
        className="h-[calc(100vh-220px)] overflow-auto rounded-xl border bg-[#0a0d12] p-2.5 font-mono text-xs text-neutral-200"
      >
        {lines.length === 0 && <div className="text-neutral-500">Waiting for new log lines…</div>}
        {lines.map((e) => (
          <div className="whitespace-nowrap py-px" key={e.id}>
            <span className="text-neutral-500">{fmtClock(e.ts)}</span>{" "}
            <span className="text-[#58a6ff]">{e.clientIp}</span> {e.method}{" "}
            <span style={{ color: statusColor(e.status) }}>{e.status}</span> {e.uriStem}
            {e.uriQuery ? <span className="text-neutral-500">?{e.uriQuery}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
