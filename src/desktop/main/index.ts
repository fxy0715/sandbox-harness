import { app, BrowserWindow, Menu, MenuItem } from 'electron'

import { registerIpcHandlers } from './ipc.js'
import { setupAutoUpdater } from './updater.js'
import { createMainWindow } from './window.js'

// App lifecycle: enable the sandbox, enforce a single instance (a second
// launch focuses the existing window), then register IPC, open the window and
// start the auto-updater once Electron is ready.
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
    app.setAboutPanelOptions({ applicationName: app.getName(), applicationVersion: app.getVersion() })
    if (process.platform !== 'darwin') {
      const menu =
        Menu.getApplicationMenu() ??
        Menu.buildFromTemplate([
          { role: 'fileMenu' },
          { role: 'editMenu' },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
        ])
      menu.append(
        new MenuItem({
          label: 'About',
          submenu: [{ label: `${app.getName()} v${app.getVersion()}`, role: 'about' }],
        }),
      )
      Menu.setApplicationMenu(menu)
    }
    registerIpcHandlers()
    createMainWindow()
    setupAutoUpdater()
  })
}
