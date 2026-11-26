import { loadEmbeddedWorkerJs } from "../cf-api";
import { loadConfig, configPath } from "../config";
import { printBanner, ui } from "../ui";
import {
  assessWorkerSkew,
  fetchBeamHealth,
  workerBundleIdFromJs,
} from "../worker-bundle";

export async function cmdStatus(opts: { sub?: string } = {}): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    ui.log("Not configured. Run `beam init`.");
    return;
  }

  const entries: Array<[string, string]> = [
    ["config", configPath()],
    ["mode", config.mode],
    ["base", config.tunnel.baseUrl],
    ["ws", config.tunnel.wsUrl],
    ["prefix", config.tunnel.prefix || "—"],
    ["worker", config.cloudflare.workerName],
    ["account", config.cloudflare.accountId],
  ];
  if (config.cloudflare.zoneName) {
    entries.push(["zone", config.cloudflare.zoneName]);
  }
  if (config.cloudflare.deployedBundleId) {
    entries.push(["deployed", config.cloudflare.deployedBundleId]);
  }
  printBanner(entries, ui);

  const tunnelId =
    config.mode === "quick" ? "default" : opts.sub || "default";

  const healthBase =
    config.mode === "quick" || tunnelId === "default"
      ? config.tunnel.baseUrl.replace(/\/$/, "")
      : (() => {
          const u = new URL(config.tunnel.baseUrl);
          u.hostname = `${tunnelId}.${u.hostname}`;
          return u.toString().replace(/\/$/, "");
        })();

  const health = await fetchBeamHealth(healthBase);
  if (!health) {
    ui.row("health", ui.ansi.red("unreachable"));
    return;
  }

  const connected = !!health.connected;
  const connectedLabel = connected
    ? ui.ansi.green("connected")
    : ui.ansi.red("disconnected");
  ui.row(
    "health",
    `ok=${health.ok !== false} ${connectedLabel} (tunnel=${tunnelId})`,
  );

  let expectedBundleId = config.cloudflare.deployedBundleId ?? "";
  try {
    const workerJs = await loadEmbeddedWorkerJs();
    expectedBundleId = workerBundleIdFromJs(workerJs);
  } catch {
    /* ignore */
  }

  if (!expectedBundleId) {
    ui.row(
      "edge",
      ui.ansi.yellow(
        "cannot resolve CLI worker bundle — run build or `beam update`",
      ),
    );
    return;
  }

  const skew = assessWorkerSkew(health, expectedBundleId);
  if (skew.kind === "ok") {
    ui.row("edge", ui.ansi.green(skew.message));
  } else if (skew.kind === "outdated") {
    ui.row("edge", ui.ansi.yellow(skew.message));
  } else {
    ui.row("edge", ui.ansi.yellow(skew.message));
  }
}
