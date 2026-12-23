export const READ_METHODS: Set<string>
export const WRITE_METHODS: Set<string>
export const CONTRACT_VERSION: number
export const ANSWER_LIMIT_BYTES: number
export const ANSWER_BUDGET_BYTES: number
export const ROW_LIMIT: number

export class GatewayError extends Error {
  code: string
  constructor(code: string, message: string)
}

export interface AdmittedCall {
  method: string
  params: Record<string, unknown> | undefined
  envelope: Record<string, unknown>
  timeoutMs: number
  write: boolean
  target: { kind: 'local' } | { kind: 'environment'; id: string }
}

export function admitOrchestraCall(input: unknown): AdmittedCall
export function shapeOrchestraResult(method: string, result: unknown): unknown
export function byteSize(value: unknown): number
