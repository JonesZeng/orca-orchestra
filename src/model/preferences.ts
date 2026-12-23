// Pure per-host hidden run persistence and UI layout preferences helpers.

import type {
  OrchestraOrientation,
  OrchestraPreferences,
  OrchestraTargetRef
} from '../protocol.ts'

export const PREFERENCES_STORAGE_KEY = 'orchestra.preferences.v1'

export const DEFAULT_LEFT_WIDTH = 204
export const MIN_LEFT_WIDTH = 160
export const MAX_LEFT_WIDTH = 340

export const DEFAULT_RIGHT_WIDTH = 348
export const MIN_RIGHT_WIDTH = 280
export const MAX_RIGHT_WIDTH = 560

const MAX_HOSTS = 64
const MAX_HIDDEN_RUNS_PER_HOST = 500
const MAX_ID_LENGTH = 128

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeHostKey(target?: OrchestraTargetRef | string | null): string {
  if (!target) return 'local'
  if (typeof target === 'string') {
    const trimmed = target.trim()
    if (!trimmed || trimmed === 'local') return 'local'
    if (trimmed.startsWith('environment:') && trimmed.length <= MAX_ID_LENGTH + 12) {
      return trimmed
    }
    return `environment:${trimmed.slice(0, MAX_ID_LENGTH)}`
  }
  if (target.kind === 'local') return 'local'
  const id = String(target.id || '').trim().slice(0, MAX_ID_LENGTH)
  return id ? `environment:${id}` : 'local'
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.round(Math.max(min, Math.min(max, num)))
}

export function parseOrientation(
  value: unknown,
  fallback: OrchestraOrientation = 'vertical'
): OrchestraOrientation {
  return value === 'horizontal' || value === 'vertical' ? value : fallback
}

function sanitizeStringArrayMap(raw: unknown): Record<string, string[]> {
  if (!isRecord(raw)) return {}
  const out: Record<string, string[]> = {}
  let hosts = 0
  for (const [hostKey, list] of Object.entries(raw)) {
    if (hosts >= MAX_HOSTS) break
    const cleanHost = normalizeHostKey(hostKey)
    if (!Array.isArray(list)) continue
    const seen = new Set<string>()
    const cleanIds: string[] = []
    for (const item of list) {
      if (typeof item !== 'string') continue
      const cleanId = item.trim()
      if (!cleanId || cleanId.length > MAX_ID_LENGTH || seen.has(cleanId)) continue
      seen.add(cleanId)
      cleanIds.push(cleanId)
      if (cleanIds.length >= MAX_HIDDEN_RUNS_PER_HOST) break
    }
    if (cleanIds.length > 0) {
      out[cleanHost] = cleanIds
      hosts += 1
    }
  }
  return out
}

function sanitizeStringMap(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {}
  const out: Record<string, string> = {}
  let hosts = 0
  for (const [hostKey, val] of Object.entries(raw)) {
    if (hosts >= MAX_HOSTS) break
    if (typeof val !== 'string') continue
    const cleanVal = val.trim().slice(0, MAX_ID_LENGTH)
    if (!cleanVal) continue
    out[normalizeHostKey(hostKey)] = cleanVal
    hosts += 1
  }
  return out
}

export function createDefaultPreferences(
  defaultOrientation: OrchestraOrientation = 'vertical'
): OrchestraPreferences {
  return {
    hiddenRunsByHost: {},
    leftWidth: DEFAULT_LEFT_WIDTH,
    rightWidth: DEFAULT_RIGHT_WIDTH,
    leftHidden: false,
    rightHidden: false,
    orientation: parseOrientation(defaultOrientation, 'vertical'),
    minimapVisible: true,
    coordinatorOverrides: {}
  }
}

export function parsePreferences(
  raw: unknown,
  defaultOrientation: OrchestraOrientation = 'vertical'
): OrchestraPreferences {
  const defaults = createDefaultPreferences(defaultOrientation)
  if (!isRecord(raw)) return defaults
  return {
    hiddenRunsByHost: sanitizeStringArrayMap(raw.hiddenRunsByHost),
    leftWidth: clampNumber(raw.leftWidth, defaults.leftWidth, MIN_LEFT_WIDTH, MAX_LEFT_WIDTH),
    rightWidth: clampNumber(raw.rightWidth, defaults.rightWidth, MIN_RIGHT_WIDTH, MAX_RIGHT_WIDTH),
    leftHidden: typeof raw.leftHidden === 'boolean' ? raw.leftHidden : defaults.leftHidden,
    rightHidden: typeof raw.rightHidden === 'boolean' ? raw.rightHidden : defaults.rightHidden,
    orientation: parseOrientation(raw.orientation, defaults.orientation),
    minimapVisible:
      typeof raw.minimapVisible === 'boolean' ? raw.minimapVisible : defaults.minimapVisible,
    coordinatorOverrides: sanitizeStringMap(raw.coordinatorOverrides)
  }
}

export function patchPreferences(
  current: OrchestraPreferences,
  patch: unknown
): OrchestraPreferences {
  if (!isRecord(patch)) return current
  const next: OrchestraPreferences = {
    ...current,
    hiddenRunsByHost:
      patch.hiddenRunsByHost !== undefined
        ? sanitizeStringArrayMap(patch.hiddenRunsByHost)
        : current.hiddenRunsByHost,
    leftWidth:
      patch.leftWidth !== undefined
        ? clampNumber(patch.leftWidth, current.leftWidth, MIN_LEFT_WIDTH, MAX_LEFT_WIDTH)
        : current.leftWidth,
    rightWidth:
      patch.rightWidth !== undefined
        ? clampNumber(patch.rightWidth, current.rightWidth, MIN_RIGHT_WIDTH, MAX_RIGHT_WIDTH)
        : current.rightWidth,
    leftHidden: typeof patch.leftHidden === 'boolean' ? patch.leftHidden : current.leftHidden,
    rightHidden: typeof patch.rightHidden === 'boolean' ? patch.rightHidden : current.rightHidden,
    orientation:
      patch.orientation !== undefined
        ? parseOrientation(patch.orientation, current.orientation)
        : current.orientation,
    minimapVisible:
      typeof patch.minimapVisible === 'boolean' ? patch.minimapVisible : current.minimapVisible,
    coordinatorOverrides:
      patch.coordinatorOverrides !== undefined
        ? sanitizeStringMap(patch.coordinatorOverrides)
        : current.coordinatorOverrides
  }
  return next
}

export function getHiddenRunsForHost(
  prefs: OrchestraPreferences,
  hostKey: string
): readonly string[] {
  return prefs.hiddenRunsByHost[normalizeHostKey(hostKey)] ?? []
}

export function hideRunForHost(
  current: OrchestraPreferences,
  hostKey: string,
  runId: string
): OrchestraPreferences {
  const cleanHost = normalizeHostKey(hostKey)
  const cleanRunId = String(runId || '').trim().slice(0, MAX_ID_LENGTH)
  if (!cleanRunId) return current
  const existing = current.hiddenRunsByHost[cleanHost] ?? []
  if (existing.includes(cleanRunId)) return current
  const nextList = [...existing, cleanRunId].slice(-MAX_HIDDEN_RUNS_PER_HOST)
  return {
    ...current,
    hiddenRunsByHost: {
      ...current.hiddenRunsByHost,
      [cleanHost]: nextList
    }
  }
}

export function restoreRunForHost(
  current: OrchestraPreferences,
  hostKey: string,
  runId: string
): OrchestraPreferences {
  const cleanHost = normalizeHostKey(hostKey)
  const cleanRunId = String(runId || '').trim()
  const existing = current.hiddenRunsByHost[cleanHost]
  if (!existing || !existing.includes(cleanRunId)) return current
  const filtered = existing.filter((id) => id !== cleanRunId)
  const nextMap = { ...current.hiddenRunsByHost }
  if (filtered.length > 0) {
    nextMap[cleanHost] = filtered
  } else {
    delete nextMap[cleanHost]
  }
  return {
    ...current,
    hiddenRunsByHost: nextMap
  }
}
