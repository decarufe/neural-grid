// Gantt du temps par activité (réseau, réflexion, commandes, outils) : rendu pur en lignes stylées, comme `tokenGraph`.
import { fmtDur } from '../../shared/format'
import type { TimeKind } from '../../shared/types'
import type { GanttSpan } from '../../src/derive'
import type { GanttLayout } from '../../src/settings'
import { WINDOW_MS } from '../../src/state'
import { C, fit, type Line, type Seg } from './lines'

export type { GanttLayout }

/** Graphique affiché sous la vue globale : débit de tokens ou Gantt du temps. */
export type ChartView = 'tokens' | 'gantt'

export const TIME_COLOR: Record<TimeKind, string> = { io: '#3cc8ff', think: '#ff2bd6', command: '#ffb300', tool: '#39ff88' }
export const TIME_NAME: Record<TimeKind, string> = { io: 'Envoi/réception', think: 'Réflexion', command: 'Commande', tool: 'Outil' }

/** Couleur du texte posé sur une barre colorée. */
const ON_BAR = '#0a0f14'
const GUTTER = 8
const LANE_GUTTER = 12
const LANES: TimeKind[] = ['io', 'think', 'command', 'tool']
const LANE_NAME: Record<TimeKind, string> = { io: 'Envoi/réc.', think: 'Réflexion', command: 'Commandes', tool: 'Outils' }
/** Ordre de préférence en cas d'égalité dans la bande d'une ligne. */
const PRIORITY: TimeKind[] = ['command', 'tool', 'think', 'io']

/** Fenêtre couverte (défaut : 10 min) et nombre de repères verticaux (défaut : aucun). */
export interface GanttOptions {
  windowMs?: number
  marks?: number
}

/** Cellule d'une ligne de barres : un caractère et son style (`null` = espace sans style). */
interface Cell {
  ch: string
  style: Omit<Seg, 'text'> | null
}

const inBar = (k: TimeKind) => ({ bg: TIME_COLOR[k], color: ON_BAR })
const barCell = (k: TimeKind): Cell => ({ ch: '█', style: { color: TIME_COLOR[k] } })
const emptyCells = (w: number): Cell[] => Array.from({ length: w }, () => ({ ch: ' ', style: null }))
const minutes = (windowMs: number) => Math.round(windowMs / 60_000)
const title = (windowMs: number) => ` TEMPS PAR ACTIVITÉ · ${minutes(windowMs)} MIN `

/** Colonnes des repères : `marks` repères partagent `w` colonnes en parts égales. */
function markCols(w: number, marks: number): Set<number> {
  const out = new Set<number>()
  for (let k = 1; k <= marks; k++) {
    const x = Math.round((k * w) / (marks + 1))
    if (x > 0 && x < w) out.add(x)
  }
  return out
}

/** Pose un repère `┊` dans chaque case vide d'une colonne de repère ; barres et libellés restent intacts. */
function withMarks(cells: Cell[], cols: Set<number>): Cell[] {
  return cells.map((c, x) => (cols.has(x) && c.style === null && c.ch === ' ' ? { ch: '┊', style: { color: C.label } } : c))
}

/** Fusionne les cellules voisines de même style en segments. */
function merge(cells: Cell[]): Seg[] {
  const out: Seg[] = []
  let key = ''
  for (const c of cells) {
    const k = JSON.stringify(c.style)
    const last = out.at(-1)
    if (last && k === key) last.text += c.ch
    else out.push({ text: c.ch, ...(c.style ?? {}) })
    key = k
  }
  return out
}

/** Colonnes `[x0, x1)` d'un span dans la fenêtre `[t0, t1]` sur `w` colonnes : au moins une colonne, bornées à `w`. */
function columns(s: GanttSpan, t0: number, t1: number, w: number): [number, number] {
  const scale = w / (t1 - t0)
  const x0 = Math.max(0, Math.min(w - 1, Math.floor((Math.max(s.start, t0) - t0) * scale)))
  const x1 = Math.min(w, Math.max(x0 + 1, Math.ceil((s.end - t0) * scale)))
  return [x0, x1]
}

/** Axe titré sous les barres, centré comme celui de `tokenGraph` ; `┴` aux colonnes des repères, seulement sur un `─`. */
function axis(gutter: number, w: number, left: string, title: string, cols: Set<number>): Line {
  const right = '0'
  const room = w - left.length - right.length
  const mid =
    room >= title.length
      ? '─'.repeat(Math.floor((room - title.length) / 2)) + title + '─'.repeat(Math.ceil((room - title.length) / 2))
      : fit(title.trim(), Math.max(0, room))
  const chars = [...(left + mid + right)]
  for (const x of cols) if (chars[x] === '─') chars[x] = '┴'
  return [{ text: ' '.repeat(gutter) + chars.join(''), color: C.label }]
}

/** Bande d'une ligne : chaque colonne prend la couleur de la catégorie qui y occupe le plus de temps. */
function band(spans: GanttSpan[], now: number, width: number, windowMs: number, marks: number): Line {
  const w = Math.max(1, width - GUTTER)
  const t0 = now - windowMs
  const cells = emptyCells(w).map((cell, c): Cell => {
    const a = t0 + (c * windowMs) / w
    const b = t0 + ((c + 1) * windowMs) / w
    const sum: Record<TimeKind, number> = { io: 0, think: 0, command: 0, tool: 0 }
    for (const s of spans) sum[s.kind] += Math.max(0, Math.min(s.end, b) - Math.max(s.start, a))
    const best = PRIORITY.reduce((m, k) => (sum[k] > sum[m] ? k : m))
    return sum[best] > 0 ? barCell(best) : cell
  })
  return [{ text: fit('TEMPS', GUTTER), color: C.label }, ...merge(withMarks(cells, markCols(w, marks)))]
}

/** Écart `-durée` de la gouttière, sur 6 caractères au plus : `-3m 05s` devient `-3m`. */
function ago(ms: number): string {
  const full = '-' + fmtDur(ms)
  return fit(full.length > GUTTER - 2 ? full.split(' ')[0] : full, GUTTER - 2, 'right') + ' ┤'
}

/**
 * Une ligne par activité récente, la plus récente en bas, avec son libellé posé sur sa barre. La fenêtre est fixe :
 * une barre commencée avant son bord gauche y est coupée, son libellé garde la durée complète.
 */
function activities(spans: GanttSpan[], now: number, width: number, rows: number, windowMs: number, marks: number): Line[] {
  const w = Math.max(1, width - GUTTER)
  const barRows = rows - 1
  const shown = [...spans].sort((a, b) => a.start - b.start || a.end - b.end).slice(-barRows)
  const t1 = now
  const t0 = now - windowMs
  const cols = markCols(w, marks)
  const gutter: Seg = { text: ' '.repeat(GUTTER - 1) + '│', color: C.label }
  // sans repère, une ligne vide se réduit à sa gouttière
  const blank: Line = cols.size ? [gutter, ...merge(withMarks(emptyCells(w), cols))] : [gutter]
  const lines: Line[] = Array.from({ length: barRows - shown.length }, () => blank)
  for (const s of shown) {
    const [x0, x1] = columns(s, t0, t1, w)
    const prefix = (s.session !== undefined ? s.session + ' · ' : '') + (s.agent ? '↳ ' : '')
    const raw = prefix + (s.label || TIME_NAME[s.kind]) + ' ' + fmtDur(s.end - s.start) + (s.open ? ' ▸' : '')
    const label = [...raw].length > w ? [...fit(raw, w)] : [...raw]
    const at = Math.max(0, Math.min(x0, w - label.length))
    const cells = emptyCells(w).map((cell, x): Cell => {
      const bar = x >= x0 && x < x1
      const ch = label[x - at]
      if (ch !== undefined) return { ch, style: bar ? inBar(s.kind) : { color: TIME_COLOR[s.kind] } }
      return bar ? barCell(s.kind) : cell
    })
    lines.push([{ text: ago(now - s.start), color: C.label }, ...merge(withMarks(cells, cols))])
  }
  if (!shown.length) {
    const msg = [...fit(`aucune activité sur ${minutes(windowMs)} min`, w)]
    const cells = emptyCells(w).map((cell, x): Cell => (x < msg.length ? { ch: msg[x], style: { color: C.label } } : cell))
    lines[0] = [gutter, ...merge(withMarks(cells, cols))]
  }
  return [...lines, axis(GUTTER, w, `-${minutes(windowMs)}m`, title(windowMs), cols)]
}

/** Texte posé sur un segment de couloir : temps écoulé (réseau, réflexion) ou libellé du span le plus long. */
function segmentText(kind: TimeKind, spans: GanttSpan[], t0: number, t1: number): string {
  if (kind === 'io' || kind === 'think') return fmtDur(unionMs(spans, t0, t1))
  const longest = spans.reduce((m, s) => (s.end - s.start > m.end - m.start ? s : m))
  return longest.label || TIME_NAME[kind]
}

/** Longueur de l'union des spans, bornée à `[from, to]` : le temps réellement écoulé, sans compter deux fois le parallèle. */
function unionMs(spans: GanttSpan[], from: number, to: number): number {
  let total = 0
  let reach = from
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const a = Math.max(s.start, reach)
    const b = Math.min(s.end, to)
    if (b > a) {
      total += b - a
      reach = b
    }
  }
  return total
}

/** Un couloir par catégorie sur la fenêtre ; l'union des spans forme des segments. */
function lanes(spans: GanttSpan[], now: number, width: number, rows: number, windowMs: number, marks: number): Line[] {
  const w = Math.max(1, width - LANE_GUTTER)
  const barRows = rows - 1
  const t0 = now - windowMs
  const cols = markCols(w, marks)
  const lines: Line[] = []
  LANES.forEach((kind, i) => {
    const n = Math.floor(barRows / 4) + (i < barRows % 4 ? 1 : 0)
    const mid = Math.floor((n - 1) / 2)
    const placed = spans.filter((s) => s.kind === kind).map((s) => ({ s, x: columns(s, t0, now, w) }))
    const busy = new Array<boolean>(w).fill(false)
    for (const { x } of placed) busy.fill(true, x[0], x[1])
    const bars = emptyCells(w).map((cell, x) => (busy[x] ? barCell(kind) : cell))
    const labelled = [...bars]
    for (let a = 0; a < w; ) {
      if (!busy[a]) {
        a++
        continue
      }
      let b = a
      while (b < w && busy[b]) b++
      if (b - a >= 4) {
        const inSeg = placed.filter(({ x }) => x[0] < b && x[1] > a).map(({ s }) => s)
        const txt = [...fit(segmentText(kind, inSeg, t0, now), b - a)]
        txt.forEach((ch, j) => (labelled[a + j] = { ch, style: inBar(kind) }))
      }
      a = b
    }
    for (let r = 0; r < n; r++) {
      const gutter = r === mid ? fit(LANE_NAME[kind], LANE_GUTTER - 2) + ' │' : ' '.repeat(LANE_GUTTER - 1) + '│'
      lines.push([{ text: gutter, color: C.label }, ...merge(withMarks(r === mid ? labelled : bars, cols))])
    }
  })
  return [...lines, axis(LANE_GUTTER, w, `-${minutes(windowMs)}m`, title(windowMs), cols)]
}

/**
 * Gantt du temps par activité en exactement `rows` lignes : une bande colorée pour 1 ligne, sinon `rows - 1` lignes de
 * barres puis l'axe titré. `activities` : une ligne par span récent ; `lanes` : un couloir par catégorie (rendu
 * `activities` s'il reste moins de 4 lignes de barres). La fenêtre `[now - windowMs, now]` est fixe ; `marks` repères
 * verticaux `┊` la partagent en parts égales.
 */
export function ganttGraph(spans: GanttSpan[], now: number, width: number, rows: number, layout: GanttLayout, opts: GanttOptions = {}): Line[] {
  const windowMs = opts.windowMs ?? WINDOW_MS
  const marks = opts.marks ?? 0
  if (rows < 1) return []
  if (rows === 1) return [band(spans, now, width, windowMs, marks)]
  if (layout === 'lanes' && rows - 1 >= 4) return lanes(spans, now, width, rows, windowMs, marks)
  return activities(spans, now, width, rows, windowMs, marks)
}
