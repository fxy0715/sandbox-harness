// Wrapper for electron-vite that prepares the environment before launching.
// 1. Clears ELECTRON_RUN_AS_NODE: the DeepSeek Harness injects it into its
//    terminals, which forces Electron to run as plain Node and breaks
//    `import { BrowserWindow } from 'electron'`.
// 2. Loads .env from the project root (gitignored) when present, so local
//    terminals do not need SANDBOX_HARNESS_MYSQL_* set by hand.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

delete process.env.ELECTRON_RUN_AS_NODE

try {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!match || line.trim().startsWith('#')) continue
    let value = match[2] ?? ''
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value
  }
} catch {
  // No .env file: rely on the ambient environment only.
}

const mode = process.argv[2] === 'preview' ? 'preview' : 'dev'
const result = spawnSync(
  process.execPath,
  ['node_modules/electron-vite/bin/electron-vite.js', mode],
  { stdio: 'inherit', env: process.env },
)
process.exitCode = result.status ?? 1
