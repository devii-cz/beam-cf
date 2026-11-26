#!/usr/bin/env node
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config";
import { cmdInit } from "./commands/init";
import { cmdUpdate } from "./commands/update";
import { cmdStatus } from "./commands/status";
import { cmdDestroy } from "./commands/destroy";
import { runTunnel } from "./tunnel";
import { ui } from "./ui";

const VERSION = readVersion();

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    strict: false,
    options: {
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
      pin: { type: "boolean", short: "p", default: false },
      "pin-length": { type: "string" },
      sub: { type: "string", short: "s" },
      inspect: { type: "boolean", short: "i", default: false },
      open: { type: "boolean", short: "o", default: false },
      "no-qr": { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      host: { type: "string", default: "127.0.0.1" },
      exclusive: { type: "boolean", short: "e", default: false },
      token: { type: "string" },
    },
  });

  if (values.version) {
    ui.log(VERSION);
    return;
  }
  if (values.help) {
    printHelp();
    return;
  }

  const cmd = positionals[0];

  if (cmd === "init") {
    await cmdInit({ token: asOptionalString(values.token) });
    return;
  }
  if (cmd === "update") {
    await cmdUpdate({ token: asOptionalString(values.token) });
    return;
  }
  if (cmd === "status") {
    await cmdStatus({
      sub: asOptionalString(values.sub),
    });
    return;
  }
  if (cmd === "destroy") {
    await cmdDestroy({ token: asOptionalString(values.token) });
    return;
  }

  const portRaw = cmd && /^\d+$/.test(cmd) ? cmd : undefined;
  let config = await loadConfig();
  if (!config) {
    ui.log("No config found — starting init…\n");
    config = await cmdInit({ token: asOptionalString(values.token) });
    if (!portRaw) return;
  }

  const port = Number(portRaw ?? config.defaults.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    ui.error("Usage: beam <port> [options]");
    printHelp();
    process.exit(1);
  }

  const pinFlag = resolvePin(process.argv.slice(2), !!values.pin);
  const pinLength = resolvePinLength(asOptionalString(values["pin-length"]));

  const subdomain =
    asOptionalString(values.sub) ||
    (config.mode === "quick" ? "default" : "dev");

  if (config.mode === "quick" && values.sub) {
    ui.warn(ui.ansi.yellow("Note: --sub is ignored in quick (workers.dev) mode."));
  }

  await runTunnel(config, {
    port,
    host: asOptionalString(values.host) || "localhost",
    subdomain: config.mode === "quick" ? "default" : subdomain,
    pin: pinFlag,
    pinLength,
    qr: !values["no-qr"] && config.defaults.qr,
    inspect: !!values.inspect,
    exclusive: !!values.exclusive,
    open: !!values.open,
    quiet: !!values.quiet,
  });
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function resolvePinLength(raw: string | undefined): 4 | 6 | 8 {
  if (raw === "6") return 6;
  if (raw === "8") return 8;
  return 4;
}

function resolvePin(argv: string[], enabled: boolean): string | false {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--pin=")) return a.slice("--pin=".length) || "";
    if (a === "--pin" || a === "-p") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-") && !/^\d+$/.test(next)) {
        return next;
      }
      if (next && /^\d{3,8}$/.test(next)) return next;
      return "";
    }
  }
  return enabled ? "" : false;
}

function printHelp(): void {
  ui.log(`beam ${VERSION}

Usage:
  beam <port> [options]
  beam init | update | status | destroy

Options:
  -p, --pin [code]     Lock tunnel with PIN (random if omitted)
      --pin-length <n> Random PIN digits: 4 (default), 6, or 8
  -s, --sub <name>     Subdomain (custom-domain mode); also for status health
  -i, --inspect        Open local request inspector (127.0.0.1:4040)
  -o, --open           Open public URL in browser
  -e, --exclusive      First-comes-stays: reject other CLIs while this one is alive
  -q, --quiet          Hide HTTP/WS traffic lines (status still shown)
      --host <ip>      Local host (default: 127.0.0.1; falls back to localhost / ::1)
      --no-qr          Hide QR (Ink: also toggle with [r])
      --token <token>  Cloudflare API token (init / update / destroy)
  -h, --help           Show help
  -v, --version        Show version

Env:
  CLOUDFLARE_API_TOKEN   Cloudflare API token
  BEAM_AUTH_TOKEN        Override tunnel auth token
  NO_COLOR               Disable ANSI colors

Limits (protocol v2):
  HTTP body max 32 MiB (chunked); up to 16 multiplexed WebSocket channels
  After upgrading the CLI, run: beam update
`);
}

function readVersion(): string {
  try {
    const pkgPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "package.json",
    );
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version: string };
    return pkg.version;
  } catch {
    return "0.1.0";
  }
}

main().catch((err) => {
  ui.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
