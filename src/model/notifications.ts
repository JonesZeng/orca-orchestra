// Pure deduplicated desktop notification state machine for newly appearing
// pending decision gates and failed tasks. Never replays historical items on
// startup, reload, or host switch.

import type { AttentionItem } from '../protocol.ts'

export const NOTIFIED_STORAGE_KEY = 'orchestra.notifiedAttention.v1'
export const MAX_PERSISTED_NOTIFICATION_KEYS = 500
export const MAX_NOTIFICATIONS_PER_TICK = 5

export interface PendingNotification {
  key: string
  title: string
  body: string
}

export interface NotificationDiffResult {
  toNotify: PendingNotification[]
  nextSeenKeys: string[]
  changed: boolean
  primedNow: boolean
}

function truncateText(text: string, maxLen: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`
}

export function parseStoredNotificationKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim() || seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out.slice(-MAX_PERSISTED_NOTIFICATION_KEYS)
}

export function extractNotifiableItems(
  hostKey: string,
  queue: readonly AttentionItem[]
): PendingNotification[] {
  const out: PendingNotification[] = []
  const seen = new Set<string>()
  for (const item of queue) {
    if (item.kind !== 'decision_gate' && item.kind !== 'task_failed') continue
    const key =
      item.kind === 'decision_gate'
        ? `${hostKey}::gate:${item.gateId || item.id}`
        : `${hostKey}::fail:${item.runId}:${item.taskId}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      key,
      title:
        item.kind === 'decision_gate'
          ? 'Orchestra · Decision needed'
          : 'Orchestra · Task failed',
      body: truncateText(`${item.taskTitle} (${item.runObjective}) — ${item.detail}`, 160)
    })
  }
  return out
}

/**
 * Computes which notifications should fire on a poll tick.
 * When `isHostPrimed` is false (startup, worker reload, or first observation after
 * switching hosts), all currently present gates/failures are absorbed into `nextSeenKeys`
 * with zero alerts emitted so historical state is never replayed.
 */
export function computeNotificationDiff(options: {
  hostKey: string
  isHostPrimed: boolean
  notifyEnabled: boolean
  seenKeys: readonly string[]
  queue: readonly AttentionItem[]
}): NotificationDiffResult {
  const current = extractNotifiableItems(options.hostKey, options.queue)
  const seenSet = new Set(options.seenKeys)
  const nextKeys = [...options.seenKeys]
  const toNotify: PendingNotification[] = []
  let changed = false

  for (const item of current) {
    if (seenSet.has(item.key)) continue
    seenSet.add(item.key)
    nextKeys.push(item.key)
    changed = true
    if (
      options.isHostPrimed &&
      options.notifyEnabled &&
      toNotify.length < MAX_NOTIFICATIONS_PER_TICK
    ) {
      toNotify.push(item)
    }
  }

  const trimmed =
    nextKeys.length > MAX_PERSISTED_NOTIFICATION_KEYS
      ? nextKeys.slice(-MAX_PERSISTED_NOTIFICATION_KEYS)
      : nextKeys

  return {
    toNotify,
    nextSeenKeys: trimmed,
    changed,
    primedNow: !options.isHostPrimed
  }
}
