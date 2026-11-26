import { createServer } from "node:net";
import { describe, expect, test } from "bun:test";
import { pickReachableLanUrl } from "./cf-api";

function listen(host: string): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("no address"));
        return;
      }
      resolve({
        port: addr.port,
        close: () =>
          new Promise((r, j) => server.close((err) => (err ? j(err) : r()))),
      });
    });
  });
}

describe("pickReachableLanUrl", () => {
  test("hides lan when server is localhost-only", async () => {
    const srv = await listen("127.0.0.1");
    try {
      expect(await pickReachableLanUrl(srv.port)).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  test("shows lan when server listens on all interfaces", async () => {
    const srv = await listen("0.0.0.0");
    try {
      const url = await pickReachableLanUrl(srv.port);
      if (url) {
        expect(url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
        expect(url.endsWith(`:${srv.port}`)).toBe(true);
      }
    } finally {
      await srv.close();
    }
  });
});
