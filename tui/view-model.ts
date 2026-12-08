// View-models de la TUI : ce que la vue globale et le détail d'une session affichent, calculé depuis un instantané du Feed.
import { sourceOf, type ClaudeUsageView, type EstimateInfo, type NeuralEvent, type ProgressInfo, type RunKind, type SessionSource, type TodoItem } from '../shared/types'
import { vscodeUrl } from '../shared/links'
import type { RunningCounts, RunningItem } from '../shared/activity'
import type { WaitReason } from '../src/alerts'
import type { ChartRows, GanttLayout } from '../src/settings'
import { BUCKET_MS, RUN_KINDS, RUN_META, type SessionState } from '../src/state'
import {
  aggregateModels, aggregateTools, creditTotals, globalEstimate, projectedCost, sessionStatus, subagentList, timeSpans, tokenRate, tokenTotals,
  type CreditTotals, type GanttSpan, type GlobalEstimate, type ModelAgg, type SessionStatus, type SubagentRow, type TokenTotals, type ToolAgg
} from '../src/derive'
import type { EventText } from '../src/event-text'
import { aiuPriceMissing, costTotals, sessionAmount, type Amount, type CostTotals, type Unit } from '../src/cost'
import { skillRows, type SkillRowVM } from '../src/skills'
import type { EventLine, FeedSnapshot } from './feed'
import { LOG_KINDS, shownCount, type LogShow } from '../src/log-filter'

/** Filtre du journal actif : nombre de types affichés sur le total. */
export interface LogFilterInfo {
  shown: number
  total: number
}

/** Filtre du journal, ou null quand tous les types sont affichés. */
export function logFilterInfo(show: LogShow): LogFilterInfo | null {
  const shown = shownCount(show)
  return shown === LOG_KINDS.length ? null : { shown, total: LOG_KINDS.length }
}

export type { SkillRowVM }

export interface SessionRow {
  id: string
  source: SessionSource
  /** position dans la liste, à partir de 1 */
  index: number
  name: string
  color: string
  status: SessionStatus
  waitSince: number | null
  model: string
  effort: string
  ratio: number
  /** vrai si un plan ou une estimation de progression existe ; sinon `ratio` vaut 0 par défaut */
  hasProgress: boolean
  etaMs: number | null
  credits: number
  /** consommation dans l'unité choisie ; `value: null` sans tarif (affiché —) */
  amount: Amount
  projected: number | null
  /** 0..1, null si la taille du contexte est inconnue */
  context: number | null
  running: RunningCounts
  /** todo en cours, sinon étape courante du plan, sinon phase */
  activity: string
  lastActivity: number
  /** débit de tokens (tokens/min) par seau de 10 s sur 10 min ; vide pour une session dormante */
  spark: number[]
}

/** Ligne du journal combiné de la vue globale, préfixée par sa session. */
export interface LogLine {
  ts: number
  sessionId: string
  name: string
  color: string
  text: EventText
  /** lien vers le fichier de l'appel d'outil (`vscode://file/…`) */
  link?: string
}

export interface RunSummary {
  kind: RunKind
  title: string
  lastMs: number | null
  avgMs: number | null
  fails: number
  running: number
}

export interface OverviewVM {
  mode: 'live' | 'demo'
  now: number
  /** unité de la consommation (ligne du haut et colonne des sessions) */
  unit: Unit
  cost: CostTotals
  totals: CreditTotals & { sessions: number; working: number; waiting: number }
  machine: { cpu: number; memUsed: number; memTotal: number } | null
  runs: RunSummary[]
  alerts: { sessionId: string; name: string; reason: WaitReason; since: number; acked: boolean }[]
  estimate: GlobalEstimate | null
  rows: SessionRow[]
  unacked: number
  source: { home: string; retentionMin: number; claudeRoot: string | null }
  /** series : tokens/min par seau de 10 s ; last10 : tokens consommés sur la fenêtre ; peakPerMin : max de la série */
  tokens: TokenTotals & { series: number[]; last10: number; peakPerMin: number }
  /** une ligne par skill ($ toujours ≈), `(aucun skill)` en dernier */
  skills: SkillRowVM[]
  /** `display.logKeep` dernières lignes, toutes sessions, les plus récentes à la fin */
  log: LogLine[]
  /** numéro de séquence du journal du Feed (lignes ajoutées depuis le démarrage) */
  logSeq: number
  /** utilisation de l'abonnement Claude (jauge sous la ligne crédits) ; null sans relevé */
  claude: ClaudeUsageView | null
  /** vrai si le prix d’un AIU manque et rendrait convertible au moins une session sans montant (invite pricing.json) */
  aiuPriceMissing: boolean
  /** hauteur du graphique des tokens (`display.chartRows`) */
  chartRows: ChartRows
  /** intervalles de temps des 10 dernières minutes, toutes sessions (avec `session` dès qu'il y en a plusieurs) */
  spans: GanttSpan[]
  /** disposition du Gantt (`display.ganttLayout`) */
  ganttLayout: GanttLayout
  /** fenêtre du Gantt en ms (`display.ganttWindowMin`) */
  ganttWindowMs: number
  /** repères verticaux du Gantt (`display.ganttMarks`) */
  ganttMarks: number
  /** filtre du journal (touche f) : types affichés sur le total ; null quand tout est affiché */
  logFilter: LogFilterInfo | null
}

export interface DetailVM {
  row: SessionRow
  unit: Unit
  cwd: string
  version: string
  startedAt: number
  elapsedMs: number
  progress: {
    ratio: number; done: number; total: number; rough: boolean; phase: string
    etaMs: number | null; endTs: number | null; state: ProgressInfo['state']
  } | null
  estimate: EstimateInfo | null
  running: RunningItem[]
  /** sous-agents en cours puis terminés (8 lignes au plus, les actifs jamais masqués) */
  subagents: { rows: SubagentRow[]; hiddenDone: number }
  todos: TodoItem[]
  plan: { text: string; state: 'done' | 'cur' | 'todo' }[]
  /** cachePct : part des tokens d'entrée lus depuis le cache, en pourcentage (0..100) */
  tokens: { input: number; output: number; cacheRead: number; reasoning: number; cachePct: number }
  context: { used: number; max: number } | null
  ops: { calls: number; commands: number; files: number; linesAdded: number; linesRemoved: number; turns: number; agents: number; userMessages: number }
  tools: ToolAgg[]
  models: ModelAgg[]
  /** 15 au plus, par éditions décroissantes */
  files: { path: string; edits: number; link?: string }[]
  /** 200 au plus, les plus récents à la fin */
  events: EventLine[]
  /** tokens/min par seau de 10 s sur 10 min */
  series: number[]
  /** une ligne par skill ($ toujours ≈), `(aucun skill)` en dernier */
  skills: SkillRowVM[]
  /** intervalles de temps des 10 dernières minutes de la session */
  spans: GanttSpan[]
  /** disposition du Gantt (`display.ganttLayout`) */
  ganttLayout: GanttLayout
  /** fenêtre du Gantt en ms (`display.ganttWindowMin`) */
  ganttWindowMs: number
  /** repères verticaux du Gantt (`display.ganttMarks`) */
  ganttMarks: number
  /** filtre du journal (touche f) : types affichés sur le total ; null quand tout est affiché */
  logFilter: LogFilterInfo | null
}

const RANK: Record<SessionStatus, number> = { permission: 0, question: 0, working: 1, waiting: 2, idle: 3, done: 4, dormant: 5 }
const NO_RUNNING: RunningCounts = { subagents: 0, commands: 0, tools: 0 }
export const MAX_FILES = 15
/** couleur d'une ligne de journal dont la session n'est plus suivie */
const GONE_COLOR = '#7f8c99'

/** Lien vers le fichier d'un appel d'outil qui a un chemin absolu ; undefined sinon. */
export function eventLink(e?: NeuralEvent): string | undefined {
  return e?.kind === 'tool' && e.path ? vscodeUrl(e.path, e.line) ?? undefined : undefined
}

function activityText(s: SessionState): string {
  const todo = s.todos.find((t) => t.status === 'in_progress')
  if (todo) return todo.title
  const step = s.progress?.items.find((i) => !i.done)
  if (step) return step.text
  return s.progress?.phase ?? ''
}

function buildRows(snap: FeedSnapshot, now: number, unit: Unit): { rows: SessionRow[]; byId: Map<string, SessionState> } {
  const since = new Map<string, number>()
  for (const a of snap.alerts) if (!since.has(a.sessionId)) since.set(a.sessionId, a.since)
  const list = snap.store.list()
  const rows = list.map((s): SessionRow => {
    const p = s.progress
    return {
      id: s.id,
      source: sourceOf(s.id),
      index: 0,
      name: s.name,
      color: s.color,
      status: sessionStatus(s, snap.waiting.get(s.id), now),
      waitSince: since.get(s.id) ?? null,
      model: s.model,
      effort: s.effort,
      ratio: p?.ratio ?? 0,
      hasProgress: !!p,
      etaMs: p?.etaMs ?? null,
      credits: s.credits,
      amount: sessionAmount(s, unit, snap.pricing, snap.claudeMode),
      projected: projectedCost(s, p),
      context: s.contextMax > 0 ? s.contextUsed / s.contextMax : null,
      running: s.info?.dormant ? { ...NO_RUNNING } : s.activity.counts(now),
      activity: activityText(s),
      lastActivity: s.info?.lastActivity ?? s.lastTs,
      spark: s.info?.dormant ? [] : tokenRate([s], now)
    }
  })
  rows.sort((a, b) => RANK[a.status] - RANK[b.status] || b.lastActivity - a.lastActivity || a.id.localeCompare(b.id))
  rows.forEach((r, i) => (r.index = i + 1))
  return { rows, byId: new Map(list.map((s) => [s.id, s])) }
}

export function overviewVM(snap: FeedSnapshot, now: number, unit: Unit = 'aiu'): OverviewVM {
  const { rows } = buildRows(snap, now, unit)
  const sessions = snap.store.list()
  const m = snap.store.machine
  const latest = m.latest
  const series = tokenRate(sessions, now)
  return {
    mode: snap.mode,
    now,
    unit,
    cost: costTotals(sessions, unit, snap.pricing, snap.claudeMode, now),
    aiuPriceMissing: aiuPriceMissing(sessions, unit, snap.pricing, snap.claudeMode),
    totals: {
      ...creditTotals(sessions, now),
      sessions: rows.length,
      working: rows.filter((r) => r.status === 'working').length,
      waiting: rows.filter((r) => r.status === 'permission' || r.status === 'question').length
    },
    machine: latest ? { cpu: latest.cpu, memUsed: latest.memUsed, memTotal: latest.memTotal } : null,
    runs: RUN_KINDS.map((kind) => {
      const r = m.runs[kind]
      return { kind, title: RUN_META[kind].title, lastMs: r.done ? r.lastMs : null, avgMs: r.done ? r.totalMs / r.done : null, fails: r.fails, running: m.running(kind, now) }
    }),
    alerts: snap.alerts.map((a) => ({
      sessionId: a.sessionId,
      name: snap.store.sessions.get(a.sessionId)?.name ?? a.sessionId.slice(0, 8),
      reason: a.reason,
      since: a.since,
      acked: a.acked
    })),
    estimate: globalEstimate(sessions, snap.store.estimates, now),
    rows,
    unacked: snap.unacked,
    source: snap.source,
    tokens: {
      ...tokenTotals(sessions),
      series,
      // chaque valeur est un débit par minute sur un seau de 10 s
      last10: Math.round(series.reduce((a, v) => a + v, 0) * (BUCKET_MS / 60_000)),
      peakPerMin: Math.max(0, ...series)
    },
    skills: skillRows(sessions, snap.pricing, snap.claudeMode),
    log: snap.events(undefined, snap.settings.display.logKeep).map((l) => {
      const s = snap.store.sessions.get(l.sessionId)
      return { ts: l.ts, sessionId: l.sessionId, name: s?.name ?? l.sessionId.slice(0, 8), color: s?.color ?? GONE_COLOR, text: l.text, link: eventLink(l.event) }
    }),
    logSeq: snap.eventSeq,
    claude: snap.claude,
    chartRows: snap.settings.display.chartRows,
    spans: timeSpans(sessions, now, rows.length > 1, snap.settings.display.ganttWindowMin * 60_000),
    ganttLayout: snap.settings.display.ganttLayout,
    ganttWindowMs: snap.settings.display.ganttWindowMin * 60_000,
    ganttMarks: snap.settings.display.ganttMarks,
    logFilter: logFilterInfo(snap.settings.display.logShow)
  }
}

/** Détail d'une session, ou null si elle n'est plus suivie. */
export function detailVM(snap: FeedSnapshot, id: string, now: number, unit: Unit = 'aiu'): DetailVM | null {
  const { rows, byId } = buildRows(snap, now, unit)
  const s = byId.get(id)
  const row = rows.find((r) => r.id === id)
  if (!s || !row) return null
  const p = s.progress
  const cur = p ? p.items.findIndex((i) => !i.done) : -1
  return {
    row,
    unit,
    cwd: s.cwd,
    version: s.version,
    startedAt: s.firstTs,
    elapsedMs: s.firstTs ? Math.max(0, now - s.firstTs) : 0,
    progress: p
      ? {
          ratio: p.ratio, done: p.done, total: p.total, rough: p.rough, phase: p.phase ?? '',
          etaMs: p.etaMs, endTs: p.etaMs != null ? now + p.etaMs : null, state: p.state
        }
      : null,
    estimate: snap.store.estimates.get(id) ?? null,
    running: s.info?.dormant ? [] : s.activity.list(now),
    subagents: subagentList(s, now),
    todos: s.todos,
    plan: (p?.items ?? []).map((it, i) => ({ text: it.text, state: it.done ? 'done' : i === cur ? 'cur' : 'todo' })),
    tokens: {
      input: s.tokens.input,
      output: s.tokens.output,
      cacheRead: s.tokens.cacheRead,
      reasoning: s.tokens.reasoning,
      cachePct: s.tokens.input ? Math.round((s.tokens.cacheRead / s.tokens.input) * 100) : 0
    },
    context: s.contextMax > 0 ? { used: s.contextUsed, max: s.contextMax } : null,
    ops: {
      calls: s.calls, commands: s.commands, files: s.fileCount(), linesAdded: s.linesAdded, linesRemoved: s.linesRemoved,
      turns: s.turns, agents: s.agents.size, userMessages: s.userMessages
    },
    tools: aggregateTools([s]),
    models: aggregateModels([s]),
    files: [...s.files]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MAX_FILES)
      .map(([path, edits]) => ({ path, edits, link: vscodeUrl(path) ?? undefined })),
    events: snap.events(id, snap.settings.display.logKeep),
    series: tokenRate([s], now),
    skills: skillRows([s], snap.pricing, snap.claudeMode),
    spans: timeSpans([s], now, false, snap.settings.display.ganttWindowMin * 60_000),
    ganttLayout: snap.settings.display.ganttLayout,
    ganttWindowMs: snap.settings.display.ganttWindowMin * 60_000,
    ganttMarks: snap.settings.display.ganttMarks,
    logFilter: logFilterInfo(snap.settings.display.logShow)
  }
}
