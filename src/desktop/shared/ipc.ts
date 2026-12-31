// Typed contract shared by the Electron main, preload and renderer processes.
// Keep this module free of Electron and Node runtime imports.

export const DESKTOP_CHANNELS = {
  getAppInfo: 'desktop:app:get-info',
  chatManageSession: 'desktop:chat:manage-session',
  chatListSessions: 'desktop:chat:list-sessions',
  chatCreateSession: 'desktop:chat:create-session',
  chatListMessages: 'desktop:chat:list-messages',
  chatSendMessage: 'desktop:chat:send-message',
  chatListModels: 'desktop:chat:list-models',
  chatSetModel: 'desktop:chat:set-model',
  decideApproval: 'desktop:chat:decide-approval',
  setApprovalMode: 'desktop:chat:set-approval-mode',
  chatEvent: 'desktop:chat:event',
  workspaceList: 'desktop:workspace:list',
  workspacePickDirectory: 'desktop:workspace:pick-directory',
  workspaceAdd: 'desktop:workspace:add',
  workspaceEdit: 'desktop:workspace:edit',
  workspaceRename: 'desktop:workspace:rename',
  workspaceDelete: 'desktop:workspace:delete',
} as const

export const DESKTOP_API_KEY = 'desktop' as const

export interface DesktopAppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
  chromeVersion: string
  nodeVersion: string
}

export type ApprovalMode = 'ask' | 'assist' | 'full'

export interface DesktopApi {
  setApprovalMode(sessionId: string | null, mode: ApprovalMode, workspaceId?: string): Promise<boolean>
  getAppInfo(): Promise<DesktopAppInfo>
  listWorkspaces(): Promise<DesktopWorkspace[]>
  pickWorkspaceDirectory(): Promise<string | null>
  addWorkspace(rootPath: string, name?: string): Promise<DesktopWorkspace[]>
  editWorkspace(id: string, name: string, rootPath: string): Promise<DesktopWorkspace[]>
  renameWorkspace(id: string, name: string): Promise<DesktopWorkspace[]>
  deleteWorkspace(id: string): Promise<DesktopWorkspace[]>
  manageSession(id: string, action: SessionAction): Promise<void>
  listSessions(workspaceId?: string): Promise<DesktopChatSession[]>
  createSession(input?: { title?: string; workspaceId?: string; model?: string; fullAccess?: boolean }): Promise<DesktopChatSession>
  listMessages(sessionId: string): Promise<DesktopChatMessage[]>
  sendMessage(sessionId: string, prompt: string, mode?: ApprovalMode): Promise<DesktopChatMessage[]>
  listModels(): Promise<DesktopModelOption[]>
  setSessionModel(sessionId: string, model: string): Promise<DesktopChatSession>
  decideApproval(id: string, decision: 'allow_once' | 'deny'): Promise<void>
  onChatEvent(listener: (event: DesktopChatEvent) => void): () => void
}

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
