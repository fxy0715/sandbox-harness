import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { PathAccessError, resolveWorkspacePath, resolveWorkspaceWritePath } from '../../src/sandbox/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'sandbox-harness-paths-'))
  tempDirs.push(root)
  const workspace = join(root, 'workspace')
  const outside = join(root, 'outside')
  await mkdir(workspace, { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(join(outside, 'secret.txt'), 'secret', 'utf8')
  await writeFile(join(workspace, 'inside.txt'), 'inside', 'utf8')
  return { workspace, outside }
}

async function expectPathError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(PathAccessError)
  expect((error as PathAccessError).code).toBe(code)
}

describe('workspace path boundaries', () => {
  it('rejects traversal and Windows escaped/device paths', async () => {
    const { workspace } = await setup()

    await expectPathError(resolveWorkspacePath(workspace, '../outside/secret.txt'), 'PATH_OUTSIDE_WORKSPACE')
    if (process.platform === 'win32') {
      await expectPathError(resolveWorkspacePath(workspace, '..\\outside\\secret.txt'), 'PATH_OUTSIDE_WORKSPACE')
    }
    await expectPathError(resolveWorkspacePath(workspace, '\\\\?\\C:\\Windows\\win.ini'), 'PATH_OUTSIDE_WORKSPACE')
    await expectPathError(resolveWorkspacePath(workspace, '//?/C:/Windows/win.ini'), 'PATH_OUTSIDE_WORKSPACE')
    await expectPathError(resolveWorkspacePath(workspace, 'bad\0name'), 'PATH_INVALID')
  })

  it('rejects symlink/junction escapes for both reads and writes', async () => {
    const { workspace, outside } = await setup()
    const link = join(workspace, 'escape')
    await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir')

    await expectPathError(resolveWorkspacePath(workspace, 'escape/secret.txt'), 'PATH_OUTSIDE_WORKSPACE')
    await expectPathError(resolveWorkspaceWritePath(workspace, 'escape/new.txt'), 'PATH_OUTSIDE_WORKSPACE')
  })

  it('resolves paths inside the workspace and new files under existing directories', async () => {
    const { workspace } = await setup()
    const existing = await resolveWorkspacePath(workspace, 'inside.txt')
    expect(existing.endsWith('inside.txt')).toBe(true)

    const future = await resolveWorkspaceWritePath(workspace, 'nested/new.txt')
    expect(future.endsWith(join('nested', 'new.txt'))).toBe(true)
  })
})
