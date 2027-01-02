// Typed contract shared by the Electron main, preload and renderer processes.
// Chat DTO types live in src/chat/protocol.ts (also used by the HTTP/SSE server);
// this module re-exports them so renderer imports stay stable.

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

/** Global name under which preload exposes the API (`window.desktop`). */
export const DESKTOP_API_KEY = 'desktop' as const

import type {
  ApprovalMode,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopModelOption,
  DesktopWorkspace,
  SessionAction,
} from '../../chat/protocol.js'

export type {
  ApprovalMode,
  DesktopApproval,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopMessagePart,
  DesktopModelOption,
  DesktopTool,
  DesktopWorkspace,
  SessionAction,
} from '../../chat/protocol.js'

/** App/runtime versions shown in the About panel. */
export interface DesktopAppInfo {
  name: string
  version: string
  platform: NodeJS.Platform
  electronVersion: string
  chromeVersion: string
  nodeVersion: string
}

/**
 * Whitelisted API exposed by preload to the renderer. Every method maps to one
 * fixed IPC channel; chat events arrive through `onChatEvent` (unsubscribe by
 * calling the returned function).
 */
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
  createSession(input?: {
    title?: string
    workspaceId?: string
    model?: string
    fullAccess?: boolean
  }): Promise<DesktopChatSession>
  listMessages(sessionId: string): Promise<DesktopChatMessage[]>
  sendMessage(sessionId: string, prompt: string, mode?: ApprovalMode): Promise<DesktopChatMessage[]>
  listModels(): Promise<DesktopModelOption[]>
  setSessionModel(sessionId: string, model: string): Promise<DesktopChatSession>
  decideApproval(id: string, decision: 'allow_once' | 'deny'): Promise<void>
  onChatEvent(listener: (event: DesktopChatEvent) => void): () => void
}
