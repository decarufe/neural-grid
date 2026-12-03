import type { NeuralApi, NeuralEvent } from '../shared/types'
import { Store } from './state'
import { setSessionsTracked, type Settings } from './settings'
import { rendererSettings } from './settings-bridge'
import { ContextMenu } from './ui/context-menu'
import { SoundEngine } from './audio'
import { AlertManager } from './alerts'
import { AlertsUi } from './ui/alerts-ui'
import { NotificationCenter } from './notifications'
import { NotificationsUi } from './ui/notifications-ui'
import { SettingsPanel } from './ui/settings-panel'
import { applyLayout, applyTheme } from './apply'
import { NeuralGraph } from './net/graph'
import { NeuralScene } from './net/scene'
import { Hud } from './hud/hud'
import { EventLog } from './hud/log'
import { closeCommandPanel, CommandReread, renderCommandLoading, renderCommandPanel, type CommandPanelMeta } from './hud/command-panel'
import { overlayKeyAction } from './overlay-keys'
import { renderStopLoading, renderStopPanel, renderStopReport, stopAvailable } from './hud/stop-panel'
import { isCandidatesResult, isCommandDetail, isStopReport } from '../shared/command-text'
import type { CommandDetail, StopTarget } from '../shared/types'

declare global {
  interface Window {
    neural?: NeuralApi
  }
}

const api = window.neural
const settings = rendererSettings()
// Les couleurs doivent être en place avant la création des sessions et des nœuds
applyTheme(settings.value)
const store = new Store()
const graph = new NeuralGraph(store)
const view = new NeuralScene(document.getElementById('stage')!, graph)
const hud = new Hud(store, settings)
const log = new EventLog(document.getElementById('log')!, document.getElementById('log-count')!, store)

// Sons, alertes et réglages
const audio = new SoundEngine(settings)
let alerts: AlertManager
const alertsUi = new AlertsUi(store, settings, () => alerts)
const notices = new NotificationCenter()
const noticesUi = new NotificationsUi(notices)
alerts = new AlertManager(store, settings, audio, {
  changed(list) {
    alertsUi.setAlerts(list)
    const waiting = alerts.waiting()
    hud.waiting = waiting
    graph.setAlerts(waiting)
  },
  toast: (text, severity, sessionId) => notices.add(text, severity, sessionId, true),
  record: (text, severity, sessionId) => notices.add(text, severity, sessionId),
  // Notification du bureau seulement si la fenêtre n'a pas le focus (le processus principal revérifie)
  notify: (title, body) => {
    if (!document.hasFocus()) api?.notify(title, body)
  },
  attention: (on) => api?.attention(on)
})
alertsUi.onFocus = (id) => graph.setFocus(id)
noticesUi.onFocus = (id) => graph.setFocus(id)
const settingsPanel = new SettingsPanel(document.getElementById('settings')!, settings, audio, () => alerts, api)
setInterval(() => alerts.tick(), 500)

const muteBtn = document.getElementById('btn-mute')!
let lastConfig = ''
let configTimer: ReturnType<typeof setTimeout> | undefined
/** Envoie au processus principal les réglages qui le concernent (historique de sessions, estimation par le modèle). */
function pushConfig() {
  const s = settings.value
  const cfg = {
    maxSessions: s.sessions.maxSessions,
    retentionMin: s.sessions.retentionMin,
    aiEstimate: s.ai.estimate,
    autoDiscover: s.sessions.autoDiscover,
    pinned: s.sessions.pinned,
    hidden: s.sessions.hidden,
    claude: { ...s.claude },
    claudeGauge: s.panels.credits
  }
  const json = JSON.stringify(cfg)
  if (json === lastConfig) return
  lastConfig = json
  api?.setConfig(cfg)
}
function applyAll(s: Settings) {
  applyTheme(s)
  applyLayout(s)
  graph.applySettings(s)
  view.setLook({ bloom: s.theme.bloom, autoRotate: s.theme.autoRotate })
  log.setMax(s.content.logLines)
  muteBtn.classList.toggle('muted', s.muted)
  clearTimeout(configTimer)
  configTimer = setTimeout(pushConfig, 300)
}
settings.onChange(applyAll)
muteBtn.addEventListener('click', () => settings.update((s) => (s.muted = !s.muted)))
document.getElementById('btn-settings')!.addEventListener('click', () => settingsPanel.toggle())
document.getElementById('btn-sessions')!.addEventListener('click', () => settingsPanel.open('sessions'))

const modeEl = document.getElementById('mode')!
const speedEl = document.getElementById('speed')!
const banner = document.getElementById('banner')!
let speed = 1

const detailEl = document.getElementById('p-detail')!
const backBtn = document.getElementById('dt-back')!
const detailBody = document.getElementById('detail-body')!

function setFocus(id: string | null) {
  graph.setFocus(id)
}
let lastDetail = ''
function renderDetail() {
  const html = graph.detail()
  backBtn.classList.toggle('hidden', !graph.selected)
  // detail() échappe tout contenu dynamique ; on ne réécrit que si le contenu change
  if (html !== lastDetail) detailBody.innerHTML = html
  lastDetail = html
}
graph.onSelect = (n) => {
  hud.focus = graph.focusId
  renderDetail()
  if (n) {
    detailEl.classList.remove('flash')
    void detailEl.offsetWidth
    detailEl.classList.add('flash')
  }
}
hud.onFocus = setFocus

// Clic droit sur un neurone ou sur une tuile de session : retirer la session sans passer par le panneau
const menu = new ContextMenu()
function openSessionMenu(id: string, x: number, y: number) {
  const s = store.sessions.get(id)
  if (!s) return
  menu.show(
    x,
    y,
    s.name,
    [
      { label: 'Retirer la session', danger: true, action: () => settings.update((cfg) => setSessionsTracked(cfg, [id], false)) },
      { label: 'Gérer les sessions…', hint: 'R', action: () => settingsPanel.open('sessions') }
    ],
    s.color
  )
}
hud.onSessionMenu = openSessionMenu
view.onSessionMenu = openSessionMenu
;(window as any).__neural = { graph, store, view, alerts, settings, settingsPanel, audio, notices }
setInterval(renderDetail, 500)
// Navigation dans le panneau : fil d'Ariane et éléments reliés
detailEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const a = (e.target as HTMLElement).closest('[data-node]') as HTMLElement | null
  if (a?.dataset.node) graph.selectById(a.dataset.node)
})
backBtn.addEventListener('click', () => graph.back())
// Noms de fichiers (flux, Node Inspector) : le chemin et la ligne partent vers le processus principal, qui ouvre VS Code.
// pointerdown, comme la navigation du panneau : le détail peut être réécrit entre l'appui et le relâchement.
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const el = (e.target as HTMLElement).closest('[data-path]') as HTMLElement | null
  if (el?.dataset.path) api?.openFile(el.dataset.path, el.dataset.line ? Number(el.dataset.line) : undefined)
})
// Panneau Commande : un clic sur une commande demande au processus principal son texte complet et sa sortie (lus à la
// demande, jamais gardés ici). Seuls deux identifiants partent ; la réponse est validée avant d'être affichée, et rien
// de son contenu n'est journalisé. pointerdown, comme ci-dessus : la liste est réécrite chaque seconde.
const cmdHost = document.getElementById('cmd-panel')!
let cmdRequest = 0
// Une commande affichée « en cours » est relue une seule fois quand son appel se termine (comme dans la TUI)
const cmdReread = new CommandReread()
let cmdRereadOpen: (() => void) | null = null
const cmdIsOpen = () => cmdHost.childNodes.length > 0
function closeCommand() {
  cmdRequest++ // une réponse en retard n'est plus affichée
  closeCommandPanel(cmdHost)
}
function openCommand(sessionId: string, callId: string) {
  const s = store.sessions.get(sessionId)
  const rec = s?.commandLog.find((c) => c.callId === callId)
  const label = rec?.label ?? 'commande'
  const agentName = rec?.agentId ? s?.agents.get(rec.agentId)?.name : undefined
  const onClose = closeCommand
  const mine = ++cmdRequest
  renderCommandLoading(cmdHost, { label, onClose })
  // Boutons d'arrêt : seulement si l'arrêt est proposé (réglage, hors démo, session Copilot CLI ou Claude Code)
  const agentId = rec?.agentId
  const stop = stopAvailable(sessionId, settings.value.commands.stop, store.mode)
    ? {
        onCommand: () => openStop(sessionId, { kind: 'command', callId }),
        onSubagent: agentId ? () => openStop(sessionId, { kind: 'subagent', agentId }) : undefined
      }
    : undefined
  readCommand(sessionId, callId, mine, { label, agentName, onClose, stop }, false)
}
/**
 * Lit la commande et l'affiche si le panneau la montre encore (`mine`). Session dormante : `dormantEnd` (dernière
 * activité), une commande encore « en cours » y est montrée « fin non vue », comme dans COMMANDES TERMINÉES et la TUI.
 * `reread` : cette lecture est la relecture unique faite à la fin de l'appel.
 */
function readCommand(sessionId: string, callId: string, mine: number, meta: Omit<CommandPanelMeta, 'dormantEnd'>, reread: boolean) {
  const show = (r: unknown) => {
    if (mine !== cmdRequest) return
    const detail: CommandDetail = isCommandDetail(r) ? r : { unavailable: 'format inconnu' }
    const s = store.sessions.get(sessionId)
    const dormantEnd = s?.info?.dormant ? s.info.lastActivity : undefined
    renderCommandPanel(cmdHost, detail, { ...meta, dormantEnd })
    // fin déjà reçue pendant la lecture : relue tout de suite ; sinon, à l'arrivée de la fin (voir `ingest`)
    const ended = !!s?.commandLog.some((c) => c.callId === callId && c.end !== null)
    cmdRereadOpen = () => readCommand(sessionId, callId, mine, meta, true)
    if (cmdReread.shown(sessionId, callId, mine, detail, { lost: dormantEnd !== undefined, ended, reread })) cmdRereadOpen()
  }
  if (!api) return show({ unavailable: 'introuvable' })
  api.commandDetail(sessionId, callId).then(show, () => show({ unavailable: 'introuvable' }))
}
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const el = (e.target as HTMLElement).closest('[data-cmd]') as HTMLElement | null
  if (el?.dataset.cmd && el.dataset.session) openCommand(el.dataset.session, el.dataset.cmd)
})
// Arrêt confirmé (même panneau que la commande). Le principal relève les processus à l'ouverture et émet un jeton par
// candidat ; seuls l'identifiant de session, la cible et ces jetons repartent, jamais un PID ni un chemin. Rien n'est
// arrêté avant un clic sur le bouton explicite du panneau ; les réponses sont validées avant d'être affichées.
function openStop(sessionId: string, target: StopTarget, all = false) {
  const mine = ++cmdRequest
  const onCancel = closeCommand
  renderStopLoading(cmdHost, 'relevé des processus…', onCancel)
  const show = (r: unknown) => {
    if (mine !== cmdRequest) return
    renderStopPanel(
      cmdHost,
      isCandidatesResult(r) ? r : { ok: false, reason: 'format inconnu' },
      { onStop: confirmStop, onCancel, onAll: () => openStop(sessionId, target, true) },
      { target: target.kind, all }
    )
  }
  if (!api) return show({ ok: false, reason: 'non pris en charge' })
  api.processCandidates(sessionId, target, all || undefined).then(show, () => show({ ok: false, reason: 'processus principal injoignable' }))
}
function confirmStop(tokens: string[]) {
  const mine = ++cmdRequest
  renderStopLoading(cmdHost, 'arrêt en cours…')
  const show = (r: unknown) => {
    if (mine !== cmdRequest) return
    if (isStopReport(r)) renderStopReport(cmdHost, r, { onClose: closeCommand })
    else renderStopPanel(cmdHost, { ok: false, reason: 'format inconnu' }, { onStop: confirmStop, onCancel: closeCommand, onAll: closeCommand }, { all: true })
  }
  if (!api) return show(null)
  api.stopProcesses(tokens).then(show, () => show(null))
}
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const el = (e.target as HTMLElement).closest('[data-stop-agent]') as HTMLElement | null
  const id = el?.dataset.stopAgent
  if (id && stopAvailable(id, settings.value.commands.stop, store.mode)) openStop(id, { kind: 'agent' })
})
// Bouton « précédent » de la souris
window.addEventListener('mouseup', (e) => {
  if (e.button === 3) {
    e.preventDefault()
    graph.back()
  }
})

function ingest(events: NeuralEvent[]) {
  for (const e of events) {
    store.get(e.sessionId).apply(e)
    store.machine.onEvent(e)
    graph.handle(e)
    alerts.onEvent(e)
    log.push(e, hud.focus)
    if (cmdReread.onEvent(e, cmdRequest)) cmdRereadOpen?.()
  }
}

if (api) {
  api.onSessions((list) => {
    store.setInfos(list)
    graph.syncSessions()
    alerts.onSessions(list)
  })
  api.onEvents(ingest)
  api.onSys((m) => store.machine.onSys(m))
  // Le HUD garde les derniers tarifs reçus (défauts avant le premier envoi)
  api.onPricing((p) => {
    hud.pricing = p
    settingsPanel.setPricing(p)
  })
  // Seule la vue nettoyée de l'utilisation Claude arrive ici (jamais le jeton)
  api.onClaudeUsage((v) => (hud.claude = v))
  api.onEstimates((list) => {
    store.setEstimates(list)
    alerts.onEstimates(list)
  })
  api.onProgress((p) => {
    const s = store.sessions.get(p.sessionId)
    if (s) s.progress = p
    alerts.onProgress(p)
  })
  api.onMode((mode) => {
    store.mode = mode
    store.reset()
    graph.reset()
    alerts.reset()
    log.clear()
    setFocus(null)
    modeEl.textContent = mode === 'demo' ? 'DEMO' : 'LIVE'
    modeEl.classList.toggle('demo', mode === 'demo')
    speedEl.classList.toggle('on', mode === 'demo')
    banner.classList.toggle('hidden', mode !== 'demo')
  })
} else {
  modeEl.textContent = 'OFFLINE'
}

// Raccourcis clavier
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName
  const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA'
  // Alerte rouge : Entrée, Espace ou Échap acquittent
  if (alertsUi.visible && !typing && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
    e.preventDefault()
    alerts.ack()
    return
  }
  if (noticesUi.isOpen && !typing && e.key === 'Escape') {
    e.preventDefault()
    noticesUi.close()
    return
  }
  if (cmdIsOpen()) {
    // Panneau Commande ou Arrêt ouvert : Échap le ferme, le reste (Tab, Espace, Entrée…) est laissé au navigateur
    if (overlayKeyAction(e) === 'close') {
      e.preventDefault()
      closeCommand()
    }
    return
  }
  if (settingsPanel.isOpen) {
    if (e.key === 'Escape') settingsPanel.close()
    if (typing || e.key.length > 1 || !/^[smr]$/i.test(e.key)) return
  }
  if (!typing && e.key.toLowerCase() === 's' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    settingsPanel.toggle()
    return
  }
  if (!typing && e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    noticesUi.toggle()
    return
  }
  if (!typing && e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    settingsPanel.open('sessions')
    return
  }
  if (!typing && e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    settings.update((s) => (s.muted = !s.muted))
    return
  }
  const ids = store.list().map((s) => s.id)
  if (e.key === 'Escape' || e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
    e.preventDefault()
    graph.back()
  }
  else if (/^[1-9]$/.test(e.key)) {
    const id = ids[Number(e.key) - 1]
    if (id) setFocus(id)
  } else if (e.key === 'Tab') {
    e.preventDefault()
    if (!ids.length) return
    const i = hud.focus ? ids.indexOf(hud.focus) : -1
    setFocus(ids[(i + 1) % ids.length])
  } else if (e.key.toLowerCase() === 'd') {
    api?.setMode(store.mode === 'demo' ? 'auto' : 'demo')
  } else if (e.key === '+' || e.key === '=') changeSpeed(2)
  else if (e.key === '-') changeSpeed(0.5)
})

function changeSpeed(f: number) {
  speed = Math.max(0.25, Math.min(8, speed * f))
  speedEl.textContent = `${speed}×`
  api?.setDemoSpeed(speed)
}
speedEl.addEventListener('click', () => changeSpeed(speed >= 8 ? 1 / 8 : 2))

document.getElementById('btn-demo')!.addEventListener('click', () => api?.setMode(store.mode === 'demo' ? 'auto' : 'demo'))
document.getElementById('btn-full')!.addEventListener('click', () => api?.toggleFullscreen())
document.getElementById('btn-min')!.addEventListener('click', () => api?.minimize())
document.getElementById('btn-close')!.addEventListener('click', () => api?.close())

// HUD rafraîchi 5×/s
setInterval(() => hud.render(Date.now()), 200)

// Séquence de démarrage
const bootLines = [
  '> NEURAL//GRID v1.0 — init',
  '> mounting ~/.copilot/session-state ............ OK',
  '> spawning synaptic renderer (WebGL2) .......... OK',
  '> calibrating bloom lattice .................... OK',
  '> intercepting copilot event bus ............... OK',
  '> decrypting AI credit ledger .................. OK',
  '> ALL SYSTEMS NOMINAL'
]
const bootEl = document.getElementById('boot')!
const bootText = document.getElementById('boot-text')!
let li = 0
const bootTimer = setInterval(() => {
  bootText.textContent += bootLines[li++] + '\n'
  if (li >= bootLines.length) {
    clearInterval(bootTimer)
    setTimeout(() => {
      bootEl.classList.add('off')
      setTimeout(() => bootEl.remove(), 900)
      applyAll(settings.value)
      pushConfig()
      api?.ready()
    }, 350)
  }
}, 140)

// Effet de décryptage sur les titres
const GLYPHS = '!<>-_\\/[]{}—=+*^?#01ABCDEF'
document.querySelectorAll<HTMLElement>('[data-scramble], .panel h2 span').forEach((el, idx) => {
  const final = el.textContent ?? ''
  let frame = 0
  const total = 22 + idx * 3
  const t = setInterval(() => {
    frame++
    el.textContent = final
      .split('')
      .map((ch, i) => (ch === ' ' || i < (frame / total) * final.length ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]))
      .join('')
    if (frame >= total) {
      el.textContent = final
      clearInterval(t)
    }
  }, 40)
})
