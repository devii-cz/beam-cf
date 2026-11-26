import { describe, expect, test } from "bun:test";
import {
  injectPinGuardIntoHtml,
  PIN_REQUIRED_HEADER,
  pinChallengeResponse,
  pinGateResponse,
  pinGuardScriptTag,
  wantsPinHtml,
} from "./pin";

describe("wantsPinHtml", () => {
  test("navigations want HTML", () => {
    expect(
      wantsPinHtml(
        new Request("https://t.example/", {
          headers: {
            accept: "text/html",
            "sec-fetch-mode": "navigate",
            "sec-fetch-dest": "document",
          },
        }),
      ),
    ).toBe(true);
  });

  test("EventSource must not get HTML", () => {
    expect(
      wantsPinHtml(
        new Request("https://t.example/api/events", {
          headers: {
            accept: "text/event-stream",
            "sec-fetch-mode": "cors",
            "sec-fetch-dest": "empty",
          },
        }),
      ),
    ).toBe(false);
  });
});

describe("pinChallengeResponse", () => {
  test("returns HTML for document navigations", async () => {
    const res = pinChallengeResponse(
      new Request("https://t.example/", {
        headers: {
          accept: "text/html",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "document",
        },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get(PIN_REQUIRED_HEADER)).toBe("1");
    expect(res.headers.get("clear-site-data")).toBeNull();
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await res.text()).toContain("Unlock tunnel");
  });

  test("returns plain text for SSE accepts without clearing missing cookie", async () => {
    const res = pinChallengeResponse(
      new Request("https://t.example/api/events", {
        headers: { accept: "text/event-stream" },
      }),
      undefined,
      { pinSessionId: "fresh-after-unlock" },
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get(PIN_REQUIRED_HEADER)).toBe("1");
    expect(res.headers.get("clear-site-data")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toBe("PIN required");
  });

  test("clears stale cookie on API challenge", () => {
    const res = pinChallengeResponse(
      new Request("https://t.example/api/me", {
        headers: {
          accept: "application/json",
          cookie: "beam_pin=stale-id",
          "sec-fetch-mode": "cors",
        },
      }),
      undefined,
      { pinSessionId: null },
    );
    expect(res.status).toBe(401);
    expect(res.headers.get(PIN_REQUIRED_HEADER)).toBe("1");
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(res.headers.get("clear-site-data")).toBeNull();
  });
});

describe("pinGateResponse", () => {
  test("always returns HTML gate even without navigate hints", async () => {
    const res = pinGateResponse();
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain('action="/_pin"');
  });
});

describe("pinGuardScriptTag anti-loop", () => {
  test("fetches gate HTML instead of navigating (SW navigateFallback safe)", () => {
    const tag = pinGuardScriptTag();
    expect(tag).toContain("document.write");
    expect(tag).toContain('form[action="/_pin"]');
    expect(tag).toContain("serviceWorker");
    expect(tag).toContain("rawFetch");
    expect(tag).not.toContain('location.replace("/_pin")');
  });
});

describe("pinGuardScriptTag / injectPinGuardIntoHtml", () => {
  test("guard script targets /_pin and pin-required header", () => {
    const tag = pinGuardScriptTag();
    expect(tag).toContain('data-beam-pin-guard');
    expect(tag).toContain("/_pin");
    expect(tag).toContain(PIN_REQUIRED_HEADER);
    expect(tag).toContain("EventSource");
    expect(tag).toContain("fetch");
  });

  test("injects before closing body tag", () => {
    const out = injectPinGuardIntoHtml(
      "<html><body><h1>app</h1></body></html>",
    );
    expect(out).toContain("data-beam-pin-guard");
    expect(out.indexOf("data-beam-pin-guard")).toBeLessThan(
      out.toLowerCase().indexOf("</body>"),
    );
  });

  test("is idempotent", () => {
    const once = injectPinGuardIntoHtml("<html><body>x</body></html>");
    const twice = injectPinGuardIntoHtml(once);
    expect(twice).toBe(once);
  });
});
