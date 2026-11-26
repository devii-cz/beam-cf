import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-terminal";
import type { BeamConfig } from "./config";
import { randomPin } from "./config";
import {
  loadEmbeddedWorkerJs,
  openBrowser,
  pickReachableLanUrl,
} from "./cf-api";
import {
  assessWorkerSkew,
  fetchBeamHealth,
  workerBundleIdFromJs,
} from "./worker-bundle";
import {
  BEAM_REPLAY_HEADER,
  beamAuthProtocol,
  BODY_CHUNK_BYTES,
  chunkBytes,
  classifyDisconnect,
  decodeBinaryFrame,
  encodeBinaryFrame,
  FRAME_REQUEST_BODY,
  FRAME_RESPONSE_BODY,
  FRAME_WS_DATA,
  HEARTBEAT_MS,
  headersToRecord,
  INSPECT_BODY_PREVIEW_BYTES,
  isStreamingContentType,
  MAX_BODY_BYTES,
  MAX_WS_CHANNELS,
  previewBody,
  PROTOCOL_VERSION,
  STREAM_IDLE_TIMEOUT_MS,
  STREAM_MAX_MS,
  type ControlMessage,
  type InspectEventMessage,
  type RequestMetaMessage,
  type WsOpenMessage,
} from "@devii-cz/beam-protocol";
import {
  startInspectServer,
  type InspectServer,
  type ReplayRequest,
  type ReplayResult,
} from "./inspect-server";
import { detectInteractive, humanDisconnect } from "./ui";
import { createBootstrapScreen } from "./tui/bootstrap";
import { startPlainScreen } from "./tui/plain";
import { qrLines } from "./tui/qr";
import { startInkScreen } from "./tui/session";
import type { TunnelScreen } from "./tui/types";

export type TunnelOptions = {
  port: number;
  host: string;
  subdomain: string;
  pin: string | false;
  pinLength: 4 | 6 | 8;
  qr: boolean;
  inspect: boolean;
  exclusive: boolean;
  open: boolean;
  quiet: boolean;
};

type TunnelSession = {
  pin: string | null;
  bootId: string;
  publicUrl: string;
  wsUrl: string;
  protocols: string[];
  inspectUrl: string | null;
};

type TunnelCtx = {
  screen: TunnelScreen;
  ink: boolean;
  opts: TunnelOptions;
  session: TunnelSession;
  inspect: InspectServer;
  firstConnect: boolean;
  announcedDrop: boolean;
  attempt: number;
};

export async function runTunnel(
  config: BeamConfig,
  opts: TunnelOptions,
): Promise<void> {
  const pin =
    opts.pin === false
      ? null
      : opts.pin === ""
        ? randomPin(opts.pinLength)
        : opts.pin;

  const publicUrl = buildPublicUrl(config, opts.subdomain);
  const qrUrl = pin ? `${publicUrl}?pin=${pin}` : publicUrl;

  const { wsUrl, protocols } = buildWsConnect(
    config,
    opts.subdomain,
    config.tunnel.authToken,
  );

  const localHost = await resolveLocalHost(opts.host, opts.port);
  const tunnelOpts: TunnelOptions = { ...opts, host: localHost };
  const localUrl = localBaseUrl(localHost, opts.port);
  const lanUrl = await pickReachableLanUrl(opts.port);

  let warning: string | null = null;
  if (localHost !== opts.host) {
    warning = `preferred ${opts.host} unreachable; using ${localHost}`;
  }
  if (!(await probeLocal(localHost, opts.port))) {
    warning =
      (warning ? `${warning}. ` : "") +
      `nothing accepted TCP on port ${opts.port} — start your dev server first`;
  }

  try {
    const health = await fetchBeamHealth(publicUrl);
    const workerJs = await loadEmbeddedWorkerJs();
    const expectedBundleId = workerBundleIdFromJs(workerJs);
    const skew = assessWorkerSkew(health, expectedBundleId);
    if (skew.kind === "outdated") {
      warning = (warning ? `${warning}. ` : "") + skew.message;
    }
  } catch {
    /* ignore */
  }

  const inspect = await startInspectServer({ publicUrl });
  const localInspectUrl = inspect.url;

  const useInk = detectInteractive(process.stdout) && !process.env.BEAM_PLAIN;
  const lines = opts.qr ? qrLines(qrUrl) : [];
  const meta = {
    publicUrl,
    localUrl,
    lanUrl,
    pin,
    exclusive: opts.exclusive,
    inspectUrl: localInspectUrl,
    warning,
    quiet: opts.quiet,
    version: readCliVersion(),
    qrLines: lines,
    qrVisible: opts.qr && lines.length > 0,
  };

  let stopping = false;
  let activeWs: WebSocket | null = null;
  let uiMounted = false;

  // defer ui until hello_ok
  let screen: TunnelScreen = createBootstrapScreen();

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      activeWs?.close(1000, "cli stop");
    } catch {
      /* ignore */
    }
    // let edge clear exclusive lock
    await sleep(200);
    try {
      await inspect.close();
    } catch {
      /* ignore */
    }
    screen.setStatus({ kind: "stopped" });
    await screen.unmount();
    process.exit(0);
  };

  const mountUi = (): void => {
    if (uiMounted) return;
    uiMounted = true;
    if (useInk) {
      screen = startInkScreen({
        meta,
        onQuit: () => {
          void stop();
        },
        onOpenInspect: () => {
          void openBrowser(localInspectUrl);
        },
        onOpenPublic: () => {
          void openBrowser(publicUrl);
        },
      });
    } else {
      if (opts.qr) {
        qrcode.generate(qrUrl, { small: true });
        console.log("");
      }
      screen = startPlainScreen(meta);
    }
    ctx.screen = screen;
    ctx.ink = useInk;
  };

  const ctx: TunnelCtx = {
    screen,
    ink: false,
    opts: tunnelOpts,
    session: {
      pin,
      bootId: crypto.randomUUID(),
      publicUrl,
      wsUrl,
      protocols,
      inspectUrl: localInspectUrl,
    },
    inspect,
    firstConnect: true,
    announcedDrop: false,
    attempt: 0,
  };

  inspect.setReplayHandler((req) => executeReplay(ctx, req));

  process.once("SIGINT", () => {
    void stop();
  });
  process.once("SIGTERM", () => {
    void stop();
  });

  if (opts.inspect) {
    void openBrowser(localInspectUrl);
  }

  await connectLoop(ctx, {
    isStopping: () => stopping,
    setActiveWs: (ws) => {
      activeWs = ws;
    },
    mountUi,
    stop,
  });
}

async function connectLoop(
  ctx: TunnelCtx,
  ctl: {
    isStopping: () => boolean;
    setActiveWs: (ws: WebSocket | null) => void;
    mountUi: () => void;
    stop: () => Promise<void>;
  },
): Promise<void> {
  ctx.screen.setStatus({ kind: "connecting" });

  for (;;) {
    if (ctl.isStopping()) return;
    try {
      ctx.attempt++;
      await openSession(ctx, ctl);
      return;
    } catch (err) {
      if (ctl.isStopping()) return;
      ctl.setActiveWs(null);
      const msg = err instanceof Error ? err.message : String(err);
      const kind = classifyDisconnect(msg);
      const human = humanDisconnect(msg);
      // exclusive edge linger: retry first connect
      if (
        msg === "exclusive" &&
        ctx.opts.exclusive &&
        ctx.firstConnect &&
        ctx.attempt < 5
      ) {
        await sleep(300 * ctx.attempt);
        continue;
      }
      if (kind === "permanent") {
        const hadUi = ctx.ink;
        if (hadUi) {
          ctx.screen.setStatus({ kind: "disconnected", reason: human });
          await ctx.screen.unmount();
        }
        if (msg === "exclusive") {
          console.error(
            "beam: refused — this tunnel is locked by another exclusive (−e) client",
          );
        } else if (msg === "replaced") {
          console.error("beam: replaced by another beam client");
        } else if (msg === "protocol_mismatch") {
          console.error(`beam: ${human}`);
        } else {
          console.error(`beam: disconnected — ${human}`);
        }
        process.exit(msg === "replaced" ? 0 : 1);
      }
      const delay = Math.min(30_000, 500 * 2 ** Math.min(ctx.attempt, 5));
      if (!ctx.announcedDrop) {
        ctx.announcedDrop = true;
        if (!ctx.ink) {
          ctx.screen.warn?.(`  Connection lost (${human})`);
        }
      }
      await sleepWithCountdown(ctx, delay, ctx.attempt, ctl.isStopping);
    }
  }
}

async function sleepWithCountdown(
  ctx: TunnelCtx,
  delayMs: number,
  attempt: number,
  isStopping: () => boolean,
): Promise<void> {
  const end = Date.now() + delayMs;
  let lastSec = -1;
  for (;;) {
    if (isStopping()) return;
    const left = Math.max(0, end - Date.now());
    if (left <= 0) return;
    const sec = Math.max(1, Math.ceil(left / 1000));
    if (sec !== lastSec) {
      lastSec = sec;
      ctx.screen.setStatus({
        kind: "reconnecting",
        attempt,
        retryInMs: left,
      });
    }
    const nextBoundary = end - (sec - 1) * 1000;
    const wait = Math.max(50, Math.min(nextBoundary - Date.now(), left));
    await sleep(wait);
  }
}

function openSession(
  ctx: TunnelCtx,
  ctl: {
    setActiveWs: (ws: WebSocket | null) => void;
    mountUi: () => void;
  },
): Promise<void> {
  const { opts, session } = ctx;
  return new Promise((_resolve, reject) => {
    const ws = new WebSocket(session.wsUrl, session.protocols);
    ctl.setActiveWs(ws);
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let peerWarnTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const pendingBodies = new Map<
      string,
      { chunks: Uint8Array[]; final: boolean; bytes: number }
    >();
    const pendingWsData = new Map<
      string,
      { chunks: Uint8Array[]; bytes: number }
    >();
    const localSockets = new Map<string, WebSocket>();

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      if (heartbeat) clearInterval(heartbeat);
      if (peerWarnTimer) clearTimeout(peerWarnTimer);
      for (const local of localSockets.values()) {
        try {
          local.close();
        } catch {
          /* ignore */
        }
      }
      localSockets.clear();
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      reject(err);
    };

    try {
      (ws as WebSocket & { binaryType?: string }).binaryType = "arraybuffer";
    } catch {
      /* ignore */
    }

    ws.addEventListener("open", () => {
      const hello: ControlMessage = {
        type: "hello",
        v: PROTOCOL_VERSION,
        subdomain: opts.subdomain,
        exclusive: opts.exclusive,
        pin: session.pin,
        bootId: session.bootId,
      };
      ws.send(JSON.stringify(hello));
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping" } satisfies ControlMessage));
        }
      }, HEARTBEAT_MS);
    });

    ws.addEventListener("message", async (ev) => {
      try {
        if (typeof ev.data !== "string") {
          const buf = await wsDataToArrayBuffer(ev.data);
          const { frameType, id, body, final } = decodeBinaryFrame(buf);
          if (frameType === FRAME_REQUEST_BODY) {
            let entry = pendingBodies.get(id);
            if (!entry) {
              entry = { chunks: [], final: false, bytes: 0 };
              pendingBodies.set(id, entry);
            }
            entry.bytes += body.byteLength;
            if (entry.bytes > MAX_BODY_BYTES) {
              pendingBodies.delete(id);
              await sendPlain(
                ws,
                id,
                413,
                "beam: request body too large\n",
              );
              return;
            }
            if (body.byteLength) entry.chunks.push(body);
            if (final) entry.final = true;
            return;
          }
          if (frameType === FRAME_WS_DATA) {
            const local = localSockets.get(id);
            if (!local || local.readyState !== WebSocket.OPEN) return;
            let entry = pendingWsData.get(id);
            if (!entry) {
              entry = { chunks: [], bytes: 0 };
              pendingWsData.set(id, entry);
            }
            if (body.byteLength) {
              entry.chunks.push(body);
              entry.bytes += body.byteLength;
            }
            if (final) {
              pendingWsData.delete(id);
              const full = concat(entry.chunks);
              local.send(full);
            }
          }
          return;
        }

        const msg = JSON.parse(ev.data) as ControlMessage;
        if (msg.type === "hello_ok") {
          const first = ctx.firstConnect;
          ctx.firstConnect = false;
          ctx.announcedDrop = false;
          ctx.attempt = 0;
          ctl.mountUi();
          if (first && opts.open) await openBrowser(session.publicUrl);
          ctx.screen.setStatus({ kind: "live" });
          return;
        }
        if (msg.type === "hello_reject") {
          const reason = msg.reason.toLowerCase();
          if (reason.includes("protocol")) {
            fail(new Error("protocol_mismatch"));
          } else if (reason.includes("exclusive")) {
            fail(new Error("exclusive"));
          } else {
            fail(new Error(msg.reason));
          }
          return;
        }
        if (msg.type === "replaced") {
          fail(new Error("replaced"));
          return;
        }
        if (msg.type === "peer_rejected") {
          const when = new Date(msg.at).toLocaleTimeString("en-GB", {
            hour12: false,
          });
          const text = `another beam client tried to connect · blocked ${when}`;
          ctx.screen.setMeta({ warning: text });
          if (peerWarnTimer) clearTimeout(peerWarnTimer);
          peerWarnTimer = setTimeout(() => {
            peerWarnTimer = null;
            ctx.screen.setMeta({ warning: null });
          }, 5_000);
          logRequest(
            ctx,
            {
              method: "PEER",
              path: "connect",
              status: "block",
              note: "exclusive",
            },
            "warn",
          );
          return;
        }
        if (msg.type === "pong") return;
        if (msg.type === "request_meta") {
          await handleLocalRequest(ws, ctx, msg, pendingBodies);
          return;
        }
        if (msg.type === "ws_open") {
          await handleWsOpen(ws, ctx, msg, localSockets);
          return;
        }
        if (msg.type === "ws_close") {
          const local = localSockets.get(msg.channelId);
          if (local) {
            localSockets.delete(msg.channelId);
            try {
              local.close(msg.code ?? 1000, msg.reason ?? "");
            } catch {
              /* ignore */
            }
          }
          return;
        }
        if (msg.type === "ws_error") {
          const local = localSockets.get(msg.channelId);
          if (local) {
            localSockets.delete(msg.channelId);
            try {
              local.close(1011, "error");
            } catch {
              /* ignore */
            }
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        ctx.screen.error?.(`  proxy error: ${message}`);
        if (ctx.ink) {
          ctx.screen.addRequest({
            method: "ERR",
            path: "proxy",
            status: "err",
            note: message,
          });
        }
      }
    });

    ws.addEventListener("close", (ev) => {
      if (ev.code === 1008) fail(new Error("exclusive"));
      else if (ev.code === 1002) fail(new Error("protocol_mismatch"));
      else if (ev.reason === "unauthorized") fail(new Error("unauthorized"));
      else fail(new Error("socket closed"));
    });
    ws.addEventListener("error", () => {
      fail(new Error("socket error"));
    });
  });
}

function logRequest(
  ctx: TunnelCtx,
  row: { method: string; path: string; status: string; note?: string },
  level: "log" | "warn" | "error" = "log",
): void {
  if (level === "log" && ctx.opts.quiet) return;
  if (ctx.ink) {
    ctx.screen.addRequest(row);
    return;
  }
  if (ctx.opts.quiet && level === "log") return;
  const line = `  ${row.method.padEnd(6, " ")} ${row.path}  → ${row.status}${row.note ? ` (${row.note})` : ""}`;
  if (level === "warn") ctx.screen.warn?.(line);
  else if (level === "error") ctx.screen.error?.(line);
  else ctx.screen.addRequest(row);
}

async function handleWsOpen(
  control: WebSocket,
  ctx: TunnelCtx,
  msg: WsOpenMessage,
  localSockets: Map<string, WebSocket>,
): Promise<void> {
  const { opts } = ctx;
  if (localSockets.size >= MAX_WS_CHANNELS) {
    control.send(
      JSON.stringify({
        type: "ws_open_reject",
        channelId: msg.channelId,
        reason: `too many channels (max ${MAX_WS_CHANNELS})`,
        status: 503,
      } satisfies ControlMessage),
    );
    return;
  }

  const target = `${wsLocalBaseUrl(opts.host, opts.port)}${msg.path}`;
  try {
    const protocols = msg.protocols?.filter(
      (p) => !p.startsWith("beam."),
    );
    const local =
      protocols && protocols.length
        ? new WebSocket(target, protocols)
        : new WebSocket(target);

    try {
      (local as WebSocket & { binaryType?: string }).binaryType = "arraybuffer";
    } catch {
      /* ignore */
    }

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("local ws timeout")), 15_000);
      local.addEventListener("open", () => {
        clearTimeout(t);
        resolve();
      });
      local.addEventListener("error", () => {
        clearTimeout(t);
        reject(new Error("local ws error"));
      });
    });

    localSockets.set(msg.channelId, local);

    control.send(
      JSON.stringify({
        type: "ws_open_ok",
        channelId: msg.channelId,
        protocol: local.protocol || undefined,
      } satisfies ControlMessage),
    );

    local.addEventListener("message", async (ev) => {
      if (control.readyState !== WebSocket.OPEN) return;
      try {
        if (typeof ev.data === "string") {
          const enc = new TextEncoder().encode(ev.data);
          for await (const { chunk, final } of chunkBytes(enc, BODY_CHUNK_BYTES)) {
            control.send(
              encodeBinaryFrame(FRAME_WS_DATA, msg.channelId, chunk, final),
            );
          }
        } else {
          const buf = await wsDataToArrayBuffer(ev.data);
          const bytes = new Uint8Array(buf);
          for await (const { chunk, final } of chunkBytes(
            bytes,
            BODY_CHUNK_BYTES,
          )) {
            control.send(
              encodeBinaryFrame(FRAME_WS_DATA, msg.channelId, chunk, final),
            );
          }
        }
      } catch {
        /* ignore */
      }
    });

    local.addEventListener("close", (ev) => {
      localSockets.delete(msg.channelId);
      if (control.readyState !== WebSocket.OPEN) return;
      control.send(
        JSON.stringify({
          type: "ws_close",
          channelId: msg.channelId,
          code: ev.code,
          reason: ev.reason,
        } satisfies ControlMessage),
      );
    });

    local.addEventListener("error", () => {
      localSockets.delete(msg.channelId);
      if (control.readyState !== WebSocket.OPEN) return;
      control.send(
        JSON.stringify({
          type: "ws_error",
          channelId: msg.channelId,
          message: "local websocket error",
        } satisfies ControlMessage),
      );
    });

    logRequest(ctx, {
      method: "WS",
      path: msg.path,
      status: "open",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "ws open failed";
    logRequest(
      ctx,
      { method: "WS", path: msg.path, status: "fail", note: message },
      "error",
    );
    control.send(
      JSON.stringify({
        type: "ws_open_reject",
        channelId: msg.channelId,
        reason: message,
        status: 502,
      } satisfies ControlMessage),
    );
  }
}

async function handleLocalRequest(
  ws: WebSocket,
  ctx: TunnelCtx,
  meta: RequestMetaMessage,
  pendingBodies: Map<
    string,
    { chunks: Uint8Array[]; final: boolean; bytes: number }
  >,
): Promise<void> {
  const { opts } = ctx;
  const startedAt = Date.now();
  const replay = readReplayMark(meta.headers);
  try {
    const body = meta.hasBody
      ? await waitForBody(pendingBodies, meta.requestId)
      : null;

    if (body && body.byteLength > MAX_BODY_BYTES) {
      await sendPlain(ws, meta.requestId, 413, "beam: request body too large\n");
      publishInspect(
        ctx,
        {
          requestId: meta.requestId,
          method: meta.method,
          path: meta.path,
          status: 413,
          durationMs: Date.now() - startedAt,
          requestHeaders: meta.headers,
          responseHeaders: {},
          requestBodyPreview: body
            ? previewBody(body, meta.headers["content-type"])
            : null,
          responseBodyPreview: "beam: request body too large",
          at: Date.now(),
          replay,
          replayable: false,
          replayDisabledReason: "body too large",
        },
        body,
      );
      return;
    }

    const target = `${localBaseUrl(opts.host, opts.port)}${meta.path}`;
    const headers = new Headers(meta.headers);
    sanitizeProxyHeaders(headers);
    // strip encoding for public client
    headers.set("accept-encoding", "identity");
    headers.set(
      "host",
      opts.host.includes(":")
        ? `localhost:${opts.port}`
        : `${opts.host}:${opts.port}`,
    );

    const ac = new AbortController();
    const headerTimer = setTimeout(() => ac.abort(), 30_000);
    let localRes: Response;
    try {
      localRes = await fetch(target, {
        method: meta.method,
        headers,
        body:
          body && meta.method !== "GET" && meta.method !== "HEAD"
            ? body
            : undefined,
        redirect: "manual",
        signal: ac.signal,
      });
    } finally {
      clearTimeout(headerTimer);
    }

    const resHeaders = headersToRecord(localRes.headers);
    delete resHeaders["transfer-encoding"];
    delete resHeaders["content-encoding"];
    delete resHeaders["content-length"];
    sanitizePublicResponseHeaders(resHeaders);

    // avoid 304 empty body through tunnel
    let status = localRes.status;
    if (status === 304) {
      status = 200;
    }

    const reqPreview = body
      ? previewBody(body, meta.headers["content-type"])
      : null;
    const stream = isStreamingContentType(resHeaders["content-type"]);

    if (stream) {
      logRequest(ctx, {
        method: meta.method,
        path: meta.path,
        status: String(status),
        note: "stream",
      });
      ws.send(
        JSON.stringify({
          type: "response_meta",
          requestId: meta.requestId,
          status,
          headers: resHeaders,
          hasBody: true,
          stream: true,
        } satisfies ControlMessage),
      );
      const streamPreview = await streamLocalBody(
        ws,
        ctx,
        meta.requestId,
        localRes,
      );
      publishInspect(
        ctx,
        {
          requestId: meta.requestId,
          method: meta.method,
          path: meta.path,
          status: localRes.status,
          durationMs: Date.now() - startedAt,
          requestHeaders: meta.headers,
          responseHeaders: resHeaders,
          requestBodyPreview: reqPreview,
          responseBodyPreview: streamPreview,
          at: Date.now(),
          replay,
          replayable: true,
        },
        body,
      );
      return;
    }

    const resBody = new Uint8Array(
      await localRes.arrayBuffer(),
    );
    if (resBody.byteLength > MAX_BODY_BYTES) {
      logRequest(
        ctx,
        {
          method: meta.method,
          path: meta.path,
          status: "413",
          note: "response too large",
        },
        "error",
      );
      publishInspect(
        ctx,
        {
          requestId: meta.requestId,
          method: meta.method,
          path: meta.path,
          status: 413,
          durationMs: Date.now() - startedAt,
          requestHeaders: meta.headers,
          responseHeaders: resHeaders,
          requestBodyPreview: reqPreview,
          responseBodyPreview: "beam: response body too large",
          at: Date.now(),
          replay,
          replayable: true,
        },
        body,
      );
      await sendPlain(
        ws,
        meta.requestId,
        413,
        "beam: response body too large\n",
      );
      return;
    }

    logRequest(ctx, {
      method: meta.method,
      path: meta.path,
      status: String(status),
    });

    publishInspect(
      ctx,
      {
        requestId: meta.requestId,
        method: meta.method,
        path: meta.path,
        status,
        durationMs: Date.now() - startedAt,
        requestHeaders: meta.headers,
        responseHeaders: resHeaders,
        requestBodyPreview: reqPreview,
        responseBodyPreview: previewBody(resBody, resHeaders["content-type"]),
        at: Date.now(),
        replay,
        replayable: true,
      },
      body,
    );

    const hasBody = resBody.byteLength > 0;
    ws.send(
      JSON.stringify({
        type: "response_meta",
        requestId: meta.requestId,
        status,
        headers: resHeaders,
        hasBody,
      } satisfies ControlMessage),
    );
    if (hasBody) {
      for await (const { chunk, final } of chunkBytes(
        resBody,
        BODY_CHUNK_BYTES,
      )) {
        ws.send(
          encodeBinaryFrame(FRAME_RESPONSE_BODY, meta.requestId, chunk, final),
        );
      }
    }
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === "TimeoutError" || err.name === "AbortError"
          ? `Local server timed out at ${localBaseUrl(opts.host, opts.port)}${meta.path} — is it running?`
          : err.message
        : "fetch failed";
    logRequest(
      ctx,
      {
        method: meta.method,
        path: meta.path,
        status: "502",
        note: message,
      },
      "error",
    );
    publishInspect(
      ctx,
      {
        requestId: meta.requestId,
        method: meta.method,
        path: meta.path,
        status: 502,
        durationMs: Date.now() - startedAt,
        requestHeaders: meta.headers,
        responseHeaders: {},
        requestBodyPreview: null,
        responseBodyPreview: message,
        at: Date.now(),
        replay,
        replayable: true,
      },
      null,
    );
    await sendPlain(
      ws,
      meta.requestId,
      502,
      `beam: could not reach local server\n${message}\n`,
    );
  }
}

function publishInspect(
  ctx: TunnelCtx,
  event: Omit<InspectEventMessage, "type">,
  requestBody?: Uint8Array | null,
): void {
  ctx.inspect.publish({ type: "inspect", ...event }, { requestBody });
}

function readReplayMark(
  headers: Record<string, string>,
): "local" | "public" | undefined {
  const raw = headers[BEAM_REPLAY_HEADER] ?? headers["X-Beam-Replay"];
  if (raw === "local" || raw === "public") return raw;
  return undefined;
}

async function executeReplay(
  ctx: TunnelCtx,
  req: ReplayRequest,
): Promise<ReplayResult> {
  if (req.target === "public") {
    return replayViaPublic(ctx, req);
  }
  return replayViaLocal(ctx, req);
}

async function replayViaLocal(
  ctx: TunnelCtx,
  req: ReplayRequest,
): Promise<ReplayResult> {
  const { opts } = ctx;
  const requestId = randomUUID();
  const startedAt = Date.now();
  const target = `${localBaseUrl(opts.host, opts.port)}${req.path}`;
  const headers = new Headers(req.headers);
  sanitizeProxyHeaders(headers);
  headers.set("accept-encoding", "identity");
  headers.set(
    "host",
    opts.host.includes(":")
      ? `localhost:${opts.port}`
      : `${opts.host}:${opts.port}`,
  );

  const ac = new AbortController();
  const headerTimer = setTimeout(() => ac.abort(), 30_000);
  try {
    const localRes = await fetch(target, {
      method: req.method,
      headers,
      body:
        req.body && req.method !== "GET" && req.method !== "HEAD"
          ? req.body
          : undefined,
      redirect: "manual",
      signal: ac.signal,
    });

    const resHeaders = headersToRecord(localRes.headers);
    delete resHeaders["transfer-encoding"];
    delete resHeaders["content-encoding"];
    delete resHeaders["content-length"];
    sanitizePublicResponseHeaders(resHeaders);

    let status = localRes.status;
    if (status === 304) status = 200;

    const resBody = new Uint8Array(await localRes.arrayBuffer());
    const reqPreview = req.body
      ? previewBody(req.body, req.headers["content-type"])
      : null;

    logRequest(ctx, {
      method: req.method,
      path: req.path,
      status: String(status),
      note: "replay local",
    });

    publishInspect(
      ctx,
      {
        requestId,
        method: req.method,
        path: req.path,
        status,
        durationMs: Date.now() - startedAt,
        requestHeaders: req.headers,
        responseHeaders: resHeaders,
        requestBodyPreview: reqPreview,
        responseBodyPreview: previewBody(resBody, resHeaders["content-type"]),
        at: Date.now(),
        replay: "local",
        replayable: true,
      },
      req.body,
    );

    return { status, requestId };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === "TimeoutError" || err.name === "AbortError"
          ? `Local server timed out at ${target} — is it running?`
          : err.message
        : "fetch failed";
    logRequest(
      ctx,
      {
        method: req.method,
        path: req.path,
        status: "502",
        note: `replay local: ${message}`,
      },
      "error",
    );
    publishInspect(
      ctx,
      {
        requestId,
        method: req.method,
        path: req.path,
        status: 502,
        durationMs: Date.now() - startedAt,
        requestHeaders: req.headers,
        responseHeaders: {},
        requestBodyPreview: req.body
          ? previewBody(req.body, req.headers["content-type"])
          : null,
        responseBodyPreview: message,
        at: Date.now(),
        replay: "local",
        replayable: true,
      },
      req.body,
    );
    return { status: 502, requestId };
  } finally {
    clearTimeout(headerTimer);
  }
}

async function replayViaPublic(
  ctx: TunnelCtx,
  req: ReplayRequest,
): Promise<ReplayResult> {
  const publicBase = ctx.session.publicUrl.replace(/\/$/, "");
  const target = `${publicBase}${req.path}`;
  const headers = new Headers(req.headers);
  for (const name of [
    "host",
    "connection",
    "content-length",
    "transfer-encoding",
    "accept-encoding",
    "keep-alive",
    "proxy-connection",
    "upgrade",
    "te",
    "trailer",
  ]) {
    headers.delete(name);
  }
  headers.set("accept-encoding", "identity");
  headers.set(BEAM_REPLAY_HEADER, "public");

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60_000);
  try {
    const res = await fetch(target, {
      method: req.method,
      headers,
      body:
        req.body && req.method !== "GET" && req.method !== "HEAD"
          ? req.body
          : undefined,
      redirect: "manual",
      signal: ac.signal,
    });
    await res.arrayBuffer();
    logRequest(ctx, {
      method: req.method,
      path: req.path,
      status: String(res.status),
      note: "replay public",
    });
    return { status: res.status, requestId: "" };
  } catch (err) {
    const requestId = randomUUID();
    const message =
      err instanceof Error
        ? err.name === "AbortError"
          ? "public replay timed out"
          : err.message
        : "public replay failed";
    publishInspect(
      ctx,
      {
        requestId,
        method: req.method,
        path: req.path,
        status: 502,
        durationMs: 0,
        requestHeaders: req.headers,
        responseHeaders: {},
        requestBodyPreview: req.body
          ? previewBody(req.body, req.headers["content-type"])
          : null,
        responseBodyPreview: message,
        at: Date.now(),
        replay: "public",
        replayable: true,
      },
      req.body,
    );
    logRequest(
      ctx,
      {
        method: req.method,
        path: req.path,
        status: "502",
        note: `replay public: ${message}`,
      },
      "error",
    );
    return { status: 502, requestId };
  } finally {
    clearTimeout(timer);
  }
}

async function streamLocalBody(
  ws: WebSocket,
  ctx: TunnelCtx,
  requestId: string,
  localRes: Response,
): Promise<string | null> {
  const contentType = localRes.headers.get("content-type") ?? undefined;
  const reader = localRes.body?.getReader();
  if (!reader) {
    ws.send(
      encodeBinaryFrame(FRAME_RESPONSE_BODY, requestId, new Uint8Array(0), true),
    );
    return null;
  }

  let total = 0;
  let previewBytes = 0;
  const previewChunks: Uint8Array[] = [];
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const started = Date.now();
  let aborted = false;

  const abort = (reason: string) => {
    if (aborted) return;
    aborted = true;
    if (idleTimer) clearTimeout(idleTimer);
    logRequest(
      ctx,
      {
        method: "STREAM",
        path: requestId.slice(0, 8),
        status: "abort",
        note: reason,
      },
      "warn",
    );
    void reader.cancel(reason);
  };

  const bumpIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(
      () => abort("idle timeout"),
      STREAM_IDLE_TIMEOUT_MS,
    );
  };

  bumpIdle();
  try {
    for (;;) {
      if (Date.now() - started > STREAM_MAX_MS) {
        abort("max duration");
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      bumpIdle();
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        abort("body too large");
        break;
      }
      if (ws.readyState !== WebSocket.OPEN) {
        abort("control socket closed");
        break;
      }
      const bytes = new Uint8Array(value);
      if (previewBytes < INSPECT_BODY_PREVIEW_BYTES) {
        const room = INSPECT_BODY_PREVIEW_BYTES - previewBytes;
        previewChunks.push(bytes.byteLength > room ? bytes.subarray(0, room) : bytes);
        previewBytes += Math.min(bytes.byteLength, room);
      }
      ws.send(
        encodeBinaryFrame(FRAME_RESPONSE_BODY, requestId, bytes, false),
      );
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        encodeBinaryFrame(
          FRAME_RESPONSE_BODY,
          requestId,
          new Uint8Array(0),
          true,
        ),
      );
    }
  }

  if (!previewChunks.length) return null;
  const preview = previewBody(concat(previewChunks), contentType);
  if (preview && total > previewBytes) {
    return `${preview}\n… streamed (${total} bytes total)`;
  }
  return preview;
}

function sanitizeProxyHeaders(headers: Headers): void {
  const drop = [
    "accept-encoding",
    "connection",
    "content-length",
    "upgrade",
    "keep-alive",
    "proxy-connection",
    "transfer-encoding",
    "te",
    "trailer",
    "sec-websocket-key",
    "sec-websocket-version",
    "sec-websocket-extensions",
    "sec-websocket-protocol",
    "sec-websocket-accept",
    "cf-connecting-ip",
    "cf-ray",
    "cf-visitor",
    "cf-ipcountry",
    "cdn-loop",
    "x-forwarded-proto",
    "x-forwarded-for",
    "x-real-ip",
    "if-none-match",
    "if-modified-since",
    "if-match",
    "if-unmodified-since",
    "if-range",
    BEAM_REPLAY_HEADER,
  ];
  for (const name of drop) headers.delete(name);
}

// no-store html/js through tunnel (bfcache)
function sanitizePublicResponseHeaders(headers: Record<string, string>): void {
  delete headers["etag"];
  delete headers["last-modified"];
  const ct = (headers["content-type"] ?? "").toLowerCase();
  const bustCache =
    ct.includes("text/html") ||
    ct.includes("javascript") ||
    ct.includes("text/css") ||
    ct.includes("application/json") ||
    ct.startsWith("text/");
  if (bustCache) {
    headers["cache-control"] = "no-store, no-cache, must-revalidate";
    headers["pragma"] = "no-cache";
  }
}

async function sendPlain(
  ws: WebSocket,
  requestId: string,
  status: number,
  text: string,
): Promise<void> {
  if (ws.readyState !== WebSocket.OPEN) return;
  const payload = new TextEncoder().encode(text);
  ws.send(
    JSON.stringify({
      type: "response_meta",
      requestId,
      status,
      headers: { "content-type": "text/plain; charset=utf-8" },
      hasBody: true,
    } satisfies ControlMessage),
  );
  for await (const { chunk, final } of chunkBytes(payload, BODY_CHUNK_BYTES)) {
    ws.send(encodeBinaryFrame(FRAME_RESPONSE_BODY, requestId, chunk, final));
  }
}

function localBaseUrl(host: string, port: number): string {
  if (host.includes(":")) return `http://[${host}]:${port}`;
  return `http://${host}:${port}`;
}

function wsLocalBaseUrl(host: string, port: number): string {
  if (host.includes(":")) return `ws://[${host}]:${port}`;
  return `ws://${host}:${port}`;
}

// win: probe 127.0.0.1 before localhost/::1 stub
export function localHostCandidates(preferred: string): string[] {
  if (preferred === "localhost" || preferred === "::1") {
    return unique(["127.0.0.1", preferred, "localhost", "::1"]);
  }
  return unique([preferred, "127.0.0.1", "localhost", "::1"]);
}

async function resolveLocalHost(
  preferred: string,
  port: number,
): Promise<string> {
  for (const host of localHostCandidates(preferred)) {
    if (await probeLocal(host, port)) return host;
  }
  return preferred;
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}

function probeLocal(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port }, () => {
      socket.end();
      resolve(true);
    });
    socket.setTimeout(800);
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(false));
  });
}

async function wsDataToArrayBuffer(data: unknown): Promise<ArrayBuffer> {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    const copy = new Uint8Array(view.byteLength);
    copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return copy.buffer;
  }
  if (
    typeof Blob !== "undefined" &&
    data instanceof Blob &&
    typeof data.arrayBuffer === "function"
  ) {
    return data.arrayBuffer();
  }
  throw new Error(
    `unsupported ws binary type: ${Object.prototype.toString.call(data)}`,
  );
}

function waitForBody(
  map: Map<string, { chunks: Uint8Array[]; final: boolean; bytes: number }>,
  requestId: string,
  timeoutMs = 30_000,
): Promise<Uint8Array> {
  const tryGet = (): Uint8Array | null => {
    const entry = map.get(requestId);
    if (entry?.final) {
      map.delete(requestId);
      return concat(entry.chunks);
    }
    return null;
  };
  const existing = tryGet();
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const start = Date.now();
    const iv = setInterval(() => {
      const b = tryGet();
      if (b) {
        clearInterval(iv);
        resolve(b);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(iv);
        map.delete(requestId);
        reject(new Error("body timeout"));
      }
    }, 5);
  });
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const len = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function buildPublicUrl(config: BeamConfig, subdomain: string): string {
  const base = config.tunnel.baseUrl.replace(/\/$/, "");
  if (config.mode === "quick" || subdomain === "default") {
    return base;
  }
  const u = new URL(base);
  u.hostname = `${subdomain}.${u.hostname}`;
  return u.toString().replace(/\/$/, "");
}

export function buildWsConnect(
  config: BeamConfig,
  subdomain: string,
  authToken: string,
): { wsUrl: string; protocols: string[] } {
  const publicUrl = buildPublicUrl(config, subdomain);
  const u = new URL(publicUrl);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "/_connect";
  u.search = "";
  const tunnelId = config.mode === "quick" ? "default" : subdomain;
  u.searchParams.set("tunnel", tunnelId);
  // query token fallback for old edges
  return {
    wsUrl: u.toString(),
    protocols: [beamAuthProtocol(authToken)],
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function readCliVersion(): string {
  try {
    const pkgPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "package.json",
    );
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
    return pkg.version;
  } catch {
    return "0.1.0";
  }
}
