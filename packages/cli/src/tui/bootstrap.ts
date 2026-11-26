import type { TunnelScreen } from "./types";

// defer ui until hello_ok
export function createBootstrapScreen(): TunnelScreen {
  return {
    setMeta() {},
    setStatus() {},
    addRequest() {},
    clearRequests() {},
    async unmount() {},
  };
}
