import { randomBytes } from 'node:crypto'
import type { StopReport } from '../shared/types'
import { descendants, protectedPids, type Proc } from './processes'

export type { StopReport } from '../shared/types'

// Arrêt de la liste confirmée, et seulement d'elle : jetons à usage unique, nouveau relevé juste avant l'arrêt, rien
// n'est arrêté si un processus a changé. Jamais de signal à un groupe (PID négatif), jamais `taskkill /T`.

/** Ce qu'un jeton désigne : la racine confirmée, ses descendants (hors exclusions) et l'agent vérifié. */
export interface Planned {
  root: Proc
  descendants: Proc[]
  agent: Proc
}

export const TOKEN_TTL_MS = 60_000
/** Attente entre SIGTERM et SIGKILL (macOS, Linux). */
const TERM_GRACE_MS = 3000
/** Tolérance entre l'horloge locale et l'heure de création relevée (précision du relevé). */
const KILL_SLACK_MS = 1000

/** Jetons opaques, chacun lié à un plan ; usage unique, valables `TOKEN_TTL_MS`. Gardés en mémoire seulement. */
export class TokenBook {
  private readonly book = new Map<string, { plan: Planned; at: number }>()

  constructor(private readonly clock: () => number = Date.now) {}

  issue(p: Planned): string {
    this.prune()
    const token = randomBytes(16).toString('hex')
    this.book.set(token, { plan: p, at: this.clock() })
    return token
  }

  /** Retire le jeton à la première lecture ; `null` s'il est inconnu, n'est pas une chaîne ou a expiré. */
  take(token: unknown): Planned | null {
    if (typeof token !== 'string') return null
    const e = this.book.get(token)
    if (!e) return null
    this.book.delete(token)
    return this.clock() - e.at > TOKEN_TTL_MS ? null : e.plan
  }

  private prune(): void {
    const now = this.clock()
    for (const [t, e] of this.book) if (now - e.at > TOKEN_TTL_MS) this.book.delete(t)
  }
}

/** Même processus : même PID, même heure de création, même ligne de commande. */
export function sameProc(a: Proc, b: Proc | undefined): boolean {
  return b !== undefined && a.pid === b.pid && a.created === b.created && a.cmd === b.cmd
}

export interface StopDeps {
  list(): Promise<Proc[]>
  kill(pid: number, signal?: NodeJS.Signals): void
  platform: NodeJS.Platform
  sleep(ms: number): Promise<void>
  self: number
  /** heure courante (ms epoch) : date de chaque arrêt, pour la seconde passe Windows */
  clock(): number
}

type Failure = StopReport['failures'][number]

const NOTHING = (): StopReport => ({ stopped: 0, changed: true, failures: [] })

/** Un PID qu'on peut viser seul : entier strictement positif (jamais un groupe, jamais 0). */
const validPid = (pid: number): boolean => Number.isSafeInteger(pid) && pid > 0

function reasonOf(err: unknown): Failure['reason'] {
  return (err as { code?: unknown } | null)?.code === 'ESRCH' ? 'déjà terminé' : 'accès refusé'
}

/**
 * Revérifie chaque plan sur un nouveau relevé, puis arrête la liste : racine d'abord, puis ses descendants. Si l'agent
 * ou une racine a changé, si une racine ne descend plus de l'agent ou est protégée, ou si un descendant prévu encore
 * présent a changé d'identité : rien n'est arrêté (`changed: true`).
 */
export async function stopPlanned(items: readonly Planned[], deps: StopDeps): Promise<StopReport> {
  const fresh = await deps.list()
  const byPid = new Map(fresh.map((p) => [p.pid, p]))
  // Sans neural-grid dans le relevé, ses ancêtres ne sont pas connus : sa protection n'est pas garantie
  if (!byPid.has(deps.self)) return NOTHING()
  const shielded = protectedPids(fresh, deps.self)

  const order: Proc[] = []
  const queued = new Set<number>()
  const push = (p: Proc) => {
    if (queued.has(p.pid) || shielded.has(p.pid) || !validPid(p.pid)) return
    queued.add(p.pid)
    order.push(p)
  }
  for (const it of items) {
    if (!sameProc(it.agent, byPid.get(it.agent.pid)) || !sameProc(it.root, byPid.get(it.root.pid))) return NOTHING()
    if (shielded.has(it.root.pid) || !validPid(it.root.pid)) return NOTHING()
    const isAgent = it.root.pid === it.agent.pid
    if (!isAgent && !descendants(fresh, it.agent.pid).some((p) => p.pid === it.root.pid)) return NOTHING()
    for (const d of it.descendants) {
      const now = byPid.get(d.pid)
      if (now && !sameProc(d, now)) return NOTHING()
    }
  }
  for (const it of items) {
    push(it.root)
    for (const d of it.descendants) if (byPid.has(d.pid)) push(d)
  }

  const failures: Failure[] = []
  const done = new Set<number>()
  /** PID → heure de son arrêt réussi */
  const killedAt = new Map<number, number>()
  const hit = (pid: number, signal?: NodeJS.Signals): boolean => {
    try {
      if (signal) deps.kill(pid, signal)
      else deps.kill(pid)
      return true
    } catch (err) {
      failures.push({ pid, reason: reasonOf(err) })
      return false
    }
  }

  if (deps.platform === 'win32') {
    for (const p of order) {
      if (!hit(p.pid)) continue
      done.add(p.pid)
      killedAt.set(p.pid, deps.clock())
    }
    // Enfants créés pendant l'arrêt : parent arrêté (toujours le même, ou disparu), nés après lui et au plus tard à son
    // arrêt (un enfant né ensuite est celui d'un processus qui a repris le PID) ; une seule passe
    const after = await deps.list()
    const nowByPid = new Map(after.map((p) => [p.pid, p]))
    const planned = new Map(order.map((p) => [p.pid, p]))
    // Défense en profondeur : si neural-grid est dans le second relevé, son arbre de ce relevé est aussi protégé
    const shieldedAfter = nowByPid.has(deps.self) ? protectedPids(after, deps.self) : new Set<number>()
    for (const c of after) {
      const parent = planned.get(c.ppid)
      const parentKilled = parent ? killedAt.get(parent.pid) : undefined
      if (!parent || parentKilled === undefined || queued.has(c.pid) || !validPid(c.pid)) continue
      if (shielded.has(c.pid) || shieldedAfter.has(c.pid)) continue
      const parentNow = nowByPid.get(parent.pid)
      if (parentNow && !sameProc(parent, parentNow)) continue // PID du parent repris par un autre processus
      if (c.created <= 0 || c.created < parent.created || c.created > parentKilled + KILL_SLACK_MS) continue
      queued.add(c.pid)
      if (hit(c.pid)) done.add(c.pid)
    }
  } else {
    const termed = order.filter((p) => hit(p.pid, 'SIGTERM'))
    await deps.sleep(TERM_GRACE_MS)
    const after = new Map((await deps.list()).map((p) => [p.pid, p]))
    for (const p of termed) {
      if (!sameProc(p, after.get(p.pid))) {
        done.add(p.pid)
        continue
      }
      try {
        deps.kill(p.pid, 'SIGKILL')
        done.add(p.pid)
      } catch (err) {
        // Terminé entre le relevé et SIGKILL : c'est bien un arrêt
        if (reasonOf(err) === 'déjà terminé') done.add(p.pid)
        else failures.push({ pid: p.pid, reason: 'accès refusé' })
      }
    }
  }
  return { stopped: done.size, changed: false, failures }
}
