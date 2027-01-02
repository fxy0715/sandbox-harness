import { readFile, writeFile } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { z } from 'zod'

import { resolveWorkspacePath } from '../../sandbox/index.js'
import type { ToolDefinition } from '../types.js'

const inputSchema = z.object({
  path: z.string().min(1),
  oldText: z.string().min(1),
  newText: z.string(),
  replaceAll: z.boolean().optional(),
})

export const editFileTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'edit_file',
  description: 'Edit a workspace file using an exact text replacement.',
  inputSchema,
  readOnly: false,
  requiresWorkspace: true,
  async execute(input, context) {
    const target = await resolveWorkspacePath(context.workspaceRoot, input.path)
    const text = await readFile(target, 'utf8')
    // Exact-text replacement: no match is an error, and an ambiguous match
    // requires replaceAll so a partial edit is never applied by accident.
    const occurrences = text.split(input.oldText).length - 1

    if (occurrences === 0) {
      throw Object.assign(new Error('Edit target was not found'), { code: 'EDIT_TARGET_NOT_FOUND' })
    }
    if (occurrences > 1 && !input.replaceAll) {
      throw Object.assign(new Error(`Edit target matched ${occurrences} times; set replaceAll or be more specific`), {
        code: 'EDIT_TARGET_NOT_UNIQUE',
      })
    }

    const next = input.replaceAll
      ? text.split(input.oldText).join(input.newText)
      : text.replace(input.oldText, input.newText)
    await writeFile(target, next, 'utf8')

    const root = await resolveWorkspacePath(context.workspaceRoot, '.')
    const rel = relative(root, target).split(sep).join('/')
    return `Updated ${rel}: replaced ${occurrences} occurrence(s)`
  },
}
