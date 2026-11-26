import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");
let code = await readFile(dist, "utf8");
if (!code.startsWith("#!")) {
  code = "#!/usr/bin/env node\n" + code;
  await writeFile(dist, code);
}
try {
  await chmod(dist, 0o755);
} catch {
  /* ignore */
}
console.log("CLI postbuild: shebang ensured");
