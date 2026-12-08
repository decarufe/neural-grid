import type { NeuralEvent, SessionInfo } from '../shared/types'

/**
 * Fin de session déduite de l'inactivité : une session devenue dormante reçoit une seule fin `idle`, à sa dernière
 * activité, sauf si une fin a déjà été vue (Copilot CLI `session.shutdown`). Un événement `session` (reprise) rouvre ;
 * une session qui se réveille après une fin `idle` pourra en recevoir une nouvelle.
 */
export class EndTracker {
  private closed = false
  /** la fermeture vient de l'inactivité (et non d'un shutdown écrit par l'agent) */
  private idle = false

  constructor(private sessionId: string) {}

  onEvent(e: NeuralEvent): void {
    if (e.kind === 'session') this.closed = this.idle = false
    else if (e.kind === 'end') {
      this.closed = true
      this.idle = e.reason === 'idle'
    }
  }

  /**
   * `active` vrai malgré la dormance : l'agent tourne encore (Copilot CLI verrouillé, en pause ou en attente de
   * permission) ; la fin attend sa fermeture (`session.shutdown`) ou l'expiration du verrou.
   */
  check(info: Pick<SessionInfo, 'dormant' | 'active' | 'lastActivity'>): NeuralEvent | null {
    if (!info.dormant) {
      if (this.closed && this.idle) this.closed = this.idle = false
      return null
    }
    if (this.closed || info.active) return null
    this.closed = this.idle = true
    return { kind: 'end', sessionId: this.sessionId, ts: info.lastActivity, reason: 'idle' }
  }
}
