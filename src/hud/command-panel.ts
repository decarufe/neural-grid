// Panneau « Commande » du dashboard : texte complet et sortie d'une commande, lus à la demande par le processus principal.
// Tout le contenu vient du transcript : il n'entre dans le DOM que par `textContent` (jamais `innerHTML`), n'est pas gardé
// au-delà de l'affichage et ne doit jamais être journalisé.
import { fmtDur, hms } from '../../shared/format'
import { unavailableText } from '../../shared/command-text'
import type { CommandDetail, CommandView } from '../../shared/types'

export interface CommandPanelMeta {
  /** libellé court de la commande (métadonnée de la liste) */
  label: string
  agentName?: string
  now: number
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

/** Mêmes textes d'état que la TUI. */
const STATE_TEXT: Record<CommandView['state'], string> = { running: 'en cours', ok: 'terminée', failed: 'échec', interrupted: 'interrompue' }

function stateText(d: CommandView): string {
  const code = d.exitCode !== undefined ? ` (code ${d.exitCode})` : ''
  return d.state === 'running' || d.state === 'interrupted' ? STATE_TEXT[d.state] : STATE_TEXT[d.state] + code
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
  const duration = detail.state === 'running' ? meta.now - detail.since : detail.durationMs
  const body: HTMLElement[] = [el(doc, 'pre', 'cmd-text', detail.command)]
  if (detail.commandHidden > 0) body.push(el(doc, 'div', 'cmd-note', `… ${detail.commandHidden} lignes de commande masquées`))
  const info = [
    `dossier ${detail.cwd}`,
    `début ${hms(detail.since)}`,
    `durée ${fmtDur(Math.max(0, duration))}`,
    stateText(detail),
    ...(meta.agentName ? [`sous-agent ${meta.agentName}`] : [])
  ]
  const meta1 = el(doc, 'div', 'cmd-meta')
  meta1.append(...info.map((t) => el(doc, 'span', 'cmd-info', t)))
  body.push(meta1)
  if (detail.hiddenBefore > 0) body.push(el(doc, 'div', 'cmd-note', `… ${detail.hiddenBefore} lignes masquées au début`))
  if (detail.state === 'running') body.push(el(doc, 'div', 'cmd-note warn', 'sortie disponible à la fin de la commande'))
  else if (!detail.lines.length) body.push(el(doc, 'div', 'cmd-note', '(aucune sortie)'))
  else body.push(el(doc, 'pre', 'cmd-out', detail.lines.join('\n')))
  mount(host, doc, meta.onClose, ...body, ...stopActions(doc, meta.stop))
}

/** Retire tout le contenu du panneau. */
export function closeCommandPanel(host: HTMLElement): void {
  host.replaceChildren()
}
