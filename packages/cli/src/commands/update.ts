import { resolveApiToken } from "../auth";
import { CloudflareApi, loadEmbeddedWorkerJs } from "../cf-api";
import { loadConfig, saveConfig } from "../config";
import { ui } from "../ui";
import { workerBundleIdFromJs } from "../worker-bundle";

export async function cmdUpdate(opts: { token?: string } = {}): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    throw new Error("No config found. Run `beam init` first.");
  }
  const token = await resolveApiToken({
    token: opts.token,
    storedToken: config.cloudflare.apiToken,
  });

  const api = new CloudflareApi(token);
  const workerJs = await loadEmbeddedWorkerJs();
  const fingerprint = workerBundleIdFromJs(workerJs);
  ui.log(
    `Updating Worker "${config.cloudflare.workerName}" (bundle ${fingerprint}, ${workerJs.length} bytes)…`,
  );
  await api.deployWorker({
    accountId: config.cloudflare.accountId,
    scriptName: config.cloudflare.workerName,
    workerJs,
    authToken: config.tunnel.authToken,
  });
  config.cloudflare.apiToken = token;
  config.cloudflare.deployedBundleId = fingerprint;
  config.cloudflare.deployedAt = new Date().toISOString();
  await saveConfig(config);
  ui.ok(
    `Worker updated (${fingerprint}).`,
  );
}
