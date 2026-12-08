import type { Category } from '../shared/types'
import { UNITS, type Unit } from './cost'
import { allShown, LOG_KINDS, type LogShow } from './log-filter'
import { diffSettings, type PatchOp } from './settings-patch'

// ---------- événements sonores ----------

export type Severity = 'critical' | 'warning' | 'notice' | 'info'
export type EventId = 'permission' | 'question' | 'idle' | 'failure' | 'context' | 'complete' | 'mission' | 'session'

export const SOUND_IDS = ['klaxon', 'siren', 'alarm', 'beep', 'ping', 'chime', 'radar', 'pulse', 'blip', 'rise', 'fall', 'none'] as const
export type SoundId = (typeof SOUND_IDS)[number]

export const SOUND_LABELS: Record<SoundId, string> = {
  klaxon: 'Klaxon (alerte)',
  siren: 'Sirène',
  alarm: 'Triple bip strident',
  beep: 'Bip',
  ping: 'Ping clair',
  chime: 'Carillon',
  radar: 'Radar',
  pulse: 'Pulsation grave',
  blip: 'Clic discret',
  rise: 'Montée (succès)',
  fall: 'Descente (échec)',
  none: 'Aucun son'
}

export interface EventDef {
  id: EventId
  label: string
  hint: string
  severity: Severity
  /** son par défaut */
  sound: SoundId
  /** volume par défaut (0..1) : plus la gravité est haute, plus il est intrusif */
  volume: number
  /** se répète tant que l'alerte n'est pas acquittée */
  repeat?: boolean
}

export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'CRITIQUE', warning: 'ALERTE', notice: 'AVIS', info: 'INFO' }
export const SEVERITY_COLOR: Record<Severity, string> = { critical: '#ff2a4a', warning: '#ffb300', notice: '#3cc8ff', info: '#39ff88' }

export const EVENTS: EventDef[] = [
  { id: 'permission', label: 'Permission requise', hint: 'Une session attend que vous accordiez une permission', severity: 'critical', sound: 'klaxon', volume: 0.9, repeat: true },
  { id: 'question', label: 'Question posée', hint: 'L’agent attend votre réponse (ask_user)', severity: 'critical', sound: 'siren', volume: 0.9, repeat: true },
  { id: 'idle', label: 'Session en attente', hint: 'La session a terminé son tour et attend votre prochain message', severity: 'warning', sound: 'chime', volume: 0.6 },
  { id: 'context', label: 'Contexte saturé', hint: 'La fenêtre de contexte dépasse 85 %', severity: 'warning', sound: 'beep', volume: 0.5 },
  { id: 'failure', label: 'Échec', hint: 'Échec d’un outil ou d’une tâche (au plus un son toutes les 10 s)', severity: 'notice', sound: 'fall', volume: 0.3 },
  { id: 'complete', label: 'Tâche terminée', hint: 'L’agent déclare sa tâche terminée', severity: 'info', sound: 'rise', volume: 0.45 },
  { id: 'mission', label: 'Objectif atteint', hint: 'Un objectif autopilot / goal est atteint', severity: 'info', sound: 'chime', volume: 0.5 },
  { id: 'session', label: 'Nouvelle session', hint: 'Une session Copilot démarre', severity: 'info', sound: 'blip', volume: 0.25 }
]
export const EVENT_BY_ID = Object.fromEntries(EVENTS.map((e) => [e.id, e])) as Record<EventId, EventDef>

// ---------- panneaux et contenus ----------

export const PANEL_IDS = ['credits', 'tokens', 'context', 'models', 'todos', 'detail', 'tools', 'progress', 'estimate', 'ops', 'log', 'legend'] as const
export type PanelId = (typeof PANEL_IDS)[number]
export const PANEL_LABELS: Record<PanelId, string> = {
  credits: 'AI Credits',
  tokens: 'Token Flux',
  context: 'Context Window',
  models: 'Model Matrix',
  todos: 'Agent Todo',
  detail: 'Node Inspector',
  tools: 'Synaptic Load',
  progress: 'Task Vector',
  estimate: 'Global Estimate',
  ops: 'Operations',
  log: 'Event Stream',
  legend: 'Légende 3D'
}

export const OPS_IDS = ['calls', 'cmd', 'files', 'lines', 'mcp', 'skills', 'agents', 'turns', 'fail', 'avg', 'run', 'time'] as const
export type OpsId = (typeof OPS_IDS)[number]
export const OPS_LABELS: Record<OpsId, string> = {
  calls: 'Appels', cmd: 'Commandes', files: 'Fichiers', lines: 'Lignes', mcp: 'MCP', skills: 'Skills',
  agents: 'Agents', turns: 'Tours', fail: 'Taux d’échec', avg: '⌀ outil', run: 'En cours', time: 'Temps outils'
}

export const NODE_TYPES = ['input', 'model', 'group', 'leaf', 'agent', 'machine'] as const
export type NodeType = (typeof NODE_TYPES)[number]
export const NODE_LABELS: Record<NodeType, string> = {
  input: 'Entrée (INPUT)',
  model: 'Modèles',
  group: 'Outils, MCP et skills',
  leaf: 'Sous-éléments (fichiers, commandes)',
  agent: 'Sous-agents',
  machine: 'Ordinateur et satellites (build / tests)'
}

export const CATEGORIES: Category[] = ['command', 'edit', 'read', 'skill', 'mcp', 'subagent', 'web', 'system']
export const CATEGORY_LABELS: Record<Category, string> = {
  command: 'Commandes', edit: 'Éditions', read: 'Lectures', skill: 'Skills', mcp: 'MCP', subagent: 'Agents', web: 'Web', system: 'Autres outils'
}

// ---------- schéma ----------

export interface SoundSetting {
  enabled: boolean
  sound: SoundId
  /** 0..1 */
  volume: number
}

export interface Settings {
  version: 1
  /** volume global de l'application, 0..1 */
  volume: number
  muted: boolean
  sounds: Record<EventId, SoundSetting>
  alert: {
    /** alerte rouge plein écran quand une session attend une réponse */
    redAlert: boolean
    /** délai avant d'alerter (les permissions accordées automatiquement en quelques ms ne comptent pas) */
    graceSec: number
    /** répétition du son tant que l'alerte n'est pas acquittée */
    repeatSec: number
    /** fait clignoter la fenêtre dans la barre des tâches */
    flashWindow: boolean
    /** notifications visuelles brèves pour les événements non critiques */
    toasts: boolean
    /** notifications du bureau (nouvelle session, alerte critique) quand la fenêtre n'a pas le focus */
    desktop: boolean
  }
  theme: {
    cyan: string
    magenta: string
    amber: string
    green: string
    red: string
    /** couleur de chaque catégorie d'outil */
    categories: Record<Category, string>
    /** couleurs attribuées aux sessions, dans l'ordre */
    palette: string[]
    bloom: number
    autoRotate: boolean
  }
  nodes: {
    show: Record<NodeType, boolean>
    labels: boolean
    /** étiquettes nettes jusqu'à ce nombre de sauts du focus */
    labelNear: number
    /** étiquettes estompées jusqu'à ce nombre de sauts, invisibles au-delà */
    labelFar: number
  }
  panels: Record<PanelId, boolean>
  content: {
    ops: Record<OpsId, boolean>
    toolsRows: number
    /** onglet du panneau SYNAPTIC LOAD : table des outils ou des skills */
    toolsTab: 'tools' | 'skills'
    estimateRows: number
    logLines: number
    taskEta: boolean
    taskCost: boolean
  }
  sessions: {
    /** nombre maximal de sessions suivies automatiquement (les plus récentes de la fenêtre de rétention) */
    maxSessions: number
    /** durée de rétention en minutes (un des paliers de RETENTION_STEPS) : au-delà, une session inactive n'est plus suivie */
    retentionMin: number
    /** suit automatiquement les sessions récentes ; sinon seules les sessions épinglées sont suivies */
    autoDiscover: boolean
    /** sessions toujours suivies, même anciennes */
    pinned: string[]
    /** sessions jamais suivies */
    hidden: string[]
  }
  ai: { estimate: boolean }
  claude: {
    /** suit les sessions Claude Code (`~/.claude/projects`) */
    enabled: boolean
    /** mode de facturation Claude : automatique, API ou abonnement */
    mode: ClaudeMode
    /** autorise l'appel en ligne de la jauge d'utilisation Claude */
    online: boolean
  }
  cost: {
    /** unité de consommation affichée : tokens, AIU ou $ */
    unit: Unit
  }
  display: {
    /** hauteur des graphiques de la TUI : « auto » (selon le terminal) ou nombre de lignes (2..16) */
    chartRows: ChartRows
    /** liens vscode:// cliquables dans la TUI */
    links: boolean
    /** nombre maximal de lignes de journal conservées par la TUI (100..2000, par centaines) */
    logKeep: number
    /** disposition du Gantt du temps par activité : une ligne par activité ou un couloir par catégorie */
    ganttLayout: GanttLayout
    /** durée couverte par le Gantt, en minutes (1, 5, 10, 15, 30 ou 60) ; l'axe ne se resserre jamais */
    ganttWindowMin: GanttWindow
    /** nombre de repères verticaux du Gantt (0..10), qui partagent la fenêtre en parts égales */
    ganttMarks: number
    /** types d'événements affichés dans les journaux de la TUI (touche f) */
    logShow: LogShow
  }
  commands: {
    /** vue d'une commande (texte complet et sortie lus à l'ouverture) ; désactivée : aucune lecture de transcript */
    details: boolean
    /** nombre maximal de lignes de sortie affichées (20..2000, par pas de 20) */
    maxLines: number
    /** arrêt de processus d'une tâche ; désactivé : aucune action d'arrêt n'est proposée */
    stop: boolean
  }
}

export type ChartRows = 'auto' | number

/** Disposition du Gantt du temps par activité : une ligne par activité récente, ou un couloir par catégorie. */
export type GanttLayout = 'activities' | 'lanes'

/** Fenêtres proposées pour le Gantt, en minutes. */
export const GANTT_WINDOWS = [1, 5, 10, 15, 30, 60] as const
export type GanttWindow = (typeof GANTT_WINDOWS)[number]

export const CLAUDE_MODES = ['auto', 'api', 'subscription'] as const
export type ClaudeMode = (typeof CLAUDE_MODES)[number]

export const DEFAULT_PALETTE = ['#00f0ff', '#ff2bd6', '#ffb300', '#39ff88', '#8a7dff', '#ff5a3c', '#3cc8ff', '#e6ff3c']
export const DEFAULT_CATEGORY_COLORS: Record<Category, string> = {
  command: '#ffb300', edit: '#39ff88', read: '#3cc8ff', skill: '#ff2bd6', mcp: '#8a7dff', subagent: '#ff5a3c', web: '#00f0ff', system: '#9fb3c8'
}

export function defaultSettings(): Settings {
  return {
    version: 1,
    volume: 0.7,
    muted: false,
    sounds: Object.fromEntries(EVENTS.map((e) => [e.id, { enabled: true, sound: e.sound, volume: e.volume }])) as Record<EventId, SoundSetting>,
    alert: { redAlert: true, graceSec: 3, repeatSec: 8, flashWindow: true, toasts: true, desktop: true },
    theme: {
      cyan: '#00f0ff', magenta: '#ff2bd6', amber: '#ffb300', green: '#39ff88', red: '#ff2a4a',
      categories: { ...DEFAULT_CATEGORY_COLORS },
      palette: [...DEFAULT_PALETTE],
      bloom: 0.45,
      autoRotate: true
    },
    nodes: {
      show: { input: true, model: true, group: true, leaf: true, agent: true, machine: true },
      labels: true,
      labelNear: 1,
      labelFar: 2
    },
    panels: Object.fromEntries(PANEL_IDS.map((p) => [p, true])) as Record<PanelId, boolean>,
    content: {
      ops: Object.fromEntries(OPS_IDS.map((o) => [o, true])) as Record<OpsId, boolean>,
      toolsRows: 12,
      toolsTab: 'tools',
      estimateRows: 4,
      logLines: 120,
      taskEta: true,
      taskCost: true
    },
    sessions: { maxSessions: 5, retentionMin: 60, autoDiscover: true, pinned: [], hidden: [] },
    ai: { estimate: true },
    claude: { enabled: true, mode: 'auto', online: true },
    cost: { unit: 'aiu' },
    display: { chartRows: 'auto', links: true, logKeep: 500, ganttLayout: 'activities', ganttWindowMin: 5, ganttMarks: 4, logShow: allShown() },
    commands: { details: true, maxLines: 200, stop: true }
  }
}

// ---------- rétention des sessions ----------

/** Paliers proposés pour la durée de rétention des sessions, en minutes (15 min à 7 jours). */
export const RETENTION_STEPS = [15, 30, 60, 120, 240, 480, 720, 1440, 2880, 4320, 10080] as const

/** Palier de rétention le plus proche d'une durée quelconque (en minutes). */
export function nearestRetention(min: number): number {
  return RETENTION_STEPS.reduce((best, v) => (Math.abs(v - min) < Math.abs(best - min) ? v : best), RETENTION_STEPS[0])
}

/** Texte court d'une durée de rétention : « 15 min », « 2 h », « 3 j ». */
export function retentionText(min: number): string {
  if (min < 60) return `${min} min`
  if (min > 1440 && min % 1440 === 0) return `${min / 1440} j`
  return min % 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min / 60} h`
}

// ---------- validation ----------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Liste d'identifiants de sessions : chaînes non vides, sans doublon, bornée (les plus récents sont gardés). */
function idList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out = new Set<string>()
  for (const x of v) if (typeof x === 'string' && x.length > 0 && x.length <= 128) out.add(x)
  return [...out].slice(-500)
}
const COLOR = /^#[0-9a-f]{6}$/i

/**
 * Fusionne des réglages lus du stockage (donc non fiables) dans les valeurs par défaut :
 * toute clé inconnue ou de mauvais type est ignorée, les nombres sont bornés, les couleurs et les sons validés.
 */
export function sanitizeSettings(raw: unknown): Settings {
  const s = defaultSettings()
  if (!raw || typeof raw !== 'object') return s
  const r = raw as Record<string, any>
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d)
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
  const color = (v: unknown, d: string) => (typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : d)
  const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {})

  s.volume = num(r.volume, s.volume, 0, 1)
  s.muted = bool(r.muted, s.muted)

  const snd = obj(r.sounds)
  for (const e of EVENTS) {
    const x = obj(snd[e.id])
    const cur = s.sounds[e.id]
    cur.enabled = bool(x.enabled, cur.enabled)
    cur.sound = typeof x.sound === 'string' && (SOUND_IDS as readonly string[]).includes(x.sound) ? (x.sound as SoundId) : cur.sound
    cur.volume = num(x.volume, cur.volume, 0, 1)
  }

  const al = obj(r.alert)
  s.alert.redAlert = bool(al.redAlert, s.alert.redAlert)
  s.alert.graceSec = num(al.graceSec, s.alert.graceSec, 0, 30)
  s.alert.repeatSec = num(al.repeatSec, s.alert.repeatSec, 2, 120)
  s.alert.flashWindow = bool(al.flashWindow, s.alert.flashWindow)
  s.alert.toasts = bool(al.toasts, s.alert.toasts)
  s.alert.desktop = bool(al.desktop, s.alert.desktop)

  const th = obj(r.theme)
  for (const k of ['cyan', 'magenta', 'amber', 'green', 'red'] as const) s.theme[k] = color(th[k], s.theme[k])
  const cats = obj(th.categories)
  for (const c of CATEGORIES) s.theme.categories[c] = color(cats[c], s.theme.categories[c])
  if (Array.isArray(th.palette)) s.theme.palette = s.theme.palette.map((d, i) => color(th.palette[i], d))
  s.theme.bloom = num(th.bloom, s.theme.bloom, 0, 1.5)
  s.theme.autoRotate = bool(th.autoRotate, s.theme.autoRotate)

  const nd = obj(r.nodes)
  const show = obj(nd.show)
  for (const t of NODE_TYPES) s.nodes.show[t] = bool(show[t], s.nodes.show[t])
  s.nodes.labels = bool(nd.labels, s.nodes.labels)
  s.nodes.labelNear = Math.round(num(nd.labelNear, s.nodes.labelNear, 0, 4))
  s.nodes.labelFar = Math.round(num(nd.labelFar, s.nodes.labelFar, 0, 6))
  if (s.nodes.labelFar < s.nodes.labelNear) s.nodes.labelFar = s.nodes.labelNear

  const pn = obj(r.panels)
  for (const p of PANEL_IDS) s.panels[p] = bool(pn[p], s.panels[p])

  const ct = obj(r.content)
  const ops = obj(ct.ops)
  for (const o of OPS_IDS) s.content.ops[o] = bool(ops[o], s.content.ops[o])
  s.content.toolsRows = Math.round(num(ct.toolsRows, s.content.toolsRows, 3, 20))
  s.content.toolsTab = ct.toolsTab === 'skills' ? 'skills' : 'tools'
  s.content.estimateRows = Math.round(num(ct.estimateRows, s.content.estimateRows, 1, 8))
  s.content.logLines = Math.round(num(ct.logLines, s.content.logLines, 20, 300))
  s.content.taskEta = bool(ct.taskEta, s.content.taskEta)
  s.content.taskCost = bool(ct.taskCost, s.content.taskCost)

  const se = obj(r.sessions)
  // Anciens réglages : keepRecent (minimum de sessions conservées) et activeWindowMin (fenêtre d'activité) sont repris
  const oldKeep = typeof se.keepRecent === 'number' && se.keepRecent >= 1 ? se.keepRecent : undefined
  s.sessions.maxSessions = Math.round(num(se.maxSessions ?? oldKeep, s.sessions.maxSessions, 1, 30))
  const retention = num(se.retentionMin ?? se.activeWindowMin, NaN, 1, RETENTION_STEPS[RETENTION_STEPS.length - 1])
  s.sessions.retentionMin = Number.isNaN(retention) ? s.sessions.retentionMin : nearestRetention(retention)
  s.sessions.autoDiscover = bool(se.autoDiscover, s.sessions.autoDiscover)
  s.sessions.hidden = idList(se.hidden)
  s.sessions.pinned = idList(se.pinned).filter((id) => !s.sessions.hidden.includes(id)) // masquée l'emporte sur épinglée

  s.ai.estimate = bool(obj(r.ai).estimate, s.ai.estimate)

  const cl = obj(r.claude)
  s.claude.enabled = bool(cl.enabled, s.claude.enabled)
  s.claude.mode = (CLAUDE_MODES as readonly string[]).includes(cl.mode) ? (cl.mode as ClaudeMode) : s.claude.mode
  s.claude.online = bool(cl.online, s.claude.online)

  const co = obj(r.cost)
  s.cost.unit = (UNITS as string[]).includes(co.unit) ? (co.unit as Unit) : s.cost.unit

  const dp = obj(r.display)
  s.display.chartRows = typeof dp.chartRows === 'number' && Number.isFinite(dp.chartRows) ? Math.round(clamp(dp.chartRows, 2, 16)) : 'auto'
  s.display.links = bool(dp.links, s.display.links)
  s.display.logKeep = typeof dp.logKeep === 'number' && Number.isFinite(dp.logKeep) ? clamp(Math.round(dp.logKeep / 100) * 100, 100, 2000) : s.display.logKeep
  s.display.ganttLayout = dp.ganttLayout === 'lanes' ? 'lanes' : 'activities'
  s.display.ganttWindowMin = (GANTT_WINDOWS as readonly unknown[]).includes(dp.ganttWindowMin) ? (dp.ganttWindowMin as GanttWindow) : s.display.ganttWindowMin
  const ls = obj(dp.logShow)
  for (const k of LOG_KINDS) s.display.logShow[k] = bool(ls[k], true)
  s.display.ganttMarks = typeof dp.ganttMarks === 'number' && Number.isFinite(dp.ganttMarks) ? clamp(Math.round(dp.ganttMarks), 0, 10) : s.display.ganttMarks

  const cm = obj(r.commands)
  s.commands.details = bool(cm.details, s.commands.details)
  s.commands.maxLines = typeof cm.maxLines === 'number' && Number.isFinite(cm.maxLines) ? clamp(Math.round(cm.maxLines / 20) * 20, 20, 2000) : s.commands.maxLines
  s.commands.stop = bool(cm.stop, s.commands.stop)
  return s
}

/** Prix saisi dans les réglages : vide → `null` (aucun prix), nombre ≥ 0 (virgule acceptée) → nombre, sinon `undefined` (refusé). */
export function parsePrice(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(t)) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

/** Suit (épingle) ou retire (masque) des sessions : une session ne peut être à la fois épinglée et masquée. */
export function setSessionsTracked(s: Settings, ids: readonly string[], on: boolean): void {
  const pinned = new Set(s.sessions.pinned)
  const hidden = new Set(s.sessions.hidden)
  for (const id of ids) {
    if (on) {
      hidden.delete(id)
      pinned.add(id)
    } else {
      pinned.delete(id)
      hidden.add(id)
    }
  }
  s.sessions.pinned = [...pinned]
  s.sessions.hidden = [...hidden]
}

// ---------- stockage ----------

/** Clé de l'ancien stockage local (avant `config.json`) : lue une fois pour la migration. */
const LEGACY_KEY = 'neuralgrid.settings.v1'

export type Listener = (s: Settings) => void
/** Reçoit les modifications (feuille par feuille) à enregistrer ; une promesse renvoie les réglages relus du fichier. */
export type SettingsSink = (ops: PatchOp[]) => Promise<unknown> | void

/** Réglages de l'utilisateur : en mémoire ; chaque modification part vers le puits (fichier de configuration). */
export class SettingsStore {
  value: Settings
  private listeners = new Set<Listener>()
  private pending = 0

  constructor(initial: unknown = null, private sink: SettingsSink | null = null) {
    this.value = sanitizeSettings(initial)
  }

  /** Modifie les réglages, valide le résultat, prévient les abonnés puis envoie les feuilles modifiées au puits. */
  update(mutate: (s: Settings) => void): void {
    const before = this.value
    const draft = structuredClone(before)
    mutate(draft)
    const after = sanitizeSettings(draft)
    const ops = diffSettings(before, after)
    if (ops.length === 0) return
    this.value = after
    for (const l of this.listeners) l(this.value)
    const result = this.sink?.(ops)
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      this.pending++
      ;(result as Promise<unknown>).then(
        (written) => {
          this.pending--
          if (this.pending === 0) this.replace(written)
        },
        () => {
          this.pending-- // écriture refusée : la valeur locale vaut pour cette exécution
        }
      )
    }
  }

  /** Remplace les réglages par ceux du fichier (écho, relecture) ; ignoré pendant une écriture ; jamais renvoyé au puits. */
  replace(next: unknown): void {
    if (this.pending > 0) return
    const value = sanitizeSettings(next)
    if (JSON.stringify(value) === JSON.stringify(this.value)) return
    this.value = value
    for (const l of this.listeners) l(this.value)
  }

  /** Remet tout (ou une section) aux valeurs par défaut. */
  reset(section?: keyof Settings): void {
    const d = defaultSettings()
    this.update((s) => {
      if (section) (s as any)[section] = (d as any)[section]
      else Object.assign(s, d)
    })
  }

  onChange(cb: Listener): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }
}

/** Ancien réglage du stockage local (JSON brut), `null` s'il est absent, illisible ou sans stockage. */
export function readLegacySettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): unknown {
  try {
    const t = storage?.getItem(LEGACY_KEY)
    return t ? JSON.parse(t) : null
  } catch {
    return null
  }
}

/** Efface l'ancien réglage du stockage local (migration faite). Sans effet si le stockage est absent ou refuse. */
export function clearLegacySettings(storage: Pick<Storage, 'removeItem'> | null = safeStorage()): void {
  try {
    storage?.removeItem(LEGACY_KEY)
  } catch {
    // stockage inaccessible : la clé restera, sans conséquence (le fichier existe)
  }
}

export function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}
