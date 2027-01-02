import type { FinishReason, TokenUsage, ToolCall } from '../core/types.js'

/** Tool schema passed to the model (`inputSchema` is JSON Schema). */
export interface LlmToolSchema {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** Normalized chat message; assistant tool calls and tool results reference the same id. */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
}

/**
 * Streaming delta emitted while a model turn is in flight. `tool_call_delta`
 * fragments are keyed by `index` (position in the turn's tool call list);
 * `usage` may arrive as final accumulator or per-chunk partials.
 */
export type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; id?: string; name?: string; argsFragment?: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; totalTokens?: number }

/** Result of one model turn; toolCalls order matches the provider's tool_calls array. */
export interface LlmTurnResult {
  content: string
  reasoning?: string
  toolCalls: ToolCall[]
  finishReason: FinishReason
  usage: TokenUsage
}

/** One chat completion request; `signal` aborts the HTTP stream. */
export interface LlmChatRequest {
  model: string
  messages: LlmMessage[]
  tools?: LlmToolSchema[]
  signal?: AbortSignal
}

/** Provider abstraction; streamChat must never throw after `signal` aborts (it rejects). */
export interface LlmAdapter {
  streamChat(request: LlmChatRequest, onEvent: (event: LlmStreamEvent) => void): Promise<LlmTurnResult>
}
