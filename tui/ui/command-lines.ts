// Vue des commandes d'une session : liste (en cours, terminées) et vue d'une commande (texte complet et sortie), en lignes stylées.
// Le texte complet et la sortie viennent d'une lecture à la demande (`Feed.commandDetail`) : ils ne sont jamais gardés ici.
import { fmtDur, hms } from '../../shared/format'
import { unavailableText } from '../../shared/command-text'
import type { CommandDetail, CommandView } from '../../shared/types'
import type { CommandRec } from '../../src/state'
import { C, SELECTED_BG, clipLine, fit, lineWidth, type Line, type Seg } from './lines'
import { stripControls } from './line-view'

export interface CommandList {
  running: CommandRec[]
  done: CommandRec[]
}

const DUR_WIDTH = 8
const AGENT_MAX = 16

/** Texte d'une seule ligne : caractères de contrôle retirés, espaces (retours à la ligne, tabulations) ramenés à un. */
const oneLine = (s: string): string => stripControls(s).replace(/\s+/g, ' ').trim()

/**
 * Liste à afficher. Une session dormante n'exécute plus rien : ses commandes sans fin vues passent dans TERMINÉES, avec
 * la fin à sa dernière activité et sans résultat (icône `?`).
 */
export function commandListFor(list: CommandList, dormant: boolean, lastActivity: number): CommandList {
  if (!dormant || !list.running.length) return list
  const ended = list.running.map((c): CommandRec => ({ ...c, end: Math.max(c.since, lastActivity), success: null }))
  return { running: [], done: [...ended, ...list.done].sort((a, b) => b.end! - a.end!) }
}

function icon(c: CommandRec): Seg {
  if (c.end === null) return { text: '❯', color: C.working }
  if (c.success === true) return { text: '✓', color: C.done }
  if (c.success === false) return { text: '✗', color: C.alert }
  return { text: '?', color: C.idle }
}

/** Indice (dans les lignes de `commandListLines`) de la ligne du choix `cursor`, pour la garder visible. */
export function commandCursorLine(list: CommandList, cursor: number): number {
  let line = 2
  if (list.running.length) {
    if (cursor < list.running.length) return line + 1 + cursor
    line += list.running.length + 2
  }
  return line + 1 + (cursor - list.running.length)
}

/** `canStop` : propose `[s] arrêter` dans l'en-tête (l'arrêt lui-même n'est pas câblé ici). */
export function commandListLines(list: CommandList, agents: (id: string) => string | undefined, cursor: number, now: number, width: number, canStop: boolean): Line[] {
  const keys = `  [↑↓] choisir  [Entrée] voir${canStop ? '  [s] arrêter' : ''}  [Échap] fermer`
  const out: Line[] = [clipLine([{ text: 'COMMANDES', color: C.title, bold: true }, { text: keys, color: C.label }], width), []]
  const names = new Map<string, string>()
  for (const c of [...list.running, ...list.done]) {
    const n = c.agentId ? agents(c.agentId) : undefined
    if (n) names.set(c.callId, oneLine(n))
  }
  const agentW = Math.min(AGENT_MAX, Math.max(0, ...[...names.values()].map((n) => [...n].length)))
  const labelW = Math.max(8, width - (3 + 1 + 1 + 1 + DUR_WIDTH) - (agentW ? 2 + agentW : 0))
  const row = (c: CommandRec, selected: boolean): Line => {
    const bg = selected ? SELECTED_BG : undefined
    const name = names.get(c.callId)
    const segs: Seg[] = [
      { text: selected ? ' ▸ ' : '   ', color: C.title },
      icon(c),
      { text: ' ' },
      { text: fit(oneLine(c.label), labelW), color: C.text, bold: selected },
      { text: ' ' + fit(fmtDur((c.end ?? now) - c.since), DUR_WIDTH, 'right'), color: c.end === null ? C.waiting : C.label },
      ...(name ? [{ text: '  ' + [...name].slice(0, AGENT_MAX).join(''), color: C.label }] : [])
    ].map((s) => (bg ? { ...s, bg } : s))
    if (bg) segs.push({ text: ' '.repeat(Math.max(0, width - lineWidth(segs))), bg })
    return clipLine(segs, width)
  }
  const group = (title: string, items: CommandRec[], first: number) => {
    if (!items.length) return
    if (out.length > 2) out.push([])
    out.push([{ text: title, color: C.label, bold: true }])
    items.forEach((c, i) => out.push(row(c, first + i === cursor)))
  }
  group('EN COURS', list.running, 0)
  group('TERMINÉES', list.done, list.running.length)
  if (!list.running.length && !list.done.length) out.push([{ text: 'Aucune commande dans cette session.', color: C.label }])
  return out
}

const STATE_TEXT: Record<CommandView['state'], string> = { running: 'en cours', ok: 'terminée', failed: 'échec', interrupted: 'interrompue' }

function stateText(d: CommandView): string {
  const code = d.exitCode !== undefined ? ` (code ${d.exitCode})` : ''
  return d.state === 'running' || d.state === 'interrupted' ? STATE_TEXT[d.state] : STATE_TEXT[d.state] + code
}

/** Texte sans séquence de terminal ni tabulation, replié par morceaux de `width` caractères, ligne de départ par ligne de départ. */
function wrap(text: string, width: number): string[] {
  const out: string[] = []
  for (const raw of text.split('\n')) {
    const chars = [...stripControls(raw).replace(/\t/g, '    ').replace(/\r/g, '')]
    if (!chars.length) out.push('')
    for (let i = 0; i < chars.length; i += width) out.push(chars.slice(i, i + width).join(''))
  }
  return out
}

const viewTitle = (): Line => [{ text: 'COMMANDE', color: C.title, bold: true }, { text: '  [↑↓] défiler  [Échap] retour', color: C.label }]

/** Vue d'une commande pendant la lecture. */
export function commandLoadingLines(): Line[] {
  return [viewTitle(), [], [{ text: 'relevé…', color: C.label }]]
}

/**
 * Vue d'une commande : en-tête (texte complet, dossier, début, durée, état), puis la sortie ; aucune ligne plus large que `width`.
 * `dormantEnd` (dernière activité d'une session dormante) : une commande que le lecteur dit encore en cours ne se terminera plus,
 * comme dans la liste : état `fin non vue`, durée arrêtée à `dormantEnd`, sortie non relevée.
 */
export function commandViewLines(detail: CommandDetail, agentName: string | undefined, now: number, width: number, dormantEnd?: number): Line[] {
  const w = Math.max(1, width)
  const title = clipLine(viewTitle(), w)
  if ('unavailable' in detail) return [title, [], [{ text: `sortie indisponible : ${unavailableText(detail.unavailable)}`, color: C.waiting }]].map((l) => clipLine(l, w))
  const lost = detail.state === 'running' && dormantEnd !== undefined
  const duration = lost ? dormantEnd - detail.since : detail.state === 'running' ? now - detail.since : detail.durationMs
  const out: Line[] = [title, []]
  for (const l of wrap(detail.command, w)) out.push([{ text: l, color: C.text, bold: true }])
  if (detail.commandHidden > 0) out.push([{ text: `… ${detail.commandHidden} lignes de commande masquées`, color: C.label }])
  out.push(clipLine([{ text: `dossier ${oneLine(detail.cwd)}`, color: C.label }], w))
  out.push(clipLine([{ text: `début ${hms(detail.since)} · durée ${fmtDur(Math.max(0, duration))} · ${lost ? 'fin non vue' : stateText(detail)}`, color: C.label }], w))
  if (agentName) out.push(clipLine([{ text: `sous-agent ${oneLine(agentName)}`, color: C.label }], w))
  out.push([])
  if (detail.hiddenBefore > 0) out.push([{ text: `… ${detail.hiddenBefore} lignes masquées au début`, color: C.label }])
  if (lost) out.push([{ text: 'sortie non relevée (session inactive)', color: C.waiting }])
  else if (detail.state === 'running') out.push([{ text: 'sortie disponible à la fin de la commande', color: C.waiting }])
  else if (!detail.lines.length) out.push([{ text: '(aucune sortie)', color: C.label }])
  else for (const l of detail.lines) for (const part of wrap(l, Infinity)) out.push(clipLine([{ text: part, color: C.text }], w))
  return out
}
