// Typed contract shared by the Electron main, preload and renderer processes.
// Keep this module free of Electron and Node runtime imports.

export const DESKTOP_CHANNELS = {
  getAppInfo: 'desktop:app:get-info',
  chatListSessions: 'desktop:chat:list-sessions',
  chatCreateSession: 'desktop:chat:create-session',
  chatListMessages: 'desktop:chat:list-messages',
  chatSendMessage: 'desktop:chat:send-message',
  chatListModels: 'desktop:chat:list-models',
  chatSetModel: 'desktop:chat:set-model',
  decideApproval: 'desktop:chat:decide-approval',
  chatEvent: 'desktop:chat:event',
  workspaceList: 'desktop:workspace:list',
  workspacePickDirectory: 'desktop:workspace:pick-directory',
  workspaceAdd: 'desktop:workspace:add',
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

export interface DesktopApi {
  getAppInfo(): Promise<DesktopAppInfo>
  listWorkspaces(): Promise<DesktopWorkspace[]>
  pickWorkspaceDirectory(): Promise<string | null>
  addWorkspace(rootPath: string): Promise<DesktopWorkspace[]>
  renameWorkspace(id: string, name: string): Promise<DesktopWorkspace[]>
  deleteWorkspace(id: string): Promise<DesktopWorkspace[]>
  listSessions(workspaceId?: string): Promise<DesktopChatSession[]>
  createSession(input?: { title?: string; workspaceId?: string }): Promise<DesktopChatSession>
  listMessages(sessionId: string): Promise<DesktopChatMessage[]>
  sendMessage(sessionId: string, prompt: string): Promise<DesktopChatMessage[]>
  listModels(): Promise<DesktopModelOption[]>
  setSessionModel(sessionId: string, model: string): Promise<DesktopChatSession>
  decideApproval(id: string, decision: 'allow_once' | 'deny'): Promise<void>
  onChatEvent(listener: (event: DesktopChatEvent) => void): () => void
}

export interface DesktopModelOption {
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

export interface DesktopChatSession {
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
  | { type: 'text_delta'; sessionId: string; text: string }
  | { type: 'reasoning_delta'; sessionId: string; text: string }
  | { type: 'tool_update'; sessionId: string; tool: DesktopTool }
  | { type: 'approval'; sessionId: string; request: DesktopApproval | null }
  | { type: 'run_finished'; sessionId: string; status: string; errorCode?: string }

export interface DesktopApproval {
  id: string
  workspace: string
  name: string
  args: string
}

export interface DesktopTool {
  id: string
  name: string
  args: string
  state: 'pending' | 'waiting' | 'running' | 'denied' | 'failed' | 'completed' | 'interrupted'
  output?: string
  durationMs?: number
  truncated?: boolean
}
