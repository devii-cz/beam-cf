import { describe, expect, test } from "bun:test";
import { INSPECT_REPLAY_BODY_BYTES } from "@devii-cz/beam-protocol";
import { startInspectServer } from "./inspect-server";

function baseEvent(overrides: Record<string, unknown> = {}) {
  return {
    type: "inspect" as const,
    requestId: "test-id",
    method: "GET",
    path: "/hello",
    status: 200,
    durationMs: 12,
    requestHeaders: { accept: "*/*" },
    responseHeaders: { "content-type": "text/plain" },
    requestBodyPreview: null,
    responseBodyPreview: "ok",
    at: Date.now(),
    replayable: true,
    ...overrides,
  };
}

describe("startInspectServer", () => {
  test("serves HTML and pushes inspect events over WS", async () => {
    const server = await startInspectServer();
    try {
      const page = await fetch(server.url + "/");
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain("beam inspector");
      expect(html).toContain("/ws");
      expect(html).toContain("Replay local");
      expect(html).toContain("Replay public");

      const received: unknown[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
        const timer = setTimeout(() => reject(new Error("ws timeout")), 5000);
        ws.addEventListener("open", () => {
          server.publish(baseEvent());
        });
        ws.addEventListener("message", (ev) => {
          received.push(JSON.parse(String(ev.data)));
          clearTimeout(timer);
          ws.close();
          resolve();
        });
        ws.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("ws error"));
        });
      });

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        type: "inspect",
        method: "GET",
        path: "/hello",
        status: 200,
        replayable: true,
      });
    } finally {
      await server.close();
    }
  });

  test("marks body over replay cap as not replayable", async () => {
    const server = await startInspectServer();
    try {
      const big = new Uint8Array(INSPECT_REPLAY_BODY_BYTES + 1);
      server.publish(
        baseEvent({
          requestId: "big-body",
          method: "POST",
          path: "/upload",
          requestBodyPreview: "<truncated>",
        }),
        { requestBody: big },
      );

      const res = await fetch(server.url + "/replay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: "big-body", target: "local" }),
      });
      expect(res.status).toBe(409);
      const data = (await res.json()) as { ok: boolean; error: string };
      expect(data.ok).toBe(false);
      expect(data.error).toContain("body too large");
    } finally {
      await server.close();
    }
  });

  test("POST /replay local invokes handler with stored body", async () => {
    const server = await startInspectServer();
    try {
      const body = new TextEncoder().encode('{"a":1}');
      server.publish(
        baseEvent({
          requestId: "post-1",
          method: "POST",
          path: "/api",
          requestHeaders: { "content-type": "application/json" },
          requestBodyPreview: '{"a":1}',
        }),
        { requestBody: body },
      );

      let called: unknown = null;
      server.setReplayHandler(async (req) => {
        called = req;
        return { status: 201, requestId: "replayed-1" };
      });

      const res = await fetch(server.url + "/replay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: "post-1", target: "local" }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        ok: boolean;
        status: number;
        requestId: string;
      };
      expect(data).toEqual({ ok: true, status: 201, requestId: "replayed-1" });
      expect(called).toMatchObject({
        requestId: "post-1",
        target: "local",
        method: "POST",
        path: "/api",
      });
      expect(
        new TextDecoder().decode((called as { body: Uint8Array }).body),
      ).toBe('{"a":1}');
    } finally {
      await server.close();
    }
  });

  test("POST /replay returns 404 for unknown id", async () => {
    const server = await startInspectServer();
    try {
      const res = await fetch(server.url + "/replay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: "missing", target: "local" }),
      });
      expect(res.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  test("embeds publicUrl and serves stored body for cURL", async () => {
    const server = await startInspectServer({
      publicUrl: "https://dev.t.example.com",
    });
    try {
      const page = await fetch(server.url + "/");
      const html = await page.text();
      expect(html).toContain("Copy as cURL");
      expect(html).toContain("https://dev.t.example.com");

      const body = new TextEncoder().encode('{"x":1}');
      server.publish(
        baseEvent({
          requestId: "curl-1",
          method: "POST",
          path: "/api",
          requestBodyPreview: '{"x":1}',
        }),
        { requestBody: body },
      );
      const res = await fetch(server.url + "/body/curl-1");
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('{"x":1}');
    } finally {
      await server.close();
    }
  });
});
