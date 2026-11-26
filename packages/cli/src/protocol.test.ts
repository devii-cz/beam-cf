import { describe, expect, test } from "bun:test";
import {
  beamAuthProtocol,
  classifyDisconnect,
  decodeBinaryFrame,
  encodeBinaryFrame,
  FRAME_REQUEST_BODY,
  FRAME_RESPONSE_BODY,
} from "@devii-cz/beam-protocol";
import { buildWsConnect } from "./tunnel";
import type { BeamConfig } from "./config";

describe("protocol frames (cli)", () => {
  test("round-trips request body", () => {
    const id = crypto.randomUUID();
    const body = new TextEncoder().encode("hello beam");
    const frame = encodeBinaryFrame(FRAME_REQUEST_BODY, id, body);
    const decoded = decodeBinaryFrame(frame);
    expect(decoded.frameType).toBe(FRAME_REQUEST_BODY);
    expect(decoded.id).toBe(id);
    expect(decoded.final).toBe(true);
    expect(new TextDecoder().decode(decoded.body)).toBe("hello beam");
  });

  test("round-trips empty response body", () => {
    const id = crypto.randomUUID();
    const frame = encodeBinaryFrame(FRAME_RESPONSE_BODY, id, new Uint8Array());
    const decoded = decodeBinaryFrame(frame);
    expect(decoded.frameType).toBe(FRAME_RESPONSE_BODY);
    expect(decoded.id).toBe(id);
    expect(decoded.body.byteLength).toBe(0);
  });
});

describe("buildWsConnect", () => {
  const config: BeamConfig = {
    version: 1,
    mode: "quick",
    tunnel: {
      baseUrl: "https://beam-tunnel-edge.example.workers.dev",
      wsUrl: "wss://beam-tunnel-edge.example.workers.dev/_connect",
      authToken: "beam_sec_test",
      prefix: "t",
    },
    cloudflare: {
      accountId: "acc",
      workerName: "beam-tunnel-edge",
    },
    defaults: { port: 5173, pin: false, qr: true },
  };

  test("uses Sec-WebSocket-Protocol and tunnel query without token", () => {
    const { wsUrl, protocols } = buildWsConnect(
      config,
      "default",
      "beam_sec_test",
    );
    const u = new URL(wsUrl);
    expect(u.pathname).toBe("/_connect");
    expect(u.searchParams.get("tunnel")).toBe("default");
    expect(u.searchParams.get("token")).toBeNull();
    expect(protocols).toEqual([beamAuthProtocol("beam_sec_test")]);
  });

  test("custom subdomain host", () => {
    const custom: BeamConfig = {
      ...config,
      mode: "custom",
      tunnel: { ...config.tunnel, baseUrl: "https://t.example.com" },
    };
    const { wsUrl } = buildWsConnect(custom, "eshop", "tok");
    const u = new URL(wsUrl);
    expect(u.hostname).toBe("eshop.t.example.com");
    expect(u.searchParams.get("tunnel")).toBe("eshop");
  });
});

describe("classifyDisconnect (cli)", () => {
  test("fail-fast permanent errors", () => {
    expect(classifyDisconnect("protocol mismatch: edge v2")).toBe("permanent");
    expect(classifyDisconnect("socket closed")).toBe("transient");
  });
});
