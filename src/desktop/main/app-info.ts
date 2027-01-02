import type { DesktopAppInfo } from '../shared/ipc.js'

/** Inputs for assembling the About-panel info; `versions` defaults to `process.versions`. */
export interface CreateAppInfoInput {
  name: string
  version: string
  platform: NodeJS.Platform
  versions?: Partial<NodeJS.ProcessVersions>
}

/** Builds the DesktopAppInfo DTO, substituting 'unknown' for missing runtime versions. */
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
