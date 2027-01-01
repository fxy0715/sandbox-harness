// Playwright webServer helper: starts the chat server on a fixed port with the
// fake model's "write" scenario, captures the token and prepares an isolated
// E2E workspace so real user data is never touched.
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 8790

if (!process.env.SANDBOX_HARNESS_MYSQL_USER || !process.env.SANDBOX_HARNESS_MYSQL_PASSWORD) {
  console.error('E2E 需要本地 MySQL 凭据：请先设置 SANDBOX_HARNESS_MYSQL_USER / SANDBOX_HARNESS_MYSQL_PASSWORD 再运行 pnpm test:e2e。')
  process.exit(1)
}

const child = spawn(
  process.execPath,
  ['node_modules/tsx/dist/cli.mjs', 'src/cli/index.ts', 'serve'],
  {
    env: {
      ...process.env,
      SANDBOX_HARNESS_SERVER_PORT: String(PORT),
      SANDBOX_HARNESS_FAKE_SCENARIO: 'write',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)

let token = ''
child.stdout.on('data', (chunk) => {
  const text = chunk.toString()
  process.stdout.write(text)
  const match = text.match(/auth token: (\S+)/)
  if (match && !token) {
    token = match[1]
    const rootPath = mkdtempSync(join(tmpdir(), 'sandbox-harness-e2e-'))
    writeFileSync('tests/e2e/.token', token)
    writeFileSync('tests/e2e/.workspace.json', JSON.stringify({ rootPath }))
    void fetch(`http://127.0.0.1:${PORT}/workspaces`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootPath, name: 'E2E 临时工作区' }),
    })
  }
})
child.stderr.on('data', (chunk) => process.stderr.write(chunk))
child.on('exit', (code) => {
  if (code !== 0 && code !== null) process.exitCode = code
})

process.on('SIGINT', () => child.kill())
process.on('SIGTERM', () => child.kill())
