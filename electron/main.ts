import { app, BrowserWindow, ipcMain, Menu, Notification, Tray, nativeImage, globalShortcut, shell } from 'electron'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { AppConfig, CandidatesResult, ClaudeUsageView, CommandDetail, EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo, StopReport } from '../shared/types'
import { vscodeUserDirs } from './vscodeChat'
import { claudeRoot } from './claudeCode'
import { SessionManager, type WatcherSink } from './watcher'
import { DemoEngine } from './demo'
import { SysMonitor } from './sysmon'
import { loadPricing, neuralHome, savePricing, watchPricing } from './pricing'
import { ClaudeUsageClient, claudeConfig, usageOptions, type ClaudeConfig } from './claudeUsage'
import { migrateConfig, patchConfig, readConfig, watchConfig } from './config'
import { DEFAULT_PRICING, normalizePricing, type Pricing } from '../shared/pricing'
import { vscodeUrl } from '../shared/links'
import { guardedStop, parseCandidatesArgs, ProcessControl, systemDeps } from './processControl'

const sys = new SysMonitor()
let win: BrowserWindow | null = null
let tray: Tray | null = null
let requested: 'auto' | 'demo' = process.env.NEURAL_DEMO === '1' ? 'demo' : 'auto'
let current: 'live' | 'demo' | null = null
/** Derniers tarifs lus dans `pricing.json` (défauts tant que la lecture n'a pas abouti). */
let pricing: Pricing = DEFAULT_PRICING
let stopPricing: (() => void) | null = null
let stopConfig: (() => void) | null = null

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
      // le texte entier des commandes sert au journal de la TUI : il reste dans ce processus
      for (const ev of e) queue.push(ev.kind === 'tool' && ev.commands ? { ...ev, commands: undefined } : ev)
      if (!flushTimer) flushTimer = setTimeout(flush, 50)
    },
    sessions(s: SessionInfo[]) {
      if (current === tag) send('neural:sessions', s)
    },
    progress(p: ProgressInfo) {
      if (current === tag) send('neural:progress', p)
    },
    estimates(list: EstimateInfo[]) {
      if (current === tag) send('neural:estimates', list)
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

const live = new SessionManager(makeSink('live'), undefined, undefined, vscodeUserDirs(), claudeRoot())

const demo = new DemoEngine(makeSink('demo'))

// Arrêt des processus : réglages `commands` relus dans config.json à chaque demande (voir les handlers IPC)
let stopOn = false
let detailsOn = false
const processes = new ProcessControl({
  ...systemDeps(),
  session: (id) => live.agentSession(id),
  commandText: (sessionId, callId) => live.commandText(sessionId, callId, detailsOn),
  claudeDir: claudeRoot(),
  stopEnabled: () => stopOn
})

// Jauge d'utilisation Claude : le client lit le jeton lui-même et ne renvoie qu'une vue nettoyée ; il limite les appels
// en ligne à un par minute pour toute la machine (fichier d'état partagé avec la TUI).
const usage = new ClaudeUsageClient({ claudeDir: claudeRoot(), claudeJson: join(homedir(), '.claude.json'), stateDir: neuralHome() })
const USAGE_MS = 15_000
/** réglage Claude reçu avec la configuration ; null avant le premier `neural:config` : aucun relevé d'ici là */
let claudeCfg: ClaudeConfig | null = null
/** jauge visible dans le dashboard (panneau AI CREDITS affiché), reçu avec la configuration */
let claudeGauge = false
let lastUsage: ClaudeUsageView | null = null
let usageBusy = false

/** Un relevé : en ligne seulement si une session Claude Code est suivie ou si la jauge est visible. */
function tickUsage() {
  const opts = usageOptions(claudeCfg, live.hasClaudeSessions() || claudeGauge)
  if (usageBusy || !opts) return
  usageBusy = true
  usage.setOptions(opts)
  usage
    .tick()
    .then((v) => {
      lastUsage = v
      send('neural:claude-usage', v)
    })
    .catch(() => {})
    .finally(() => (usageBusy = false))
}

function setPricing(p: Pricing) {
  pricing = p
  send('neural:pricing', p)
}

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
  else setCurrent(live.hasSessions() ? 'live' : 'demo')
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
      nodeIntegration: false,
      // Les alertes sonores doivent retentir sans geste préalable de l'utilisateur
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.on('focus', () => win?.flashFrame(false))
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
      if (sys.last) send('neural:sys', sys.last)
      send('neural:pricing', pricing)
      if (lastUsage) send('neural:claude-usage', lastUsage)
    })
    ipcMain.on('neural:set-mode', (_e, m: 'auto' | 'demo') => {
      requested = m === 'demo' ? 'demo' : 'auto'
      evaluateMode()
    })
    ipcMain.on('neural:demo-speed', (_e, s: number) => demo.setSpeed(Number(s) || 1))
    ipcMain.on('neural:config', (_e, c: AppConfig) => {
      if (!c || typeof c !== 'object') return
      claudeCfg = claudeConfig(c.claude)
      claudeGauge = c.claudeGauge === true
      live.setConfig({
        maxSessions: Number(c.maxSessions),
        retentionMin: Number(c.retentionMin),
        aiEstimate: c.aiEstimate !== false,
        autoDiscover: c.autoDiscover !== false,
        pinned: Array.isArray(c.pinned) ? c.pinned : [],
        hidden: Array.isArray(c.hidden) ? c.hidden : [],
        claude: claudeCfg
      })
      // Mode, accès réseau ou visibilité changés : la jauge suit tout de suite (le client garde sa limite d'un appel par minute)
      tickUsage()
    })
    // Tarifs modifiés dans les réglages : normalisés puis écrits ; la relecture renvoie l'état du fichier au renderer.
    // Les écritures passent l'une après l'autre : chacune relit la liste userModels laissée par la précédente.
    let saving = Promise.resolve()
    ipcMain.on('neural:set-pricing', (_e, p: unknown, userModels: unknown) => {
      const models = Array.isArray(userModels) ? userModels.filter((m): m is string => typeof m === 'string') : []
      saving = saving
        .then(() => savePricing(normalizePricing(p), undefined, models))
        .then(() => loadPricing())
        .then(setPricing)
        .catch((err) => console.error('[neural] tarifs non enregistrés', err))
    })
    // Réglages du dashboard : `config.json` est lu et écrit ici seulement, le renderer n'accède pas au disque.
    ipcMain.handle('neural:get-settings', async (_e, legacy: unknown) => {
      let r = await readConfig()
      if (r.status === 'missing' && (await migrateConfig(legacy))) r = await readConfig()
      return r.settings
    })
    ipcMain.handle('neural:patch-settings', (_e, ops: unknown) => patchConfig(ops))
    ipcMain.handle('neural:list-sessions', () => live.listAvailable())
    ipcMain.handle('neural:refresh-sessions', async () => {
      await live.refresh()
      return live.listAvailable()
    })
    // Notification du bureau (nouvelle session, alerte critique) : seulement si la fenêtre n'a pas le focus
    ipcMain.on('neural:notify', (_e, n: { title?: unknown; body?: unknown }) => {
      if (!win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return
      const note = new Notification({ title: String(n?.title ?? 'NeuralGrid').slice(0, 80), body: String(n?.body ?? '').slice(0, 200) })
      note.on('click', () => {
        win?.show()
        win?.focus()
      })
      note.show()
    })
    // Alerte non acquittée : la fenêtre clignote dans la barre des tâches tant qu'elle n'a pas le focus
    ipcMain.on('neural:attention', (_e, on: boolean) => {
      if (!win || win.isDestroyed()) return
      if (on && !win.isFocused()) win.flashFrame(true)
      else win.flashFrame(false)
    })
    // Seule URL jamais ouverte : un lien VS Code construit ici depuis un chemin absolu (le renderer n'envoie pas d'URL)
    ipcMain.on('neural:open-file', (_e, p: unknown, l: unknown) => {
      const url = vscodeUrl(p, l)
      if (url) void shell.openExternal(url)
    })
    // Vue d'une commande : le renderer n'envoie que deux identifiants ; les options sont lues ici, dans la configuration.
    // Rien du contenu n'est journalisé : en cas d'erreur, seul le type de l'erreur l'est.
    ipcMain.handle('neural:command-detail', async (_e, sessionId: unknown, callId: unknown): Promise<CommandDetail> => {
      const id = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 200
      if (!id(sessionId) || !id(callId)) return { unavailable: 'introuvable' }
      try {
        const { commands } = (await readConfig()).settings
        return await live.commandDetail(sessionId, callId, { maxLines: commands.maxLines, enabled: commands.details })
      } catch (err) {
        console.error('[neural] commande non lue', err instanceof Error ? err.name : typeof err)
        return { unavailable: 'format inconnu' }
      }
    })
    // Arrêt des processus : le renderer n'envoie que des identifiants, puis les jetons reçus (jamais un PID ni un
    // chemin). Entrées validées ; rien de leur contenu n'est journalisé.
    ipcMain.handle('neural:process-candidates', async (_e, args: unknown): Promise<CandidatesResult> => {
      const a = parseCandidatesArgs(args)
      if (!a) return { ok: false, reason: 'agent introuvable ou non vérifiable' }
      if (current === 'demo') return { ok: false, reason: 'non pris en charge' }
      try {
        const { commands } = (await readConfig()).settings
        stopOn = commands.stop
        detailsOn = commands.details
        return await processes.candidates(a.sessionId, a.target, a.all)
      } catch (err) {
        console.error('[neural] relevé des processus impossible', err instanceof Error ? err.name : typeof err)
        return { ok: false, reason: 'agent introuvable ou non vérifiable' }
      }
    })
    ipcMain.handle('neural:process-stop', async (_e, args: unknown): Promise<StopReport> => {
      try {
        // Démo : arrêt non, même avec un jeton émis en live avant le changement de mode
        return await guardedStop(args, current === 'demo', async (tokens) => {
          stopOn = (await readConfig()).settings.commands.stop
          return processes.stop(tokens)
        })
      } catch (err) {
        console.error('[neural] arrêt des processus impossible', err instanceof Error ? err.name : typeof err)
        return { stopped: 0, changed: true, failures: [] }
      }
    })
    ipcMain.on('neural:fullscreen', () => win?.setFullScreen(!win.isFullScreen()))
    ipcMain.on('neural:minimize', () => win?.minimize())
    ipcMain.on('neural:close', () => win?.close())

    live.start()
    sys.start((m) => send('neural:sys', m))
    loadPricing().then(setPricing).catch(() => {})
    stopPricing = watchPricing(setPricing)
    stopConfig = watchConfig((r) => send('neural:settings', r.settings))
    setInterval(evaluateMode, 3000)
    setInterval(tickUsage, USAGE_MS)
    createWindow()
    createTray()
    globalShortcut.register('F11', () => win?.isFocused() && win.setFullScreen(!win.isFullScreen()))
  })

  app.on('window-all-closed', () => {
    live.stop()
    demo.stop()
    sys.stop()
    stopPricing?.()
    stopConfig?.()
    app.quit()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
}
