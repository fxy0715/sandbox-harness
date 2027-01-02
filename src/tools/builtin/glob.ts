import { readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { z } from 'zod'

import { PathAccessError, resolveWorkspacePath } from '../../sandbox/index.js'
import type { ToolDefinition } from '../types.js'

/** Pruned from workspace walks to keep results small and deterministic. */
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'out', 'coverage'])

const inputSchema = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
})

export const globTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'glob',
  description: 'List files in the workspace matching a glob pattern such as **/*.ts.',
  inputSchema,
  readOnly: true,
  requiresWorkspace: true,
  async execute(input, context) {
    const pattern = input.pattern.replace(/\\/g, '/')
    if (pattern.startsWith('/') || pattern.split('/').includes('..') || /^[A-Za-z]:/.test(pattern)) {
      throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', `Pattern escapes workspace: ${input.pattern}`)
    }

    const root = await resolveWorkspacePath(context.workspaceRoot, '.')
    const base = await resolveWorkspacePath(context.workspaceRoot, input.path ?? '.')
    const matcher = globToRegExp(pattern)
    const files = await walkFiles(base, context.signal)
    const matches = files
      .map((file) => relative(root, file).split(sep).join('/'))
      .filter((file) => matcher.test(file))
      .sort()

    return matches.length > 0 ? matches.join('\n') : '(no matches)'
  },
}

/** Translates a workspace-relative glob (`*`, `**`, `?`) into an anchored RegExp over `/`-separated paths. */
function globToRegExp(pattern: string): RegExp {
  let regex = '^'

  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index] as string

    if (char === '*') {
      if (pattern[index + 1] === '*') {
        index++
        if (pattern[index + 1] === '/') {
          index++
          regex += '(?:.*/)?'
        } else {
          regex += '.*'
        }
      } else {
        regex += '[^/]*'
      }
    } else if (char === '?') {
      regex += '[^/]'
    } else {
      regex += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }

  return new RegExp(`${regex}$`)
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
