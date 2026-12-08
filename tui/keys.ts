// Touches de la TUI → commandes.
import type { Key } from 'ink'
import type { NavAction } from './nav'
import type { StopStep } from './ui/stop-lines'

export type Command = NavAction | { type: 'quit' } | { type: 'ack' } | { type: 'demo' } | { type: 'unit' } | { type: 'stop' }

export function keyToCommand(input: string, key: Key): Command | null {
  if (key.upArrow || input === 'k') return { type: 'up' }
  if (key.downArrow || input === 'j') return { type: 'down' }
  if (key.pageUp) return { type: 'page', dir: -1 }
  if (key.pageDown) return { type: 'page', dir: 1 }
  if (key.home) return { type: 'home' }
  if (key.tab) return { type: 'tab', dir: key.shift ? -1 : 1 }
  if (key.return || key.rightArrow || input === 'l') return { type: 'open' }
  if (key.escape || key.leftArrow || key.backspace || key.delete || input === 'h') return { type: 'back' }
  if (key.ctrl || key.meta) return null
  if (/^[1-9]$/.test(input)) return { type: 'jump', index: Number(input) }
  switch (input) {
    case '?': return { type: 'overlay', which: 'help' }
    case 'n': return { type: 'overlay', which: 'notifications' }
    case 'a': return { type: 'ack' }
    case 'd': return { type: 'demo' }
    case 'g': return { type: 'chart' }
    case 'c': return { type: 'overlay', which: 'config' }
    case 'x': return { type: 'commands' }
    case 'f': return { type: 'overlay', which: 'filter' }
    case 's': return { type: 'stop' }
    case 'u': return { type: 'unit' }
    case 'q': return { type: 'quit' }
  }
  return null
}

export type ConfigCommand =
  | { type: 'cfg-move'; dir: 1 | -1 }
  | { type: 'cfg-change'; dir: 1 | -1; wrap: boolean }
  | { type: 'back' }
  | { type: 'quit' }

/** Touches de la page de configuration (elles remplacent celles de `keyToCommand` tant qu'elle est ouverte). */
export function configKeyToCommand(input: string, key: Key): ConfigCommand | null {
  if (key.upArrow || input === 'k') return { type: 'cfg-move', dir: -1 }
  if (key.downArrow || input === 'j') return { type: 'cfg-move', dir: 1 }
  if (key.return || input === ' ') return { type: 'cfg-change', dir: 1, wrap: true }
  if (key.leftArrow) return { type: 'cfg-change', dir: -1, wrap: false }
  if (key.rightArrow) return { type: 'cfg-change', dir: 1, wrap: false }
  if (key.escape || input === 'c') return { type: 'back' }
  if (input === 'q') return { type: 'quit' }
  return null
}

export type FilterCommand =
  | { type: 'flt-move'; dir: 1 | -1 }
  | { type: 'flt-toggle' }
  | { type: 'flt-all' }
  | { type: 'back' }
  | { type: 'quit' }

/** Touches du filtre du journal (elles remplacent celles de `keyToCommand` tant qu'il est ouvert). */
export function filterKeyToCommand(input: string, key: Key): FilterCommand | null {
  if (key.upArrow || input === 'k') return { type: 'flt-move', dir: -1 }
  if (key.downArrow || input === 'j') return { type: 'flt-move', dir: 1 }
  if (key.return || input === ' ') return { type: 'flt-toggle' }
  if (key.escape || key.leftArrow || key.backspace || key.delete || input === 'h' || input === 'f') return { type: 'back' }
  if (key.ctrl || key.meta) return null
  if (input === 't') return { type: 'flt-all' }
  if (input === 'q') return { type: 'quit' }
  return null
}

export type CommandsCommand =
  | { type: 'cmd-move'; dir: 1 | -1 }
  | { type: 'cmd-enter' }
  | { type: 'stop' }
  | { type: 'back' }
  | { type: 'quit' }

/** Touches de la liste des commandes (elles remplacent celles de `keyToCommand` tant qu'elle est ouverte) ; `s` demande l'arrêt (l'application vérifie qu'il est permis). */
export function commandsKeyToCommand(input: string, key: Key): CommandsCommand | null {
  if (key.upArrow || input === 'k') return { type: 'cmd-move', dir: -1 }
  if (key.downArrow || input === 'j') return { type: 'cmd-move', dir: 1 }
  if (key.return || key.rightArrow || input === 'l') return { type: 'cmd-enter' }
  if (key.escape || key.leftArrow || key.backspace || key.delete || input === 'h') return { type: 'back' }
  if (key.ctrl || key.meta) return null
  if (input === 's') return { type: 'stop' }
  if (input === 'q') return { type: 'quit' }
  return null
}

export type StopCommand =
  | { type: 'stop-move'; dir: 1 | -1 }
  | { type: 'stop-enter' }
  | { type: 'stop-toggle' }
  | { type: 'stop-all' }
  | { type: 'stop-confirm' }
  | { type: 'stop-cancel' }
  | { type: 'stop-close' }
  | { type: 'quit' }

/**
 * Touches de l'arrêt (elles remplacent celles de `keyToCommand` tant qu'il est ouvert). À l'étape de confirmation, `o` seule
 * confirme ; toute autre touche, Entrée comprise, revient aux candidats sans rien arrêter. `o` ne fait rien ailleurs.
 */
export function stopKeyToCommand(input: string, key: Key, step: StopStep['step']): StopCommand | null {
  if (step === 'confirm') return input === 'o' && !key.ctrl && !key.meta && !key.return ? { type: 'stop-confirm' } : { type: 'stop-cancel' }
  if (key.escape || key.leftArrow || key.backspace || key.delete || input === 'h') return { type: 'stop-close' }
  if (key.ctrl || key.meta) return null
  if (step === 'loading' || step === 'report') return null
  if (key.upArrow || input === 'k') return { type: 'stop-move', dir: -1 }
  if (key.downArrow || input === 'j') return { type: 'stop-move', dir: 1 }
  if (key.return) return { type: 'stop-enter' }
  if (input === 'q') return { type: 'quit' }
  if (step === 'candidates') {
    if (input === ' ') return { type: 'stop-toggle' }
    if (input === 't') return { type: 'stop-all' }
  }
  return null
}

/** Tableau des touches, pour l'aide et le README. */
export const KEY_HELP: [string, string][] = [
  ['↑ / k', 'monter (vue globale : session précédente ; détail : défiler)'],
  ['↓ / j', 'descendre'],
  ['Entrée / → / l', 'ouvrir le détail de la session'],
  ['Échap / ← / h / Retour arrière', 'fermer la surcouche, revenir à la vue globale'],
  ['1 – 9', 'ouvrir le détail de la session n'],
  ['Tab / Maj+Tab', 'détail : onglet suivant / précédent'],
  ['Tab', 'vue globale : sessions ⇄ journal'],
  ['PgPréc / PgSuiv / Début', 'défiler par page / revenir au plus récent'],
  ['?', 'aide'],
  ['n', 'notifications'],
  ['x', 'commandes de la session (texte complet et sortie)'],
  ['f', 'filtre du journal : types d’événements affichés'],
  ['s', 'arrêter une commande, un sous-agent ou l’agent (confirmation o)'],
  ['s (session sans commande)', 'arrêter l’agent entier, depuis le détail ou la liste vide'],
  ['a', 'acquitter les alertes et les notifications'],
  ['d', 'basculer entre le live et la démo'],
  ['g', 'graphique : tokens/min ⇄ temps par activité (Gantt)'],
  ['u', 'unité : tokens → AIU → $'],
  ['c', 'configuration (réglages partagés avec le dashboard)'],
  ['q', 'quitter']
]
