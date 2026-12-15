// Entrée du journal : une ligne de terminal par commande envoyée, alignées sous la première.
import { toneColor, type EventText } from '../../src/event-text'
import { C, clipLine, lineWidth, type Line } from './lines'

/** Lignes montrées par entrée ; au-delà, une ligne compte le reste. */
export const LOG_ENTRY_LINES = 10

const more = (n: number): string => `… +${n} ligne${n > 1 ? 's' : ''}`

/** Hauteur d'une entrée, en lignes de terminal. */
export function entryHeight(t: EventText): number {
  return Math.min(t.lines?.length ?? 1, LOG_ENTRY_LINES + 1)
}

/**
 * Lignes d'une entrée, coupées à `width` : `prefix` (heure, session, icône) devant la première, des espaces devant les
 * suivantes. Coupée à `room` lignes, elle finit par `… +N lignes`.
 */
export function logEntry(prefix: Line, t: EventText, link: string | undefined, width: number, room = Infinity): Line[] {
  if (room <= 0) return []
  const all = t.lines ?? [t.text]
  const color = t.error ? C.alert : toneColor(t.tone)
  const pad = ' '.repeat(lineWidth(prefix))
  const row = (text: string, i: number): Line => [...(i ? [{ text: pad }] : prefix), { text, color, link }]
  const height = entryHeight(t)
  if (height <= room) {
    const out = all.slice(0, LOG_ENTRY_LINES).map((l, i) => clipLine(row(l, i), width))
    const hidden = all.length - out.length
    // alignée sous les commandes, comme les lignes de continuation
    if (hidden) out.push(clipLine([{ text: pad + /^ */.exec(all[1])![0] + more(hidden), color: C.label }], width))
    return out
  }
  const out = all.slice(0, room).map((l, i) => clipLine(row(l, i), width))
  const tail = ' ' + more(all.length - room)
  out[room - 1] = [...clipLine(row(all[room - 1], room - 1), width - tail.length), { text: tail, color: C.label }]
  return out
}

/** Nombre d'entrées entières, prises dans l'ordre, qui tiennent dans `page` lignes ; au moins 1 s'il y en a une. */
export function entriesThatFit(entries: Iterable<EventText>, page: number): number {
  let n = 0
  let rows = 0
  for (const t of entries) {
    rows += entryHeight(t)
    if (rows > page) return Math.max(1, n)
    n++
  }
  return n
}
