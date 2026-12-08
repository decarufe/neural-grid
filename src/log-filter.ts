// Types d'événements du journal, pour le filtre de la TUI (touche f) : chaque ligne affichée appartient à un type.
import type { NeuralEvent } from '../shared/types'
import { QUESTION_TOOLS } from '../shared/activity'

/** Les types, dans l'ordre de la surcouche du filtre. */
export const LOG_KINDS = ['command', 'model', 'read', 'edit', 'tool', 'skill', 'user', 'start', 'end', 'agent'] as const
export type LogKind = (typeof LOG_KINDS)[number]

/** Types affichés (true) ou masqués (false). */
export type LogShow = Record<LogKind, boolean>

export const LOG_KIND_LABEL: Record<LogKind, string> = {
  command: 'Commandes',
  model: 'Modèle et tokens',
  read: 'Fichiers lus',
  edit: 'Fichiers édités',
  tool: 'Outils',
  skill: 'Skills',
  user: 'Interventions de l’utilisateur',
  start: 'Nouvelles sessions',
  end: 'Fins de session',
  agent: 'Sous-agents (début et fin)'
}

export const LOG_KIND_ICON: Record<LogKind, string> = {
  command: '❯', model: '◆', read: '◉', edit: '✎', tool: '⬡', skill: '✦', user: '▶', start: '◎', end: '■', agent: '◈'
}

/** Type de journal d'un événement, ou null s'il n'en a pas (événements jamais affichés : tours, todos, spans…). */
export function logKind(e: NeuralEvent): LogKind | null {
  switch (e.kind) {
    case 'tool':
      if (e.skill) return 'skill'
      if (QUESTION_TOOLS.test(e.tool) || e.tool === 'AskUserQuestion') return 'user'
      if (e.category === 'command' || e.category === 'read' || e.category === 'edit' || e.category === 'skill') return e.category
      return e.category === 'subagent' ? 'agent' : 'tool'
    case 'skill': return 'skill'
    case 'model':
    case 'usage':
    case 'checkpoint': return 'model'
    case 'user':
    case 'wait': return 'user'
    case 'session': return 'start'
    case 'end':
    case 'done': return 'end'
    case 'subagent': return 'agent'
    default: return null
  }
}

/** Tous les types affichés (nouvel objet à chaque appel). */
export function allShown(): LogShow {
  return Object.fromEntries(LOG_KINDS.map((k) => [k, true])) as LogShow
}

/** Nombre de types affichés. */
export function shownCount(show: LogShow): number {
  return LOG_KINDS.filter((k) => show[k]).length
}
