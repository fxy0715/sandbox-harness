import { app } from 'electron'
import electronUpdater from 'electron-updater'

import { createJsonLogger } from '../../core/index.js'

const { autoUpdater } = electronUpdater
const logger = createJsonLogger()
let initialized = false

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

  // Private GitHub repositories require authentication for release metadata and
  // asset downloads; public repositories work without a token.
  const token =
    process.env['SANDBOX_HARNESS_GITHUB_TOKEN']?.trim() || process.env['GH_TOKEN']?.trim()
  // electron-updater uses the value verbatim as the Authorization header, so the
  // Bearer scheme must be included here.
  if (token) autoUpdater.addAuthHeader(`Bearer ${token}`)
  else logger.warn('updater.no_token', {})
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
