// Shared protocol types for Orchestra v0.3.0 worker, models, and HTML panel.

export type OrchestraOrientation = 'vertical' | 'horizontal'

export type OrchestraTargetRef =
  | { kind: 'local' }
  | { kind: 'environment'; id: string }

export interface OrchestraTarget {
  kind: 'local' | 'environment'
  id: string
  name?: string
  lastUsedAt?: number | null
  requiresTunnel?: boolean
}

export interface OrchestraPreferences {
  hiddenRunsByHost: Record<string, string[]>
  leftWidth: number
  rightWidth: number
  leftHidden: boolean
  rightHidden: boolean
  orientation: OrchestraOrientation
  minimapVisible: boolean
  coordinatorOverrides: Record<string, string>
}

export interface OrchestraSettings {
  notifyOnAttention: boolean
  pollIntervalSec: number
  defaultOrientation: OrchestraOrientation
}

export interface OrchestraRunRecord {
  id: string
  objective: string
  coordinator_handle: string | null
  legacy: number
  created_at: string
  updated_at: string
}

export type OrchestraTaskStatus =
  | 'pending'
  | 'ready'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'blocked'

export interface OrchestraTaskRecord {
  id: string
  run_id: string
  task_title: string | null
  display_name: string | null
  spec: string
  status: OrchestraTaskStatus
  deps: string[] | string
  result: string | null
  assignee_handle: string | null
  dispatch_id: string | null
  text_truncated?: boolean
}

export interface OrchestraGateRecord {
  id: string
  run_id: string
  task_id: string
  question: string
  options: string[] | string
  status: 'pending' | 'resolved' | 'timeout'
  resolution: string | null
}

export interface OrchestraWorkerProjection {
  provider: { id: string; model: string | null } | null
  host: { kind: 'local' | 'remote'; id: string }
  stage: { activity: string; detail: string | null }
  liveness: { verdict: 'live' | 'unverifiable' | 'exited'; reason?: string }
  evidence?: {
    liveStatus: 'fresh' | 'stale' | 'unavailable' | 'redacted_restore'
    lastObservedAt: number | null
  }
  outcome: string
}

export interface OrchestraWorkerRecord {
  dispatchId: string
  taskId: string
  runId: string
  workerState: string
  dispatchStatus: string
  agentTerminalHandle: string | null
  terminalState: string | null
  workspaceId?: string | null
  workspacePath?: string | null
  projection?: OrchestraWorkerProjection | null
}

export interface RunObservedData {
  run: OrchestraRunRecord
  tasks: OrchestraTaskRecord[]
  gates: OrchestraGateRecord[]
  workers: OrchestraWorkerRecord[]
}

export type AnchorMatchKind = 'workspace_id' | 'terminal_id' | 'path_exact' | 'path_prefix'

export interface FocusTarget {
  workspaceId?: string
  workspacePath?: string
  terminalId?: string
  label?: string
}

export interface WorkspaceAnchor {
  hostKey: string
  runId: string
  runObjective: string
  taskId: string
  taskTitle: string
  status: string
  tone: 'neutral' | 'accent' | 'warning' | 'danger' | 'success'
  summary: string
  matchedBy: AnchorMatchKind
  workspaceId?: string
  workspaceName?: string
  workspacePath?: string
  terminalId?: string
  dispatchId?: string | null
  focus: FocusTarget
}

export interface AttentionItem {
  id: string
  tier: 0 | 1 | 2 // 0 = pending decision gate, 1 = failed task, 2 = ready/dispatched needing attention
  kind: 'decision_gate' | 'task_failed' | 'task_attention'
  hostKey: string
  runId: string
  runObjective: string
  taskId: string
  taskTitle: string
  detail: string
  gateId?: string
  dispatchId?: string | null
  focus?: FocusTarget
}

export interface OrchestraLocatePayload {
  hostKey: string
  runId: string
  taskId: string
  gateId?: string
  reason: 'next_attention' | 'locate_workspace' | 'refresh'
  message?: string
}

export interface OrchestraStatusSummary {
  activeRuns: number
  hiddenRuns: number
  workingTasks: number
  pendingGates: number
  failedTasks: number
  text: string
  tone: 'neutral' | 'accent' | 'warning' | 'danger'
  tooltip: string
}
