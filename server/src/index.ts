import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { WebSocketServer, WebSocket } from "ws";
import type { WsClientMessage, WsServerMessage } from "@iis/shared";
import { config, ensureDataDirs } from "./config.js";
import { getDb } from "./db/database.js";
import { api } from "./routes/api.js";
import { bus } from "./events.js";
import { startTail, stopTail, getTailStatus } from "./live/tail-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

ensureDataDirs();
getDb(); // open + migrate on boot

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use("/api", api);

// Serve the built client in production (dev uses the Vite server + proxy).
const clientDist = path.resolve(__dirname, "..", "..", "client", "dist");
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get("*", (_req, res) => res.sendFile(path.join(clientDist, "index.html")));
}

const server = http.createServer(app);

// ---- WebSocket: push ingest progress + live-tail to clients ----
const wss = new WebSocketServer({ server, path: "/ws" });
const clients = new Set<WebSocket>();

function broadcast(msg: WsServerMessage): void {
  const data = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}

bus.on("ingest", (progress) => broadcast({ type: "ingest", progress }));
bus.on("tail", (entries) => broadcast({ type: "tail", entries }));
bus.on("tail-status", (status) => broadcast({ type: "tail-status", ...status }));

wss.on("connection", (ws) => {
  clients.add(ws);
  const status = getTailStatus();
  ws.send(JSON.stringify({ type: "tail-status", ...status } satisfies WsServerMessage));

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as WsClientMessage;
      if (msg.type === "tail-start") startTail(msg.path);
      else if (msg.type === "tail-stop") stopTail();
    } catch (err) {
      ws.send(
        JSON.stringify({
          type: "error",
          message: err instanceof Error ? err.message : "bad message",
        } satisfies WsServerMessage),
      );
    }
  });

  ws.on("close", () => clients.delete(ws));
});

server.listen(config.port, () => {
  console.log(`[server] IIS Log Viewer API on http://localhost:${config.port}`);
  console.log(`[server] DB: ${config.dbPath}`);
});
