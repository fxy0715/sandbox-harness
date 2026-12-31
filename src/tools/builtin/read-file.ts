import { readFile } from 'node:fs/promises'
import { z } from 'zod'

import { resolveWorkspacePath } from '../../sandbox/index.js'
import type { ToolDefinition } from '../types.js'

const inputSchema = z.object({
  path: z.string().min(1),
})

export const readFileTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'read_file',
  description: 'Read a text file inside the workspace. Returns numbered lines.',
  inputSchema,
  readOnly: true,
  requiresWorkspace: true,
  async execute(input, context) {
    const filePath = await resolveWorkspacePath(context.workspaceRoot, input.path)
    const text = await readFile(filePath, 'utf8')
    return text
      .split(/\r?\n/)
      .map((line, index) => `${index + 1}\t${line}`)
      .join('\n')
  },
}
