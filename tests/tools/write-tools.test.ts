import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { buildChildEnv, createBuiltInToolRegistry } from '../../src/tools/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createWorkspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sandbox-harness-write-tools-'))
  tempDirs.push(root)
  const workspace = join(root, 'workspace')
  await mkdir(workspace, { recursive: true })
  await writeFile(join(workspace, 'edit-me.txt'), 'alpha beta alpha\n', 'utf8')
  return workspace
}

function call(name: string, args: unknown) {
  return { id: 'call-1', name, arguments: args, status: 'pending' as const }
}

describe('write_file and edit_file', () => {
  it('creates nested files and applies exact text edits', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const context = { workspaceRoot: workspace }

    const write = await registry.execute(call('write_file', { path: 'nested/note.txt', content: 'hello' }), context)
    expect(write.isError).toBe(false)
    expect(await readFile(join(workspace, 'nested', 'note.txt'), 'utf8')).toBe('hello')

    const edit = await registry.execute(
      call('edit_file', { path: 'edit-me.txt', oldText: 'beta', newText: 'gamma' }),
      context,
    )
    expect(edit.isError).toBe(false)
    expect(await readFile(join(workspace, 'edit-me.txt'), 'utf8')).toBe('alpha gamma alpha\n')

    const replaceAll = await registry.execute(
      call('edit_file', { path: 'edit-me.txt', oldText: 'alpha', newText: 'one', replaceAll: true }),
      context,
    )
    expect(replaceAll.isError).toBe(false)
    expect(await readFile(join(workspace, 'edit-me.txt'), 'utf8')).toBe('one gamma one\n')
  })

  it('rejects missing or ambiguous edit targets and path escapes', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const context = { workspaceRoot: workspace }

    const missing = await registry.execute(
      call('edit_file', { path: 'edit-me.txt', oldText: 'not-there', newText: 'x' }),
      context,
    )
    expect(missing.isError).toBe(true)
    expect(JSON.parse(missing.content)).toMatchObject({ code: 'EDIT_TARGET_NOT_FOUND' })

    const ambiguous = await registry.execute(
      call('edit_file', { path: 'edit-me.txt', oldText: 'alpha', newText: 'x' }),
      context,
    )
    expect(ambiguous.isError).toBe(true)
    expect(JSON.parse(ambiguous.content)).toMatchObject({ code: 'EDIT_TARGET_NOT_UNIQUE' })

    const traversal = await registry.execute(
      call('write_file', { path: '../outside.txt', content: 'nope' }),
      context,
    )
    expect(traversal.isError).toBe(true)
    expect(JSON.parse(traversal.content)).toMatchObject({ code: 'PATH_OUTSIDE_WORKSPACE' })
  })
})

describe('run_shell', () => {
  it('runs a shell command and returns output plus exit metadata', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const command = process.platform === 'win32' ? 'Write-Output shell-ok' : 'printf shell-ok'

    const result = await registry.execute(call('run_shell', { command }), { workspaceRoot: workspace })

    expect(result.isError).toBe(false)
    expect(result.content).toContain('shell-ok')
    expect(result.meta).toMatchObject({ exitCode: 0 })
  })

  it('returns structured nonzero exit metadata', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()

    const result = await registry.execute(call('run_shell', { command: 'exit 7' }), {
      workspaceRoot: workspace,
    })

    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content)).toMatchObject({ code: 'SHELL_EXIT_NONZERO' })
    expect(result.meta).toMatchObject({ exitCode: 7 })
  })

  it('terminates a timed-out shell process and returns TOOL_TIMEOUT', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const command = process.platform === 'win32' ? 'Start-Sleep -Seconds 5' : 'sleep 5'
    const startedAt = Date.now()

    const result = await registry.execute(call('run_shell', { command, timeoutMs: 250 }), {
      workspaceRoot: workspace,
    })

    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content)).toMatchObject({ code: 'TOOL_TIMEOUT' })
    expect(result.meta).toMatchObject({ timedOut: true })
    expect(Date.now() - startedAt).toBeLessThan(4000)
  })

  it('terminates a cancelled shell process on AbortSignal', async () => {
    const workspace = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const controller = new AbortController()
    const command = process.platform === 'win32' ? 'Start-Sleep -Seconds 5' : 'sleep 5'
    setTimeout(() => controller.abort(), 100)

    const result = await registry.execute(call('run_shell', { command }), {
      workspaceRoot: workspace,
      signal: controller.signal,
    })

    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content)).toMatchObject({ code: 'TOOL_CANCELLED' })
  })

  it('passes only allowlisted environment variables to child processes', () => {
    const env = buildChildEnv({
      PATH: '/bin',
      SANDBOX_HARNESS_API_KEY: 'sk-secret',
      OPENAI_API_KEY: 'sk-other',
      Authorization: 'Bearer secret',
      LANG: 'zh_CN.UTF-8',
    })
    expect(env).toEqual({ PATH: '/bin', LANG: 'zh_CN.UTF-8' })
  })
})
