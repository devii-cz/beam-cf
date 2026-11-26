import { describe, expect, test } from "bun:test";
import { resolveApiToken } from "./auth";

describe("resolveApiToken", () => {
  test("prefers explicit token over stored", async () => {
    const token = await resolveApiToken({
      token: "explicit_token",
      storedToken: "stored_token",
    });
    expect(token).toBe("explicit_token");
  });

  test("uses stored token when no explicit or env", async () => {
    const prev = process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_API_TOKEN;
    try {
      const token = await resolveApiToken({
        storedToken: "from_config_token",
      });
      expect(token).toBe("from_config_token");
    } finally {
      if (prev !== undefined) process.env.CLOUDFLARE_API_TOKEN = prev;
    }
  });
});
