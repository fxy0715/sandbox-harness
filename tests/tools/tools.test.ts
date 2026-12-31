import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createBuiltInToolRegistry } from '../../src/tools/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createWorkspace(): Promise<{ workspace: string; outside: string }> {
  const root = await mkdtemp(join(tmpdir(), 'sandbox-harness-tools-'))
  tempDirs.push(root)
  const workspace = join(root, 'workspace')
  const outside = join(root, 'outside.txt')
  await mkdir(join(workspace, 'src'), { recursive: true })
  await writeFile(join(workspace, 'hello.txt'), 'hello world\nsecond line\n', 'utf8')
  await writeFile(join(workspace, 'notes.md'), '# Notes\nhello from markdown\n', 'utf8')
  await writeFile(join(workspace, 'src', 'nested.ts'), 'export const nested = true\n', 'utf8')
  await writeFile(outside, 'top secret\n', 'utf8')
  return { workspace, outside }
}

describe('built-in read-only tools', () => {
  it('reads files with line numbers and discovers/searches workspace files', async () => {
    const { workspace } = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const context = { workspaceRoot: workspace }

    const read = await registry.execute(
      { id: 'call-1', name: 'read_file', arguments: { path: 'hello.txt' }, status: 'pending' },
      context,
    )
    expect(read.isError).toBe(false)
    expect(read.content).toContain('1\thello world')
    expect(read.content).toContain('2\tsecond line')

    const glob = await registry.execute(
      { id: 'call-2', name: 'glob', arguments: { pattern: '**/*.md' }, status: 'pending' },
      context,
    )
    expect(glob.isError).toBe(false)
    expect(glob.content).toBe('notes.md')

    const grep = await registry.execute(
      { id: 'call-3', name: 'grep', arguments: { pattern: 'hello' }, status: 'pending' },
      context,
    )
    expect(grep.isError).toBe(false)
    expect(grep.content).toContain('hello.txt:1: hello world')
    expect(grep.content).toContain('notes.md:2: hello from markdown')
  })

  it('rejects path traversal and absolute paths outside the workspace', async () => {
    const { workspace, outside } = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const context = { workspaceRoot: workspace }

    for (const path of ['../outside.txt', outside]) {
      const result = await registry.execute(
        { id: 'call-1', name: 'read_file', arguments: { path }, status: 'pending' },
        context,
      )
      expect(result.isError).toBe(true)
      expect(JSON.parse(result.content)).toMatchObject({ code: 'PATH_OUTSIDE_WORKSPACE' })
    }
  })

  it('truncates oversized output and marks it truncated', async () => {
    const { workspace } = await createWorkspace()
    const registry = createBuiltInToolRegistry()
    const result = await registry.execute(
      { id: 'call-1', name: 'read_file', arguments: { path: 'hello.txt' }, status: 'pending' },
      { workspaceRoot: workspace, maxOutputChars: 20 },
    )

    expect(result.isError).toBe(false)
    expect(result.truncated).toBe(true)
    expect(result.content).toContain('[truncated')
    expect(result.content.length).toBeLessThanOrEqual(20)
  })

  it('returns structured errors for unknown tools and invalid arguments', async () => {
    const { workspace } = await createWorkspace()
    const registry = createBuiltInToolRegistry()

    const unknown = await registry.execute(
      { id: 'call-1', name: 'no_such_tool', arguments: {}, status: 'pending' },
      { workspaceRoot: workspace },
    )
    expect(unknown.isError).toBe(true)
    expect(JSON.parse(unknown.content)).toMatchObject({ code: 'UNKNOWN_TOOL' })

    const invalid = await registry.execute(
      { id: 'call-2', name: 'read_file', arguments: { path: 123 }, status: 'pending' },
      { workspaceRoot: workspace },
    )
    expect(invalid.isError).toBe(true)
    expect(JSON.parse(invalid.content)).toMatchObject({ code: 'INVALID_ARGUMENTS' })
  })
})
