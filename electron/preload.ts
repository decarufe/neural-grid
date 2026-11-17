import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { NeuralApi } from '../shared/types'

function on<T>(channel: string, cb: (v: T) => void) {
  const h = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: NeuralApi = {
  onEvents: (cb) => on('neural:events', cb),
  onSessions: (cb) => on('neural:sessions', cb),
  onProgress: (cb) => on('neural:progress', cb),
  onMode: (cb) => on('neural:mode', cb),
  setMode: (m) => ipcRenderer.send('neural:set-mode', m),
  setDemoSpeed: (s) => ipcRenderer.send('neural:demo-speed', s),
  ready: () => ipcRenderer.send('neural:ready'),
  toggleFullscreen: () => ipcRenderer.send('neural:fullscreen'),
  minimize: () => ipcRenderer.send('neural:minimize'),
  close: () => ipcRenderer.send('neural:close')
}

contextBridge.exposeInMainWorld('neural', api)
