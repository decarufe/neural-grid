// Surcouche du filtre du journal (touche f) : un type d'événement par ligne, affiché ou masqué.
import { LOG_KIND_ICON, LOG_KIND_LABEL, LOG_KINDS, shownCount, type LogShow } from '../../src/log-filter'
import { C, clipLine, type Line } from './lines'

/** Lignes avant le premier type : en-tête, ligne vide. */
const HEAD_ROWS = 2

/** Index (dans `filterLines`) de la ligne du type `cursor`. */
export function filterCursorLine(cursor: number): number {
  return HEAD_ROWS + cursor
}

export function filterLines(show: LogShow, cursor: number, width: number): Line[] {
  const out: Line[] = [
    [{ text: 'FILTRE DU JOURNAL', color: C.title, bold: true }, { text: '  [Entrée] afficher/masquer  [t] tout afficher  [Échap] fermer', color: C.label }],
    []
  ]
  LOG_KINDS.forEach((k, i) => {
    const on = show[k]
    out.push([
      { text: (i === cursor ? '▶' : ' ') + ' ', color: C.title, bold: true },
      { text: `[${on ? 'x' : ' '}] ${LOG_KIND_ICON[k]} ${LOG_KIND_LABEL[k]}`, color: on ? C.text : C.label, dim: !on }
    ])
  })
  out.push([], [{ text: `${shownCount(show)}/${LOG_KINDS.length} types affichés · réglage display.logShow de config.json`, color: C.label }])
  return out.map((l) => clipLine(l, width))
}
