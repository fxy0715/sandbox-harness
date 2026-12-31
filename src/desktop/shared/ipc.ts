// Typed contract shared by the Electron main, preload and renderer processes.
// Keep this module free of Electron and Node runtime imports.

export const DESKTOP_CHANNELS = {
  getAppInfo: 'desktop:app:get-info',
} as const

export const DESKTOP_API_KEY = 'desktop' as const

export interface DesktopAppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
  chromeVersion: string
  nodeVersion: string
}

export interface DesktopApi {
  getAppInfo(): Promise<DesktopAppInfo>
}
