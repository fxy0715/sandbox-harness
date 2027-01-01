import type { FinishReason, TokenUsage, ToolCall } from '../core/types.js'
import type { LlmAdapter, LlmChatRequest, LlmStreamEvent, LlmTurnResult } from './types.js'

export interface FakeToolCall {
  id?: string
  name: string
  arguments: unknown
}

export interface FakeTurn {
  content?: string
  reasoning?: string
  toolCalls?: FakeToolCall[]
  finishReason?: FinishReason
  usage?: Partial<TokenUsage>
}

export type FakeTurnSource =
  | FakeTurn[]
  | ((request: LlmChatRequest, index: number) => FakeTurn | Promise<FakeTurn>)

export class FakeLlmAdapter implements LlmAdapter {
  readonly requests: LlmChatRequest[] = []
  private turnIndex = 0

  constructor(private readonly source: FakeTurnSource) {}

  async streamChat(
    request: LlmChatRequest,
    onEvent: (event: LlmStreamEvent) => void,
  ): Promise<LlmTurnResult> {
    if (request.signal?.aborted) {
      throw createAbortError()
    }

    this.requests.push({
      ...request,
      messages: request.messages.map((message) => ({ ...message })),
    })

    const index = this.turnIndex++
    const turn =
      typeof this.source === 'function' ? await this.source(request, index) : this.source[index]

    if (!turn) {
      throw new Error(`FakeLlmAdapter script exhausted at turn ${index + 1}`)
    }

    const content = turn.content ?? ''
    const reasoning = turn.reasoning
    const toolCalls: ToolCall[] = (turn.toolCalls ?? []).map((call, callIndex) => ({
      id: call.id ?? `fake-call-${index + 1}-${callIndex + 1}`,
      name: call.name,
      arguments: call.arguments,
      status: 'pending',
    }))

    if (reasoning) onEvent({ type: 'reasoning_delta', text: reasoning })
    if (content) onEvent({ type: 'text_delta', text: content })
    toolCalls.forEach((call, callIndex) => {
      onEvent({
        type: 'tool_call_delta',
        index: callIndex,
        id: call.id,
        name: call.name,
        argsFragment: JSON.stringify(call.arguments),
      })
    })

    const usage: TokenUsage = {
      inputTokens: turn.usage?.inputTokens ?? 0,
      outputTokens: turn.usage?.outputTokens ?? 0,
      totalTokens: turn.usage?.totalTokens ?? 0,
    }
    onEvent({ type: 'usage', ...usage })

    const finishReason = turn.finishReason ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop')

    return {
      content,
      ...(reasoning !== undefined ? { reasoning } : {}),
      toolCalls,
      finishReason,
      usage,
    }
  }
}

export type FakeScenario = 'tools' | 'write'

export function createDefaultFakeAdapter(scenario: FakeScenario = 'tools'): FakeLlmAdapter {
  if (scenario === 'write') {
    // E2E scenario: propose a workspace write that requires user approval, then confirm.
    return new FakeLlmAdapter([
      {
        toolCalls: [{ id: 'fake-write-1', name: 'write_file', arguments: { path: 'notes.txt', content: 'hello from e2e' } }],
        finishReason: 'tool_calls',
      },
      {
        toolCalls: [{ id: 'fake-read-1', name: 'read_file', arguments: { path: 'notes.txt' } }],
        finishReason: 'tool_calls',
      },
      {
        content: 'E2E fake 流程完成：已创建并读取 notes.txt。',
        finishReason: 'stop',
      },
    ])
  }
  return new FakeLlmAdapter([
    {
      toolCalls: [{ id: 'fake-glob-1', name: 'glob', arguments: { pattern: '**/*' } }],
      finishReason: 'tool_calls',
    },
    {
      toolCalls: [{ id: 'fake-read-1', name: 'read_file', arguments: { path: 'README.md' } }],
      finishReason: 'tool_calls',
    },
    {
      content: 'M1 fake 流程完成：已执行 glob 与 read_file。',
      finishReason: 'stop',
    },
  ])
}

function createAbortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}
