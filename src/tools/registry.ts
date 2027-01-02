import { z } from 'zod'

import type { ToolCall } from '../core/types.js'
import type { LlmToolSchema } from '../llm/types.js'
import type { ToolContext, ToolDefinition, ToolExecutionResult } from './types.js'

/** Default output budget applied by ToolRegistry.execute when a tool does not set its own. */
export const DEFAULT_MAX_OUTPUT_CHARS = 20000

/** Truncates output to `maxChars`, appending `...[truncated]` when it had to cut. */
export function truncateOutput(output: string, maxChars: number): { content: string; truncated: boolean } {
  if (output.length <= maxChars) return { content: output, truncated: false }

  const marker = '\n...[truncated]'
  if (maxChars <= marker.length) {
    return { content: marker.slice(0, Math.max(0, maxChars)), truncated: true }
  }
  const keep = maxChars - marker.length
  return { content: `${output.slice(0, keep)}${marker}`, truncated: true }
}

/**
 * Tool registry: validates arguments with each tool's Zod schema, converts
 * schemas to JSON Schema for the model, executes tools (catching errors into
 * `isError` results) and bounds output size.
 */
export class ToolRegistry {
  // The registry stores heterogeneous tool definitions; each execute call receives a
  // value that has already passed that definition's own Zod schema.
  private readonly tools = new Map<string, ToolDefinition<any>>()

  register<I>(definition: ToolDefinition<I>): void {
    if (this.tools.has(definition.name)) {
      throw new Error(`Duplicate tool: ${definition.name}`)
    }
    this.tools.set(definition.name, definition as ToolDefinition<any>)
  }

  get(name: string): ToolDefinition<unknown> | undefined {
    return this.tools.get(name)
  }

  list(): ToolDefinition<unknown>[] {
    return [...this.tools.values()]
  }

  schemas(): LlmToolSchema[] {
    return this.list().map((definition) => ({
      name: definition.name,
      description: definition.description,
      inputSchema: z.toJSONSchema(definition.inputSchema) as Record<string, unknown>,
    }))
  }

  async execute(call: ToolCall, context: ToolContext): Promise<ToolExecutionResult> {
    const definition = this.tools.get(call.name)
    if (!definition) {
      return errorResult('UNKNOWN_TOOL', `Unknown tool: ${call.name}`)
    }

    const parsed = definition.inputSchema.safeParse(call.arguments)
    if (!parsed.success) {
      return errorResult('INVALID_ARGUMENTS', `Invalid arguments for ${call.name}: ${parsed.error.message}`)
    }

    try {
      const raw = await definition.execute(parsed.data, context)
      const output = typeof raw === 'string' ? raw : raw.content
      const meta = typeof raw === 'string' ? undefined : raw.meta
      const maxChars = context.maxOutputChars ?? definition.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS
      const { content, truncated } = truncateOutput(output, maxChars)
      return { content, isError: false, truncated, ...(meta !== undefined ? { meta } : {}) }
    } catch (error) {
      const code =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'TOOL_EXECUTION_ERROR'
      const message = error instanceof Error ? error.message : String(error)
      const meta =
        typeof error === 'object' &&
        error !== null &&
        'meta' in error &&
        typeof (error as { meta?: unknown }).meta === 'object'
          ? (error as { meta: Record<string, unknown> }).meta
          : undefined
      return errorResult(code, message, meta)
    }
  }
}

function errorResult(code: string, message: string, meta?: Record<string, unknown>): ToolExecutionResult {
  return {
    content: JSON.stringify({ code, message }),
    isError: true,
    truncated: false,
    ...(meta !== undefined ? { meta } : {}),
  }
}
