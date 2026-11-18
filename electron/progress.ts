import type { NeuralEvent, PlanItem, ProgressInfo } from '../shared/types'
import { ActivityTracker } from '../shared/activity'

/** Extrait les cases à cocher Markdown d'un plan. */
export function parsePlan(md: string): PlanItem[] {
  const items: PlanItem[] = []
  const re = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX✓✔-])\]\s+(.+?)\s*$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(md))) {
    items.push({ done: m[1] !== ' ', text: m[2].replace(/[*_`]/g, '').slice(0, 120) })
  }
  return items
}

const IDLE_MS = 60_000
const PHASES = ['exploration', 'implémentation', 'vérification'] as const

/**
 * Estimateur de complétion d'une session.
 * - Avec plan.md : ratio de cases cochées, ETA = moyenne exponentielle du temps par étape × étapes restantes.
 * - Sans plan : heuristique par phases (lectures → éditions → commandes de test/build).
 */
export class ProgressEstimator {
  private items: PlanItem[] = []
  private doneTimes: number[] = []
  private ewmaStepMs: number | null = null
  private startTs: number | null = null
  private lastTurnEnd = 0
  private lastActivity = 0
  private turnOpen = 0
  private reads = 0
  private edits = 0
  private verifies = 0
  private phaseIdx = 0
  private phaseStart: number[] = []
  private turnDurations: number[] = []
  private turnStart = 0
  /** commandes, outils et sous-agents en cours : tant qu'il y en a, la session travaille */
  private readonly activity = new ActivityTracker()

  constructor(private readonly sessionId: string) {}

  setPlan(md: string, now = Date.now()): void {
    const next = parsePlan(md)
    const prevDone = this.items.filter((i) => i.done).length
    const nextDone = next.filter((i) => i.done).length
    if (this.items.length && nextDone > prevDone) {
      for (let k = prevDone; k < nextDone; k++) this.markStep(now)
    } else if (!this.items.length && nextDone > 0 && this.startTs) {
      // Plan découvert avec des étapes déjà faites : on répartit le temps écoulé.
      const per = (now - this.startTs) / nextDone
      this.ewmaStepMs = per
    }
    this.items = next
  }

  private markStep(now: number): void {
    const prev = this.doneTimes[this.doneTimes.length - 1] ?? this.startTs ?? now
    const dt = Math.max(1000, now - prev)
    this.doneTimes.push(now)
    this.ewmaStepMs = this.ewmaStepMs == null ? dt : this.ewmaStepMs * 0.6 + dt * 0.4
  }

  onEvent(e: NeuralEvent): void {
    if (this.startTs == null) this.startTs = e.ts
    this.lastActivity = Math.max(this.lastActivity, e.ts)
    this.activity.onEvent(e)
    if (e.kind === 'turn') {
      if (e.phase === 'start') {
        this.turnOpen++
        if (!e.agentId) this.turnStart = e.ts
      } else {
        this.turnOpen = Math.max(0, this.turnOpen - 1)
        this.lastTurnEnd = e.ts
        if (!e.agentId && this.turnStart) {
          this.turnDurations.push(e.ts - this.turnStart)
          if (this.turnDurations.length > 30) this.turnDurations.shift()
        }
      }
    }
    if (e.kind === 'user') this.lastTurnEnd = 0
    if (e.kind === 'tool' && e.phase === 'start') {
      if (e.category === 'read' || e.category === 'web' || e.category === 'mcp') this.reads++
      if (e.category === 'edit') this.edits++
      if (e.category === 'command' && /\b(test|build|tsc|lint|vitest|jest|pytest|dotnet|cargo|npm run|pnpm|mvn|gradle)\b/i.test(e.label))
        this.verifies++
      const target = this.verifies > 0 && this.edits > 0 ? 2 : this.edits > 0 ? 1 : 0
      while (this.phaseIdx < target) {
        this.phaseIdx++
        this.phaseStart[this.phaseIdx] = e.ts
      }
    }
  }

  snapshot(now = Date.now()): ProgressInfo {
    // Silence prolongé et aucun tour ouvert… mais une commande ou un sous-agent qui tourne encore n'est pas une attente
    const idle = this.lastActivity > 0 && now - this.lastActivity > IDLE_MS && this.turnOpen === 0 && !this.activity.busy(now)
    const total = this.items.length
    const done = this.items.filter((i) => i.done).length

    if (total > 0) {
      const ratio = done / total
      let etaMs: number | null = null
      if (done < total) {
        const step = this.ewmaStepMs ?? (this.startTs && done > 0 ? (now - this.startTs) / done : null)
        if (step != null) {
          const sinceLast = now - (this.doneTimes[this.doneTimes.length - 1] ?? this.startTs ?? now)
          etaMs = Math.max(0, step * (total - done) - Math.min(sinceLast, step * 0.9))
        }
      }
      return {
        sessionId: this.sessionId,
        items: this.items,
        done,
        total,
        ratio,
        etaMs: idle ? null : etaMs,
        rough: false,
        state: done === total ? 'done' : idle ? 'waiting' : 'working',
        phase: PHASES[this.phaseIdx]
      }
    }

    // Heuristique sans plan
    let ratio = [0.1, 0.45, 0.8][this.phaseIdx]
    const inPhase = this.phaseStart[this.phaseIdx] ?? this.startTs ?? now
    ratio += Math.min(0.15, (now - inPhase) / 600_000) * (this.phaseIdx === 2 ? 1 : 0.8)
    let etaMs: number | null = null
    const elapsed = this.startTs ? now - this.startTs : 0
    if (elapsed > 5000 && ratio > 0.05) etaMs = (elapsed / ratio) * (1 - ratio)
    const state: ProgressInfo['state'] = idle ? 'waiting' : 'working'
    if (idle && this.lastTurnEnd) ratio = 1
    return {
      sessionId: this.sessionId,
      items: PHASES.map((t, i) => ({ text: t, done: i < this.phaseIdx || (idle && this.lastTurnEnd > 0) })),
      done: this.phaseIdx,
      total: PHASES.length,
      ratio: Math.min(1, ratio),
      etaMs: idle ? null : etaMs,
      rough: true,
      state,
      phase: PHASES[this.phaseIdx]
    }
  }
}
