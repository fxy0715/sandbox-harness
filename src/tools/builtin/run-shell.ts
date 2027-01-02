import { spawn, spawnSync } from 'node:child_process'
import { z } from 'zod'

import { resolveWorkspacePath } from '../../sandbox/index.js'
import type { ToolDefinition, ToolOutput } from '../types.js'

const DEFAULT_TIMEOUT_MS = 30_000
const MAX_CAPTURE_CHARS = 100_000
/**
 * Only allowlisted, non-secret variables are inherited by the shell so child
 * processes (and the model reading their output) never see API keys/tokens.
 */
const ENV_ALLOWLIST = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PSMODULEPATH',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'SHELL',
  'USER',
  'LOGNAME',
])

const inputSchema = z.object({
  command: z.string().min(1),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
})

export const runShellTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'run_shell',
  description: 'Run a shell command inside the workspace (PowerShell on Windows).',
  inputSchema,
  readOnly: false,
  requiresWorkspace: true,
  async execute(input, context) {
    const cwd = await resolveWorkspacePath(context.workspaceRoot, '.')
    const shell = shellCommand(input.command)
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS

    return await new Promise<ToolOutput>((resolvePromise, rejectPromise) => {
      const child = spawn(shell.file, shell.args, {
        cwd,
        env: buildChildEnv(process.env),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        // POSIX children get their own process group so killProcessTree can
        // signal the whole group; Windows uses `taskkill /T` instead.
        detached: process.platform !== 'win32',
      })

      let stdout = ''
      let stderr = ''
      let settled = false
      let timer: NodeJS.Timeout | undefined

      const cleanup = (): void => {
        if (timer) clearTimeout(timer)
        context.signal?.removeEventListener('abort', onAbort)
      }
      const settle = (action: () => void): void => {
        if (settled) return
        settled = true
        cleanup()
        action()
      }
      const fail = (error: Error): void => settle(() => rejectPromise(error))
      const terminate = (kind: 'timeout' | 'abort'): void => {
        killProcessTree(child.pid)
        fail(
          Object.assign(
            new Error(
              kind === 'timeout' ? `Command timed out after ${timeoutMs}ms` : 'Command cancelled by AbortSignal',
            ),
            { code: kind === 'timeout' ? 'TOOL_TIMEOUT' : 'TOOL_CANCELLED', meta: { timedOut: kind === 'timeout' } },
          ),
        )
      }
      const onAbort = (): void => terminate('abort')

      context.signal?.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => terminate('timeout'), timeoutMs)

      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length < MAX_CAPTURE_CHARS) stdout += chunk.toString('utf8')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < MAX_CAPTURE_CHARS) stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => {
        fail(Object.assign(new Error(`Failed to start shell: ${error.message}`), { code: 'SHELL_START_FAILED' }))
      })
      child.on('close', (code, signal) => {
        if (settled) return
        const output = [stdout, stderr].filter((part) => part.length > 0).join('')
        if (code === 0) {
          settle(() =>
            resolvePromise({
              content: output || '(no output)',
              meta: { exitCode: 0 },
            }),
          )
          return
        }
        fail(
          Object.assign(
            new Error(
              `Command failed with exit code ${code ?? 'null'}${signal ? ` (signal ${signal})` : ''}${
                output ? `\n${output}` : ''
              }`,
            ),
            {
              code: 'SHELL_EXIT_NONZERO',
              meta: { ...(code !== null ? { exitCode: code } : {}), ...(signal ? { signal } : {}) },
            },
          ),
        )
      })
    })
  },
}

/** Copies only allowlisted environment variables (never API keys/tokens) for the shell child. */
export function buildChildEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && ENV_ALLOWLIST.has(key.toUpperCase())) {
      env[key] = value
    }
  }
  return env
}

function shellCommand(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      file: 'powershell.exe',
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    }
  }
  return { file: '/bin/sh', args: ['-c', command] }
}

/** Kills the shell and its descendants; on Windows `taskkill /T` walks the tree. */
function killProcessTree(pid: number | undefined): void {
  if (!pid) return

  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch {
      // The process may already have exited between timeout and cleanup.
    }
    return
  }

  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // The process may already have exited between timeout and cleanup.
    }
  }
}
