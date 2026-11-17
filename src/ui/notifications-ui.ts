import { SEVERITY_COLOR } from '../settings'
import type { Notice, NotificationCenter } from '../notifications'

/** Popups affichés en même temps ; les suivants sont résumés par « +N ». */
export const MAX_POPUPS = 5

const p2 = (n: number) => String(n).padStart(2, '0')
function clock(ts: number): string {
  const d = new Date(ts)
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
}

function button(label: string, title: string, cls = ''): HTMLButtonElement {
  const b = document.createElement('button')
  b.textContent = label
  b.title = title
  if (cls) b.className = cls
  return b
}

/**
 * Popups persistants (acquittement par « OK ») et panneau de liste des notifications.
 * Tout contenu dynamique passe par textContent.
 */
export class NotificationsUi {
  private popups = document.getElementById('toasts')!
  private panel = document.getElementById('notifs')!
  private listEl = document.getElementById('nt-list')!
  private badge = document.getElementById('notif-badge')!
  private shown = new Map<number, HTMLElement>()
  private more: HTMLElement | null = null

  /** appelé quand l'utilisateur veut voir la session concernée */
  onFocus?: (sessionId: string) => void

  constructor(private center: NotificationCenter) {
    center.onChange(() => this.render())
    document.getElementById('btn-notifs')!.addEventListener('click', () => this.toggle())
    document.getElementById('nt-close')!.addEventListener('click', () => this.close())
    document.getElementById('nt-ackall')!.addEventListener('click', () => center.ackAll())
    document.getElementById('nt-clear')!.addEventListener('click', () => center.clear())
    this.listEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-session]') as HTMLElement | null
      if (b?.dataset.session) this.onFocus?.(b.dataset.session)
    })
    this.render()
  }

  get isOpen(): boolean {
    return !this.panel.classList.contains('hidden')
  }

  toggle() {
    this.panel.classList.toggle('hidden', this.isOpen)
    this.render()
  }

  close() {
    this.panel.classList.add('hidden')
  }

  private render() {
    this.renderPopups()
    this.renderBadge()
    if (this.isOpen) this.renderList()
  }

  private renderBadge() {
    const n = this.center.pending.length
    this.badge.textContent = String(n)
    this.badge.classList.toggle('hidden', n === 0)
  }

  private renderPopups() {
    const pending = this.center.pending
    const visible = pending.slice(-MAX_POPUPS)
    const keep = new Set(visible.map((n) => n.id))
    for (const [id, el] of this.shown)
      if (!keep.has(id)) {
        el.remove()
        this.shown.delete(id)
      }
    for (const n of visible) if (!this.shown.has(n.id)) this.shown.set(n.id, this.popup(n))
    // Ordre d'affichage : de la plus ancienne (en haut) à la plus récente
    for (const n of visible) this.popups.append(this.shown.get(n.id)!)
    const hidden = pending.length - visible.length
    if (pending.length > 1) {
      if (!this.more) {
        this.more = document.createElement('div')
        this.more.className = 'toast sticky more'
        const text = document.createElement('span')
        text.className = 'tx'
        const all = button('TOUT ACQUITTER', 'Acquitter toutes les notifications', 'nt-ok')
        all.addEventListener('click', () => this.center.ackAll())
        this.more.append(text, all)
      }
      this.more.firstElementChild!.textContent = hidden > 0 ? `+${hidden} autre${hidden > 1 ? 's' : ''}` : `${pending.length} notifications`
      this.popups.append(this.more)
    } else {
      this.more?.remove()
      this.more = null
    }
  }

  private popup(n: Notice): HTMLElement {
    const el = document.createElement('div')
    el.className = 'toast sticky'
    el.style.setProperty('--c', SEVERITY_COLOR[n.severity])
    const text = document.createElement('span')
    text.className = 'tx'
    text.textContent = n.text
    el.append(text)
    if (n.sessionId) {
      // Un clic sur le texte amène sur la session concernée et acquitte
      const id = n.sessionId
      text.classList.add('click')
      text.title = 'Voir la session'
      text.addEventListener('click', () => {
        this.onFocus?.(id)
        this.center.ack(n.id)
      })
    }
    const ok = button('OK', 'Acquitter', 'nt-ok')
    ok.addEventListener('click', () => this.center.ack(n.id))
    el.append(ok)
    return el
  }

  private renderList() {
    const rows = [...this.center.list].reverse().map((n) => {
      const row = document.createElement('div')
      row.className = 'nt-row' + (n.acked ? '' : ' new')
      row.style.setProperty('--c', SEVERITY_COLOR[n.severity])
      const t = document.createElement('em')
      t.textContent = clock(n.ts)
      const tx = document.createElement('span')
      tx.textContent = n.text
      row.append(t, tx)
      if (n.sessionId) {
        const see = button('VOIR', 'Voir la session')
        see.dataset.session = n.sessionId
        row.append(see)
      }
      if (!n.acked) {
        const ok = button('OK', 'Acquitter', 'nt-ok')
        ok.addEventListener('click', () => this.center.ack(n.id))
        row.append(ok)
      }
      return row
    })
    if (!rows.length) {
      const empty = document.createElement('div')
      empty.className = 'nt-empty'
      empty.textContent = 'Aucune notification'
      rows.push(empty)
    }
    this.listEl.replaceChildren(...rows)
  }
}
