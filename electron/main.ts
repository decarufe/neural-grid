import { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, globalShortcut } from 'electron'
import { join } from 'node:path'
import type { NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { SessionManager, type WatcherSink } from './watcher'
import { DemoEngine } from './demo'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let requested: 'auto' | 'demo' = process.env.NEURAL_DEMO === '1' ? 'demo' : 'auto'
let current: 'live' | 'demo' | null = null

// File d'attente d'événements envoyée par lots de 50 ms.
let queue: NeuralEvent[] = []
let flushTimer: NodeJS.Timeout | null = null
let rendererReady = false

function send(channel: string, payload: unknown) {
  if (win && !win.isDestroyed() && rendererReady) win.webContents.send(channel, payload)
}

function makeSink(tag: 'live' | 'demo'): WatcherSink {
  return {
    events(e) {
      if (current !== tag) return
      queue.push(...e)
      if (!flushTimer) flushTimer = setTimeout(flush, 50)
    },
    sessions(s: SessionInfo[]) {
      if (current === tag) send('neural:sessions', s)
    },
    progress(p: ProgressInfo) {
      if (current === tag) send('neural:progress', p)
    }
  }
}

function flush() {
  flushTimer = null
  if (!queue.length) return
  const batch = queue
  queue = []
  for (let i = 0; i < batch.length; i += 500) send('neural:events', batch.slice(i, i + 500))
}

const live = new SessionManager(makeSink('live'))
const demo = new DemoEngine(makeSink('demo'))

function setCurrent(mode: 'live' | 'demo') {
  if (current === mode) return
  current = mode
  queue = []
  send('neural:mode', mode)
  if (mode === 'demo') {
    demo.start()
  } else {
    demo.stop()
    live.resend()
  }
}

function evaluateMode() {
  if (!rendererReady) return
  if (requested === 'demo') setCurrent('demo')
  else setCurrent(live.hasActive() ? 'live' : 'demo')
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 950,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    backgroundColor: '#02040a',
    title: 'NeuralGrid',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  // Auto-test : NEURAL_SCREENSHOT=chemin.png [NEURAL_SCREENSHOT_DELAY=ms] capture la fenêtre puis quitte.
  const shot = process.env.NEURAL_SCREENSHOT
  if (shot) {
    const delay = Number(process.env.NEURAL_SCREENSHOT_DELAY) || 12000
    win.webContents.on('console-message', (_e, level, message) => {
      if (level >= 2) console.error('[renderer]', message)
    })
    const key = process.env.NEURAL_SCREENSHOT_KEY
    if (key)
      setTimeout(() => {
        win?.webContents.sendInputEvent({ type: 'keyDown', keyCode: key })
        win?.webContents.sendInputEvent({ type: 'keyUp', keyCode: key })
      }, delay - 6000)
    const pre = process.env.NEURAL_SCREENSHOT_PRE_EVAL
    if (pre)
      setTimeout(() => {
        win?.webContents.executeJavaScript(pre).catch((err) => console.error('[neural] pre-eval failed', err))
      }, delay - 5000)
    const mouse = process.env.NEURAL_SCREENSHOT_MOUSE
    if (mouse)
      setTimeout(() => {
        const [x, y] = mouse.split(',').map(Number)
        win?.webContents.sendInputEvent({ type: 'mouseMove', x, y })
      }, delay - 1500)
    setTimeout(async () => {
      const js = process.env.NEURAL_SCREENSHOT_EVAL
      if (js)
        try {
          console.log('[neural] eval', JSON.stringify(await win!.webContents.executeJavaScript(js)))
        } catch (err) {
          console.error('[neural] eval failed', err)
        }
      const img = await win!.webContents.capturePage()
      const { writeFileSync } = await import('node:fs')
      writeFileSync(shot, img.toPNG())
      console.log('[neural] screenshot', shot)
      app.quit()
    }, delay)
  }
  win.webContents.on('did-start-loading', () => {
    rendererReady = false
    current = null
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

function createTray() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="none" stroke="#00f0ff" stroke-width="3"/><circle cx="16" cy="16" r="5" fill="#ff2bd6"/></svg>`
  const icon = nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'))
  try {
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
    tray.setToolTip('NeuralGrid — activité Copilot')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Afficher', click: () => { win?.show(); win?.focus() } },
        { label: 'Mode auto (live)', click: () => { requested = 'auto'; evaluateMode() } },
        { label: 'Mode démo', click: () => { requested = 'demo'; evaluateMode() } },
        { type: 'separator' },
        { label: 'Quitter', click: () => app.quit() }
      ])
    )
    tray.on('click', () => { win?.show(); win?.focus() })
  } catch {
    tray = null
  }
}

// En auto-test (capture), on ignore le verrou pour coexister avec une instance déjà ouverte.
if (!process.env.NEURAL_SCREENSHOT && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    ipcMain.on('neural:ready', () => {
      rendererReady = true
      current = null
      evaluateMode()
    })
    ipcMain.on('neural:set-mode', (_e, m: 'auto' | 'demo') => {
      requested = m === 'demo' ? 'demo' : 'auto'
      evaluateMode()
    })
    ipcMain.on('neural:demo-speed', (_e, s: number) => demo.setSpeed(Number(s) || 1))
    ipcMain.on('neural:fullscreen', () => win?.setFullScreen(!win.isFullScreen()))
    ipcMain.on('neural:minimize', () => win?.minimize())
    ipcMain.on('neural:close', () => win?.close())

    live.start()
    setInterval(evaluateMode, 3000)
    createWindow()
    createTray()
    globalShortcut.register('F11', () => win?.isFocused() && win.setFullScreen(!win.isFullScreen()))
  })

  app.on('window-all-closed', () => {
    live.stop()
    demo.stop()
    app.quit()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
}
