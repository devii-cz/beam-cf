import { describe, expect, test } from "bun:test";
import { PROTOCOL_VERSION } from "@devii-cz/beam-protocol";
import { assessWorkerSkew, workerBundleIdFromJs } from "./worker-bundle";

describe("workerBundleIdFromJs", () => {
  test("extracts stamped id", () => {
    const js = `export const WORKER_BUNDLE_ID = "abcdef012345";\n`;
    expect(workerBundleIdFromJs(js)).toBe("abcdef012345");
  });

  test("hashes when placeholder remains", () => {
    const js = `export const WORKER_BUNDLE_ID = "__BEAM_BUNDLE_ID__";\n`;
    expect(workerBundleIdFromJs(js)).toMatch(/^[a-f0-9]{12}$/);
  });
});

describe("assessWorkerSkew", () => {
  test("ok when protocol and bundle match", () => {
    const skew = assessWorkerSkew(
      {
        ok: true,
        connected: true,
        protocolVersion: PROTOCOL_VERSION,
        bundleId: "abcdef012345",
      },
      "abcdef012345",
    );
    expect(skew.kind).toBe("ok");
  });

  test("outdated when health lacks version fields", () => {
    const skew = assessWorkerSkew({ ok: true, connected: false }, "abcdef012345");
    expect(skew.kind).toBe("outdated");
    expect(skew.message).toContain("beam update");
  });

  test("outdated on bundle mismatch", () => {
    const skew = assessWorkerSkew(
      {
        ok: true,
        protocolVersion: PROTOCOL_VERSION,
        bundleId: "aaaaaaaaaaaa",
      },
      "bbbbbbbbbbbb",
    );
    expect(skew.kind).toBe("outdated");
    expect(skew.message).toContain("bundle mismatch");
  });

  test("unknown when health null", () => {
    expect(assessWorkerSkew(null, "abcdef012345").kind).toBe("unknown");
  });
});
