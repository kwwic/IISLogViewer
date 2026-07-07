import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import type { IngestProgress, WsServerMessage } from "@iis/shared";
import { api } from "../api/client";
import { useWsMessages } from "../api/ws";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

export function UploadControl() {
  const inputRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const [progress, setProgress] = useState<IngestProgress | null>(null);
  const [activeJob, setActiveJob] = useState<string | null>(null);

  const onMsg = useCallback(
    (msg: WsServerMessage) => {
      if (msg.type !== "ingest") return;
      if (activeJob && msg.progress.jobId !== activeJob) return;
      setProgress(msg.progress);
      if (msg.progress.phase === "done") {
        // Refresh every dependent view once ingestion completes.
        qc.invalidateQueries();
        setTimeout(() => setProgress(null), 2500);
      }
    },
    [activeJob, qc],
  );
  useWsMessages(onMsg);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setProgress({
      jobId: "pending",
      fileName: file.name,
      phase: "queued",
      bytesProcessed: 0,
      bytesTotal: file.size,
      linesParsed: 0,
      entriesInserted: 0,
      errorCount: 0,
    });
    const { jobId } = await api.uploadFile(file);
    setActiveJob(jobId);
    e.target.value = "";
  }

  const pct =
    progress && progress.bytesTotal > 0
      ? Math.min(100, Math.round((progress.bytesProcessed / progress.bytesTotal) * 100))
      : progress?.phase === "done"
        ? 100
        : 0;

  return (
    <div className="flex items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".log,.txt,text/plain"
        className="hidden"
        onChange={onPick}
      />
      <Button size="sm" onClick={() => inputRef.current?.click()}>
        <Upload /> Upload log
      </Button>
      {progress && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {progress.phase === "indexing"
              ? "Indexing…"
              : progress.phase === "done"
                ? `✓ ${progress.entriesInserted.toLocaleString()} rows`
                : `${progress.fileName} — ${progress.entriesInserted.toLocaleString()} rows`}
          </span>
          <Progress value={pct} className="w-[120px]" />
        </div>
      )}
    </div>
  );
}
