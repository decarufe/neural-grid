// Lignes de texte stylées : ce que les fonctions de rendu pures produisent et que LineView affiche.
import { fmt } from '../../shared/format'
import type { SessionStatus } from '../../src/derive'

export interface Seg {
  text: string
  color?: string
  bold?: boolean
  dim?: boolean
  inverse?: boolean
  bg?: string
  /** lien de terminal (URL `vscode://file/…` déjà construite) : n'entre jamais dans les largeurs, seul `text` compte */
  link?: string
}
export type Line = Seg[]

export const C = {
  alert: '#ff2a4a',
  working: '#39ff88',
  waiting: '#ffb300',
  done: '#00f0ff',
  idle: '#9fb3c8',
  title: '#00f0ff',
  label: '#9fb3c8',
  text: '#e6f7ff'
} as const

/** Fond de la ligne de session sélectionnée (teinté, lisible avec toutes les couleurs de statut). */
export const SELECTED_BG = '#16303d'

/** Barre de progression : '█' plein, '░' vide ; ratio borné à 0..1. */
export function bar(ratio: number, width: number): string {
  const r = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0
  const full = Math.round(r * width)
  return '█'.repeat(full) + '░'.repeat(Math.max(0, width - full))
}

export const STATUS_STYLE: Record<SessionStatus, { label: string; color: string }> = {
  permission: { label: '⚠ PERMISSION', color: C.alert },
  question: { label: '? QUESTION', color: C.alert },
  working: { label: '● EN COURS', color: C.working },
  waiting: { label: '… ATTENTE', color: C.waiting },
  idle: { label: '○ INACTIVE', color: C.idle },
  done: { label: '✔ TERMINÉE', color: C.done },
  dormant: { label: '◌ DORMANTE', color: C.idle }
}

export type ColumnId = 'model' | 'ctx' | 'spark' | 'activity'

/** Colonnes secondaires de la vue globale qui tiennent dans la largeur (`spark` : tokens des 10 dernières minutes). */
export function optionalColumns(width: number): ColumnId[] {
  if (width >= 120) return ['model', 'ctx', 'spark', 'activity']
  if (width >= 100) return ['ctx', 'spark', 'activity']
  if (width >= 80) return ['ctx', 'spark']
  return []
}

/** Texte ajusté à `n` caractères : tronqué avec « … » ou complété par des espaces. */
export function fit(s: string, n: number, align: 'left' | 'right' = 'left'): string {
  const chars = [...s]
  if (chars.length > n) return n <= 1 ? chars.slice(0, n).join('') : chars.slice(0, n - 1).join('') + '…'
  const pad = ' '.repeat(n - chars.length)
  return align === 'left' ? s + pad : pad + s
}

/** Comme `fit`, mais coupe au début (`…` + fin) : pour les chemins, dont la fin est la partie utile. */
export function fitStart(s: string, n: number): string {
  const chars = [...s]
  if (chars.length > n) return n <= 1 ? chars.slice(chars.length - n).join('') : '…' + chars.slice(chars.length - n + 1).join('')
  return fit(s, n)
}

/** Largeur d'une colonne qui prend la place restante : `width - fixed`, au moins `min`. */
export const flexWidth = (width: number, fixed: number, min: number): number => Math.max(min, width - fixed)

/** Largeur visible d'une ligne, en caractères. */
export const lineWidth = (l: Line): number => l.reduce((n, s) => n + [...s.text].length, 0)

/** Coupe une ligne à `width` caractères (dernier caractère gardé remplacé par `…`). */
export function clipLine(line: Line, width: number): Line {
  let room = width
  const out: Line = []
  for (const s of line) {
    const chars = [...s.text]
    if (chars.length <= room) {
      out.push(s)
      room -= chars.length
      continue
    }
    if (room > 0) out.push({ ...s, text: chars.slice(0, room - 1).join('') + '…' })
    break
  }
  return out
}

/** Nombre compact : 1.2M, 80k, 312k (sans « .0 »). */
export const compact = (n: number): string => fmt(Math.round(n)).replace(/\.0(?=[kMG])/, '')

/** Segments « LIBELLÉ valeur » : libellé atténué, valeur en gras. */
export function kv(label: string, value: string, color: string = C.text): Seg[] {
  return [{ text: label + ' ', color: C.label }, { text: value, color, bold: true }]
}

export const pct = (r: number) => `${Math.round(r * 100)}%`
