import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { z } from 'zod'

import { resolveWorkspacePath } from '../../sandbox/index.js'
import type { ToolDefinition } from '../types.js'

const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'out', 'coverage'])
/** Output cap keeps tool results bounded; reaching it appends a truncation note. */
const MAX_MATCHES = 500

const inputSchema = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
})

export const grepTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'grep',
  description: 'Search workspace files with a regular expression.',
  inputSchema,
  readOnly: true,
  requiresWorkspace: true,
  async execute(input, context) {
    let matcher: RegExp
    try {
      matcher = new RegExp(input.pattern)
    } catch (error) {
      throw Object.assign(new Error(error instanceof Error ? error.message : 'Invalid regex'), {
        code: 'INVALID_REGEX',
      })
    }

    const root = await resolveWorkspacePath(context.workspaceRoot, '.')
    const target = await resolveWorkspacePath(context.workspaceRoot, input.path ?? '.')
    const info = await stat(target)
    const files = info.isDirectory() ? await walkFiles(target, context.signal) : [target]
    const results: string[] = []
    let limited = false

    outer: for (const file of files) {
      const text = await readFile(file, 'utf8').catch(() => null)
      // Skip unreadable files and binaries (NUL byte) rather than failing the whole search.
      if (text === null || text.includes('\0')) continue

      const lines = text.split(/\r?\n/)
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index] as string
        if (!matcher.test(line)) continue

        const rel = relative(root, file).split(sep).join('/')
        results.push(`${rel}:${index + 1}: ${line}`)
        if (results.length >= MAX_MATCHES) {
          limited = true
          break outer
        }
      }
    }

    if (results.length === 0) return '(no matches)'
    if (limited) results.push(`... (results limited to ${MAX_MATCHES} matches)`)
    return results.join('\n')
  },
}

async function walkFiles(baseDir: string, signal?: AbortSignal): Promise<string[]> {
  const files: string[] = []
  const entries = await readdir(baseDir, { withFileTypes: true })

  for (const entry of entries) {
    signal?.throwIfAborted()

    const fullPath = join(baseDir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        files.push(...(await walkFiles(fullPath, signal)))
      }
    } else if (entry.isFile()) {
      files.push(fullPath)
    }
  }

  return files
}
