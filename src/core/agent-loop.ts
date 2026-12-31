import { randomUUID } from 'node:crypto'

import { buildInitialMessages } from '../prompt/index.js'
import type { LlmAdapter, LlmChatRequest, LlmMessage } from '../llm/types.js'
import type { ToolRegistry } from '../tools/registry.js'
import { HarnessError, isAbortError, toRunErrorInfo } from './errors.js'
import type { EventStore } from './ports.js'
import type {
  EventType,
  HarnessEvent,
  Message,
  MessagePart,
  ModelCompletedPayload,
  Run,
  RunCancelledPayload,
  RunCompletedPayload,
  RunErrorInfo,
  RunFailedPayload,
  RunStartedPayload,
  Session,
  ToolCall,
  ToolCompletedPayload,
  ToolResult,
  ToolStartedPayload,
} from './types.js'

export interface AgentLoopOptions {
  llm: LlmAdapter
  tools: ToolRegistry
  events: EventStore
  maxTurns?: number
  systemPrompt?: string
  idFactory?: () => string
  now?: () => string
}

export interface AgentRunInput {
  session: Session
  prompt: string
  model?: string
  signal?: AbortSignal
}

export interface AgentRunResult {
  run: Run
  finalMessage?: Message
  error?: RunErrorInfo
}

export class AgentLoop {
  private readonly maxTurns: number
  private readonly idFactory: () => string
  private readonly now: () => string

  constructor(private readonly options: AgentLoopOptions) {
    this.maxTurns = options.maxTurns ?? 20
    this.idFactory = options.idFactory ?? randomUUID
    this.now = options.now ?? (() => new Date().toISOString())
  }

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const { session, prompt, signal } = input
    const run: Run = {
      id: this.idFactory(),
      sessionId: session.id,
      status: 'running',
      model: input.model ?? session.defaultModel,
      startedAt: this.now(),
    }

    const append = (type: EventType, payload: unknown): Promise<HarnessEvent> =>
      this.options.events.append({
        id: this.idFactory(),
        sessionId: session.id,
        runId: run.id,
        schemaVersion: 1,
        type,
        payload,
        createdAt: this.now(),
      })

    try {
      const runStarted: RunStartedPayload = { run, input: prompt }
      await append('run.started', runStarted)

      const userMessage: Message = {
        id: this.idFactory(),
        runId: run.id,
        role: 'user',
        content: [{ type: 'text', text: prompt }],
        createdAt: this.now(),
      }
      await append('message.appended', userMessage)

      const conversation: LlmMessage[] = buildInitialMessages({
        prompt,
        ...(this.options.systemPrompt !== undefined ? { systemPrompt: this.options.systemPrompt } : {}),
      })

      for (let turn = 0; turn < this.maxTurns; turn++) {
        throwIfAborted(signal)

        const pendingDeltas: Promise<HarnessEvent>[] = []
        let modelTurn

        try {
          const request: LlmChatRequest = {
            model: run.model,
            messages: conversation,
            tools: this.options.tools.schemas(),
            ...(signal ? { signal } : {}),
          }
          modelTurn = await this.options.llm.streamChat(request, (event) => {
            pendingDeltas.push(append('model.delta', event))
          })
        } catch (error) {
          if (signal?.aborted || isAbortError(error)) {
            return await this.cancel(run, 'Aborted by signal', append)
          }
          throw error
        } finally {
          await Promise.allSettled(pendingDeltas)
        }

        const toolCalls: ToolCall[] = modelTurn.toolCalls.map((call) => ({
          ...call,
          status: 'pending',
        }))
        const modelCompleted: ModelCompletedPayload = {
          content: modelTurn.content,
          ...(modelTurn.reasoning !== undefined ? { reasoning: modelTurn.reasoning } : {}),
          toolCalls,
          finishReason: modelTurn.finishReason,
          usage: modelTurn.usage,
        }
        await append('model.completed', modelCompleted)

        const assistantParts: MessagePart[] = []
        if (modelTurn.reasoning) assistantParts.push({ type: 'thinking', text: modelTurn.reasoning })
        if (modelTurn.content) assistantParts.push({ type: 'text', text: modelTurn.content })
        for (const call of toolCalls) {
          assistantParts.push({ type: 'tool_call', callId: call.id })
        }

        const assistantMessage: Message = {
          id: this.idFactory(),
          runId: run.id,
          role: 'assistant',
          content: assistantParts,
          createdAt: this.now(),
        }
        await append('message.appended', assistantMessage)

        conversation.push({
          role: 'assistant',
          content: modelTurn.content,
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
        })

        if (toolCalls.length === 0) {
          const runCompleted: RunCompletedPayload = {
            finishReason: modelTurn.finishReason,
            usage: modelTurn.usage,
          }
          await append('run.completed', runCompleted)
          return {
            run: { ...run, status: 'completed', endedAt: this.now() },
            finalMessage: assistantMessage,
          }
        }

        for (const call of toolCalls) {
          throwIfAborted(signal)
          await append('tool.requested', call)
          const toolStarted: ToolStartedPayload = { callId: call.id, startedAt: this.now() }
          await append('tool.started', toolStarted)

          const startedAt = Date.now()
          const execution = await this.options.tools.execute(call, {
            workspaceRoot: session.workspaceRoot,
            ...(signal ? { signal } : {}),
          })
          const durationMs = Date.now() - startedAt
          const result: ToolResult = {
            callId: call.id,
            content: execution.content,
            isError: execution.isError,
            truncated: execution.truncated,
          }
          const toolCompleted: ToolCompletedPayload = {
            result,
            durationMs,
            ...(execution.meta !== undefined ? { meta: execution.meta } : {}),
          }
          await append('tool.completed', toolCompleted)

          const toolMessage: Message = {
            id: this.idFactory(),
            runId: run.id,
            role: 'tool',
            content: [{ type: 'tool_result', callId: call.id }],
            createdAt: this.now(),
            meta: {
              toolCallId: call.id,
              isError: execution.isError,
              truncated: execution.truncated,
            },
          }
          await append('message.appended', toolMessage)
          conversation.push({
            role: 'tool',
            content: execution.content,
            toolCallId: call.id,
          })
        }
      }

      const maxTurnsError: RunErrorInfo = {
        code: 'MAX_TURNS_EXCEEDED',
        message: `Exceeded maximum turns (${this.maxTurns})`,
        retryable: false,
      }
      const failure: RunFailedPayload = { error: maxTurnsError }
      await append('run.failed', failure)
      return {
        run: { ...run, status: 'failed', endedAt: this.now() },
        error: maxTurnsError,
      }
    } catch (error) {
      if (signal?.aborted || isAbortError(error) || (error instanceof HarnessError && error.code === 'RUN_CANCELLED')) {
        return await this.cancel(run, 'Aborted by signal', append)
      }

      const errorInfo = toRunErrorInfo(error)
      const failure: RunFailedPayload = { error: errorInfo }
      await append('run.failed', failure)
      return {
        run: { ...run, status: 'failed', endedAt: this.now() },
        error: errorInfo,
      }
    }
  }

  private async cancel(
    run: Run,
    reason: string,
    append: (type: EventType, payload: unknown) => Promise<HarnessEvent>,
  ): Promise<AgentRunResult> {
    const payload: RunCancelledPayload = { reason }
    await append('run.cancelled', payload)
    return {
      run: { ...run, status: 'cancelled', endedAt: this.now() },
      error: { code: 'RUN_CANCELLED', message: reason, retryable: false },
    }
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new HarnessError('RUN_CANCELLED', 'Run cancelled')
  }
}
