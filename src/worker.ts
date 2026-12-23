// Orchestra v0.3.0 trusted-worker entrypoint.
// Preserves v0.2.2 local/remote E2EE security invariants (target pinning, per-panel+host
// status.get preflight, durable requestId, zero auto-retry, no credential leaks) while adding:
//   - Per-host hidden runs & layout preference persistence (storage:own)
//   - Current-workspace auto-anchoring & cross-host focus (workspace:read / workspace:write)
//   - Live status bar summary & deduplicated desktop notifications (notifications:show)
//   - Global Next Attention triage (Mod+Alt+Shift+O)

import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  admitOrchestraCall,
  ANSWER_BUDGET_BYTES,
  byteSize,
  shapeOrchestraResult
} from '../worker/orchestra-gateway.mjs'
import {
  createRemoteTargets,
  LOCAL_TARGET,
  type RemoteTargetsClient
} from '../worker/remote-targets.mjs'
import { locateRuntime, type LocatedRuntime } from '../worker/runtime-endpoint.mjs'
import { runtimeRequest } from '../worker/runtime-request.mjs'
import {
  computeNotificationDiff,
  NOTIFIED_STORAGE_KEY,
  parseStoredNotificationKeys
} from './model/notifications.ts'
import {
  createDefaultPreferences,
  getHiddenRunsForHost,
  hideRunForHost,
  normalizeHostKey,
  parseOrientation,
  parsePreferences,
  patchPreferences,
  PREFERENCES_STORAGE_KEY,
  restoreRunForHost
} from './model/preferences.ts'
import {
  collectAttentionQueue,
  formatStatusBarSummary,
  resolveCrossHostWorkspaceId,
  resolveWorkspaceAnchor,
  type WorkspaceContextPayload,
  type WorkspaceHint
} from './model/workspace.ts'
import type {
  AttentionItem,
  FocusTarget,
  OrchestraGateRecord,
  OrchestraLocatePayload,
  OrchestraPreferences,
  OrchestraRunRecord,
  OrchestraSettings,
  OrchestraStatusSummary,
  OrchestraTargetRef,
  OrchestraTaskRecord,
  OrchestraWorkerRecord,
  RunObservedData,
  WorkspaceAnchor
} from './protocol.ts'

export { resolveCrossHostWorkspaceId }

const DEFAULT_SETTINGS: OrchestraSettings = {
  notifyOnAttention: true,
  pollIntervalSec: 3,
  defaultOrientation: 'vertical'
}

const MAX_BACKGROUND_RUNS = 12
const POLL_DEBOUNCE_MS = 350

function getPluginDir(): string {
  try {
    return dirname(dirname(fileURLToPath(import.meta.url)))
  } catch {
    return ''
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `code` is a plugin host error code, which `plugin.request` hands to the panel unchanged. */
function panelError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

function preflightKey(panel: { id?: string } | undefined): string | null {
  const id = panel?.id
  return typeof id === 'string' && id.length > 0 ? id : null
}

/** Writes are confirmed against one target; a local confirmation never authorizes a server write. */
function targetKey(target: OrchestraTargetRef): string {
  return target.kind === 'local' ? 'local' : `environment:${target.id}`
}

function responseRuntimeId(response: unknown): string | null {
  const meta =
    isRecord(response) && isRecord(response._meta)
      ? response._meta
      : null
  return meta && typeof meta.runtimeId === 'string' && meta.runtimeId.length > 0
    ? meta.runtimeId
    : null
}

function parseSettings(raw: Record<string, unknown> | undefined): OrchestraSettings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  const notifyOnAttention =
    typeof raw.notifyOnAttention === 'boolean'
      ? raw.notifyOnAttention
      : DEFAULT_SETTINGS.notifyOnAttention
  const pollNum = Number(raw.pollIntervalSec)
  const pollIntervalSec =
    Number.isFinite(pollNum) && pollNum >= 2 && pollNum <= 60
      ? Math.round(pollNum)
      : DEFAULT_SETTINGS.pollIntervalSec
  const defaultOrientation = parseOrientation(
    raw.defaultOrientation,
    DEFAULT_SETTINGS.defaultOrientation
  )
  return { notifyOnAttention, pollIntervalSec, defaultOrientation }
}

function toJsonValue<T>(value: T): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

export interface OrchestraRuntimeDeps {
  locate: () => Promise<LocatedRuntime | null>
  request: typeof runtimeRequest
  remote: RemoteTargetsClient | null
  disablePolling?: boolean
}

let testDepsOverride: Partial<OrchestraRuntimeDeps> | null = null

/** Allows unit tests to inject deterministic runtime/remote stubs without touching sockets or disk. */
export function __setWorkerDepsForTest(deps: Partial<OrchestraRuntimeDeps> | null): void {
  testDepsOverride = deps
}

let activeTeardown: (() => void) | null = null

/**
 * Answers the panel's `orchestra.call` requests against this Orca's runtime or one saved paired
 * server. A runtime refusal comes back as `{ ok: false, error }`, like every other Orca client
 * sees it; only transport problems reject. The target is pinned per request: a local confirmation
 * never authorizes a server write, and a confirmed write is never retried automatically.
 */
export function createOrchestraCallHandler({
  locate,
  request,
  remote
}: {
  locate: () => Promise<LocatedRuntime | null>
  request: typeof runtimeRequest
  remote: RemoteTargetsClient | null
}) {
  let located: LocatedRuntime | null = null
  // `${panelId}\0${targetKey}` -> runtimeId the panel confirmed with status.get.
  const preflights = new Map<string, string>()

  async function locateTarget(): Promise<LocatedRuntime> {
    if (!located) {
      located = await locate()
    }
    if (!located) {
      throw panelError(
        'unavailable',
        "Could not find this Orca's runtime. Restart Orca and retry."
      )
    }
    return located
  }

  async function refreshSameRuntime(target: LocatedRuntime): Promise<LocatedRuntime> {
    located = null
    let next: LocatedRuntime | null
    try {
      next = await locate()
    } catch {
      next = null
    }
    if (
      !next ||
      next.userDataPath !== target.userDataPath ||
      next.metadata.runtimeId !== target.metadata.runtimeId
    ) {
      throw panelError(
        'unavailable',
        "Orca's runtime changed while this request was being prepared. Nothing was sent; try again."
      )
    }
    located = next
    return next
  }

  async function resolveTarget(call: ReturnType<typeof admitOrchestraCall>) {
    if (call.target.kind === 'local') {
      return { kind: 'local' as const, key: 'local', runtime: await locateTarget() }
    }
    if (!remote) {
      throw panelError('unavailable', 'This plugin build has no remote-server support.')
    }
    // The local runtime names the profile whose saved servers the desktop and CLI share.
    const runtime = await locateTarget()
    let resolved: { connection: unknown; requiresTunnel: boolean }
    try {
      resolved = await remote.resolve(runtime.userDataPath, call.target.id)
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string }
      throw panelError(err.code ?? 'invalid_params', err.message ?? String(error))
    }
    return {
      kind: 'environment' as const,
      key: `environment:${call.target.id}`,
      connection: resolved.connection,
      requiresTunnel: resolved.requiresTunnel
    }
  }

  function send(
    target:
      | { kind: 'local'; key: string; runtime: LocatedRuntime }
      | { kind: 'environment'; key: string; connection: unknown; requiresTunnel: boolean },
    call: ReturnType<typeof admitOrchestraCall>,
    signal?: AbortSignal
  ) {
    if (target.kind === 'local') {
      return request(target.runtime.metadata, {
        method: call.method,
        params: call.params,
        envelope: call.envelope,
        timeoutMs: call.timeoutMs,
        signal
      })
    }
    if (!remote) {
      return Promise.reject(panelError('unavailable', 'Remote server support is unavailable.'))
    }
    return remote.send({
      connection: target.connection,
      method: call.method,
      params: call.params,
      envelope: call.envelope,
      timeoutMs: call.timeoutMs,
      signal,
      requiresTunnel: target.requiresTunnel
    })
  }

  return async function handle(
    input: unknown,
    context: { panel?: { id?: string }; signal?: AbortSignal } = {}
  ): Promise<JsonValue> {
    const { panel, signal } = context
    let call: ReturnType<typeof admitOrchestraCall>
    try {
      call = admitOrchestraCall(input)
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string }
      throw panelError(err.code ?? 'invalid_params', err.message ?? String(error))
    }

    // Consume one per-write permission before sending; a safe retry keeps it.
    const key = preflightKey(panel)
    let confirmedRuntimeId: string | undefined
    if (call.write) {
      if (key === null) {
        throw panelError('invalid_params', 'This action must come from an open Orchestra panel.')
      }
      const mapKey = `${key}\0${targetKey(call.target)}`
      confirmedRuntimeId = preflights.get(mapKey)
      preflights.delete(mapKey)
      if (confirmedRuntimeId === undefined) {
        throw panelError(
          'unavailable',
          'Orca restarted after this action was confirmed. Nothing was sent; refresh and confirm again.'
        )
      }
    }

    for (let attempt = 0; ; attempt += 1) {
      const target = await resolveTarget(call)
      if (
        call.write &&
        target.kind === 'local' &&
        target.runtime.metadata.runtimeId !== confirmedRuntimeId
      ) {
        throw panelError(
          'unavailable',
          'The Orca runtime changed after this action was confirmed. Nothing was sent; refresh and confirm again.'
        )
      }

      let response: {
        ok: boolean
        result?: unknown
        error?: { code: string; message: string }
        _meta?: { runtimeId?: string }
      }
      try {
        response = await send(target, call, signal)
      } catch (error: unknown) {
        const err = error as { code?: string; message?: string; sent?: boolean }
        // A refused local connection sent nothing; retry once only if the runtime is still the same one.
        if (
          target.kind === 'local' &&
          attempt === 0 &&
          !signal?.aborted &&
          err.code === 'unavailable' &&
          err.sent === false
        ) {
          await refreshSameRuntime(target.runtime)
          continue
        }
        throw panelError(err.code ?? 'action_failed', err.message ?? String(error))
      }

      if (typeof response !== 'object' || response === null || typeof response.ok !== 'boolean') {
        throw panelError('action_failed', 'Orca sent an unreadable answer.')
      }
      if (!response.ok) {
        return toJsonValue(response)
      }

      try {
        const result = shapeOrchestraResult(call.method, response.result)
        if (call.method === 'status.get' && key !== null) {
          const runtimeId =
            target.kind === 'local'
              ? target.runtime.metadata.runtimeId
              : responseRuntimeId(response)
          if (runtimeId) {
            preflights.set(`${key}\0${target.key}`, runtimeId)
          }
        }
        if (
          call.write &&
          target.kind === 'environment' &&
          responseRuntimeId(response) !== confirmedRuntimeId
        ) {
          // The server answered from a different incarnation than the one the panel confirmed.
          // The mutation may have landed; never retry, and point at the receipt.
          return toJsonValue({
            ok: false,
            error: {
              code: 'unavailable',
              message: `The Orca server restarted after this action was confirmed. Completion may be unknown; inspect request ${String(call.envelope.orchestrationRequestId ?? '')} before retrying.`
            }
          })
        }
        return toJsonValue({ ok: true, result })
      } catch (error: unknown) {
        const err = error as { code?: string; message?: string }
        throw panelError(err.code ?? 'action_failed', err.message ?? String(error))
      }
    }
  }
}

/** The saved servers a panel may choose from; IDs and names only, never credentials. */
export function createTargetsHandler({
  locate,
  remote
}: {
  locate: () => Promise<LocatedRuntime | null>
  remote: RemoteTargetsClient | null
}) {
  return async function handle(): Promise<JsonValue> {
    let userDataPath: string | null = null
    try {
      userDataPath = (await locate())?.userDataPath ?? null
    } catch {
      userDataPath = null
    }
    if (!userDataPath) {
      return toJsonValue({ targets: [LOCAL_TARGET], warning: 'runtimeNotFound' })
    }
    if (!remote) {
      return toJsonValue({ targets: [LOCAL_TARGET], warning: 'remoteUnavailable' })
    }
    return toJsonValue(remote.list(userDataPath))
  }
}

function parseTargetRefFromInput(input: unknown): OrchestraTargetRef {
  if (!isRecord(input)) return { kind: 'local' }
  const target = isRecord(input.target) ? input.target : input
  if (target.kind === 'environment' && typeof target.id === 'string' && target.id.trim()) {
    return { kind: 'environment', id: target.id.trim() }
  }
  if (typeof input.hostKey === 'string' && input.hostKey.startsWith('environment:')) {
    const id = input.hostKey.slice('environment:'.length).trim()
    if (id) return { kind: 'environment', id }
  }
  return { kind: 'local' }
}

function parseRunsArray(raw: unknown): OrchestraRunRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.runs)) return []
  return raw.runs.filter(
    (entry): entry is OrchestraRunRecord =>
      isRecord(entry) && typeof entry.id === 'string' && typeof entry.objective === 'string'
  )
}

function parseTasksArray(raw: unknown): OrchestraTaskRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.tasks)) return []
  return raw.tasks.filter(
    (entry): entry is OrchestraTaskRecord =>
      isRecord(entry) && typeof entry.id === 'string' && typeof entry.run_id === 'string'
  )
}

function parseGatesArray(raw: unknown): OrchestraGateRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.gates)) return []
  return raw.gates.filter(
    (entry): entry is OrchestraGateRecord =>
      isRecord(entry) && typeof entry.id === 'string' && typeof entry.task_id === 'string'
  )
}

function parseWorkersArray(raw: unknown): OrchestraWorkerRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.workers)) return []
  return raw.workers.filter(
    (entry): entry is OrchestraWorkerRecord =>
      isRecord(entry) && typeof entry.dispatchId === 'string' && typeof entry.taskId === 'string'
  )
}

export default function activate(orca: OrcaWorkerApi): void {
  if (activeTeardown) {
    activeTeardown()
    activeTeardown = null
  }

  const pluginDir = getPluginDir()
  const remote: RemoteTargetsClient | null =
    testDepsOverride && 'remote' in testDepsOverride
      ? (testDepsOverride.remote ?? null)
      : createRemoteTargets()
  const locate =
    testDepsOverride?.locate ?? (() => locateRuntime({ pluginDir }))
  const request = testDepsOverride?.request ?? runtimeRequest
  const disablePolling = testDepsOverride?.disablePolling === true

  const callHandler = createOrchestraCallHandler({ locate, request, remote })
  const targetsHandler = createTargetsHandler({ locate, remote })

  let disposed = false
  let settings: OrchestraSettings = { ...DEFAULT_SETTINGS }
  let preferences: OrchestraPreferences = createDefaultPreferences(settings.defaultOrientation)
  let activeTarget: OrchestraTargetRef = { kind: 'local' }
  let activeHostKey = 'local'
  let seenNotificationKeys: string[] = []
  const primedHosts = new Set<string>()

  let latestWorkspaceContext: WorkspaceContextPayload | null = null
  let latestWorkspaces: WorkspaceHint[] = []
  let latestRunsData: RunObservedData[] = []
  let latestAnchor: WorkspaceAnchor | null = null
  let latestAttentionQueue: AttentionItem[] = []
  let latestStatusSummary: OrchestraStatusSummary = formatStatusBarSummary([], [])
  let attentionCursor = -1

  let pollTimer: ReturnType<typeof setInterval> | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let transientStatusTimer: ReturnType<typeof setTimeout> | null = null
  let syncInFlight: Promise<void> | null = null

  const disposables: { dispose(): void }[] = []

  async function safeStorageGet(key: string): Promise<unknown> {
    try {
      return await orca.storage.get(key)
    } catch {
      return null
    }
  }

  async function safeStorageSet(key: string, value: unknown): Promise<void> {
    try {
      await orca.storage.set(key, toJsonValue(value))
    } catch {
      // Non-fatal in restricted hosts
    }
  }

  async function loadSettingsAndState(): Promise<void> {
    try {
      const rawSettings = await orca.settings.get()
      settings = parseSettings(rawSettings as Record<string, unknown>)
    } catch {
      settings = { ...DEFAULT_SETTINGS }
    }
    const rawPrefs = await safeStorageGet(PREFERENCES_STORAGE_KEY)
    preferences = parsePreferences(rawPrefs, settings.defaultOrientation)
    const rawNotified = await safeStorageGet(NOTIFIED_STORAGE_KEY)
    seenNotificationKeys = parseStoredNotificationKeys(rawNotified)
  }

  async function updateStatusBar(summary: OrchestraStatusSummary): Promise<void> {
    if (disposed || !orca.host.has('statusBar.update')) return
    try {
      await orca.host.call('statusBar.update', {
        id: 'summary',
        text: summary.text.slice(0, 64),
        icon: 'layers',
        tone: summary.tone,
        tooltip: summary.tooltip.slice(0, 256)
      })
    } catch {
      // Desktop-only or unavailable in headless tests
    }
  }

  async function flashStatusBar(text: string): Promise<void> {
    if (disposed || !orca.host.has('statusBar.update')) return
    if (transientStatusTimer !== null) {
      clearTimeout(transientStatusTimer)
      transientStatusTimer = null
    }
    try {
      await orca.host.call('statusBar.update', {
        id: 'summary',
        text: text.slice(0, 64),
        icon: 'layers',
        tone: 'neutral',
        tooltip: text.slice(0, 256)
      })
    } catch {
      return
    }
    transientStatusTimer = setTimeout(() => {
      transientStatusTimer = null
      if (!disposed) {
        void updateStatusBar(latestStatusSummary)
      }
    }, 4000)
  }

  async function readHostWorkspaces(): Promise<{
    context: WorkspaceContextPayload | null
    workspaces: WorkspaceHint[]
  }> {
    let context = latestWorkspaceContext
    try {
      const ctx = await orca.host.call('workspace.readContext', {})
      context = ctx ? (ctx as WorkspaceContextPayload) : null
      latestWorkspaceContext = context
    } catch {
      // Keep last known context
    }
    let workspaces = latestWorkspaces
    if (orca.host.has('workspace.list')) {
      try {
        const res = await orca.host.call('workspace.list', {})
        if (isRecord(res) && Array.isArray(res.workspaces)) {
          workspaces = res.workspaces.map((w) => ({
            id: String(w.id),
            name: typeof w.name === 'string' ? w.name : String(w.id),
            path: String(w.path),
            branch: typeof w.branch === 'string' ? w.branch : null,
            hostId: typeof w.hostId === 'string' ? w.hostId : null
          }))
          latestWorkspaces = workspaces
        }
      } catch {
        // Keep previous workspace list
      }
    }
    return { context, workspaces }
  }

  async function readOrchestrationCall(
    method: string,
    params?: Record<string, unknown>,
    target: OrchestraTargetRef = activeTarget
  ): Promise<unknown | null> {
    try {
      const answer = await callHandler({ method, ...(params ? { params } : {}), target })
      if (isRecord(answer) && answer.ok === true) {
        return answer.result
      }
      return null
    } catch {
      return null
    }
  }

  async function observeActiveHost(): Promise<RunObservedData[]> {
    const target = activeTarget
    const hostKey = normalizeHostKey(target)
    const runListRaw = await readOrchestrationCall('orchestration.runList', undefined, target)
    const runs = parseRunsArray(runListRaw)
    if (runs.length === 0) return []

    const hiddenSet = new Set(getHiddenRunsForHost(preferences, hostKey))
    const visibleRuns = runs.filter((r) => !hiddenSet.has(r.id)).slice(0, MAX_BACKGROUND_RUNS)
    const observed: RunObservedData[] = []

    for (const run of runs) {
      if (hiddenSet.has(run.id)) {
        observed.push({ run, tasks: [], gates: [], workers: [] })
      }
    }

    const details = await Promise.all(
      visibleRuns.map(async (run): Promise<RunObservedData> => {
        const [taskRaw, gateRaw, workerRaw] = await Promise.all([
          readOrchestrationCall('orchestration.taskList', { run: run.id }, target),
          readOrchestrationCall('orchestration.gateList', { run: run.id }, target),
          readOrchestrationCall(
            'orchestration.workerList',
            { run: run.id, limit: 100, paginate: true, includeRemote: true },
            target
          )
        ])
        return {
          run,
          tasks: parseTasksArray(taskRaw),
          gates: parseGatesArray(gateRaw),
          workers: parseWorkersArray(workerRaw)
        }
      })
    )
    observed.push(...details)
    return observed
  }

  function postAnchorToPanels(): void {
    if (disposed) return
    const payload = {
      hostKey: activeHostKey,
      anchor: latestAnchor,
      workspaceContext: latestWorkspaceContext,
      statusSummary: latestStatusSummary,
      attentionCount: latestAttentionQueue.filter((i) => i.tier <= 1).length
    }
    if (byteSize(payload) < ANSWER_BUDGET_BYTES) {
      orca.panels.post('orchestra.anchor', toJsonValue(payload))
    }
  }

  async function runSyncCycle(options: { includeOrchestration?: boolean } = {}): Promise<void> {
    if (disposed) return
    if (syncInFlight) return syncInFlight

    syncInFlight = (async () => {
      const hostKey = activeHostKey
      const hiddenIds = getHiddenRunsForHost(preferences, hostKey)
      const [{ context, workspaces }, runsData] = await Promise.all([
        readHostWorkspaces(),
        options.includeOrchestration !== false ? observeActiveHost() : Promise.resolve(latestRunsData)
      ])
      if (disposed) return

      latestRunsData = runsData
      latestStatusSummary = formatStatusBarSummary(runsData, hiddenIds)
      latestAttentionQueue = collectAttentionQueue({
        hostKey,
        runsData,
        hiddenRunIds: hiddenIds
      })
      latestAnchor = resolveWorkspaceAnchor({
        hostKey,
        runsData,
        workspaces,
        context,
        hiddenRunIds: hiddenIds
      })

      await updateStatusBar(latestStatusSummary)
      postAnchorToPanels()

      // Deduplicated notifications (never replay on startup, reload, or host switch)
      if (options.includeOrchestration !== false) {
        const diff = computeNotificationDiff({
          hostKey,
          isHostPrimed: primedHosts.has(hostKey),
          notifyEnabled: settings.notifyOnAttention,
          seenKeys: seenNotificationKeys,
          queue: latestAttentionQueue
        })
        if (diff.primedNow) {
          primedHosts.add(hostKey)
        }
        if (diff.changed) {
          seenNotificationKeys = diff.nextSeenKeys
          await safeStorageSet(NOTIFIED_STORAGE_KEY, seenNotificationKeys)
        }
        for (const alert of diff.toNotify) {
          if (disposed) break
          try {
            await orca.host.call('notifications.show', {
              title: alert.title,
              body: alert.body
            })
          } catch {
            // Notification permission or platform delivery error is non-fatal
          }
        }
      }
    })().finally(() => {
      syncInFlight = null
    })

    return syncInFlight
  }

  function scheduleDebouncedSync(): void {
    if (disposed) return
    if (debounceTimer !== null) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void runSyncCycle({ includeOrchestration: true })
    }, POLL_DEBOUNCE_MS)
  }

  function restartPolling(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (disposed || disablePolling) return
    const ms = Math.max(2000, Math.min(60_000, settings.pollIntervalSec * 1000))
    pollTimer = setInterval(() => {
      if (!disposed) {
        void runSyncCycle({ includeOrchestration: true })
      }
    }, ms)
  }

  async function focusTarget(target: FocusTarget | undefined): Promise<{
    focused: boolean
    method: 'terminal.focus' | 'workspace.open' | 'none'
    workspaceId?: string
    terminalId?: string
  }> {
    if (!target) {
      return { focused: false, method: 'none' }
    }
    if (target.terminalId && orca.host.has('terminal.focus')) {
      try {
        const res = (await orca.host.call('terminal.focus', {
          terminalId: target.terminalId
        })) as { focused?: boolean }
        if (res?.focused !== false) {
          return { focused: true, method: 'terminal.focus', terminalId: target.terminalId }
        }
      } catch {
        // Fall through to workspace.open
      }
    }

    const { workspaces } = await readHostWorkspaces()
    const resolvedWsId =
      resolveCrossHostWorkspaceId(
        { workspaceId: target.workspaceId, workspacePath: target.workspacePath },
        workspaces
      ) ?? target.workspaceId

    if (resolvedWsId && orca.host.has('workspace.open')) {
      try {
        await orca.host.call('workspace.open', { workspaceId: resolvedWsId })
        return { focused: true, method: 'workspace.open', workspaceId: resolvedWsId }
      } catch {
        return { focused: false, method: 'none', workspaceId: resolvedWsId }
      }
    }
    return { focused: false, method: 'none' }
  }

  async function triggerNextAttention(): Promise<{
    found: boolean
    item?: AttentionItem
    message: string
  }> {
    await runSyncCycle({ includeOrchestration: true })
    const queue = latestAttentionQueue
    if (queue.length === 0) {
      const msg = 'No decisions or failures right now'
      await flashStatusBar(msg)
      return { found: false, message: msg }
    }
    attentionCursor = (attentionCursor + 1) % queue.length
    const item = queue[attentionCursor]
    const locatePayload: OrchestraLocatePayload = {
      hostKey: item.hostKey,
      runId: item.runId,
      taskId: item.taskId,
      ...(item.gateId ? { gateId: item.gateId } : {}),
      reason: 'next_attention',
      message: `${item.taskTitle} (${item.runObjective})`
    }
    orca.panels.post('orchestra.locate', toJsonValue(locatePayload))
    if (item.focus) {
      await focusTarget(item.focus)
    }
    return {
      found: true,
      item,
      message: `Focused ${item.taskTitle} in ${item.runObjective}`
    }
  }

  // Register panel RPC handlers
  orca.panels.handle('orchestra.call', callHandler)
  orca.panels.handle('orchestra.targets', targetsHandler)

  orca.panels.handle('orchestra.preferences.get', async () => {
    const rawPrefs = await safeStorageGet(PREFERENCES_STORAGE_KEY)
    preferences = parsePreferences(rawPrefs, settings.defaultOrientation)
    return toJsonValue({ preferences, settings })
  })

  orca.panels.handle('orchestra.preferences.set', async (input) => {
    preferences = patchPreferences(preferences, input)
    await safeStorageSet(PREFERENCES_STORAGE_KEY, preferences)
    orca.panels.post('orchestra.preferences', toJsonValue({ preferences }))
    return toJsonValue({ preferences })
  })

  orca.panels.handle('orchestra.runs.hide', async (input) => {
    if (!isRecord(input) || typeof input.runId !== 'string' || !input.runId.trim()) {
      throw panelError('invalid_params', 'Expected { runId, hostKey? }.')
    }
    const hostKey = normalizeHostKey(
      typeof input.hostKey === 'string'
        ? input.hostKey
        : isRecord(input.target)
          ? parseTargetRefFromInput(input)
          : activeHostKey
    )
    preferences = hideRunForHost(preferences, hostKey, input.runId)
    await safeStorageSet(PREFERENCES_STORAGE_KEY, preferences)
    orca.panels.post('orchestra.preferences', toJsonValue({ preferences }))
    latestStatusSummary = formatStatusBarSummary(
      latestRunsData,
      getHiddenRunsForHost(preferences, activeHostKey)
    )
    await updateStatusBar(latestStatusSummary)
    return toJsonValue({ preferences, hostKey })
  })

  orca.panels.handle('orchestra.runs.restore', async (input) => {
    if (!isRecord(input) || typeof input.runId !== 'string' || !input.runId.trim()) {
      throw panelError('invalid_params', 'Expected { runId, hostKey? }.')
    }
    const hostKey = normalizeHostKey(
      typeof input.hostKey === 'string'
        ? input.hostKey
        : isRecord(input.target)
          ? parseTargetRefFromInput(input)
          : activeHostKey
    )
    preferences = restoreRunForHost(preferences, hostKey, input.runId)
    await safeStorageSet(PREFERENCES_STORAGE_KEY, preferences)
    orca.panels.post('orchestra.preferences', toJsonValue({ preferences }))
    latestStatusSummary = formatStatusBarSummary(
      latestRunsData,
      getHiddenRunsForHost(preferences, activeHostKey)
    )
    await updateStatusBar(latestStatusSummary)
    return toJsonValue({ preferences, hostKey })
  })

  orca.panels.handle('orchestra.host.setActive', async (input) => {
    const nextTarget = parseTargetRefFromInput(input)
    const nextKey = normalizeHostKey(nextTarget)
    const changed = nextKey !== activeHostKey
    activeTarget = nextTarget
    activeHostKey = nextKey
    if (changed) {
      // Never replay historical alerts when switching to a host for the first time in this session.
      primedHosts.delete(nextKey)
      attentionCursor = -1
      await runSyncCycle({ includeOrchestration: true })
    }
    return toJsonValue({ hostKey: activeHostKey, target: activeTarget })
  })

  orca.panels.handle('orchestra.anchor.get', async () => {
    await runSyncCycle({ includeOrchestration: false })
    return toJsonValue({
      hostKey: activeHostKey,
      anchor: latestAnchor,
      workspaceContext: latestWorkspaceContext,
      statusSummary: latestStatusSummary,
      attentionCount: latestAttentionQueue.filter((i) => i.tier <= 1).length
    })
  })

  orca.panels.handle('orchestra.focusTarget', async (input) => {
    if (!isRecord(input)) {
      throw panelError('invalid_params', 'Expected a focus target object.')
    }
    const target: FocusTarget = {
      ...(typeof input.workspaceId === 'string' ? { workspaceId: input.workspaceId } : {}),
      ...(typeof input.workspacePath === 'string' ? { workspacePath: input.workspacePath } : {}),
      ...(typeof input.terminalId === 'string' ? { terminalId: input.terminalId } : {}),
      ...(typeof input.label === 'string' ? { label: input.label } : {})
    }
    const res = await focusTarget(target)
    return toJsonValue(res)
  })

  orca.panels.handle('orchestra.attention.next', async () => {
    const res = await triggerNextAttention()
    return toJsonValue(res)
  })

  // Register global commands
  orca.commands.register('orchestra.refresh', async () => {
    await runSyncCycle({ includeOrchestration: true })
    orca.panels.post('orchestra.refresh', toJsonValue({ hostKey: activeHostKey }))
    return latestStatusSummary.tooltip
  })

  orca.commands.register('orchestra.locateWorkspace', async () => {
    await runSyncCycle({ includeOrchestration: true })
    if (!latestAnchor) {
      const msg = 'No active Orchestra task matches the current workspace'
      await flashStatusBar('Orch · No workspace match')
      return msg
    }
    const payload: OrchestraLocatePayload = {
      hostKey: latestAnchor.hostKey,
      runId: latestAnchor.runId,
      taskId: latestAnchor.taskId,
      reason: 'locate_workspace',
      message: latestAnchor.taskTitle
    }
    orca.panels.post('orchestra.locate', toJsonValue(payload))
    await focusTarget(latestAnchor.focus)
    return `Located ${latestAnchor.taskTitle} (${latestAnchor.runObjective})`
  })

  orca.commands.register('orchestra.nextAttention', async () => {
    const res = await triggerNextAttention()
    return res.message
  })

  // Subscribe to Orca events
  disposables.push(
    orca.events.on('workspace.changed', (payload) => {
      latestWorkspaceContext = payload?.context
        ? (payload.context as WorkspaceContextPayload)
        : null
      scheduleDebouncedSync()
    })
  )
  disposables.push(
    orca.events.on('workspace.created', () => {
      scheduleDebouncedSync()
    })
  )
  disposables.push(
    orca.events.on('workspace.removed', () => {
      scheduleDebouncedSync()
    })
  )
  disposables.push(
    orca.events.on('agent.status.changed', () => {
      scheduleDebouncedSync()
    })
  )

  if (typeof orca.settings.onDidChange === 'function') {
    disposables.push(
      orca.settings.onDidChange((nextRaw) => {
        settings = parseSettings(nextRaw as Record<string, unknown>)
        restartPolling()
        orca.panels.post('orchestra.settings', toJsonValue({ settings }))
      })
    )
  }

  activeTeardown = () => {
    disposed = true
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (transientStatusTimer !== null) {
      clearTimeout(transientStatusTimer)
      transientStatusTimer = null
    }
    while (disposables.length > 0) {
      const d = disposables.pop()
      try {
        d?.dispose()
      } catch {
        // ignore
      }
    }
  }

  // Hydrate persisted state and start lightweight polling
  void loadSettingsAndState().then(() => {
    if (disposed) return
    restartPolling()
    if (!disablePolling) {
      void runSyncCycle({ includeOrchestration: true })
    }
  })
}

export function deactivate(): void {
  if (activeTeardown) {
    activeTeardown()
    activeTeardown = null
  }
}
