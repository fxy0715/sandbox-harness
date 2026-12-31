import { app } from 'electron'
import electronUpdater from 'electron-updater'

import { createJsonLogger } from '../../core/index.js'

const logger = createJsonLogger()
let initialized = false
const { autoUpdater } = electronUpdater

function safeUpdaterError(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== 'object') return {}
  const record = error as { name?: unknown; code?: unknown; statusCode?: unknown }
  return {
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    ...(typeof record.statusCode === 'number' ? { statusCode: record.statusCode } : {}),
  }
}

export function setupAutoUpdater(): void {
  if (initialized || !app.isPackaged) return
  initialized = true

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = null
  autoUpdater.on('error', (error) => {
    logger.warn('updater.error', safeUpdaterError(error))
  })
  autoUpdater.on('update-available', (info) => {
    logger.info('updater.available', { version: info.version })
  })
  autoUpdater.on('update-downloaded', (info) => {
    logger.info('updater.downloaded', { version: info.version })
  })

  void autoUpdater.checkForUpdatesAndNotify().catch((error: unknown) => {
    logger.warn('updater.check_failed', safeUpdaterError(error))
  })
}
