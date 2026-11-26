// ../protocol/src/index.ts
var PROTOCOL_VERSION = 2;
var REQUEST_ID_BYTES = 36;
var MAX_BODY_BYTES = 32 * 1024 * 1024;
var BODY_CHUNK_BYTES = 256 * 1024;
var MAX_WS_CHANNELS = 16;
var REQUEST_TIMEOUT_MS = 1e5;
var STREAM_MAX_MS = 30 * 60000;
var INSPECT_BODY_PREVIEW_BYTES = 64 * 1024;
var INSPECT_REPLAY_BODY_BYTES = 1 * 1024 * 1024;
var FRAME_REQUEST_BODY = 1;
var FRAME_RESPONSE_BODY = 2;
var FRAME_WS_DATA = 3;
var FRAME_FLAG_FINAL = 1;
function encodeBinaryFrame(frameType, id, body, final = true) {
  const padded = id.padEnd(REQUEST_ID_BYTES, " ").slice(0, REQUEST_ID_BYTES);
  const payload = body instanceof Uint8Array ? body : new Uint8Array(body);
  const out = new Uint8Array(2 + REQUEST_ID_BYTES + payload.byteLength);
  out[0] = frameType;
  out[1] = final ? FRAME_FLAG_FINAL : 0;
  for (let i = 0;i < REQUEST_ID_BYTES; i++) {
    out[2 + i] = padded.charCodeAt(i);
  }
  out.set(payload, 2 + REQUEST_ID_BYTES);
  return out.buffer;
}
function decodeBinaryFrame(data) {
  const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < 2 + REQUEST_ID_BYTES) {
    throw new Error("binary frame too short");
  }
  const frameType = view[0];
  const flags = view[1];
  const idBytes = view.subarray(2, 2 + REQUEST_ID_BYTES);
  const id = String.fromCharCode(...idBytes).trim();
  const body = view.subarray(2 + REQUEST_ID_BYTES);
  return {
    frameType,
    id,
    body,
    final: (flags & FRAME_FLAG_FINAL) !== 0
  };
}
function headersToRecord(headers) {
  const out = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}
function timingSafeEqual(a, b) {
  const enc = new TextEncoder;
  const aa = enc.encode(a);
  const bb = enc.encode(b);
  if (aa.byteLength !== bb.byteLength) {
    let diff = aa.byteLength ^ bb.byteLength;
    const len = Math.max(aa.byteLength, bb.byteLength);
    for (let i = 0;i < len; i++) {
      diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
    }
    return diff === 0 && false;
  }
  let diff = 0;
  for (let i = 0;i < aa.byteLength; i++) {
    diff |= aa[i] ^ bb[i];
  }
  return diff === 0;
}
function beamAuthProtocol(token) {
  return `beam.${token}`;
}
function tokenFromProtocols(protocols) {
  if (!protocols)
    return null;
  for (const part of protocols.split(",")) {
    const p = part.trim();
    if (p.startsWith("beam."))
      return p.slice("beam.".length);
  }
  return null;
}

// src/tunnel-do.ts
import { DurableObject } from "cloudflare:workers";

// src/pin.ts
var PIN_COOKIE = "beam_pin";
var PIN_MAX_AGE_SEC = 60 * 60 * 12;
var PIN_REQUIRED_HEADER = "X-Beam-Pin-Required";
var DEVTOOLS_CSS_VARS = `
  --bg: #0f1419;
  --surface: #161d26;
  --row: #1a222c;
  --text: #e8eef4;
  --muted: #8b9aab;
  --border: #2a3542;
  --ok: #7fd962;
  --warn: #e6c07b;
  --err: #f07178;
  --accent: #8f2f38;
  --radius: 0.5rem;
  --focus: 2px solid var(--accent);
`;
var PIN_HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate",
  pragma: "no-cache"
};
var PIN_PLAIN_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate",
  pragma: "no-cache"
};
function wantsPinHtml(request) {
  const mode = (request.headers.get("sec-fetch-mode") ?? "").toLowerCase();
  const dest = (request.headers.get("sec-fetch-dest") ?? "").toLowerCase();
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  if (accept.includes("text/event-stream"))
    return false;
  if (mode === "navigate" || dest === "document" || dest === "iframe") {
    return true;
  }
  if (mode === "cors" || mode === "no-cors" || mode === "same-origin" || mode === "websocket") {
    return false;
  }
  if (dest === "empty" || dest === "script" || dest === "style" || dest === "image" || dest === "font" || dest === "worker" || dest === "serviceworker") {
    return false;
  }
  return accept.includes("text/html");
}
function shouldClearPinCookie(opts) {
  if (opts.htmlChallenge)
    return true;
  const got = parseCookies(opts.cookieHeader)[PIN_COOKIE];
  if (typeof got !== "string" || !got)
    return false;
  if (!opts.pinSessionId)
    return true;
  return !timingSafeEqual(got, opts.pinSessionId);
}
function shouldInvalidatePinSession(opts) {
  return opts.pinOff || opts.newBoot || opts.pinChanged;
}
function pinChallengeResponse(request, error, opts) {
  const html = wantsPinHtml(request);
  const headers = new Headers(html ? PIN_HTML_HEADERS : PIN_PLAIN_HEADERS);
  headers.set(PIN_REQUIRED_HEADER, "1");
  if (shouldClearPinCookie({
    htmlChallenge: html,
    cookieHeader: request.headers.get("Cookie"),
    pinSessionId: opts?.pinSessionId ?? null
  })) {
    headers.append("set-cookie", clearPinSessionCookie());
  }
  if (html) {
    return new Response(pinGateHtml(error), { status: 401, headers });
  }
  return new Response(error ?? "PIN required", { status: 401, headers });
}
function pinGateResponse(error, opts) {
  const headers = new Headers(PIN_HTML_HEADERS);
  headers.set(PIN_REQUIRED_HEADER, "1");
  if (shouldClearPinCookie({
    htmlChallenge: true,
    cookieHeader: opts?.cookieHeader ?? null,
    pinSessionId: opts?.pinSessionId ?? null
  })) {
    headers.append("set-cookie", clearPinSessionCookie());
  }
  return new Response(pinGateHtml(error), { status: 401, headers });
}
function pinGuardScriptTag() {
  return `<script data-beam-pin-guard>
(function(){
  if(window.__beamPinGuard)return;
  window.__beamPinGuard=1;
  var going=false;
  var rawFetch=window.fetch?window.fetch.bind(window):null;
  function isBeamGate(){
    try{return!!document.querySelector('form[action="/_pin"]')}catch(e){return false}
  }
  function pinReq(r){
    try{return r&&r.status===401&&r.headers&&r.headers.get("${PIN_REQUIRED_HEADER}")==="1"}
    catch(e){return false}
  }
  function go(){
    if(going||isBeamGate()||!rawFetch)return;
    going=true;
    (async function(){
      try{
        if(navigator.serviceWorker){
          var regs=await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(function(r){return r.unregister()}));
        }
        if(window.caches){
          var keys=await caches.keys();
          await Promise.all(keys.map(function(k){return caches.delete(k)}));
        }
      }catch(e){}
      try{
        var res=await rawFetch("/_pin?__beam="+Date.now(),{
          credentials:"same-origin",
          cache:"reload",
          headers:{Accept:"text/html"}
        });
        var html=await res.text();
        if(html.indexOf('action="/_pin"')===-1){
          location.href="/_pin";
          return;
        }
        document.open();
        document.write(html);
        document.close();
        try{history.replaceState(null,"","/_pin")}catch(e){}
      }catch(e){
        try{location.href="/_pin"}catch(e2){}
      }
    })();
  }
  if(rawFetch){
    window.fetch=function(){
      return rawFetch.apply(null,arguments).then(function(r){if(pinReq(r))go();return r});
    };
  }
  if(window.EventSource){
    var ES=window.EventSource;
    function WrappedES(url,cfg){
      var es=new ES(url,cfg);
      es.addEventListener("error",function(){
        if(going||isBeamGate()||es.readyState!==ES.CLOSED||!rawFetch)return;
        rawFetch(String(url),{credentials:"same-origin",headers:{Accept:"text/event-stream"}})
          .then(function(r){if(pinReq(r))go()})
          .catch(function(){});
      });
      return es;
    }
    WrappedES.prototype=ES.prototype;
    WrappedES.CONNECTING=ES.CONNECTING;
    WrappedES.OPEN=ES.OPEN;
    WrappedES.CLOSED=ES.CLOSED;
    window.EventSource=WrappedES;
  }
})();
</script>`;
}
function injectPinGuardIntoHtml(html) {
  if (html.includes("data-beam-pin-guard"))
    return html;
  const tag = pinGuardScriptTag();
  const lower = html.toLowerCase();
  const idx = lower.lastIndexOf("</body>");
  if (idx === -1)
    return html + tag;
  return html.slice(0, idx) + tag + html.slice(idx);
}
function pinGateHtml(error) {
  const err = error ? `<p class="err" role="alert">${escapeHtml(error)}</p>` : "";
  const autofocus = error ? "" : " autofocus";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
<meta http-equiv="Cache-Control" content="no-store"/>
<title>beam — unlock</title>
<style>
  :root {${DEVTOOLS_CSS_VARS}
  }
  * { box-sizing: border-box; }
  html {
    height: 100%;
    overflow: clip;
  }
  body {
    height: 100%;
    max-height: 100dvh;
    margin: 0;
    overflow: clip;
    display: grid;
    place-items: center;
    padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
    background:
      radial-gradient(ellipse 80% 50% at 50% -20%, #3a1c22 0%, transparent 55%),
      var(--bg);
    color: var(--text);
  }
  form {
    width: min(100%, 22rem);
    padding: 1.75rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  form.shake { animation: shake 0.35s ease; }
  @keyframes shake {
    0%, 100% { transform: translateX(0); }
    20% { transform: translateX(-6px); }
    40% { transform: translateX(6px); }
    60% { transform: translateX(-4px); }
    80% { transform: translateX(4px); }
  }
  h1 {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  p { margin: 0; color: var(--muted); font-size: 0.9rem; line-height: 1.45; }
  label { font-size: 0.8rem; color: var(--muted); }
  input[type="password"] {
    width: 100%;
    margin-top: 0.35rem;
    padding: 0.7rem 0.85rem;
    min-height: 2.75rem;
    font: inherit;
    font-size: 1.25rem;
    letter-spacing: 0.35em;
    text-align: center;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    caret-color: var(--accent);
  }
  input[type="password"]:focus {
    outline: var(--focus);
    outline-offset: 1px;
    border-color: var(--accent);
  }
  button[type="submit"] {
    padding: 0.75rem 1rem;
    min-height: 2.75rem;
    font: inherit;
    font-weight: 600;
    color: #f5eaea;
    background: var(--accent);
    border: none;
    border-radius: var(--radius);
    cursor: pointer;
  }
  button[type="submit"]:hover { filter: brightness(1.08); }
  .err { color: var(--err); font-size: 0.85rem; }
  @media (prefers-reduced-motion: reduce) {
    form.shake { animation: none; }
  }
</style>
</head>
<body>
  <form method="post" action="/_pin"${error ? ' class="shake"' : ""}>
    <h1>beam</h1>
    <p>This tunnel is PIN-protected. Enter the code to continue.</p>
    ${err}
    <div>
      <label for="pin">PIN</label>
      <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required${autofocus}/>
    </div>
    <button type="submit">Unlock tunnel</button>
  </form>
<script>
(async () => {
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.() ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches?.keys?.() ?? [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {}
})();
</script>
</body>
</html>`;
}
function escapeHtml(s) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function parseCookies(header) {
  if (!header)
    return {};
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1)
      continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}
function newPinSessionId() {
  return crypto.randomUUID();
}
function hasValidPinSession(cookieHeader, pin, pinSessionId) {
  if (!pin)
    return true;
  if (!pinSessionId)
    return false;
  const cookies = parseCookies(cookieHeader);
  const got = cookies[PIN_COOKIE];
  return typeof got === "string" && timingSafeEqual(got, pinSessionId);
}
function pinSessionCookie(sessionId) {
  return `${PIN_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${PIN_MAX_AGE_SEC}`;
}
function clearPinSessionCookie() {
  return `${PIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
function pinRedirectSetCookie(sessionId, location) {
  const href = JSON.stringify(location);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Cache-Control" content="no-store"/>
<meta http-equiv="refresh" content="0;url=${escapeHtml(location)}"/>
<title>beam — unlocking</title>
</head>
<body>
<script>location.replace(${href})</script>
<p>Unlocking…</p>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, no-cache, must-revalidate",
      pragma: "no-cache",
      "set-cookie": pinSessionCookie(sessionId)
    }
  });
}

// src/tunnel-do.ts
var CLI_STALE_MS = 55000;

class TunnelDO extends DurableObject {
  pendingHttp = new Map;
  pendingWsOpen = new Map;
  pendingTunData = new Map;
  async fetch(request) {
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
        connected: !!this.getCliSocket()
      });
    }
    return new Response("Not found", { status: 404 });
  }
  async getSession() {
    const stored = await this.ctx.storage.get("session");
    return {
      pin: null,
      pinSessionId: null,
      cliBootId: null,
      subdomain: "default",
      publicBase: "",
      exclusive: false,
      ...stored ?? {}
    };
  }
  async putSession(patch) {
    const next = { ...await this.getSession(), ...patch };
    await this.ctx.storage.put("session", next);
    return next;
  }
  getCliSocket() {
    for (const ws of this.ctx.getWebSockets("cli")) {
      if (ws.readyState !== WebSocket.OPEN)
        continue;
      try {
        const att = ws.deserializeAttachment();
        if (att?.ready)
          return ws;
      } catch {}
    }
    return null;
  }
  countTunChannels() {
    return this.ctx.getWebSockets("tun").filter((ws) => ws.readyState === WebSocket.OPEN).length;
  }
  findTunSocket(channelId) {
    for (const ws of this.ctx.getWebSockets("tun")) {
      if (ws.readyState !== WebSocket.OPEN)
        continue;
      try {
        const att = ws.deserializeAttachment();
        if (att?.channelId === channelId)
          return ws;
      } catch {}
    }
    return null;
  }
  async handleCliConnect(request) {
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
    const pair = new WebSocketPair;
    const [client, server] = Object.values(pair);
    server.serializeAttachment({
      role: "cli",
      ready: false
    });
    this.ctx.acceptWebSocket(server, ["cli"]);
    const proto = request.headers.get("Sec-WebSocket-Protocol");
    const headers = new Headers;
    if (proto) {
      headers.set("Sec-WebSocket-Protocol", proto.split(",")[0].trim());
    }
    return new Response(null, { status: 101, webSocket: client, headers });
  }
  async handlePin(request) {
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
      return pinGateResponse(undefined, {
        ...challengeOpts,
        cookieHeader: request.headers.get("Cookie")
      });
    }
    if (request.method === "POST") {
      const form = await request.formData();
      const entered = String(form.get("pin") ?? "");
      if (!timingSafeEqual(entered, session.pin)) {
        return pinGateResponse("Incorrect PIN", {
          ...challengeOpts,
          cookieHeader: request.headers.get("Cookie")
        });
      }
      const pinSessionId = newPinSessionId();
      await this.putSession({ pinSessionId });
      return pinRedirectSetCookie(pinSessionId, `${origin}/`);
    }
    return new Response("Method not allowed", { status: 405 });
  }
  async handlePublicHttp(request) {
    const session = await this.getSession();
    const url = new URL(request.url);
    const outerUrl = url.searchParams.get("u");
    if (!outerUrl)
      return new Response("Bad request", { status: 400 });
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
    if (session.pin && !hasValidPinSession(request.headers.get("Cookie"), session.pin, session.pinSessionId)) {
      if (wantsPinHtml(request)) {
        const origin = original.origin;
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${origin}/_pin`,
            "cache-control": "no-store",
            "set-cookie": clearPinSessionCookie(),
            [PIN_REQUIRED_HEADER]: "1"
          }
        });
      }
      return pinChallengeResponse(request, undefined, challengeOpts);
    }
    const cli = this.getCliSocket();
    if (!cli) {
      return new Response("Tunnel offline — start `beam` on your machine.", {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }
    const isWsUpgrade = request.method === "GET" && (request.headers.get("Upgrade") || "").toLowerCase() === "websocket";
    if (isWsUpgrade) {
      return this.handlePublicWebSocket(request, original, cli);
    }
    const proxied = await this.proxyHttp(request, original, cli);
    if (session.pin && session.pinSessionId && request.method === "GET" && (proxied.headers.get("content-type") || "").toLowerCase().includes("text/html")) {
      const headers = new Headers(proxied.headers);
      headers.append("set-cookie", pinSessionCookie(session.pinSessionId));
      headers.set("cache-control", "no-store, no-cache, must-revalidate");
      headers.delete("content-length");
      const html = injectPinGuardIntoHtml(await proxied.text());
      return new Response(html, {
        status: proxied.status,
        statusText: proxied.statusText,
        headers
      });
    }
    return proxied;
  }
  async handlePublicWebSocket(request, original, cli) {
    if (this.countTunChannels() >= MAX_WS_CHANNELS) {
      return new Response(`beam: too many WebSocket channels (max ${MAX_WS_CHANNELS})`, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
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
      "cdn-loop"
    ]) {
      delete headers[name];
    }
    const protocolsHeader = request.headers.get("Sec-WebSocket-Protocol");
    const protocols = protocolsHeader ? protocolsHeader.split(",").map((p) => p.trim()).filter(Boolean) : undefined;
    const openPromise = new Promise((resolve, reject) => {
      this.pendingWsOpen.set(channelId, { resolve, reject });
      this.ctx.waitUntil(new Promise((done) => {
        setTimeout(() => {
          const p = this.pendingWsOpen.get(channelId);
          if (p) {
            this.pendingWsOpen.delete(channelId);
            p.reject(new Error("WebSocket open timeout"));
          }
          done();
        }, 30000);
      }));
    });
    try {
      cli.send(JSON.stringify({
        type: "ws_open",
        channelId,
        path,
        headers,
        protocols
      }));
    } catch {
      this.pendingWsOpen.delete(channelId);
      return new Response("Tunnel socket write failed", { status: 502 });
    }
    let ok;
    try {
      ok = await openPromise;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "ws open failed";
      return new Response(`beam: ${msg}`, {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }
    const pair = new WebSocketPair;
    const [client, server] = Object.values(pair);
    server.serializeAttachment({
      role: "tun",
      channelId
    });
    this.ctx.acceptWebSocket(server, ["tun"]);
    const responseHeaders = new Headers;
    if (ok.protocol) {
      responseHeaders.set("Sec-WebSocket-Protocol", ok.protocol);
    }
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: responseHeaders
    });
  }
  async proxyHttp(request, original, cli) {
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
      "if-range"
    ]) {
      delete headers[name];
    }
    const contentLength = Number(request.headers.get("content-length") || "0");
    if (contentLength > MAX_BODY_BYTES) {
      return new Response("beam: request body too large", {
        status: 413,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }
    const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null;
    const responsePromise = new Promise((resolve, reject) => {
      const pending = {
        resolve,
        reject,
        chunks: [],
        responseBytes: 0,
        finalSeen: false,
        stream: false
      };
      pending.timeout = setTimeout(() => {
        const p = this.pendingHttp.get(requestId);
        if (!p)
          return;
        this.pendingHttp.delete(requestId);
        try {
          p.writer?.abort(new Error("Upstream timeout"));
        } catch {}
        p.reject(new Error("Upstream timeout"));
      }, REQUEST_TIMEOUT_MS);
      this.pendingHttp.set(requestId, pending);
      this.ctx.waitUntil(new Promise((done) => {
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
      }));
    });
    try {
      cli.send(JSON.stringify({
        type: "request_meta",
        requestId,
        method: request.method,
        path,
        headers,
        hasBody
      }));
      if (hasBody && request.body) {
        let total = 0;
        const reader = request.body.getReader();
        let pending = new Uint8Array(0);
        const flush = (chunk, final) => {
          cli.send(encodeBinaryFrame(FRAME_REQUEST_BODY, requestId, chunk, final));
        };
        for (;; ) {
          const { done, value } = await reader.read();
          if (done)
            break;
          if (!value?.byteLength)
            continue;
          total += value.byteLength;
          if (total > MAX_BODY_BYTES) {
            this.pendingHttp.delete(requestId);
            return new Response("beam: request body too large", {
              status: 413,
              headers: { "content-type": "text/plain; charset=utf-8" }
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
      return new Response(err instanceof Error ? err.message : "Tunnel error", { status: 504 });
    }
  }
  async webSocketMessage(ws, message) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("tun")) {
      this.forwardTunToCli(ws, message);
      return;
    }
    if (typeof message !== "string") {
      this.handleCliBinary(message);
      return;
    }
    let msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    if (msg.type === "hello") {
      await this.handleHello(ws, msg);
      return;
    }
    if (msg.type === "ping") {
      this.touchCli(ws);
      ws.send(JSON.stringify({ type: "pong" }));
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
        pending.reject(new Error(msg.reason || "rejected"));
      }
      return;
    }
    if (msg.type === "ws_close") {
      const tun = this.findTunSocket(msg.channelId);
      if (tun) {
        try {
          tun.close(msg.code ?? 1000, msg.reason ?? "");
        } catch {}
      }
      return;
    }
    if (msg.type === "ws_error") {
      const tun = this.findTunSocket(msg.channelId);
      if (tun) {
        try {
          tun.close(1011, msg.message.slice(0, 120));
        } catch {}
      }
    }
  }
  forwardTunToCli(tunWs, message) {
    const cli = this.getCliSocket();
    if (!cli)
      return;
    let channelId = "";
    try {
      const att = tunWs.deserializeAttachment();
      channelId = att?.channelId ?? "";
    } catch {
      return;
    }
    if (!channelId)
      return;
    try {
      if (typeof message === "string") {
        const enc = new TextEncoder().encode(message);
        cli.send(encodeBinaryFrame(FRAME_WS_DATA, channelId, enc, true));
      } else {
        cli.send(encodeBinaryFrame(FRAME_WS_DATA, channelId, new Uint8Array(message), true));
      }
    } catch {}
  }
  async handleHello(ws, msg) {
    if (msg.v !== PROTOCOL_VERSION) {
      ws.send(JSON.stringify({
        type: "hello_reject",
        reason: `protocol mismatch: edge v${PROTOCOL_VERSION}, cli v${msg.v} — run beam update`
      }));
      ws.close(1002, "protocol_mismatch");
      return;
    }
    const session = await this.getSession();
    const existing = this.ctx.getWebSockets("cli").filter((s) => s !== ws);
    const now = Date.now();
    const holders = [];
    for (const other of existing) {
      if (other.readyState !== WebSocket.OPEN)
        continue;
      try {
        const att = other.deserializeAttachment();
        if (!att?.ready) {
          other.close(1000, "stale");
          continue;
        }
        const lastSeen = att.lastSeen;
        if (typeof lastSeen !== "number" || lastSeen <= 0 || now - lastSeen > CLI_STALE_MS) {
          other.close(1000, "stale");
          continue;
        }
        holders.push(other);
      } catch {
        try {
          other.close(1000, "stale");
        } catch {}
      }
    }
    const holderExclusive = holders.some((h) => {
      try {
        const att = h.deserializeAttachment();
        return !!att?.exclusive;
      } catch {
        return false;
      }
    });
    if (session.exclusive && !holderExclusive) {
      await this.putSession({ exclusive: false });
    }
    const conflict = holders.length > 0 && (holderExclusive || !!msg.exclusive);
    if (conflict) {
      for (const other of holders) {
        try {
          other.send(JSON.stringify({
            type: "peer_rejected",
            reason: "exclusive",
            at: Date.now()
          }));
        } catch {}
      }
      ws.send(JSON.stringify({
        type: "hello_reject",
        reason: "Tunnel already active (exclusive mode)"
      }));
      ws.close(1008, "exclusive");
      return;
    }
    for (const other of existing) {
      if (other.readyState !== WebSocket.OPEN)
        continue;
      try {
        other.send(JSON.stringify({
          type: "replaced",
          reason: "Replaced by a newer tunnel connection"
        }));
        other.close(1000, "replaced");
      } catch {}
    }
    const nextPin = msg.pin ?? null;
    const bootId = msg.bootId ?? null;
    const newBoot = !!bootId && bootId !== session.cliBootId;
    const pinChanged = nextPin !== session.pin;
    const dropUnlock = shouldInvalidatePinSession({
      newBoot,
      pinOff: !nextPin,
      pinChanged
    });
    if (newBoot) {
      for (const tun of this.ctx.getWebSockets("tun")) {
        try {
          tun.close(1000, "pin session reset");
        } catch {}
      }
    }
    await this.putSession({
      subdomain: msg.subdomain || "default",
      pin: nextPin,
      cliBootId: bootId ?? session.cliBootId,
      pinSessionId: dropUnlock ? null : session.pinSessionId,
      exclusive: !!msg.exclusive
    });
    ws.serializeAttachment({
      role: "cli",
      ready: true,
      exclusive: !!msg.exclusive,
      lastSeen: now
    });
    const publicUrl = (await this.getSession()).publicBase || "https://tunnel.local";
    ws.send(JSON.stringify({
      type: "hello_ok",
      publicUrl
    }));
  }
  touchCli(ws) {
    try {
      const att = ws.deserializeAttachment() ?? {
        role: "cli",
        ready: false
      };
      ws.serializeAttachment({
        ...att,
        role: "cli",
        lastSeen: Date.now()
      });
    } catch {}
  }
  handleResponseMeta(msg) {
    const pending = this.pendingHttp.get(msg.requestId);
    if (!pending)
      return;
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
  startStreamingResponse(requestId, pending) {
    const meta = pending.responseMeta;
    if (!meta || pending.writer)
      return;
    if (pending.timeout)
      clearTimeout(pending.timeout);
    pending.timeout = setTimeout(() => {
      const p = this.pendingHttp.get(requestId);
      if (!p)
        return;
      this.pendingHttp.delete(requestId);
      try {
        p.writer?.abort(new Error("Stream timeout"));
      } catch {}
    }, STREAM_MAX_MS);
    const { readable, writable } = new TransformStream;
    pending.writer = writable.getWriter();
    const headers = new Headers(meta.headers);
    headers.delete("transfer-encoding");
    headers.delete("connection");
    headers.delete("content-encoding");
    headers.delete("content-length");
    if (!headers.has("cache-control")) {
      headers.set("cache-control", "no-cache, no-transform");
    }
    if (!headers.has("x-accel-buffering")) {
      headers.set("x-accel-buffering", "no");
    }
    pending.resolve(new Response(readable, {
      status: meta.status,
      headers
    }));
    if (pending.chunks.length) {
      const early = pending.chunks;
      pending.chunks = [];
      (async () => {
        for (const c of early) {
          await this.writeStreamChunk(requestId, pending, c, false);
        }
        if (pending.finalSeen) {
          await this.writeStreamChunk(requestId, pending, new Uint8Array(0), true);
        }
      })();
    }
  }
  handleTunDataFromCli(channelId, body, final) {
    let chunks = this.pendingTunData.get(channelId);
    if (!chunks) {
      chunks = [];
      this.pendingTunData.set(channelId, chunks);
    }
    if (body.byteLength)
      chunks.push(body);
    if (!final)
      return;
    this.pendingTunData.delete(channelId);
    const tun = this.findTunSocket(channelId);
    if (!tun)
      return;
    try {
      tun.send(concat(chunks));
    } catch {}
  }
  handleCliBinary(data) {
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
    if (decoded.frameType !== FRAME_RESPONSE_BODY)
      return;
    const pending = this.pendingHttp.get(decoded.id);
    if (!pending)
      return;
    pending.responseBytes += decoded.body.byteLength;
    if (pending.responseBytes > MAX_BODY_BYTES) {
      this.pendingHttp.delete(decoded.id);
      if (pending.timeout)
        clearTimeout(pending.timeout);
      try {
        pending.writer?.abort(new Error("response too large"));
      } catch {}
      if (!pending.writer)
        pending.reject(new Error("response too large"));
      return;
    }
    if (pending.stream || pending.responseMeta?.stream) {
      if (decoded.final)
        pending.finalSeen = true;
      if (!pending.writer && pending.responseMeta) {
        this.startStreamingResponse(decoded.id, pending);
      }
      this.writeStreamChunk(decoded.id, pending, decoded.body, decoded.final);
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
  async writeStreamChunk(requestId, pending, chunk, final) {
    try {
      if (!pending.writer) {
        if (chunk.byteLength)
          pending.chunks.push(chunk);
        return;
      }
      if (chunk.byteLength)
        await pending.writer.write(chunk);
      if (final) {
        await pending.writer.close();
        if (pending.timeout)
          clearTimeout(pending.timeout);
        this.pendingHttp.delete(requestId);
      }
    } catch {
      if (pending.timeout)
        clearTimeout(pending.timeout);
      this.pendingHttp.delete(requestId);
    }
  }
  finishPendingHttp(requestId, pending) {
    const meta = pending.responseMeta;
    if (!meta)
      return;
    if (meta.hasBody && !pending.finalSeen)
      return;
    if (pending.timeout)
      clearTimeout(pending.timeout);
    this.pendingHttp.delete(requestId);
    const body = concat(pending.chunks);
    const headers = new Headers(meta.headers);
    headers.delete("transfer-encoding");
    headers.delete("connection");
    headers.delete("content-encoding");
    headers.delete("etag");
    headers.delete("last-modified");
    const ct = (headers.get("content-type") ?? "").toLowerCase();
    if (ct.includes("text/html") || ct.includes("javascript") || ct.includes("text/css") || ct.includes("application/json")) {
      headers.set("cache-control", "no-store, no-cache, must-revalidate");
      headers.set("pragma", "no-cache");
    }
    if (body.byteLength) {
      headers.set("content-length", String(body.byteLength));
    } else {
      headers.delete("content-length");
    }
    pending.resolve(new Response(body.byteLength ? body : null, {
      status: meta.status,
      headers
    }));
  }
  async webSocketClose(ws, code, reason) {
    const tags = this.ctx.getTags(ws);
    if (tags.includes("cli")) {
      if (!this.getCliSocket()) {
        await this.putSession({ exclusive: false });
      }
      return;
    }
    if (!tags.includes("tun"))
      return;
    const cli = this.getCliSocket();
    if (!cli)
      return;
    try {
      const att = ws.deserializeAttachment();
      if (!att?.channelId)
        return;
      cli.send(JSON.stringify({
        type: "ws_close",
        channelId: att.channelId,
        code,
        reason
      }));
    } catch {}
  }
  async webSocketError(ws) {
    const tags = this.ctx.getTags(ws);
    if (!tags.includes("tun"))
      return;
    const cli = this.getCliSocket();
    if (!cli)
      return;
    try {
      const att = ws.deserializeAttachment();
      if (!att?.channelId)
        return;
      cli.send(JSON.stringify({
        type: "ws_error",
        channelId: att.channelId,
        message: "browser websocket error"
      }));
    } catch {}
  }
}
function concat(chunks) {
  const len = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

// src/index.ts
var WORKER_BUNDLE_ID = "c4a6372af795";
var src_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname;
    const tunnelId = resolveTunnelId(host, url);
    const stub = env.TUNNEL.getByName(tunnelId);
    const publicBase = `${url.protocol}//${host}`;
    if (url.pathname === "/_connect") {
      const fromProtocol = tokenFromProtocols(request.headers.get("Sec-WebSocket-Protocol"));
      const token = fromProtocol ?? url.searchParams.get("token") ?? request.headers.get("x-beam-token") ?? "";
      if (!env.AUTH_TOKEN || !timingSafeEqual(token, env.AUTH_TOKEN)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const headers = new Headers(request.headers);
      headers.set("x-beam-token", token);
      headers.set("x-beam-public-base", publicBase);
      if (fromProtocol) {
        headers.set("Sec-WebSocket-Protocol", beamAuthProtocol(token));
      }
      return doFetch(stub, new URL("/internal/connect", request.url), {
        method: request.method,
        headers
      });
    }
    if (url.pathname === "/_pin") {
      return doFetch(stub, new URL("/internal/pin", request.url), {
        method: request.method,
        headers: request.headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body
      });
    }
    if (url.pathname === "/_beam/health") {
      const state = await doFetch(stub, new URL("/internal/state", request.url));
      const json = await state.json();
      return Response.json({
        ok: true,
        connected: !!json.connected,
        protocolVersion: PROTOCOL_VERSION,
        bundleId: WORKER_BUNDLE_ID
      });
    }
    const forward = new URL("/internal/http", request.url);
    forward.searchParams.set("u", request.url);
    return doFetch(stub, forward, {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body
    });
  }
};
function doFetch(stub, url, init = {}) {
  const headers = new Headers(init.headers);
  return stub.fetch(new Request(url, {
    ...init,
    headers,
    redirect: "manual"
  }));
}
function resolveTunnelId(host, url) {
  const explicit = url.searchParams.get("tunnel") ?? url.searchParams.get("sub");
  if (explicit)
    return sanitizeId(explicit);
  if (host.endsWith(".workers.dev")) {
    return "default";
  }
  const parts = host.split(".");
  if (parts.length >= 4) {
    return sanitizeId(parts[0] || "default");
  }
  return "default";
}
function sanitizeId(id) {
  const cleaned = id.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 63);
  return cleaned || "default";
}
export {
  TunnelDO,
  WORKER_BUNDLE_ID,
  src_default as default
};
