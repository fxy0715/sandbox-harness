import { app, BrowserWindow, dialog, ipcMain } from 'electron'

import { DESKTOP_CHANNELS, type DesktopAppInfo, type DesktopChatEvent, type SessionAction } from '../shared/ipc.js'
import { createAppInfo } from './app-info.js'
import { ApprovalGrants } from './approval-grants.js'
import { ApprovalGate } from '../../chat/tool-progress.js'
import { ChatService } from '../../chat/service.js'

/**
 * Registers every desktop:* IPC handler. Mutating or event-subscribing requests
 * are accepted only from the window's main frame; a per-window ApprovalGate
 * blocks concurrent runs; full-access grants come from ApprovalGrants and can
 * only be issued after the native confirmation dialog. Handlers are thin
 * adapters over ChatService, where the business rules live.
 */
export function registerIpcHandlers(): void {
  const chatService = new ChatService()
  const gates = new Map<Electron.WebContents, ApprovalGate>()

  // Only the main process can issue a full-access grant. A renderer flag alone is insufficient.
  const grants = new ApprovalGrants<Electron.WebContents>()
  const watched = new WeakSet<Electron.WebContents>()
  ipcMain.handle(
    DESKTOP_CHANNELS.setApprovalMode,
    async (event, payload: { sessionId?: unknown; mode?: unknown; workspaceId?: unknown }) => {
      const { sender, senderFrame } = event
      const window = BrowserWindow.fromWebContents(sender)
      if (!window || !senderFrame || senderFrame !== sender.mainFrame || gates.has(sender)) {
        throw new Error('当前无法修改审批权限')
      }
      const sessionId = payload?.sessionId === null ? null : requireString(payload?.sessionId, 'sessionId')
      if (payload.mode === 'ask' || payload.mode === 'assist') {
        grants.revoke(sender)
        return true
      }
      if (payload.mode !== 'full') throw new Error('未知审批模式')
      const session = sessionId ? await chatService.sessionForApproval(sessionId) : null
      const workspaceId = session ? session.workspaceId : requireString(payload.workspaceId, 'workspaceId')
      const root = session
        ? session.workspaceRoot
        : (await chatService.listWorkspaces()).find((w) => w.id === workspaceId)?.rootPath
      if (!root) throw new Error('工作区不存在')
      if (window.isDestroyed() || senderFrame !== sender.mainFrame) return false
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        title: '完全访问权限',
        message: '允许当前对话直接修改文件和执行命令？',
        detail: `工作区：${root}\n\n将不再逐次请求批准。Shell 命令以当前用户权限运行，可以访问网络及工作区外的文件。仅在信任当前任务时开启。`,
        buttons: ['取消', '开启完全访问权限'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (response !== 1 || window.isDestroyed() || senderFrame !== sender.mainFrame) return false
      if (!watched.has(sender)) {
        watched.add(sender)
        sender.on('did-start-loading', () => grants.revoke(sender))
        sender.on('render-process-gone', () => grants.revoke(sender))
      }
      grants.issue(sender, { sessionId, workspaceId, root })
      return true
    },
  )

  ipcMain.handle(DESKTOP_CHANNELS.getAppInfo, (): DesktopAppInfo =>
    createAppInfo({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      versions: process.versions,
    }),
  )

  ipcMain.handle(DESKTOP_CHANNELS.workspaceList, () => chatService.listWorkspaces())
  const pickedDirectories = new WeakMap<Electron.WebContents, string>()
  ipcMain.handle(DESKTOP_CHANNELS.workspacePickDirectory, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    if (path) pickedDirectories.set(event.sender, path)
    return path
  })
  ipcMain.handle(DESKTOP_CHANNELS.workspaceAdd, (_event, payload: { rootPath?: unknown; name?: unknown }) =>
    chatService.addWorkspace(
      requireString(payload?.rootPath, 'rootPath'),
      payload.name === undefined ? undefined : requireString(payload.name, 'name'),
    ),
  )
  ipcMain.handle(DESKTOP_CHANNELS.workspaceRename, (_event, payload: { id?: unknown; name?: unknown }) =>
    chatService.editWorkspace(requireString(payload?.id, 'id'), requireString(payload?.name, 'name')),
  )
  ipcMain.handle(
    DESKTOP_CHANNELS.workspaceEdit,
    async (event, payload: { id?: unknown; name?: unknown; rootPath?: unknown }) => {
      const { sender, senderFrame } = event
      const id = requireString(payload?.id, 'id')
      const rootPath = requireString(payload?.rootPath, 'rootPath')
      if (
        !senderFrame ||
        senderFrame !== sender.mainFrame ||
        gates.has(sender) ||
        pickedDirectories.get(sender) !== rootPath
      ) {
        throw new Error('请在任务结束后重新选择工作区目录')
      }
      const updated = await chatService.editWorkspace(id, requireString(payload.name, 'name'), rootPath)
      pickedDirectories.delete(sender)
      grants.revokeWorkspace(sender, id)
      return updated
    },
  )
  ipcMain.handle(DESKTOP_CHANNELS.workspaceDelete, (_event, payload: { id?: unknown }) =>
    chatService.deleteWorkspace(requireString(payload?.id, 'id')),
  )

  ipcMain.handle(
    DESKTOP_CHANNELS.chatManageSession,
    async ({ sender, senderFrame }, id: unknown, action: SessionAction) => {
      if (!senderFrame || senderFrame !== sender.mainFrame || gates.has(sender)) {
        throw new Error('请在任务结束后管理对话')
      }
      const sessionId = requireString(id, 'id')
      await chatService.manageSession(sessionId, action)
      if (action.type === 'delete' || action.type === 'archive') grants.revokeSession(sender, sessionId)
    },
  )
  ipcMain.handle(DESKTOP_CHANNELS.chatListSessions, (_event, workspaceId: unknown) =>
    chatService.listSessions(typeof workspaceId === 'string' && workspaceId.length > 0 ? workspaceId : undefined),
  )
  ipcMain.handle(
    DESKTOP_CHANNELS.chatCreateSession,
    async ({ sender }, input?: { title?: unknown; workspaceId?: unknown; model?: unknown; fullAccess?: unknown }) => {
      const grant = grants.get(sender)
      const session = await chatService.createSession({
        ...(typeof input?.model === 'string' ? { model: input.model } : {}),
        ...(typeof input?.title === 'string' ? { title: input.title } : {}),
        ...(typeof input?.workspaceId === 'string' && input.workspaceId.length > 0
          ? { workspaceId: input.workspaceId }
          : {}),
      })
      if (grant) grants.bindCreatedSession(sender, grant, session, input?.fullAccess === true)
      return session
    },
  )
  ipcMain.handle(DESKTOP_CHANNELS.chatListMessages, ({ sender }, sessionId: unknown) => {
    grants.revokeUnlessSession(sender, sessionId)
    return chatService.listMessages(requireString(sessionId, 'sessionId'))
  })
  ipcMain.handle(DESKTOP_CHANNELS.chatListModels, () => chatService.listModels())
  ipcMain.handle(DESKTOP_CHANNELS.chatSetModel, ({ sender }, payload: { sessionId?: unknown; model?: unknown }) => {
    grants.revoke(sender)
    return chatService.setSessionModel(
      requireString(payload?.sessionId, 'sessionId'),
      requireString(payload?.model, 'model'),
    )
  })
  ipcMain.handle(
    DESKTOP_CHANNELS.chatSendMessage,
    async (event, payload: { sessionId?: unknown; prompt?: unknown; mode?: unknown }) => {
      const { sender } = event
      if (!BrowserWindow.fromWebContents(sender) || !event.senderFrame || event.senderFrame !== sender.mainFrame) {
        throw new Error('无效的请求来源')
      }
      if (gates.has(sender)) throw new Error('当前窗口已有运行中的任务')
      const sessionId = requireString(payload?.sessionId, 'sessionId')
      const prompt = requireString(payload?.prompt, 'prompt')
      const mode = payload.mode ?? 'ask'
      if (mode !== 'ask' && mode !== 'assist' && mode !== 'full') throw new Error('未知审批模式')
      if (mode === 'full' && !grants.allowsFull(sender, sessionId)) throw new Error('完全访问权限已失效，请重新选择')
      if (mode !== 'full') grants.revoke(sender)
      const controller = new AbortController()
      const send = (data: DesktopChatEvent): void => {
        if (!controller.signal.aborted && !sender.isDestroyed()) sender.send(DESKTOP_CHANNELS.chatEvent, data)
      }
      const gate = new ApprovalGate((request) => send({ type: 'approval', sessionId, request }))
      gates.set(sender, gate)
      const stop = (): void => {
        controller.abort()
        gate.deny()
      }
      sender.once('destroyed', stop)
      sender.once('did-start-loading', stop)
      sender.once('render-process-gone', stop)
      try {
        return await chatService.sendMessage(sessionId, prompt, gate, send, controller.signal, mode)
      } finally {
        gates.delete(sender)
        sender.removeListener('destroyed', stop)
        sender.removeListener('did-start-loading', stop)
        sender.removeListener('render-process-gone', stop)
      }
    },
  )
  ipcMain.handle(DESKTOP_CHANNELS.decideApproval, (event, payload: { id?: unknown; decision?: unknown }) => {
    const gate = gates.get(event.sender)
    if (!gate || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('审批已失效')
    gate.decide(payload?.id, payload?.decision)
  })

  app.on('before-quit', () => {
    void chatService.close()
  })
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid ${name}`)
  }
  return value
}
