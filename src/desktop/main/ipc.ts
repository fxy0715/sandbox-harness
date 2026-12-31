import { app, BrowserWindow, dialog, ipcMain } from 'electron'

import { DESKTOP_CHANNELS, type DesktopAppInfo, type DesktopChatEvent } from '../shared/ipc.js'
import { createAppInfo } from './app-info.js'
import { ApprovalGate } from './tool-progress.js'
import { DesktopChatService } from './chat.js'

export function registerIpcHandlers(): void {
  const chatService = new DesktopChatService()
  const gates = new Map<Electron.WebContents, ApprovalGate>()

  ipcMain.handle(DESKTOP_CHANNELS.getAppInfo, (): DesktopAppInfo =>
    createAppInfo({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      versions: process.versions,
    }),
  )

  ipcMain.handle(DESKTOP_CHANNELS.workspaceList, () => chatService.listWorkspaces())
  ipcMain.handle(DESKTOP_CHANNELS.workspacePickDirectory, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(DESKTOP_CHANNELS.workspaceAdd, (_event, payload: { rootPath?: unknown }) =>
    chatService.addWorkspace(requireString(payload?.rootPath, 'rootPath')),
  )
  ipcMain.handle(
    DESKTOP_CHANNELS.workspaceRename,
    (_event, payload: { id?: unknown; name?: unknown }) =>
      chatService.renameWorkspace(
        requireString(payload?.id, 'id'),
        requireString(payload?.name, 'name'),
      ),
  )
  ipcMain.handle(DESKTOP_CHANNELS.workspaceDelete, (_event, payload: { id?: unknown }) =>
    chatService.deleteWorkspace(requireString(payload?.id, 'id')),
  )

  ipcMain.handle(DESKTOP_CHANNELS.chatListSessions, (_event, workspaceId: unknown) =>
    chatService.listSessions(
      typeof workspaceId === 'string' && workspaceId.length > 0 ? workspaceId : undefined,
    ),
  )
  ipcMain.handle(
    DESKTOP_CHANNELS.chatCreateSession,
    (_event, input?: { title?: unknown; workspaceId?: unknown }) =>
      chatService.createSession({
        ...(typeof input?.title === 'string' ? { title: input.title } : {}),
        ...(typeof input?.workspaceId === 'string' && input.workspaceId.length > 0
          ? { workspaceId: input.workspaceId }
          : {}),
      }),
  )
  ipcMain.handle(DESKTOP_CHANNELS.chatListMessages, (_event, sessionId: unknown) =>
    chatService.listMessages(requireString(sessionId, 'sessionId')),
  )
  ipcMain.handle(DESKTOP_CHANNELS.chatListModels, () => chatService.listModels())
  ipcMain.handle(DESKTOP_CHANNELS.chatSetModel, (_event, payload: { sessionId?: unknown; model?: unknown }) =>
    chatService.setSessionModel(
      requireString(payload?.sessionId, 'sessionId'),
      requireString(payload?.model, 'model'),
    ),
  )
  ipcMain.handle(
    DESKTOP_CHANNELS.chatSendMessage,
    async (event, payload: { sessionId?: unknown; prompt?: unknown }) => {
      const { sender } = event
      if (!BrowserWindow.fromWebContents(sender) || !event.senderFrame || event.senderFrame !== sender.mainFrame) {
        throw new Error('无效的请求来源')
      }
      if (gates.has(sender)) throw new Error('当前窗口已有运行中的任务')
      const sessionId = requireString(payload?.sessionId, 'sessionId')
      const prompt = requireString(payload?.prompt, 'prompt')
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
        return await chatService.sendMessage(sessionId, prompt, gate, send, controller.signal)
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
