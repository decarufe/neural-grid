// Panneau « Arrêt » du dashboard : liste des processus candidats, confirmation explicite, compte rendu.
// Tout le contenu (ligne de commande comprise) n'entre dans le DOM que par `textContent`. Le renderer ne garde ni PID ni
// chemin : seuls des jetons à usage unique, reçus du processus principal, repartent vers lui. Rien n'est arrêté sans un
// clic sur le bouton explicite ; « Annuler » prend le focus à l'ouverture.
import { fmtDur } from '../../shared/format'
import { stripControls } from '../../shared/clean-text'
import { esc } from './html'
import { sourceOf, type CandidateView, type CandidatesResult, type StopReport, type StopTarget } from '../../shared/types'

// Mêmes textes que la TUI (`tui/ui/stop-lines.ts`).
const AGENT_WARNING = 'la session sera fermée ; le tour en cours est perdu'
const SHELL_WARNING = 'arrête toutes les commandes de ce shell'
const SUBAGENT_WARNING = 'le sous-agent continue : ses commandes arrêtées lui reviennent en échec'
const ALL_LABEL = "voir tous les processus de l'agent"

type Doc = Pick<Document, 'createElement'>

/** Réponse à afficher : le résultat du relevé, ou un refus local (réponse illisible, principal injoignable). */
export type StopView = CandidatesResult | { ok: false; reason: string }

export interface StopHandlers {
  /** jetons des processus cochés, dans l'ordre de la liste */
  onStop(tokens: string[]): void
  onCancel(): void
  onAll(): void
}

export interface StopPanelOpts {
  doc?: Doc
  /** cible choisie : ajoute la note du sous-agent ou de l'agent entier */
  target?: StopTarget['kind']
  /** la liste affichée est déjà celle de tous les processus de l'agent : pas de lien « voir tous… » */
  all?: boolean
}

/**
 * L'arrêt est proposé seulement si `commands.stop` est vrai, hors démo (le principal refuse de toute façon), pour une
 * session Copilot CLI ou Claude Code (pas VS Code, dont il n'y a pas de processus à viser).
 */
export function stopAvailable(sessionId: string, enabled: boolean, mode: string): boolean {
  return enabled && mode !== 'demo' && sourceOf(sessionId) !== 'vscode'
}

/** Bouton « Arrêter l'agent… » de l'en-tête de session (HTML échappé, seul l'identifiant de session porte) ; vide si non proposé. */
export function stopAgentButtonHtml(sessionId: string, enabled: boolean, mode: string): string {
  if (!stopAvailable(sessionId, enabled, mode)) return ''
  return `<button type="button" class="stop-agent" data-stop-agent="${esc(sessionId)}" title="Relever les processus de l'agent et choisir ceux à arrêter">Arrêter l'agent…</button>`
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag)
  e.className = className
  if (text !== undefined) e.textContent = text
  return e
}

function button(doc: Doc, className: string, text: string, onClick?: () => void): HTMLButtonElement {
  const b = el(doc, 'button', className, text)
  b.type = 'button'
  if (onClick) b.addEventListener('click', onClick)
  return b
}

/** Panneau affiché sur chaque hôte et ce qu'Échap / un clic sur le fond y déclenchent (aucun écouteur ne survit à un autre panneau). */
interface Active {
  box: HTMLElement
  onCancel?: () => void
}
const active = new WeakMap<HTMLElement, Active>()
const wired = new WeakSet<HTMLElement>()

/** Écouteurs posés une fois par hôte : ils ne font rien si le panneau d'arrêt n'est plus celui qui est affiché. */
function wire(host: HTMLElement): void {
  if (wired.has(host)) return
  wired.add(host)
  const current = (): Active | undefined => {
    const a = active.get(host)
    return a?.onCancel && host.childNodes[0] === a.box ? a : undefined
  }
  host.addEventListener('keydown', (e) => {
    const a = current()
    if (!a || e.key !== 'Escape') return
    e.preventDefault?.()
    e.stopPropagation()
    a.onCancel!()
  })
  host.addEventListener('click', (e) => {
    // clic sur le fond (hors du panneau) : la cible est l'hôte lui-même ; un clic dans le panneau remonte avec une autre cible
    if (e.target === host) current()?.onCancel!()
  })
}

function mount(host: HTMLElement, doc: Doc, body: HTMLElement[], onCancel: (() => void) | undefined, focus?: HTMLElement): void {
  const head = el(doc, 'div', 'cmd-head')
  head.append(el(doc, 'span', 'cmd-title', 'Arrêt'))
  const box = el(doc, 'div', 'cmd-box stop-box')
  box.append(head, ...body)
  host.replaceChildren(box)
  active.set(host, { box, onCancel })
  wire(host)
  focus?.focus()
}

/** Relevé ou arrêt en cours ; « Annuler » (avec le focus) seulement si `onCancel` est donné. */
export function renderStopLoading(host: HTMLElement, text: string, onCancel?: () => void, doc: Doc = document): void {
  const note = el(doc, 'div', 'cmd-note', text)
  if (!onCancel) return mount(host, doc, [note], undefined)
  const cancel = button(doc, 'cmd-close', 'Annuler', onCancel)
  mount(host, doc, [note, cancel], onCancel, cancel)
}

const desc = (n: number): string => `+${n} ${n === 1 ? 'descendant' : 'descendants'}`

function candidateRow(doc: Doc, c: CandidateView, box: HTMLInputElement): HTMLElement {
  const row = el(doc, 'div', 'stop-row')
  const pick = el(doc, 'label', 'stop-pick')
  pick.append(box, el(doc, 'b', 'stop-pid', String(c.pid)), el(doc, 'span', 'stop-name', stripControls(c.name)), el(doc, 'span', 'cmd-info', `lancé il y a ${fmtDur(c.ageMs)}`))
  if (c.descendants > 0) pick.append(el(doc, 'span', 'cmd-info', desc(c.descendants)))
  row.append(pick, el(doc, 'pre', 'cmd-text stop-cmd', stripControls(c.cmd)))
  if (c.warning) row.append(el(doc, 'div', 'cmd-note warn', c.warning === 'shell' ? SHELL_WARNING : AGENT_WARNING))
  return row
}

/**
 * Liste des candidats, une case par processus (cochée si présélectionné) et le bouton explicite d'arrêt, désactivé sans
 * case cochée. `now` n'est pas utilisé : l'âge est celui du relevé. Échap et un clic hors du panneau appellent `onCancel`.
 */
export function renderStopPanel(host: HTMLElement, result: StopView, _now: number, handlers: StopHandlers, opts: StopPanelOpts = {}): void {
  const doc = opts.doc ?? document
  const cancel = button(doc, 'cmd-close', 'Annuler', handlers.onCancel)
  if (!result.ok) {
    mount(host, doc, [el(doc, 'div', 'cmd-note warn', `arrêt impossible : ${stripControls(result.reason)}`), cancel], handlers.onCancel, cancel)
    return
  }
  const cands = result.candidates
  const body: HTMLElement[] = []
  const stop = button(doc, 'stop-go', 'Arrêter')
  const boxes = cands.map((c) => {
    const b = doc.createElement('input')
    b.type = 'checkbox'
    b.checked = c.preselected
    b.addEventListener('change', refresh)
    return b
  })
  function refresh(): void {
    const chosen = cands.filter((_, i) => boxes[i].checked)
    stop.disabled = chosen.length === 0
    stop.textContent = chosen.length === 0 ? 'Arrêter' : chosen.length === 1 ? `Arrêter le processus ${chosen[0].pid}` : `Arrêter ${chosen.length} processus`
  }
  stop.addEventListener('click', () => {
    const tokens = cands.filter((_, i) => boxes[i].checked).map((c) => c.token)
    if (tokens.length) handlers.onStop(tokens)
  })
  if (!cands.length) body.push(el(doc, 'div', 'cmd-note', 'aucun processus correspondant'))
  cands.forEach((c, i) => body.push(candidateRow(doc, c, boxes[i])))
  const notes = new Set<string>()
  if (opts.target === 'subagent') notes.add(SUBAGENT_WARNING)
  if (opts.target === 'agent') notes.add(AGENT_WARNING)
  for (const n of notes) body.push(el(doc, 'div', 'cmd-note warn', n))
  const actions = el(doc, 'div', 'stop-actions')
  actions.append(cancel)
  if (cands.length) actions.append(stop)
  if (!opts.all) actions.append(button(doc, 'stop-all', ALL_LABEL, handlers.onAll))
  body.push(actions)
  refresh()
  mount(host, doc, body, handlers.onCancel, cancel)
}

/** Compte rendu de l'arrêt, mêmes textes que la TUI ; « Fermer » prend le focus. */
export function renderStopReport(host: HTMLElement, report: StopReport, opts: { doc?: Doc; onClose?: () => void } = {}): void {
  const doc = opts.doc ?? document
  const body: HTMLElement[] = []
  if (report.changed) body.push(el(doc, 'div', 'cmd-note warn', "le processus a changé depuis la confirmation : rien n'a été arrêté"))
  else if (report.stopped > 0) body.push(el(doc, 'div', 'cmd-note ok', `${report.stopped} ${report.stopped === 1 ? 'processus arrêté' : 'processus arrêtés'}`))
  else if (!report.failures.length) body.push(el(doc, 'div', 'cmd-note', 'aucun processus arrêté'))
  for (const f of report.failures) body.push(el(doc, 'div', 'cmd-note warn', `${f.pid} : ${stripControls(f.reason)}`))
  const close = button(doc, 'cmd-close', 'Fermer', opts.onClose)
  close.title = 'Fermer (Échap)'
  body.push(close)
  mount(host, doc, body, opts.onClose, close)
}
