export { inspectorHtml } from "./inspector-html";


export const PROTOCOL_VERSION = 2;
export const HEARTBEAT_MS = 25_000;
export const REQUEST_ID_BYTES = 36;
export const MAX_BODY_BYTES = 32 * 1024 * 1024;
export const BODY_CHUNK_BYTES = 256 * 1024;
export const MAX_WS_CHANNELS = 16;
export const REQUEST_TIMEOUT_MS = 100_000;
export const STREAM_IDLE_TIMEOUT_MS = 120_000;
export const STREAM_MAX_MS = 30 * 60_000;
export const INSPECT_BODY_PREVIEW_BYTES = 64 * 1024;
export const INSPECT_REPLAY_BODY_BYTES = 1 * 1024 * 1024;
export const BEAM_REPLAY_HEADER = "x-beam-replay";

export type FrameType = 1 | 2 | 3;
export const FRAME_REQUEST_BODY: FrameType = 1;
export const FRAME_RESPONSE_BODY: FrameType = 2;
export const FRAME_WS_DATA: FrameType = 3;

export const FRAME_FLAG_FINAL = 1;

export type HelloMessage = {
  type: "hello";
  v: number;
  subdomain: string;
  exclusive?: boolean;
  pin?: string | null;
  bootId?: string;
};

export type HelloOkMessage = {
  type: "hello_ok";
  publicUrl: string;
};

export type HelloRejectMessage = {
  type: "hello_reject";
  reason: string;
};

export type ReplacedMessage = {
  type: "replaced";
  reason: string;
};

export type PeerRejectedMessage = {
  type: "peer_rejected";
  reason: "exclusive";
  at: number;
};

export type PingMessage = { type: "ping" };
export type PongMessage = { type: "pong" };

export type RequestMetaMessage = {
  type: "request_meta";
  requestId: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  hasBody: boolean;
};

export type ResponseMetaMessage = {
  type: "response_meta";
  requestId: string;
  status: number;
  headers: Record<string, string>;
  hasBody: boolean;
  stream?: boolean;
};

export type WsOpenMessage = {
  type: "ws_open";
  channelId: string;
  path: string;
  headers: Record<string, string>;
  protocols?: string[];
};

export type WsOpenOkMessage = {
  type: "ws_open_ok";
  channelId: string;
  protocol?: string;
};

export type WsOpenRejectMessage = {
  type: "ws_open_reject";
  channelId: string;
  reason: string;
  status?: number;
};

export type WsCloseMessage = {
  type: "ws_close";
  channelId: string;
  code?: number;
  reason?: string;
};

export type WsErrorMessage = {
  type: "ws_error";
  channelId: string;
  message: string;
};

export type InspectEventMessage = {
  type: "inspect";
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  requestBodyPreview?: string | null;
  responseBodyPreview?: string | null;
  at: number;
  replay?: "local" | "public";
  replayable: boolean;
  replayDisabledReason?: string;
};

export type ControlMessage =
  | HelloMessage
  | HelloOkMessage
  | HelloRejectMessage
  | ReplacedMessage
  | PeerRejectedMessage
  | PingMessage
  | PongMessage
  | RequestMetaMessage
  | ResponseMetaMessage
  | WsOpenMessage
  | WsOpenOkMessage
  | WsOpenRejectMessage
  | WsCloseMessage
  | WsErrorMessage;

export function encodeBinaryFrame(
  frameType: FrameType,
  id: string,
  body: ArrayBuffer | Uint8Array,
  final = true,
): ArrayBuffer {
  const padded = id.padEnd(REQUEST_ID_BYTES, " ").slice(0, REQUEST_ID_BYTES);
  const payload = body instanceof Uint8Array ? body : new Uint8Array(body);
  const out = new Uint8Array(2 + REQUEST_ID_BYTES + payload.byteLength);
  out[0] = frameType;
  out[1] = final ? FRAME_FLAG_FINAL : 0;
  for (let i = 0; i < REQUEST_ID_BYTES; i++) {
    out[2 + i] = padded.charCodeAt(i);
  }
  out.set(payload, 2 + REQUEST_ID_BYTES);
  return out.buffer;
}

export function decodeBinaryFrame(data: ArrayBuffer | ArrayBufferView): {
  frameType: FrameType;
  id: string;
  body: Uint8Array;
  final: boolean;
} {
  const view =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < 2 + REQUEST_ID_BYTES) {
    throw new Error("binary frame too short");
  }
  const frameType = view[0] as FrameType;
  const flags = view[1]!;
  const idBytes = view.subarray(2, 2 + REQUEST_ID_BYTES);
  const id = String.fromCharCode(...idBytes).trim();
  const body = view.subarray(2 + REQUEST_ID_BYTES);
  return {
    frameType,
    id,
    body,
    final: (flags & FRAME_FLAG_FINAL) !== 0,
  };
}

export function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value: string, key: string) => {
    out[key] = value;
  });
  return out;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aa = enc.encode(a);
  const bb = enc.encode(b);
  if (aa.byteLength !== bb.byteLength) {
    let diff = aa.byteLength ^ bb.byteLength;
    const len = Math.max(aa.byteLength, bb.byteLength);
    for (let i = 0; i < len; i++) {
      diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
    }
    return diff === 0 && false;
  }
  let diff = 0;
  for (let i = 0; i < aa.byteLength; i++) {
    diff |= aa[i]! ^ bb[i]!;
  }
  return diff === 0;
}

export function beamAuthProtocol(token: string): string {
  return `beam.${token}`;
}

export function tokenFromProtocols(
  protocols: string | null | undefined,
): string | null {
  if (!protocols) return null;
  for (const part of protocols.split(",")) {
    const p = part.trim();
    if (p.startsWith("beam.")) return p.slice("beam.".length);
  }
  return null;
}

export function isStreamingContentType(
  contentType: string | null | undefined,
): boolean {
  const c = (contentType ?? "").toLowerCase();
  return (
    c.includes("text/event-stream") ||
    c.includes("application/stream+json") ||
    c.includes("application/x-ndjson") ||
    c.includes("application/json-seq")
  );
}

export function previewBody(
  body: Uint8Array,
  contentType: string | undefined,
  maxBytes = INSPECT_BODY_PREVIEW_BYTES,
): string | null {
  if (!body.byteLength) return null;
  const ct = (contentType ?? "").toLowerCase();
  const textual =
    ct.startsWith("text/") ||
    ct.includes("json") ||
    ct.includes("javascript") ||
    ct.includes("xml") ||
    ct.includes("urlencoded") ||
    ct.includes("graphql") ||
    ct === "";
  if (!textual) {
    return `<binary ${body.byteLength} bytes>`;
  }
  const slice = body.subarray(0, Math.min(body.byteLength, maxBytes));
  let text = new TextDecoder("utf-8").decode(slice);
  if (body.byteLength > maxBytes) {
    text += `\n… truncated (${body.byteLength} bytes total)`;
  }
  return text;
}

export function classifyDisconnect(
  message: string,
): "permanent" | "transient" {
  const m = message.toLowerCase();
  if (
    m.includes("exclusive") ||
    m.includes("replaced") ||
    m.includes("unauthorized") ||
    m.includes("protocol") ||
    m.includes("hello_reject") ||
    m === "exclusive" ||
    m === "replaced" ||
    m === "unauthorized" ||
    m === "protocol_mismatch"
  ) {
    return "permanent";
  }
  return "transient";
}

export async function* chunkBytes(
  data: Uint8Array,
  chunkSize = BODY_CHUNK_BYTES,
): AsyncGenerator<{ chunk: Uint8Array; final: boolean }> {
  if (data.byteLength === 0) {
    yield { chunk: data, final: true };
    return;
  }
  for (let offset = 0; offset < data.byteLength; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, data.byteLength);
    yield {
      chunk: data.subarray(offset, end),
      final: end >= data.byteLength,
    };
  }
}
