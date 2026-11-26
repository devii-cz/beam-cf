import { resolveApiToken } from "../auth";
import { CloudflareApi } from "../cf-api";
import { deleteConfig, loadConfig } from "../config";
import { confirm } from "../prompt";
import { ui } from "../ui";

export async function cmdDestroy(opts: { token?: string } = {}): Promise<void> {
  const config = await loadConfig();
  if (!config) {
    ui.log("Nothing to destroy (no config).");
    return;
  }

  const ok = await confirm(
    `Delete Worker "${config.cloudflare.workerName}", routes/domains/DNS (if any), and local config?`,
    false,
  );
  if (!ok) {
    ui.log("Aborted.");
    return;
  }

  let token: string | undefined;
  try {
    token = await resolveApiToken({
      token: opts.token,
      storedToken: config.cloudflare.apiToken,
    });
  } catch {
    ui.warn(ui.ansi.yellow("No API token — skipped remote cleanup."));
  }

  if (token) {
    const api = new CloudflareApi(token);
    const zoneId = config.cloudflare.zoneId;
    const accountId = config.cloudflare.accountId;
    const workerName = config.cloudflare.workerName;

    if (zoneId) {
      const routeIds = config.cloudflare.workersRouteIds ?? [];
      if (routeIds.length) {
        for (const id of routeIds) {
          try {
            await api.deleteWorkersRoute(zoneId, id);
            ui.ok(`Route ${id} deleted.`);
          } catch (err) {
            ui.warn(
              ui.ansi.yellow(
                `Route ${id} delete failed: ${
                  err instanceof Error ? err.message : err
                }`,
              ),
            );
          }
        }
      } else {
        try {
          const routes = await api.listWorkersRoutes(zoneId);
          for (const r of routes) {
            if (r.script !== workerName) continue;
            try {
              await api.deleteWorkersRoute(zoneId, r.id);
              ui.ok(`Route ${r.pattern} deleted.`);
            } catch (err) {
              ui.warn(
                ui.ansi.yellow(
                  `Route ${r.pattern} delete failed: ${
                    err instanceof Error ? err.message : err
                  }`,
                ),
              );
            }
          }
        } catch (err) {
          ui.warn(
            ui.ansi.yellow(
              `List/delete routes failed: ${
                err instanceof Error ? err.message : err
              }`,
            ),
          );
        }
      }
    }

    try {
      const domains = await api.listWorkerDomains(accountId);
      const wantHost = config.cloudflare.customHostname;
      for (const d of domains) {
        if (d.service !== workerName) continue;
        if (wantHost && d.hostname !== wantHost) continue;
        try {
          await api.deleteWorkerDomain(accountId, d.id);
          ui.ok(`Custom domain ${d.hostname} deleted.`);
        } catch (err) {
          ui.warn(
            ui.ansi.yellow(
              `Custom domain ${d.hostname} delete failed: ${
                err instanceof Error ? err.message : err
              }`,
            ),
          );
        }
      }
    } catch (err) {
      ui.warn(
        ui.ansi.yellow(
          `List/delete custom domains failed: ${
            err instanceof Error ? err.message : err
          }`,
        ),
      );
    }

    if (zoneId && config.cloudflare.dnsRecordId) {
      try {
        await api.deleteDnsRecord(zoneId, config.cloudflare.dnsRecordId);
        ui.ok("DNS record deleted.");
      } catch (err) {
        ui.warn(
          ui.ansi.yellow(
            `DNS delete failed: ${err instanceof Error ? err.message : err}`,
          ),
        );
      }
    } else if (zoneId && config.tunnel.prefix && config.cloudflare.zoneName) {
      const name = `*.${config.tunnel.prefix}.${config.cloudflare.zoneName}`;
      try {
        const records = await api.listDnsRecords(zoneId, name);
        for (const rec of records) {
          await api.deleteDnsRecord(zoneId, rec.id);
          ui.ok(`DNS ${rec.name} deleted.`);
        }
      } catch (err) {
        ui.warn(
          ui.ansi.yellow(
            `DNS cleanup failed: ${err instanceof Error ? err.message : err}`,
          ),
        );
      }
    }

    try {
      await api.deleteWorker(accountId, workerName);
      ui.ok("Worker deleted.");
    } catch (err) {
      ui.warn(
        ui.ansi.yellow(
          `Worker delete failed: ${err instanceof Error ? err.message : err}`,
        ),
      );
    }
  }

  await deleteConfig();
  ui.ok("Local config removed.");
}
