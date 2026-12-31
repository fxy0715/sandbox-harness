import { app, BrowserWindow } from 'electron'

import { registerIpcHandlers } from './ipc.js'
import { setupAutoUpdater } from './updater.js'
import { createMainWindow } from './window.js'

app.enableSandbox()

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [existingWindow] = BrowserWindow.getAllWindows()
    if (!existingWindow) return

    if (existingWindow.isMinimized()) existingWindow.restore()
    existingWindow.focus()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })

  void app.whenReady().then(() => {
    registerIpcHandlers()
    createMainWindow()
    setupAutoUpdater()
  })
}
