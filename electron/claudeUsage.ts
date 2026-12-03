import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import type { AppConfig, ClaudeUsageView, UsageWindow } from '../shared/types'

/**
 * Mode de facturation de Claude Code et utilisation de l'abonnement (fenêtres de 5 h et de 7 jours).
 *
 * Garde-fous :
 * - le jeton OAuth (`claudeAiOauth.accessToken` de `.credentials.json`) n'est lu qu'ici, à chaque appel, dans une variable
 *   locale ; il n'est jamais conservé sur l'instance, écrit, renvoyé ni inclus dans un message d'erreur, et jamais renouvelé ;
 * - au plus un appel en ligne par minute pour toute la machine : le fichier d'état partagé `<stateDir>/claude-usage.json`
 *   porte la réservation, le dernier relevé et l'attente après un 429, communs à Electron et à la TUI ;
 * - un format inattendu masque la jauge (repli sur le cache de Claude Code), sans exception.
 */

/** Adresse lue dans le binaire de Claude Code (`${BASE_API_URL}/api/oauth/usage`, bêta `oauth-2025-04-20`). */
export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const BETA = 'oauth-2025-04-20'
const STATE_FILE = 'claude-usage.json'
const MIN_INTERVAL = 60_000
const MAX_BACKOFF = 30 * 60_000
const TIMEOUT = 10_000

type Override = 'auto' | 'api' | 'subscription'
type Usage = Pick<ClaudeUsageView, 'five' | 'seven' | 'extra'>

export interface UsageDeps {
  now(): number
  fetch: typeof fetch
  readFile(p: string): Promise<string>
  stat(p: string): Promise<{ mtimeMs: number }>
  writeFile(p: string, s: string): Promise<void>
  rename(a: string, b: string): Promise<void>
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const filled = (v: unknown): boolean => typeof v === 'string' && v.trim() !== ''
/** Code de devise ISO 4217 (trois majuscules) : rien d'autre n'atteint l'affichage (ni séquence de contrôle). */
const currencyCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{3}$/.test(v)

export type ClaudeConfig = NonNullable<AppConfig['claude']>
type UsageOptions = { online: boolean; override: Override; wanted: boolean }

/** Réglage Claude Code reçu du renderer : valeurs inconnues → défauts (suivi actif, mode auto, appel en ligne autorisé). */
export function claudeConfig(v: unknown): ClaudeConfig {
  const o = isObj(v) ? v : {}
  const mode = o.mode === 'api' || o.mode === 'subscription' ? o.mode : 'auto'
  return { enabled: o.enabled !== false, mode, online: o.online !== false }
}

/**
 * Options d'un relevé ; `null` (aucun relevé) tant que la première configuration n'est pas reçue — un utilisateur qui a
 * coupé l'accès en ligne ne subit donc aucun appel au démarrage — ou quand le suivi Claude Code est coupé.
 */
export function usageOptions(cfg: ClaudeConfig | null, wanted: boolean): UsageOptions | null {
  if (!cfg || !cfg.enabled) return null
  return { online: cfg.online, override: cfg.mode, wanted }
}

export function detectClaudeMode(o: {
  env: NodeJS.ProcessEnv
  claudeJson: unknown
  claudeSettings: unknown
  override: Override
}): ClaudeUsageView['mode'] {
  if (o.override !== 'auto') return o.override
  if (filled(o.env.ANTHROPIC_API_KEY)) return 'api'
  if (isObj(o.claudeSettings) && filled(o.claudeSettings.apiKeyHelper)) return 'api'
  const account = isObj(o.claudeJson) ? o.claudeJson.oauthAccount : undefined
  if (isObj(account) && account.billingType != null && account.billingType !== '') return 'subscription'
  return 'unknown'
}

function apiWindow(w: unknown): UsageWindow | null {
  if (!isObj(w) || !num(w.utilization)) return null
  const t = typeof w.resets_at === 'string' ? Date.parse(w.resets_at) : NaN
  return { pct: Math.min(100, Math.max(0, w.utilization)), resetsAt: Number.isNaN(t) ? null : t }
}

/** `used_credits` et `monthly_limit` sont des centimes. */
function apiExtra(e: unknown): Usage['extra'] {
  if (!isObj(e) || e.is_enabled !== true) return null
  // devise absente : USD ; présente mais hors code ISO : ligne d'usage supplémentaire masquée
  if (filled(e.currency) && !currencyCode(e.currency)) return null
  return {
    used: num(e.used_credits) ? e.used_credits / 100 : 0,
    limit: num(e.monthly_limit) ? e.monthly_limit / 100 : null,
    currency: currencyCode(e.currency) ? e.currency : 'USD'
  }
}

export function parseUtilization(u: unknown): Usage | null {
  if (!isObj(u)) return null
  const five = apiWindow(u.five_hour)
  const seven = apiWindow(u.seven_day)
  if (!five && !seven) return null
  return { five, seven, extra: apiExtra(u.extra_usage) }
}

export function readCachedUsage(claudeJson: unknown): { view: Usage; fetchedAt: number } | null {
  const c = isObj(claudeJson) ? claudeJson.cachedUsageUtilization : undefined
  if (!isObj(c) || !num(c.fetchedAtMs)) return null
  const view = parseUtilization(c.utilization)
  return view ? { view, fetchedAt: c.fetchedAtMs } : null
}

/** Contenu du fichier d'état partagé. Ne contient jamais le jeton. */
interface UsageState {
  fetchedAt?: number
  view?: Usage
  backoffMs?: number
  backoffUntil?: number
  authFailedMtime?: number
  claimedAt?: number
  claimId?: string
  /** dernier message d'erreur nettoyé, montré par tous les clients tant que l'attente dure */
  error?: string
}

function stateWindow(w: unknown): UsageWindow | null {
  return isObj(w) && num(w.pct) ? { pct: w.pct, resetsAt: num(w.resetsAt) ? w.resetsAt : null } : null
}

function stateView(v: unknown): Usage | undefined {
  if (!isObj(v)) return undefined
  const five = stateWindow(v.five)
  const seven = stateWindow(v.seven)
  if (!five && !seven) return undefined
  const e = v.extra
  const extra = isObj(e) && num(e.used) && currencyCode(e.currency)
    ? { used: e.used, limit: num(e.limit) ? e.limit : null, currency: e.currency }
    : null
  return { five, seven, extra }
}

function parseState(raw: unknown): UsageState {
  if (!isObj(raw)) return {}
  const s: UsageState = {}
  for (const k of ['fetchedAt', 'backoffMs', 'backoffUntil', 'authFailedMtime', 'claimedAt'] as const) if (num(raw[k])) s[k] = raw[k] as number
  if (typeof raw.claimId === 'string') s.claimId = raw.claimId
  if (typeof raw.error === 'string') s.error = raw.error
  const view = stateView(raw.view)
  if (view) s.view = view
  return s
}

/** `Retry-After` en secondes ou en date HTTP ; 0 si absent ou illisible. */
function retryAfterMs(res: Response, now: number): number {
  const h = res.headers.get('retry-after')
  if (h == null || h.trim() === '') return 0
  const s = Number(h)
  if (Number.isFinite(s)) return Math.max(0, s * 1000)
  const d = Date.parse(h)
  return Number.isNaN(d) ? 0 : Math.max(0, d - now)
}

const defaultDeps: UsageDeps = {
  now: () => Date.now(),
  fetch: (input, init) => globalThis.fetch(input, init),
  readFile: (p) => fs.readFile(p, 'utf8'),
  stat: (p) => fs.stat(p),
  writeFile: async (p, s) => {
    await fs.mkdir(dirname(p), { recursive: true })
    await fs.writeFile(p, s, 'utf8')
  },
  rename: (a, b) => fs.rename(a, b)
}

const EMPTY: Usage = { five: null, seven: null, extra: null }

export class ClaudeUsageClient {
  private readonly deps: UsageDeps
  private readonly env: NodeJS.ProcessEnv
  private readonly claudeJson: string
  private readonly settingsFile: string
  private readonly credsFile: string
  private readonly stateFile: string
  private opts: { online: boolean; override: Override; wanted: boolean } = { online: false, override: 'auto', wanted: false }

  constructor(o: { claudeDir: string; claudeJson: string; stateDir: string; env?: NodeJS.ProcessEnv; deps?: Partial<UsageDeps> }) {
    this.deps = { ...defaultDeps, ...o.deps }
    this.env = o.env ?? process.env
    this.claudeJson = o.claudeJson
    this.settingsFile = join(o.claudeDir, 'settings.json')
    this.credsFile = join(o.claudeDir, '.credentials.json')
    this.stateFile = join(o.stateDir, STATE_FILE)
  }

  setOptions(o: { online: boolean; override: Override; wanted: boolean }): void {
    this.opts = { online: o.online, override: o.override, wanted: o.wanted }
  }

  /** Au plus un appel réseau par invocation ; ne lève jamais d'exception. */
  async tick(): Promise<ClaudeUsageView> {
    try {
      return await this.run()
    } catch {
      return { mode: 'unknown', ...EMPTY, fetchedAt: null, source: null }
    }
  }

  private async run(): Promise<ClaudeUsageView> {
    const now = this.deps.now()
    const claudeJson = await this.readJson(this.claudeJson)
    const claudeSettings = await this.readJson(this.settingsFile)
    const mode = detectClaudeMode({ env: this.env, claudeJson, claudeSettings, override: this.opts.override })
    const cache = readCachedUsage(claudeJson)

    // Dernier relevé en ligne s'il est plus récent que le cache de Claude Code, sinon le cache.
    const view = (s: UsageState, error?: string): ClaudeUsageView => {
      const online = s.view && s.fetchedAt != null && (!cache || s.fetchedAt > cache.fetchedAt)
      const base: ClaudeUsageView = online
        ? { mode, ...s.view!, fetchedAt: s.fetchedAt!, source: 'online' }
        : cache
          ? { mode, ...cache.view, fetchedAt: cache.fetchedAt, source: 'cache' }
          : { mode, ...EMPTY, fetchedAt: null, source: null }
      return error ? { ...base, error } : base
    }

    let state = parseState(await this.readJson(this.stateFile))
    if (!this.opts.online || !this.opts.wanted || mode === 'api') return view(state)

    const credMtime = await this.deps.stat(this.credsFile).then((s) => s.mtimeMs, () => 0)
    const recent = (t: number | undefined): boolean => t != null && t <= now && now - t < MIN_INTERVAL
    const waiting = state.backoffUntil != null && state.backoffUntil > now && state.backoffUntil - now <= MAX_BACKOFF
    if (recent(state.fetchedAt) || recent(state.claimedAt) || waiting || state.authFailedMtime === credMtime) {
      return view(state, state.error)
    }

    // Réservation : écriture atomique puis relecture ; un autre client qui a écrit entre-temps garde l'appel.
    const claimId = randomUUID()
    const claimed: UsageState = { ...state, claimedAt: now, claimId }
    if (!(await this.save(claimed))) return view(state, state.error)
    const reread = parseState(await this.readJson(this.stateFile))
    if (reread.claimId !== claimId) return view(reread, reread.error)
    state = claimed

    const finish = async (patch: Partial<UsageState>): Promise<ClaudeUsageView> => {
      state = { ...state, ...patch }
      await this.save(state)
      return view(state, state.error)
    }

    const usage = await this.fetchUsage(now)
    // Pas de jeton lisible (fichier absent : trousseau macOS) → repli silencieux sur le cache, sans message ; jeton
    // expiré → « jeton expiré ». Dans les deux cas, plus d'appel tant que `.credentials.json` ne change pas.
    if (usage.kind === 'noToken') return finish({ authFailedMtime: credMtime, error: undefined })
    if (usage.kind === 'expired') return finish({ authFailedMtime: credMtime, error: 'jeton expiré' })
    if (usage.kind === 'network') return finish({ error: 'réseau' })
    if (usage.kind === 'status') {
      if (usage.status === 401 || usage.status === 403) return finish({ authFailedMtime: credMtime, error: 'jeton refusé' })
      if (usage.status === 429) {
        const backoffMs = Math.min(MAX_BACKOFF, Math.max(MIN_INTERVAL, 2 * (state.backoffMs ?? 0), usage.retryAfterMs))
        return finish({ backoffMs, backoffUntil: now + backoffMs, error: 'HTTP 429' })
      }
      return finish({ error: `HTTP ${usage.status}` })
    }
    const ok: Partial<UsageState> = { backoffMs: 0, backoffUntil: undefined, authFailedMtime: undefined, error: undefined }
    // Format inattendu : la jauge se masque (repli sur le cache), sans message d'erreur.
    return finish(usage.view ? { ...ok, fetchedAt: now, view: usage.view } : ok)
  }

  /**
   * Lit le jeton puis appelle le point d'accès. Le jeton reste dans cette fonction ; le résultat n'en contient rien
   * (ni en-tête, ni corps de réponse d'erreur, ni message d'exception).
   */
  private async fetchUsage(now: number): Promise<
    | { kind: 'noToken' }
    | { kind: 'expired' }
    | { kind: 'network' }
    | { kind: 'status'; status: number; retryAfterMs: number }
    | { kind: 'ok'; view: Usage | null }
  > {
    const creds = await this.readJson(this.credsFile)
    const oauth = isObj(creds) ? creds.claudeAiOauth : undefined
    const token = isObj(oauth) && filled(oauth.accessToken) ? (oauth.accessToken as string) : null
    const expired = isObj(oauth) && num(oauth.expiresAt) && oauth.expiresAt <= now
    if (token == null) return { kind: 'noToken' }
    if (expired) return { kind: 'expired' }
    let res: Response
    try {
      // `redirect: 'error'` : l'en-tête Authorization ne suit jamais une redirection (TypeError → « réseau »)
      res = await this.deps.fetch(USAGE_URL, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': BETA, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT)
      })
    } catch {
      return { kind: 'network' }
    }
    if (res.status !== 200) {
      res.body?.cancel().catch(() => undefined)
      return { kind: 'status', status: res.status, retryAfterMs: retryAfterMs(res, now) }
    }
    let text: string
    try {
      text = await res.text()
    } catch {
      return { kind: 'network' }
    }
    try {
      return { kind: 'ok', view: parseUtilization(JSON.parse(text)) }
    } catch {
      return { kind: 'ok', view: null }
    }
  }

  private async readJson(file: string): Promise<unknown> {
    try {
      return JSON.parse(await this.deps.readFile(file))
    } catch {
      return undefined
    }
  }

  /** Écriture atomique du fichier d'état (fichier temporaire puis `rename`) ; `false` en cas d'échec. */
  private async save(s: UsageState): Promise<boolean> {
    const tmp = `${this.stateFile}.${randomUUID()}.tmp`
    try {
      await this.deps.writeFile(tmp, JSON.stringify(s, null, 2))
      await this.deps.rename(tmp, this.stateFile)
      return true
    } catch {
      return false
    }
  }
}
