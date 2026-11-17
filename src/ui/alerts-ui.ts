import type { AlertManager, AlertSink, AlertView } from '../alerts'
import { SEVERITY_COLOR, type SettingsStore, type Severity } from '../settings'
import type { Store } from '../state'

const REASON_TEXT = { permission: 'attend une PERMISSION', question: 'pose une QUESTION' } as const
const MAX_TOASTS = 5
const TOAST_MS = 5000

function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Affichage des alertes : écran « red alert » (vignette rouge pulsante, bandeau de danger, minuteur par session,
 * acquittement) et petites notifications pour les événements moins graves. Tout contenu dynamique passe par textContent.
 */
export class AlertsUi implements Pick<AlertSink, 'toast'> {
  private overlay = document.getElementById('redalert')!
  private list = document.getElementById('ra-list')!
  private toasts = document.getElementById('toasts')!
  private alerts: AlertView[] = []

  /** appelé quand l'utilisateur veut voir la session qui attend */
  onFocus?: (sessionId: string) => void

  constructor(private store: Store, private settings: SettingsStore, private manager: () => AlertManager) {
    document.getElementById('ra-ack')!.addEventListener('click', () => this.manager().ack())
    this.list.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-id]') as HTMLElement | null
      if (!b?.dataset.id) return
      this.onFocus?.(b.dataset.id)
      this.manager().ack()
    })
    // Le minuteur avance même sans nouvel événement
    setInterval(() => this.refreshTimers(), 500)
    settings.onChange(() => this.render())
  }

  /** L'écran rouge est-il affiché ? (sert à réserver Entrée / Échap à l'acquittement) */
  get visible(): boolean {
    return !this.overlay.classList.contains('hidden')
  }

  setAlerts(alerts: AlertView[]) {
    this.alerts = alerts
    this.render()
  }

  private render() {
    const pending = this.alerts.filter((a) => !a.acked)
    const show = pending.length > 0 && this.settings.value.alert.redAlert
    this.overlay.classList.toggle('hidden', !show)
    document.body.classList.toggle('red-alert', show)
    if (!show) {
      this.list.replaceChildren()
      return
    }
    const rows = pending.map((a) => {
      const s = this.store.sessions.get(a.sessionId)
      const row = document.createElement('div')
      row.className = 'ra-row'
      row.style.setProperty('--c', s?.color ?? '#ff2a4a')
      const name = document.createElement('b')
      name.textContent = (s?.name ?? a.sessionId.slice(0, 8)).toUpperCase()
      const what = document.createElement('span')
      what.textContent = REASON_TEXT[a.reason]
      const time = document.createElement('em')
      time.className = 'ra-time'
      time.dataset.since = String(a.since)
      time.textContent = mmss(Date.now() - a.since)
      const see = document.createElement('button')
      see.dataset.id = a.sessionId
      see.textContent = 'VOIR'
      row.append(name, what, time, see)
      return row
    })
    this.list.replaceChildren(...rows)
  }

  private refreshTimers() {
    if (!this.visible) return
    const now = Date.now()
    this.list.querySelectorAll<HTMLElement>('.ra-time').forEach((el) => {
      el.textContent = mmss(now - Number(el.dataset.since))
    })
  }

  toast(text: string, severity: Severity, sessionId?: string) {
    const el = document.createElement('div')
    el.className = 'toast'
    if (sessionId) {
      // Un clic sur la notification amène sur la session concernée
      el.classList.add('click')
      el.title = 'Voir la session'
      el.addEventListener('click', () => {
        this.onFocus?.(sessionId)
        el.remove()
      })
    }
    el.style.setProperty('--c', SEVERITY_COLOR[severity])
    el.textContent = text
    this.toasts.append(el)
    while (this.toasts.childElementCount > MAX_TOASTS) this.toasts.firstElementChild!.remove()
    setTimeout(() => el.classList.add('out'), TOAST_MS - 400)
    setTimeout(() => el.remove(), TOAST_MS)
  }
}
