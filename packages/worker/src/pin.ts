import { timingSafeEqual } from "@devii-cz/beam-protocol";

export const PIN_COOKIE = "beam_pin";
export const PIN_MAX_AGE_SEC = 60 * 60 * 12;
export const PIN_REQUIRED_HEADER = "X-Beam-Pin-Required";

const DEVTOOLS_CSS_VARS = `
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

export const PIN_HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate",
  pragma: "no-cache",
} as const;

const PIN_PLAIN_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate",
  pragma: "no-cache",
} as const;

// pin html for navigations only, not sse/api
export function wantsPinHtml(request: Request): boolean {
  const mode = (request.headers.get("sec-fetch-mode") ?? "").toLowerCase();
  const dest = (request.headers.get("sec-fetch-dest") ?? "").toLowerCase();
  const accept = (request.headers.get("accept") ?? "").toLowerCase();

  if (accept.includes("text/event-stream")) return false;
  if (mode === "navigate" || dest === "document" || dest === "iframe") {
    return true;
  }
  if (
    mode === "cors" ||
    mode === "no-cors" ||
    mode === "same-origin" ||
    mode === "websocket"
  ) {
    return false;
  }
  if (
    dest === "empty" ||
    dest === "script" ||
    dest === "style" ||
    dest === "image" ||
    dest === "font" ||
    dest === "worker" ||
    dest === "serviceworker"
  ) {
    return false;
  }
  return accept.includes("text/html");
}

// api 401: clear stale cookie only
export function shouldClearPinCookie(opts: {
  htmlChallenge: boolean;
  cookieHeader: string | null;
  pinSessionId: string | null;
}): boolean {
  if (opts.htmlChallenge) return true;
  const got = parseCookies(opts.cookieHeader)[PIN_COOKIE];
  if (typeof got !== "string" || !got) return false;
  if (!opts.pinSessionId) return true;
  return !timingSafeEqual(got, opts.pinSessionId);
}

export function shouldInvalidatePinSession(opts: {
  newBoot: boolean;
  pinOff: boolean;
  pinChanged: boolean;
}): boolean {
  return opts.pinOff || opts.newBoot || opts.pinChanged;
}

export type PinChallengeOptions = {
  pinSessionId?: string | null;
};

export function pinChallengeResponse(
  request: Request,
  error?: string,
  opts?: PinChallengeOptions,
): Response {
  const html = wantsPinHtml(request);
  const headers = new Headers(html ? PIN_HTML_HEADERS : PIN_PLAIN_HEADERS);
  headers.set(PIN_REQUIRED_HEADER, "1");
  if (
    shouldClearPinCookie({
      htmlChallenge: html,
      cookieHeader: request.headers.get("Cookie"),
      pinSessionId: opts?.pinSessionId ?? null,
    })
  ) {
    headers.append("set-cookie", clearPinSessionCookie());
  }
  // no clear-site-data: bfcache reload loop
  if (html) {
    return new Response(pinGateHtml(error), { status: 401, headers });
  }
  return new Response(error ?? "PIN required", { status: 401, headers });
}

export function pinGateResponse(
  error?: string,
  opts?: PinChallengeOptions & { cookieHeader?: string | null },
): Response {
  const headers = new Headers(PIN_HTML_HEADERS);
  headers.set(PIN_REQUIRED_HEADER, "1");
  if (
    shouldClearPinCookie({
      htmlChallenge: true,
      cookieHeader: opts?.cookieHeader ?? null,
      pinSessionId: opts?.pinSessionId ?? null,
    })
  ) {
    headers.append("set-cookie", clearPinSessionCookie());
  }
  return new Response(pinGateHtml(error), { status: 401, headers });
}

export function pinGuardScriptTag(): string {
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

export function injectPinGuardIntoHtml(html: string): string {
  if (html.includes("data-beam-pin-guard")) return html;
  const tag = pinGuardScriptTag();
  const lower = html.toLowerCase();
  const idx = lower.lastIndexOf("</body>");
  if (idx === -1) return html + tag;
  return html.slice(0, idx) + tag + html.slice(idx);
}

export function pinGateHtml(error?: string): string {
  const err = error
    ? `<p class="err" role="alert">${escapeHtml(error)}</p>`
    : "";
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

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export function newPinSessionId(): string {
  return crypto.randomUUID();
}

export function hasValidPinSession(
  cookieHeader: string | null,
  pin: string | null,
  pinSessionId: string | null,
): boolean {
  if (!pin) return true;
  if (!pinSessionId) return false;
  const cookies = parseCookies(cookieHeader);
  const got = cookies[PIN_COOKIE];
  return typeof got === "string" && timingSafeEqual(got, pinSessionId);
}

export function pinSessionCookie(sessionId: string): string {
  // samesite=lax for opera gx
  return `${PIN_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${PIN_MAX_AGE_SEC}`;
}

export function clearPinSessionCookie(): string {
  return `${PIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function pinRedirectSetCookie(
  sessionId: string,
  location: string,
): Response {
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
      "set-cookie": pinSessionCookie(sessionId),
    },
  });
}
