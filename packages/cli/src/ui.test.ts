import { describe, expect, test } from "bun:test";
import {
  createAnsi,
  formatHttpLog,
  formatRow,
  humanDisconnect,
  StatusLine,
  type UiStream,
} from "./ui";

function mockStream(): UiStream & { chunks: string[] } {
  const chunks: string[] = [];
  return {
    chunks,
    isTTY: false,
    write(chunk: string | Uint8Array) {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      return true;
    },
  };
}

describe("formatRow", () => {
  test("pads label", () => {
    expect(formatRow("beam", "https://x", 7)).toBe("  beam    →  https://x");
  });
});

describe("formatHttpLog", () => {
  test("formats method path status", () => {
    expect(formatHttpLog("GET", "/api", 200)).toBe("  GET    /api  → 200");
  });
  test("includes note", () => {
    expect(formatHttpLog("GET", "/sse", 200, "stream")).toBe(
      "  GET    /sse  → 200 (stream)",
    );
  });
});

describe("humanDisconnect", () => {
  test("maps known reasons", () => {
    expect(humanDisconnect("socket closed")).toBe("edge closed connection");
    expect(humanDisconnect("protocol_mismatch")).toContain("beam update");
    expect(humanDisconnect("exclusive")).toContain("locked");
  });
});

describe("createAnsi", () => {
  test("passthrough when disabled", () => {
    const a = createAnsi(false);
    expect(a.green("ok")).toBe("ok");
  });
  test("wraps when enabled", () => {
    const a = createAnsi(true);
    expect(a.green("ok")).toContain("ok");
    expect(a.green("ok")).toContain("\x1b[");
  });
});

describe("StatusLine", () => {
  test("log writes message on non-TTY", () => {
    const out = mockStream();
    const err = mockStream();
    const ui = new StatusLine({
      out,
      err,
      interactive: false,
      color: false,
    });
    ui.log("hello");
    expect(out.chunks.join("")).toBe("hello\n");
  });

  test("set writes status once on non-TTY", () => {
    const out = mockStream();
    const ui = new StatusLine({
      out,
      err: mockStream(),
      interactive: false,
      color: false,
    });
    ui.set("reconnecting… · attempt 1");
    ui.log("GET / → 200");
    const text = out.chunks.join("");
    expect(text).toContain("reconnecting… · attempt 1\n");
    expect(text).toContain("GET / → 200\n");
    expect(text.match(/reconnecting/g)?.length).toBe(1);
  });

  test("interactive hide/show around log", () => {
    const out = mockStream();
    out.isTTY = true;
    const ui = new StatusLine({
      out,
      err: mockStream(),
      interactive: true,
      color: false,
    });
    ui.set("● live");
    ui.log("  GET / → 200");
    const text = out.chunks.join("");
    expect(text).toContain("● live");
    expect(text).toContain("  GET / → 200\n");
  });
});
