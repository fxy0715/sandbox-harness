import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, relative, sep } from 'node:path'
import { z } from 'zod'

import { resolveWorkspacePath, resolveWorkspaceWritePath } from '../../sandbox/index.js'
import type { ToolDefinition } from '../types.js'

const inputSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
})

export const writeFileTool: ToolDefinition<z.infer<typeof inputSchema>> = {
  name: 'write_file',
  description: 'Create or overwrite a text file inside the workspace.',
  inputSchema,
  readOnly: false,
  requiresWorkspace: true,
  async execute(input, context) {
    const target = await resolveWorkspaceWritePath(context.workspaceRoot, input.path)
    await mkdir(dirname(target), { recursive: true })
    // Auto-approved writes use exclusive create ('wx') so they can never
    // overwrite an existing file; user-approved writes may overwrite.
    await writeFile(target, input.content, { encoding: 'utf8', flag: context.autoApproved ? 'wx' : 'w' })

    const root = await resolveWorkspacePath(context.workspaceRoot, '.')
    const rel = relative(root, target).split(sep).join('/')
    return `Wrote ${Buffer.byteLength(input.content, 'utf8')} bytes to ${rel}`
  },
}
