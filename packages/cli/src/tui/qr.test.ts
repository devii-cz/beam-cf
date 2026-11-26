import { describe, expect, test } from "bun:test";
import { generateQrAscii, qrLines } from "./qr";

describe("qr", () => {
  test("generates compact half-block ascii", () => {
    const ascii = generateQrAscii("https://dev.t.example.com");
    expect(ascii.length).toBeGreaterThan(20);
    expect(/[▄▀█]/.test(ascii)).toBe(true);
  });

  test("qrLines returns equal-width rows", () => {
    const lines = qrLines("https://dev.t.example.com?pin=1234");
    expect(lines.length).toBeGreaterThan(5);
    const w = lines[0]!.length;
    expect(lines.every((l) => l.length === w)).toBe(true);
  });
});
