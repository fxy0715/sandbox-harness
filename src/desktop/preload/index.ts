import { contextBridge, ipcRenderer } from 'electron'

import {
  DESKTOP_API_KEY,
  DESKTOP_CHANNELS,
  type DesktopApi,
  type DesktopAppInfo,
} from '../shared/ipc.js'

const desktopApi: DesktopApi = {
  getAppInfo: (): Promise<DesktopAppInfo> => ipcRenderer.invoke(DESKTOP_CHANNELS.getAppInfo),
  listWorkspaces: () => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceList),
  pickWorkspaceDirectory: () => ipcRenderer.invoke(DESKTOP_CHANNELS.workspacePickDirectory),
  addWorkspace: (rootPath) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceAdd, { rootPath }),
  renameWorkspace: (id, name) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceRename, { id, name }),
  deleteWorkspace: (id) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceDelete, { id }),
  listSessions: (workspaceId) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.chatListSessions, workspaceId),
  createSession: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatCreateSession, input),
  listMessages: (sessionId) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatListMessages, sessionId),
  sendMessage: (sessionId, prompt) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.chatSendMessage, { sessionId, prompt }),
  listModels: () => ipcRenderer.invoke(DESKTOP_CHANNELS.chatListModels),
  setSessionModel: (sessionId, model) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.chatSetModel, { sessionId, model }),
  decideApproval: (id, decision) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.decideApproval, { id, decision }),
  onChatEvent: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof listener>[0]): void => {
      listener(payload)
    }
    ipcRenderer.on(DESKTOP_CHANNELS.chatEvent, wrapped)
    return () => {
      ipcRenderer.removeListener(DESKTOP_CHANNELS.chatEvent, wrapped)
    }
  },
}

contextBridge.exposeInMainWorld(DESKTOP_API_KEY, desktopApi)
