import {
  createInterface,
  emitKeypressEvents,
  type Key,
} from "node:readline";
import { createInterface as createInterfacePromises } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Writable } from "node:stream";

export async function ask(
  question: string,
  opts?: { default?: string; secret?: boolean },
): Promise<string> {
  const suffix = opts?.default ? ` [${opts.default}]` : "";
  const prompt = `${question}${suffix}: `;

  if (opts?.secret) {
    const value = await askSecret(prompt);
    return value.trim() || opts.default || "";
  }

  const rl = createInterfacePromises({ input, output });
  try {
    const answer = await rl.question(prompt);
    return answer.trim() || opts?.default || "";
  } finally {
    rl.close();
  }
}

async function askSecret(prompt: string): Promise<string> {
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    return askSecretMuted(prompt);
  }

  await new Promise<void>((resolve) => setImmediate(resolve));

  output.write(prompt);

  const wasRaw = input.isRaw;
  emitKeypressEvents(input);
  input.setRawMode(true);
  if (input.isPaused()) input.resume();

  return new Promise<string>((resolve, reject) => {
    let value = "";
    let settled = false;

    const cleanup = () => {
      input.off("keypress", onKeypress);
      try {
        input.setRawMode(wasRaw);
      } catch {
        /* ignore */
      }
    };

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onKeypress = (str: string | undefined, key: Key) => {
      if (key.ctrl && key.name === "c") {
        finish(() => {
          output.write("\n");
          reject(new Error("Cancelled"));
        });
        return;
      }

      if (key.name === "return" || key.name === "enter") {
        finish(() => {
          output.write("\n");
          resolve(value);
        });
        return;
      }

      if (key.name === "backspace" || key.name === "delete") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          output.write("\b \b");
        }
        return;
      }

      if (key.name === "escape" || key.meta) return;
      if (!str) return;

      for (const ch of str) {
        const code = ch.charCodeAt(0);
        if (code < 0x20 || code === 0x7f) continue;
        value += ch;
        output.write("*");
      }
    };

    input.on("keypress", onKeypress);
  });
}

async function askSecretMuted(prompt: string): Promise<string> {
  const muted = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  output.write(prompt);
  const rl = createInterface({ input, output: muted, terminal: false });
  try {
    return await new Promise<string>((resolve) => {
      rl.once("line", (line) => resolve(line));
    });
  } finally {
    rl.close();
  }
}

export async function choose(
  question: string,
  choices: { label: string; value: string }[],
): Promise<string> {
  console.log(question);
  choices.forEach((c, i) => console.log(`  ${i + 1}) ${c.label}`));
  for (;;) {
    const raw = await ask("Select");
    const idx = Number(raw) - 1;
    if (Number.isInteger(idx) && idx >= 0 && idx < choices.length) {
      return choices[idx]!.value;
    }
    const byValue = choices.find((c) => c.value === raw || c.label === raw);
    if (byValue) return byValue.value;
    console.log("Invalid selection.");
  }
}

export async function confirm(question: string, def = false): Promise<boolean> {
  const hint = def ? "Y/n" : "y/N";
  const raw = (await ask(`${question} (${hint})`)).toLowerCase();
  if (!raw) return def;
  return raw === "y" || raw === "yes";
}
