import type { ZodType } from 'zod'

export interface ToolContext {
  autoApproved?: boolean
  workspaceRoot: string
  signal?: AbortSignal
  maxOutputChars?: number
}

export interface ToolOutput {
  content: string
  meta?: Record<string, unknown>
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
  execute(input: I, context: ToolContext): Promise<string | ToolOutput>
}

export interface ToolExecutionResult {
  content: string
  isError: boolean
  truncated: boolean
  meta?: Record<string, unknown>
}
