import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import {
  AgentLoop,
  createJsonLogger,
  SessionService,
  type HarnessEvent,
  type RunFailedPayload,
  type Session,
} from '../../core/index.js'
import {
  createDefaultFakeAdapter,
  createOpenAiCompatibleAdapterFromEnv,
  listAvailableModels,
  resolveDefaultModel,
  type LlmAdapter,
  type LlmMessage,
  type LlmStreamEvent,
} from '../../llm/index.js'
import { loadMySqlConfig, MySqlEventStore, type StoredMessage } from '../../session/index.js'
import { createBuiltInToolRegistry } from '../../tools/index.js'
import { ToolProjection, toolHistory, type ApprovalGate } from './tool-progress.js'
import type {
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopWorkspace,
} from '../shared/ipc.js'

export interface DesktopChatServiceOptions {
  env?: NodeJS.ProcessEnv
}

export class DesktopChatService {
  private readonly env: NodeJS.ProcessEnv
  private readonly store: MySqlEventStore
  private readonly sessionService: SessionService
  private readonly tools = createBuiltInToolRegistry()
  private readonly logger = createJsonLogger()

  constructor(options: DesktopChatServiceOptions = {}) {
    this.env = options.env ?? process.env
    this.store = new MySqlEventStore(loadMySqlConfig(this.env))
    this.sessionService = new SessionService(this.store)
  }

  async listWorkspaces(): Promise<DesktopWorkspace[]> {
    let workspaces = await this.store.listWorkspaces()
    if (workspaces.length === 0) {
      const rootPath = await this.defaultWorkspacePath()
      await this.store.createWorkspace({ name: basename(rootPath) || rootPath, rootPath })
      workspaces = await this.store.listWorkspaces()
    }
    return workspaces.map(toDesktopWorkspace)
  }

  async addWorkspace(rootPath: string): Promise<DesktopWorkspace[]> {
    const normalized = await normalizeWorkspacePath(rootPath)
    const existing = await this.store.findWorkspaceByRoot(normalized)
    if (existing) {
      throw new Error(`该目录已添加为工作区：${existing.name}`)
    }
    const name = (basename(normalized) || normalized).slice(0, 255)
    await this.store.createWorkspace({ name, rootPath: normalized })
    return this.listWorkspaces()
  }

  async renameWorkspace(id: string, name: string): Promise<DesktopWorkspace[]> {
    const value = name.trim()
    if (!value) throw new Error('工作区名称不能为空')
    if (value.length > 255) throw new Error('工作区名称过长')
    const workspace = await this.store.getWorkspace(id)
    if (!workspace) throw new Error('工作区不存在')
    await this.store.renameWorkspace(id, value)
    return this.listWorkspaces()
  }

  async deleteWorkspace(id: string): Promise<DesktopWorkspace[]> {
    const workspaces = await this.store.listWorkspaces()
    if (!workspaces.some((workspace) => workspace.id === id)) {
      throw new Error('工作区不存在')
    }
    if (workspaces.length <= 1) {
      throw new Error('至少保留一个工作区')
    }
    await this.store.deleteWorkspace(id)
    return this.listWorkspaces()
  }

  async listSessions(workspaceId?: string): Promise<DesktopChatSession[]> {
    const sessions = workspaceId
      ? await this.store.listSessionsByWorkspace(workspaceId)
      : await this.store.listSessions()
    return sessions.map(toDesktopSession)
  }

  async createSession(input?: { title?: string; workspaceId?: string }): Promise<DesktopChatSession> {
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
    if (!workspace) throw new Error('工作区不存在')

    const session = await this.sessionService.create({
      title: title && title.length > 0 ? title.slice(0, 255) : '新对话',
      workspaceRoot: workspace.rootPath,
      workspaceId: workspace.id,
      defaultModel: this.modelName(),
    })
    return toDesktopSession(session)
  }

  async listMessages(sessionId: string): Promise<DesktopChatMessage[]> {
    const messages = await this.store.listMessages(sessionId)
    const tools = toolHistory(await this.store.read(sessionId, true))
    const transcript = messages.filter((message) => message.role !== 'tool').map(toDesktopMessage)
    return [...transcript, ...tools].sort((a, b) => a.seq - b.seq)
  }

  listModels(): { id: string; label: string }[] {
    return listAvailableModels(this.env).map((id) => ({
      id,
      label: id === 'fake' ? 'fake (本地模拟)' : id,
    }))
  }

  async setSessionModel(sessionId: string, model: string): Promise<DesktopChatSession> {
    const value = model.trim()
    if (!listAvailableModels(this.env).includes(value)) {
      throw new Error(`Unsupported model: ${value}`)
    }
    await this.store.updateSessionModel(sessionId, value)
    const session = await this.store.getSession(sessionId)
    if (!session) throw new Error('Session not found')
    return toDesktopSession(session)
  }

  async sendMessage(
    sessionId: string, prompt: string, approvals: ApprovalGate,
    onEvent: (event: DesktopChatEvent) => void, signal: AbortSignal,
  ): Promise<DesktopChatMessage[]> {
    const text = prompt.trim()
    if (!text) throw new Error('Message is empty')

    const session = await this.store.getSession(sessionId)
    if (!session) throw new Error('Session not found')

    const model = session.defaultModel || this.modelName()
    const history = await this.buildHistory(sessionId)
    const progress = new ToolProjection()
    const emit = (event: HarnessEvent): void => {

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
      systemPrompt: [
        'You are sandbox-harness, a local-first coding assistant. Stay inside the workspace.',
        'Inspect before editing. File changes and shell commands require individual user approval.',
        'Respect denials, do not retry denied actions, and report tool errors honestly.',
      ].join('\n'),
      approvalHandler: (request) => signal.aborted ? 'deny' : approvals.ask(session.workspaceRoot, request),
      logger: this.logger,
      onEvent: emit,
    })
    const result = await loop.run({ session, prompt: text, model, history, signal })

    if (result.run.status !== 'completed') {
      throw new Error(
        `${result.error?.code ?? 'RUN_FAILED'}: ${result.error?.message ?? result.run.status}`,
      )
    }

    return this.listMessages(sessionId)
  }

  async close(): Promise<void> {
    await this.store.close()
  }

  private createLlm(model: string): LlmAdapter {
    return model === 'fake'
      ? createDefaultFakeAdapter()
      : createOpenAiCompatibleAdapterFromEnv(this.env, model)
  }

  private modelName(): string {
    return resolveDefaultModel(this.env)
  }

  private async defaultWorkspacePath(): Promise<string> {
    const workspace = this.env['SANDBOX_HARNESS_WORKSPACE']?.trim()
    const candidate = workspace && workspace.length > 0 ? resolve(workspace) : process.cwd()
    try {
      const real = await realpath(candidate)
      const info = await stat(real)
      if (info.isDirectory()) return real
    } catch {
      // Fall back to the current working directory when the configured path is unavailable.
    }
    return process.cwd()
  }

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
    throw new Error(`工作区目录不存在：${inputPath}`)
  }
  const info = await stat(real)
  if (!info.isDirectory()) {
    throw new Error(`工作区路径不是目录：${inputPath}`)
  }
  return real
}

function toDesktopSession(session: Session): DesktopChatSession {
  return {
    id: session.id,
    title: session.title,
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
