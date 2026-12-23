export class RuntimeRequestError extends Error {
  code: string
  sent: boolean
  constructor(code: string, message: string, sent: boolean)
}

export function runtimeRequest(
  metadata: {
    runtimeId: string
    endpoint: string
    authToken: string
  },
  options: {
    method: string
    params?: unknown
    envelope?: Record<string, unknown>
    timeoutMs: number
    signal?: AbortSignal
  }
): Promise<{
  ok: boolean
  result?: unknown
  error?: { code: string; message: string }
  _meta?: { runtimeId?: string }
}>
