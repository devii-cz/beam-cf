import { resolveApiToken } from "../auth";
import { CloudflareApi, loadEmbeddedWorkerJs } from "../cf-api";
import {
  defaultConfig,
  randomToken,
  saveConfig,
  type BeamConfig,
} from "../config";
import { ask, choose, confirm } from "../prompt";
import { ui } from "../ui";
import { workerBundleIdFromJs } from "../worker-bundle";

export type InitOptions = {
  token?: string;
};

export async function cmdInit(opts: InitOptions = {}): Promise<BeamConfig> {
  ui.blank();
  ui.log(ui.ansi.bold("beam init") + ui.ansi.dim(" - link your Cloudflare account"));
  ui.blank();

  const apiToken = await resolveApiToken({ token: opts.token });
  const api = new CloudflareApi(apiToken);
  await api.verifyToken();

  const accounts = await api.listAccounts();
  if (!accounts.length) {
    throw new Error(
      "No Cloudflare accounts found for this token.\n" +
        "Ensure the token has Account → Account Settings → Read and belongs to an account with Workers enabled.",
    );
  }

  const accountId =
    accounts.length === 1
      ? accounts[0]!.id
      : await choose(
          "Select account",
          accounts.map((a) => ({ label: `${a.name} (${a.id})`, value: a.id })),
        );

  const mode = (await choose("Tunnel mode", [
    {
      label: "Quick — *.workers.dev (no custom domain)",
      value: "quick",
    },
    {
      label: "Custom domain — *.{prefix}.{your-zone}",
      value: "custom",
    },
  ])) as "quick" | "custom";

  const workerName = await ask("Worker name", {
    default: "beam-tunnel-edge",
  });
  const authToken = randomToken("beam_sec", 24);
  const workerJs = await loadEmbeddedWorkerJs();

  ui.blank();
  ui.log("Deploying Worker + Durable Object…");
  const subdomain = await api.ensureWorkersSubdomain(accountId);
  await api.deployWorker({
    accountId,
    scriptName: workerName,
    workerJs,
    authToken,
  });

  let config: BeamConfig;

  if (mode === "quick") {
    const baseUrl = `https://${workerName}.${subdomain}.workers.dev`;
    config = defaultConfig({
      mode: "quick",
      baseUrl,
      authToken,
      accountId,
      workerName,
      workersDevSubdomain: subdomain,
    });
  } else {
    const zones = await api.listZones(accountId);
    if (!zones.length) {
      throw new Error(
        "No zones on this account. Add a domain to Cloudflare first, then re-run init.",
      );
    }
    const zoneId = await choose(
      "Select zone",
      zones.map((z) => ({ label: z.name, value: z.id })),
    );
    const zone = zones.find((z) => z.id === zoneId)!;
    const prefix = await ask("Tunnel DNS prefix", { default: "t" });
    const hostBase = `${prefix}.${zone.name}`;

    ui.log(
      `Creating DNS CNAME *.${hostBase} → ${workerName}.${subdomain}.workers.dev`,
    );
    let dns: { id: string };
    try {
      const existing = await api.listDnsRecords(zoneId, `*.${hostBase}`);
      for (const rec of existing) {
        await api.deleteDnsRecord(zoneId, rec.id);
      }
      dns = await api.createDnsRecord(zoneId, {
        type: "CNAME",
        name: `*.${hostBase}`,
        content: `${workerName}.${subdomain}.workers.dev`,
        proxied: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `${msg}\n\n` +
          `Worker "${workerName}" was deployed, but DNS setup failed.\n` +
          `Fix the token permissions (Zone → DNS → Edit for ${zone.name}),\n` +
          `then run beam init again — or create manually:\n` +
          `  Type: CNAME  Name: *.${hostBase}  Target: ${workerName}.${subdomain}.workers.dev  Proxied`,
      );
    }

    let customHostname: string | undefined = hostBase;
    try {
      await api.attachCustomDomain({
        accountId,
        scriptName: workerName,
        hostname: hostBase,
        zoneId,
      });
    } catch (err) {
      customHostname = undefined;
      ui.warn(
        ui.ansi.yellow(
          `Note: could not attach apex custom domain automatically: ${
            err instanceof Error ? err.message : err
          }`,
        ),
      );
    }

    const workersRouteIds: string[] = [];
    const routeErrors: string[] = [];
    for (const pattern of [`*${hostBase}/*`, `${hostBase}/*`]) {
      try {
        const route = await api.createWorkersRoute(zoneId, {
          pattern,
          script: workerName,
        });
        if (route?.id) workersRouteIds.push(route.id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/already exists|duplicate|conflict/i.test(msg)) {
          ui.warn(
            ui.ansi.yellow(
              `Route ${pattern} already exists — verify it points to "${workerName}" in the dashboard.`,
            ),
          );
          workersRouteIds.push(`existing:${pattern}`);
        } else {
          routeErrors.push(`${pattern}: ${msg}`);
        }
      }
    }
    if (!workersRouteIds.length && !customHostname) {
      throw new Error(
        `Worker "${workerName}" was deployed and DNS was created, but no Workers route or custom domain is attached.\n` +
          (routeErrors.length
            ? `Route errors:\n  - ${routeErrors.join("\n  - ")}\n`
            : "") +
          `Add Zone → Workers Routes → Edit to your API token (or create routes manually),\n` +
          `then re-run beam init. Config was not saved.`,
      );
    }
    if (routeErrors.length && !workersRouteIds.length) {
      throw new Error(
        `Could not create Workers routes for ${hostBase}.\n` +
          `  - ${routeErrors.join("\n  - ")}\n` +
          `Fix token permissions or routes in the dashboard, then re-run beam init. Config was not saved.`,
      );
    }
    const persistedRouteIds = workersRouteIds.filter(
      (id) => !id.startsWith("existing:"),
    );

    config = defaultConfig({
      mode: "custom",
      baseUrl: `https://${hostBase}`,
      authToken,
      accountId,
      workerName,
      prefix,
      zoneId,
      zoneName: zone.name,
      dnsRecordId: dns.id,
      workersDevSubdomain: subdomain,
      workersRouteIds: persistedRouteIds,
      customHostname,
    });
  }

  const fingerprint = workerBundleIdFromJs(workerJs);
  config.cloudflare.apiToken = apiToken;
  config.cloudflare.deployedBundleId = fingerprint;
  config.cloudflare.deployedAt = new Date().toISOString();

  await saveConfig(config);
  ui.blank();
  ui.row("saved", "~/.beam/config.json (API token stored)");
  ui.row("base", config.tunnel.baseUrl);
  if (mode === "custom") {
    ui.log(
      `  Use: beam <port> --sub <name>  →  https://<name>.${config.tunnel.prefix}.${config.cloudflare.zoneName}`,
    );
  } else {
    ui.log(`  Use: beam <port>`);
  }
  ui.blank();

  const startNow = await confirm("Start a tunnel now?", false);
  if (startNow) {
    const { runTunnel } = await import("../tunnel");
    const port = Number(
      await ask("Local port", {
        default: String(config.defaults.port),
      }),
    );
    await runTunnel(config, {
      port,
      host: "localhost",
      subdomain:
        mode === "quick"
          ? "default"
          : await ask("Subdomain", { default: "dev" }),
      pin: false,
      pinLength: 4,
      qr: true,
      inspect: false,
      exclusive: false,
      open: false,
      quiet: false,
    });
  }

  return config;
}
