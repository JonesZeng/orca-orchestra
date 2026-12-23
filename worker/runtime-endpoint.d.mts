export interface RuntimeMetadata {
  runtimeId: string
  pid: number | null
  endpoint: string
  authToken: string
}
export interface LocatedRuntime {
  userDataPath: string
  metadata: RuntimeMetadata
}
export function locateRuntime(options: {
  pluginDir?: string
  env?: Record<string, string | undefined>
  platform?: string
  home?: string
  ppid?: number
  read?: (path: string) => Promise<string>
}): Promise<LocatedRuntime | null>
