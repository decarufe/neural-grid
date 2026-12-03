import { hostname } from 'node:os'
import type { CandidateView, CandidatesResult, StopReport, StopTarget } from '../shared/types'
import { claudeAgentClaims, copilotAgentClaims, verifyAgent, type AgentClaim } from './agentPid'
import { allDescendants, matchCommand, type Candidate } from './procMatch'
import { defaultExec, descendants, listProcesses, protectedPids, type Proc } from './processes'
import { stopPlanned, TokenBook, type Planned, type StopDeps } from './procStop'

export type { CandidateView, CandidatesResult, StopTarget } from '../shared/types'

// Orchestration de l'arrêt : un relevé à l'ouverture (candidats, chacun avec un jeton), un autre juste avant l'arrêt
// (dans stopPlanned). Le texte d'une commande ne sert qu'à la correspondance : jamais gardé ni journalisé.

export interface AgentSession {
  source: 'copilot' | 'claude' | 'vscode' | 'demo'
  /** dossier de la session (Copilot CLI : verrous `inuse.<pid>.lock`) */
  dir: string
  /** identifiant de la session, sans préfixe de source */
  uuid: string
  running: { callId: string; agentId?: string; since: number; label: string }[]
}

export interface ProcessDeps extends StopDeps {
  session(sessionId: string): AgentSession | null
  /** texte complet de la commande (ligne de début seulement), `null` si indisponible ou si `commands.details` est faux */
  commandText(sessionId: string, callId: string): Promise<string | null>
  claudeDir: string | null
  /** `<plateforme>:<hôte>` de cette machine */
  local: string
  clock(): number
  stopEnabled(): boolean
}

const NOT_FOUND = { ok: false, reason: 'agent introuvable ou non vérifiable' } as const
const NOTHING = (): StopReport => ({ stopped: 0, changed: true, failures: [] })

export class ProcessControl {
  private readonly tokens: TokenBook

  constructor(private readonly deps: ProcessDeps) {
    this.tokens = new TokenBook(() => deps.clock())
  }

  async candidates(sessionId: string, target: StopTarget, all = false): Promise<CandidatesResult> {
    const d = this.deps
    if (!d.stopEnabled()) return { ok: false, reason: 'désactivé' }
    const s = d.session(sessionId)
    if (!s) return NOT_FOUND
    if (s.source === 'vscode' || s.source === 'demo') return { ok: false, reason: 'non pris en charge' }
    // Commande de fond ou déjà finie : elle n'est plus « en cours » ; l'agent entier et « tout voir » restent les recours
    const command = target.kind === 'command' ? s.running.find((r) => r.callId === target.callId) : undefined
    if (!all && target.kind === 'command' && !command) return { ok: false, reason: 'commande terminée' }

    const claims = await this.claims(s)
    if (!claims.length) return NOT_FOUND
    const procs = await d.list()
    // Sans neural-grid dans le relevé, ses ancêtres ne sont pas connus : sa protection n'est pas garantie
    if (!procs.some((p) => p.pid === d.self)) return NOT_FOUND
    let agent: Proc | undefined
    for (const claim of claims) {
      const v = verifyAgent(procs, claim, d.local)
      if (v.ok) {
        agent = v.proc
        break
      }
    }
    if (!agent) return NOT_FOUND
    const shielded = protectedPids(procs, d.self)

    const views: CandidateView[] = []
    if (all) {
      for (const c of allDescendants(procs, agent.pid, d.self)) views.push(this.view(procs, shielded, agent, c.proc, false))
    } else if (target.kind === 'agent') {
      if (shielded.has(agent.pid)) return { ok: false, reason: 'neural-grid dépend de cet agent' }
      views.push(this.view(procs, shielded, agent, agent, true, 'agent'))
    } else {
      const calls = command ? [command] : s.running.filter((r) => target.kind === 'subagent' && r.agentId === target.agentId)
      const merged = new Map<number, { c: Candidate; pre: boolean }>()
      for (const call of calls) {
        const text = (await d.commandText(sessionId, call.callId)) ?? call.label
        const m = matchCommand(procs, agent.pid, call.since, text, d.self)
        m.candidates.forEach((c, i) => {
          const pre = m.preselect && i === 0
          const prev = merged.get(c.proc.pid)
          if (prev) prev.pre ||= pre
          else merged.set(c.proc.pid, { c, pre })
        })
      }
      for (const { c, pre } of merged.values()) {
        views.push(this.view(procs, shielded, agent, c.proc, pre, c.shell ? 'shell' : undefined))
      }
    }
    return views.length ? { ok: true, candidates: views } : { ok: true, candidates: [], empty: true }
  }

  /** Arrête les plans des jetons valides ; jeton inconnu, réutilisé ou expiré : ignoré. */
  async stop(tokens: unknown[]): Promise<StopReport> {
    const plans = (Array.isArray(tokens) ? tokens : [])
      .map((t) => this.tokens.take(t))
      .filter((p): p is Planned => p !== null)
    if (!plans.length || !this.deps.stopEnabled()) return NOTHING()
    return stopPlanned(plans, this.deps)
  }

  private async claims(s: AgentSession): Promise<AgentClaim[]> {
    if (s.source === 'claude') return this.deps.claudeDir ? claudeAgentClaims(this.deps.claudeDir, s.uuid, this.deps.platform) : []
    return copilotAgentClaims(s.dir)
  }

  /** Vue d'un candidat et son jeton : le plan retient la racine, ses descendants hors exclusions et l'agent. */
  private view(
    procs: readonly Proc[],
    shielded: Set<number>,
    agent: Proc,
    root: Proc,
    preselected: boolean,
    warning?: 'shell' | 'agent'
  ): CandidateView {
    const kids = descendants(procs, root.pid).filter((p) => !shielded.has(p.pid))
    return {
      token: this.tokens.issue({ root, descendants: kids, agent }),
      pid: root.pid,
      name: root.name,
      cmd: root.cmd,
      ageMs: Math.max(0, this.deps.clock() - root.created),
      descendants: kids.length,
      preselected,
      ...(warning ? { warning } : {}),
    }
  }
}

/**
 * Dépendances système de production (jamais utilisées par les tests sans être remplacées) : relevé réel, arrêt réel.
 * Windows : `process.kill(pid)` termine le processus ; ailleurs, `process.kill(pid, signal)`. Jamais un PID négatif ni
 * nul (signal à un groupe), jamais `taskkill /T`.
 */
export function systemDeps(
  platform: NodeJS.Platform = process.platform
): Pick<ProcessDeps, 'list' | 'kill' | 'platform' | 'sleep' | 'self' | 'local' | 'clock'> {
  return {
    list: () => listProcesses({ platform, exec: defaultExec }),
    kill: (pid, signal) => {
      if (!Number.isSafeInteger(pid) || pid <= 0) return
      if (platform === 'win32') process.kill(pid)
      else process.kill(pid, signal)
    },
    platform,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    self: process.pid,
    local: `${platform}:${hostname()}`,
    clock: Date.now,
  }
}

const MAX_ID = 200
const MAX_TOKENS = 50
const TOKEN = /^[0-9a-f]{32}$/

const isId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= MAX_ID
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** Entrée de `neural:process-candidates` : identifiants bornés et cible connue, recopiés dans un nouvel objet ; sinon `null`. */
export function parseCandidatesArgs(v: unknown): { sessionId: string; target: StopTarget; all: boolean } | null {
  const o = obj(v)
  const t = obj(o?.target)
  if (!o || !t || !isId(o.sessionId)) return null
  if (o.all !== undefined && typeof o.all !== 'boolean') return null
  let target: StopTarget
  if (t.kind === 'agent') target = { kind: 'agent' }
  else if (t.kind === 'command' && isId(t.callId)) target = { kind: 'command', callId: t.callId }
  else if (t.kind === 'subagent' && isId(t.agentId)) target = { kind: 'subagent', agentId: t.agentId }
  else return null
  return { sessionId: o.sessionId, target, all: o.all === true }
}

/**
 * Handler de `neural:process-stop` sans Electron : entrée validée, puis rien n'est arrêté en démo (un jeton émis en live
 * puis confirmé après le passage en démo ne vaut plus) ; sinon `stop` avec les seuls jetons validés.
 */
export async function guardedStop(
  args: unknown,
  demo: boolean,
  stop: (tokens: string[]) => Promise<StopReport>
): Promise<StopReport> {
  const tokens = parseStopArgs(args)
  if (!tokens || demo) return NOTHING()
  return stop(tokens)
}

/** Entrée de `neural:process-stop` : au plus 50 jetons de 32 caractères hexadécimaux ; sinon `null`. */
export function parseStopArgs(v: unknown): string[] | null {
  const tokens = obj(v)?.tokens
  if (!Array.isArray(tokens) || tokens.length > MAX_TOKENS) return null
  if (!tokens.every((t) => typeof t === 'string' && TOKEN.test(t))) return null
  return [...tokens] as string[]
}
