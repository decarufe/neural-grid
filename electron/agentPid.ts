import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import type { Proc } from './processes'

// Agent vérifié : un PID lu dans un fichier d'état n'est jamais cru sur parole. On ne lit que les champs utiles de
// `sessions/<pid>.json` ; les `.key` ne sont jamais ouverts.

/** Ce qu'un fichier d'état affirme sur le processus de l'agent. */
export interface AgentClaim {
  pid: number
  /** Heure de création exacte (ms epoch), quand la plateforme la donne. */
  exact?: number
  /** Le processus ne peut pas avoir été créé après cette date (ms epoch). */
  notAfter?: number
  /** `<plateforme>:<hôte>` du processus déclaré. */
  domain?: string
}

const FILETIME_EPOCH_MS = 11_644_473_600_000
const EXACT_TOLERANCE_MS = 2000
const MAX_AGE_MS = 7 * 86_400_000

/** FILETIME (centaines de ns depuis 1601, en chiffres) → ms epoch ; autre chose → null. */
export function filetimeToMs(s: unknown): number | null {
  if (typeof s !== 'string' || !/^\d{1,20}$/.test(s)) return null
  return Math.floor(Number(BigInt(s) / 10000n)) - FILETIME_EPOCH_MS
}

const isPid = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

export async function claudeAgentClaims(
  claudeDir: string,
  uuid: string,
  platform: NodeJS.Platform = process.platform
): Promise<AgentClaim[]> {
  const dir = join(claudeDir, 'sessions')
  let names: string[]
  try {
    names = await fsp.readdir(dir)
  } catch {
    return []
  }
  const claims: AgentClaim[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const raw = JSON.parse(await fsp.readFile(join(dir, name), 'utf8')) as Record<string, unknown> | null
      if (!raw || typeof raw !== 'object' || raw.sessionId !== uuid || !isPid(raw.pid)) continue
      const claim: AgentClaim = { pid: raw.pid }
      const exact = platform === 'win32' ? filetimeToMs(raw.procStart) : null
      if (exact !== null) claim.exact = exact
      if (typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt)) claim.notAfter = raw.startedAt
      if (typeof raw.pidDomain === 'string') claim.domain = raw.pidDomain
      claims.push(claim)
    } catch {
      // fichier illisible ou non JSON : ignoré
    }
  }
  return claims
}

/** Verrous `inuse.<pid>.lock` du dossier de session Copilot : le PID est dans le nom, la date est celle du verrou. */
export async function copilotAgentClaims(sessionDir: string): Promise<AgentClaim[]> {
  let names: string[]
  try {
    names = await fsp.readdir(sessionDir)
  } catch {
    return []
  }
  const claims: AgentClaim[] = []
  for (const name of names) {
    const m = /^inuse\.(\d+)\.lock$/.exec(name)
    if (!m) continue
    const pid = Number(m[1])
    if (!isPid(pid)) continue
    try {
      claims.push({ pid, notAfter: Math.floor((await fsp.stat(join(sessionDir, name))).mtimeMs) })
    } catch {
      // verrou disparu entre-temps
    }
  }
  return claims
}

export const AGENT_NAME = /^(node|bun|claude|copilot[\w-]*)(\.exe)?$/i

export function verifyAgent(
  procs: readonly Proc[],
  claim: AgentClaim,
  local: string
): { ok: true; proc: Proc } | { ok: false } {
  const proc = procs.find((p) => p.pid === claim.pid)
  if (!proc || !AGENT_NAME.test(proc.name)) return { ok: false }
  if (claim.domain !== undefined && claim.domain !== local) return { ok: false }
  // Sans preuve horaire (ni heure exacte ni borne), le PID seul ne prouve rien : refus
  if (claim.exact !== undefined) {
    if (Math.abs(proc.created - claim.exact) > EXACT_TOLERANCE_MS) return { ok: false }
  } else if (claim.notAfter !== undefined) {
    if (proc.created > claim.notAfter + EXACT_TOLERANCE_MS || claim.notAfter - proc.created > MAX_AGE_MS) {
      return { ok: false }
    }
  } else {
    return { ok: false }
  }
  return { ok: true, proc }
}
