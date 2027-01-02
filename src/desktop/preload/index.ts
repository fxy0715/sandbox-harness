import { contextBridge, ipcRenderer } from 'electron'

import { DESKTOP_API_KEY, DESKTOP_CHANNELS, type DesktopApi, type DesktopAppInfo } from '../shared/ipc.js'

// The renderer only ever sees this whitelist: typed methods calling fixed
// channels. Raw ipcRenderer, Node APIs and Electron event objects never cross
// the contextBridge; onChatEvent strips the IpcRendererEvent and returns an
// unsubscribe function.
const desktopApi: DesktopApi = {
  getAppInfo: (): Promise<DesktopAppInfo> => ipcRenderer.invoke(DESKTOP_CHANNELS.getAppInfo),
  listWorkspaces: () => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceList),
  pickWorkspaceDirectory: () => ipcRenderer.invoke(DESKTOP_CHANNELS.workspacePickDirectory),
  addWorkspace: (rootPath, name) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceAdd, { rootPath, name }),
  editWorkspace: (id, name, rootPath) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceEdit, { id, name, rootPath }),
  renameWorkspace: (id, name) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceRename, { id, name }),
  deleteWorkspace: (id) => ipcRenderer.invoke(DESKTOP_CHANNELS.workspaceDelete, { id }),
  manageSession: (id, action) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatManageSession, id, action),
  listSessions: (workspaceId) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatListSessions, workspaceId),
  createSession: (input) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatCreateSession, input),
  listMessages: (sessionId) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatListMessages, sessionId),
  setApprovalMode: (sessionId, mode, workspaceId) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.setApprovalMode, { sessionId, mode, workspaceId }),
  sendMessage: (sessionId, prompt, mode) =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.chatSendMessage, { sessionId, prompt, mode }),
  listModels: () => ipcRenderer.invoke(DESKTOP_CHANNELS.chatListModels),
  setSessionModel: (sessionId, model) => ipcRenderer.invoke(DESKTOP_CHANNELS.chatSetModel, { sessionId, model }),
  decideApproval: (id, decision) => ipcRenderer.invoke(DESKTOP_CHANNELS.decideApproval, { id, decision }),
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
