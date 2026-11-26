import type { Writable } from "node:stream";

const ESC = "\x1b[";
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export type UiStream = Pick<Writable, "write"> & {
  isTTY?: boolean;
  columns?: number;
};

function envFlag(name: string): boolean {
  const v = process.env[name];
  return v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";
}

export function detectColor(
  stream: UiStream = process.stdout,
): boolean {
  if (envFlag("NO_COLOR")) return false;
  if (envFlag("FORCE_COLOR")) return true;
  return !!stream.isTTY;
}

export function detectInteractive(
  stream: UiStream = process.stdout,
): boolean {
  return !!stream.isTTY;
}

function wrap(enabled: boolean, code: number, text: string): string {
  if (!enabled) return text;
  return `${ESC}${code}m${text}${ESC}0m`;
}

export type Ansi = {
  enabled: boolean;
  dim: (s: string) => string;
  bold: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  red: (s: string) => string;
  cyan: (s: string) => string;
  gray: (s: string) => string;
};

export function createAnsi(enabled: boolean): Ansi {
  return {
    enabled,
    dim: (s) => wrap(enabled, 2, s),
    bold: (s) => wrap(enabled, 1, s),
    green: (s) => wrap(enabled, 32, s),
    yellow: (s) => wrap(enabled, 33, s),
    red: (s) => wrap(enabled, 31, s),
    cyan: (s) => wrap(enabled, 36, s),
    gray: (s) => wrap(enabled, 90, s),
  };
}

export function formatRow(
  label: string,
  value: string,
  labelWidth = 7,
): string {
  const pad = label.padEnd(labelWidth, " ");
  return `  ${pad} →  ${value}`;
}

export function formatHttpLog(
  method: string,
  path: string,
  status: number,
  note?: string,
): string {
  const suffix = note ? ` (${note})` : "";
  return `  ${method.padEnd(6, " ")} ${path}  → ${status}${suffix}`;
}

export function humanDisconnect(reason: string): string {
  const m = reason.toLowerCase();
  if (m === "socket closed" || m.includes("socket closed")) {
    return "edge closed connection";
  }
  if (m === "socket error" || m.includes("socket error")) {
    return "socket error";
  }
  if (m.includes("protocol")) {
    return "protocol mismatch — run `beam update`, then restart the tunnel";
  }
  if (m === "exclusive" || m.includes("exclusive")) {
    return "tunnel locked (−e) — another beam client is already connected";
  }
  if (m === "replaced" || m.includes("replaced")) {
    return "replaced by another beam client";
  }
  if (m === "unauthorized" || m.includes("unauthorized")) {
    return "unauthorized — check BEAM_AUTH_TOKEN / re-run init";
  }
  return reason;
}

export type StatusLineOptions = {
  out?: UiStream;
  err?: UiStream;
  interactive?: boolean;
  color?: boolean;
  spinnerMs?: number;
};

export class StatusLine {
  private readonly out: UiStream;
  private readonly err: UiStream;
  private readonly interactive: boolean;
  readonly ansi: Ansi;
  private text = "";
  private spinning = false;
  private frame = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private visible = false;
  private readonly spinnerMs: number;

  constructor(opts: StatusLineOptions = {}) {
    this.out = opts.out ?? process.stdout;
    this.err = opts.err ?? process.stderr;
    this.interactive =
      opts.interactive ?? detectInteractive(this.out);
    this.ansi = createAnsi(opts.color ?? detectColor(this.out));
    this.spinnerMs = opts.spinnerMs ?? 80;
  }

  get isInteractive(): boolean {
    return this.interactive;
  }

  set(text: string, opts: { spin?: boolean } = {}): void {
    this.text = text;
    if (opts.spin) this.startSpinner();
    else this.stopSpinner();
    this.render();
  }

  clear(): void {
    this.stopSpinner();
    this.text = "";
    if (this.visible && this.interactive) {
      this.clearLine();
      this.out.write("\n");
      this.visible = false;
    }
  }

  hide(): void {
    if (this.visible && this.interactive) {
      this.clearLine();
      this.visible = false;
    }
  }

  show(): void {
    if (this.interactive && this.text) this.render();
  }

  log(message: string): void {
    this.hide();
    this.out.write(`${message}\n`);
    this.show();
  }

  warn(message: string): void {
    this.hide();
    this.err.write(`${message}\n`);
    this.show();
  }

  error(message: string): void {
    this.hide();
    this.err.write(`${message}\n`);
    this.show();
  }

  blank(): void {
    this.log("");
  }

  row(label: string, value: string, labelWidth = 7): void {
    this.log(formatRow(label, value, labelWidth));
  }

  ok(message: string): void {
    this.log(this.ansi.green(message));
  }

  private startSpinner(): void {
    if (!this.interactive) return;
    if (this.timer) return;
    this.spinning = true;
    this.timer = setInterval(() => {
      this.frame = (this.frame + 1) % SPINNER_FRAMES.length;
      this.render();
    }, this.spinnerMs);
    if (typeof this.timer === "object" && "unref" in this.timer) {
      this.timer.unref();
    }
  }

  private stopSpinner(): void {
    this.spinning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private render(): void {
    if (!this.text) return;
    if (!this.interactive) {
      this.out.write(`${this.decorate(this.text)}\n`);
      return;
    }
    const line = this.decorate(this.text);
    this.out.write(`\r${ESC}2K${line}`);
    this.visible = true;
  }

  private decorate(text: string): string {
    if (this.spinning && this.interactive) {
      const frame = SPINNER_FRAMES[this.frame] ?? "⠋";
      return `${this.ansi.cyan(frame)} ${text}`;
    }
    return text;
  }

  private clearLine(): void {
    this.out.write(`\r${ESC}2K`);
  }
}

export const ui = new StatusLine();

export function printBanner(
  entries: Array<[string, string]>,
  line: StatusLine = ui,
): void {
  line.blank();
  const width = Math.max(7, ...entries.map(([l]) => l.length));
  for (const [label, value] of entries) {
    line.row(label, value, width);
  }
  line.blank();
}

