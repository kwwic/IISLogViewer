import { useEffect } from "react";
import type { WsClientMessage, WsServerMessage } from "@iis/shared";

type Handler = (msg: WsServerMessage) => void;

// Single reconnecting WebSocket shared across the app.
class WsClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<Handler>();
  private reconnectTimer: number | null = null;

  private connect(): void {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as WsServerMessage;
        this.handlers.forEach((h) => h(msg));
      } catch {
        /* ignore malformed */
      }
    };
    this.ws.onclose = () => {
      this.ws = null;
      if (this.handlers.size > 0) this.scheduleReconnect();
    };
    this.ws.onerror = () => this.ws?.close();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer != null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1500);
  }

  subscribe(h: Handler): () => void {
    this.handlers.add(h);
    if (!this.ws) this.connect();
    return () => {
      this.handlers.delete(h);
    };
  }

  send(msg: WsClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}

export const wsClient = new WsClient();

/** Subscribe to WebSocket messages for the lifetime of a component. */
export function useWsMessages(handler: Handler): void {
  useEffect(() => wsClient.subscribe(handler), [handler]);
}
