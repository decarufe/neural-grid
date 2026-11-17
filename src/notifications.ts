import type { Severity } from './settings'

/** Une notification de la liste. `popup` : un message reste affiché tant qu'il n'est pas acquitté. */
export interface Notice {
  id: number
  ts: number
  text: string
  severity: Severity
  sessionId?: string
  popup: boolean
  acked: boolean
}

export const MAX_NOTICES = 200

/**
 * Liste des notifications, en mémoire (perdue à la fermeture). Les popups restent affichés jusqu'à leur acquittement ;
 * acquitter n'efface pas l'entrée, seul « effacer » vide la liste.
 */
export class NotificationCenter {
  private items: Notice[] = []
  private seq = 0
  private listeners = new Set<() => void>()

  constructor(private clock: () => number = Date.now) {}

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private changed() {
    for (const cb of this.listeners) cb()
  }

  /** Ajoute une notification. Sans `popup`, elle va seulement dans la liste (déjà acquittée). */
  add(text: string, severity: Severity, sessionId?: string, popup = false): Notice {
    const n: Notice = { id: ++this.seq, ts: this.clock(), text, severity, sessionId, popup, acked: !popup }
    this.items.push(n)
    if (this.items.length > MAX_NOTICES) this.items.splice(0, this.items.length - MAX_NOTICES)
    this.changed()
    return n
  }

  /** Toutes les notifications, de la plus ancienne à la plus récente. */
  get list(): readonly Notice[] {
    return this.items
  }

  /** Popups à acquitter, de la plus ancienne à la plus récente. */
  get pending(): Notice[] {
    return this.items.filter((n) => n.popup && !n.acked)
  }

  ack(id: number) {
    const n = this.items.find((x) => x.id === id)
    if (!n || n.acked) return
    n.acked = true
    this.changed()
  }

  ackAll() {
    let any = false
    for (const n of this.items)
      if (!n.acked) {
        n.acked = true
        any = true
      }
    if (any) this.changed()
  }

  /** Vide la liste (les popups en attente disparaissent aussi). */
  clear() {
    if (!this.items.length) return
    this.items = []
    this.changed()
  }
}
