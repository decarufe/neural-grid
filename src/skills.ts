// Lignes du tableau des skills (TUI et dashboard) : usage, tokens, coût en $ et exécutions par skill. Pur : ni DOM ni Node.
import { fmt, fmtDur } from '../shared/format'
import type { Pricing } from '../shared/pricing'
import { sourceOf } from '../shared/types'
import { accAmount, type Amount, type ClaudeMode } from './cost'
import { aggregateSkills, tokensPerExecMin } from './derive'
import type { ExecFamily, SessionState } from './state'

export interface SkillRowVM {
  name: string
  user: number
  agent: number
  read: number
  /** tokens d'entrée + sortie attribués */
  tokens: number
  /** coût en $, toujours affiché `≈` ; `value: null` si aucune part ne se convertit */
  usd: Amount
  execCount: number
  execMs: number
  /** tokens par minute d'exécution, `null` sans exécution */
  perExecMin: number | null
  /** vrai dès qu'une part vient d'une fenêtre Copilot (attribution non exacte) */
  estimated: boolean
  source?: string
  /** sessions où le skill apparaît */
  sessions: number
  /** familles des exécutions ; absent ou plusieurs → libellé `exéc.` */
  execFamilies?: ExecFamily[]
}

/** $ d'un skill : somme des parts convertibles de chaque session ; `null` si aucune ne se convertit. */
function skillUsd(sessions: SessionState[], name: string, p: Pricing, mode: ClaudeMode): Amount {
  let value: number | null = null
  for (const s of sessions) {
    const k = s.skills.get(name)
    if (!k) continue
    const a = accAmount(k.cost, sourceOf(s.id), 'usd', p, mode)
    if (a.value != null) value = (value ?? 0) + a.value
  }
  return { value, estimated: true }
}

/** Une ligne par skill, triée par usage, `(aucun skill)` en dernier. */
export function skillRows(sessions: SessionState[], p: Pricing, mode: ClaudeMode): SkillRowVM[] {
  return aggregateSkills(sessions).map((k) => ({
    name: k.name,
    user: k.user,
    agent: k.agent,
    read: k.read,
    tokens: k.tokens,
    usd: skillUsd(sessions, k.name, p, mode),
    execCount: k.execCount,
    execMs: k.execMs,
    perExecMin: tokensPerExecMin(k),
    estimated: k.estimated,
    ...(k.source ? { source: k.source } : {}),
    sessions: k.sessions.size,
    execFamilies: [...k.execFamilies]
  }))
}

const FAMILY_LABEL: Record<ExecFamily, string> = { build: 'compil.', test: 'tests', script: 'scripts' }

/** Colonne EXÉCUTION : `tests ×9  14m 20s`, `exéc. ×n` quand les familles sont mêlées, `—` sans exécution. */
export function execText(k: Pick<SkillRowVM, 'execCount' | 'execMs' | 'execFamilies'>): string {
  if (!k.execCount) return '—'
  const f = k.execFamilies?.length === 1 ? FAMILY_LABEL[k.execFamilies[0]] : 'exéc.'
  return `${f} ×${k.execCount}  ${fmtDur(k.execMs)}`
}

/** Colonne TOKENS/MIN D'EXÉC. : `84k`, `2.0k`, `1.2M` ; `—` sans exécution. */
export function perExecText(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const n = Math.round(v)
  return fmt(n, n >= 10_000 && n < 1e6 ? 0 : 1)
}

/** Colonne TOKENS : `≈` devant quand une part est estimée, `—` à zéro. */
export function skillTokensText(k: Pick<SkillRowVM, 'tokens' | 'estimated'>): string {
  return k.tokens ? (k.estimated ? '≈' : '') + fmt(k.tokens) : '—'
}

/** Colonne ≈$ (le `≈` est dans l'en-tête) : `3.10`, `—` sans tarif. */
export function skillUsdText(a: Amount): string {
  return a.value == null || !Number.isFinite(a.value) ? '—' : a.value.toFixed(2)
}
