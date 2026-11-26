import { createHash } from "node:crypto";
import { PROTOCOL_VERSION } from "@devii-cz/beam-protocol";

const PLACEHOLDER = "__BEAM_BUNDLE_ID__";

export function workerBundleIdFromJs(workerJs: string): string {
  const m = workerJs.match(
    /WORKER_BUNDLE_ID\s*=\s*["']([a-f0-9]{12}|__BEAM_BUNDLE_ID__)["']/,
  );
  if (m?.[1] && m[1] !== PLACEHOLDER) return m[1];
  return createHash("sha256").update(workerJs).digest("hex").slice(0, 12);
}

export type BeamHealthJson = {
  ok?: boolean;
  connected?: boolean;
  protocolVersion?: number;
  bundleId?: string;
};

export type SkewCheck = {
  kind: "ok" | "outdated" | "unknown";
  message: string;
  edgeProtocol?: number;
  edgeBundleId?: string;
  expectedProtocol: number;
  expectedBundleId: string;
};

export function assessWorkerSkew(
  health: BeamHealthJson | null,
  expectedBundleId: string,
): SkewCheck {
  const expectedProtocol = PROTOCOL_VERSION;
  if (!health) {
    return {
      kind: "unknown",
      message: "Worker health unreachable — cannot verify edge version",
      expectedProtocol,
      expectedBundleId,
    };
  }
  if (
    typeof health.protocolVersion !== "number" ||
    typeof health.bundleId !== "string" ||
    !health.bundleId ||
    health.bundleId === PLACEHOLDER
  ) {
    return {
      kind: "outdated",
      message:
        "Worker health missing version fields — edge is likely outdated. Run `beam update`.",
      expectedProtocol,
      expectedBundleId,
      edgeProtocol: health.protocolVersion,
      edgeBundleId: health.bundleId,
    };
  }
  if (health.protocolVersion !== expectedProtocol) {
    return {
      kind: "outdated",
      message: `Protocol mismatch: edge v${health.protocolVersion}, CLI v${expectedProtocol} — run \`beam update\`.`,
      expectedProtocol,
      expectedBundleId,
      edgeProtocol: health.protocolVersion,
      edgeBundleId: health.bundleId,
    };
  }
  if (health.bundleId !== expectedBundleId) {
    return {
      kind: "outdated",
      message: `Worker bundle mismatch (edge ${health.bundleId}, CLI ${expectedBundleId}) — run \`beam update\`.`,
      expectedProtocol,
      expectedBundleId,
      edgeProtocol: health.protocolVersion,
      edgeBundleId: health.bundleId,
    };
  }
  return {
    kind: "ok",
    message: `edge in sync (protocol v${expectedProtocol}, bundle ${expectedBundleId})`,
    expectedProtocol,
    expectedBundleId,
    edgeProtocol: health.protocolVersion,
    edgeBundleId: health.bundleId,
  };
}

export async function fetchBeamHealth(
  healthBase: string,
): Promise<BeamHealthJson | null> {
  try {
    const healthUrl = `${healthBase.replace(/\/$/, "")}/_beam/health`;
    const res = await fetch(healthUrl, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    return (await res.json()) as BeamHealthJson;
  } catch {
    return null;
  }
}
