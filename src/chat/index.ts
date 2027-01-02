export { chatTitle, isDefaultTitle } from './chat-title.js'
export { appendStep, type Step } from './answer-steps.js'
export { ChatError, type ChatErrorCode } from './errors.js'
export { ApprovalGate, ToolProjection, toolHistory } from './tool-progress.js'
export { ChatService, type ChatServiceOptions } from './service.js'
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
} from './protocol.js'
