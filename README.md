# Orchestra for Orca

> **Unofficial community plugin.** Orchestra is maintained by independent contributors and is not an official Stably / Orca product.

**See and steer every Orca orchestration run — from one calm, resizable panel.**

[![Version](https://img.shields.io/badge/version-0.3.0-59636e?style=flat-square)](https://github.com/JonesZeng/orca-orchestra/releases)
[![License](https://img.shields.io/badge/license-MIT-59636e?style=flat-square)](LICENSE)
[![Orca](https://img.shields.io/badge/Orca-%E2%89%A5%201.4.291-59636e?style=flat-square)](https://github.com/stablyai/orca)

![Orchestra v0.3.0: Calm Editorial DAG canvas and unified write-preview sheet](assets/cover.png)

Orchestra brings your entire Orca orchestration workflow into one panel: an infinite pan-and-zoom task DAG, resizable and hideable sidebars, per-host run hiding, current-workspace auto-anchoring with one-click focus, a compact status bar summary with deduplicated alerts, and a unified Action & Write Preview sheet where every mutation is preflight-checked, previewed with its exact target, confirmed by you, and recorded with a durable `requestId` receipt.

## Install

**Requires Orca desktop 1.4.291 or newer.**

1. Open **Settings → Plugins** and enable plugins if turned off.
2. Choose **Add plugin → From a Git URL…** and enter:
   `https://github.com/JonesZeng/orca-orchestra.git#v0.3.0`
3. Review the **trusted-worker** profile and minimal capabilities listed below, approve them, and open **Orchestra** in the right sidebar.

Orca derives the install identity from the repository owner (`joneszeng.orchestra`), so existing `v0.2.x` installs upgrade seamlessly in place.

## What is new in v0.3.0

- **Infinite Pan & Zoom DAG Canvas (Vertical & Horizontal).** Drag to pan, wheel/trackpad to zoom around the cursor (`35%–220%`), double-click or press `0` to auto-Fit with zero clipped nodes, and toggle the interactive monochrome Minimap.
- **Draggable 3-Column Splitters & Full-Bleed Mode.** Resize the Left Run Rail (`160–340px`) and Right Action & Preview Sheet (`280–560px`) with double-click reset, or independently hide either side (`[` / `]`) for a 100% full-bleed DAG canvas.
- **Per-Host Run Hiding & Restoring (Issue #2).** Hide completed or noisy runs per host (`This computer` or each saved server) and restore any hidden run in one click; persisted in plugin storage (`storage:own`).
- **Unified Action & Write Preview Sheet.** Inspect dependencies, resolve pending decision gates, dispatch ready tasks, send high-priority worker interventions, create runs/tasks, read live worker output, and look up durable `requestId` receipts in one view.
- **Bidirectional Workspace Anchoring & Focus.** Automatically detects when the active Orca workspace belongs to a running orchestration task and lets you **Locate** it on the DAG or **Focus** its workspace/terminal across local and paired hosts.
- **Global Next Attention Triage (`Mod+Alt+Shift+O`) & Status Bar.** Jump straight to the next pending decision gate or failed task from anywhere in Orca, backed by a lightweight status bar summary and deduplicated desktop alerts that never replay historical items on startup, reload, or host switch.
- **Responsive Narrow Sidebar (`< 520px`).** Auto-switches to clean vertical **Flow** triage cards with inline write previews, a **Flow | Graph** toggle (full pan/zoom inside 400px), and a slide-over Inspector drawer (`Esc` to close).
- **Standalone Light-Build Repository.** Zero Orca monorepo checkout and zero external npm runtime dependencies for new code (only the preserved E2EE remote-runtime client in `worker/orchestra-remote.cjs`).

| Light Theme DAG & Write Preview | Dark Theme 10-Node DAG |
| --- | --- |
| ![Orchestra light theme](assets/screenshots/01-dag-light.png) | ![Orchestra dark theme](assets/screenshots/02-dag-dark.png) |

| Horizontal Full-Bleed & Preview | Narrow Sidebar (Flow & Graph) |
| --- | --- |
| ![Horizontal full-bleed layout](assets/screenshots/03-fullbleed-and-preview.png) | ![Narrow Orca sidebar](assets/screenshots/04-narrow-sidebar.png) |

## Keyboard Shortcuts

| Shortcut | Scope | Action |
| --- | --- | --- |
| `Mod+Alt+Shift+O` | Global (Orca) | Focus next pending decision gate or failed task (`orchestra.nextAttention`) |
| `[` | Panel | Toggle Left Run Rail visibility |
| `]` | Panel | Toggle Right Action & Preview Sheet visibility |
| `0` | Panel | Fit entire DAG to viewport |
| `Escape` | Narrow panel | Close slide-over Inspector drawer |

## Permissions & Capabilities

Orchestra requests only the minimum capabilities needed for its features (no `terminal:send`, no `agent:launch`, no `workspace:create`):

| Capability | Why it is requested |
| --- | --- |
| `workspace:read` | Read focused workspace context and workspace list across local/paired hosts for auto-anchoring |
| `workspace:write` | Exclusively for one-click `workspace.open` and `terminal.focus` when you click **Focus** or run **Next Attention** |
| `agent:read` | Receive `agent.status.changed` events to refresh orchestration status promptly |
| `notifications:show` | Optional deduplicated desktop alerts for newly appearing decision gates or failed tasks |
| `storage:own` | Persist per-host hidden run IDs, splitter widths, sidebar visibility, DAG orientation, and seen notification keys |
| `settings:own` | Read plugin settings (`notifyOnAttention`, `pollIntervalSec`, `defaultOrientation`) |

## Data Accessed & Privacy

Orchestra runs locally inside your Orca instance with **zero telemetry, zero analytics, and zero external HTTP requests**:

- **Exact local files read by the worker:**
  - `<orca-user-data>/orca-runtime.json` — read-only, matched strictly by parent PID (`process.ppid`) and `runtimeId` to connect to the owning local Orca runtime socket/pipe.
  - `<orca-user-data>/orca-environments.json` — read-only when listing or connecting to servers you already saved under **Settings → Remote Orca Servers**. Orchestra never modifies this file and never scans the network.
- **Exact runtime RPC allowlist (`worker/orchestra-gateway.mjs`):**
  - Read RPCs: `status.get`, `orchestration.runList`, `orchestration.runShow`, `orchestration.taskList`, `orchestration.gateList`, `orchestration.workerList`, `orchestration.workerRead`, `orchestration.requestShow` (plus `orchestration.dispatch` with `dryRun: true`).
  - Confirmed write RPCs (only after preview + per-panel/per-host `status.get` preflight + durable `requestId`): `orchestration.runCreate`, `orchestration.taskCreate`, `orchestration.dispatch`, `orchestration.send`, `orchestration.gateResolve`.
- **Never sent to the panel:** Pairing tokens, device tokens, endpoints, host public keys, and local runtime auth tokens stay strictly inside the worker process and are never exposed to `src/panels/orchestra.html`.
- **IPC budget guard:** Every response from the worker is deterministically bounded strictly below `240 KiB` (well within Orca's `512 KiB` IPC limit).
- Read the complete security model in [docs/SECURITY.md](docs/SECURITY.md).

## Development & Verification

Orchestra v0.3.0 is a standalone light-build TypeScript plugin (Node 24 native TS stripping, zero Orca monorepo checkout required):

```sh
orca plugin types . --json
npx tsc --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
node scripts/audit-ui.mjs
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for architecture and release details.

## License

MIT. Third-party attributions for the bundled E2EE remote-runtime client (`worker/orchestra-remote.cjs`) are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

[简体中文说明](README.zh-CN.md)
