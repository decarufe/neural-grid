// Page de configuration de la TUI : les réglages partagés avec le dashboard (config.json), un par ligne.
import { UNITS } from '../../src/cost'
import { CLAUDE_MODES, GANTT_WINDOWS, RETENTION_STEPS, nearestRetention, retentionText, type GanttLayout, type Settings } from '../../src/settings'
import type { OverridePath } from '../args'
import { C, SELECTED_BG, clipLine, fit, type Line } from './lines'

export type ConfigPath =
  | OverridePath
  | 'sessions.autoDiscover' | 'cost.unit' | 'display.chartRows' | 'display.ganttLayout' | 'display.ganttWindowMin' | 'display.ganttMarks' | 'display.links' | 'display.logKeep'
  | 'commands.details' | 'commands.maxLines' | 'commands.stop'

export type ConfigGroup = 'SESSIONS' | 'CLAUDE' | 'AFFICHAGE' | 'JOURNAL' | 'COMMANDES'

export interface ConfigItem {
  path: ConfigPath
  group: ConfigGroup
  label: string
  kind: 'bool' | 'choice' | 'number'
  /** valeur affichée */
  text(s: Settings): string
  /** passe à la valeur voisine ; bornée, sauf avec `wrap` (retour au début) */
  step(s: Settings, dir: 1 | -1, wrap: boolean): void
}

/** Valeur voisine dans une liste ordonnée ; une valeur hors liste repart du début. */
function neighbor<T>(list: readonly T[], current: T, dir: 1 | -1, wrap: boolean): T {
  const i = list.indexOf(current)
  if (i < 0) return list[0]
  const next = i + dir
  if (next >= 0 && next < list.length) return list[next]
  return wrap ? list[(next + list.length) % list.length] : list[i]
}

const range = (lo: number, hi: number, by: number): number[] => Array.from({ length: Math.floor((hi - lo) / by) + 1 }, (_, i) => lo + i * by)
const yesNo = (v: boolean) => (v ? 'oui' : 'non')

const SESSION_COUNTS = range(1, 30, 1)
const CHART_ROWS: ('auto' | number)[] = ['auto', ...range(2, 16, 1)]
const GANTT_LAYOUTS: readonly GanttLayout[] = ['activities', 'lanes']
const GANTT_LAYOUT_TEXT = { activities: 'une ligne par activité', lanes: 'un couloir par catégorie' } as const
const GANTT_MARKS = range(0, 10, 1)
const LOG_KEEPS = range(100, 2000, 100)
const COMMAND_LINES = range(20, 2000, 20)
const MODE_TEXT = { auto: 'auto', api: 'API', subscription: 'abonnement' } as const
const UNIT_TEXT = { tokens: 'tokens', aiu: 'AIU', usd: '$' } as const

export const CONFIG_ITEMS: ConfigItem[] = [
  {
    path: 'sessions.autoDiscover', group: 'SESSIONS', label: 'Suivi automatique', kind: 'bool',
    text: (s) => yesNo(s.sessions.autoDiscover), step: (s) => { s.sessions.autoDiscover = !s.sessions.autoDiscover }
  },
  {
    path: 'sessions.maxSessions', group: 'SESSIONS', label: 'Nombre maximal', kind: 'number',
    text: (s) => String(s.sessions.maxSessions),
    step: (s, dir, wrap) => { s.sessions.maxSessions = neighbor(SESSION_COUNTS, s.sessions.maxSessions, dir, wrap) }
  },
  {
    path: 'sessions.retentionMin', group: 'SESSIONS', label: 'Rétention', kind: 'choice',
    text: (s) => retentionText(s.sessions.retentionMin),
    step: (s, dir, wrap) => { s.sessions.retentionMin = neighbor<number>(RETENTION_STEPS, nearestRetention(s.sessions.retentionMin), dir, wrap) }
  },
  {
    path: 'claude.enabled', group: 'SESSIONS', label: 'Sessions Claude Code', kind: 'bool',
    text: (s) => yesNo(s.claude.enabled), step: (s) => { s.claude.enabled = !s.claude.enabled }
  },
  {
    path: 'claude.mode', group: 'CLAUDE', label: 'Mode', kind: 'choice',
    text: (s) => MODE_TEXT[s.claude.mode], step: (s, dir, wrap) => { s.claude.mode = neighbor(CLAUDE_MODES, s.claude.mode, dir, wrap) }
  },
  {
    path: 'claude.online', group: 'CLAUDE', label: 'Relevé en ligne de la jauge', kind: 'bool',
    text: (s) => yesNo(s.claude.online), step: (s) => { s.claude.online = !s.claude.online }
  },
  {
    path: 'cost.unit', group: 'AFFICHAGE', label: 'Unité de consommation', kind: 'choice',
    text: (s) => UNIT_TEXT[s.cost.unit], step: (s, dir, wrap) => { s.cost.unit = neighbor(UNITS, s.cost.unit, dir, wrap) }
  },
  {
    path: 'display.chartRows', group: 'AFFICHAGE', label: 'Hauteur du graphique', kind: 'choice',
    text: (s) => (s.display.chartRows === 'auto' ? 'auto' : `${s.display.chartRows} lignes`),
    step: (s, dir, wrap) => { s.display.chartRows = neighbor(CHART_ROWS, s.display.chartRows, dir, wrap) }
  },
  {
    path: 'display.ganttLayout', group: 'AFFICHAGE', label: 'Disposition du Gantt', kind: 'choice',
    text: (s) => GANTT_LAYOUT_TEXT[s.display.ganttLayout],
    step: (s, dir, wrap) => { s.display.ganttLayout = neighbor(GANTT_LAYOUTS, s.display.ganttLayout, dir, wrap) }
  },
  {
    path: 'display.ganttWindowMin', group: 'AFFICHAGE', label: 'Fenêtre du Gantt', kind: 'choice',
    text: (s) => `${s.display.ganttWindowMin} min`,
    step: (s, dir, wrap) => { s.display.ganttWindowMin = neighbor(GANTT_WINDOWS, s.display.ganttWindowMin, dir, wrap) }
  },
  {
    path: 'display.ganttMarks', group: 'AFFICHAGE', label: 'Repères du Gantt', kind: 'number',
    text: (s) => (s.display.ganttMarks === 0 ? 'aucun' : String(s.display.ganttMarks)),
    step: (s, dir, wrap) => { s.display.ganttMarks = neighbor(GANTT_MARKS, s.display.ganttMarks, dir, wrap) }
  },
  {
    path: 'display.links', group: 'AFFICHAGE', label: 'Liens vers les fichiers', kind: 'bool',
    text: (s) => (s.display.links ? 'activés' : 'désactivés'), step: (s) => { s.display.links = !s.display.links }
  },
  {
    path: 'display.logKeep', group: 'JOURNAL', label: 'Lignes conservées', kind: 'number',
    text: (s) => String(s.display.logKeep), step: (s, dir, wrap) => { s.display.logKeep = neighbor(LOG_KEEPS, s.display.logKeep, dir, wrap) }
  },
  {
    path: 'commands.details', group: 'COMMANDES', label: 'Vue des commandes', kind: 'bool',
    text: (s) => (s.commands.details ? 'activée' : 'désactivée'), step: (s) => { s.commands.details = !s.commands.details }
  },
  {
    path: 'commands.maxLines', group: 'COMMANDES', label: 'Lignes de sortie', kind: 'number',
    text: (s) => String(s.commands.maxLines),
    step: (s, dir, wrap) => { s.commands.maxLines = neighbor(COMMAND_LINES, s.commands.maxLines, dir, wrap) }
  },
  {
    path: 'commands.stop', group: 'COMMANDES', label: 'Arrêt de processus', kind: 'bool',
    text: (s) => (s.commands.stop ? 'autorisé' : 'désactivé'), step: (s) => { s.commands.stop = !s.commands.stop }
  }
]

const GROUPS: ConfigGroup[] = ['SESSIONS', 'CLAUDE', 'AFFICHAGE', 'JOURNAL', 'COMMANDES']
/** Lignes avant le premier groupe : en-tête, rappel des touches, ligne vide. */
const HEAD_ROWS = 3

/** Index (dans `configLines`) de la ligne du réglage `cursor`. */
export function configItemLine(cursor: number): number {
  let line = HEAD_ROWS
  for (const g of GROUPS) {
    line++ // titre du groupe
    for (let i = 0; i < CONFIG_ITEMS.length; i++) {
      if (CONFIG_ITEMS[i].group !== g) continue
      if (i === cursor) return line
      line++
    }
    line++ // ligne vide
  }
  return -1
}

/** La page : en-tête, rappel des touches, puis les réglages par groupe ; `forced` : chemin → option qui l'impose. */
export function configLines(s: Settings, forced: Partial<Record<string, string>>, cursor: number, width: number, file: string): Line[] {
  const out: Line[] = [
    [{ text: 'CONFIGURATION', color: C.title, bold: true }, { text: '  ' + file, color: C.label }],
    [{ text: '[↑↓] choisir  [Entrée/Espace] changer  [←→] ajuster  [Échap] fermer', color: C.label }],
    []
  ]
  for (const g of GROUPS) {
    out.push([{ text: g, color: C.title, bold: true }])
    CONFIG_ITEMS.forEach((item, i) => {
      if (item.group !== g) return
      const bg = i === cursor ? SELECTED_BG : undefined
      const line: Line = [
        { text: (bg ? ' ▸ ' : '   ') + fit(item.label, 32), color: C.text, bg },
        { text: fit(item.text(s), 14), color: C.title, bold: true, bg }
      ]
      const flag = forced[item.path]
      if (flag) line.push({ text: `forcé par ${flag}`, color: C.waiting, bg })
      out.push(line)
    })
    out.push([])
  }
  return out.map((l) => clipLine(l, width))
}
