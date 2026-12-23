# Security Model

Orchestra is an unofficial community `trusted-worker` plugin. A `trusted-worker` runs as a separate Node process with your OS user permissions outside Orca's sandbox. This document describes every file, host API, and network connection Orchestra uses so you can review it before approving.

## Execution Profile & Capabilities

`orca-plugin.json` declares `execution: "trusted-worker"` with a minimal capability set:

- `workspace:read` — read focused workspace context (`workspace.readContext`) and workspace list (`workspace.list`) to auto-anchor the current workspace on the DAG.
- `workspace:write` — call `workspace.open` and `terminal.focus` exclusively when you click **Focus** or trigger **Orchestra: Focus Next Decision or Failure**.
- `agent:read` — subscribe to `agent.status.changed` events to trigger status refreshes.
- `notifications:show` — optional deduplicated desktop alerts for newly appearing pending decision gates or failed tasks (never replays historical items on startup, reload, or host switch).
- `storage:own` — store per-host hidden run IDs, panel layout preferences (splitter widths, rail visibility, DAG orientation), and seen notification keys.
- `settings:own` — read user preferences (`notifyOnAttention`, `pollIntervalSec`, `defaultOrientation`).

Orchestra does **not** request `terminal:send`, `agent:launch`, `workspace:create`, `secrets:own`, or `history:read`.

## Local Host Runtime Access

For **This computer**, the worker (`src/worker.ts` + `worker/runtime-endpoint.mjs` + `worker/runtime-request.mjs`):

1. Reads `<orca-user-data>/orca-runtime.json` read-only and matches strictly against the parent process PID (`process.ppid`) and `runtimeId`.
2. Connects over the local Unix socket or Windows named pipe using the profile's auth token.
3. Permits only the explicit read/write orchestration RPC allowlist enforced by `worker/orchestra-gateway.mjs`.
4. Retries a locally refused connection at most once and only if the request was never transmitted (`sent === false`) and the owning `runtimeId` is unchanged.

## Saved Remote Servers (E2EE)

For a **saved server**, the worker (`worker/remote-targets.mjs` + `worker/orchestra-remote.cjs`):

1. Reads `<orca-user-data>/orca-environments.json` read-only to enumerate server IDs and display names. It never writes this file and never scans the network.
2. Resolves a selected environment ID to its saved device token and pinned host public key inside the worker, connecting through the preserved end-to-end-encrypted WebSocket client (`worker/orchestra-remote.cjs`).
3. Accepts only `{ kind: "local" }` or `{ kind: "environment", id }` from the panel. URLs, file paths, empty IDs, and arbitrary endpoints are rejected by `admitOrchestraCall`.
4. Sends only `{ kind, id, name, lastUsedAt, requiresTunnel }` to the panel — never endpoints, device tokens, pairing tokens, or host public keys.

## Previewed Writes, Preflight & Receipts

- Every write (`runCreate`, `taskCreate`, `dispatch`, `send`, `gateResolve`) is previewed in the right sheet with exact target host, run ID, operation, parameters, and durable `requestId` before confirmation.
- Immediately before sending a confirmed write, the panel performs a `status.get` orchestration-capability preflight for that specific panel **and** host.
- Preflight tokens are single-use and strictly scoped by `(panelId, hostKey, runtimeId)`. A local preflight never authorizes a remote write, and a runtime restart invalidates the preflight before anything is sent.
- Confirmed writes are **never retried automatically**. If a transport error or server restart makes completion uncertain, Orchestra keeps the durable `requestId` visible for read-only receipt inspection via `orchestration.requestShow`.

## Panel Isolation & IPC Budget

- `src/panels/orchestra.html` is a single self-contained HTML document using inline CSS/JS and Orca's native `--orca-*` theme variables. It loads no remote scripts, stylesheets, or fonts and makes zero external network requests.
- All runtime string values are HTML-escaped before rendering.
- `worker/orchestra-gateway.mjs` deterministically bounds every IPC response strictly under `240 KiB` (well within Orca's `512 KiB` IPC limit).

## Package Provenance

`worker/orchestra-remote.cjs` is the preserved E2EE remote-runtime client built from Orca's `src/shared/remote-runtime` (bundling `ws`, `tweetnacl`, `zod`, and Node built-ins). See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). All other worker and UI code is plain, readable TypeScript, ESM JavaScript, and HTML with zero external runtime dependencies.

## Reporting Security Issues

Please open a private security advisory on `https://github.com/JonesZeng/orca-orchestra` rather than a public issue, and include the plugin version and reproduction steps.
