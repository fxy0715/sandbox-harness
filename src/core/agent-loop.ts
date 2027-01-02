import { randomUUID } from 'node:crypto'

import { buildInitialMessages } from '../prompt/index.js'
import type { LlmAdapter, LlmChatRequest, LlmMessage } from '../llm/types.js'
import type { ToolRegistry } from '../tools/registry.js'
import { HarnessError, isAbortError, toRunErrorInfo } from './errors.js'
import { reviewToolCall } from './approval-review.js'
import { summarizeValue, type Logger } from './logger.js'
import { decideToolPermission, type PermissionPolicy } from './policy.js'
import type { EventStore } from './ports.js'
import type {
  ApprovalDecision,
  ApprovalRequestedPayload,
  ApprovalResolvedPayload,
  ApprovalReview,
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
  TokenUsage,
  ToolCall,
  ToolCompletedPayload,
  ToolResult,
  ToolStartedPayload,
} from './types.js'

/** Prompt shown to the approval handler for one tool call; `review` is set in assist mode. */
export interface ApprovalRequest {
  review?: ApprovalReview
  runId: string
  call: ToolCall
  toolName: string
  toolDescription: string
  argsSummary: string
  reason: string
}

/** Resolves an approval prompt to allow-once or deny; must respect `signal`. */
export type ApprovalHandler = (
  request: ApprovalRequest,
  signal?: AbortSignal,
) => Promise<ApprovalDecision> | ApprovalDecision

/**
 * Wiring for one loop. Omitted fields default to `maxTurns` 20,
 * `policy: 'workspaceWrite'`, `approvalMode: 'ask'` and no approval handler
 * (which means ask-level calls are denied).
 */
export interface AgentLoopOptions {
  llm: LlmAdapter
  tools: ToolRegistry
  events: EventStore
  maxTurns?: number
  systemPrompt?: string
  policy?: PermissionPolicy
  approvalHandler?: ApprovalHandler
  approvalMode?: 'ask' | 'assist' | 'full'
  logger?: Logger
  onEvent?: (event: HarnessEvent) => void
  idFactory?: () => string
  now?: () => string
}

/** Input for one run; `history` seeds the conversation before the new prompt. */
export interface AgentRunInput {
  session: Session
  prompt: string
  model?: string
  signal?: AbortSignal
  history?: LlmMessage[]
}

/** Outcome of one run: the terminal Run projection plus conversation state for the next run. */
export interface AgentRunResult {
  run: Run
  finalMessage?: Message
  error?: RunErrorInfo
  usage: TokenUsage
  conversation: LlmMessage[]
}

/**
 * Drives one prompt to a terminal state: ask the model, execute any tool
 * calls it requests (subject to policy and approval), feed results back, and
 * repeat until a turn has no tool calls, the signal aborts, an error occurs, or
 * `maxTurns` is exceeded. Every state change is an append-only EventStore
 * event, so runs are replayable from the log alone.
 */
export class AgentLoop {
  private readonly maxTurns: number
  private readonly policy: PermissionPolicy
  private readonly idFactory: () => string
  private readonly now: () => string

  constructor(private readonly options: AgentLoopOptions) {
    this.maxTurns = options.maxTurns ?? 20
    this.policy = options.policy ?? 'workspaceWrite'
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

    const append = async (type: EventType, payload: unknown): Promise<HarnessEvent> => {
      const stored = await this.options.events.append({
        id: this.idFactory(),
        sessionId: session.id,
        runId: run.id,
        schemaVersion: 1,
        type,
        payload,
        createdAt: this.now(),
      })
      this.options.onEvent?.(stored)
      return stored
    }

    // Once the user denies one call, assist-mode auto-approval is disabled for the
    // rest of this run so the model cannot re-earn trust by retrying variations.
    let approvalDenied = false
    let totalUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    let conversation: LlmMessage[] = []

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

      conversation = buildInitialMessages({
        prompt,
        ...(this.options.systemPrompt !== undefined ? { systemPrompt: this.options.systemPrompt } : {}),
        history: input.history ?? [],
      })

      for (let turn = 0; turn < this.maxTurns; turn++) {
        throwIfAborted(signal)

        // Serialize writes for this turn and observe failures while the stream is still open.
        let pendingDeltas = Promise.resolve()
        let deltaFailure: { error: unknown } | undefined
        let modelTurn

        try {
          const request: LlmChatRequest = {
            model: run.model,
            messages: conversation,
            tools: this.options.tools.schemas(),
            ...(signal ? { signal } : {}),
          }
          modelTurn = await this.options.llm.streamChat(request, (event) => {
            pendingDeltas = pendingDeltas.then(async () => {
              if (deltaFailure) return
              try {
                await append('model.delta', event)
              } catch (error) {
                deltaFailure = { error }
              }
            })
          })
        } finally {
          await pendingDeltas
        }
        if (deltaFailure) throw deltaFailure.error

        totalUsage = addUsage(totalUsage, modelTurn.usage)
        this.options.logger?.info('model.completed', {
          runId: run.id,
          turn: turn + 1,
          finishReason: modelTurn.finishReason,
          usage: modelTurn.usage,
        })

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
          this.options.logger?.info('run.completed', {
            runId: run.id,
            status: 'completed',
            usage: totalUsage,
          })
          return {
            run: { ...run, status: 'completed', endedAt: this.now() },
            finalMessage: assistantMessage,
            usage: totalUsage,
            conversation: [...conversation],
          }
        }

        // Tool calls run in the order the model requested them; each one is fully
        // recorded (requested → approval → started → completed) before the next.
        for (const call of toolCalls) {
          throwIfAborted(signal)
          await append('tool.requested', call)

          let autoApproved = false
          const definition = this.options.tools.get(call.name)
          if (definition) {
            const decision = decideToolPermission(definition, this.policy)

            if (decision.type === 'deny') {
              this.options.logger?.info('tool.denied', {
                runId: run.id,
                tool: call.name,
                reason: 'policy',
              })
              await this.recordToolResult(
                call,
                run.id,
                errorContent('PERMISSION_DENIED', decision.reason),
                true,
                false,
                0,
                undefined,
                append,
                conversation,
              )
              continue
            }

            if (decision.type === 'ask') {
              const argsSummary = summarizeValue(call.arguments)
              // `full` skips prompts because the adapter already verified a grant the
              // main process issued; `assist` consults the model review but never after a denial.
              const fullAccess = this.options.approvalMode === 'full'
              const assisted =
                this.options.approvalMode === 'assist' && !approvalDenied && !!this.options.approvalHandler
              const requested: ApprovalRequestedPayload = {
                ...(assisted ? { assisted: true } : {}),
                callId: call.id,
                toolName: call.name,
                argsSummary,
                reason: decision.reason,
              }
              await append('approval.requested', requested)

              let approval: ApprovalDecision = 'deny'
              let review: ApprovalReview | undefined
              if (assisted) {
                const result = await reviewToolCall(
                  this.options.llm,
                  run.model,
                  prompt,
                  session.workspaceRoot,
                  call,
                  signal,
                )
                throwIfAborted(signal)
                if (result.usage) totalUsage = addUsage(totalUsage, result.usage)
                review = result.review
              }
              if (fullAccess) {
                approval = 'allow_once'
              } else if (review === 'low') {
                autoApproved = true
                approval = 'allow_once'
              } else if (this.options.approvalHandler) {
                try {
                  approval = await this.options.approvalHandler(
                    {
                      runId: run.id,
                      call,
                      toolName: call.name,
                      toolDescription: definition.description,
                      ...(review ? { review } : {}),
                      argsSummary,
                      reason: decision.reason,
                    },
                    signal,
                  )
                } catch (error) {
                  if (signal?.aborted || isAbortError(error)) throw error
                  approval = 'deny'
                }
              }

              const resolved: ApprovalResolvedPayload = {
                ...(fullAccess ? { fullAccess: true } : {}),
                ...(review ? { review } : {}),
                callId: call.id,
                decision: approval,
                ...(approval === 'deny' ? { reason: 'User denied the tool call' } : {}),
                decidedAt: this.now(),
              }
              await append('approval.resolved', resolved)
              this.options.logger?.info('approval.resolved', {
                runId: run.id,
                tool: call.name,
                decision: approval,
              })

              if (approval === 'deny') {
                approvalDenied = true
                const denied = 'User denied the tool call'
                await this.recordToolResult(
                  call,
                  run.id,
                  errorContent('USER_DENIED', denied),
                  true,
                  false,
                  0,
                  undefined,
                  append,
                  conversation,
                )
                continue
              }
            }
          }

          // Cancellation can arrive while waiting for approval; re-check so an
          // aborted run never executes the tool or emits tool.started.
          throwIfAborted(signal)
          const toolStarted: ToolStartedPayload = { callId: call.id, startedAt: this.now() }
          await append('tool.started', toolStarted)

          const startedAt = Date.now()
          throwIfAborted(signal)
          const execution = await this.options.tools.execute(call, {
            ...(autoApproved ? { autoApproved: true } : {}),
            workspaceRoot: session.workspaceRoot,
            ...(signal ? { signal } : {}),
          })
          const durationMs = Date.now() - startedAt
          await this.recordToolResult(
            call,
            run.id,
            execution.content,
            execution.isError,
            execution.truncated,
            durationMs,
            execution.meta,
            append,
            conversation,
          )
          this.options.logger?.info('tool.completed', {
            runId: run.id,
            tool: call.name,
            durationMs,
            isError: execution.isError,
            truncated: execution.truncated,
            ...(execution.meta?.['exitCode'] !== undefined ? { exitCode: execution.meta['exitCode'] } : {}),
          })
        }
      }

      // Exhausting maxTurns is a failed run, never a silent completion.
      const maxTurnsError: RunErrorInfo = {
        code: 'MAX_TURNS_EXCEEDED',
        message: `Exceeded maximum turns (${this.maxTurns})`,
        retryable: false,
      }
      const failure: RunFailedPayload = { error: maxTurnsError }
      await append('run.failed', failure)
      this.options.logger?.error('run.failed', { runId: run.id, code: maxTurnsError.code })
      return {
        run: { ...run, status: 'failed', endedAt: this.now() },
        error: maxTurnsError,
        usage: totalUsage,
        conversation: [...conversation],
      }
    } catch (error) {
      // Cancellation is a normal terminal state; every other error becomes a
      // run.failed event with sanitized error info instead of propagating.
      if (signal?.aborted || isAbortError(error) || (error instanceof HarnessError && error.code === 'RUN_CANCELLED')) {
        return await this.cancel(run, 'Aborted by signal', append, totalUsage, conversation)
      }

      const errorInfo = toRunErrorInfo(error)
      const failure: RunFailedPayload = { error: errorInfo }
      await append('run.failed', failure)
      this.options.logger?.error('run.failed', { runId: run.id, code: errorInfo.code })
      return {
        run: { ...run, status: 'failed', endedAt: this.now() },
        error: errorInfo,
        usage: totalUsage,
        conversation: [...conversation],
      }
    }
  }

  /**
   * Completes a tool call in three projections: the tool.completed event, a
   * persisted tool message (referencing the call by id), and the in-memory
   * conversation fed to the next model turn.
   */
  private async recordToolResult(
    call: ToolCall,
    runId: string,
    content: string,
    isError: boolean,
    truncated: boolean,
    durationMs: number,
    meta: Record<string, unknown> | undefined,
    append: (type: EventType, payload: unknown) => Promise<HarnessEvent>,
    conversation: LlmMessage[],
  ): Promise<void> {
    const result: ToolResult = { callId: call.id, content, isError, truncated }
    const toolCompleted: ToolCompletedPayload = {
      result,
      durationMs,
      ...(meta !== undefined ? { meta } : {}),
    }
    await append('tool.completed', toolCompleted)

    const toolMessage: Message = {
      id: this.idFactory(),
      runId,
      role: 'tool',
      content: [{ type: 'tool_result', callId: call.id }],
      createdAt: this.now(),
      meta: {
        toolCallId: call.id,
        isError,
        truncated,
      },
    }
    await append('message.appended', toolMessage)
    conversation.push({
      role: 'tool',
      content,
      toolCallId: call.id,
    })
  }

  /** Emits run.cancelled and returns the terminal result for an aborted run. */
  private async cancel(
    run: Run,
    reason: string,
    append: (type: EventType, payload: unknown) => Promise<HarnessEvent>,
    usage: TokenUsage,
    conversation: LlmMessage[],
  ): Promise<AgentRunResult> {
    const payload: RunCancelledPayload = { reason }
    await append('run.cancelled', payload)
    this.options.logger?.info('run.cancelled', { runId: run.id, status: 'cancelled' })
    return {
      run: { ...run, status: 'cancelled', endedAt: this.now() },
      error: { code: 'RUN_CANCELLED', message: reason, retryable: false },
      usage,
      conversation: [...conversation],
    }
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new HarnessError('RUN_CANCELLED', 'Run cancelled')
  }
}

function addUsage(left: TokenUsage, right: TokenUsage): TokenUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    totalTokens: left.totalTokens + right.totalTokens,
  }
}

function errorContent(code: string, message: string): string {
  return JSON.stringify({ code, message })
}
