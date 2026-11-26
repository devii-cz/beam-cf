import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = "__BEAM_BUNDLE_ID__";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const distIndex = join(root, "dist", "index.js");
const cliAssets = join(root, "..", "cli", "assets", "worker");

await mkdir(cliAssets, { recursive: true });

let code = await readFile(distIndex, "utf8");
if (!code.includes("cloudflare:workers")) {
  console.warn(
    "Warning: built worker may be missing cloudflare:workers import",
  );
}

const bundleId = createHash("sha256").update(code).digest("hex").slice(0, 12);
if (!code.includes(PLACEHOLDER)) {
  console.warn(
    `Warning: worker bundle missing ${PLACEHOLDER} — health skew detection will not work`,
  );
} else {
  code = code.split(PLACEHOLDER).join(bundleId);
}

await writeFile(distIndex, code);
await copyFile(distIndex, join(cliAssets, "index.js"));

await writeFile(
  join(cliAssets, "metadata.json"),
  JSON.stringify(
    {
      main_module: "index.js",
      compatibility_date: "2025-11-25",
      compatibility_flags: [],
      bundleId,
    },
    null,
    2,
  ),
);

console.log(
  `Worker artifact copied to packages/cli/assets/worker (bundle ${bundleId})`,
);
