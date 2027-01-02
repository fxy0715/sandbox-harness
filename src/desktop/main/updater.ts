import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { app } from 'electron'

import { createJsonLogger } from '../../core/index.js'

const logger = createJsonLogger()
let initialized = false
let pendingInstallerPath: string | null = null

// The release repository is fixed for this app; publish config stays in electron-builder.yml.
const GITHUB_OWNER = 'fxy0715'
const GITHUB_REPO = 'sandbox-harness'
const INSTALLER_ASSET_PREFIX = 'Sandbox-Harness-Setup-'

interface GithubAsset {
  id: number
  name: string
  size: number
}

interface GithubRelease {
  tag_name: string
  prerelease: boolean
  draft: boolean
  assets: GithubAsset[]
}

// Token is optional: public repositories work without one, private need a token
// with repository read access (SANDBOX_HARNESS_GITHUB_TOKEN or GH_TOKEN).
function readToken(): string | null {
  return process.env['SANDBOX_HARNESS_GITHUB_TOKEN']?.trim() || process.env['GH_TOKEN']?.trim() || null
}

function parseVersion(version: string): [number, number, number] {
  const parts = version
    .replace(/^v/, '')
    .split('.')
    .map((part) => Number(part))
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0]
}

function isNewerVersion(candidate: string, current: string): boolean {
  const [cMajor, cMinor, cPatch] = parseVersion(candidate)
  const [major, minor, patch] = parseVersion(current)
  if (cMajor !== major) return cMajor > major
  if (cMinor !== minor) return cMinor > minor
  return cPatch > patch
}

async function githubFetch(path: string, token: string | null, accept: string): Promise<Response> {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      // Public repositories allow anonymous API access; private ones need the token.
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: accept,
      'User-Agent': 'sandbox-harness-updater',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  return response
}

async function fetchLatestRelease(token: string | null): Promise<GithubRelease | null> {
  const response = await githubFetch(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
    token,
    'application/vnd.github+json',
  )
  if (!response.ok) return null
  return (await response.json()) as GithubRelease
}

function dirname0(path: string): string {
  const index = path.replace(/\\/g, '/').lastIndexOf('/')
  return index > 0 ? path.slice(0, index) : '.'
}

async function downloadAsset(asset: GithubAsset, token: string | null, destination: string): Promise<void> {
  const response = await githubFetch(
    `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/assets/${asset.id}`,
    token,
    'application/octet-stream',
  )
  if (!response.ok || !response.body) {
    throw new Error(`Asset download failed with status ${response.status}`)
  }

  await mkdir(dirname0(destination), { recursive: true })
  let written = 0
  const source = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
  source.on('data', (chunk: Buffer) => {
    written += chunk.length
    if (written % (20 * 1024 * 1024) < chunk.length) {
      logger.info('updater.progress', {
        asset: asset.name,
        written,
        total: asset.size,
      })
    }
  })

  await pipeline(source, createWriteStream(destination))

  const downloaded = (await stat(destination)).size
  if (downloaded !== asset.size) {
    await rm(destination, { force: true })
    throw new Error(`Downloaded size mismatch: ${downloaded} != ${asset.size}`)
  }
}

/**
 * Self-built GitHub API updater (electron-updater's atom feed cannot read
 * private repos): on packaged launches it checks /releases/latest, downloads a
 * newer installer to the temp dir and spawns it silently on before-quit.
 */
export function setupAutoUpdater(): void {
  if (initialized || !app.isPackaged) return
  initialized = true

  const token = readToken()
  if (!token) {
    logger.info('updater.no_token', { hint: 'public repository mode' })
  }

  app.on('before-quit', () => {
    if (!pendingInstallerPath) return
    logger.info('updater.installing', { installer: pendingInstallerPath })
    const child = spawn(pendingInstallerPath, ['/S'], {
      detached: true,
      stdio: 'ignore',
      shell: false,
    })
    child.unref()
  })

  void checkForUpdate(token).catch((error: unknown) => {
    logger.warn('updater.check_failed', safeError(error))
  })
}

async function checkForUpdate(token: string | null): Promise<void> {
  logger.info('updater.checking', {})
  const release = await fetchLatestRelease(token)
  if (!release || release.draft || release.prerelease) {
    logger.info('updater.no_release', {})
    return
  }

  const latestVersion = release.tag_name.replace(/^v/, '')
  if (!isNewerVersion(latestVersion, app.getVersion())) {
    logger.info('updater.up_to_date', { latest: latestVersion })
    return
  }

  const installer = release.assets.find(
    (asset) => asset.name.startsWith(INSTALLER_ASSET_PREFIX) && asset.name.endsWith('.exe'),
  )
  if (!installer) {
    logger.warn('updater.no_installer', { latest: latestVersion })
    return
  }

  logger.info('updater.available', { version: latestVersion, size: installer.size })

  const destination = join(tmpdir(), installer.name)
  await downloadAsset(installer, token, destination)

  pendingInstallerPath = destination
  logger.info('updater.downloaded', {
    version: latestVersion,
    path: destination,
    hint: 'quit the app to run the installer',
  })
}

function safeError(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== 'object') return {}
  const record = error as { name?: unknown; code?: unknown; statusCode?: unknown }
  return {
    ...(typeof record.name === 'string' ? { name: record.name } : {}),
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    ...(typeof record.statusCode === 'number' ? { statusCode: record.statusCode } : {}),
  }
}
