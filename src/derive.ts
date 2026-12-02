// Dérivations pures sur l'état des sessions : état affiché, coûts, agrégats. Partagées par le dashboard et la TUI.
import type { Category, EstimateInfo, ProgressInfo } from '../shared/types'
import type { WaitReason } from './alerts'
import type { SessionState } from './state'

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
