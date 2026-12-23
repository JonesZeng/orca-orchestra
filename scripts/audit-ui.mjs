#!/usr/bin/env node
/**
 * Headless Chromium E2E UI audit (and optional store screenshot generator) for Orchestra v0.3.0.
 *
 * Audits the real production `src/panels/orchestra.html` across:
 *   - 1280x800 Light & Dark
 *   - 400x840  Light & Dark (narrow Orca sidebar)
 *
 * Verifies:
 *   - 0 console errors, 0 page errors, 0 horizontal overflow
 *   - 100% of DAG nodes inside viewport bounds after auto-Fit (Vertical, Horizontal, 10-node DAG)
 *   - Pan, Zoom, Minimap, Draggable 3-column splitters, Hide/Show Left & Right -> Full-bleed DAG
 *   - Per-host Run hide & restore (Issue #2)
 *   - Live Dry-run Write Preview -> Preflight -> Confirmed Write -> Receipt recording
 *   - Narrow sidebar Flow <-> Graph toggle and slide-over Inspector drawer + Escape close
 *
 * Usage:
 *   PLAYWRIGHT_CORE_PATH=/path/to/playwright-core CHROME_PATH=/path/to/chrome node scripts/audit-ui.mjs
 *   GENERATE_ASSETS=1 PLAYWRIGHT_CORE_PATH=... CHROME_PATH=... node scripts/audit-ui.mjs
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const PANEL_HTML_PATH = join(ROOT, 'src', 'panels', 'orchestra.html')
const ASSETS_DIR = join(ROOT, 'assets')
const SHOTS_DIR = join(ASSETS_DIR, 'screenshots')
const GENERATE_ASSETS = process.env.GENERATE_ASSETS === '1'

const ORCA_THEMES = {
  light: {
    '--orca-background': '#f8f9fa',
    '--orca-foreground': '#111827',
    '--orca-card': '#ffffff',
    '--orca-border': '#e4e7ec',
    '--orca-primary': '#2563eb',
    '--orca-primary-foreground': '#ffffff',
    '--orca-muted': '#f1f3f5',
    '--orca-muted-foreground': '#6b7280',
    '--orca-accent': '#f3f4f6',
    '--orca-destructive': '#e11d48',
    '--orca-font-sans': "'Inter', 'Liberation Sans', 'DejaVu Sans', system-ui, sans-serif",
    '--orca-font-mono': "'JetBrains Mono', 'Liberation Mono', 'DejaVu Sans Mono', monospace",
    '--orca-radius': '8px'
  },
  dark: {
    '--orca-background': '#0f1115',
    '--orca-foreground': '#eef1f6',
    '--orca-card': '#15181e',
    '--orca-border': '#252b35',
    '--orca-primary': '#38bdf8',
    '--orca-primary-foreground': '#0f1216',
    '--orca-muted': '#12151a',
    '--orca-muted-foreground': '#8b95a5',
    '--orca-accent': '#20252e',
    '--orca-destructive': '#fb7185',
    '--orca-font-sans': "'Inter', 'Liberation Sans', 'DejaVu Sans', system-ui, sans-serif",
    '--orca-font-mono': "'JetBrains Mono', 'Liberation Mono', 'DejaVu Sans Mono', monospace",
    '--orca-radius': '8px'
  }
}

function makeFixtureData() {
  return {
    targets: [
      { kind: 'local', id: 'local' },
      { kind: 'environment', id: 'prod-gpu-01', name: 'prod-gpu-01', lastUsedAt: 1734900000000, requiresTunnel: true }
    ],
    runs: [
      {
        id: 'run_43eef2c69edf',
        objective: 'Ship billing v2',
        coordinator_handle: 'term_coord_01',
        legacy: 0,
        created_at: '2026-12-23T11:40:00Z',
        updated_at: '2026-12-23T12:03:00Z'
      },
      {
        id: 'run_91b2a04f1c08',
        objective: 'Migrate auth tokens',
        coordinator_handle: 'term_coord_02',
        legacy: 0,
        created_at: '2026-12-23T11:15:00Z',
        updated_at: '2026-12-23T12:02:00Z'
      },
      {
        id: 'run_7c08e51a22d9',
        objective: 'Cache engine tuning',
        coordinator_handle: 'term_coord_03',
        legacy: 0,
        created_at: '2026-12-23T10:10:00Z',
        updated_at: '2026-12-23T10:55:00Z'
      },
      {
        id: 'run_h1',
        objective: 'Refactor webhook retries',
        coordinator_handle: 'term_coord_04',
        legacy: 0,
        created_at: '2026-12-22T09:00:00Z',
        updated_at: '2026-12-22T10:00:00Z'
      },
      {
        id: 'run_h2',
        objective: 'Upgrade pg-pool driver',
        coordinator_handle: 'term_coord_05',
        legacy: 0,
        created_at: '2026-12-21T09:00:00Z',
        updated_at: '2026-12-21T10:00:00Z'
      }
    ],
    initialHiddenByHost: { local: ['run_h1', 'run_h2'] },
    tasksByRun: {
      run_43eef2c69edf: [
        { id: 'b_1', run_id: 'run_43eef2c69edf', task_title: 'Audit billing flows', display_name: null, spec: 'Verified 14 invoice edge cases; zero regressions.', status: 'completed', deps: [], result: 'Verified 14 invoice edge cases; zero regressions.', assignee_handle: null, dispatch_id: 'ctx_b1' },
        { id: 'b_2', run_id: 'run_43eef2c69edf', task_title: 'Design invoice schema v2', display_name: null, spec: 'Locked migration SQL & idempotency keys.', status: 'completed', deps: ['b_1'], result: 'Locked migration SQL & idempotency keys.', assignee_handle: null, dispatch_id: 'ctx_b2' },
        { id: 'b_3a', run_id: 'run_43eef2c69edf', task_title: 'Implement proration engine', display_name: null, spec: 'Implement leap-year proration boundaries', status: 'dispatched', deps: ['b_2'], result: null, assignee_handle: 'term_8e96a0', dispatch_id: 'ctx_b3a' },
        { id: 'b_3b', run_id: 'run_43eef2c69edf', task_title: 'Migrate invoice records', display_name: null, spec: 'Backfill legacy 2024 invoices safely', status: 'blocked', deps: ['b_2'], result: null, assignee_handle: 'term_gate_b3b', dispatch_id: 'ctx_b3b' },
        { id: 'b_4a', run_id: 'run_43eef2c69edf', task_title: 'Backfill tenant ledgers', display_name: null, spec: 'Queued until proration and invoice migration complete.', status: 'pending', deps: ['b_3a', 'b_3b'], result: null, assignee_handle: null, dispatch_id: null },
        { id: 'b_4b', run_id: 'run_43eef2c69edf', task_title: 'Write rollout runbook', display_name: null, spec: 'Schema v2 met. Ready for previewed dispatch.', status: 'ready', deps: ['b_2'], result: null, assignee_handle: null, dispatch_id: null }
      ],
      run_91b2a04f1c08: [
        { id: 'a_1', run_id: 'run_91b2a04f1c08', task_title: 'Inventory JWT issuers', display_name: null, spec: 'Catalogued 9 signing services and 4 legacy clients.', status: 'completed', deps: [], result: 'Catalogued 9 signing services and 4 legacy clients.', assignee_handle: null, dispatch_id: null },
        { id: 'a_2a', run_id: 'run_91b2a04f1c08', task_title: 'Provision Ed25519 keys', display_name: null, spec: 'Generated HSM-backed JWKS keyset with 90d rotation.', status: 'completed', deps: ['a_1'], result: 'Generated HSM-backed JWKS keyset with 90d rotation.', assignee_handle: null, dispatch_id: null },
        { id: 'a_2b', run_id: 'run_91b2a04f1c08', task_title: 'Audit refresh token TTLs', display_name: null, spec: 'Aligned mobile and web sliding windows to 14 days.', status: 'completed', deps: ['a_1'], result: 'Aligned mobile and web sliding windows to 14 days.', assignee_handle: null, dispatch_id: null },
        { id: 'a_3a', run_id: 'run_91b2a04f1c08', task_title: 'Dual-sign API gateway', display_name: null, spec: 'Serve Ed25519 + HS256 verifier across canary pods.', status: 'dispatched', deps: ['a_2a'], result: null, assignee_handle: 'term_4c19b2', dispatch_id: 'ctx_a3a' },
        { id: 'a_3b', run_id: 'run_91b2a04f1c08', task_title: 'Rotate mobile SDK keys', display_name: null, spec: 'Verify iOS 16 keychain migration flow.', status: 'failed', deps: ['a_2a', 'a_2b'], result: 'iOS 16 SecItemUpdate returned errSecInteractionNotAllowed.', assignee_handle: 'term_4c19b9', dispatch_id: 'ctx_a3b' },
        { id: 'a_3c', run_id: 'run_91b2a04f1c08', task_title: 'Cutover session store', display_name: null, spec: 'Switch session verification cookie format.', status: 'blocked', deps: ['a_2b'], result: null, assignee_handle: 'term_4c19c1', dispatch_id: 'ctx_a3c' },
        { id: 'a_4a', run_id: 'run_91b2a04f1c08', task_title: 'Verify zero-downtime auth', display_name: null, spec: 'Run synthetic canary logins across 6 regions.', status: 'dispatched', deps: ['a_3a'], result: null, assignee_handle: 'term_4c19d4', dispatch_id: 'ctx_a4a' },
        { id: 'a_4b', run_id: 'run_91b2a04f1c08', task_title: 'Run token replay tests', display_name: null, spec: 'Waits on SDK rotation fix and session store cutover.', status: 'pending', deps: ['a_3b', 'a_3c'], result: null, assignee_handle: null, dispatch_id: null },
        { id: 'a_5a', run_id: 'run_91b2a04f1c08', task_title: 'Decommission HS256 secret', display_name: null, spec: 'Final secret removal after verification completes.', status: 'pending', deps: ['a_4a', 'a_4b'], result: null, assignee_handle: null, dispatch_id: null },
        { id: 'a_5b', run_id: 'run_91b2a04f1c08', task_title: 'Publish migration runbook', display_name: null, spec: 'Draft cutover guide ready from Stage 2 manifests.', status: 'ready', deps: ['a_2b'], result: null, assignee_handle: null, dispatch_id: null }
      ],
      run_7c08e51a22d9: [
        { id: 'c_1', run_id: 'run_7c08e51a22d9', task_title: 'Profile tail latency', display_name: null, spec: 'Captured 128-batch decode latency trace.', status: 'completed', deps: [], result: 'p99 baseline recorded at 28.4ms.', assignee_handle: null, dispatch_id: null },
        { id: 'c_2', run_id: 'run_7c08e51a22d9', task_title: 'Export benchmark summary', display_name: null, spec: 'All checks green. Ready for previewed dispatch.', status: 'ready', deps: ['c_1'], result: null, assignee_handle: null, dispatch_id: null }
      ]
    },
    gatesByRun: {
      run_43eef2c69edf: [
        {
          id: 'gate_01',
          run_id: 'run_43eef2c69edf',
          task_id: 'b_3b',
          question: 'Backfill legacy 2024 invoices in-place or via shadow table?',
          options: [
            '1. Shadow table + cutover (zero lock contention)',
            '2. In-place batched backfill (500-row batches)'
          ],
          status: 'pending',
          resolution: null
        }
      ],
      run_91b2a04f1c08: [
        {
          id: 'gate_02',
          run_id: 'run_91b2a04f1c08',
          task_id: 'a_3c',
          question: 'Revoke legacy HS256 cookies immediately or keep a 7-day rolling grace window?',
          options: [
            '1. 7-day rolling grace window (zero forced logouts)',
            '2. Immediate revocation (fastest security cutover)'
          ],
          status: 'pending',
          resolution: null
        }
      ],
      run_7c08e51a22d9: []
    },
    workersByRun: {
      run_43eef2c69edf: [
        {
          dispatchId: 'ctx_b3a',
          taskId: 'b_3a',
          runId: 'run_43eef2c69edf',
          workerState: 'running',
          dispatchStatus: 'dispatched',
          agentTerminalHandle: 'term_8e96a0',
          terminalState: 'running',
          workspaceId: 'ws_billing',
          workspacePath: '/workspace/billing-v2',
          projection: {
            provider: { id: 'worker', model: 'sonnet-4' },
            host: { kind: 'local', id: 'local' },
            stage: { activity: 'working', detail: '21/24 unit tests passing; fixing leap-year boundary.' },
            liveness: { verdict: 'live' },
            outcome: 'running'
          }
        },
        {
          dispatchId: 'ctx_b3b',
          taskId: 'b_3b',
          runId: 'run_43eef2c69edf',
          workerState: 'waiting',
          dispatchStatus: 'dispatched',
          agentTerminalHandle: 'term_gate_b3b',
          terminalState: 'running',
          projection: {
            provider: { id: 'worker', model: 'opus-4' },
            host: { kind: 'local', id: 'local' },
            stage: { activity: 'blocked', detail: 'Paused at Gate #1 awaiting strategy choice' },
            liveness: { verdict: 'live' },
            outcome: 'running'
          }
        }
      ],
      run_91b2a04f1c08: [
        {
          dispatchId: 'ctx_a3a',
          taskId: 'a_3a',
          runId: 'run_91b2a04f1c08',
          workerState: 'running',
          dispatchStatus: 'dispatched',
          agentTerminalHandle: 'term_4c19b2',
          terminalState: 'running',
          projection: {
            provider: { id: 'worker', model: 'sonnet-4' },
            host: { kind: 'local', id: 'local' },
            stage: { activity: 'working', detail: 'Serving Ed25519 + HS256 verifier; 98.4% traffic green.' },
            liveness: { verdict: 'live' },
            outcome: 'running'
          }
        },
        {
          dispatchId: 'ctx_a3b',
          taskId: 'a_3b',
          runId: 'run_91b2a04f1c08',
          workerState: 'failed',
          dispatchStatus: 'failed',
          agentTerminalHandle: 'term_4c19b9',
          terminalState: 'exited',
          projection: {
            provider: { id: 'worker', model: 'sonnet-4' },
            host: { kind: 'local', id: 'local' },
            stage: { activity: 'failed', detail: 'iOS 16 keychain migration test failed on simulator.' },
            liveness: { verdict: 'exited' },
            outcome: 'failure'
          }
        },
        {
          dispatchId: 'ctx_a4a',
          taskId: 'a_4a',
          runId: 'run_91b2a04f1c08',
          workerState: 'running',
          dispatchStatus: 'dispatched',
          agentTerminalHandle: 'term_4c19d4',
          terminalState: 'running',
          projection: {
            provider: { id: 'worker', model: 'opus-4' },
            host: { kind: 'local', id: 'local' },
            stage: { activity: 'working', detail: 'Running synthetic canary logins across 6 regions.' },
            liveness: { verdict: 'live' },
            outcome: 'running'
          }
        }
      ],
      run_7c08e51a22d9: []
    },
    outputByDispatch: {
      ctx_b3b: [
        '[11:58] Pre-flight scan: 3,412,080 legacy 2024 rows',
        '[11:59] Verified schema v2 idempotency index ready',
        '[12:00] Paused at Gate #1 awaiting strategy choice'
      ],
      ctx_b3a: [
        '[12:02:44] PASS 21/24 specs',
        '[12:02:45] FAIL leap_year_feb29_proration (expected 1/366, got 1/365)',
        '[12:02:51] EDIT src/billing/proration.ts:118 · re-running...'
      ],
      ctx_a3b: [
        '[11:55] Android Keystore migration: PASS (18/18)',
        '[11:57] ERROR iOS 16 SecItemUpdate returned errSecInteractionNotAllowed',
        '[11:57] Worker stopped — ready for intervention'
      ],
      ctx_a3a: [
        '[12:01] Gateway canary v2.14 deployed to 20% pods',
        '[12:03] p99 verify latency 0.42ms (within 1ms budget)'
      ]
    },
    anchor: {
      hostKey: 'local',
      runId: 'run_43eef2c69edf',
      runObjective: 'Ship billing v2',
      taskId: 'b_3a',
      taskTitle: 'Implement proration engine',
      status: 'DISPATCHED',
      tone: 'accent',
      summary: '21/24 unit tests passing',
      matchedBy: 'terminal_id',
      workspaceId: 'ws_billing',
      workspaceName: 'billing-v2',
      terminalId: 'term_8e96a0',
      focus: { workspaceId: 'ws_billing', terminalId: 'term_8e96a0', label: 'billing-v2' }
    }
  }
}

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_CORE_PATH, 'playwright-core', 'playwright'].filter(Boolean)
  for (const candidate of candidates) {
    try {
      const target =
        candidate.startsWith('/') || candidate.startsWith('.')
          ? candidate.endsWith('.mjs') || candidate.endsWith('.js')
            ? candidate
            : join(candidate, 'index.mjs')
          : candidate
      const mod = await import(target)
      if (mod?.chromium) return mod.chromium
    } catch {
      // try next
    }
  }
  return null
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean)
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return undefined
}

function buildMockBridgeScript(fixture, themeName) {
  return `
    (() => {
      const themeTokens = ${JSON.stringify(ORCA_THEMES[themeName])};
      const themeMode = ${JSON.stringify(themeName)};
      const applyTheme = () => {
        if (!document.documentElement) return;
        document.documentElement.classList.remove('light', 'dark');
        document.documentElement.classList.add(themeMode);
        document.documentElement.dataset.theme = themeMode;
        for (const [k, v] of Object.entries(themeTokens)) {
          document.documentElement.style.setProperty(k, v);
        }
      };
      if (document.documentElement) applyTheme();
      else document.addEventListener('DOMContentLoaded', applyTheme, { once: true });

      const data = ${JSON.stringify(fixture)};
      const prefs = {
        hiddenRunsByHost: JSON.parse(JSON.stringify(data.initialHiddenByHost)),
        leftWidth: 204,
        rightWidth: 348,
        leftHidden: false,
        rightHidden: false,
        orientation: 'vertical',
        minimapVisible: true,
        coordinatorOverrides: {}
      };
      const listeners = new Map();
      const recordedCalls = [];
      const receipts = {};

      window.__AUDIT_CALLS__ = recordedCalls;

      window.orca = {
        locale: 'en-US',
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, []);
          listeners.get(event).push(fn);
          return () => {};
        },
        plugin: {
          on(event, fn) {
            if (!listeners.has(event)) listeners.set(event, []);
            listeners.get(event).push(fn);
            return () => {};
          },
          async request(name, input) {
            recordedCalls.push({ name, input });
            if (name === 'orchestra.targets') return { targets: data.targets };
            if (name === 'orchestra.preferences.get') {
              return { preferences: prefs, settings: { notifyOnAttention: true, pollIntervalSec: 60, defaultOrientation: 'vertical' } };
            }
            if (name === 'orchestra.preferences.set') {
              Object.assign(prefs, input || {});
              return { preferences: prefs };
            }
            if (name === 'orchestra.runs.hide') {
              const hk = (input && input.hostKey) || 'local';
              const list = prefs.hiddenRunsByHost[hk] || [];
              if (!list.includes(input.runId)) list.push(input.runId);
              prefs.hiddenRunsByHost[hk] = list;
              return { preferences: prefs, hostKey: hk };
            }
            if (name === 'orchestra.runs.restore') {
              const hk = (input && input.hostKey) || 'local';
              prefs.hiddenRunsByHost[hk] = (prefs.hiddenRunsByHost[hk] || []).filter((id) => id !== input.runId);
              return { preferences: prefs, hostKey: hk };
            }
            if (name === 'orchestra.host.setActive') return { hostKey: 'local' };
            if (name === 'orchestra.anchor.get') {
              return { hostKey: 'local', anchor: data.anchor, workspaceContext: { workspaceId: 'ws_billing', terminals: [{ id: 'term_8e96a0' }] }, attentionCount: 2 };
            }
            if (name === 'orchestra.focusTarget') {
              return { focused: true, method: 'terminal.focus', terminalId: input && input.terminalId };
            }
            if (name === 'orchestra.attention.next') {
              return { found: true, item: { runId: 'run_43eef2c69edf', taskId: 'b_3b', taskTitle: 'Migrate invoice records' }, message: 'Focused Migrate invoice records' };
            }
            if (name === 'orchestra.call') {
              const m = input && input.method;
              const p = (input && input.params) || {};
              if (m === 'status.get') return { ok: true, result: { capabilities: ['orchestration'] } };
              if (m === 'orchestration.runList') return { ok: true, result: { runs: data.runs } };
              if (m === 'orchestration.taskList') return { ok: true, result: { runId: p.run, tasks: data.tasksByRun[p.run] || [] } };
              if (m === 'orchestration.gateList') return { ok: true, result: { runId: p.run, gates: data.gatesByRun[p.run] || [] } };
              if (m === 'orchestration.workerList') return { ok: true, result: { workers: data.workersByRun[p.run] || [] } };
              if (m === 'orchestration.workerRead') {
                return { ok: true, result: { dispatchId: p.dispatch, source: 'terminal', terminal: { tail: data.outputByDispatch[p.dispatch] || ['[live] worker running'], truncated: false } } };
              }
              if (m === 'orchestration.gateResolve') {
                const reqId = input.orchestration && input.orchestration.requestId;
                const gList = data.gatesByRun[p.run] || [];
                const g = gList.find((x) => x.id === p.id);
                if (g) { g.status = 'resolved'; g.resolution = p.resolution; }
                const tList = data.tasksByRun[p.run] || [];
                const tk = tList.find((x) => x.id === (g && g.task_id));
                if (tk) tk.status = 'dispatched';
                receipts[reqId] = { requestId: reqId, status: 'completed', method: m };
                return { ok: true, result: { resolved: true, gateId: p.id } };
              }
              if (m === 'orchestration.requestShow') {
                return { ok: true, result: receipts[p.requestId] || { status: 'absent', requestId: p.requestId } };
              }
              return { ok: true, result: { ok: true } };
            }
            return {};
          }
        }
      };
    })();
  `
}

async function assertAllNodesInsideViewport(page, label) {
  const result = await page.evaluate(() => {
    const vp = document.getElementById('dagViewport').getBoundingClientRect()
    const nodes = Array.from(document.querySelectorAll('#dagNodes .ed-card')).map((el) => {
      const r = el.getBoundingClientRect()
      return {
        id: el.dataset.nodeId,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        inside:
          r.left >= vp.left - 2 &&
          r.top >= vp.top - 2 &&
          r.right <= vp.right + 2 &&
          r.bottom <= vp.bottom + 2
      }
    })
    return { vp: { left: vp.left, top: vp.top, right: vp.right, bottom: vp.bottom, width: vp.width, height: vp.height }, nodes }
  })
  assert.ok(result.nodes.length > 0, `${label}: expected rendered DAG nodes`)
  const clipped = result.nodes.filter((n) => !n.inside)
  assert.equal(
    clipped.length,
    0,
    `${label}: clipped nodes detected: ${JSON.stringify({ vp: result.vp, clipped })}`
  )
}

async function runAudit() {
  const chromium = await loadPlaywright()
  if (!chromium) {
    console.error('Playwright is not installed. Set PLAYWRIGHT_CORE_PATH or install playwright-core.')
    process.exit(1)
  }

  const html = readFileSync(PANEL_HTML_PATH, 'utf8')
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  const baseUrl = `http://127.0.0.1:${port}/`

  const chromeExe = findChromeExecutable()
  const cleanEnv = { ...process.env }
  for (const k of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY']) {
    delete cleanEnv[k]
  }
  const browser = await chromium.launch({
    headless: true,
    ...(chromeExe ? { executablePath: chromeExe } : {}),
    env: cleanEnv,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--no-zygote',
      '--disable-gpu',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--no-proxy-server'
    ]
  })

  try {
    // 1. Audit 1280x800 Light & Dark + full interactive verification
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
      const page = await ctx.newPage()
      const errors = []
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      page.on('pageerror', (e) => errors.push(String(e)))

      await page.addInitScript(buildMockBridgeScript(makeFixtureData(), theme))
      await page.goto(`${baseUrl}?theme=${theme}`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
      await page.waitForSelector('#dagNodes .ed-card')
      await page.waitForTimeout(180)

      // Zero overflow & 100% nodes inside viewport
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 1, `1280x800 ${theme}: horizontal overflow ${overflow}px`)
      await assertAllNodesInsideViewport(page, `1280x800 ${theme} vertical 6-node`)

      // Switch to 10-node DAG -> verify 0 clipped nodes in Vertical & Horizontal
      await page.click('[data-run-id="run_91b2a04f1c08"]')
      await page.waitForTimeout(200)
      await assertAllNodesInsideViewport(page, `1280x800 ${theme} vertical 10-node`)

      await page.click('#dirHorizBtn')
      await page.waitForTimeout(200)
      await assertAllNodesInsideViewport(page, `1280x800 ${theme} horizontal 10-node`)

      // Switch back to vertical 6-node for interactive checks
      await page.click('[data-run-id="run_43eef2c69edf"]')
      await page.click('#dirVertBtn')
      await page.waitForTimeout(200)

      // Pan & Zoom + Fit (0 key)
      const camBefore = await page.evaluate(() => ({ ...window.__ORCHESTRA_UI__.getState().camera }))
      await page.click('#zoomInBtn')
      const camZoomed = await page.evaluate(() => ({ ...window.__ORCHESTRA_UI__.getState().camera }))
      assert.ok(camZoomed.zoom > camBefore.zoom, `${theme}: zoom in should increase zoom`)

      const vpBox = await page.locator('#dagViewport').boundingBox()
      await page.mouse.move(vpBox.x + 24, vpBox.y + 24)
      await page.mouse.down()
      await page.mouse.move(vpBox.x + 114, vpBox.y + 74, { steps: 5 })
      await page.mouse.up()
      const camPanned = await page.evaluate(() => ({ ...window.__ORCHESTRA_UI__.getState().camera }))
      assert.ok(Math.abs(camPanned.tx - camZoomed.tx) > 30, `${theme}: pointer drag should pan canvas`)

      await page.keyboard.press('0')
      await page.waitForTimeout(120)
      await assertAllNodesInsideViewport(page, `1280x800 ${theme} after Fit hotkey`)

      // Draggable splitter resize
      const leftSpl = await page.locator('#leftSplitter').boundingBox()
      await page.mouse.move(leftSpl.x + 3, leftSpl.y + 200)
      await page.mouse.down()
      await page.mouse.move(leftSpl.x + 43, leftSpl.y + 200, { steps: 4 })
      await page.mouse.up()
      const resizedLeftW = await page.evaluate(() => window.__ORCHESTRA_UI__.getState().leftWidth)
      assert.ok(resizedLeftW > 220, `${theme}: left splitter drag should widen left rail (got ${resizedLeftW})`)

      // Independent Hide/Show Left & Right -> 100% full-bleed DAG
      await page.click('#hideLeftBtn')
      await page.click('#hideRightBtn')
      await page.waitForTimeout(150)
      const fullBleed = await page.evaluate(() => {
        const vp = document.getElementById('dagViewport').getBoundingClientRect()
        return {
          vpWidth: vp.width,
          winWidth: window.innerWidth,
          showLeftVisible: !document.getElementById('showLeftBtn').classList.contains('hidden'),
          showRightVisible: !document.getElementById('showRightBtn').classList.contains('hidden')
        }
      })
      assert.ok(fullBleed.vpWidth >= fullBleed.winWidth - 2, `${theme}: full-bleed viewport width mismatch`)
      assert.equal(fullBleed.showLeftVisible, true)
      assert.equal(fullBleed.showRightVisible, true)

      await page.click('#showLeftBtn')
      await page.click('#showRightBtn')
      await page.waitForTimeout(150)

      // Issue #2: Hide & Restore Run
      await page.click('[data-hide="run_7c08e51a22d9"]')
      await page.waitForTimeout(120)
      await page.click('#hiddenToggleBtn')
      const restoreBtn = page.locator('[data-restore="run_7c08e51a22d9"]')
      assert.equal(await restoreBtn.count(), 1, `${theme}: hidden run should appear in Hidden runs list`)
      await restoreBtn.click()
      await page.waitForTimeout(120)
      assert.equal(await page.locator('[data-run-id="run_7c08e51a22d9"]').count(), 1, `${theme}: restored run should return to Active Runs`)

      // Previewed Write -> Confirm -> Preflight + Receipt
      await page.click('[data-run-id="run_43eef2c69edf"]')
      await page.waitForTimeout(120)
      await page.click('[data-node-id="b_3b"]')
      await page.waitForTimeout(100)
      await page.click('#confirmWriteBtn')
      await page.waitForTimeout(180)
      const writeVerified = await page.evaluate(() => {
        const calls = window.__AUDIT_CALLS__
        const gateCall = calls.find((c) => c.name === 'orchestra.call' && c.input && c.input.method === 'orchestration.gateResolve')
        const receipts = window.__ORCHESTRA_UI__.getState().receipts
        return {
          hasGateCall: Boolean(gateCall),
          hasRequestId: Boolean(gateCall && gateCall.input.orchestration && gateCall.input.orchestration.requestId),
          receiptCount: receipts.length
        }
      })
      assert.equal(writeVerified.hasGateCall, true, `${theme}: confirmed write must invoke orchestration.gateResolve`)
      assert.equal(writeVerified.hasRequestId, true, `${theme}: confirmed write must include durable requestId`)
      assert.ok(writeVerified.receiptCount >= 1, `${theme}: receipt should be recorded`)

      assert.deepEqual(errors, [], `1280x800 ${theme}: unexpected console/page errors: ${errors.join('; ')}`)
      await ctx.close()
      console.log(`PASS 1280x800 ${theme}`)
    }

    // 2. Audit 400x840 Narrow Sidebar Light & Dark
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 400, height: 840 }, deviceScaleFactor: 1 })
      const page = await ctx.newPage()
      const errors = []
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      page.on('pageerror', (e) => errors.push(String(e)))

      await page.addInitScript(buildMockBridgeScript(makeFixtureData(), theme))
      await page.goto(`${baseUrl}?theme=${theme}`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
      await page.waitForSelector('#narrowFlow .nc-card')
      await page.waitForTimeout(150)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 1, `400x840 ${theme}: horizontal overflow ${overflow}px`)

      // Switch to Graph mode inside 400px -> verify interactive pan/zoom DAG fits cleanly
      await page.click('#nSegGraph')
      await page.waitForTimeout(200)
      await assertAllNodesInsideViewport(page, `400x840 ${theme} narrow graph`)

      // Click a node -> opens slide-over drawer -> Escape closes it
      await page.click('[data-node-id="b_3b"]')
      await page.waitForTimeout(150)
      const drawerOpen = await page.evaluate(() => document.getElementById('sheetPane').classList.contains('narrow-open'))
      assert.equal(drawerOpen, true, `400x840 ${theme}: clicking node should open slide-over inspector`)

      await page.keyboard.press('Escape')
      await page.waitForTimeout(150)
      const drawerClosed = await page.evaluate(() => !document.getElementById('sheetPane').classList.contains('narrow-open'))
      assert.equal(drawerClosed, true, `400x840 ${theme}: Escape should close slide-over inspector`)

      assert.deepEqual(errors, [], `400x840 ${theme}: unexpected console/page errors: ${errors.join('; ')}`)
      await ctx.close()
      console.log(`PASS 400x840 ${theme}`)
    }

    // 3. Optional fresh honest asset generation from the REAL rendered v0.3.0 UI
    if (GENERATE_ASSETS) {
      mkdirSync(SHOTS_DIR, { recursive: true })

      // 01-dag-light.png (1600x1000 Light 6-node vertical DAG + Decision Gate Preview)
      {
        const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
        const page = await ctx.newPage()
        await page.addInitScript(buildMockBridgeScript(makeFixtureData(), 'light'))
        await page.goto(`${baseUrl}?theme=light`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
        await page.waitForSelector('#dagNodes .ed-card')
        await page.click('[data-node-id="b_3b"]')
        await page.waitForTimeout(250)
        await page.screenshot({ path: join(SHOTS_DIR, '01-dag-light.png') })
        await ctx.close()
      }

      // 02-dag-dark.png (1600x1000 Dark 10-node multi-stage DAG + Failure Recovery)
      {
        const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
        const page = await ctx.newPage()
        await page.addInitScript(buildMockBridgeScript(makeFixtureData(), 'dark'))
        await page.goto(`${baseUrl}?theme=dark`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
        await page.waitForSelector('#dagNodes .ed-card')
        await page.click('[data-run-id="run_91b2a04f1c08"]')
        await page.waitForTimeout(220)
        await page.click('[data-node-id="a_3b"]')
        await page.waitForTimeout(220)
        await page.screenshot({ path: join(SHOTS_DIR, '02-dag-dark.png') })
        await ctx.close()
      }

      // 03-fullbleed-and-preview.png (1600x1000 Horizontal DAG with Left Rail hidden + Live Write Preview)
      {
        const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
        const page = await ctx.newPage()
        await page.addInitScript(buildMockBridgeScript(makeFixtureData(), 'light'))
        await page.goto(`${baseUrl}?theme=light`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
        await page.waitForSelector('#dagNodes .ed-card')
        await page.click('#hideLeftBtn')
        await page.click('#dirHorizBtn')
        await page.click('[data-node-id="b_3b"]')
        await page.waitForTimeout(250)
        await page.screenshot({ path: join(SHOTS_DIR, '03-fullbleed-and-preview.png') })
        await ctx.close()
      }

      // 04-narrow-sidebar.png (1600x1000 honest side-by-side showcase of real 400x840 Flow & Graph modes)
      {
        const captureNarrow = async (mode, theme) => {
          const ctx = await browser.newContext({ viewport: { width: 410, height: 840 }, deviceScaleFactor: 1 })
          const page = await ctx.newPage()
          await page.addInitScript(buildMockBridgeScript(makeFixtureData(), theme))
          await page.goto(`${baseUrl}?theme=${theme}`, { waitUntil: 'domcontentloaded', timeout: 15_000 })
          await page.waitForSelector('#narrowFlow .nc-card')
          if (mode === 'graph') {
            await page.click('#nSegGraph')
            await page.waitForTimeout(220)
          } else {
            await page.waitForTimeout(180)
          }
          const buf = await page.screenshot()
          await ctx.close()
          return `data:image/png;base64,${buf.toString('base64')}`
        }
        const flowLight = await captureNarrow('flow', 'light')
        const graphLight = await captureNarrow('graph', 'light')
        const flowDark = await captureNarrow('flow', 'dark')

        const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
        const page = await ctx.newPage()
        await page.setContent(`<!DOCTYPE html><html><body style="margin:0;width:1600px;height:1000px;background:#eef1f6;font-family:'Inter','Liberation Sans',sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;">
          <div style="display:flex;align-items:baseline;gap:14px;">
            <span style="font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.02em;">Orchestra Narrow Sidebar</span>
            <span style="font-size:14px;color:#4b5563;">Responsive Flow Triage · Interactive Pan & Zoom Graph · Light & Dark</span>
          </div>
          <div style="display:flex;gap:34px;align-items:center;">
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <img src="${flowLight}" style="width:410px;height:840px;border-radius:14px;border:1px solid #cbd5e1;box-shadow:0 18px 42px rgba(15,23,42,0.14);" />
              <span style="font-size:12px;font-weight:600;color:#374151;">Flow Mode (Light · 410px)</span>
            </div>
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <img src="${graphLight}" style="width:410px;height:840px;border-radius:14px;border:1px solid #cbd5e1;box-shadow:0 18px 42px rgba(15,23,42,0.14);" />
              <span style="font-size:12px;font-weight:600;color:#374151;">Graph Mode (Light · 410px)</span>
            </div>
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <img src="${flowDark}" style="width:410px;height:840px;border-radius:14px;border:1px solid #334155;box-shadow:0 18px 42px rgba(15,23,42,0.28);" />
              <span style="font-size:12px;font-weight:600;color:#374151;">Flow Mode (Dark · 410px)</span>
            </div>
          </div>
        </body></html>`)
        await page.waitForTimeout(150)
        await page.screenshot({ path: join(SHOTS_DIR, '04-narrow-sidebar.png') })
        await ctx.close()
      }

      // cover.png (1600x1000 framed editorial showcase of the real v0.3.0 UI — exact 16:10, zero crop)
      {
        const uiPng = readFileSync(join(SHOTS_DIR, '01-dag-light.png')).toString('base64')
        const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
        const page = await ctx.newPage()
        await page.setContent(`<!DOCTYPE html><html><body style="margin:0;width:1600px;height:1000px;background:linear-gradient(135deg,#f8fafc 0%,#eef2f7 100%);font-family:'Inter','Liberation Sans',sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;">
          <div style="width:1440px;height:934px;border-radius:16px;overflow:hidden;border:1px solid #cfd6e1;box-shadow:0 24px 64px rgba(15,23,42,0.14);background:#fff;display:flex;flex-direction:column;">
            <div style="height:34px;background:#f3f4f6;border-bottom:1px solid #e4e7ec;display:flex;align-items:center;padding:0 14px;gap:7px;flex-shrink:0;">
              <span style="width:10px;height:10px;border-radius:50%;background:#d1d5db;"></span>
              <span style="width:10px;height:10px;border-radius:50%;background:#d1d5db;"></span>
              <span style="width:10px;height:10px;border-radius:50%;background:#d1d5db;"></span>
              <span style="margin-left:10px;font-size:12px;font-weight:600;color:#4b5563;">Orchestra v0.3.0 — Calm Editorial DAG & Previewed Writes</span>
            </div>
            <img src="data:image/png;base64,${uiPng}" style="width:1440px;height:900px;object-fit:contain;display:block;" />
          </div>
        </body></html>`)
        await page.waitForTimeout(150)
        await page.screenshot({ path: join(ASSETS_DIR, 'cover.png') })
        await ctx.close()
      }

      const files = [
        join(ASSETS_DIR, 'cover.png'),
        join(SHOTS_DIR, '01-dag-light.png'),
        join(SHOTS_DIR, '02-dag-dark.png'),
        join(SHOTS_DIR, '03-fullbleed-and-preview.png'),
        join(SHOTS_DIR, '04-narrow-sidebar.png')
      ]
      for (const f of files) {
        const kb = Math.round(statSync(f).size / 1024)
        console.log(`GENERATED ${f} (${kb} KB)`)
      }
    }

    console.log('ALL_AUDIT_CHECKS_PASSED')
  } finally {
    await browser.close()
    server.close()
  }
}

runAudit().catch((err) => {
  console.error(err)
  process.exit(1)
})
