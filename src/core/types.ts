/**
 * Lifecycle of one agent run. `completed`, `failed`, `cancelled` and
 * `interrupted` are terminal; `waiting_approval` is transient while a tool
 * awaits the user's decision. Recovery treats any run without a terminal event
 * as `interrupted` (see src/session/recovery.ts).
 */
export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'waiting_approval' | 'interrupted'

/** Chat session metadata. `workspaceRoot` is the sandbox boundary for tools. */
export interface Session {
  id: string
  title: string
  workspaceRoot: string
  workspaceId?: string
  createdAt: string
  updatedAt: string
  defaultModel: string
}

/** Registered workspace directory; removing one never touches files on disk. */
export interface Workspace {
  id: string
  name: string
  rootPath: string
  createdAt: string
  updatedAt: string
}

/** One prompt-to-answer execution inside a session; `endedAt` is set on terminal states. */
export interface Run {
  id: string
  sessionId: string
  status: RunStatus
  model: string
  startedAt: string
  endedAt?: string
}

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool'

/**
 * A message part; persisted tool results are referenced by callId rather than
 * duplicated inline.
 */
export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; callId: string }
  | { type: 'tool_result'; callId: string }

/** Persisted `message.appended` projection; `seq` orders messages within a session. */
export interface Message {
  id: string
  runId: string
  role: MessageRole
  content: MessagePart[]
  createdAt: string
  meta?: Record<string, unknown>
}

/**
 * Tool call lifecycle. `pending` means requested but not yet decided, `approved`
 * means allowed and not yet started, `running` means execution began, and
 * `denied`/`cancelled` are negative outcomes. `interrupted` is assigned during
 * recovery to calls that never reported a result: they may have run, so they are
 * never replayed automatically.
 */
export type ToolCallStatus =
  'pending' | 'approved' | 'denied' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'

/** A tool invocation as recorded by `tool.requested`; the model may reuse ids across turns. */
export interface ToolCall {
  id: string
  name: string
  arguments: unknown
  status: ToolCallStatus
}

/** Outcome of a finished tool call. `content` is already bounded/redacted by the loop. */
export interface ToolResult {
  callId: string
  content: string
  isError: boolean
  truncated: boolean
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
}

/** Normalized finish reason across providers. */
export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error'

/**
 * All append-only event types. Session/projection events carry no `runId`;
 * model, tool and run lifecycle events are scoped to one run.
 */
export type EventType =
  | 'session.created'
  | 'message.appended'
  | 'run.started'
  | 'model.delta'
  | 'model.completed'
  | 'tool.requested'
  | 'approval.requested'
  | 'approval.resolved'
  | 'tool.started'
  | 'tool.completed'
  | 'context.compacted'
  | 'run.completed'
  | 'run.failed'
  | 'run.cancelled'
  | 'run.interrupted'

/** Append-only event envelope; `seq` is 1-based and strictly increasing per session. */
export interface HarnessEvent {
  id: string
  sessionId: string
  runId?: string
  seq: number
  schemaVersion: number
  type: EventType
  payload: unknown
  createdAt: string
}

export interface RunStartedPayload {
  run: Run
  input: string
}

export interface ModelCompletedPayload {
  content: string
  reasoning?: string
  toolCalls: ToolCall[]
  finishReason: FinishReason
  usage: TokenUsage
}

export interface ToolStartedPayload {
  callId: string
  startedAt: string
}

export interface ToolCompletedPayload {
  result: ToolResult
  durationMs: number
  meta?: Record<string, unknown>
}

/**
 * Verdict from the assist-mode risk review: `low` may be auto-approved only
 * after local restrictions pass; `manual`, `restricted` and `unavailable` all
 * fall back to asking the user.
 */
export type ApprovalReview = 'low' | 'manual' | 'restricted' | 'unavailable'

/** Outcome of an approval prompt; `allow_once` never persists for future calls. */
export type ApprovalDecision = 'allow_once' | 'deny'

export interface ApprovalRequestedPayload {
  assisted?: boolean
  callId: string
  toolName: string
  argsSummary: string
  reason: string
}

export interface ApprovalResolvedPayload {
  fullAccess?: boolean
  review?: ApprovalReview
  callId: string
  decision: ApprovalDecision
  reason?: string
  decidedAt: string
}

export interface RunCompletedPayload {
  finishReason: FinishReason
  usage: TokenUsage
}

export interface RunErrorInfo {
  code: string
  message: string
  retryable: boolean
}

export interface RunFailedPayload {
  error: RunErrorInfo
}

export interface RunCancelledPayload {
  reason?: string
}

export interface RunInterruptedPayload {
  reason: string
}
