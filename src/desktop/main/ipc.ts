import { app, BrowserWindow, dialog, ipcMain } from 'electron'

import { DESKTOP_CHANNELS, type DesktopAppInfo } from '../shared/ipc.js'
import { createAppInfo } from './app-info.js'
import { DesktopChatService } from './chat.js'

export function registerIpcHandlers(): void {
  const chatService = new DesktopChatService({
    onEvent: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
          window.webContents.send(DESKTOP_CHANNELS.chatEvent, event)
        }
      }
    },
  })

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
    (_event, payload: { sessionId?: unknown; prompt?: unknown }) =>
      chatService.sendMessage(
        requireString(payload?.sessionId, 'sessionId'),
        requireString(payload?.prompt, 'prompt'),
      ),
  )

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
