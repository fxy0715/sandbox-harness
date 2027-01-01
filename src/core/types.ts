export type RunStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'waiting_approval'
  | 'interrupted'

export interface Session {
  id: string
  title: string
  workspaceRoot: string
  workspaceId?: string
  createdAt: string
  updatedAt: string
  defaultModel: string
}

export interface Workspace {
  id: string
  name: string
  rootPath: string
  createdAt: string
  updatedAt: string
}

export interface Run {
  id: string
  sessionId: string
  status: RunStatus
  model: string
  startedAt: string
  endedAt?: string
}

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool'

export type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; callId: string }
  | { type: 'tool_result'; callId: string }

export interface Message {
  id: string
  runId: string
  role: MessageRole
  content: MessagePart[]
  createdAt: string
  meta?: Record<string, unknown>
}

export type ToolCallStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export interface ToolCall {
  id: string
  name: string
  arguments: unknown
  status: ToolCallStatus
}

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

export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error'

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

export type ApprovalReview = 'low' | 'manual' | 'restricted' | 'unavailable'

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
