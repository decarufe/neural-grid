import type { EstimateInfo, NeuralEvent, ProgressInfo, SessionMode } from '../shared/types'

/** Contenu utile de `autopilot-objective.json` (objectif / goal de la session). */
export interface ObjectiveInfo {
  status: string
  /** Texte de l'objectif : ne quitte le processus principal que dans la demande d'estimation au modèle. */
  objective: string
  createdAt: number
  updatedAt: number
  turns: number
  tokens: number
  nanoAiu: number
}

/** Dernière estimation fournie par le modèle. */
export interface ModelEstimate {
  /** moment de l'estimation */
  at: number
  /** avancement 0..1 à ce moment */
  progress: number
  /** travail restant estimé à ce moment */
  remainingMs: number
}

function num(v: unknown): number {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

export function parseObjective(json: unknown): ObjectiveInfo | null {
  const cur = (json as { current?: Record<string, unknown> } | null)?.current
  if (!cur || typeof cur !== 'object') return null
  const created = Date.parse(String(cur.createdAt))
  if (!Number.isFinite(created)) return null
  const updated = Date.parse(String(cur.updatedAt))
  return {
    status: typeof cur.status === 'string' ? cur.status : 'active',
    objective: typeof cur.objective === 'string' ? cur.objective : '',
    createdAt: created,
    updatedAt: Number.isFinite(updated) ? updated : created,
    turns: num(cur.turnCount),
    tokens: num(cur.tokenCount),
    nanoAiu: num(cur.creditCountNanoAiu)
  }
}

const RECENT_WINDOW_MS = 10 * 60_000

/** Suit le mode (autopilot…), l'objectif et l'activité d'une session pour estimer sa durée totale. */
export class MissionTracker {
  mode: SessionMode = 'interactive'
  private autopilotSince: number | null = null
  objective: ObjectiveInfo | null = null
  tools = 0
  edits = 0
  runs = 0
  runFails = 0
  /** horodatages des appels d'outils récents (fenêtre de 10 min) */
  private recent: number[] = []

  onEvent(e: NeuralEvent): void {
    if (e.kind === 'mode') {
      this.mode = e.mode
      if (e.mode === 'autopilot' && this.autopilotSince == null) this.autopilotSince = e.ts
      return
    }
    if (e.kind !== 'tool') return
    if (e.phase === 'start') {
      this.tools++
      if (e.category === 'edit') this.edits++
      if (e.run) this.runs++
      this.recent.push(e.ts)
      if (this.recent.length > 600) this.recent.shift()
    } else if (e.run && e.success === false) this.runFails++
  }

  setObjective(o: ObjectiveInfo | null): void {
    this.objective = o
  }

  /** Session « longue » suivie : un objectif existe, ou elle est actuellement en autopilot. */
  get qualifies(): boolean {
    return this.objective != null || this.mode === 'autopilot'
  }

  get completed(): boolean {
    return this.objective?.status === 'completed'
  }

  get startTs(): number | null {
    return this.objective?.createdAt ?? this.autopilotSince
  }

  /** Nombre d'appels d'outils dans les 10 dernières minutes avant `now`. */
  recentTools(now: number): number {
    let n = 0
    for (let i = this.recent.length - 1; i >= 0 && now - this.recent[i] <= RECENT_WINDOW_MS; i--) if (this.recent[i] <= now) n++
    return n
  }
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export interface EstimateInput {
  sessionId: string
  tracker: MissionTracker
  plan: ProgressInfo | null
  model: ModelEstimate | null
  now: number
  dormant: boolean
  nextAt: number | null
  pending: boolean
}

/**
 * Estimation globale d'une session longue.
 * Priorité : dernière estimation du modèle (extrapolée dans le temps) > plan.md > heuristique par phases.
 */
export function buildEstimate(i: EstimateInput): EstimateInfo | null {
  const { tracker, plan, model, now } = i
  const start = tracker.startTs
  if (!tracker.qualifies || start == null || start <= 0) return null
  const base = { sessionId: i.sessionId, startTs: start, modelAt: model?.at ?? null }

  if (tracker.completed) {
    return {
      ...base,
      endTs: Math.max(start, tracker.objective!.updatedAt),
      ratio: 1,
      state: 'done',
      source: model ? 'model' : 'heuristic',
      nextAt: null,
      pending: false
    }
  }

  const state: EstimateInfo['state'] = i.dormant || plan?.state === 'waiting' ? 'waiting' : 'working'
  const elapsed = Math.max(0, now - start)
  let ratio = 0
  let endTs: number | null = null
  let source: EstimateInfo['source'] = 'heuristic'

  if (model) {
    // Le modèle donne un avancement et un reste à l'instant `at` : on avance linéairement vers la fin estimée.
    const end = model.at + Math.max(0, model.remainingMs)
    const span = Math.max(60_000, end - model.at)
    ratio = Math.min(0.98, model.progress + (1 - model.progress) * clamp01((now - model.at) / span))
    endTs = end
    source = 'model'
  } else if (plan && plan.total > 0 && !plan.rough) {
    ratio = plan.ratio
    endTs = plan.etaMs != null ? now + plan.etaMs : ratio > 0.02 && ratio < 1 ? start + elapsed / ratio : null
    source = 'plan'
  } else if (plan) {
    ratio = plan.ratio
    endTs = plan.etaMs != null ? now + plan.etaMs : null
  }
  return { ...base, endTs, ratio: clamp01(ratio), state, source, nextAt: i.nextAt, pending: i.pending }
}
