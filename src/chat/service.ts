import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import {
  AgentLoop,
  createJsonLogger,
  SessionService,
  type HarnessEvent,
  type RunFailedPayload,
  type Session,
} from '../core/index.js'
import {
  createDefaultFakeAdapter,
  createOpenAiCompatibleAdapterFromEnv,
  listAvailableModels,
  resolveDefaultModel,
  type LlmAdapter,
  type LlmMessage,
  type LlmStreamEvent,
} from '../llm/index.js'
import { loadMySqlConfig, MySqlEventStore, type StoredMessage } from '../session/index.js'
import { createBuiltInToolRegistry } from '../tools/index.js'
import { chatTitle, isDefaultTitle } from './chat-title.js'
import { ChatError } from './errors.js'
import { ToolProjection, toolHistory, type ApprovalGate } from './tool-progress.js'
import type {
  ApprovalMode,
  SessionAction,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopWorkspace,
} from './protocol.js'

/** Overrides the process environment (used by tests and desktop/HTTP adapters). */
export interface ChatServiceOptions {
  env?: NodeJS.ProcessEnv
}

/**
 * Transport-neutral chat orchestration shared by Electron IPC and the HTTP/SSE
 * server: workspace/session management on MySQL, model selection, and running
 * one prompt through AgentLoop while projecting harness events into
 * `DesktopChatEvent`s. Methods throw `Error`s whose messages are user-facing
 * (Chinese); adapters only translate them into responses.
 */
export class ChatService {
  private readonly env: NodeJS.ProcessEnv
  private readonly store: MySqlEventStore
  private readonly sessionService: SessionService
  private readonly tools = createBuiltInToolRegistry()
  private readonly logger = createJsonLogger()

  constructor(options: ChatServiceOptions = {}) {
    this.env = options.env ?? process.env
    this.store = new MySqlEventStore(loadMySqlConfig(this.env))
    this.sessionService = new SessionService(this.store)
  }

  async listWorkspaces(): Promise<DesktopWorkspace[]> {
    const workspaces = await this.store.listWorkspaces()
    return workspaces.map(toDesktopWorkspace)
  }

  /** Normalizes the path with realpath, rejects duplicates and returns the refreshed workspace list. */
  async addWorkspace(rootPath: string, displayName?: string): Promise<DesktopWorkspace[]> {
    const normalized = await normalizeWorkspacePath(rootPath)
    const existing = await this.store.findWorkspaceByRoot(normalized)
    if (existing) {
      throw new ChatError('conflict', `该目录已添加为工作区：${existing.name}`)
    }
    if (normalized.length > 1024) throw new ChatError('invalid_input', '工作区路径过长')
    const name = displayName === undefined ? (basename(normalized) || normalized).slice(0, 255) : displayName.trim()
    if (!name) throw new ChatError('invalid_input', '工作区名称不能为空')
    if (name.length > 255) throw new ChatError('invalid_input', '工作区名称过长')
    await this.store.createWorkspace({ name, rootPath: normalized })
    return this.listWorkspaces()
  }

  /** Renames the workspace; when `rootPath` changes the directory is moved for existing sessions (files untouched). */
  async editWorkspace(id: string, name: string, rootPath?: string): Promise<DesktopWorkspace[]> {
    const value = name.trim()
    if (!value) throw new ChatError('invalid_input', '工作区名称不能为空')
    if (value.length > 255) throw new ChatError('invalid_input', '工作区名称过长')
    const workspace = await this.store.getWorkspace(id)
    if (!workspace) throw new ChatError('not_found', '工作区不存在')
    if (rootPath && rootPath !== workspace.rootPath) {
      const normalized = await normalizeWorkspacePath(rootPath)
      if (normalized.length > 1024) throw new ChatError('invalid_input', '工作区路径过长')
      await this.store.updateWorkspace(id, value, normalized)
    } else {
      await this.store.renameWorkspace(id, value)
    }
    return this.listWorkspaces()
  }

  /** Deletes the workspace and its sessions/events/messages; local files are never deleted. */
  async deleteWorkspace(id: string): Promise<DesktopWorkspace[]> {
    if (!(await this.store.getWorkspace(id))) throw new ChatError('not_found', '工作区不存在')
    await this.store.deleteWorkspace(id)
    return this.listWorkspaces()
  }

  /** Chat list for a workspace: custom title or a title derived from the first prompt, with pin/archive flags. */
  async listSessions(workspaceId?: string): Promise<DesktopChatSession[]> {
    const sessions = await this.store.listChatSessions(workspaceId)
    const prompts = await this.store.firstUserPrompts(
      sessions.filter((session) => !session.customTitle && isDefaultTitle(session.title)).map((session) => session.id),
    )
    return sessions.map((session) => {
      const prompt = prompts.get(session.id)
      return {
        ...toDesktopSession(session, prompt),
        title: session.customTitle ?? chatTitle(session.title, prompt),
        pinned: session.pinned,
        archived: session.archived,
      }
    })
  }

  /** Applies rename/pin/unpin/archive/restore/delete to the session_preferences table (or deletes the session). */
  async manageSession(id: string, action: SessionAction): Promise<void> {
    switch (action?.type) {
      case 'rename': {
        const title = typeof action.title === 'string' ? action.title.trim() : ''
        if (!title || title.length > 255) throw new ChatError('invalid_input', '对话名称需为 1 到 255 个字符')
        return this.store.setSessionPreference(id, 'custom_title', title)
      }
      case 'pin':
      case 'unpin':
        return this.store.setSessionPreference(id, 'pinned', action.type === 'pin')
      case 'archive':
      case 'restore':
        return this.store.setSessionPreference(id, 'archived', action.type === 'archive')
      case 'delete':
        return this.store.deleteSession(id)
      default:
        throw new ChatError('invalid_input', '未知对话操作')
    }
  }

  /** Creates a session in the given workspace (or the first one) after validating the requested model. */
  async createSession(input?: { title?: string; workspaceId?: string; model?: string }): Promise<DesktopChatSession> {
    const title = input?.title?.trim()
    let workspace: { id: string; rootPath: string } | null
    if (input?.workspaceId) {
      const found = await this.store.getWorkspace(input.workspaceId)
      workspace = found ? { id: found.id, rootPath: found.rootPath } : null
    } else {
      const workspaces = await this.listWorkspaces()
      const first = workspaces[0]
      workspace = first ? { id: first.id, rootPath: first.rootPath } : null
    }
    if (!workspace) throw new ChatError('not_found', '工作区不存在')

    if (input?.model && !listAvailableModels(this.env).includes(input.model)) {
      throw new ChatError('unsupported_model', 'Unsupported model')
    }
    const session = await this.sessionService.create({
      title: title && title.length > 0 ? title.slice(0, 255) : '新聊天',
      workspaceRoot: workspace.rootPath,
      workspaceId: workspace.id,
      defaultModel: input?.model || this.modelName(),
    })
    return toDesktopSession(session)
  }

  /** Merges persisted messages with tool cards rebuilt from the event log, ordered by `seq`. */
  async listMessages(sessionId: string): Promise<DesktopChatMessage[]> {
    const messages = await this.store.listMessages(sessionId)
    const tools = toolHistory(await this.store.read(sessionId, true))
    const transcript = messages.filter((message) => message.role !== 'tool').map(toDesktopMessage)
    return [...transcript, ...tools].sort((a, b) => a.seq - b.seq)
  }

  listModels(): { id: string; label: string; isDefault: boolean }[] {
    const defaultModel = this.modelName()
    return listAvailableModels(this.env).map((id) => ({
      id,
      isDefault: id === defaultModel,
      label: id === 'fake' ? 'fake (本地模拟)' : id,
    }))
  }

  async setSessionModel(sessionId: string, model: string): Promise<DesktopChatSession> {
    const value = model.trim()
    if (!listAvailableModels(this.env).includes(value)) {
      throw new ChatError('unsupported_model', `Unsupported model: ${value}`)
    }
    await this.store.updateSessionModel(sessionId, value)
    const session = await this.store.getSession(sessionId)
    if (!session) throw new ChatError('not_found', 'Session not found')
    const prompts = await this.store.firstUserPrompts([sessionId])
    return toDesktopSession(session, prompts.get(sessionId))
  }

  async sessionForApproval(sessionId: string): Promise<Session> {
    const session = await this.store.getSession(sessionId)
    if (!session) throw new ChatError('not_found', 'Session not found')
    return session
  }

  /**
   * Runs one prompt: builds the AgentLoop for the session's model/workspace
   * (policy `workspaceWrite`, approval mode per chat), forwards streaming events
   * through `onEvent`, and resolves with the refreshed transcript once the run
   * completes. Non-completed runs (failed/cancelled) throw an Error carrying
   * the error code; the events are already persisted either way.
   */
  async sendMessage(
    sessionId: string,
    prompt: string,
    approvals: ApprovalGate,
    onEvent: (event: DesktopChatEvent) => void,
    signal: AbortSignal,
    mode: ApprovalMode = 'ask',
  ): Promise<DesktopChatMessage[]> {
    const text = prompt.trim()
    if (!text) throw new ChatError('invalid_input', 'Message is empty')

    const session = await this.sessionForApproval(sessionId)

    const model = session.defaultModel || this.modelName()
    const history = await this.buildHistory(sessionId)
    const progress = new ToolProjection()
    const emit = (event: HarnessEvent): void => {
      if (
        event.type === 'message.appended' &&
        !history.length &&
        isDefaultTitle(session.title) &&
        (event.payload as { role: string }).role === 'user'
      ) {
        onEvent({ type: 'session_title', sessionId, title: chatTitle(session.title, text) })
      }

      if (event.type === 'model.delta') {
        const delta = event.payload as LlmStreamEvent
        if (delta.type === 'text_delta' && delta.text) {
          onEvent({ type: 'text_delta', sessionId, text: delta.text })
        } else if (delta.type === 'reasoning_delta' && delta.text) {
          onEvent({ type: 'reasoning_delta', sessionId, text: delta.text })
        }
        return
      }

      const tool = progress.update(event)
      if (tool) onEvent({ type: 'tool_update', sessionId, tool: { ...tool } })

      if (event.type === 'run.completed') {
        onEvent({ type: 'run_finished', sessionId, status: 'completed' })
      } else if (event.type === 'run.failed') {
        onEvent({
          type: 'run_finished',
          sessionId,
          status: 'failed',
          errorCode: (event.payload as RunFailedPayload).error.code,
        })
      } else if (event.type === 'run.cancelled') {
        onEvent({ type: 'run_finished', sessionId, status: 'cancelled' })
      }
    }

    const loop = new AgentLoop({
      llm: this.createLlm(model),
      tools: this.tools,
      events: this.store,
      policy: 'workspaceWrite',
      // 'fake' replies are scripted and never emit the literal LOW verdict, so assist
      // mode would always degrade to a manual review; skip the review call entirely.
      approvalMode: mode === 'assist' && model === 'fake' ? 'ask' : mode,
      systemPrompt: [
        'You are sandbox-harness, a local-first coding assistant. Stay inside the workspace.',
        mode === 'full'
          ? 'Inspect before editing. Only take actions needed for the user request. Confirm destructive changes.'
          : 'Inspect before editing. File changes and shell commands require individual approval.',
        'Respect denials, do not retry denied actions, and report tool errors honestly.',
      ].join('\n'),
      approvalHandler: (request) => (signal.aborted ? 'deny' : approvals.ask(session.workspaceRoot, request)),
      logger: this.logger,
      onEvent: emit,
    })
    const result = await loop.run({ session, prompt: text, model, history, signal })

    if (result.run.status !== 'completed') {
      throw new ChatError(
        'run_failed',
        `${result.error?.code ?? 'RUN_FAILED'}: ${result.error?.message ?? result.run.status}`,
      )
    }

    return this.listMessages(sessionId)
  }

  /** Closes the MySQL pool; called on app quit / server shutdown. */
  async close(): Promise<void> {
    await this.store.close()
  }

  private createLlm(model: string): LlmAdapter {
    if (model === 'fake') {
      // SANDBOX_HARNESS_FAKE_SCENARIO=write makes the scripted model propose a
      // workspace write so end-to-end tests can exercise the approval dialog.
      return createDefaultFakeAdapter(this.env['SANDBOX_HARNESS_FAKE_SCENARIO'] === 'write' ? 'write' : 'tools')
    }
    return createOpenAiCompatibleAdapterFromEnv(this.env, model)
  }

  private modelName(): string {
    return resolveDefaultModel(this.env)
  }

  /** Stored user/assistant text messages become LLM history; tool messages are excluded. */
  private async buildHistory(sessionId: string): Promise<LlmMessage[]> {
    const stored = await this.store.listMessages(sessionId)
    const history: LlmMessage[] = []

    for (const message of stored) {
      if (message.role !== 'user' && message.role !== 'assistant') continue
      const text = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('')
      if (text.length > 0) history.push({ role: message.role, content: text })
    }

    return history
  }
}

async function normalizeWorkspacePath(inputPath: string): Promise<string> {
  const candidate = resolve(inputPath)
  let real: string
  try {
    real = await realpath(candidate)
  } catch {
    throw new ChatError('not_found', `工作区目录不存在：${inputPath}`)
  }
  const info = await stat(real)
  if (!info.isDirectory()) {
    throw new ChatError('invalid_input', `工作区路径不是目录：${inputPath}`)
  }
  return real
}

function toDesktopSession(session: Session, prompt?: string): DesktopChatSession {
  return {
    id: session.id,
    title: chatTitle(session.title, prompt),
    archived: false,
    pinned: false,
    workspaceRoot: session.workspaceRoot,
    workspaceId: session.workspaceId ?? '',
    defaultModel: session.defaultModel,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
}

function toDesktopWorkspace(workspace: {
  id: string
  name: string
  rootPath: string
  createdAt: string
  updatedAt: string
  sessionCount: number
}): DesktopWorkspace {
  return {
    id: workspace.id,
    name: workspace.name,
    rootPath: workspace.rootPath,
    sessionCount: workspace.sessionCount,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  }
}

function toDesktopMessage(message: StoredMessage): DesktopChatMessage {
  return {
    id: message.id,
    sessionId: message.sessionId,
    runId: message.runId,
    seq: message.seq,
    role: message.role,
    content: message.content,
    ...(message.meta !== undefined ? { meta: message.meta } : {}),
    createdAt: message.createdAt,
  }
}
