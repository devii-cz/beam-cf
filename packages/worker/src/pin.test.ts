import { describe, expect, test } from "bun:test";
import {
  hasValidPinSession,
  pinGateHtml,
  pinRedirectSetCookie,
  newPinSessionId,
} from "./pin";

describe("pinGateHtml", () => {
  test("renders a masked password field without revealing PIN length", () => {
    const html = pinGateHtml();
    expect(html).toContain('type="password"');
    expect(html).toContain('name="pin"');
    expect(html).toContain('maxlength="8"');
    expect(html).not.toContain('class="digit"');
    expect(html).not.toContain("-digit code");
    expect(html).toContain("Enter the code to continue.");
  });

  test("shows error alert and shake on incorrect PIN", () => {
    const html = pinGateHtml("Incorrect PIN");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Incorrect PIN");
    expect(html).toContain('class="shake"');
  });

  test("uses red accent and clip overflow", () => {
    const html = pinGateHtml();
    expect(html).toContain("--accent: #8f2f38");
    expect(html).toContain("overflow: clip");
  });
});

describe("pin session cookie", () => {
  test("accepts matching session id cookie", () => {
    const id = newPinSessionId();
    expect(
      hasValidPinSession(`beam_pin=${encodeURIComponent(id)}`, "1234", id),
    ).toBe(true);
  });

  test("rejects stale cookie after session rotation", () => {
    expect(
      hasValidPinSession("beam_pin=old-session-id", "1234", "new-session-id"),
    ).toBe(false);
  });

  test("rejects when unlock session is missing", () => {
    expect(hasValidPinSession("beam_pin=anything", "1234", null)).toBe(false);
  });

  test("allows traffic when PIN is disabled", () => {
    expect(hasValidPinSession(null, null, null)).toBe(true);
  });

  test("sets SameSite=Lax cookie on a 200 bounce page", () => {
    const id = newPinSessionId();
    const res = pinRedirectSetCookie(id, "https://t.example/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("beam_pin=");
    expect(cookie).toContain(id);
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
  });
});
