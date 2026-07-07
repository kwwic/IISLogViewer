import { useQuery } from "@tanstack/react-query";
import { api } from "./api/client";
import { useApp, type View } from "./state/AppState";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { LogsView } from "./components/LogsView";
import { SourcesView } from "./components/SourcesView";
import { AnalyticsView } from "./components/AnalyticsView";
import { MapView } from "./components/MapView";
import { SecurityView } from "./components/SecurityView";
import { LiveTailView } from "./components/LiveTailView";

export function App() {
  const { view } = useApp();

  // Are there any ingested files yet? Drives the empty state.
  const { data: files } = useQuery({ queryKey: ["files"], queryFn: api.listFiles, refetchInterval: 4000 });
  const hasData = (files?.reduce((a, f) => a + f.entryCount, 0) ?? 0) > 0;

  return (
    <div className="grid h-screen grid-cols-[220px_1fr]">
      <Sidebar />
      <div className="flex h-screen min-w-0 flex-col overflow-hidden">
        <TopBar />
        <div className="flex-1 overflow-auto p-4">
          {hasData || view === "sources" ? <ActiveView view={view} /> : <EmptyState />}
        </div>
      </div>
    </div>
  );
}

function ActiveView({ view }: { view: View }) {
  switch (view) {
    case "logs":
      return <LogsView />;
    case "sources":
      return <SourcesView />;
    case "analytics":
      return <AnalyticsView />;
    case "map":
      return <MapView />;
    case "security":
      return <SecurityView />;
    case "live":
      return <LiveTailView />;
  }
}

function EmptyState() {
  const { setView } = useApp();
  return (
    <div className="grid h-[60vh] place-items-center text-center text-muted-foreground">
      <div>
        <div className="mb-1.5 text-base font-medium text-foreground">No log data yet</div>
        <div>Upload an IIS / W3C log file using the button above,</div>
        <div className="mt-1">
          or browse a local IIS log directory in{" "}
          <button
            className="cursor-pointer text-primary underline-offset-4 hover:underline"
            onClick={() => setView("sources")}
          >
            Sources
          </button>
          .
        </div>
        <div className="mt-2.5 font-mono text-foreground">npm run gen:sample</div>
        <div className="mt-1">
          then ingest <span className="font-mono">data/logs/sample-iis.log</span>.
        </div>
      </div>
    </div>
  );
}
