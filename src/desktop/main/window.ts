import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { isAllowedNavigation } from './navigation.js'

const currentDir = fileURLToPath(new URL('.', import.meta.url))
const rendererHtml = join(currentDir, '../renderer/index.html')

/**
 * Creates the hardened main window (contextIsolation + sandbox, no Node in the
 * renderer), denies popups and off-allowlist navigations/webviews, and loads
 * the Vite dev URL (ELECTRON_RENDERER_URL) or the built renderer HTML.
 */
export function createMainWindow(): BrowserWindow {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  const allowedUrl = rendererUrl ?? pathToFileURL(rendererHtml).href

  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'sandbox-harness',
    webPreferences: {
      preload: join(currentDir, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  })

  window.once('ready-to-show', () => {
    window.show()
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, allowedUrl)) event.preventDefault()
  })
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(rendererHtml)
  }

  return window
}
