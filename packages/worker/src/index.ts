import {
  beamAuthProtocol,
  PROTOCOL_VERSION,
  timingSafeEqual,
  tokenFromProtocols,
} from "@devii-cz/beam-protocol";
import { TunnelDO, type Env } from "./tunnel-do";

export { TunnelDO };

export const WORKER_BUNDLE_ID = "__BEAM_BUNDLE_ID__";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const host = url.hostname;
    const tunnelId = resolveTunnelId(host, url);
    const stub = env.TUNNEL.getByName(tunnelId);
    const publicBase = `${url.protocol}//${host}`;

    if (url.pathname === "/_connect") {
      const fromProtocol = tokenFromProtocols(
        request.headers.get("Sec-WebSocket-Protocol"),
      );
      const token =
        fromProtocol ??
        url.searchParams.get("token") ??
        request.headers.get("x-beam-token") ??
        "";
      if (!env.AUTH_TOKEN || !timingSafeEqual(token, env.AUTH_TOKEN)) {
        return new Response("Unauthorized", { status: 401 });
      }
      const headers = new Headers(request.headers);
      headers.set("x-beam-token", token);
      headers.set("x-beam-public-base", publicBase);
      if (fromProtocol) {
        headers.set("Sec-WebSocket-Protocol", beamAuthProtocol(token));
      }
      return doFetch(stub, new URL("/internal/connect", request.url), {
        method: request.method,
        headers,
      });
    }

    if (url.pathname === "/_pin") {
      return doFetch(stub, new URL("/internal/pin", request.url), {
        method: request.method,
        headers: request.headers,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : request.body,
      });
    }

    if (url.pathname === "/_beam/health") {
      const state = await doFetch(
        stub,
        new URL("/internal/state", request.url),
      );
      const json = (await state.json()) as { connected?: boolean };
      return Response.json({
        ok: true,
        connected: !!json.connected,
        protocolVersion: PROTOCOL_VERSION,
        bundleId: WORKER_BUNDLE_ID,
      });
    }

    const forward = new URL("/internal/http", request.url);
    forward.searchParams.set("u", request.url);
    return doFetch(stub, forward, {
      method: request.method,
      headers: request.headers,
      body:
        request.method === "GET" || request.method === "HEAD"
          ? undefined
          : request.body,
    });
  },
} satisfies ExportedHandler<Env>;

// do subfetch redirect:manual so pin 302 keeps set-cookie
function doFetch(
  stub: DurableObjectStub,
  url: URL,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  return stub.fetch(
    new Request(url, {
      ...init,
      headers,
      redirect: "manual",
    }),
  );
}

function resolveTunnelId(host: string, url: URL): string {
  const explicit =
    url.searchParams.get("tunnel") ?? url.searchParams.get("sub");
  if (explicit) return sanitizeId(explicit);

  if (host.endsWith(".workers.dev")) {
    return "default";
  }

  const parts = host.split(".");
  if (parts.length >= 4) {
    return sanitizeId(parts[0] || "default");
  }
  return "default";
}

function sanitizeId(id: string): string {
  const cleaned = id.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 63);
  return cleaned || "default";
}
