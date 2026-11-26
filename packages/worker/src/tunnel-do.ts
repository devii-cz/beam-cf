import { DurableObject } from "cloudflare:workers";
import {
  BODY_CHUNK_BYTES,
  decodeBinaryFrame,
  encodeBinaryFrame,
  FRAME_REQUEST_BODY,
  FRAME_RESPONSE_BODY,
  FRAME_WS_DATA,
  headersToRecord,
  MAX_BODY_BYTES,
  MAX_WS_CHANNELS,
  PROTOCOL_VERSION,
  REQUEST_TIMEOUT_MS,
  STREAM_MAX_MS,
  timingSafeEqual,
  type ControlMessage,
  type HelloMessage,
  type ResponseMetaMessage,
  type WsOpenOkMessage,
  type WsOpenRejectMessage,
} from "@devii-cz/beam-protocol";
import {
  clearPinSessionCookie,
  hasValidPinSession,
  injectPinGuardIntoHtml,
  PIN_HTML_HEADERS,
  PIN_REQUIRED_HEADER,
  pinChallengeResponse,
  pinGateResponse,
  pinRedirectSetCookie,
  pinSessionCookie,
  newPinSessionId,
  shouldInvalidatePinSession,
  wantsPinHtml,
} from "./pin";

export interface Env {
  TUNNEL: DurableObjectNamespace;
  AUTH_TOKEN: string;
}

type SessionState = {
  pin: string | null;
  pinSessionId: string | null;
  cliBootId: string | null;
  subdomain: string;
  publicBase: string;
  exclusive: boolean;
};

type PendingHttp = {
  resolve: (res: Response) => void;
  reject: (err: Error) => void;
  responseMeta?: ResponseMetaMessage;
  chunks: Uint8Array[];
  responseBytes: number;
  finalSeen: boolean;
  stream: boolean;
  writer?: WritableStreamDefaultWriter<Uint8Array>;
  timeout?: ReturnType<typeof setTimeout>;
};

type PendingWsOpen = {
  resolve: (msg: WsOpenOkMessage) => void;
  reject: (err: Error) => void;
};

type CliAttachment = {
  role: "cli";
  ready: boolean;
  exclusive?: boolean;
  lastSeen?: number;
};

// exclusive: drop stale holders without ping
const CLI_STALE_MS = 55_000;

type TunAttachment = {
  role: "tun";
  channelId: string;
};

export class TunnelDO extends DurableObject<Env> {
  private pendingHttp = new Map<string, PendingHttp>();
  private pendingWsOpen = new Map<string, PendingWsOpen>();
  private pendingTunData = new Map<string, Uint8Array[]>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/internal/connect") {
      return this.handleCliConnect(request);
    }
    if (path === "/internal/http") {
      return this.handlePublicHttp(request);
    }
    if (path === "/internal/pin") {
      return this.handlePin(request);
    }
    if (path === "/internal/state") {
      return Response.json({
        connected: !!this.getCliSocket(),
      });
    }
    return new Response("Not found", { status: 404 });
  }

  private async getSession(): Promise<SessionState> {
    const stored = await this.ctx.storage.get<SessionState>("session");
    return {
      pin: null,
      pinSessionId: null,
      cliBootId: null,
      subdomain: "default",
      publicBase: "",
      exclusive: false,
      ...(stored ?? {}),
    };
  }

  private async putSession(patch: Partial<SessionState>): Promise<SessionState> {
    const next = { ...(await this.getSession()), ...patch };
    await this.ctx.storage.put("session", next);
    return next;
  }

  private getCliSocket(): WebSocket | null {
    for (const ws of this.ctx.getWebSockets("cli")) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        const att = ws.deserializeAttachment() as CliAttachment | null;
        if (att?.ready) return ws;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  private countTunChannels(): number {
    return this.ctx
      .getWebSockets("tun")
      .filter((ws) => ws.readyState === WebSocket.OPEN).length;
  }

  private findTunSocket(channelId: string): WebSocket | null {
    for (const ws of this.ctx.getWebSockets("tun")) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        const att = ws.deserializeAttachment() as TunAttachment | null;
        if (att?.channelId === channelId) return ws;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  private async handleCliConnect(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const token = request.headers.get("x-beam-token") ?? "";
    if (!timingSafeEqual(token, this.env.AUTH_TOKEN)) {
      return new Response("Unauthorized", { status: 401 });
    }
    const base = request.headers.get("x-beam-public-base");
    if (base) {
      await this.putSession({ publicBase: base.replace(/\/$/, "") });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.serializeAttachment({
      role: "cli",
      ready: false,
    } satisfies CliAttachment);
    this.ctx.acceptWebSocket(server, ["cli"]);

    const proto = request.headers.get("Sec-WebSocket-Protocol");
    const headers = new Headers();
    if (proto) {
      headers.set("Sec-WebSocket-Protocol", proto.split(",")[0]!.trim());
    }

    return new Response(null, { status: 101, webSocket: client, headers });
  }

  private async handlePin(request: Request): Promise<Response> {
    const session = await this.getSession();
    const origin = new URL(request.url).origin;
    const challengeOpts = { pinSessionId: session.pinSessionId };
    if (!session.pin) {
      return Response.redirect(`${origin}/`, 302);
    }
    if (request.method === "GET" || request.method === "HEAD") {
      if (request.method === "HEAD") {
        const headers = new Headers(PIN_HTML_HEADERS);
        headers.set(PIN_REQUIRED_HEADER, "1");
        headers.append("set-cookie", clearPinSessionCookie());
        return new Response(null, { status: 401, headers });
      }
      // pin gate html for spa sw navigateFallback
      return pinGateResponse(undefined, {
        ...challengeOpts,
        cookieHeader: request.headers.get("Cookie"),
      });
    }
    if (request.method === "POST") {
      const form = await request.formData();
      const entered = String(form.get("pin") ?? "");
      if (!timingSafeEqual(entered, session.pin)) {
        return pinGateResponse("Incorrect PIN", {
          ...challengeOpts,
          cookieHeader: request.headers.get("Cookie"),
        });
      }
      const pinSessionId = newPinSessionId();
      await this.putSession({ pinSessionId });
      return pinRedirectSetCookie(pinSessionId, `${origin}/`);
    }
    return new Response("Method not allowed", { status: 405 });
  }

  private async handlePublicHttp(request: Request): Promise<Response> {
    const session = await this.getSession();
    const url = new URL(request.url);
    const outerUrl = url.searchParams.get("u");
    if (!outerUrl) return new Response("Bad request", { status: 400 });
    const original = new URL(outerUrl);

    const challengeOpts = { pinSessionId: session.pinSessionId };

    if (session.pin && original.searchParams.has("pin")) {
      const entered = original.searchParams.get("pin") ?? "";
      original.searchParams.delete("pin");
      if (timingSafeEqual(entered, session.pin)) {
        const pinSessionId = newPinSessionId();
        await this.putSession({ pinSessionId });
        return pinRedirectSetCookie(pinSessionId, original.toString());
      }
      return pinChallengeResponse(request, "Incorrect PIN", challengeOpts);
    }

    if (
      session.pin &&
      !hasValidPinSession(
        request.headers.get("Cookie"),
        session.pin,
        session.pinSessionId,
      )
    ) {
      // locked nav -> /_pin not cached /
      if (wantsPinHtml(request)) {
        const origin = original.origin;
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${origin}/_pin`,
            "cache-control": "no-store",
            "set-cookie": clearPinSessionCookie(),
            [PIN_REQUIRED_HEADER]: "1",
          },
        });
      }
      return pinChallengeResponse(request, undefined, challengeOpts);
    }

    const cli = this.getCliSocket();
    if (!cli) {
      return new Response("Tunnel offline — start `beam` on your machine.", {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const isWsUpgrade =
      request.method === "GET" &&
      (request.headers.get("Upgrade") || "").toLowerCase() === "websocket";

    if (isWsUpgrade) {
      return this.handlePublicWebSocket(request, original, cli);
    }

    const proxied = await this.proxyHttp(request, original, cli);
    if (
      session.pin &&
      session.pinSessionId &&
      request.method === "GET" &&
      (proxied.headers.get("content-type") || "")
        .toLowerCase()
        .includes("text/html")
    ) {
      const headers = new Headers(proxied.headers);
      headers.append("set-cookie", pinSessionCookie(session.pinSessionId));
      headers.set("cache-control", "no-store, no-cache, must-revalidate");
      headers.delete("content-length");
      const html = injectPinGuardIntoHtml(await proxied.text());
      return new Response(html, {
        status: proxied.status,
        statusText: proxied.statusText,
        headers,
      });
    }
    return proxied;
  }

  private async handlePublicWebSocket(
    request: Request,
    original: URL,
    cli: WebSocket,
  ): Promise<Response> {
    if (this.countTunChannels() >= MAX_WS_CHANNELS) {
      return new Response(
        `beam: too many WebSocket channels (max ${MAX_WS_CHANNELS})`,
        { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
      );
    }

    const channelId = crypto.randomUUID();
    const path = original.pathname + original.search;
    const headers = headersToRecord(request.headers);
    for (const name of [
      "host",
      "cf-connecting-ip",
      "cf-ray",
      "cf-visitor",
      "cf-ipcountry",
      "cdn-loop",
    ]) {
      delete headers[name];
    }

    const protocolsHeader = request.headers.get("Sec-WebSocket-Protocol");
    const protocols = protocolsHeader
      ? protocolsHeader.split(",").map((p) => p.trim()).filter(Boolean)
      : undefined;

    const openPromise = new Promise<WsOpenOkMessage>((resolve, reject) => {
      this.pendingWsOpen.set(channelId, { resolve, reject });
      this.ctx.waitUntil(
        new Promise<void>((done) => {
          setTimeout(() => {
            const p = this.pendingWsOpen.get(channelId);
            if (p) {
              this.pendingWsOpen.delete(channelId);
              p.reject(new Error("WebSocket open timeout"));
            }
            done();
          }, 30_000);
        }),
      );
    });

    try {
      cli.send(
        JSON.stringify({
          type: "ws_open",
          channelId,
          path,
          headers,
          protocols,
        } satisfies ControlMessage),
      );
    } catch {
      this.pendingWsOpen.delete(channelId);
      return new Response("Tunnel socket write failed", { status: 502 });
    }

    let ok: WsOpenOkMessage;
    try {
      ok = await openPromise;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "ws open failed";
      return new Response(`beam: ${msg}`, {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.serializeAttachment({
      role: "tun",
      channelId,
    } satisfies TunAttachment);
    this.ctx.acceptWebSocket(server, ["tun"]);

    const responseHeaders = new Headers();
    if (ok.protocol) {
      responseHeaders.set("Sec-WebSocket-Protocol", ok.protocol);
    }

    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: responseHeaders,
    });
  }

  private async proxyHttp(
    request: Request,
    original: URL,
    cli: WebSocket,
  ): Promise<Response> {
    const requestId = crypto.randomUUID();
    const path = original.pathname + original.search;
    const headers = headersToRecord(request.headers);
    for (const name of [
      "host",
      "cf-connecting-ip",
      "cf-ray",
      "cf-visitor",
      "cf-ipcountry",
      "cdn-loop",
      "upgrade",
      "connection",
      "keep-alive",
      "transfer-encoding",
      "sec-websocket-key",
      "sec-websocket-version",
      "sec-websocket-extensions",
      "sec-websocket-protocol",
      "if-none-match",
      "if-modified-since",
      "if-match",
      "if-unmodified-since",
      "if-range",
    ]) {
      delete headers[name];
    }

    const contentLength = Number(request.headers.get("content-length") || "0");
    if (contentLength > MAX_BODY_BYTES) {
      return new Response("beam: request body too large", {
        status: 413,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const hasBody =
      request.method !== "GET" &&
      request.method !== "HEAD" &&
      request.body !== null;

    const responsePromise = new Promise<Response>((resolve, reject) => {
      const pending: PendingHttp = {
        resolve,
        reject,
        chunks: [],
        responseBytes: 0,
        finalSeen: false,
        stream: false,
      };
      pending.timeout = setTimeout(() => {
        const p = this.pendingHttp.get(requestId);
        if (!p) return;
        this.pendingHttp.delete(requestId);
        try {
          void p.writer?.abort(new Error("Upstream timeout"));
        } catch {
          /* ignore */
        }
        p.reject(new Error("Upstream timeout"));
      }, REQUEST_TIMEOUT_MS);
      this.pendingHttp.set(requestId, pending);
      this.ctx.waitUntil(
        new Promise<void>((done) => {
          const iv = setInterval(() => {
            if (!this.pendingHttp.has(requestId)) {
              clearInterval(iv);
              done();
            }
          }, 250);
          setTimeout(() => {
            clearInterval(iv);
            done();
          }, STREAM_MAX_MS);
        }),
      );
    });

    try {
      cli.send(
        JSON.stringify({
          type: "request_meta",
          requestId,
          method: request.method,
          path,
          headers,
          hasBody,
        } satisfies ControlMessage),
      );

      if (hasBody && request.body) {
        let total = 0;
        const reader = request.body.getReader();
        let pending = new Uint8Array(0);

        const flush = (chunk: Uint8Array, final: boolean) => {
          cli.send(
            encodeBinaryFrame(FRAME_REQUEST_BODY, requestId, chunk, final),
          );
        };

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value?.byteLength) continue;
          total += value.byteLength;
          if (total > MAX_BODY_BYTES) {
            this.pendingHttp.delete(requestId);
            return new Response("beam: request body too large", {
              status: 413,
              headers: { "content-type": "text/plain; charset=utf-8" },
            });
          }
          const merged = concat([pending, new Uint8Array(value)]);
          let offset = 0;
          while (offset + BODY_CHUNK_BYTES < merged.byteLength) {
            flush(merged.subarray(offset, offset + BODY_CHUNK_BYTES), false);
            offset += BODY_CHUNK_BYTES;
          }
          pending = new Uint8Array(merged.subarray(offset));
        }
        flush(pending, true);
      }
    } catch {
      this.pendingHttp.delete(requestId);
      return new Response("Tunnel socket write failed", { status: 502 });
    }

    try {
      return await responsePromise;
    } catch (err) {
      return new Response(
        err instanceof Error ? err.message : "Tunnel error",
        { status: 504 },
      );
    }
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const tags = this.ctx.getTags(ws);

    if (tags.includes("tun")) {
      this.forwardTunToCli(ws, message);
      return;
    }

    if (typeof message !== "string") {
      this.handleCliBinary(message);
      return;
    }

    let msg: ControlMessage;
    try {
      msg = JSON.parse(message) as ControlMessage;
    } catch {
      return;
    }

    if (msg.type === "hello") {
      await this.handleHello(ws, msg);
      return;
    }
    if (msg.type === "ping") {
      this.touchCli(ws);
      ws.send(JSON.stringify({ type: "pong" } satisfies ControlMessage));
      return;
    }
    if (msg.type === "response_meta") {
      this.handleResponseMeta(msg);
      return;
    }
    if (msg.type === "ws_open_ok") {
      const pending = this.pendingWsOpen.get(msg.channelId);
      if (pending) {
        this.pendingWsOpen.delete(msg.channelId);
        pending.resolve(msg);
      }
      return;
    }
    if (msg.type === "ws_open_reject") {
      const pending = this.pendingWsOpen.get(msg.channelId);
      if (pending) {
        this.pendingWsOpen.delete(msg.channelId);
        pending.reject(
          new Error((msg as WsOpenRejectMessage).reason || "rejected"),
        );
      }
      return;
    }
    if (msg.type === "ws_close") {
      const tun = this.findTunSocket(msg.channelId);
      if (tun) {
        try {
          tun.close(msg.code ?? 1000, msg.reason ?? "");
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (msg.type === "ws_error") {
      const tun = this.findTunSocket(msg.channelId);
      if (tun) {
        try {
          tun.close(1011, msg.message.slice(0, 120));
        } catch {
          /* ignore */
        }
      }
    }
  }

  private forwardTunToCli(
    tunWs: WebSocket,
    message: string | ArrayBuffer,
  ): void {
    const cli = this.getCliSocket();
    if (!cli) return;
    let channelId = "";
    try {
      const att = tunWs.deserializeAttachment() as TunAttachment | null;
      channelId = att?.channelId ?? "";
    } catch {
      return;
    }
    if (!channelId) return;

    try {
      if (typeof message === "string") {
        const enc = new TextEncoder().encode(message);
        cli.send(encodeBinaryFrame(FRAME_WS_DATA, channelId, enc, true));
      } else {
        cli.send(
          encodeBinaryFrame(FRAME_WS_DATA, channelId, new Uint8Array(message), true),
        );
      }
    } catch {
      /* ignore */
    }
  }

  private async handleHello(ws: WebSocket, msg: HelloMessage): Promise<void> {
    if (msg.v !== PROTOCOL_VERSION) {
      ws.send(
        JSON.stringify({
          type: "hello_reject",
          reason: `protocol mismatch: edge v${PROTOCOL_VERSION}, cli v${msg.v} — run beam update`,
        } satisfies ControlMessage),
      );
      ws.close(1002, "protocol_mismatch");
      return;
    }

    const session = await this.getSession();
    const existing = this.ctx.getWebSockets("cli").filter((s) => s !== ws);
    const now = Date.now();

    const holders: WebSocket[] = [];
    for (const other of existing) {
      if (other.readyState !== WebSocket.OPEN) continue;
      try {
        const att = other.deserializeAttachment() as CliAttachment | null;
        if (!att?.ready) {
          other.close(1000, "stale");
          continue;
        }
        const lastSeen = att.lastSeen;
        if (
          typeof lastSeen !== "number" ||
          lastSeen <= 0 ||
          now - lastSeen > CLI_STALE_MS
        ) {
          other.close(1000, "stale");
          continue;
        }
        holders.push(other);
      } catch {
        try {
          other.close(1000, "stale");
        } catch {
          /* ignore */
        }
      }
    }

    const holderExclusive = holders.some((h) => {
      try {
        const att = h.deserializeAttachment() as CliAttachment | null;
        return !!att?.exclusive;
      } catch {
        return false;
      }
    });

    // exclusive disconnect race
    if (session.exclusive && !holderExclusive) {
      await this.putSession({ exclusive: false });
    }

    const conflict =
      holders.length > 0 && (holderExclusive || !!msg.exclusive);

    if (conflict) {
      for (const other of holders) {
        try {
          other.send(
            JSON.stringify({
              type: "peer_rejected",
              reason: "exclusive",
              at: Date.now(),
            } satisfies ControlMessage),
          );
        } catch {
          /* ignore */
        }
      }
      ws.send(
        JSON.stringify({
          type: "hello_reject",
          reason: "Tunnel already active (exclusive mode)",
        } satisfies ControlMessage),
      );
      ws.close(1008, "exclusive");
      return;
    }

    for (const other of existing) {
      if (other.readyState !== WebSocket.OPEN) continue;
      try {
        other.send(
          JSON.stringify({
            type: "replaced",
            reason: "Replaced by a newer tunnel connection",
          } satisfies ControlMessage),
        );
        other.close(1000, "replaced");
      } catch {
        /* ignore */
      }
    }

    const nextPin = msg.pin ?? null;
    const bootId = msg.bootId ?? null;
    const newBoot = !!bootId && bootId !== session.cliBootId;
    const pinChanged = nextPin !== session.pin;
    const dropUnlock = shouldInvalidatePinSession({
      newBoot,
      pinOff: !nextPin,
      pinChanged,
    });
    if (newBoot) {
      // new boot: drop zombie browser ws
      for (const tun of this.ctx.getWebSockets("tun")) {
        try {
          tun.close(1000, "pin session reset");
        } catch {
          /* ignore */
        }
      }
    }
    await this.putSession({
      subdomain: msg.subdomain || "default",
      pin: nextPin,
      cliBootId: bootId ?? session.cliBootId,
      pinSessionId: dropUnlock ? null : session.pinSessionId,
      exclusive: !!msg.exclusive,
    });

    ws.serializeAttachment({
      role: "cli",
      ready: true,
      exclusive: !!msg.exclusive,
      lastSeen: now,
    } satisfies CliAttachment);

    const publicUrl =
      (await this.getSession()).publicBase || "https://tunnel.local";

    ws.send(
      JSON.stringify({
        type: "hello_ok",
        publicUrl,
      } satisfies ControlMessage),
    );
  }

  private touchCli(ws: WebSocket): void {
    try {
      const att = (ws.deserializeAttachment() as CliAttachment | null) ?? {
        role: "cli" as const,
        ready: false,
      };
      ws.serializeAttachment({
        ...att,
        role: "cli",
        lastSeen: Date.now(),
      } satisfies CliAttachment);
    } catch {
      /* ignore */
    }
  }

  private handleResponseMeta(msg: ResponseMetaMessage): void {
    const pending = this.pendingHttp.get(msg.requestId);
    if (!pending) return;
    pending.responseMeta = msg;
    pending.stream = !!msg.stream;

    if (!msg.hasBody) {
      pending.chunks = [];
      pending.finalSeen = true;
      this.finishPendingHttp(msg.requestId, pending);
      return;
    }

    if (pending.stream) {
      this.startStreamingResponse(msg.requestId, pending);
      return;
    }

    if (pending.finalSeen) {
      this.finishPendingHttp(msg.requestId, pending);
    }
  }

  private startStreamingResponse(
    requestId: string,
    pending: PendingHttp,
  ): void {
    const meta = pending.responseMeta;
    if (!meta || pending.writer) return;

    if (pending.timeout) clearTimeout(pending.timeout);
    pending.timeout = setTimeout(() => {
      const p = this.pendingHttp.get(requestId);
      if (!p) return;
      this.pendingHttp.delete(requestId);
      try {
        void p.writer?.abort(new Error("Stream timeout"));
      } catch {
        /* ignore */
      }
    }, STREAM_MAX_MS);

    const { readable, writable } = new TransformStream<Uint8Array>();
    pending.writer = writable.getWriter();

    const headers = new Headers(meta.headers);
    headers.delete("transfer-encoding");
    headers.delete("connection");
    headers.delete("content-encoding");
    headers.delete("content-length");
    // no-buffer sse at edge
    if (!headers.has("cache-control")) {
      headers.set("cache-control", "no-cache, no-transform");
    }
    if (!headers.has("x-accel-buffering")) {
      headers.set("x-accel-buffering", "no");
    }

    pending.resolve(
      new Response(readable, {
        status: meta.status,
        headers,
      }),
    );

    if (pending.chunks.length) {
      const early = pending.chunks;
      pending.chunks = [];
      void (async () => {
        for (const c of early) {
          await this.writeStreamChunk(requestId, pending, c, false);
        }
        if (pending.finalSeen) {
          await this.writeStreamChunk(
            requestId,
            pending,
            new Uint8Array(0),
            true,
          );
        }
      })();
    }
  }

  private handleTunDataFromCli(
    channelId: string,
    body: Uint8Array,
    final: boolean,
  ): void {
    let chunks = this.pendingTunData.get(channelId);
    if (!chunks) {
      chunks = [];
      this.pendingTunData.set(channelId, chunks);
    }
    if (body.byteLength) chunks.push(body);
    if (!final) return;

    this.pendingTunData.delete(channelId);
    const tun = this.findTunSocket(channelId);
    if (!tun) return;
    try {
      tun.send(concat(chunks));
    } catch {
      /* ignore */
    }
  }

  private handleCliBinary(data: ArrayBuffer): void {
    let decoded;
    try {
      decoded = decodeBinaryFrame(data);
    } catch {
      return;
    }

    if (decoded.frameType === FRAME_WS_DATA) {
      this.handleTunDataFromCli(decoded.id, decoded.body, decoded.final);
      return;
    }

    if (decoded.frameType !== FRAME_RESPONSE_BODY) return;
    const pending = this.pendingHttp.get(decoded.id);
    if (!pending) return;

    pending.responseBytes += decoded.body.byteLength;
    if (pending.responseBytes > MAX_BODY_BYTES) {
      this.pendingHttp.delete(decoded.id);
      if (pending.timeout) clearTimeout(pending.timeout);
      try {
        void pending.writer?.abort(new Error("response too large"));
      } catch {
        /* ignore */
      }
      if (!pending.writer) pending.reject(new Error("response too large"));
      return;
    }

    if (pending.stream || pending.responseMeta?.stream) {
      if (decoded.final) pending.finalSeen = true;
      if (!pending.writer && pending.responseMeta) {
        this.startStreamingResponse(decoded.id, pending);
      }
      void this.writeStreamChunk(
        decoded.id,
        pending,
        decoded.body,
        decoded.final,
      );
      return;
    }

    if (decoded.body.byteLength) {
      pending.chunks.push(decoded.body);
    }
    if (decoded.final) {
      pending.finalSeen = true;
      if (pending.responseMeta) {
        this.finishPendingHttp(decoded.id, pending);
      }
    }
  }

  private async writeStreamChunk(
    requestId: string,
    pending: PendingHttp,
    chunk: Uint8Array,
    final: boolean,
  ): Promise<void> {
    try {
      if (!pending.writer) {
        if (chunk.byteLength) pending.chunks.push(chunk);
        return;
      }
      if (chunk.byteLength) await pending.writer.write(chunk);
      if (final) {
        await pending.writer.close();
        if (pending.timeout) clearTimeout(pending.timeout);
        this.pendingHttp.delete(requestId);
      }
    } catch {
      if (pending.timeout) clearTimeout(pending.timeout);
      this.pendingHttp.delete(requestId);
    }
  }

  private finishPendingHttp(requestId: string, pending: PendingHttp): void {
    const meta = pending.responseMeta;
    if (!meta) return;
    if (meta.hasBody && !pending.finalSeen) return;

    if (pending.timeout) clearTimeout(pending.timeout);
    this.pendingHttp.delete(requestId);

    const body = concat(pending.chunks);
    const headers = new Headers(meta.headers);
    headers.delete("transfer-encoding");
    headers.delete("connection");
    headers.delete("content-encoding");
    headers.delete("etag");
    headers.delete("last-modified");
    const ct = (headers.get("content-type") ?? "").toLowerCase();
    if (
      ct.includes("text/html") ||
      ct.includes("javascript") ||
      ct.includes("text/css") ||
      ct.includes("application/json")
    ) {
      headers.set("cache-control", "no-store, no-cache, must-revalidate");
      headers.set("pragma", "no-cache");
    }
    if (body.byteLength) {
      headers.set("content-length", String(body.byteLength));
    } else {
      headers.delete("content-length");
    }

    pending.resolve(
      new Response(body.byteLength ? body : null, {
        status: meta.status,
        headers,
      }),
    );
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
  ): Promise<void> {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("cli")) {
      if (!this.getCliSocket()) {
        await this.putSession({ exclusive: false });
      }
      return;
    }
    if (!tags.includes("tun")) return;
    const cli = this.getCliSocket();
    if (!cli) return;
    try {
      const att = ws.deserializeAttachment() as TunAttachment | null;
      if (!att?.channelId) return;
      cli.send(
        JSON.stringify({
          type: "ws_close",
          channelId: att.channelId,
          code,
          reason,
        } satisfies ControlMessage),
      );
    } catch {
      /* ignore */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const tags = this.ctx.getTags(ws);
    if (!tags.includes("tun")) return;
    const cli = this.getCliSocket();
    if (!cli) return;
    try {
      const att = ws.deserializeAttachment() as TunAttachment | null;
      if (!att?.channelId) return;
      cli.send(
        JSON.stringify({
          type: "ws_error",
          channelId: att.channelId,
          message: "browser websocket error",
        } satisfies ControlMessage),
      );
    } catch {
      /* ignore */
    }
  }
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
