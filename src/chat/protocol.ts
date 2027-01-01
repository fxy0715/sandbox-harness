// Transport-neutral chat wire protocol, shared by the Electron IPC layer and the
// local HTTP/SSE server. Keep this module free of Electron and Node runtime
// imports; the Desktop* names are historical but remain the single contract.

export type ApprovalMode = 'ask' | 'assist' | 'full'

export interface DesktopModelOption {
  isDefault?: boolean
  id: string
  label: string
}

export interface DesktopWorkspace {
  id: string
  name: string
  rootPath: string
  sessionCount: number
  createdAt: string
  updatedAt: string
}

export type SessionAction =
  | { type: 'rename'; title: string }
  | { type: 'pin' | 'unpin' | 'archive' | 'restore' | 'delete' }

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

export type DesktopMessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; callId: string }
  | { type: 'tool_result'; callId: string }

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

export type DesktopChatEvent =
  | { type: 'session_title'; sessionId: string; title: string }
  | { type: 'text_delta'; sessionId: string; text: string }
  | { type: 'reasoning_delta'; sessionId: string; text: string }
  | { type: 'tool_update'; sessionId: string; tool: DesktopTool }
  | { type: 'approval'; sessionId: string; request: DesktopApproval | null }
  | { type: 'run_finished'; sessionId: string; status: string; errorCode?: string }

export interface DesktopApproval {
  notice?: string
  id: string
  workspace: string
  name: string
  args: string
}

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
