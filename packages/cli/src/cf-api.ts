import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "node:net";
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { beamTokenTemplateUrl } from "./token-template";

const CF_API = "https://api.cloudflare.com/client/v4";

export type CfAccount = { id: string; name: string };
export type CfZone = { id: string; name: string };

export class CloudflareApi {
  constructor(private apiToken: string) {}

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const res = await fetch(`${CF_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const raw = await res.text();
    if (!raw.trim()) {
      if (res.ok) return undefined as T;
      throw new Error(
        `Cloudflare API error: ${res.status} ${res.statusText || "empty response"}`,
      );
    }
    let json: {
      success: boolean;
      errors?: { message: string; code?: number }[];
      result: T;
    };
    try {
      json = JSON.parse(raw) as typeof json;
    } catch {
      throw new Error(
        `Cloudflare API error: invalid JSON (${res.status} ${res.statusText})`,
      );
    }
    if (!json.success) {
      const msg =
        json.errors?.map((e) => e.message).join("; ") || res.statusText;
      const code = json.errors?.[0]?.code;
      const authFail =
        res.status === 403 ||
        res.status === 401 ||
        /authentication|authorization|permission|not allowed|invalid.*token|unknown.*token/i.test(
          msg,
        );
      const tokenHelp = `Create a token with the right scopes:\n${beamTokenTemplateUrl()}\nthen re-run: beam init --token <new-token>`;
      if (authFail && path.includes("/dns_records")) {
        throw new Error(
          `Cloudflare DNS permission denied (${msg}).\n` +
            `Your API token can deploy Workers but cannot edit DNS.\n` +
            `Create a new token with: Zone → DNS → Edit\n` +
            `and Zone Resources covering the selected domain (or All zones),\n` +
            `then re-run: beam init --token <new-token>`,
        );
      }
      if (authFail && path.includes("/workers/routes")) {
        throw new Error(
          `Cloudflare Workers Routes permission denied (${msg}).\n` +
            `Add to your token: Zone → Workers Routes → Edit\n` +
            tokenHelp,
        );
      }
      if (authFail && path.includes("/user/tokens/verify")) {
        throw new Error(
          `Cloudflare API token invalid or expired (${msg}).\n` + tokenHelp,
        );
      }
      if (
        authFail &&
        (path.includes("/workers/scripts") || path.includes("/secrets"))
      ) {
        throw new Error(
          `Cloudflare Workers Scripts permission denied (${msg}).\n` +
            `Add to your token: Account → Workers Scripts → Edit\n` +
            tokenHelp,
        );
      }
      if (authFail && path.includes("/workers/domains")) {
        throw new Error(
          `Cloudflare Workers custom domain permission denied (${msg}).\n` +
            tokenHelp,
        );
      }
      if (authFail && (path === "/accounts" || path.startsWith("/accounts?"))) {
        throw new Error(
          `Cloudflare account list permission denied (${msg}).\n` +
            `Add to your token: Account → Account Settings → Read\n` +
            tokenHelp,
        );
      }
      if (authFail) {
        throw new Error(`Cloudflare API authentication failed (${msg}).\n` + tokenHelp);
      }
      if (
        path.includes("/dns_records") &&
        (/already exists|record already|duplicate/i.test(msg) ||
          code === 81053 ||
          code === 81057)
      ) {
        throw new Error(
          `Cloudflare DNS conflict (${msg}).\n` +
            `Delete or rename the existing record in the dashboard, then re-run beam init.`,
        );
      }
      throw new Error(`Cloudflare API error: ${msg}`);
    }
    return json.result;
  }

  async verifyToken(): Promise<void> {
    await this.request<unknown>("/user/tokens/verify");
  }

  async listAccounts(): Promise<CfAccount[]> {
    return this.request<CfAccount[]>("/accounts?per_page=50");
  }

  async listZones(accountId: string): Promise<CfZone[]> {
    return this.request<CfZone[]>(
      `/zones?account.id=${accountId}&per_page=50`,
    );
  }

  async getWorkersSubdomain(accountId: string): Promise<string> {
    const result = await this.request<{ subdomain: string }>(
      `/accounts/${accountId}/workers/subdomain`,
    );
    return result.subdomain;
  }

  async ensureWorkersSubdomain(
    accountId: string,
    preferred?: string,
  ): Promise<string> {
    try {
      return await this.getWorkersSubdomain(accountId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        /permission|authentication|authorization|403|401|not allowed/i.test(msg)
      ) {
        throw err;
      }
      const subdomain =
        preferred || `beam-${randomBytes(4).toString("hex")}`;
      try {
        await this.request(`/accounts/${accountId}/workers/subdomain`, {
          method: "PUT",
          body: JSON.stringify({ subdomain }),
        });
      } catch (putErr) {
        const putMsg =
          putErr instanceof Error ? putErr.message : String(putErr);
        throw new Error(
          `Could not enable workers.dev subdomain (${putMsg}).\n` +
            `In the Cloudflare dashboard: Workers → Overview → enable workers.dev subdomain,\n` +
            `or ensure the API token has Account Settings write access.`,
        );
      }
      return subdomain;
    }
  }

  async putWorkerSecret(
    accountId: string,
    scriptName: string,
    name: string,
    text: string,
  ): Promise<void> {
    await this.request(
      `/accounts/${accountId}/workers/scripts/${scriptName}/secrets`,
      {
        method: "PUT",
        body: JSON.stringify({ type: "secret_text", name, text }),
      },
    );
  }

  async deleteWorker(accountId: string, scriptName: string): Promise<void> {
    await fetch(`${CF_API}/accounts/${accountId}/workers/scripts/${scriptName}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${this.apiToken}` },
    });
  }

  async createDnsRecord(
    zoneId: string,
    record: {
      type: string;
      name: string;
      content: string;
      proxied?: boolean;
    },
  ): Promise<{ id: string }> {
    return this.request(`/zones/${zoneId}/dns_records`, {
      method: "POST",
      body: JSON.stringify({ ...record, ttl: 1 }),
    });
  }

  async deleteDnsRecord(zoneId: string, recordId: string): Promise<void> {
    await this.request(`/zones/${zoneId}/dns_records/${recordId}`, {
      method: "DELETE",
    });
  }

  async listDnsRecords(
    zoneId: string,
    name: string,
  ): Promise<{ id: string; name: string; type: string }[]> {
    return this.request(
      `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}&per_page=50`,
    );
  }

  async deployWorker(opts: {
    accountId: string;
    scriptName: string;
    workerJs: string;
    authToken: string;
    migrationsTag?: string;
  }): Promise<void> {
    const tag = opts.migrationsTag ?? "v1";
    const bindings = [
      {
        type: "durable_object_namespace",
        name: "TUNNEL",
        class_name: "TunnelDO",
      },
    ];
    const baseMeta = {
      main_module: "index.js",
      compatibility_date: "2025-11-25",
      bindings,
      observability: {
        enabled: true,
        traces: { enabled: true },
      },
    };

    const withMigration = {
      ...baseMeta,
      migrations: {
        new_tag: tag,
        new_sqlite_classes: ["TunnelDO"],
      },
    };

    let result = await this.uploadWorkerScript(
      opts.accountId,
      opts.scriptName,
      opts.workerJs,
      withMigration,
    );

    if (!result.success) {
      const messages = (result.errors ?? []).map((e) => e.message);
      const joined = messages.join("; ").toLowerCase();
      const alreadyMigrated =
        joined.includes("already") ||
        joined.includes("migration tag") ||
        joined.includes("old_tag") ||
        result.errors?.some((e) => e.code === 10054);

      if (alreadyMigrated) {
        result = await this.uploadWorkerScript(
          opts.accountId,
          opts.scriptName,
          opts.workerJs,
          baseMeta,
        );
      }

      if (!result.success) {
        throw new Error(
          `Cloudflare deploy failed: ${(result.errors ?? [])
            .map((e) => e.message)
            .join("; ")}`,
        );
      }
    }

    await this.putWorkerSecret(
      opts.accountId,
      opts.scriptName,
      "AUTH_TOKEN",
      opts.authToken,
    );

    const subRes = await fetch(
      `${CF_API}/accounts/${opts.accountId}/workers/scripts/${opts.scriptName}/subdomain`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: true }),
      },
    );
    const subJson = (await subRes.json().catch(() => null)) as {
      success?: boolean;
      errors?: { message: string }[];
    } | null;
    if (!subRes.ok || subJson?.success === false) {
      const detail =
        subJson?.errors?.map((e) => e.message).join("; ") ||
        subRes.statusText ||
        `HTTP ${subRes.status}`;
      throw new Error(
        `Failed to enable workers.dev URL for "${opts.scriptName}" (${detail}).\n` +
          `In the dashboard: Workers → ${opts.scriptName} → Settings → domains → enable *.workers.dev,\n` +
          `then re-run beam init / beam update.`,
      );
    }
  }

  private async uploadWorkerScript(
    accountId: string,
    scriptName: string,
    workerJs: string,
    metadata: Record<string, unknown>,
  ): Promise<{
    success: boolean;
    errors?: { message: string; code?: number }[];
  }> {
    const form = new FormData();
    form.set(
      "metadata",
      new Blob([JSON.stringify(metadata)], { type: "application/json" }),
    );
    form.set(
      "index.js",
      new Blob([workerJs], { type: "application/javascript+module" }),
      "index.js",
    );

    const res = await fetch(
      `${CF_API}/accounts/${accountId}/workers/scripts/${scriptName}`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${this.apiToken}` },
        body: form,
      },
    );
    return (await res.json()) as {
      success: boolean;
      errors?: { message: string; code?: number }[];
    };
  }

  async attachCustomDomain(opts: {
    accountId: string;
    scriptName: string;
    hostname: string;
    zoneId: string;
  }): Promise<void> {
    await this.request(
      `/accounts/${opts.accountId}/workers/domains`,
      {
        method: "PUT",
        body: JSON.stringify({
          hostname: opts.hostname,
          service: opts.scriptName,
          zone_id: opts.zoneId,
        }),
      },
    );
  }

  async listWorkerDomains(
    accountId: string,
  ): Promise<{ id: string; hostname: string; service: string }[]> {
    return this.request(
      `/accounts/${accountId}/workers/domains?per_page=100`,
    );
  }

  async deleteWorkerDomain(
    accountId: string,
    domainId: string,
  ): Promise<void> {
    await this.request(`/accounts/${accountId}/workers/domains/${domainId}`, {
      method: "DELETE",
    });
  }

  async createWorkersRoute(
    zoneId: string,
    route: { pattern: string; script: string },
  ): Promise<{ id: string }> {
    return this.request(`/zones/${zoneId}/workers/routes`, {
      method: "POST",
      body: JSON.stringify(route),
    });
  }

  async listWorkersRoutes(
    zoneId: string,
  ): Promise<{ id: string; pattern: string; script: string }[]> {
    return this.request(`/zones/${zoneId}/workers/routes`);
  }

  async deleteWorkersRoute(zoneId: string, routeId: string): Promise<void> {
    await this.request(`/zones/${zoneId}/workers/routes/${routeId}`, {
      method: "DELETE",
    });
  }
}

export async function loadEmbeddedWorkerJs(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "assets", "worker", "index.js"),
    join(here, "assets", "worker", "index.js"),
    join(process.cwd(), "packages", "cli", "assets", "worker", "index.js"),
  ];
  for (const p of candidates) {
    try {
      return await readFile(p, "utf8");
    } catch {
      /* ignore */
    }
  }
  throw new Error(
    "Embedded worker bundle not found. Run `bun run build` from the repo root.",
  );
}

export async function openBrowser(url: string): Promise<void> {
  const { spawn } = await import("node:child_process");
  const platform = process.platform;
  if (platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" });
  } else if (platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" });
  } else {
    spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
  }
}

function listLanIpv4(): string[] {
  const ips: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const e of entries ?? []) {
      if (String(e.family) === "IPv4" && !e.internal) {
        ips.push(e.address);
      }
    }
  }
  return [...new Set(ips)].sort((a, b) => {
    const pa = isRfc1918(a) ? 0 : 1;
    const pb = isRfc1918(b) ? 0 : 1;
    return pa - pb || a.localeCompare(b);
  });
}

export async function pickReachableLanUrl(
  port: number,
): Promise<string | undefined> {
  for (const ip of listLanIpv4()) {
    if (await probeTcp(ip, port)) return `http://${ip}:${port}`;
  }
  return undefined;
}

function isRfc1918(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function probeTcp(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port }, () => {
      socket.end();
      resolve(true);
    });
    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(false));
  });
}
