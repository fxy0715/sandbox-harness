import type { ZodType } from 'zod'

/** Execution context handed to a tool: workspace boundary, abort signal and output budget. */
export interface ToolContext {
  autoApproved?: boolean
  workspaceRoot: string
  signal?: AbortSignal
  maxOutputChars?: number
}

/** Tool result; the registry truncates content and wraps it into ToolExecutionResult. */
export interface ToolOutput {
  content: string
  meta?: Record<string, unknown>
}

/** Static tool description + execute(); readOnly drives the permission policy. */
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

/** Normalized tool outcome recorded by the loop. */
export interface ToolExecutionResult {
  content: string
  isError: boolean
  truncated: boolean
  meta?: Record<string, unknown>
}
