// Transport-neutral chat wire protocol, shared by the Electron IPC layer and the
// local HTTP/SSE server. Keep this module free of Electron and Node runtime
// imports; the Desktop* names are historical but remain the single contract.

/**
 * Approval mode for a chat: `ask` reviews every risky call, `assist` may
 * auto-approve calls that pass both the model review and local checks, and
 * `full` skips per-call prompts (the desktop main process still requires a
 * native confirmation before `full` can be used).
 */
export type ApprovalMode = 'ask' | 'assist' | 'full'

/** Model catalog entry; `isDefault` reflects the resolved default for the current environment. */
export interface DesktopModelOption {
  isDefault?: boolean
  id: string
  label: string
}

/** Client-facing view of a workspace, including session count. */
export interface DesktopWorkspace {
  id: string
  name: string
  rootPath: string
  sessionCount: number
  createdAt: string
  updatedAt: string
}

/** Session management command accepted by chat IPC/HTTP adapters. */
export type SessionAction =
  { type: 'rename'; title: string } | { type: 'pin' | 'unpin' | 'archive' | 'restore' | 'delete' }

/** Client-facing session summary: title is resolved from preference or first prompt. */
export interface DesktopChatSession {
  pinned: boolean
  archived: boolean
  id: string
  title: string
  workspaceRoot: string
  workspaceId: string
  defaultModel: string
  createdAt: string
  updatedAt: string
}

/** Client-facing message part (same shape as the persisted projection). */
export type DesktopMessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; callId: string }
  | { type: 'tool_result'; callId: string }

/** Transcript entry; tool entries carry a projected `tool` card instead of content. */
export interface DesktopChatMessage {
  id: string
  sessionId: string
  runId: string
  seq: number
  tool?: DesktopTool
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: DesktopMessagePart[]
  meta?: Record<string, unknown>
  createdAt: string
}

/**
 * Incremental events pushed to a chat client over IPC or SSE. `text_delta`,
 * `reasoning_delta` and `tool_update` append/update streaming steps;
 * `approval` with a null request dismisses any pending dialog; `run_finished`
 * marks the end of the run and triggers a transcript refresh.
 */
export type DesktopChatEvent =
  | { type: 'session_title'; sessionId: string; title: string }
  | { type: 'text_delta'; sessionId: string; text: string }
  | { type: 'reasoning_delta'; sessionId: string; text: string }
  | { type: 'tool_update'; sessionId: string; tool: DesktopTool }
  | { type: 'approval'; sessionId: string; request: DesktopApproval | null }
  | { type: 'run_finished'; sessionId: string; status: string; errorCode?: string }

/** Approval dialog payload; `args` is redacted and pretty-printed for display. */
export interface DesktopApproval {
  notice?: string
  id: string
  workspace: string
  name: string
  args: string
}

/**
 * Projected tool card state. `reviewing` means assist-mode risk review is in
 * flight; `interrupted` means the run ended or recovered without a result.
 */
export interface DesktopTool {
  id: string
  name: string
  args: string
  autoApproved?: boolean
  fullAccess?: boolean
  state: 'pending' | 'reviewing' | 'waiting' | 'running' | 'denied' | 'failed' | 'completed' | 'interrupted'
  output?: string
  durationMs?: number
  truncated?: boolean
}
