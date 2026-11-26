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

export type InspectorHtmlOptions = {
  publicUrl?: string;
};

export function inspectorHtml(
  inspectWsPath: string,
  opts: InspectorHtmlOptions = {},
): string {
  const publicUrlJson = JSON.stringify(
    (opts.publicUrl ?? "").replace(/\/$/, ""),
  );
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>beam inspector</title>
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
    display: flex;
    flex-direction: column;
    font-family: "IBM Plex Mono", "Cascadia Code", ui-monospace, monospace;
    background: var(--bg);
    color: var(--text);
  }
  header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    flex-wrap: wrap;
    padding: 0.65rem 1rem;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
  }
  #status {
    font-size: 0.75rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  #status.live::before {
    content: "";
    display: inline-block;
    width: 0.45rem;
    height: 0.45rem;
    margin-right: 0.4rem;
    border-radius: 50%;
    background: var(--ok);
    vertical-align: 0.05rem;
  }
  #status.live { color: var(--ok); }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .toolbar label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.65rem;
    color: var(--muted);
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
  }
  .toolbar input,
  .toolbar select,
  .toolbar button {
    font: inherit;
    font-size: 0.75rem;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.45rem 0.55rem;
    min-height: 2.25rem;
  }
  .toolbar input {
    width: min(14rem, 42vw);
    min-width: 8rem;
  }
  .toolbar input:focus,
  .toolbar select:focus,
  .toolbar button:focus-visible,
  .tab:focus-visible,
  .copy:focus-visible,
  .row-btn:focus-visible {
    outline: var(--focus);
    outline-offset: 1px;
  }
  .toolbar button {
    cursor: pointer;
    color: var(--muted);
    align-self: flex-end;
  }
  .toolbar button:hover { color: var(--text); border-color: var(--muted); }
  .toolbar button:disabled,
  .copy:disabled { opacity: 0.45; cursor: not-allowed; }
  main {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    overflow: hidden;
  }
  @media (max-width: 800px) {
    main {
      grid-template-columns: 1fr;
      grid-template-rows: minmax(0, 45%) minmax(0, 55%);
    }
  }
  .list-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    border-right: 1px solid var(--border);
    overflow: hidden;
  }
  #list {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    flex: 1 1 auto;
    min-height: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }
  #list li {
    margin: 0;
    padding: 0;
    border-bottom: 1px solid var(--border);
  }
  #list li.empty {
    color: var(--muted);
    padding: 2rem 1.25rem;
    font-size: 0.8rem;
  }
  #list li.empty .empty-actions {
    margin-top: 0.75rem;
  }
  .row-btn {
    display: block;
    width: 100%;
    margin: 0;
    padding: 0.55rem 1rem;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row-btn:hover { background: var(--row); }
  li.active .row-btn { background: var(--row); }
  .row-top {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    min-width: 0;
  }
  .method {
    flex-shrink: 0;
    font-weight: 600;
    font-size: 0.7rem;
    min-width: 3.25rem;
    color: var(--muted);
  }
  .m-get { color: #6dbf9c; }
  .m-post { color: #d4a04a; }
  .m-put { color: #6a9fd4; }
  .m-patch { color: #9b8fd4; }
  .m-delete { color: #e07070; }
  .m-other { color: var(--muted); }
  .path {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8rem;
  }
  .meta {
    margin-top: 0.2rem;
    margin-left: 3.75rem;
    font-size: 0.7rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .badge { font-variant-numeric: tabular-nums; }
  .badge-replay {
    display: inline-block;
    margin-left: 0.35rem;
    padding: 0.05rem 0.35rem;
    border: 1px solid var(--border);
    border-radius: 0.25rem;
    font-size: 0.65rem;
    color: var(--warn);
    text-transform: lowercase;
  }
  .s2xx { color: var(--ok); }
  .s3xx { color: var(--warn); }
  .s4xx, .s5xx { color: var(--err); }
  #detail {
    min-width: 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--border) transparent;
  }
  .detail-empty {
    color: var(--muted);
    padding: 2rem 1.25rem;
    margin: 0;
    font-size: 0.8rem;
    max-width: 36ch;
  }
  .detail-head {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.65rem;
    padding: 1rem 1.25rem 0.5rem;
  }
  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: flex-start;
  }
  .copy:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .detail-title {
    margin: 0;
    font-size: 0.85rem;
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
    font-weight: 600;
    word-break: break-all;
    min-width: 0;
  }
  .detail-title .method { font-size: 0.85rem; }
  .tabs {
    display: flex;
    gap: 0;
    padding: 0 1.25rem;
    border-bottom: 1px solid var(--border);
  }
  .tab {
    font: inherit;
    font-size: 0.75rem;
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
    color: var(--muted);
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    padding: 0.55rem 0.75rem;
    min-height: 2.25rem;
    margin-bottom: -1px;
    cursor: pointer;
  }
  .tab[aria-selected="true"] {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .tab:hover { color: var(--text); }
  .panel {
    padding: 1rem 1.25rem 1.5rem;
  }
  .kv {
    display: grid;
    grid-template-columns: minmax(6rem, 10rem) minmax(0, 1fr);
    gap: 0.35rem 1rem;
    font-size: 0.75rem;
    margin: 0;
  }
  .kv dt { color: var(--muted); }
  .kv dd { margin: 0; word-break: break-word; font-variant-numeric: tabular-nums; }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0 0 0.5rem;
  }
  .section-head + .section-head,
  .headers + .section-head,
  .muted + .section-head,
  pre + .section-head {
    margin-top: 1.25rem;
  }
  .section-head h3 {
    margin: 0;
    font-size: 0.8rem;
    font-weight: 600;
    font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
    color: var(--text);
  }
  .headers {
    display: grid;
    grid-template-columns: minmax(7rem, 12rem) minmax(0, 1fr);
    gap: 0.3rem 0.75rem;
    font-size: 0.75rem;
    margin: 0;
  }
  .headers .hk { color: var(--muted); word-break: break-all; }
  .headers .hv { word-break: break-word; min-width: 0; }
  pre {
    margin: 0;
    padding: 0.75rem;
    background: var(--row);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 0.75rem;
    line-height: 1.45;
    max-height: 28rem;
    overflow: auto;
  }
  .copy {
    font: inherit;
    font-size: 0.7rem;
    color: var(--muted);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.55rem;
    min-height: 2rem;
    cursor: pointer;
    flex-shrink: 0;
  }
  .copy:hover { color: var(--text); }
  .muted { color: var(--muted); font-size: 0.75rem; margin: 0; }
  .hint {
    flex: 0 0 auto;
    font-size: 0.65rem;
    color: var(--muted);
    padding: 0.35rem 1rem;
    border-top: 1px solid var(--border);
  }
  @media (prefers-reduced-motion: reduce) {
    * { scroll-behavior: auto !important; }
  }
</style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>beam inspector</h1>
      <span id="status">connecting…</span>
    </div>
    <div class="toolbar">
      <label for="filter">Path
        <input id="filter" type="search" placeholder="/api…" autocomplete="off"/>
      </label>
      <label for="method-filter">Method
        <select id="method-filter">
          <option value="">All</option>
          <option>GET</option>
          <option>POST</option>
          <option>PUT</option>
          <option>PATCH</option>
          <option>DELETE</option>
          <option>OPTIONS</option>
          <option>HEAD</option>
        </select>
      </label>
      <label for="status-filter">Status
        <select id="status-filter">
          <option value="">All</option>
          <option value="2">2xx</option>
          <option value="3">3xx</option>
          <option value="4">4xx</option>
          <option value="5">5xx</option>
        </select>
      </label>
      <button type="button" id="clear" title="Clear list (c)">Clear list</button>
    </div>
  </header>
  <main>
    <div class="list-pane">
      <ul id="list"><li class="empty">No requests yet. Traffic through the tunnel will show up here.</li></ul>
      <div class="hint">j/k or ↑↓ · Enter · c clear list · 1–3 tabs</div>
    </div>
    <section id="detail"><p class="detail-empty">Select a request to inspect headers and bodies.</p></section>
  </main>
<script>
const events = [];
let selected = -1;
let activeTab = "overview";
let pendingSelectId = null;
let pendingSelectReplay = null;
let replayBusy = false;
const publicBaseUrl = ${publicUrlJson};
const hopByHopHeaders = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailers", "transfer-encoding", "upgrade", "content-length",
  "host", "accept-encoding", "x-beam-replay"
]);
const list = document.getElementById("list");
const detail = document.getElementById("detail");
const statusEl = document.getElementById("status");
const filterEl = document.getElementById("filter");
const methodFilter = document.getElementById("method-filter");
const statusFilter = document.getElementById("status-filter");

function statusClass(s) {
  if (s >= 500) return "s5xx";
  if (s >= 400) return "s4xx";
  if (s >= 300) return "s3xx";
  return "s2xx";
}

function methodClass(m) {
  switch (String(m || "").toUpperCase()) {
    case "GET": return "m-get";
    case "POST": return "m-post";
    case "PUT": return "m-put";
    case "PATCH": return "m-patch";
    case "DELETE": return "m-delete";
    default: return "m-other";
  }
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function prettyBody(raw) {
  if (raw == null || raw === "") return null;
  const t = String(raw).trim();
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try { return JSON.stringify(JSON.parse(t), null, 2); } catch {}
  }
  return String(raw);
}

function hasActiveFilters() {
  return Boolean(
    filterEl.value.trim() ||
    methodFilter.value ||
    statusFilter.value
  );
}

function clearFilters() {
  filterEl.value = "";
  methodFilter.value = "";
  statusFilter.value = "";
  renderList();
}

function filteredIndices() {
  const q = filterEl.value.trim().toLowerCase();
  const method = methodFilter.value;
  const statusBand = statusFilter.value;
  const out = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (method && e.method !== method) continue;
    if (statusBand && String(Math.floor(Number(e.status) / 100)) !== statusBand) continue;
    if (q && !String(e.path).toLowerCase().includes(q)) continue;
    out.push(i);
  }
  return out;
}

function selectIndex(i) {
  if (i < 0 || i >= events.length) return;
  selected = i;
  renderList();
  showDetail();
}

function clearList() {
  events.length = 0;
  selected = -1;
  renderList();
  detail.innerHTML = '<p class="detail-empty">Select a request to inspect headers and bodies.</p>';
}

function renderList() {
  const idxs = filteredIndices();
  if (!events.length) {
    list.innerHTML = '<li class="empty">No requests yet. Traffic through the tunnel will show up here.</li>';
    return;
  }
  if (!idxs.length) {
    list.innerHTML = hasActiveFilters()
      ? '<li class="empty">No matching requests.<div class="empty-actions"><button type="button" class="copy" id="clear-filters">Clear filters</button></div></li>'
      : '<li class="empty">No matching requests.</li>';
    const btn = document.getElementById("clear-filters");
    if (btn) btn.addEventListener("click", clearFilters);
    return;
  }
  list.innerHTML = idxs.map((i) => {
    const e = events[i];
    const active = i === selected ? " active" : "";
    const replayBadge = e.replay
      ? \`<span class="badge-replay">replay</span>\`
      : "";
    return \`<li data-i="\${i}" class="\${active.trim()}">
      <button type="button" class="row-btn">
        <div class="row-top"><span class="method \${methodClass(e.method)}">\${escapeHtml(e.method)}</span><span class="path">\${escapeHtml(e.path)}</span>\${replayBadge}</div>
        <div class="meta"><span class="badge \${statusClass(e.status)}">\${e.status}</span> · \${e.durationMs} ms · \${new Date(e.at).toLocaleTimeString()}</div>
      </button>
    </li>\`;
  }).join("");
  list.querySelectorAll("li[data-i] .row-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const li = btn.closest("li[data-i]");
      if (li) selectIndex(Number(li.dataset.i));
    });
  });
}

function headersGrid(headers) {
  if (!headers || typeof headers !== "object") {
    return '<p class="muted">No headers.</p>';
  }
  const entries = Object.entries(headers);
  if (!entries.length) return '<p class="muted">No headers.</p>';
  return \`<div class="headers">\${entries.map(([k, v]) =>
    \`<div class="hk">\${escapeHtml(k)}</div><div class="hv">\${escapeHtml(String(v))}</div>\`
  ).join("")}</div>\`;
}

function bodyBlock(label, raw) {
  const pretty = prettyBody(raw);
  if (pretty == null) {
    return \`<div class="section-head"><h3>\${label}</h3></div><p class="muted">Empty</p>\`;
  }
  const id = "body-" + label.replace(/\\s+/g, "-").toLowerCase();
  return \`<div class="section-head"><h3>\${label}</h3>
    <button type="button" class="copy" data-copy-target="\${id}">Copy body</button></div>
    <pre id="\${id}">\${escapeHtml(pretty)}</pre>\`;
}

function showDetail() {
  const e = events[selected];
  if (!e) {
    detail.innerHTML = '<p class="detail-empty">Select a request to inspect headers and bodies.</p>';
    return;
  }
  const pathEsc = escapeHtml(e.path);
  const canReplay = e.replayable !== false;
  const replayTitle = canReplay
    ? "Resend this request"
    : escapeHtml(e.replayDisabledReason || "not replayable");
  const replayDisabled = !canReplay || replayBusy ? " disabled" : "";
  const replayBadge = e.replay
    ? \` <span class="badge-replay">replay</span>\`
    : "";
  detail.innerHTML = \`
    <div class="detail-head">
      <h2 class="detail-title"><span class="method \${methodClass(e.method)}">\${escapeHtml(e.method)}</span> \${pathEsc}\${replayBadge}</h2>
      <div class="detail-actions">
        <button type="button" class="copy" id="copy-path">Copy path</button>
        <button type="button" class="copy" id="copy-curl" title="Copy as cURL (public URL)">Copy as cURL</button>
        <button type="button" class="copy" id="replay-local" title="\${replayTitle}"\${replayDisabled}>Replay local</button>
        <button type="button" class="copy" id="replay-public" title="\${replayTitle}"\${replayDisabled}>Replay public</button>
      </div>
    </div>
    <div class="tabs" role="tablist">
      <button type="button" class="tab" role="tab" data-tab="overview" aria-selected="\${activeTab === "overview"}">Overview</button>
      <button type="button" class="tab" role="tab" data-tab="headers" aria-selected="\${activeTab === "headers"}">Headers</button>
      <button type="button" class="tab" role="tab" data-tab="body" aria-selected="\${activeTab === "body"}">Body</button>
    </div>
    <div class="panel" id="tab-panel"></div>\`;

  detail.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      showDetail();
    });
  });

  const panel = document.getElementById("tab-panel");
  if (activeTab === "overview") {
    const replayRow = e.replay
      ? \`<dt>Replay</dt><dd>\${escapeHtml(e.replay)}</dd>\`
      : "";
    panel.innerHTML = \`<dl class="kv">
      <dt>Method</dt><dd class="\${methodClass(e.method)}">\${escapeHtml(e.method)}</dd>
      <dt>Path</dt><dd>\${pathEsc}</dd>
      <dt>Status</dt><dd class="\${statusClass(e.status)}">\${e.status}</dd>
      <dt>Duration</dt><dd>\${e.durationMs} ms</dd>
      <dt>Time</dt><dd>\${new Date(e.at).toISOString()}</dd>
      \${replayRow}
    </dl>\`;
  } else if (activeTab === "headers") {
    panel.innerHTML = \`
      <div class="section-head"><h3>Request headers</h3></div>
      \${headersGrid(e.requestHeaders)}
      <div class="section-head"><h3>Response headers</h3></div>
      \${headersGrid(e.responseHeaders)}\`;
  } else {
    panel.innerHTML =
      bodyBlock("Request body", e.requestBodyPreview) +
      bodyBlock("Response body", e.responseBodyPreview);
  }

  const copyPathBtn = document.getElementById("copy-path");
  if (copyPathBtn) {
    copyPathBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(e.path);
        copyPathBtn.textContent = "Copied";
        setTimeout(() => { copyPathBtn.textContent = "Copy path"; }, 900);
      } catch {}
    });
  }
  const copyCurlBtn = document.getElementById("copy-curl");
  if (copyCurlBtn) {
    copyCurlBtn.addEventListener("click", () => { void copyAsCurl(e, copyCurlBtn); });
  }
  const replayLocalBtn = document.getElementById("replay-local");
  const replayPublicBtn = document.getElementById("replay-public");
  if (replayLocalBtn) {
    replayLocalBtn.addEventListener("click", () => { void runReplay("local"); });
  }
  if (replayPublicBtn) {
    replayPublicBtn.addEventListener("click", () => { void runReplay("public"); });
  }
  detail.querySelectorAll("[data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const el = document.getElementById(btn.getAttribute("data-copy-target"));
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.textContent || "");
        const prev = btn.textContent;
        btn.textContent = "Copied";
        setTimeout(() => { btn.textContent = prev; }, 900);
      } catch {}
    });
  });
}

function shellQuote(s) {
  return "'" + String(s).replaceAll("'", "'\\\\''") + "'";
}

function buildCurl(e, bodyText) {
  const base = publicBaseUrl || "";
  const url = base ? base + e.path : e.path;
  const lines = ["curl -X " + shellQuote(e.method) + " " + shellQuote(url)];
  const headers = e.requestHeaders || {};
  for (const [k, v] of Object.entries(headers)) {
    if (hopByHopHeaders.has(String(k).toLowerCase())) continue;
    lines.push("  -H " + shellQuote(k + ": " + v));
  }
  if (bodyText != null && bodyText !== "" && e.method !== "GET" && e.method !== "HEAD") {
    lines.push("  --data-raw " + shellQuote(bodyText));
  }
  return lines.join(String.fromCharCode(32, 92, 10));
}

async function copyAsCurl(e, btn) {
  let bodyText = e.requestBodyPreview || null;
  if (bodyText && String(bodyText).includes("… truncated")) {
    bodyText = String(bodyText).replace(/\\n?… truncated.*$/, "");
  }
  try {
    const res = await fetch("/body/" + encodeURIComponent(e.requestId));
    if (res.ok) {
      const raw = await res.text();
      if (raw) bodyText = raw;
    }
  } catch {}
  const curl = buildCurl(e, bodyText);
  try {
    await navigator.clipboard.writeText(curl);
    const prev = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = prev; }, 900);
  } catch {}
}

async function runReplay(target) {
  const e = events[selected];
  if (!e || e.replayable === false || replayBusy) return;
  replayBusy = true;
  // public replay event may arrive before /replay returns
  if (target === "public") pendingSelectReplay = "public";
  else pendingSelectReplay = null;
  pendingSelectId = null;
  showDetail();
  try {
    const res = await fetch("/replay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: e.requestId, target }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      pendingSelectId = null;
      pendingSelectReplay = null;
      const msg = data.error || ("replay failed (" + res.status + ")");
      statusEl.textContent = msg;
      statusEl.classList.remove("live");
      setTimeout(() => {
        if (statusEl.textContent === msg) {
          statusEl.textContent = "live";
          statusEl.classList.add("live");
        }
      }, 2500);
      return;
    }
    if (data.requestId) {
      pendingSelectReplay = null;
      const idx = events.findIndex((ev) => ev.requestId === data.requestId);
      if (idx >= 0) {
        selectIndex(idx);
        pendingSelectId = null;
      } else {
        pendingSelectId = data.requestId;
      }
    } else if (target === "public") {
      const idx = events.findIndex((ev) => ev.replay === "public");
      if (idx >= 0) {
        selectIndex(idx);
        pendingSelectReplay = null;
      }
    }
  } catch (err) {
    pendingSelectId = null;
    pendingSelectReplay = null;
    statusEl.textContent = "replay failed";
    statusEl.classList.remove("live");
  } finally {
    replayBusy = false;
    if (selected >= 0) showDetail();
  }
}

function moveSelection(delta) {
  const idxs = filteredIndices();
  if (!idxs.length) return;
  let pos = idxs.indexOf(selected);
  if (pos === -1) pos = delta > 0 ? -1 : 0;
  else pos += delta;
  pos = Math.max(0, Math.min(idxs.length - 1, pos));
  selectIndex(idxs[pos]);
  const li = list.querySelector('li[data-i="' + idxs[pos] + '"]');
  if (li) li.scrollIntoView({ block: "nearest" });
}

filterEl.addEventListener("input", () => renderList());
methodFilter.addEventListener("change", () => renderList());
statusFilter.addEventListener("change", () => renderList());
document.getElementById("clear").addEventListener("click", clearList);

document.addEventListener("keydown", (ev) => {
  const tag = (ev.target && ev.target.tagName) || "";
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
    if (ev.key === "Escape") ev.target.blur();
    return;
  }
  if (ev.key === "j" || ev.key === "ArrowDown") {
    ev.preventDefault();
    moveSelection(1);
  } else if (ev.key === "k" || ev.key === "ArrowUp") {
    ev.preventDefault();
    moveSelection(-1);
  } else if (ev.key === "Enter") {
    if (selected >= 0) showDetail();
  } else if (ev.key === "c" || ev.key === "C") {
    clearList();
  } else if (ev.key === "1") {
    activeTab = "overview";
    if (selected >= 0) showDetail();
  } else if (ev.key === "2") {
    activeTab = "headers";
    if (selected >= 0) showDetail();
  } else if (ev.key === "3") {
    activeTab = "body";
    if (selected >= 0) showDetail();
  }
});

function connect() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const url = proto + "//" + location.host + "${inspectWsPath}";
  const ws = new WebSocket(url);
  ws.addEventListener("open", () => {
    statusEl.textContent = "live";
    statusEl.classList.add("live");
  });
  ws.addEventListener("close", () => {
    statusEl.textContent = "reconnecting…";
    statusEl.classList.remove("live");
    setTimeout(connect, 1500);
  });
  ws.addEventListener("message", (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "inspect") {
        events.unshift(msg);
        if (events.length > 200) events.pop();
        if (pendingSelectId && msg.requestId === pendingSelectId) {
          selected = 0;
          pendingSelectId = null;
          pendingSelectReplay = null;
        } else if (pendingSelectReplay && msg.replay === pendingSelectReplay) {
          selected = 0;
          pendingSelectReplay = null;
          pendingSelectId = null;
        } else if (selected >= 0) {
          selected += 1;
        }
        if (selected >= events.length) selected = -1;
        renderList();
        if (selected >= 0) showDetail();
      }
    } catch {}
  });
}
connect();
</script>
</body>
</html>`;
}
