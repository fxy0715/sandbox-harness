import type { ZodType } from 'zod'

export interface ToolContext {
  workspaceRoot: string
  signal?: AbortSignal
  maxOutputChars?: number
}

export interface ToolDefinition<I = unknown> {
  name: string
  description: string
  inputSchema: ZodType<I>
  readOnly: boolean
  requiresWorkspace: boolean
  supportsParallel?: boolean
  timeoutMs?: number
  maxOutputChars?: number
  execute(input: I, context: ToolContext): Promise<string>
}

export interface ToolExecutionResult {
  content: string
  isError: boolean
  truncated: boolean
  meta?: Record<string, unknown>
}
