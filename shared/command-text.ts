import type { CandidatesResult, CandidateView, CommandDetail, CommandUnavailable, CommandView, StopReport } from './types'

const UNAVAILABLE: Record<CommandUnavailable, string> = {
  désactivé: 'désactivée dans la configuration',
  introuvable: 'introuvable dans le transcript',
  'trop volumineux': 'trop volumineuse pour être affichée',
  'format inconnu': 'format inconnu',
}

/** Texte montré après « sortie indisponible : ». */
export function unavailableText(r: CommandUnavailable): string {
  return UNAVAILABLE[r]
}

const STATE_TEXT: Record<CommandView['state'], string> = { running: 'en cours', ok: 'terminée', failed: 'échec', interrupted: 'interrompue' }

/** Texte d'état d'une commande lue : en cours, terminée (code n), échec (code n), interrompue. */
export function stateText(d: CommandView): string {
  const code = d.exitCode !== undefined ? ` (code ${d.exitCode})` : ''
  return d.state === 'running' || d.state === 'interrupted' ? STATE_TEXT[d.state] : STATE_TEXT[d.state] + code
}

/** Ce que la TUI et le dashboard affichent de l'état d'une commande lue (mêmes textes des deux côtés). */
export interface CommandStatus {
  /** commande que le lecteur dit en cours, dans une session dormante : elle ne se terminera plus */
  lost: boolean
  /** texte d'état (`fin non vue` si `lost`) */
  state: string
  /** durée en ms, jamais négative : arrêtée à `dormantEnd` si `lost`, comptée jusqu'à `now` si en cours */
  durationMs: number
  /** message à la place de la sortie, quand elle n'est pas encore (ou plus) disponible */
  note: string | undefined
}

/**
 * État affiché d'une commande. `dormantEnd` (dernière activité d'une session dormante) : une commande encore « en cours »
 * ne se terminera plus, comme dans la liste : `fin non vue`, durée arrêtée à `dormantEnd`, sortie non relevée.
 */
export function commandStatus(d: CommandView, now: number, dormantEnd?: number): CommandStatus {
  const lost = d.state === 'running' && dormantEnd !== undefined
  if (lost) return { lost, state: 'fin non vue', durationMs: Math.max(0, dormantEnd - d.since), note: 'sortie non relevée (session inactive)' }
  if (d.state === 'running') return { lost, state: stateText(d), durationMs: Math.max(0, now - d.since), note: 'sortie disponible à la fin de la commande' }
  return { lost, state: stateText(d), durationMs: Math.max(0, d.durationMs), note: undefined }
}

const STATES = new Set(['running', 'ok', 'failed', 'interrupted'])
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Validation de forme d'une réponse du principal (côté renderer). */
export function isCommandDetail(v: unknown): v is CommandDetail {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  if ('unavailable' in o) return typeof o.unavailable === 'string' && Object.hasOwn(UNAVAILABLE, o.unavailable)
  return (
    typeof o.command === 'string' &&
    isNum(o.commandHidden) &&
    typeof o.cwd === 'string' &&
    isNum(o.since) &&
    isNum(o.durationMs) &&
    typeof o.state === 'string' &&
    STATES.has(o.state) &&
    (o.exitCode === undefined || isNum(o.exitCode)) &&
    (o.agentId === undefined || typeof o.agentId === 'string') &&
    Array.isArray(o.lines) &&
    o.lines.every((l) => typeof l === 'string') &&
    isNum(o.hiddenBefore)
  )
}

const isCandidate = (v: unknown): v is CandidateView => {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return (
    typeof o.token === 'string' &&
    isNum(o.pid) &&
    typeof o.name === 'string' &&
    typeof o.cmd === 'string' &&
    isNum(o.ageMs) &&
    isNum(o.descendants) &&
    typeof o.preselected === 'boolean' &&
    (o.warning === undefined || o.warning === 'shell' || o.warning === 'agent')
  )
}

/** Validation de forme de la réponse de `processCandidates` (toute raison de refus est une chaîne, affichée telle quelle). */
export function isCandidatesResult(v: unknown): v is CandidatesResult {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  if (o.ok === false) return typeof o.reason === 'string'
  return o.ok === true && Array.isArray(o.candidates) && o.candidates.every(isCandidate) && (o.empty === undefined || typeof o.empty === 'boolean')
}

/** Validation de forme de la réponse de `stopProcesses`. */
export function isStopReport(v: unknown): v is StopReport {
  if (!v || typeof v !== 'object') return false
  const o = v as Record<string, unknown>
  return (
    isNum(o.stopped) &&
    typeof o.changed === 'boolean' &&
    Array.isArray(o.failures) &&
    o.failures.every((f) => !!f && typeof f === 'object' && isNum((f as Record<string, unknown>).pid) && typeof (f as Record<string, unknown>).reason === 'string')
  )
}
