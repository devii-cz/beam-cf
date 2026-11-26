import { describe, expect, test } from "bun:test";
import {
  beamAuthProtocol,
  classifyDisconnect,
  decodeBinaryFrame,
  encodeBinaryFrame,
  FRAME_REQUEST_BODY,
  FRAME_RESPONSE_BODY,
  FRAME_WS_DATA,
  isStreamingContentType,
  previewBody,
  PROTOCOL_VERSION,
  tokenFromProtocols,
} from "./index";

describe("protocol v2 frames", () => {
  test("round-trips request body with final flag", () => {
    const id = crypto.randomUUID();
    const body = new TextEncoder().encode("hello beam");
    const frame = encodeBinaryFrame(FRAME_REQUEST_BODY, id, body, true);
    const decoded = decodeBinaryFrame(frame);
    expect(decoded.frameType).toBe(FRAME_REQUEST_BODY);
    expect(decoded.id).toBe(id);
    expect(decoded.final).toBe(true);
    expect(new TextDecoder().decode(decoded.body)).toBe("hello beam");
  });

  test("round-trips non-final response chunk", () => {
    const id = crypto.randomUUID();
    const frame = encodeBinaryFrame(
      FRAME_RESPONSE_BODY,
      id,
      new Uint8Array([1, 2, 3]),
      false,
    );
    const decoded = decodeBinaryFrame(frame);
    expect(decoded.final).toBe(false);
    expect([...decoded.body]).toEqual([1, 2, 3]);
  });

  test("round-trips ws data frame", () => {
    const id = crypto.randomUUID();
    const frame = encodeBinaryFrame(
      FRAME_WS_DATA,
      id,
      new TextEncoder().encode("{}"),
      true,
    );
    const decoded = decodeBinaryFrame(frame);
    expect(decoded.frameType).toBe(FRAME_WS_DATA);
    expect(decoded.id).toBe(id);
  });

  test("rejects short frames", () => {
    expect(() => decodeBinaryFrame(new Uint8Array([1, 0]).buffer)).toThrow();
  });
});

describe("auth helpers", () => {
  test("beam auth protocol round-trip", () => {
    const token = "beam_sec_abc";
    expect(beamAuthProtocol(token)).toBe("beam.beam_sec_abc");
    expect(tokenFromProtocols("beam.beam_sec_abc")).toBe(token);
    expect(tokenFromProtocols("other, beam.tok")).toBe("tok");
    expect(tokenFromProtocols(null)).toBeNull();
  });
});

describe("classifyDisconnect", () => {
  test("permanent vs transient", () => {
    expect(classifyDisconnect("exclusive")).toBe("permanent");
    expect(classifyDisconnect("replaced")).toBe("permanent");
    expect(classifyDisconnect("protocol_mismatch")).toBe("permanent");
    expect(classifyDisconnect("unauthorized")).toBe("permanent");
    expect(classifyDisconnect("socket closed")).toBe("transient");
    expect(classifyDisconnect("network error")).toBe("transient");
  });
});

describe("previewBody", () => {
  test("previews json", () => {
    const body = new TextEncoder().encode('{"a":1}');
    expect(previewBody(body, "application/json")).toBe('{"a":1}');
  });

  test("marks binary", () => {
    const body = new Uint8Array([0, 1, 2]);
    expect(previewBody(body, "application/octet-stream")).toContain("binary");
  });
});

describe("isStreamingContentType", () => {
  test("detects SSE and ndjson", () => {
    expect(isStreamingContentType("text/event-stream")).toBe(true);
    expect(isStreamingContentType("text/event-stream; charset=utf-8")).toBe(
      true,
    );
    expect(isStreamingContentType("application/x-ndjson")).toBe(true);
    expect(isStreamingContentType("application/json")).toBe(false);
    expect(isStreamingContentType("text/html")).toBe(false);
  });
});

describe("version", () => {
  test("is v2", () => {
    expect(PROTOCOL_VERSION).toBe(2);
  });
});
