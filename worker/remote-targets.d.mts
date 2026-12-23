export interface PublicLocalTarget {
  readonly kind: 'local'
  readonly id: 'local'
}
export interface PublicEnvironmentTarget {
  readonly kind: 'environment'
  readonly id: string
  readonly name: string
  readonly lastUsedAt: number | null
  readonly requiresTunnel: boolean
}
export type PublicTarget = PublicLocalTarget | PublicEnvironmentTarget

export interface RemoteTargetsClient {
  list(userDataPath: string): { targets: PublicTarget[]; warning?: string }
  resolve(
    userDataPath: string,
    id: string
  ): { connection: unknown; requiresTunnel: boolean }
  send(options: {
    connection: unknown
    method: string
    params: unknown
    envelope: Record<string, unknown>
    timeoutMs: number
    signal?: AbortSignal
    requiresTunnel: boolean
  }): Promise<{
    ok: boolean
    result?: unknown
    error?: { code: string; message: string }
    _meta?: { runtimeId?: string }
  }>
}

export const LOCAL_TARGET: PublicLocalTarget
export function createRemoteTargets(options?: { load?: () => unknown }): RemoteTargetsClient
