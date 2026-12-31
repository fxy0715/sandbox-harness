import { contextBridge, ipcRenderer } from 'electron'

import {
  DESKTOP_API_KEY,
  DESKTOP_CHANNELS,
  type DesktopApi,
  type DesktopAppInfo,
} from '../shared/ipc.js'

const desktopApi: DesktopApi = {
  getAppInfo: (): Promise<DesktopAppInfo> => ipcRenderer.invoke(DESKTOP_CHANNELS.getAppInfo),
}

contextBridge.exposeInMainWorld(DESKTOP_API_KEY, desktopApi)
