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
  onSys: (cb) => on('neural:sys', cb),
  onEstimates: (cb) => on('neural:estimates', cb),
  onPricing: (cb) => on('neural:pricing', cb),
  onClaudeUsage: (cb) => on('neural:claude-usage', cb),
  getSettings: (legacy) => ipcRenderer.invoke('neural:get-settings', legacy),
  patchSettings: (ops) => ipcRenderer.invoke('neural:patch-settings', ops),
  onSettings: (cb) => on('neural:settings', cb),
  setMode: (m) => ipcRenderer.send('neural:set-mode', m),
  setDemoSpeed: (s) => ipcRenderer.send('neural:demo-speed', s),
  setConfig: (c) => ipcRenderer.send('neural:config', c),
  setPricing: (p, userModels) => ipcRenderer.send('neural:set-pricing', p, userModels ?? []),
  listSessions: () => ipcRenderer.invoke('neural:list-sessions'),
  refreshSessions: () => ipcRenderer.invoke('neural:refresh-sessions'),
  notify: (title, body) => ipcRenderer.send('neural:notify', { title, body }),
  attention: (on) => ipcRenderer.send('neural:attention', on),
  openFile: (path, line) => ipcRenderer.send('neural:open-file', path, line),
  commandDetail: (sessionId, callId) => ipcRenderer.invoke('neural:command-detail', sessionId, callId),
  processCandidates: (sessionId, target, all) =>
    ipcRenderer.invoke('neural:process-candidates', { sessionId, target, all: all === true }),
  stopProcesses: (tokens) => ipcRenderer.invoke('neural:process-stop', { tokens }),
  ready: () => ipcRenderer.send('neural:ready'),
  toggleFullscreen: () => ipcRenderer.send('neural:fullscreen'),
  minimize: () => ipcRenderer.send('neural:minimize'),
  close: () => ipcRenderer.send('neural:close')
}

contextBridge.exposeInMainWorld('neural', api)
