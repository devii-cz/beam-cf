import { formatHttpLog, humanDisconnect, StatusLine } from "../ui";
import type { ConnStatus, TunnelMeta, TunnelScreen } from "./types";

export function startPlainScreen(meta: TunnelMeta): TunnelScreen {
  const ui = new StatusLine();
  ui.blank();
  ui.log(`  ${ui.ansi.bold("beam")} ${ui.ansi.dim(`v${meta.version}`)}`);
  ui.blank();
  const entries: Array<[string, string]> = [["url", meta.publicUrl]];
  if (meta.inspectUrl) entries.push(["inspect", meta.inspectUrl]);
  if (meta.lanUrl) entries.push(["lan", meta.lanUrl]);
  if (meta.pin) entries.push(["pin", meta.pin]);
  if (meta.exclusive) entries.push(["mode", "exclusive"]);
  const width = Math.max(8, ...entries.map(([l]) => l.length));
  for (const [label, value] of entries) {
    ui.log(`  ${label.padEnd(width, " ")}  ${value}`);
  }
  ui.blank();
  if (meta.warning) {
    ui.warn(ui.ansi.yellow(`  warning: ${meta.warning}`));
    ui.blank();
  }

  return {
    setMeta(patch) {
      if (patch.warning) {
        ui.warn(ui.ansi.yellow(`  warning: ${patch.warning}`));
      }
    },
    setStatus(status: ConnStatus) {
      switch (status.kind) {
        case "connecting":
          ui.set(`${ui.ansi.dim("connecting…")} · ${meta.publicUrl}`, {
            spin: true,
          });
          break;
        case "live":
          ui.set(
            `${ui.ansi.green("● live")} · ${meta.publicUrl} · ${ui.ansi.dim("Ctrl+C to stop")}`,
          );
          break;
        case "reconnecting": {
          const attempt = String(status.attempt).padStart(2, " ");
          const base = `${ui.ansi.yellow("reconnecting…")} · attempt ${attempt}`;
          if (status.retryInMs != null) {
            const sec = String(
              Math.max(1, Math.ceil(status.retryInMs / 1000)),
            ).padStart(2, " ");
            ui.set(`${base} · retry in ${sec}s`, { spin: true });
          } else {
            ui.set(base, { spin: true });
          }
          break;
        }
        case "stopped":
          ui.clear();
          ui.log(`  ${ui.ansi.dim("Tunnel stopped.")}`);
          break;
        case "disconnected":
          ui.clear();
          ui.error(
            `  ${ui.ansi.red(`Disconnected: ${humanDisconnect(status.reason)}`)}`,
          );
          break;
      }
    },
    addRequest(row) {
      if (meta.quiet) return;
      const statusNum = Number(row.status);
      const line = Number.isFinite(statusNum)
        ? formatHttpLog(row.method, row.path, statusNum, row.note)
        : `  ${row.method.padEnd(6, " ")} ${row.path}  → ${row.status}${row.note ? ` (${row.note})` : ""}`;
      ui.log(line);
    },
    clearRequests() {},
    log: (m) => ui.log(m),
    warn: (m) => ui.warn(m),
    error: (m) => ui.error(m),
    async unmount() {
      ui.clear();
    },
  };
}
