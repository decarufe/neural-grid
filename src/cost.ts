// Conversions d'unités (tokens / AIU / $) et totaux partiels. Pur : ni DOM ni Node, partagé par le dashboard et la TUI.
import { fmt } from '../shared/format'
import { rateFor, type Pricing } from '../shared/pricing'
import { sourceOf, type SessionSource } from '../shared/types'
import { type CostAcc, type SessionState, type TokenBreakdown } from './state'

export type Unit = 'tokens' | 'aiu' | 'usd'
export const UNITS: Unit[] = ['tokens', 'aiu', 'usd']

/** Facturation Claude Code : à l'API (prix mesurés), par abonnement ou inconnue (prix estimés). */
export type ClaudeMode = 'api' | 'subscription' | 'unknown'

/** Montant converti ; `value: null` quand un prix nécessaire manque (affiché `—`, jamais 0). */
export interface Amount {
  value: number | null
  estimated: boolean
}

/** Somme de montants ; `excluded` = noms des sessions sans montant, qui rendent le total partiel. */
export interface Total {
  value: number
  estimated: boolean
  excluded: string[]
}

const RATE_WINDOW_MS = 5 * 60_000

const breakdownTokens = (b: TokenBreakdown) => b.input + b.cacheRead + b.cacheWrite5m + b.cacheWrite1h + b.output

function accTokens(acc: CostAcc): number {
  let n = 0
  for (const b of acc.byModel.values()) n += breakdownTokens(b)
  return n
}

/** $ des tokens Claude ; null si un modèle a des tokens sans tarif (un modèle sans tarif à zéro token est ignoré). */
function claudeUsd(acc: CostAcc, p: Pricing): number | null {
  let usd = 0
  for (const [model, b] of acc.byModel) {
    if (breakdownTokens(b) === 0) continue
    const r = rateFor(model, p)
    if (!r) return null
    usd += b.input * r.input + b.output * r.output + b.cacheRead * r.cacheRead + b.cacheWrite5m * r.cacheWrite5m + b.cacheWrite1h * r.cacheWrite1h
  }
  return usd / 1e6
}

const toAiu = (usd: number | null, p: Pricing): number | null => (usd == null || !p.aiuUsd ? null : usd / p.aiuUsd)

export function accAmount(acc: CostAcc, source: SessionSource, unit: Unit, p: Pricing, mode: ClaudeMode, premium = acc.premium): Amount {
  if (unit === 'tokens') return { value: accTokens(acc), estimated: false }
  if (source === 'copilot') {
    const aiu = acc.nano / 1e9
    if (unit === 'aiu') return { value: aiu, estimated: false }
    return { value: p.aiuUsd == null ? null : aiu * p.aiuUsd, estimated: true }
  }
  if (source === 'vscode') {
    const usd = p.premiumUsd == null ? null : premium * p.premiumUsd
    return { value: unit === 'usd' ? usd : toAiu(usd, p), estimated: true }
  }
  const usd = claudeUsd(acc, p)
  if (unit === 'usd') return { value: usd, estimated: mode !== 'api' }
  return { value: toAiu(usd, p), estimated: true }
}

/** Montant d'une session ; le checkpoint fait foi comme pour les crédits (AIU Copilot CLI, requêtes premium VS Code). */
export function sessionAmount(s: SessionState, unit: Unit, p: Pricing, mode: ClaudeMode): Amount {
  const source = sourceOf(s.id)
  const acc = source === 'copilot' ? { ...s.cost, nano: s.nano } : s.cost
  return accAmount(acc, source, unit, p, mode, s.premiumTotal)
}

/** Tokens par minute sur les 5 dernières minutes (seaux de 10 s). */
function tokensPerMin(s: SessionState, now: number): number {
  let n = 0
  for (const b of s.buckets) if (b.t >= now - RATE_WINDOW_MS) n += b.input + b.cache + b.output
  return n / (RATE_WINDOW_MS / 60_000)
}

/** Rythme récent d'une session, par minute. */
export function sessionRate(s: SessionState, unit: Unit, p: Pricing, mode: ClaudeMode, now: number): Amount {
  if (unit === 'aiu' && sourceOf(s.id) === 'copilot') return { value: (s.rate(now) * 60_000) / 1e9, estimated: false }
  if (unit === 'tokens') return { value: tokensPerMin(s, now), estimated: false }
  const a = sessionAmount(s, unit, p, mode)
  if (a.value == null) return { value: null, estimated: a.estimated }
  // une session sans aucun usage ne rend pas le rythme partiel
  if (a.value === 0) return { value: 0, estimated: a.estimated }
  const tok = accTokens(s.cost)
  if (tok === 0) return { value: null, estimated: true }
  return { value: (a.value / tok) * tokensPerMin(s, now), estimated: true }
}

export interface CostTotals {
  total: Total
  ratePerMin: Total
  /** montant attendu à la fin estimée des sessions en cours ; null si aucune session n'a d'ETA */
  projected: Total | null
  premium: number
}

function sum(items: { name: string; a: Amount }[]): Total {
  let value = 0
  let estimated = false
  const excluded: string[] = []
  for (const { name, a } of items) {
    if (a.estimated) estimated = true
    if (a.value == null) excluded.push(name)
    else value += a.value
  }
  return { value, estimated: estimated || excluded.length > 0, excluded }
}

export function costTotals(sessions: SessionState[], unit: Unit, p: Pricing, mode: ClaudeMode, now: number): CostTotals {
  const rows = sessions.map((s) => ({ s, amount: sessionAmount(s, unit, p, mode), rate: sessionRate(s, unit, p, mode, now) }))
  const total = sum(rows.map((r) => ({ name: r.s.name, a: r.amount })))
  const ratePerMin = sum(rows.map((r) => ({ name: r.s.name, a: r.rate })))
  let extra = 0
  let hasEta = false
  const missing = new Set(total.excluded)
  for (const { s, rate } of rows) {
    const pr = s.progress
    if (!pr || pr.state === 'done' || pr.etaMs == null) continue
    hasEta = true
    if (rate.value == null) missing.add(s.name)
    else extra += (rate.value * pr.etaMs) / 60_000
  }
  const projected = hasEta ? { value: total.value + extra, estimated: true, excluded: [...missing] } : null
  return { total, ratePerMin, projected, premium: sessions.reduce((n, s) => n + s.premiumTotal, 0) }
}

/** `—` sans valeur ; `≈` devant une valeur estimée ou convertie. */
export function formatAmount(a: { value: number | null; estimated: boolean }, unit: Unit): string {
  if (a.value == null || !Number.isFinite(a.value)) return '—'
  const txt = unit === 'tokens' ? fmt(a.value) : unit === 'usd' ? '$' + a.value.toFixed(2) : a.value.toFixed(2)
  return (a.estimated ? '≈' : '') + txt
}

export function unitLabel(unit: Unit): string {
  return unit === 'tokens' ? 'TOKENS' : unit === 'aiu' ? 'AIU' : '$'
}
