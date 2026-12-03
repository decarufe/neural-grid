import { descendants, protectedPids, type Proc } from './processes'

// Correspondance d'une commande avec les processus de l'agent : pure, sans relevé ni arrêt. Les mots de la commande
// servent à classer les candidats, jamais à les sélectionner seuls (l'utilisateur confirme).

const IGNORED = new Set(['bash', 'sh', 'cmd', 'pwsh', 'powershell', 'noprofile', 'command', 'nologo', 'noninteractive'])
const SEPARATORS = /[\s"'`|&;<>()]+/
const SCRIPT_EXT = /\.(exe|cmd|bat|ps1|sh)$/i
const SHELL_NAME = /^(pwsh|powershell|bash|sh|zsh|cmd)(\.exe)?$/i

/** Tolérance sur le début de l'appel : le processus peut précéder de peu l'horodatage consigné. */
const SINCE_SLACK_MS = 2000
/** Écart de score à partir duquel le premier candidat est présélectionné. */
const PRESELECT_GAP = 2
const MIN_WORD = 3

export interface Candidate {
  proc: Proc
  descendants: number
  score: number
  shell?: boolean
}

export interface MatchResult {
  candidates: Candidate[]
  preselect: boolean
}

export function significantWords(text: string): Set<string> {
  const out = new Set<string>()
  for (const token of text.split(SEPARATORS)) {
    const base = (token.split(/[\\/]/).pop() ?? '').replace(SCRIPT_EXT, '').toLowerCase().replace(/^-+/, '')
    if (base.length >= MIN_WORD && !IGNORED.has(base)) out.add(base)
  }
  return out
}

const procWords = (p: Proc): Set<string> => significantWords(p.cmd || p.name)

const candidateOf = (procs: readonly Proc[], proc: Proc, score: number, shell?: boolean): Candidate => ({
  proc,
  descendants: descendants(procs, proc.pid).length,
  score,
  ...(shell ? { shell: true } : {})
})

export function matchCommand(
  procs: readonly Proc[],
  agentPid: number,
  since: number,
  command: string,
  self: number
): MatchResult {
  const excluded = protectedPids(procs, self)
  const all = descendants(procs, agentPid).filter((p) => !excluded.has(p.pid))
  const pool = new Map(all.filter((p) => p.created >= since - SINCE_SLACK_MS).map((p) => [p.pid, p]))
  const wanted = significantWords(command)

  // Score par processus, puis par groupe : la racine du sous-arbre correspondant (dans le pool) le représente.
  const groups = new Map<number, { root: Proc; score: number }>()
  for (const p of pool.values()) {
    let score = 0
    for (const w of procWords(p)) if (wanted.has(w)) score++
    if (score === 0) continue
    let root = p
    const seen = new Set<number>([p.pid])
    for (let parent = pool.get(root.ppid); parent && !seen.has(parent.pid); parent = pool.get(root.ppid)) {
      seen.add(parent.pid)
      root = parent
    }
    const g = groups.get(root.pid)
    if (g) g.score = Math.max(g.score, score)
    else groups.set(root.pid, { root, score })
  }

  const byProximity = (a: Candidate, b: Candidate): number =>
    Math.abs(a.proc.created - since) - Math.abs(b.proc.created - since) || a.proc.pid - b.proc.pid

  const candidates = [...groups.values()]
    .map((g) => candidateOf(procs, g.root, g.score))
    .sort((a, b) => b.score - a.score || byProximity(a, b))
  if (candidates.length) {
    const preselect = candidates.length === 1 || candidates[0].score - candidates[1].score >= PRESELECT_GAP
    return { candidates, preselect }
  }

  // Aucune correspondance : les shells lancés directement par l'agent, pour que l'utilisateur choisisse.
  const shells = all
    .filter((p) => p.ppid === agentPid && SHELL_NAME.test(p.name))
    .map((p) => candidateOf(procs, p, 0, true))
    .sort(byProximity)
  return { candidates: shells, preselect: false }
}

/** Recours « voir tous les processus de l'agent » : chaque descendant hors exclusions, sans score. */
export function allDescendants(procs: readonly Proc[], agentPid: number, self: number): Candidate[] {
  const excluded = protectedPids(procs, self)
  return descendants(procs, agentPid)
    .filter((p) => !excluded.has(p.pid))
    .map((p) => candidateOf(procs, p, 0))
}
