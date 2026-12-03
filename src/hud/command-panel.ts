// Panneau « Commande » du dashboard : texte complet et sortie d'une commande, lus à la demande par le processus principal.
// Tout le contenu vient du transcript : il n'entre dans le DOM que par `textContent` (jamais `innerHTML`), n'est pas gardé
// au-delà de l'affichage et ne doit jamais être journalisé.
import { fmtDur, hms } from '../../shared/format'
import { commandStatus, unavailableText } from '../../shared/command-text'
import type { CommandDetail, NeuralEvent } from '../../shared/types'

export interface CommandPanelMeta {
  /** libellé court de la commande (métadonnée de la liste) */
  label: string
  agentName?: string
  /**
   * Dernière activité d'une session dormante : une commande encore « en cours » ne se terminera plus (`fin non vue`,
   * durée arrêtée, sortie non relevée), comme dans la TUI et dans COMMANDES TERMINÉES.
   */
  dormantEnd?: number
  /** appelé par le bouton « Fermer » */
  onClose?: () => void
  /** boutons d'arrêt, absents quand l'arrêt n'est pas proposé (réglage, démo, session VS Code) */
  stop?: CommandStop
}

/** Entrées vers l'arrêt confirmé : la commande, et les commandes de son sous-agent s'il y en a un. */
export interface CommandStop {
  onCommand(): void
  onSubagent?(): void
}

type Doc = Pick<Document, 'createElement'>

function el<K extends keyof HTMLElementTagNameMap>(doc: Doc, tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag)
  e.className = className
  if (text !== undefined) e.textContent = text
  return e
}

/** En-tête (titre et bouton « Fermer », qui prend le focus) commun à tous les états du panneau. */
function head(doc: Doc, onClose?: () => void): { head: HTMLElement; close: HTMLButtonElement } {
  const h = el(doc, 'div', 'cmd-head')
  const close = el(doc, 'button', 'cmd-close', 'Fermer')
  close.type = 'button'
  close.title = 'Fermer (Échap)'
  if (onClose) close.addEventListener('click', onClose)
  h.append(el(doc, 'span', 'cmd-title', 'Commande'), close)
  return { head: h, close }
}

/** Boutons « Arrêter… » sous le contenu ; ils ouvrent le panneau d'arrêt, qui demande lui-même la confirmation. */
function stopActions(doc: Doc, stop: CommandStop | undefined): HTMLElement[] {
  if (!stop) return []
  const row = el(doc, 'div', 'stop-entry')
  const add = (text: string, fn: () => void) => {
    const b = el(doc, 'button', 'cmd-close', text)
    b.type = 'button'
    b.addEventListener('click', fn)
    row.append(b)
  }
  add('Arrêter cette commande…', stop.onCommand)
  if (stop.onSubagent) add('Arrêter les commandes du sous-agent…', stop.onSubagent)
  return [row]
}

function mount(host: HTMLElement, doc: Doc, onClose: (() => void) | undefined, ...body: HTMLElement[]): void {
  const { head: h, close } = head(doc, onClose)
  const box = el(doc, 'div', 'cmd-box')
  box.append(h, ...body)
  host.replaceChildren(box)
  close.focus()
}

/** Panneau ouvert, en attendant la lecture. */
export function renderCommandLoading(host: HTMLElement, meta: Pick<CommandPanelMeta, 'label' | 'onClose'>, doc: Doc = document): void {
  mount(host, doc, meta.onClose, el(doc, 'div', 'cmd-label', meta.label), el(doc, 'div', 'cmd-note', 'relevé…'))
}

/** Remplace le contenu de `host` par la vue de la commande (ou le motif d'indisponibilité). */
export function renderCommandPanel(host: HTMLElement, detail: CommandDetail, meta: CommandPanelMeta, doc: Doc = document): void {
  if ('unavailable' in detail) {
    mount(host, doc, meta.onClose, el(doc, 'div', 'cmd-label', meta.label), el(doc, 'div', 'cmd-note warn', `sortie indisponible : ${unavailableText(detail.unavailable)}`), ...stopActions(doc, meta.stop))
    return
  }
  // Mêmes textes que la TUI. En cours, pas de durée : le panneau n'est pas redessiné chaque seconde (elle serait figée).
  const st = commandStatus(detail, 0, meta.dormantEnd)
  const running = detail.state === 'running' && !st.lost
  const body: HTMLElement[] = [el(doc, 'pre', 'cmd-text', detail.command)]
  if (detail.commandHidden > 0) body.push(el(doc, 'div', 'cmd-note', `… ${detail.commandHidden} lignes de commande masquées`))
  const info = [
    `dossier ${detail.cwd}`,
    `début ${hms(detail.since)}`,
    ...(running ? [] : [`durée ${fmtDur(st.durationMs)}`]),
    st.state,
    ...(meta.agentName ? [`sous-agent ${meta.agentName}`] : [])
  ]
  const meta1 = el(doc, 'div', 'cmd-meta')
  meta1.append(...info.map((t) => el(doc, 'span', 'cmd-info', t)))
  body.push(meta1)
  if (detail.hiddenBefore > 0) body.push(el(doc, 'div', 'cmd-note', `… ${detail.hiddenBefore} lignes masquées au début`))
  if (st.note) body.push(el(doc, 'div', 'cmd-note warn', st.note))
  else if (!detail.lines.length) body.push(el(doc, 'div', 'cmd-note', '(aucune sortie)'))
  else body.push(el(doc, 'pre', 'cmd-out', detail.lines.join('\n')))
  mount(host, doc, meta.onClose, ...body, ...stopActions(doc, meta.stop))
}

/**
 * Relecture du panneau : une commande affichée « en cours » est relue une seule fois quand son appel se termine, comme
 * dans la TUI. Une relecture n'en déclenche jamais d'autre ; rien n'est relu si le panneau a été remplacé entre-temps
 * (`request` : numéro de la demande affichée).
 */
export class CommandReread {
  private watched: { sessionId: string; callId: string; request: number } | null = null

  /**
   * Après chaque affichage d'une lecture. `ended` : la fin de l'appel est déjà connue (reçue pendant la lecture) ;
   * `reread` : cet affichage est déjà la relecture. Rend vrai s'il faut relire tout de suite.
   */
  shown(sessionId: string, callId: string, request: number, detail: CommandDetail, opts: { lost: boolean; ended: boolean; reread: boolean }): boolean {
    this.watched = null
    if (opts.reread || opts.lost || 'unavailable' in detail || detail.state !== 'running') return false
    if (opts.ended) return true
    this.watched = { sessionId, callId, request }
    return false
  }

  /** Pour chaque événement reçu : vrai, une seule fois, si c'est la fin de l'appel affiché et que le panneau le montre encore. */
  onEvent(e: NeuralEvent, request: number): boolean {
    const w = this.watched
    if (!w || e.kind !== 'tool' || e.phase !== 'end' || e.sessionId !== w.sessionId || e.callId !== w.callId) return false
    this.watched = null
    return w.request === request
  }
}

/** Retire tout le contenu du panneau. */
export function closeCommandPanel(host: HTMLElement): void {
  host.replaceChildren()
}
