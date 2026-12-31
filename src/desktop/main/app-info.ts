import type { DesktopAppInfo } from '../shared/ipc.js'

export interface CreateAppInfoInput {
  name: string
  version: string
  platform: NodeJS.Platform
  versions?: Partial<NodeJS.ProcessVersions>
}

export function createAppInfo(input: CreateAppInfoInput): DesktopAppInfo {
  const versions = input.versions ?? process.versions

  return {
    name: input.name,
    version: input.version,
    platform: input.platform,
    electronVersion: versions.electron ?? 'unknown',
    chromeVersion: versions.chrome ?? 'unknown',
    nodeVersion: versions.node ?? 'unknown',
  }
}
