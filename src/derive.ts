// Dérivations pures sur l'état des sessions : état affiché, coûts, agrégats. Partagées par le dashboard et la TUI.
import type { Category, EstimateInfo, ProgressInfo, TimeKind } from '../shared/types'
import { TOOL_STALE_MS, type RunningItem } from '../shared/activity'
import type { WaitReason } from './alerts'
import { BUCKET_MS, NO_SKILL, WINDOW_MS, type CommandRec, type CostAcc, type SessionState, type SkillStat, type SubagentRec } from './state'

export { LONG_SCRIPT_MS, NO_SKILL } from './state'

export type SessionStatus = 'permission' | 'question' | 'working' | 'waiting' | 'idle' | 'done' | 'dormant'

/** État d'une session, la première condition vraie l'emporte : attente d'une réponse, dormante, terminée, en cours, en attente. */
export function sessionStatus(s: SessionState, wait: WaitReason | undefined, now: number): SessionStatus {
  if (wait) return wait
  if (s.info?.dormant) return 'dormant'
  const p = s.progress
  if (p?.state === 'done') return 'done'
  if (s.activity.busy(now) || p?.state === 'working') return 'working'
  if (p?.state === 'waiting') return 'waiting'
  return 'idle'
}

/** Coût projeté en AIU à la fin de la tâche, ou null si la progression ne permet pas de l'estimer. */
export function projectedCost(s: SessionState, p: ProgressInfo | null): number | null {
  if (!p) return null
  if (p.state === 'done' || p.ratio >= 1) return s.credits
  if (p.ratio > 0.02) return s.credits / p.ratio
  return null
}

export interface CreditTotals {
  /** AIU consommés */
  credits: number
  premium: number
  /** AIU par minute (rythme récent) */
  ratePerMin: number
  /** AIU attendus à la fin estimée des sessions en cours ; null si aucune session n'a d'ETA */
  projected: number | null
}

export function creditTotals(sessions: SessionState[], now: number): CreditTotals {
  let nano = 0
  let premium = 0
  let rate = 0 // nano/ms
  let extra = 0
  let hasEta = false
  for (const s of sessions) {
    nano += s.nano
    premium += s.premiumTotal
    const r = s.rate(now)
    rate += r
    const p = s.progress
    if (!p || p.state === 'done' || p.etaMs == null) continue
    hasEta = true
    extra += r * p.etaMs
  }
  return { credits: nano / 1e9, premium, ratePerMin: (rate * 60_000) / 1e9, projected: hasEta ? (nano + extra) / 1e9 : null }
}

export interface ToolAgg {
  key: string
  category: Category
  group: string
  count: number
  fails: number
  done: number
  totalMs: number
  last: number
  running: number
  subs: Map<string, number>
}

/** Statistiques d'outils additionnées sur les sessions (les travaux en cours des sessions dormantes ne comptent pas), par appels décroissants. */
export function aggregateTools(sessions: SessionState[]): ToolAgg[] {
  const agg = new Map<string, ToolAgg>()
  for (const s of sessions)
    for (const t of s.tools.values()) {
      const a = agg.get(t.key) ?? { key: t.key, category: t.category, group: t.group, count: 0, fails: 0, done: 0, totalMs: 0, last: 0, running: 0, subs: new Map() }
      a.count += t.count
      a.fails += t.fails
      a.done += t.done
      a.totalMs += t.totalMs
      a.last = Math.max(a.last, t.last)
      if (!s.info?.dormant) a.running += t.running
      for (const [k, v] of t.subs) a.subs.set(k, (a.subs.get(k) ?? 0) + v)
      agg.set(t.key, a)
    }
  return [...agg.values()].sort((a, b) => b.count - a.count)
}

export interface ModelAgg {
  model: string
  nano: number
  calls: number
  /** part du modèle, 0..1 : sur les crédits si au moins un modèle en a consommé, sinon sur les appels */
  share: number
}

export function aggregateModels(sessions: SessionState[]): ModelAgg[] {
  const agg = new Map<string, { nano: number; calls: number }>()
  for (const s of sessions)
    for (const [m, v] of s.models) {
      const a = agg.get(m) ?? { nano: 0, calls: 0 }
      a.nano += v.nano
      a.calls += v.calls
      agg.set(m, a)
    }
  const list = [...agg.entries()].sort((a, b) => b[1].nano - a[1].nano || b[1].calls - a[1].calls)
  const useNano = list.some(([, v]) => v.nano > 0)
  const total = list.reduce((a, [, v]) => a + (useNano ? v.nano : v.calls), 0) || 1
  return list.map(([model, v]) => ({ model, nano: v.nano, calls: v.calls, share: (useNano ? v.nano : v.calls) / total }))
}

export interface GlobalEstimate {
  startTs: number
  endTs: number | null
  /** au moins une session non terminée n'a pas encore de fin estimée : la fin affichée est un minimum */
  unknownEnd: boolean
  ratio: number
  rows: { sessionId: string; e: EstimateInfo }[]
}

/** Estimation globale des sessions longues (autopilot / goal) : début, fin, progression pondérée par la durée de chaque session. */
export function globalEstimate(sessions: SessionState[], estimates: Map<string, EstimateInfo>, now: number): GlobalEstimate | null {
  const rows = sessions
    .map((s) => ({ sessionId: s.id, e: estimates.get(s.id) }))
    .filter((x): x is { sessionId: string; e: EstimateInfo } => !!x.e)
    .sort((a, b) => Number(a.e.state === 'done') - Number(b.e.state === 'done') || a.e.startTs - b.e.startTs)
  if (!rows.length) return null
  const startTs = Math.min(...rows.map((r) => r.e.startTs))
  const ends = rows.map((r) => r.e.endTs).filter((x): x is number => x != null)
  const unknownEnd = rows.some((r) => r.e.state !== 'done' && r.e.endTs == null)
  let weight = 0
  let acc = 0
  for (const { e } of rows) {
    const span = Math.max(60_000, (e.endTs ?? now) - e.startTs)
    weight += span
    acc += e.ratio * span
  }
  return { startTs, endTs: ends.length ? Math.max(...ends) : null, unknownEnd, ratio: weight ? acc / weight : 0, rows }
}

/** Un point du flux de tokens : seau de 10 s, valeurs en tokens/min [cache, input, output, reasoning]. */
export interface FluxPoint {
  t: number
  values: [number, number, number, number]
}

/** Flux de tokens sur les 10 dernières minutes (61 seaux de 10 s), additionné sur les sessions. */
export function tokenFlux(sessions: SessionState[], now: number): FluxPoint[] {
  const t1 = Math.floor(now / BUCKET_MS) * BUCKET_MS
  const t0 = t1 - WINDOW_MS
  const map = new Map<number, [number, number, number, number]>()
  for (let t = t0; t <= t1; t += BUCKET_MS) map.set(t, [0, 0, 0, 0])
  for (const s of sessions)
    for (const b of s.buckets) {
      const v = map.get(b.t)
      if (!v) continue
      const k = 60_000 / BUCKET_MS
      v[0] += b.cache * k
      v[1] += b.input * k
      v[2] += b.output * k
      v[3] += b.reasoning * k
    }
  return [...map.entries()].map(([t, values]) => ({ t, values }))
}

/** Débit total de tokens (tokens/min) par seau de 10 s sur les 10 dernières minutes. */
export function tokenRate(sessions: SessionState[], now: number): number[] {
  return tokenFlux(sessions, now).map((p) => p.values[0] + p.values[1] + p.values[2] + p.values[3])
}

export interface TokenTotals {
  input: number
  output: number
  cacheRead: number
  reasoning: number
  /** part des tokens d'entrée lus depuis le cache, en % arrondi */
  cachePct: number
}

export function tokenTotals(sessions: SessionState[]): TokenTotals {
  const sum = (f: (s: SessionState) => number) => sessions.reduce((a, s) => a + f(s), 0)
  const input = sum((s) => s.tokens.input)
  const cacheRead = sum((s) => s.tokens.cacheRead)
  return {
    input,
    output: sum((s) => s.tokens.output),
    cacheRead,
    reasoning: sum((s) => s.tokens.reasoning),
    cachePct: input ? Math.round((cacheRead / input) * 100) : 0
  }
}

export type SkillAgg = SkillStat

function mergeCost(into: CostAcc, from: CostAcc): void {
  into.nano += from.nano
  into.premium += from.premium
  for (const [model, b] of from.byModel) {
    const t = into.byModel.get(model)
    if (!t) into.byModel.set(model, { ...b })
    else {
      t.input += b.input
      t.output += b.output
      t.cacheRead += b.cacheRead
      t.cacheWrite5m += b.cacheWrite5m
      t.cacheWrite1h += b.cacheWrite1h
    }
  }
}

/**
 * Skills additionnés par nom sur les sessions (tokens, coûts, exécutions, sessions concernées), triés par usage total
 * décroissant puis par dernier usage ; la ligne `NO_SKILL` vient toujours en dernier.
 */
export function aggregateSkills(sessions: SessionState[]): SkillAgg[] {
  const agg = new Map<string, SkillAgg>()
  for (const s of sessions)
    for (const k of s.skills.values()) {
      const a: SkillAgg = agg.get(k.name) ?? {
        name: k.name, user: 0, agent: 0, read: 0, last: 0,
        tokens: 0, cost: { nano: 0, premium: 0, byModel: new Map() }, execCount: 0, execMs: 0, execFamilies: new Set(), estimated: false, sessions: new Set<string>()
      }
      a.user += k.user
      a.agent += k.agent
      a.read += k.read
      a.last = Math.max(a.last, k.last)
      if (k.source && !a.source) a.source = k.source
      a.tokens += k.tokens
      mergeCost(a.cost, k.cost)
      a.execCount += k.execCount
      a.execMs += k.execMs
      for (const f of k.execFamilies) a.execFamilies.add(f)
      a.estimated ||= k.estimated
      for (const id of k.sessions) a.sessions.add(id)
      agg.set(k.name, a)
    }
  const total = (x: SkillAgg) => x.user + x.agent + x.read
  return [...agg.values()].sort(
    (a, b) => Number(a.name === NO_SKILL) - Number(b.name === NO_SKILL) || total(b) - total(a) || b.last - a.last
  )
}

/** Tokens par minute d'exécution, `null` sans exécution. */
export function tokensPerExecMin(k: SkillAgg): number | null {
  return k.execMs === 0 ? null : k.tokens / (k.execMs / 60_000)
}

/** Lignes de sous-agents montrées au plus (les actifs ne sont jamais masqués). */
export const SUBAGENT_ROWS = 8

export interface SubagentRow {
  id: string
  name: string
  model: string
  running: boolean
  durationMs: number
  calls: number
  tokens: number
  /** élément en cours le plus récent de ce sous-agent (hors lui-même) */
  current: RunningItem | null
}

/**
 * Sous-agents d'une session : les actifs (début le plus récent d'abord), puis les terminés (fin la plus récente d'abord)
 * jusqu'à `max` lignes ; `hiddenDone` compte les terminés non montrés. Une session dormante n'a plus d'actif.
 */
export function subagentList(s: SessionState, now: number, max = SUBAGENT_ROWS): { rows: SubagentRow[]; hiddenDone: number } {
  const dormant = !!s.info?.dormant
  const items = dormant ? [] : s.activity.list(now)
  const current = (id: string): RunningItem | null => {
    for (let i = items.length - 1; i >= 0; i--) if (items[i].agentId === id && items[i].kind !== 'subagent') return items[i]
    return null
  }
  const row = (r: SubagentRec): SubagentRow => {
    const running = r.end === null && !dormant
    return { id: r.id, name: r.name, model: r.model, running, durationMs: (r.end ?? (dormant ? r.last : now)) - r.start, calls: r.calls, tokens: r.tokens, current: running ? current(r.id) : null }
  }
  const all = [...s.agents.values()]
  const active = all.filter((r) => r.end === null && !dormant).sort((a, b) => b.start - a.start)
  const done = all.filter((r) => r.end !== null || dormant).sort((a, b) => (b.end ?? b.last) - (a.end ?? a.last))
  const shown = done.slice(0, Math.max(0, max - active.length))
  return { rows: [...active, ...shown].map(row), hiddenDone: done.length - shown.length }
}

/** Commandes d'une session : en cours (début le plus récent d'abord), puis terminées (fin la plus récente d'abord). */
export function commandList(s: SessionState): { running: CommandRec[]; done: CommandRec[] } {
  const running = s.commandLog.filter((c) => c.end === null).sort((a, b) => b.since - a.since)
  const done = s.commandLog.filter((c) => c.end !== null).sort((a, b) => b.end! - a.end!)
  return { running, done }
}

/** Un intervalle du Gantt « temps par activité » ; `open` = encore en cours (sa fin est alors `now`). */
export interface GanttSpan {
  kind: TimeKind
  start: number
  end: number
  open: boolean
  label: string
  /** vrai pour un sous-agent */
  agent: boolean
  /** nom de la session, seulement avec `withSession` */
  session?: string
}

/**
 * Intervalles des sessions qui finissent dans la fenêtre `windowMs` (10 min par défaut), triés par début puis par fin.
 * Un intervalle ouvert finit à `now` ; dans une session dormante (outil jamais fermé), à sa dernière activité (jamais
 * avant son début). Dans une session active, un intervalle ouvert depuis `TOOL_STALE_MS` est ignoré (fin jamais vue).
 * L'envoi/réception (`io`) perd le temps des commandes et outils du même fil : VS Code le chronomètre sur toute la requête.
 */
export function timeSpans(sessions: SessionState[], now: number, withSession = false, windowMs = WINDOW_MS): GanttSpan[] {
  const out: GanttSpan[] = []
  for (const s of sessions) {
    const dormant = s.info?.dormant === true
    const stop = dormant ? (s.info?.lastActivity ?? s.lastTs) : now
    const all: { g: GanttSpan; thread: string | undefined }[] = []
    for (const sp of s.spans) {
      const open = sp.end === null && !dormant
      if (open && now - sp.start >= TOOL_STALE_MS) continue
      const end = sp.end ?? Math.max(sp.start, stop)
      all.push({ g: { kind: sp.kind, start: sp.start, end, open, label: sp.label, agent: sp.agentId !== undefined }, thread: sp.agentId })
    }
    for (const { g, thread } of all) {
      const holes = g.kind === 'io' ? all.filter((o) => o.thread === thread && (o.g.kind === 'command' || o.g.kind === 'tool')).map((o) => o.g) : []
      for (const p of cut(g, holes)) {
        if (p.end < now - windowMs) continue
        if (withSession) p.session = s.name
        out.push(p)
      }
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Retire de `g` les intervalles `holes` : 0, 1 ou plusieurs morceaux, sans morceau vide. */
function cut(g: GanttSpan, holes: GanttSpan[]): GanttSpan[] {
  let pieces: GanttSpan[] = [g]
  for (const h of holes) {
    pieces = pieces.flatMap((p) => {
      if (h.end <= p.start || h.start >= p.end) return [p]
      const left = h.start > p.start ? [{ ...p, end: h.start, open: false }] : []
      const right = h.end < p.end ? [{ ...p, start: h.end }] : []
      return [...left, ...right]
    })
  }
  return pieces
}
