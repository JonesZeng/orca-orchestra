// Minimal ambient Node.js declarations so `tsc --noEmit` passes with zero npm dependencies.

declare var process: {
  readonly env: Record<string, string | undefined>
  readonly argv: readonly string[]
  readonly platform: string
  readonly ppid: number
  readonly pid: number
}

declare var Buffer: {
  byteLength(input: string | Uint8Array, encoding?: string): number
}

declare module 'node:path' {
  export function dirname(p: string): string
  export function join(...paths: string[]): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}
