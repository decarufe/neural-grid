/** Tarifs partagés (processus principal Electron, renderer et TUI). Aucune dépendance Node. */

/** Dollars US par million de tokens. */
export interface ModelRate {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}

export interface Pricing {
  /** Prix d'un AIU Copilot en $ ; `null` tant qu'aucun prix public n'existe. */
  aiuUsd: number | null
  /** Prix d'une requête premium Copilot supplémentaire en $. */
  premiumUsd: number | null
  claude: Record<string, ModelRate>
}

const r = (input: number, output: number, cacheWrite5m: number, cacheWrite1h: number, cacheRead: number): ModelRate => ({
  input, output, cacheWrite5m, cacheWrite1h, cacheRead
})

/**
 * Sources :
 * - Claude : référence de l'API Claude (tableau « Current Models », mis en cache le 2026-11-03, avec
 *   `shared/model-migration.md` et `shared/prompt-caching.md`) ; écriture 5 min = 1,25 × entrée, 1 h = 2 × entrée,
 *   sauf mention contraire dans la référence. Haiku 5.5 : prompt ≤ 100 k tokens.
 * - Copilot : https://docs.github.com/en/copilot/concepts/billing/copilot-requests — « Purchase additional premium
 *   requests at $0.04/request » (vérifié le 2026-12-02).
 * - AIU : aucun prix public d'un AIU (ni d'un « AI credit ») n'apparaît sur cette page ; `aiuUsd` reste donc `null`
 *   (affiché `—`) jusqu'à ce qu'un prix officiel existe.
 */
export const DEFAULT_PRICING: Pricing = {
  aiuUsd: null,
  premiumUsd: 0.04,
  claude: {
    'claude-fable-5-2': r(8, 40, 10, 16, 0.2),
    'claude-fable-5-1': r(10, 50, 12.5, 20, 0.25),
    'claude-fable-5': r(10, 50, 12.5, 20, 1),
    'claude-opus-5-5': r(4, 20, 5, 8, 0.2),
    'claude-opus-5': r(5, 25, 6.25, 10, 0.5),
    'claude-opus-4-8': r(5, 25, 6.25, 10, 0.5),
    'claude-opus-4-7': r(5, 25, 6.25, 10, 0.5),
    'claude-opus-4-6': r(5, 25, 6.25, 10, 0.5),
    'claude-sonnet-5-5': r(2, 10, 2.5, 4, 0.1),
    'claude-sonnet-5': r(2, 10, 2.5, 4, 0.2),
    'claude-sonnet-4-6': r(3, 15, 3.75, 6, 0.3),
    'claude-haiku-5-5': r(0.1, 0.5, 0.125, 0.2, 0.01),
    'claude-haiku-4-5': r(1, 5, 1.25, 2, 0.1)
  }
}

/** Clé exacte, puis id nettoyé (suffixe `[…]` et date `-AAAAMMJJ` retirés), puis plus long préfixe de clé. */
export function rateFor(model: string, p: Pricing): ModelRate | null {
  if (Object.hasOwn(p.claude, model)) return p.claude[model]
  const id = model.replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '')
  if (Object.hasOwn(p.claude, id)) return p.claude[id]
  let best: string | null = null
  for (const key of Object.keys(p.claude)) {
    if (id.startsWith(key + '-') && (best === null || key.length > best.length)) best = key
  }
  return best === null ? null : p.claude[best]
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const RATE_KEYS: (keyof ModelRate)[] = ['input', 'output', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead']

/** Fusionne `raw` sur `DEFAULT_PRICING` ; toute valeur négative, non finie ou d'un autre type garde le défaut. */
export function normalizePricing(raw: unknown): Pricing {
  const src = isObj(raw) ? raw : {}
  const claude: Record<string, ModelRate> = { ...DEFAULT_PRICING.claude }
  const rawClaude = isObj(src.claude) ? src.claude : {}
  for (const [model, v] of Object.entries(rawClaude)) {
    if (!isObj(v)) continue
    const base = Object.hasOwn(claude, model) ? claude[model] : undefined
    const out = {} as ModelRate
    let complete = true
    for (const k of RATE_KEYS) {
      const n = num(v[k]) ?? base?.[k]
      if (n === undefined) complete = false
      else out[k] = n
    }
    if (complete) claude[model] = out
  }
  const scalar = (v: unknown, def: number | null): number | null => (v === null ? null : (num(v) ?? def))
  return {
    aiuUsd: scalar(src.aiuUsd, DEFAULT_PRICING.aiuUsd),
    premiumUsd: scalar(src.premiumUsd, DEFAULT_PRICING.premiumUsd),
    claude
  }
}
