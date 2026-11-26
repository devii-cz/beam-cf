import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import {
  INSPECT_REPLAY_BODY_BYTES,
  inspectorHtml,
  type InspectEventMessage,
} from "@devii-cz/beam-protocol";

const PREFERRED_PORT = 4040;
const MAX_EVENTS = 200;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export type ReplayTarget = "local" | "public";

export type ReplayRequest = {
  requestId: string;
  target: ReplayTarget;
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
};

export type ReplayResult = {
  status: number;
  requestId: string;
};

export type ReplayHandler = (req: ReplayRequest) => Promise<ReplayResult>;

export type PublishOpts = {
  requestBody?: Uint8Array | null;
};

export type InspectServer = {
  url: string;
  port: number;
  publish: (event: InspectEventMessage, opts?: PublishOpts) => void;
  setReplayHandler: (handler: ReplayHandler | null) => void;
  close: () => Promise<void>;
};

type WsClient = {
  socket: Duplex;
  alive: boolean;
};

export type InspectServerOptions = {
  publicUrl?: string;
};

export async function startInspectServer(
  options: InspectServerOptions = {},
): Promise<InspectServer> {
  const events: InspectEventMessage[] = [];
  const bodies = new Map<string, Uint8Array>();
  const clients = new Set<WsClient>();
  let replayHandler: ReplayHandler | null = null;

  const publish = (
    event: InspectEventMessage,
    opts?: PublishOpts,
  ): void => {
    const enriched = enrichForReplay(event, opts?.requestBody ?? null, bodies);
    events.unshift(enriched);
    while (events.length > MAX_EVENTS) {
      const removed = events.pop();
      if (removed) bodies.delete(removed.requestId);
    }
    const payload = JSON.stringify(enriched);
    for (const client of clients) {
      try {
        sendText(client.socket, payload);
      } catch {
        client.alive = false;
      }
    }
    for (const client of [...clients]) {
      if (!client.alive) {
        clients.delete(client);
        try {
          client.socket.destroy();
        } catch {
          /* ignore */
        }
      }
    }
  };

  const html = inspectorHtml("/ws", { publicUrl: options.publicUrl });

  const server = createServer((req, res) => {
    void handleHttp(req, res, html, {
      events,
      bodies,
      getReplayHandler: () => replayHandler,
    });
  });

  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(req, socket, head, clients, events);
  });

  const port = await listenPrefer(server, PREFERRED_PORT);
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    port,
    publish,
    setReplayHandler: (handler) => {
      replayHandler = handler;
    },
    close: () =>
      new Promise((resolve, reject) => {
        for (const client of clients) {
          try {
            client.socket.end();
          } catch {
            /* ignore */
          }
        }
        clients.clear();
        bodies.clear();
        events.length = 0;
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function enrichForReplay(
  event: InspectEventMessage,
  requestBody: Uint8Array | null,
  bodies: Map<string, Uint8Array>,
): InspectEventMessage {
  bodies.delete(event.requestId);
  if (requestBody && requestBody.byteLength > 0) {
    if (requestBody.byteLength > INSPECT_REPLAY_BODY_BYTES) {
      return {
        ...event,
        replayable: false,
        replayDisabledReason: "body too large",
      };
    }
    bodies.set(event.requestId, requestBody);
    return {
      ...event,
      replayable: true,
      replayDisabledReason: undefined,
    };
  }
  return {
    ...event,
    replayable: event.replayable ?? true,
    replayDisabledReason: event.replayDisabledReason,
  };
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  html: string,
  ctx: {
    events: InspectEventMessage[];
    bodies: Map<string, Uint8Array>;
    getReplayHandler: () => ReplayHandler | null;
  },
): Promise<void> {
  const path = req.url?.split("?")[0] ?? "/";
  if (req.method === "GET" && (path === "/" || path === "/index.html")) {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(html);
    return;
  }
  if (req.method === "GET" && path === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("ok");
    return;
  }
  if (req.method === "POST" && path === "/replay") {
    await handleReplay(req, res, ctx);
    return;
  }
  if (req.method === "GET" && path.startsWith("/body/")) {
    const requestId = decodeURIComponent(path.slice("/body/".length));
    const raw = ctx.bodies.get(requestId);
    if (!raw) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(Buffer.from(raw));
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

async function handleReplay(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: {
    events: InspectEventMessage[];
    bodies: Map<string, Uint8Array>;
    getReplayHandler: () => ReplayHandler | null;
  },
): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    json(res, 400, { ok: false, error: "invalid json" });
    return;
  }
  if (!body || typeof body !== "object") {
    json(res, 400, { ok: false, error: "invalid body" });
    return;
  }
  const { requestId, target } = body as {
    requestId?: unknown;
    target?: unknown;
  };
  if (typeof requestId !== "string" || !requestId) {
    json(res, 400, { ok: false, error: "requestId required" });
    return;
  }
  if (target !== "local" && target !== "public") {
    json(res, 400, { ok: false, error: "target must be local or public" });
    return;
  }

  const event = ctx.events.find((e) => e.requestId === requestId);
  if (!event) {
    json(res, 404, { ok: false, error: "not found" });
    return;
  }
  if (!event.replayable) {
    json(res, 409, {
      ok: false,
      error: event.replayDisabledReason ?? "not replayable",
    });
    return;
  }

  const handler = ctx.getReplayHandler();
  if (!handler) {
    json(res, 503, { ok: false, error: "replay unavailable" });
    return;
  }

  try {
    const result = await handler({
      requestId,
      target,
      method: event.method,
      path: event.path,
      headers: { ...event.requestHeaders },
      body: ctx.bodies.get(requestId) ?? null,
    });
    json(res, 200, { ok: true, status: result.status, requestId: result.requestId });
  } catch (err) {
    const message = err instanceof Error ? err.message : "replay failed";
    json(res, 502, { ok: false, error: message });
  }
}

function json(
  res: ServerResponse,
  status: number,
  payload: Record<string, unknown>,
): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as unknown;
}

function handleUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  _head: Buffer,
  clients: Set<WsClient>,
  events: InspectEventMessage[],
): void {
  const path = req.url?.split("?")[0] ?? "/";
  if (path !== "/ws") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (req.headers.upgrade?.toLowerCase() !== "websocket" || typeof key !== "string") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  const accept = createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");

  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n` +
      "\r\n",
  );

  const client: WsClient = { socket, alive: true };
  clients.add(client);

  socket.on("error", () => {
    client.alive = false;
    clients.delete(client);
  });
  socket.on("close", () => {
    client.alive = false;
    clients.delete(client);
  });
  socket.on("data", (buf: Buffer) => {
    handleClientFrame(buf, client, clients);
  });

  for (let i = events.length - 1; i >= 0; i--) {
    try {
      sendText(socket, JSON.stringify(events[i]));
    } catch {
      client.alive = false;
      clients.delete(client);
      return;
    }
  }
}

function handleClientFrame(
  buf: Buffer,
  client: WsClient,
  clients: Set<WsClient>,
): void {
  if (buf.byteLength < 2) return;
  const opcode = buf[0]! & 0x0f;
  if (opcode === 0x8) {
    client.alive = false;
    clients.delete(client);
    try {
      client.socket.end();
    } catch {
      /* ignore */
    }
    return;
  }
  if (opcode === 0x9) {
    try {
      const { payload } = parseClientFrame(buf);
      sendFrame(client.socket, 0x8a, payload);
    } catch {
      /* ignore */
    }
  }
}

function parseClientFrame(buf: Buffer): { payload: Buffer } {
  const second = buf[1]!;
  const masked = (second & 0x80) !== 0;
  let len = second & 0x7f;
  let offset = 2;
  if (len === 126) {
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  let mask: Buffer | null = null;
  if (masked) {
    mask = buf.subarray(offset, offset + 4);
    offset += 4;
  }
  const payload = Buffer.from(buf.subarray(offset, offset + len));
  if (mask) {
    for (let i = 0; i < payload.byteLength; i++) {
      payload[i] = payload[i]! ^ mask[i % 4]!;
    }
  }
  return { payload };
}

function sendText(socket: Duplex, text: string): void {
  sendFrame(socket, 0x81, Buffer.from(text, "utf8"));
}

function sendFrame(socket: Duplex, firstByte: number, payload: Buffer): void {
  const len = payload.byteLength;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = firstByte;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = firstByte;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = firstByte;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function listenPrefer(server: Server, preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off("error", onError);
      if (err.code === "EADDRINUSE" && preferred !== 0) {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          const addr = server.address();
          if (addr && typeof addr === "object") resolve(addr.port);
          else reject(new Error("inspect server: no address"));
        });
        return;
      }
      reject(err);
    };

    server.once("error", onError);
    server.listen(preferred, "127.0.0.1", () => {
      server.off("error", onError);
      const addr = server.address();
      if (addr && typeof addr === "object") resolve(addr.port);
      else reject(new Error("inspect server: no address"));
    });
  });
}
