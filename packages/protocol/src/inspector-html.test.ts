import { describe, expect, test } from "bun:test";
import { inspectorHtml } from "./inspector-html";

describe("inspectorHtml", () => {
  const html = inspectorHtml("/ws");

  test("embeds inspect websocket path", () => {
    expect(html).toContain('"/ws"');
  });

  test("includes filter, clear, and method/status controls", () => {
    expect(html).toContain('id="filter"');
    expect(html).toContain('id="clear"');
    expect(html).toContain('id="method-filter"');
    expect(html).toContain('id="status-filter"');
    expect(html).toContain("Clear list");
  });

  test("includes detail tabs Overview / Headers / Body", () => {
    expect(html).toContain('data-tab="overview"');
    expect(html).toContain('data-tab="headers"');
    expect(html).toContain('data-tab="body"');
  });

  test("includes replay controls and badge styling", () => {
    expect(html).toContain("Replay local");
    expect(html).toContain("Replay public");
    expect(html).toContain("badge-replay");
    expect(html).toContain("/replay");
    expect(html).toContain("function runReplay");
  });

  test("includes Copy as cURL and embeds publicUrl", () => {
    const withUrl = inspectorHtml("/ws", {
      publicUrl: "https://dev.t.example.com/",
    });
    expect(withUrl).toContain("Copy as cURL");
    expect(withUrl).toContain("copyAsCurl");
    expect(withUrl).toContain("https://dev.t.example.com");
    expect(withUrl).not.toContain("https://dev.t.example.com/");
  });

  test("shares dark-devtools CSS tokens", () => {
    expect(html).toContain("--bg: #0f1419");
    expect(html).toContain("--accent: #8f2f38");
    expect(html).toContain("--radius: 0.5rem");
    expect(html).toContain("overflow: clip");
  });

  test("colors HTTP methods by type", () => {
    expect(html).toContain(".m-get");
    expect(html).toContain(".m-post");
    expect(html).toContain(".m-put");
    expect(html).toContain(".m-patch");
    expect(html).toContain(".m-delete");
    expect(html).toContain("function methodClass");
  });
});
