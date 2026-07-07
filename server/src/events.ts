import { EventEmitter } from "node:events";
import type { IngestProgress, LogEntry } from "@iis/shared";

// Process-wide event bus. The WebSocket layer subscribes here to push ingest
// progress and live-tail entries to connected clients.
interface AppEvents {
  ingest: (progress: IngestProgress) => void;
  tail: (entries: LogEntry[]) => void;
  "tail-status": (status: { watching: boolean; path: string | null }) => void;
}

class TypedEmitter extends EventEmitter {
  override emit<K extends keyof AppEvents>(event: K, ...args: Parameters<AppEvents[K]>): boolean {
    return super.emit(event, ...args);
  }
  override on<K extends keyof AppEvents>(event: K, listener: AppEvents[K]): this {
    return super.on(event, listener as (...args: unknown[]) => void);
  }
  override off<K extends keyof AppEvents>(event: K, listener: AppEvents[K]): this {
    return super.off(event, listener as (...args: unknown[]) => void);
  }
}

export const bus = new TypedEmitter();
bus.setMaxListeners(50);
