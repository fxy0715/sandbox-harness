import type { FinishReason, TokenUsage, ToolCall } from '../core/types.js'

export interface LlmToolSchema {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
}

export type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; id?: string; name?: string; argsFragment?: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; totalTokens?: number }

export interface LlmTurnResult {
  content: string
  reasoning?: string
  toolCalls: ToolCall[]
  finishReason: FinishReason
  usage: TokenUsage
}

export interface LlmChatRequest {
  model: string
  messages: LlmMessage[]
  tools?: LlmToolSchema[]
  signal?: AbortSignal
}

export interface LlmAdapter {
  streamChat(request: LlmChatRequest, onEvent: (event: LlmStreamEvent) => void): Promise<LlmTurnResult>
}
