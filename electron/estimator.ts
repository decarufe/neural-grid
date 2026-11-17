import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, resolve, sep } from 'node:path'
import type { PlanItem } from '../shared/types'
import type { ModelEstimate } from './mission'

/** Intervalle entre deux demandes d'estimation au modèle, pour une même session. */
export const ESTIMATE_INTERVAL_MS = 10 * 60_000
/** Une mission plus jeune que ça n'a rien à estimer. */
export const ESTIMATE_MIN_AGE_MS = 60_000
export const ESTIMATE_MODEL = process.env.NEURAL_ESTIMATE_MODEL || 'claude-haiku-4.5'

// ---------- invite et réponse ----------

export interface PromptInput {
  /** texte de l'objectif fourni par l'utilisateur (tronqué) */
  objective: string
  elapsedMs: number
  turns: number
  tokens: number
  /** crédits consommés (AIU) */
  credits: number
  tools: number
  recentTools: number
  edits: number
  runs: number
  runFails: number
  plan: PlanItem[]
  previous: ModelEstimate | null
  now: number
}

function fmtMin(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

/**
 * Invite d'estimation. Elle contient l'objectif, des compteurs et les cases du plan ; jamais de contenu de fichier,
 * de commande ni de résultat d'outil. Le modèle ne dispose d'aucun outil utile pour y répondre.
 */
export function buildPrompt(i: PromptInput): string {
  const done = i.plan.filter((p) => p.done).length
  const plan = i.plan.length
    ? `- Plan checklist (${done}/${i.plan.length} done):\n` +
      i.plan.slice(0, 20).map((p) => `  [${p.done ? 'x' : ' '}] ${p.text.slice(0, 100)}`).join('\n')
    : '- No plan checklist available.'
  const prev = i.previous
    ? `- Your previous estimate (${fmtMin(i.now - i.previous.at)} ago): ${Math.round(i.previous.progress * 100)}% done, about ${fmtMin(i.previous.remainingMs)} remaining.`
    : '- No previous estimate.'
  return [
    'You estimate how far along a long-running autonomous coding session is. Do not use tools; answer only from the facts below.',
    '',
    `Objective given by the user (may be vague): """${(i.objective.replace(/"""/g, "'''").slice(0, 1200) || '(not available)')}"""`,
    '',
    'Facts:',
    `- Elapsed time: ${fmtMin(i.elapsedMs)}.`,
    `- Agent turns: ${i.turns}. Tool calls: ${i.tools} (${i.recentTools} in the last 10 minutes). File edits: ${i.edits}.`,
    `- Test/build runs: ${i.runs} (${i.runFails} failed).`,
    `- Tokens used: ${Math.round(i.tokens / 1000)}k. Credits used: ${i.credits.toFixed(1)} AIU.`,
    plan,
    prev,
    '',
    'Reply with ONLY one JSON object, no markdown, no explanation:',
    '{"progress": <integer 0-100>, "remainingMinutes": <integer >= 0>}',
    'Be realistic. Progress must not exceed 95 unless the objective is clearly achieved.'
  ].join('\n')
}

/** Extrait {progress, remainingMinutes} d'une réponse libre (accepte les blocs ```json et le texte autour). */
export function parseEstimateReply(text: string): { progress: number; remainingMs: number } | null {
  for (const m of text.matchAll(/\{[^{}]*\}/g)) {
    let j: any
    try {
      j = JSON.parse(m[0])
    } catch {
      continue
    }
    const p = Number(j?.progress)
    const r = Number(j?.remainingMinutes ?? j?.remaining_minutes)
    if (!Number.isFinite(p) || !Number.isFinite(r)) continue
    return {
      progress: Math.min(100, Math.max(0, p)) / 100,
      // plafonné à une semaine : au-delà, la réponse n'est pas crédible
      remainingMs: Math.min(7 * 24 * 60, Math.max(0, r)) * 60_000
    }
  }
  return null
}

// ---------- appel du CLI Copilot (sans shell) ----------

export interface CopilotCommand {
  file: string
  prefix: string[]
}

/**
 * Retrouve le CLI Copilot sans passer par un shell : l'invite contient du texte de session, elle ne doit jamais
 * être interprétée par cmd.exe. Sous Windows, on lance node.exe sur `npm-loader.js` à côté du shim `copilot.cmd`.
 */
export function resolveCopilot(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): CopilotCommand | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    if (platform === 'win32') {
      if (!existsSync(join(dir, 'copilot.cmd'))) continue
      const loader = join(dir, 'node_modules', '@github', 'copilot', 'npm-loader.js')
      if (!existsSync(loader)) continue
      const node = join(dir, 'node.exe')
      return { file: existsSync(node) ? node : 'node', prefix: [loader] }
    }
    const bin = join(dir, 'copilot')
    if (existsSync(bin)) return { file: bin, prefix: [] }
  }
  return null
}

export function copilotArgs(prompt: string, sessionId: string, model = ESTIMATE_MODEL): string[] {
  return [
    '-p', prompt,
    '-s',
    '--model', model,
    '--no-ask-user',
    '--no-auto-update',
    '--no-custom-instructions',
    '--disable-builtin-mcps',
    '--no-experimental',
    // Outils restreints : réduit l'invite système (≈ 3 k tokens au lieu de ≈ 27 k) et donc le coût de chaque estimation
    '--available-tools', 'view',
    '--max-ai-credits', '30',
    '--session-id', sessionId
  ]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Supprime le dossier de session créé par notre propre appel (identifiant tiré au hasard par nous), pour ne pas
 * encombrer la liste de sessions de Copilot. Ne touche jamais autre chose qu'un dossier `<uuid>` de session-state.
 */
export async function cleanupSession(copilotHome: string, sessionId: string): Promise<boolean> {
  if (!UUID.test(sessionId)) return false
  const root = resolve(copilotHome, 'session-state')
  const target = resolve(root, sessionId)
  if (!target.startsWith(root + sep)) return false
  try {
    await fs.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 500 })
    return true
  } catch {
    return false
  }
}

export type Runner = (prompt: string, sessionId: string) => Promise<string>

export function createCopilotRunner(cmd: CopilotCommand, copilotHome = process.env.COPILOT_HOME || join(homedir(), '.copilot')): Runner {
  return async (prompt, sessionId) => {
    const cwd = await fs.mkdtemp(join(tmpdir(), 'neuralgrid-est-'))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    try {
      return await new Promise<string>((res, rej) => {
        execFile(
          cmd.file,
          [...cmd.prefix, ...copilotArgs(prompt, sessionId)],
          { cwd, env, timeout: 240_000, maxBuffer: 1 << 20, windowsHide: true },
          (err, stdout) => (err ? rej(err) : res(String(stdout)))
        )
      })
    } finally {
      await fs.rm(cwd, { recursive: true, force: true }).catch(() => {})
      await cleanupSession(copilotHome, sessionId)
    }
  }
}

// ---------- planification ----------

interface State {
  est: ModelEstimate | null
  nextAt: number
  pending: boolean
  failures: number
}

export interface EstimatorOptions {
  enabled: boolean
  run: Runner
  intervalMs?: number
  now?: () => number
}

/** Interroge le modèle pour chaque session longue active, toutes les 10 minutes, un appel à la fois. */
export class ModelEstimator {
  private states = new Map<string, State>()
  private chain: Promise<void> = Promise.resolve()
  /** sessions créées par nos propres appels : à ne jamais afficher comme des sessions de l'utilisateur */
  readonly ignored = new Set<string>()
  private readonly interval: number
  private readonly now: () => number

  constructor(private opts: EstimatorOptions) {
    this.interval = opts.intervalMs ?? ESTIMATE_INTERVAL_MS
    this.now = opts.now ?? Date.now
  }

  private userEnabled = true

  /** Actif si le CLI est disponible ET si l'utilisateur l'autorise (réglage). */
  get enabled(): boolean {
    return this.opts.enabled && this.userEnabled
  }

  setUserEnabled(on: boolean): void {
    this.userEnabled = on
  }

  /** État courant d'une session : dernière estimation, prochaine demande prévue, demande en cours. */
  get(id: string): { est: ModelEstimate | null; nextAt: number | null; pending: boolean } {
    const s = this.states.get(id)
    if (!s) return { est: null, nextAt: null, pending: false }
    return { est: s.est, nextAt: this.enabled ? s.nextAt : null, pending: s.pending }
  }

  /**
   * À appeler régulièrement. Lance une demande si la session est active et que l'échéance est atteinte.
   * `input()` n'est évalué qu'au moment de lancer : il construit l'invite (ou null s'il n'y a rien à estimer).
   */
  tick(id: string, active: boolean, input: () => string | null): void {
    if (!this.enabled) return
    const now = this.now()
    let s = this.states.get(id)
    if (!s) this.states.set(id, (s = { est: null, nextAt: now, pending: false, failures: 0 }))
    if (s.pending || !active || now < s.nextAt) return
    const prompt = input()
    if (!prompt) return
    s.pending = true
    const sessionId = randomUUID()
    this.ignored.add(sessionId)
    const st = s
    this.chain = this.chain.then(async () => {
      try {
        const parsed = parseEstimateReply(await this.opts.run(prompt, sessionId))
        if (!parsed) throw new Error('réponse illisible')
        st.est = { at: this.now(), progress: parsed.progress, remainingMs: parsed.remainingMs }
        st.failures = 0
        st.nextAt = this.now() + this.interval
      } catch {
        // Échec (réseau, quota, CLI absent…) : on conserve l'estimation précédente et on réessaie plus tard, de plus en plus espacé.
        st.failures++
        st.nextAt = this.now() + Math.min(this.interval, 60_000 * 2 ** (st.failures - 1))
      } finally {
        st.pending = false
      }
    })
  }

  /** Oublie une session (disparue de l'affichage). */
  forget(id: string): void {
    this.states.delete(id)
  }

  /** Attend la fin des demandes en cours (tests, arrêt). */
  idle(): Promise<void> {
    return this.chain
  }
}
