import { describe, expect, test } from "bun:test";
import { localHostCandidates } from "./tunnel";

describe("localHostCandidates", () => {
  test("prefers 127.0.0.1 when preferred is localhost", () => {
    expect(localHostCandidates("localhost")[0]).toBe("127.0.0.1");
    expect(localHostCandidates("localhost")).toContain("localhost");
  });

  test("prefers 127.0.0.1 when preferred is ::1", () => {
    expect(localHostCandidates("::1")[0]).toBe("127.0.0.1");
  });

  test("keeps an explicit IPv4 preferred first", () => {
    expect(localHostCandidates("127.0.0.1")[0]).toBe("127.0.0.1");
    expect(localHostCandidates("10.0.0.5")[0]).toBe("10.0.0.5");
  });
});
