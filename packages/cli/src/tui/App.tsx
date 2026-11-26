import React, { useMemo, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import type { ConnStatus, RequestRow, TunnelMeta } from "./types";

export type AppProps = {
  meta: TunnelMeta;
  status: ConnStatus;
  requests: RequestRow[];
  onQuit: () => void;
  onOpenInspect: () => void;
  onOpenPublic: () => void;
  onClear: () => void;
};

function statusView(status: ConnStatus): { label: string; color: string } {
  switch (status.kind) {
    case "connecting":
      return { label: "◌ connecting…", color: "cyan" };
    case "live":
      return { label: "● live", color: "green" };
    case "reconnecting": {
      const attempt = String(status.attempt).padStart(2, " ");
      const base = `↻ reconnecting…  attempt ${attempt}`;
      const label =
        status.retryInMs != null
          ? `${base} · retry in ${formatRetryIn(status.retryInMs)}`
          : base;
      // fixed status width avoids qr reflow
      return { label: padStatus(label), color: "yellow" };
    }
    case "stopped":
      return { label: "○ stopped", color: "gray" };
    case "disconnected":
      return { label: `✕ ${status.reason}`, color: "red" };
  }
}

function statusColor(code: string): string | undefined {
  const n = Number(code);
  if (!Number.isFinite(n)) return "cyan";
  if (n >= 500) return "red";
  if (n >= 400) return "yellow";
  if (n >= 200 && n < 300) return "green";
  return undefined;
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Box>
      <Box width={11} flexShrink={0}>
        <Text dimColor>{label}</Text>
      </Box>
      <Box flexGrow={1}>{children}</Box>
    </Box>
  );
}

function QrPanel({
  lines,
  hasPin,
}: {
  lines: string[];
  hasPin: boolean;
}): React.ReactElement {
  const width = Math.max(1, ...lines.map((l) => l.length));
  return (
    <Box flexDirection="column" marginTop={1} flexShrink={0} width={width}>
      <Text dimColor>QR{hasPin ? " · with pin" : ""} · scan to open</Text>
      <Box flexDirection="column" width={width} flexShrink={0}>
        {lines.map((line, i) => (
          <Box key={i} width={width} flexShrink={0}>
            <Text wrap="truncate">{line.padEnd(width, " ")}</Text>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export function App({
  meta,
  status,
  requests,
  onQuit,
  onOpenInspect,
  onOpenPublic,
  onClear,
}: AppProps): React.ReactElement {
  const { exit } = useApp();
  const hasQr = meta.qrLines.length > 0;
  const [showQr, setShowQr] = useState(meta.qrVisible && hasQr);

  useInput((input, key) => {
    if (input === "q" || key.escape) {
      onQuit();
      exit();
      return;
    }
    if (input === "i") {
      onOpenInspect();
      return;
    }
    if (input === "o") {
      onOpenPublic();
      return;
    }
    if (input === "c") {
      onClear();
      return;
    }
    if (input === "r") {
      if (hasQr) setShowQr((v) => !v);
    }
  });

  const st = statusView(status);
  const shown = useMemo(() => requests.slice(-5), [requests]);

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor="cyan"
        paddingX={2}
        paddingY={1}
      >
        <Box marginBottom={1}>
          <Text bold color="cyan">
            beam
          </Text>
          <Text dimColor> v{meta.version}</Text>
        </Box>

        <Box flexDirection="column">
          <Row label="url">
            <Text wrap="truncate">{meta.publicUrl}</Text>
          </Row>
          {meta.inspectUrl ? (
            <Row label="inspect">
              <Text dimColor wrap="truncate">
                {meta.inspectUrl}
              </Text>
            </Row>
          ) : null}
          {meta.lanUrl ? (
            <Row label="lan">
              <Text dimColor wrap="truncate">
                {meta.lanUrl}
              </Text>
            </Row>
          ) : null}
          {meta.pin ? (
            <Row label="pin">
              <Text>{meta.pin}</Text>
            </Row>
          ) : null}
          {meta.exclusive ? (
            <Row label="mode">
              <Text>exclusive</Text>
            </Row>
          ) : null}
        </Box>

        <Box marginTop={1} width={STATUS_WIDTH} flexShrink={0}>
          <Text
            wrap="truncate"
            color={
              st.color as "green" | "yellow" | "cyan" | "red" | "gray"
            }
          >
            {st.label}
          </Text>
        </Box>

        {meta.warning ? (
          <Box marginTop={1}>
            <Text color="yellow">{meta.warning}</Text>
          </Box>
        ) : null}

        {showQr && hasQr ? (
          <QrPanel lines={meta.qrLines} hasPin={!!meta.pin} />
        ) : null}
      </Box>

      <Box marginTop={1} flexDirection="column">
        <Box>
          <Text bold>Requests</Text>
          <Text dimColor>
            {"  "}
            {meta.quiet ? "(quiet)" : `${requests.length} total`}
          </Text>
        </Box>

        {meta.quiet ? (
          <Box marginTop={1}>
            <Text dimColor>Traffic hidden — drop --quiet to show requests</Text>
          </Box>
        ) : shown.length === 0 ? (
          <Box marginTop={1}>
            <Text dimColor>Waiting for traffic…</Text>
          </Box>
        ) : (
          <Box marginTop={1} flexDirection="column">
            <Box>
              <Box width={9}>
                <Text dimColor>Time</Text>
              </Box>
              <Box width={8}>
                <Text dimColor>Method</Text>
              </Box>
              <Box width={28}>
                <Text dimColor>Path</Text>
              </Box>
              <Box width={8}>
                <Text dimColor>Status</Text>
              </Box>
              <Text dimColor>Note</Text>
            </Box>
            {shown.map((r) => (
              <Box key={r.id}>
                <Box width={9}>
                  <Text dimColor>{r.time}</Text>
                </Box>
                <Box width={8}>
                  <Text>{r.method}</Text>
                </Box>
                <Box width={28}>
                  <Text>{truncate(r.path, 26)}</Text>
                </Box>
                <Box width={8}>
                  <Text color={statusColor(r.status) as "green"}>
                    {r.status}
                  </Text>
                </Box>
                <Text dimColor>{r.note ?? ""}</Text>
              </Box>
            ))}
          </Box>
        )}
      </Box>

      <Box marginTop={1}>
        <Text dimColor>
          [q] quit  [i] inspect  [o] open url  [c] clear
          {hasQr ? `  [r] qr ${showQr ? "hide" : "show"}` : ""}
        </Text>
      </Box>
    </Box>
  );
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

const STATUS_WIDTH = 48;

function formatRetryIn(ms: number): string {
  return `${String(Math.max(1, Math.ceil(ms / 1000))).padStart(2, " ")}s`;
}

function padStatus(label: string): string {
  if (label.length >= STATUS_WIDTH) return label.slice(0, STATUS_WIDTH);
  return label.padEnd(STATUS_WIDTH, " ");
}
