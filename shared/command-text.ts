import type { CommandDetail, CommandUnavailable } from './types'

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
