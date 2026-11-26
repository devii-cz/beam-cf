import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { openBrowser } from "./cf-api";
import { ask, choose } from "./prompt";
import { beamTokenTemplateUrl } from "./token-template";
import { ui } from "./ui";

export async function resolveApiToken(opts: {
  token?: string;
  storedToken?: string;
}): Promise<string> {
  if (opts.token) return opts.token;
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  if (opts.storedToken) {
    ui.log(ui.ansi.dim("Using API token from ~/.beam/config.json"));
    return opts.storedToken;
  }

  const wrangler = await tryWranglerToken();
  if (wrangler) {
    ui.log(ui.ansi.dim("Using credentials from Wrangler (~/.wrangler)."));
    return wrangler;
  }

  const method = await choose("How do you want to authenticate?", [
    {
      label: "Create token in browser (permissions pre-filled) — recommended",
      value: "template",
    },
    { label: "Paste an API token", value: "paste" },
  ]);

  if (method === "template") {
    const url = beamTokenTemplateUrl();
    ui.blank();
    ui.log(
      "Opening Cloudflare — review the pre-filled permissions, click Create Token, then paste it here.",
    );
    ui.blank();
    ui.log(`If the browser did not open:\n${url}`);
    ui.blank();
    await openBrowser(url);
    const token = await ask("Paste API token", { secret: true });
    if (!token) throw new Error("API token is required");
    return token;
  }

  const pasted = await ask("API token", { secret: true });
  if (!pasted) throw new Error("API token is required");
  return pasted;
}

async function tryWranglerToken(): Promise<string | null> {
  const path = join(homedir(), ".wrangler", "config", "default.toml");
  try {
    const raw = await readFile(path, "utf8");
    const token = matchTomlString(raw, "oauth_token");
    if (!token) return null;
    const exp = matchTomlString(raw, "expiration_time");
    if (exp) {
      const ms = Date.parse(exp);
      if (!Number.isNaN(ms) && ms < Date.now() + 60_000) {
        return null;
      }
    }
    return token;
  } catch {
    return null;
  }
}

function matchTomlString(toml: string, key: string): string | null {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m");
  const m = toml.match(re);
  return m?.[1] ?? null;
}
