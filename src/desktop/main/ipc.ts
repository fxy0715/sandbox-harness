import { app, ipcMain } from 'electron'

import { DESKTOP_CHANNELS, type DesktopAppInfo } from '../shared/ipc.js'
import { createAppInfo } from './app-info.js'

export function registerIpcHandlers(): void {
  ipcMain.handle(DESKTOP_CHANNELS.getAppInfo, (): DesktopAppInfo =>
    createAppInfo({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      versions: process.versions,
    }),
  )
}
