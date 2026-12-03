// Arrêt depuis la TUI : cible, candidats, confirmation, compte rendu, en lignes stylées. Fonctions pures ; l'état vit dans `app.tsx`.
// Rien ici ne lit ni ne garde de processus : tout vient de `Feed.processCandidates` / `Feed.stopProcesses`, jetons compris.
import { fmtDur } from '../../shared/format'
import type { CandidateView, CandidatesResult, StopReport, StopTarget } from '../../shared/types'
import type { CommandRec } from '../../src/state'
import { C, SELECTED_BG, clipLine, lineWidth, type Line, type Seg } from './lines'
import { stripControls } from './line-view'

export interface StopTargetOption {
  label: string
  target: StopTarget
}

export type StopStep =
  | { step: 'target'; options: StopTargetOption[]; cursor: number }
  | { step: 'loading' }
  | { step: 'candidates'; result: CandidatesResult; checked: Set<number>; cursor: number }
  | { step: 'confirm'; chosen: CandidateView[]; target: StopTarget['kind'] }
  | { step: 'report'; report: StopReport }

const AGENT_WARNING = 'la session sera fermée ; le tour en cours est perdu'
const SHELL_WARNING = 'arrête toutes les commandes de ce shell'
const SUBAGENT_WARNING = 'le sous-agent continue : ses commandes arrêtées lui reviennent en échec'
const ALL_HINT = "[t] voir tous les processus de l'agent"
const NAME_MAX = 40
const CMD_MAX = 1000

/** Texte d'une seule ligne : caractères de contrôle retirés, espaces (retours à la ligne, tabulations) ramenés à un. */
const oneLine = (s: string): string => stripControls(String(s)).replace(/\s+/g, ' ').trim()

const clipText = (s: string, max: number): string => {
  const chars = [...s]
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : s
}

/** Texte replié par morceaux de `width` caractères. */
function wrap(text: string, width: number): string[] {
  const chars = [...text]
  const out: string[] = []
  for (let i = 0; i < chars.length; i += width) out.push(chars.slice(i, i + width).join(''))
  return out.length ? out : ['']
}

const AGENT_OPTION: StopTargetOption = { label: `l'agent entier (${AGENT_WARNING})`, target: { kind: 'agent' } }

/** Session sans commande : la seule cible proposée est l'agent entier (comme le bouton « Arrêter l'agent… » du dashboard). */
export function agentStopOptions(): StopTargetOption[] {
  return [AGENT_OPTION]
}

/** Les cibles proposées pour la commande choisie : elle seule, les commandes de son sous-agent (s'il en a un), l'agent entier. */
export function stopTargetOptions(call: CommandRec, agentName: string | undefined): StopTargetOption[] {
  const out: StopTargetOption[] = [{ label: 'cette commande', target: { kind: 'command', callId: call.callId } }]
  if (call.agentId) {
    const name = clipText(oneLine(agentName ?? call.agentId), NAME_MAX)
    out.push({ label: `les commandes du sous-agent ${name}`, target: { kind: 'subagent', agentId: call.agentId } })
  }
  out.push(AGENT_OPTION)
  return out
}

const candidatesOf = (s: StopStep): CandidateView[] => (s.step === 'candidates' && s.result.ok ? s.result.candidates : [])

/** Déplace le curseur de l'étape cible ou candidats, borné à ses lignes ; les autres étapes sont rendues telles quelles. */
export function moveStop(s: StopStep, dir: 1 | -1): StopStep {
  const count = s.step === 'target' ? s.options.length : candidatesOf(s).length
  if ((s.step !== 'target' && s.step !== 'candidates') || count === 0) return s
  const cursor = Math.max(0, Math.min(count - 1, s.cursor + dir))
  return cursor === s.cursor ? s : { ...s, cursor }
}

/** Coche ou décoche le candidat sous le curseur (le Set d'origine n'est pas modifié). */
export function toggleStop(s: StopStep): StopStep {
  const c = candidatesOf(s)[s.step === 'candidates' ? s.cursor : 0]
  if (s.step !== 'candidates' || !c) return s
  const checked = new Set(s.checked)
  if (!checked.delete(c.pid)) checked.add(c.pid)
  return { ...s, checked }
}

/** Candidats cochés, dans l'ordre de la liste. */
export function stopChosen(s: StopStep): CandidateView[] {
  return s.step === 'candidates' ? candidatesOf(s).filter((c) => s.checked.has(c.pid)) : []
}

const fmtDesc = (n: number, plus: boolean): string => (n <= 0 ? '' : `${plus ? '+' : 'et '}${n} ${n === 1 ? 'descendant' : 'descendants'}`)

function header(title: string, keys: string, width: number): Line {
  return clipLine([{ text: title, color: C.title, bold: true }, { text: keys ? '  ' + keys : '', color: C.label }], width)
}

/** Lignes visées au plus pour un processus à la confirmation (la ligne de commande complète se lit à l'étape des candidats). */
const CONFIRM_ENTRY_LINES = 3

/** Une entrée de confirmation : seul le texte de la commande est coupé (`…`), jamais le suffixe durée et descendants. */
function entryParts(c: CandidateView, w: number) {
  const desc = fmtDesc(c.descendants, false)
  const head = `Arrêter ${c.pid} ${clipText(oneLine(c.name), NAME_MAX)} « `
  const tail = ` » — lancé il y a ${fmtDur(c.ageMs)}${desc ? ` — ${desc}` : ''} ?`
  const cmd = clipText(oneLine(c.cmd), CMD_MAX)
  const fixed = [...head].length + [...tail].length
  const minLines = Math.ceil((fixed + (cmd ? 1 : 0)) / w)
  return { head, tail, cmd, fixed, minLines, cap: Math.max(CONFIRM_ENTRY_LINES, minLines) }
}

/** Les lignes de l'entrée en `maxLines` lignes au plus (commande coupée par `…` si besoin) ; `null` si même la commande réduite à `…` ne tient pas. */
function entryLines(p: ReturnType<typeof entryParts>, w: number, maxLines: number): Line[] | null {
  const chars = [...p.cmd]
  const budget = maxLines * w - p.fixed
  let cmd = p.cmd
  if (chars.length > budget) {
    if (budget < 1) return null
    cmd = chars.slice(0, budget - 1).join('') + '…'
  }
  return wrap(p.head + cmd + p.tail, w).map((part): Line => [{ text: part, color: C.text, bold: true }])
}

/**
 * Confirmation : d'abord, jamais défilable, la question avec `o / N` et toutes les mises en garde ; puis un bloc par processus,
 * borné à la hauteur restante, suivi de `… et K autres processus`. Chaque bloc affiché garde sa durée et ses descendants (seule la
 * commande est coupée). `fits` est faux quand l'en-tête et au moins un bloc ainsi réduit ne tiennent pas : `o` ne doit alors
 * pas confirmer (rien d'invisible).
 */
function confirmLayout(s: StopStep & { step: 'confirm' }, w: number, height: number): { lines: Line[]; fits: boolean } {
  const text = (t: string, color: string = C.text, bold = false): Line[] => wrap(t, w).map((part) => [{ text: part, color, bold }])
  const n = s.chosen.length
  const notes = new Set<string>()
  if (s.target === 'subagent') notes.add(SUBAGENT_WARNING)
  for (const c of s.chosen) {
    if (c.warning === 'shell') notes.add(SHELL_WARNING)
    if (c.warning === 'agent') notes.add(AGENT_WARNING)
  }
  if (s.target === 'agent') notes.add(AGENT_WARNING)
  const head: Line[] = [...text(`Arrêter ${n === 1 ? 'ce processus' : `ces ${n} processus`} ?  o / N`, C.title, true)]
  for (const note of notes) head.push(...text(note, C.waiting))
  const parts = s.chosen.map((c) => entryParts(c, w))
  const room = height - head.length
  const lines: Line[] = [...head]
  const full = parts.map((p) => entryLines(p, w, p.cap) ?? [])
  if (full.reduce((k, e) => k + e.length, 0) <= room) {
    for (const e of full) lines.push(...e)
    return { lines, fits: true }
  }
  let left = room - (n > 1 ? 1 : 0) // une ligne reste pour « … et K autres processus »
  let shown = 0
  for (const p of parts) {
    const max = Math.min(p.cap, left)
    if (max < p.minLines) break
    const e = entryLines(p, w, max)
    if (!e) break
    lines.push(...e)
    left -= e.length
    shown++
  }
  if (shown === 0) {
    const msg = wrap('terminal trop petit pour confirmer : agrandissez le terminal (toute touche revient aux candidats)', w)
    return { lines: msg.map((part): Line => [{ text: part, color: C.alert }]), fits: false }
  }
  const more = n - shown
  if (more > 0) lines.push([{ text: `… et ${more} autre${more > 1 ? 's' : ''} processus`, color: C.label }])
  return { lines, fits: true }
}

/** La confirmation tient-elle dans `height` lignes (question, `o / N`, mises en garde et au moins un processus visibles) ? */
export function confirmFits(s: StopStep, width: number, height: number): boolean {
  return s.step === 'confirm' && confirmLayout(s, Math.max(1, width), height).fits
}

interface Built {
  lines: Line[]
  cursorLine: number
}

function build(s: StopStep, width: number, height: number): Built {
  const w = Math.max(1, width)
  const text = (t: string, color: string = C.text, bold = false): Line[] => wrap(t, w).map((part) => [{ text: part, color, bold }])
  switch (s.step) {
    case 'target': {
      const lines: Line[] = [header('ARRÊTER', '[↑↓] choisir  [Entrée] relever les processus  [Échap] fermer', w), []]
      s.options.forEach((o, i) => {
        const bg = i === s.cursor ? SELECTED_BG : undefined
        const segs: Seg[] = [{ text: i === s.cursor ? ' ▸ ' : '   ', color: C.title }, { text: o.label, color: C.text, bold: i === s.cursor }].map((x) => (bg ? { ...x, bg } : x))
        if (bg) segs.push({ text: ' '.repeat(Math.max(0, w - lineWidth(segs))), bg })
        lines.push(clipLine(segs, w))
      })
      return { lines, cursorLine: 2 + s.cursor }
    }
    case 'loading':
      return { lines: [header('ARRÊT', '[Échap] fermer', w), [], [{ text: 'relevé des processus…', color: C.label }]], cursorLine: 0 }
    case 'candidates': {
      if (!s.result.ok) return { lines: [header('ARRÊT', '[Échap] fermer', w), [], ...text(`arrêt impossible : ${oneLine(s.result.reason)}`, C.alert)], cursorLine: 0 }
      const lines: Line[] = [header('ARRÊT', '[↑↓] choisir  [Espace] cocher  [Entrée] continuer  [Échap] fermer', w), []]
      const cands = s.result.candidates
      if (!cands.length) {
        lines.push(...text('aucun processus correspondant', C.waiting), [], [{ text: ALL_HINT, color: C.label }])
        return { lines, cursorLine: 0 }
      }
      let cursorLine = 2
      cands.forEach((c, i) => {
        const sel = i === s.cursor
        if (sel) cursorLine = lines.length
        const bg = sel ? SELECTED_BG : undefined
        const desc = fmtDesc(c.descendants, true)
        const segs: Seg[] = [
          { text: sel ? ' ▸ ' : '   ', color: C.title },
          { text: `[${s.checked.has(c.pid) ? 'x' : ' '}] ${c.pid} `, color: C.text, bold: sel },
          { text: oneLine(c.name), color: C.text, bold: sel },
          { text: `  lancé il y a ${fmtDur(c.ageMs)}`, color: C.label },
          ...(desc ? [{ text: '  ' + desc, color: C.label }] : [])
        ].map((x) => (bg ? { ...x, bg } : x))
        if (bg) segs.push({ text: ' '.repeat(Math.max(0, w - lineWidth(segs))), bg })
        lines.push(clipLine(segs, w))
        lines.push(clipLine([{ text: '     ' + oneLine(c.cmd), color: C.label }], w))
        if (c.warning) lines.push(clipLine([{ text: '     ⚠ ' + (c.warning === 'shell' ? SHELL_WARNING : AGENT_WARNING), color: C.waiting }], w))
      })
      lines.push([], [{ text: ALL_HINT, color: C.label }])
      return { lines, cursorLine }
    }
    case 'confirm':
      return { lines: confirmLayout(s, w, height).lines, cursorLine: 0 }
    case 'report': {
      const r = s.report
      const lines: Line[] = [header('ARRÊT', '[Échap] fermer', w), []]
      if (r.changed) lines.push(...text("le processus a changé depuis la confirmation : rien n'a été arrêté", C.waiting))
      else if (r.stopped > 0) lines.push(...text(`${r.stopped} ${r.stopped === 1 ? 'processus arrêté' : 'processus arrêtés'}`, C.done))
      else if (!r.failures.length) lines.push(...text('aucun processus arrêté', C.label))
      for (const f of r.failures) lines.push(...text(`${f.pid} : ${oneLine(f.reason)}`, C.alert))
      return { lines, cursorLine: 0 }
    }
  }
}

/** Lignes de l'étape courante de l'arrêt ; aucune n'est plus large que `width`. */
export function stopLines(s: StopStep, width: number, height = Infinity): Line[] {
  return build(s, width, height).lines
}

/** Indice (dans `stopLines`) de la ligne du curseur, pour la garder visible. */
export function stopCursorLine(s: StopStep, width: number): number {
  return build(s, width, Infinity).cursorLine
}
