// Pure cross-platform workspace matching, current-workspace anchoring,
// attention triage ordering, and status-bar summary helpers for Orchestra.

import type {
  AnchorMatchKind,
  AttentionItem,
  FocusTarget,
  OrchestraGateRecord,
  OrchestraStatusSummary,
  OrchestraTaskRecord,
  OrchestraWorkerRecord,
  RunObservedData,
  WorkspaceAnchor
} from '../protocol.ts'

export interface WorkspaceHint {
  id: string
  name: string
  path: string
  branch?: string | null
  hostId?: string | null
}

export interface WorkspaceContextPayload {
  workspaceId?: string | null
  branch?: string | null
  displayName?: string | null
  path?: string | null
  workspacePath?: string | null
  terminals?: readonly { id: string; title?: string }[]
}

/** Normalize a POSIX or Windows path for stable cross-platform comparisons. */
export function normalizeCrossHostPath(input: string): string {
  let p = String(input || '').trim()
  if (!p) return ''
  p = p.replace(/\\/g, '/')
  const isUnc = p.startsWith('//')
  p = p.replace(/\/{2,}/g, '/')
  if (isUnc) p = `/${p}`
  if (p.length > 1 && p.endsWith('/')) {
    p = p.replace(/\/+$/g, '')
    if (/^[A-Za-z]:$/.test(p)) p += '/'
    if (!p) p = '/'
  }
  return p
}

export function pathCompareKey(input: string): string {
  const norm = normalizeCrossHostPath(input)
  return /^[A-Za-z]:\//.test(norm) ? norm.toLowerCase() : norm
}

function isAbsoluteCrossPlatformPath(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
}

/** Extract the normalized path suffix from cross-host IDs like `runtime:dev::/repo/app` or `ssh:box::C:/work`. */
export function extractWorkspaceIdPathSuffix(id: string | null | undefined): string | null {
  const raw = String(id || '').trim()
  const sepIdx = raw.lastIndexOf('::')
  if (sepIdx === -1) return null
  const suffix = raw.slice(sepIdx + 2).trim()
  if (!suffix || !isAbsoluteCrossPlatformPath(suffix)) return null
  return normalizeCrossHostPath(suffix)
}

function pathPrefixMatchLen(candidatePath: string, containerPath: string): number {
  const candKey = pathCompareKey(candidatePath)
  const contKey = pathCompareKey(containerPath)
  if (!candKey || !contKey) return -1
  if (candKey === contKey) return contKey.length
  const prefix = contKey === '/' ? '/' : `${contKey}/`
  return candKey.startsWith(prefix) ? contKey.length : -1
}

function findLongestPrefixWorkspace(
  targetPath: string,
  workspaces: readonly WorkspaceHint[]
): WorkspaceHint | undefined {
  let best: WorkspaceHint | undefined
  let bestLen = -1
  for (const w of workspaces) {
    const wPath = normalizeCrossHostPath(w.path)
    if (!wPath) continue
    const matchLen = pathPrefixMatchLen(targetPath, wPath)
    if (matchLen > bestLen && pathCompareKey(targetPath) !== pathCompareKey(wPath)) {
      best = w
      bestLen = matchLen
    }
  }
  return best
}

/**
 * Matches a focus target against Orca's cross-host `workspace.list` rows
 * (`local`, `runtime:...`, `ssh:...`) by exact workspaceId, `::<path>` suffix,
 * normalized path, or longest-prefix containment.
 */
export function resolveCrossHostWorkspaceId(
  input: { workspaceId?: string; workspacePath?: string },
  workspaces: readonly WorkspaceHint[]
): string | undefined {
  if (input.workspaceId) {
    const exactId = workspaces.find((w) => w.id === input.workspaceId)
    if (exactId) return exactId.id
  }

  const idSuffix = input.workspaceId ? extractWorkspaceIdPathSuffix(input.workspaceId) : null
  if (idSuffix) {
    const suffixKey = pathCompareKey(idSuffix)
    const exactSuffix = workspaces.find((w) => {
      const wSuffix = extractWorkspaceIdPathSuffix(w.id)
      const wPath = normalizeCrossHostPath(w.path)
      return (
        (wSuffix !== null && pathCompareKey(wSuffix) === suffixKey) ||
        (wPath.length > 0 && pathCompareKey(wPath) === suffixKey)
      )
    })
    if (exactSuffix) return exactSuffix.id
    const prefixSuffix = findLongestPrefixWorkspace(idSuffix, workspaces)
    if (prefixSuffix) return prefixSuffix.id
  }

  if (input.workspacePath) {
    const normPath = normalizeCrossHostPath(input.workspacePath)
    const targetKey = pathCompareKey(normPath)
    if (targetKey) {
      const exactPath = workspaces.find((w) => {
        const wPath = normalizeCrossHostPath(w.path)
        const wSuffix = extractWorkspaceIdPathSuffix(w.id)
        return (
          (wPath.length > 0 && pathCompareKey(wPath) === targetKey) ||
          (wSuffix !== null && pathCompareKey(wSuffix) === targetKey)
        )
      })
      if (exactPath) return exactPath.id
      const prefixPath = findLongestPrefixWorkspace(normPath, workspaces)
      if (prefixPath) return prefixPath.id
    }
  }

  return undefined
}

export function taskDisplayTitle(task: OrchestraTaskRecord): string {
  return (task.task_title || task.display_name || task.id || 'Untitled task').trim()
}

export function pickPrimaryWorkerForTask(
  task: OrchestraTaskRecord,
  workers: readonly OrchestraWorkerRecord[]
): OrchestraWorkerRecord | undefined {
  const matching = workers.filter((w) => w.taskId === task.id)
  if (matching.length === 0) return undefined
  if (task.dispatch_id) {
    const exact = matching.find((w) => w.dispatchId === task.dispatch_id)
    if (exact) return exact
  }
  const live = matching.find((w) => w.projection?.liveness?.verdict === 'live')
  return live ?? matching[matching.length - 1]
}

function extractTerminalId(handle: string | null | undefined): string | undefined {
  const raw = String(handle || '').trim()
  if (!raw) return undefined
  if (raw.startsWith('term_') || raw.startsWith('term-') || raw.startsWith('pty_')) {
    return raw
  }
  const idx = raw.lastIndexOf(':term_')
  if (idx !== -1) return raw.slice(idx + 1)
  return undefined
}

function taskTieRank(task: OrchestraTaskRecord, hasPendingGate: boolean): number {
  if (hasPendingGate) return 70
  if (task.status === 'failed') return 62
  if (task.status === 'blocked') return 50
  if (task.status === 'dispatched') return 46
  if (task.status === 'ready') return 30
  if (task.status === 'pending') return 20
  return 10
}

function taskTone(
  task: OrchestraTaskRecord,
  hasPendingGate: boolean
): WorkspaceAnchor['tone'] {
  if (task.status === 'failed') return 'danger'
  if (hasPendingGate || task.status === 'blocked') return 'warning'
  if (task.status === 'dispatched') return 'accent'
  if (task.status === 'completed') return 'success'
  return 'neutral'
}

interface CandidateMatch {
  score: number
  tieRank: number
  anchor: WorkspaceAnchor
}

function scoreTargetAgainstCurrentWorkspace(
  target: {
    workspaceId?: string | null
    workspacePath?: string | null
    terminalId?: string | null
  },
  current: {
    workspaceIds: ReadonlySet<string>
    workspacePathKeys: readonly string[]
    workspacePaths: readonly string[]
    terminalIds: ReadonlySet<string>
  }
): { score: number; matchedBy: AnchorMatchKind } | null {
  let bestScore = 0
  let matchedBy: AnchorMatchKind = 'path_prefix'

  if (target.workspaceId && current.workspaceIds.has(target.workspaceId)) {
    bestScore = 130
    matchedBy = 'workspace_id'
  }

  if (target.terminalId && current.terminalIds.has(target.terminalId) && bestScore < 126) {
    bestScore = 126
    matchedBy = 'terminal_id'
  }

  const candidatePaths: string[] = []
  if (target.workspacePath) {
    const norm = normalizeCrossHostPath(target.workspacePath)
    if (norm) candidatePaths.push(norm)
  }
  if (target.workspaceId) {
    const suffix = extractWorkspaceIdPathSuffix(target.workspaceId)
    if (suffix && !candidatePaths.includes(suffix)) candidatePaths.push(suffix)
  }

  for (const candPath of candidatePaths) {
    const candKey = pathCompareKey(candPath)
    if (!candKey) continue

    if (current.workspacePathKeys.includes(candKey)) {
      if (bestScore < 120) {
        bestScore = 120
        matchedBy = 'path_exact'
      }
      continue
    }

    for (const curPath of current.workspacePaths) {
      const insideCurrent = pathPrefixMatchLen(candPath, curPath)
      if (insideCurrent > 0) {
        const score = 90 + Math.min(20, Math.floor(insideCurrent / 8))
        if (score > bestScore) {
          bestScore = score
          matchedBy = 'path_prefix'
        }
      }
      const currentInsideTarget = pathPrefixMatchLen(curPath, candPath)
      if (currentInsideTarget > 0) {
        const score = 75 + Math.min(14, Math.floor(currentInsideTarget / 8))
        if (score > bestScore) {
          bestScore = score
          matchedBy = 'path_prefix'
        }
      }
    }
  }

  return bestScore > 0 ? { score: bestScore, matchedBy } : null
}

/**
 * Resolves the currently focused Orca workspace against observed orchestration runs/tasks/workers.
 */
export function resolveWorkspaceAnchor(options: {
  hostKey: string
  runsData: readonly RunObservedData[]
  workspaces: readonly WorkspaceHint[]
  context: WorkspaceContextPayload | null
  hiddenRunIds?: readonly string[]
}): WorkspaceAnchor | null {
  const { hostKey, runsData, workspaces, context, hiddenRunIds = [] } = options
  if (!context) return null

  const hiddenSet = new Set(hiddenRunIds)
  const matchedRowId = resolveCrossHostWorkspaceId(
    {
      workspaceId: context.workspaceId ?? undefined,
      workspacePath: context.path ?? context.workspacePath ?? undefined
    },
    workspaces
  )
  const matchedRow = matchedRowId ? workspaces.find((w) => w.id === matchedRowId) : undefined

  const workspaceIds = new Set<string>()
  if (context.workspaceId) workspaceIds.add(context.workspaceId)
  if (matchedRow?.id) workspaceIds.add(matchedRow.id)

  const workspacePaths: string[] = []
  const addPath = (raw: string | null | undefined) => {
    if (!raw) return
    const norm = normalizeCrossHostPath(raw)
    if (norm && !workspacePaths.includes(norm)) workspacePaths.push(norm)
  }
  addPath(context.path)
  addPath(context.workspacePath)
  addPath(matchedRow?.path)
  if (context.workspaceId) addPath(extractWorkspaceIdPathSuffix(context.workspaceId))
  if (matchedRow?.id) addPath(extractWorkspaceIdPathSuffix(matchedRow.id))

  const workspacePathKeys = workspacePaths.map(pathCompareKey).filter(Boolean)
  const terminalIds = new Set<string>(
    (context.terminals ?? []).map((t) => t.id).filter((id): id is string => Boolean(id))
  )

  if (workspaceIds.size === 0 && workspacePathKeys.length === 0 && terminalIds.size === 0) {
    return null
  }

  const current = { workspaceIds, workspacePathKeys, workspacePaths, terminalIds }
  const resolvedWsId = matchedRow?.id ?? context.workspaceId ?? undefined
  const resolvedWsName = matchedRow?.name ?? context.displayName ?? undefined
  const resolvedWsPath = matchedRow?.path ?? workspacePaths[0] ?? undefined

  let best: CandidateMatch | null = null
  const consider = (cand: CandidateMatch) => {
    if (
      !best ||
      cand.score > best.score ||
      (cand.score === best.score && cand.tieRank > best.tieRank)
    ) {
      best = cand
    }
  }

  for (const entry of runsData) {
    if (hiddenSet.has(entry.run.id)) continue
    const pendingGateByTask = new Map<string, OrchestraGateRecord>()
    for (const g of entry.gates) {
      if (g.status === 'pending') pendingGateByTask.set(g.task_id, g)
    }

    for (const task of entry.tasks) {
      const worker = pickPrimaryWorkerForTask(task, entry.workers)
      const termId =
        extractTerminalId(worker?.agentTerminalHandle) ?? extractTerminalId(task.assignee_handle)
      const match = scoreTargetAgainstCurrentWorkspace(
        {
          workspaceId: worker?.workspaceId ?? null,
          workspacePath: worker?.workspacePath ?? null,
          terminalId: termId ?? null
        },
        current
      )
      if (!match) continue
      const pendingGate = pendingGateByTask.get(task.id)
      const hasPendingGate = Boolean(pendingGate)
      const title = taskDisplayTitle(task)
      const focus: FocusTarget = {
        ...(worker?.workspaceId
          ? { workspaceId: worker.workspaceId }
          : resolvedWsId
            ? { workspaceId: resolvedWsId }
            : {}),
        ...(worker?.workspacePath
          ? { workspacePath: worker.workspacePath }
          : resolvedWsPath
            ? { workspacePath: resolvedWsPath }
            : {}),
        ...(termId ? { terminalId: termId } : {}),
        label: resolvedWsName || title
      }
      consider({
        score: match.score,
        tieRank: taskTieRank(task, hasPendingGate),
        anchor: {
          hostKey,
          runId: entry.run.id,
          runObjective: entry.run.objective,
          taskId: task.id,
          taskTitle: title,
          status: hasPendingGate ? 'NEEDS DECISION' : task.status.toUpperCase(),
          tone: taskTone(task, hasPendingGate),
          summary: pendingGate?.question || task.result || task.spec || entry.run.objective,
          matchedBy: match.matchedBy,
          ...(resolvedWsId ? { workspaceId: resolvedWsId } : {}),
          ...(resolvedWsName ? { workspaceName: resolvedWsName } : {}),
          ...(resolvedWsPath ? { workspacePath: resolvedWsPath } : {}),
          ...(termId ? { terminalId: termId } : {}),
          dispatchId: worker?.dispatchId ?? task.dispatch_id ?? null,
          focus
        }
      })
    }

    // Fallback: coordinator handle matches a terminal in the focused workspace
    const coordTerm = extractTerminalId(entry.run.coordinator_handle)
    if (coordTerm && terminalIds.has(coordTerm) && entry.tasks.length > 0) {
      const leadTask =
        entry.tasks.find((t) => pendingGateByTask.has(t.id)) ??
        entry.tasks.find((t) => t.status === 'failed') ??
        entry.tasks.find((t) => t.status === 'dispatched') ??
        entry.tasks[0]
      if (leadTask) {
        const hasPendingGate = pendingGateByTask.has(leadTask.id)
        const title = taskDisplayTitle(leadTask)
        consider({
          score: 85,
          tieRank: taskTieRank(leadTask, hasPendingGate),
          anchor: {
            hostKey,
            runId: entry.run.id,
            runObjective: entry.run.objective,
            taskId: leadTask.id,
            taskTitle: title,
            status: hasPendingGate ? 'NEEDS DECISION' : leadTask.status.toUpperCase(),
            tone: taskTone(leadTask, hasPendingGate),
            summary: entry.run.objective,
            matchedBy: 'terminal_id',
            ...(resolvedWsId ? { workspaceId: resolvedWsId } : {}),
            ...(resolvedWsName ? { workspaceName: resolvedWsName } : {}),
            ...(resolvedWsPath ? { workspacePath: resolvedWsPath } : {}),
            terminalId: coordTerm,
            dispatchId: leadTask.dispatch_id ?? null,
            focus: {
              ...(resolvedWsId ? { workspaceId: resolvedWsId } : {}),
              ...(resolvedWsPath ? { workspacePath: resolvedWsPath } : {}),
              terminalId: coordTerm,
              label: resolvedWsName || entry.run.objective
            }
          }
        })
      }
    }
  }

  return best ? (best as CandidateMatch).anchor : null
}

/**
 * Collects actionable tasks across visible runs in strict priority order:
 *   0: Pending decision gates
 *   1: Failed tasks
 *   2: Blocked / ready / dispatched workers needing attention
 */
export function collectAttentionQueue(options: {
  hostKey: string
  runsData: readonly RunObservedData[]
  hiddenRunIds?: readonly string[]
}): AttentionItem[] {
  const { hostKey, runsData, hiddenRunIds = [] } = options
  const hiddenSet = new Set(hiddenRunIds)
  const items: AttentionItem[] = []
  const seen = new Set<string>()

  for (const entry of runsData) {
    if (hiddenSet.has(entry.run.id)) continue
    const taskById = new Map(entry.tasks.map((t) => [t.id, t]))
    const gatedTaskIds = new Set<string>()

    for (const gate of entry.gates) {
      if (gate.status !== 'pending') continue
      gatedTaskIds.add(gate.task_id)
      const task = taskById.get(gate.task_id)
      const worker = task ? pickPrimaryWorkerForTask(task, entry.workers) : undefined
      const termId =
        extractTerminalId(worker?.agentTerminalHandle) ??
        extractTerminalId(task?.assignee_handle) ??
        extractTerminalId(entry.run.coordinator_handle)
      const id = `gate:${gate.id}`
      if (seen.has(id)) continue
      seen.add(id)
      items.push({
        id,
        tier: 0,
        kind: 'decision_gate',
        hostKey,
        runId: entry.run.id,
        runObjective: entry.run.objective,
        taskId: gate.task_id,
        taskTitle: task ? taskDisplayTitle(task) : gate.task_id,
        detail: gate.question,
        gateId: gate.id,
        dispatchId: worker?.dispatchId ?? task?.dispatch_id ?? null,
        focus: {
          ...(worker?.workspaceId ? { workspaceId: worker.workspaceId } : {}),
          ...(worker?.workspacePath ? { workspacePath: worker.workspacePath } : {}),
          ...(termId ? { terminalId: termId } : {}),
          label: task ? taskDisplayTitle(task) : entry.run.objective
        }
      })
    }

    for (const task of entry.tasks) {
      const worker = pickPrimaryWorkerForTask(task, entry.workers)
      const termId =
        extractTerminalId(worker?.agentTerminalHandle) ?? extractTerminalId(task.assignee_handle)
      const focus: FocusTarget | undefined =
        worker?.workspaceId || worker?.workspacePath || termId
          ? {
              ...(worker?.workspaceId ? { workspaceId: worker.workspaceId } : {}),
              ...(worker?.workspacePath ? { workspacePath: worker.workspacePath } : {}),
              ...(termId ? { terminalId: termId } : {}),
              label: taskDisplayTitle(task)
            }
          : undefined

      if (task.status === 'failed') {
        const id = `fail:${entry.run.id}:${task.id}`
        if (seen.has(id)) continue
        seen.add(id)
        items.push({
          id,
          tier: 1,
          kind: 'task_failed',
          hostKey,
          runId: entry.run.id,
          runObjective: entry.run.objective,
          taskId: task.id,
          taskTitle: taskDisplayTitle(task),
          detail: task.result || task.spec || 'Task failed',
          dispatchId: worker?.dispatchId ?? task.dispatch_id ?? null,
          ...(focus ? { focus } : {})
        })
      } else if (!gatedTaskIds.has(task.id)) {
        const workerNeedsAttn =
          task.status === 'blocked' ||
          task.status === 'ready' ||
          (task.status === 'dispatched' &&
            (worker?.projection?.stage?.activity === 'blocked' ||
              worker?.projection?.stage?.activity === 'waiting'))
        if (workerNeedsAttn) {
          const id = `attn:${entry.run.id}:${task.id}`
          if (seen.has(id)) continue
          seen.add(id)
          items.push({
            id,
            tier: 2,
            kind: 'task_attention',
            hostKey,
            runId: entry.run.id,
            runObjective: entry.run.objective,
            taskId: task.id,
            taskTitle: taskDisplayTitle(task),
            detail:
              worker?.projection?.stage?.detail ||
              (task.status === 'ready'
                ? 'Ready for previewed dispatch'
                : task.spec || 'Needs attention'),
            dispatchId: worker?.dispatchId ?? task.dispatch_id ?? null,
            ...(focus ? { focus } : {})
          })
        }
      }
    }
  }

  items.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    return a.id.localeCompare(b.id)
  })
  return items
}

export function formatStatusBarSummary(
  runsData: readonly RunObservedData[],
  hiddenRunIds: readonly string[] = []
): OrchestraStatusSummary {
  const hiddenSet = new Set(hiddenRunIds)
  let activeRuns = 0
  let hiddenRuns = 0
  let workingTasks = 0
  let pendingGates = 0
  let failedTasks = 0

  for (const entry of runsData) {
    if (hiddenSet.has(entry.run.id)) {
      hiddenRuns += 1
      continue
    }
    const gates = entry.gates.filter((g) => g.status === 'pending').length
    const failed = entry.tasks.filter((t) => t.status === 'failed').length
    const working = entry.tasks.filter((t) => t.status === 'dispatched').length
    const unfinished = entry.tasks.some((t) => t.status !== 'completed')
    if (unfinished || gates > 0 || failed > 0 || working > 0) {
      activeRuns += 1
    }
    workingTasks += working
    pendingGates += gates
    failedTasks += failed
  }

  const urgent = pendingGates + failedTasks
  let text = 'Orch idle'
  if (urgent > 0) {
    text = `Orch ${activeRuns} · !${urgent}`
  } else if (workingTasks > 0) {
    text = `Orch ${activeRuns} · ${workingTasks} live`
  } else if (activeRuns > 0) {
    text = `Orch ${activeRuns}`
  }

  const tone: OrchestraStatusSummary['tone'] =
    failedTasks > 0
      ? 'danger'
      : pendingGates > 0
        ? 'warning'
        : workingTasks > 0
          ? 'accent'
          : 'neutral'

  const parts = [
    `${activeRuns} active run${activeRuns === 1 ? '' : 's'}`,
    `${workingTasks} live`,
    `${pendingGates} gate${pendingGates === 1 ? '' : 's'}`,
    `${failedTasks} failed`
  ]
  if (hiddenRuns > 0) parts.push(`${hiddenRuns} hidden`)

  return {
    activeRuns,
    hiddenRuns,
    workingTasks,
    pendingGates,
    failedTasks,
    text: text.slice(0, 64),
    tone,
    tooltip: `Orchestra: ${parts.join(', ')}. Click to refresh.`.slice(0, 256)
  }
}
