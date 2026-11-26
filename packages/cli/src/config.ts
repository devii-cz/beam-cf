import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type BeamMode = "quick" | "custom";

export type BeamConfig = {
  version: 1;
  mode: BeamMode;
  tunnel: {
    baseUrl: string;
    wsUrl: string;
    authToken: string;
    prefix: string;
  };
  cloudflare: {
    accountId: string;
    apiToken?: string;
    workerName: string;
    zoneId?: string;
    zoneName?: string;
    dnsRecordId?: string;
    workersDevSubdomain?: string;
    workersRouteIds?: string[];
    customHostname?: string;
    deployedBundleId?: string;
    deployedAt?: string;
  };
  defaults: {
    port: number;
    pin: boolean;
    qr: boolean;
  };
};

const CONFIG_VERSION = 1 as const;

export function configDir(): string {
  return join(homedir(), ".beam");
}

export function configPath(): string {
  return join(configDir(), "config.json");
}

export async function loadConfig(): Promise<BeamConfig | null> {
  try {
    const raw = await readFile(configPath(), "utf8");
    const parsed = JSON.parse(raw) as BeamConfig;
    if (parsed.version !== CONFIG_VERSION) return parsed;
    return applyEnvOverrides(parsed);
  } catch {
    return null;
  }
}

export async function saveConfig(config: BeamConfig): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  const path = configPath();
  await writeFile(path, JSON.stringify(config, null, 2) + "\n", {
    mode: 0o600,
  });
}

export async function deleteConfig(): Promise<void> {
  try {
    await rm(configPath(), { force: true });
  } catch {
    /* ignore */
  }
}

export function applyEnvOverrides(config: BeamConfig): BeamConfig {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN ?? config.cloudflare.apiToken;
  const authToken = process.env.BEAM_AUTH_TOKEN ?? config.tunnel.authToken;
  return {
    ...config,
    tunnel: { ...config.tunnel, authToken },
    cloudflare: { ...config.cloudflare, apiToken },
  };
}

export function randomToken(prefix: string, bytes = 24): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  const hex = [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

export function randomPin(length: 4 | 6 | 8 = 4): string {
  const max = 10 ** length;
  const n = crypto.getRandomValues(new Uint32Array(1))[0]! % max;
  return n.toString().padStart(length, "0");
}

export function defaultConfig(partial: {
  mode: BeamMode;
  baseUrl: string;
  authToken: string;
  accountId: string;
  workerName?: string;
  prefix?: string;
  zoneId?: string;
  zoneName?: string;
  dnsRecordId?: string;
  workersDevSubdomain?: string;
  workersRouteIds?: string[];
  customHostname?: string;
}): BeamConfig {
  const base = partial.baseUrl.replace(/\/$/, "");
  const wsUrl = base.replace(/^http/, "ws") + "/_connect";
  return {
    version: 1,
    mode: partial.mode,
    tunnel: {
      baseUrl: base,
      wsUrl,
      authToken: partial.authToken,
      prefix: partial.prefix ?? "t",
    },
    cloudflare: {
      accountId: partial.accountId,
      workerName: partial.workerName ?? "beam-tunnel-edge",
      zoneId: partial.zoneId,
      zoneName: partial.zoneName,
      dnsRecordId: partial.dnsRecordId,
      workersDevSubdomain: partial.workersDevSubdomain,
      workersRouteIds: partial.workersRouteIds,
      customHostname: partial.customHostname,
    },
    defaults: {
      port: 5173,
      pin: false,
      qr: true,
    },
  };
}
