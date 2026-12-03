// Touches de la TUI → commandes.
import type { Key } from 'ink'
import type { NavAction } from './nav'

export type Command = NavAction | { type: 'quit' } | { type: 'ack' } | { type: 'demo' } | { type: 'unit' }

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
    case 'u': return { type: 'unit' }
    case 'q': return { type: 'quit' }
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
  ['a', 'acquitter les alertes et les notifications'],
  ['d', 'basculer entre le live et la démo'],
  ['u', 'unité : tokens → AIU → $'],
  ['q', 'quitter']
]
