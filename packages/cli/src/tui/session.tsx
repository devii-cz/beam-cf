import React, { useEffect, useState } from "react";
import { render, type Instance } from "ink";
import { App } from "./App";
import type {
  ConnStatus,
  RequestRow,
  TunnelMeta,
  TunnelScreen,
} from "./types";

type Bridge = {
  setMeta: (patch: Partial<TunnelMeta>) => void;
  setStatus: (status: ConnStatus) => void;
  addRequest: (
    row: Omit<RequestRow, "id" | "time"> & { id?: string },
  ) => void;
  clearRequests: () => void;
};

type HostProps = {
  initialMeta: TunnelMeta;
  bridge: { current: Bridge | null };
  onQuit: () => void;
  onOpenInspect: () => void;
  onOpenPublic: () => void;
};

function Host({
  initialMeta,
  bridge,
  onQuit,
  onOpenInspect,
  onOpenPublic,
}: HostProps): React.ReactElement {
  const [meta, setMetaState] = useState(initialMeta);
  const [status, setStatusState] = useState<ConnStatus>({ kind: "connecting" });
  const [requests, setRequests] = useState<RequestRow[]>([]);

  useEffect(() => {
    bridge.current = {
      setMeta: (patch) => setMetaState((m) => ({ ...m, ...patch })),
      setStatus: (next) => setStatusState(next),
      addRequest: (row) => {
        const entry: RequestRow = {
          id:
            row.id ??
            `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
          method: row.method,
          path: row.path,
          status: row.status,
          note: row.note,
        };
        setRequests((prev) => [...prev.slice(-199), entry]);
      },
      clearRequests: () => setRequests([]),
    };
    return () => {
      bridge.current = null;
    };
  }, [bridge]);

  return (
    <App
      meta={meta}
      status={status}
      requests={requests}
      onQuit={onQuit}
      onOpenInspect={onOpenInspect}
      onOpenPublic={onOpenPublic}
      onClear={() => bridge.current?.clearRequests()}
    />
  );
}

export type StartInkOptions = {
  meta: TunnelMeta;
  onQuit: () => void;
  onOpenInspect: () => void;
  onOpenPublic: () => void;
};

export function startInkScreen(opts: StartInkOptions): TunnelScreen {
  const bridge: { current: Bridge | null } = { current: null };
  // alternateScreen avoids qr scrollback spam in cursor terminal
  const instance: Instance = render(
    <Host
      initialMeta={opts.meta}
      bridge={bridge}
      onQuit={opts.onQuit}
      onOpenInspect={opts.onOpenInspect}
      onOpenPublic={opts.onOpenPublic}
    />,
    { exitOnCtrlC: false, alternateScreen: true },
  );

  const call = <K extends keyof Bridge>(
    method: K,
    ...args: Parameters<Bridge[K]>
  ): void => {
    const api = bridge.current;
    if (!api) {
      queueMicrotask(() => {
        const again = bridge.current;
        if (again) {
          (again[method] as (...a: Parameters<Bridge[K]>) => void)(...args);
        }
      });
      return;
    }
    (api[method] as (...a: Parameters<Bridge[K]>) => void)(...args);
  };

  return {
    setMeta: (patch) => call("setMeta", patch),
    setStatus: (status) => call("setStatus", status),
    addRequest: (row) => call("addRequest", row),
    clearRequests: () => call("clearRequests"),
    async unmount() {
      instance.unmount();
      await instance.waitUntilExit();
    },
  };
}
