export type ConnStatus =
  | { kind: "connecting" }
  | { kind: "live" }
  | { kind: "reconnecting"; attempt: number; retryInMs?: number }
  | { kind: "stopped" }
  | { kind: "disconnected"; reason: string };

export type RequestRow = {
  id: string;
  time: string;
  method: string;
  path: string;
  status: string;
  note?: string;
};

export type TunnelMeta = {
  publicUrl: string;
  localUrl: string;
  lanUrl?: string;
  pin?: string | null;
  exclusive?: boolean;
  inspectUrl?: string | null;
  warning?: string | null;
  quiet: boolean;
  version: string;
  qrLines: string[];
  qrVisible: boolean;
};

export type TunnelScreen = {
  setMeta(patch: Partial<TunnelMeta>): void;
  setStatus(status: ConnStatus): void;
  addRequest(row: Omit<RequestRow, "id" | "time"> & { id?: string }): void;
  clearRequests(): void;
  log?(message: string): void;
  warn?(message: string): void;
  error?(message: string): void;
  unmount(): Promise<void>;
};
