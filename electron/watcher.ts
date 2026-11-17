import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { AppConfig, EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { LineTailer } from './tail'
import { createContext, normalize, projectName, type NormalizeContext } from './normalize'
import { ProgressEstimator } from './progress'
import { buildEstimate, MissionTracker, parseObjective } from './mission'
import { buildPrompt, createCopilotRunner, ESTIMATE_MIN_AGE_MS, ModelEstimator, resolveCopilot } from './estimator'

export const DORMANT_MS = 10 * 60_000
export const DROP_MS = 30 * 60_000
/** Nombre minimal de sessions récentes conservées à l'écran, même inactives depuis longtemps. */
export const KEEP_RECENT = 5
const POLL_MS = 300

export interface SessionCandidate {
  id: string
  /** dernière modification de events.jsonl */
  mtime: number
}

/**
 * Sessions à suivre : toutes celles modifiées depuis moins de DROP_MS, plus les `keep` plus récentes
 * quel que soit leur âge (elles apparaissent alors « dormantes »).
 */
export function selectSessions(candidates: SessionCandidate[], now: number, keep = KEEP_RECENT, dropMs = DROP_MS): SessionCandidate[] {
  const byRecency = [...candidates].sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
  return byRecency.filter((c, i) => i < keep || now - c.mtime <= dropMs)
}
const SCAN_MS = 2000

export function copilotHome(): string {
  return process.env.COPILOT_HOME || join(homedir(), '.copilot')
}

interface Tracked {
  info: SessionInfo
  dir: string
  tailer: LineTailer
  ctx: NormalizeContext
  progress: ProgressEstimator
  planMtime: number
  /** suivi du mode (autopilot) et de l'objectif / goal, pour l'estimation globale */
  mission: MissionTracker
  objectiveMtime: number
  replayed: boolean
}

export interface WatcherSink {
  events(e: NeuralEvent[]): void
  sessions(s: SessionInfo[]): void
  progress(p: ProgressInfo): void
  estimates(list: EstimateInfo[]): void
}

/** Estimateur par défaut : actif si le CLI Copilot est trouvé et si NEURAL_AI_ESTIMATE n'est pas « 0 ». */
function defaultEstimator(home: string): ModelEstimator {
  const cmd = process.env.NEURAL_AI_ESTIMATE === '0' ? null : resolveCopilot()
  return new ModelEstimator({ enabled: cmd != null, run: cmd ? createCopilotRunner(cmd, home) : async () => '' })
}

/** Surveille toutes les sessions Copilot CLI actives et diffuse leurs événements normalisés. */
export class SessionManager {
  private tracked = new Map<string, Tracked>()
  private timers: NodeJS.Timeout[] = []
  private mcpServers: string[] = []
  private root: string
  private lastSessionsJson = ''

  private estimator: ModelEstimator
  private keep = KEEP_RECENT
  private dropMs = DROP_MS

  constructor(private sink: WatcherSink, home = copilotHome(), estimator?: ModelEstimator) {
    this.estimator = estimator ?? defaultEstimator(home)
    this.root = join(home, 'session-state')
    this.loadMcp(home)
  }

  private async loadMcp(home: string) {
    try {
      const j = JSON.parse(await fs.readFile(join(home, 'mcp-config.json'), 'utf8'))
      this.mcpServers = Object.keys(j.mcpServers ?? j.servers ?? {})
    } catch {
      this.mcpServers = []
    }
    for (const t of this.tracked.values()) t.ctx.mcpServers = this.mcpServers
  }

  /** Applique les réglages de l'utilisateur (historique de sessions, fenêtre d'activité, estimation par le modèle). */
  setConfig(c: AppConfig) {
    this.keep = Math.max(0, Math.min(50, Math.round(c.keepRecent)))
    this.dropMs = Math.max(1, Math.min(24 * 60, Math.round(c.activeWindowMin))) * 60_000
    this.estimator.setUserEnabled(c.aiEstimate)
    void this.scan()
  }

  start() {
    void this.scan()
    this.timers.push(setInterval(() => void this.scan(), SCAN_MS))
    this.timers.push(setInterval(() => void this.poll(), POLL_MS))
    this.timers.push(setInterval(() => this.emitProgress(), 1000))
  }

  stop() {
    this.timers.forEach(clearInterval)
    this.timers = []
  }

  /** Renvoie l'état complet (sessions + historique rejoué) pour un renderer qui (re)charge. */
  resend() {
    this.lastSessionsJson = ''
    for (const t of this.tracked.values()) {
      t.tailer = new LineTailer(join(t.dir, 'events.jsonl'))
      t.ctx = createContext(t.info.id, this.mcpServers)
      t.progress = new ProgressEstimator(t.info.id)
      t.planMtime = 0
      t.mission = new MissionTracker()
      t.objectiveMtime = 0
      t.replayed = false
    }
    this.publishSessions()
  }

  hasActive(): boolean {
    for (const t of this.tracked.values()) if (t.info.active) return true
    return false
  }

  /** Au moins une session à afficher (active ou récente, même dormante). */
  hasSessions(): boolean {
    return this.tracked.size > 0
  }

  private async scan() {
    let dirs: string[] = []
    try {
      dirs = (await fs.readdir(this.root, { withFileTypes: true }))
        // Les sessions créées par nos propres demandes d'estimation ne sont pas des sessions de l'utilisateur
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !this.estimator.ignored.has(d.name))
        .map((d) => d.name)
    } catch {
      return
    }
    const now = Date.now()
    const seen = new Set<string>()
    const found = (
      await Promise.all(
        dirs.map(async (id) => {
          try {
            return { id, mtime: (await fs.stat(join(this.root, id, 'events.jsonl'))).mtimeMs }
          } catch {
            return null
          }
        })
      )
    ).filter((c): c is SessionCandidate => c !== null)
    const selected = selectSessions(found, now, this.keep, this.dropMs)
    await Promise.all(
      selected.map(async ({ id, mtime }) => {
        const dir = join(this.root, id)
        let locked = false
        try {
          locked = (await fs.readdir(dir)).some((f) => /^inuse\.\d+\.lock$/.test(f))
        } catch {
          /* ignore */
        }
        seen.add(id)
        let t = this.tracked.get(id)
        if (!t) {
          const cwd = await readCwd(dir)
          t = {
            dir,
            info: { id, cwd, project: projectName(cwd), lastActivity: mtime, active: false, dormant: false, demo: false },
            tailer: new LineTailer(join(dir, 'events.jsonl')),
            ctx: createContext(id, this.mcpServers),
            progress: new ProgressEstimator(id),
            planMtime: 0,
            mission: new MissionTracker(),
            objectiveMtime: 0,
            replayed: false
          }
          this.tracked.set(id, t)
        }
        t.info.lastActivity = Math.max(t.info.lastActivity, mtime)
        const recent = now - t.info.lastActivity < DORMANT_MS
        t.info.active = recent || (locked && now - t.info.lastActivity < this.dropMs)
        t.info.dormant = !recent
      })
    )
    for (const id of [...this.tracked.keys()])
      if (!seen.has(id)) {
        this.tracked.delete(id)
        this.estimator.forget(id)
      }
    this.publishSessions()
  }

  private publishSessions() {
    const list = [...this.tracked.values()].map((t) => t.info).sort((a, b) => a.id.localeCompare(b.id))
    const json = JSON.stringify(list)
    if (json !== this.lastSessionsJson) {
      this.lastSessionsJson = json
      this.sink.sessions(list)
    }
  }

  private async poll() {
    const out: NeuralEvent[] = []
    for (const t of this.tracked.values()) {
      const lines = await t.tailer.read()
      for (const line of lines) {
        let raw
        try {
          raw = JSON.parse(line)
        } catch {
          continue
        }
        const e = normalize(raw, t.ctx)
        if (!e) continue
        if (e.kind === 'session' && e.cwd) {
          t.info.cwd = e.cwd
          t.info.project = e.project
        }
        t.progress.onEvent(e)
        t.mission.onEvent(e)
        // Le changement de mode ne concerne que l'estimation globale : le renderer n'en a pas besoin
        if (e.kind === 'mode') continue
        out.push(e)
      }
      if (lines.length && t.replayed) t.info.lastActivity = Date.now()
      t.replayed = true
      await this.checkPlan(t)
      await this.checkObjective(t)
    }
    if (out.length) {
      // Envoi par lots pour ne pas saturer l'IPC lors des rejeux.
      for (let i = 0; i < out.length; i += 400) this.sink.events(out.slice(i, i + 400))
    }
  }

  private async checkPlan(t: Tracked) {
    try {
      const p = join(t.dir, 'plan.md')
      const st = await fs.stat(p)
      if (st.mtimeMs !== t.planMtime) {
        t.planMtime = st.mtimeMs
        t.progress.setPlan(await fs.readFile(p, 'utf8'))
      }
    } catch {
      /* pas de plan */
    }
  }

  private async checkObjective(t: Tracked) {
    try {
      const p = join(t.dir, 'autopilot-objective.json')
      const st = await fs.stat(p)
      if (st.mtimeMs === t.objectiveMtime) return
      const o = parseObjective(JSON.parse(await fs.readFile(p, 'utf8')))
      t.objectiveMtime = st.mtimeMs
      t.mission.setObjective(o)
    } catch {
      /* pas d'objectif, ou fichier en cours d'écriture : on réessaie au prochain passage */
    }
  }

  private emitProgress() {
    for (const t of this.tracked.values()) this.sink.progress(t.progress.snapshot())
    this.emitEstimates()
  }

  /** Invite d'estimation d'une session (null = rien à estimer). */
  private promptFor(t: Tracked, now: number): string | null {
    const m = t.mission
    const start = m.startTs
    if (start == null || m.completed || now - start < ESTIMATE_MIN_AGE_MS) return null
    const plan = t.progress.snapshot(now)
    const o = m.objective
    return buildPrompt({
      objective: o?.objective ?? '',
      elapsedMs: now - start,
      turns: o?.turns ?? 0,
      tokens: o?.tokens ?? 0,
      credits: (o?.nanoAiu ?? 0) / 1e9,
      tools: m.tools,
      recentTools: m.recentTools(now),
      edits: m.edits,
      runs: m.runs,
      runFails: m.runFails,
      plan: plan.rough ? [] : plan.items,
      previous: this.estimator.get(t.info.id).est,
      now
    })
  }

  /** Estimation globale des sessions longues (autopilot / goal) ; demande périodique au modèle pour les sessions actives. */
  private emitEstimates() {
    const now = Date.now()
    const list: EstimateInfo[] = []
    for (const t of this.tracked.values()) {
      const m = t.mission
      if (!t.replayed || !m.qualifies) continue
      if (!m.completed) this.estimator.tick(t.info.id, t.info.active && !t.info.dormant, () => this.promptFor(t, now))
      const st = this.estimator.get(t.info.id)
      const e = buildEstimate({
        sessionId: t.info.id,
        tracker: m,
        plan: t.progress.snapshot(now),
        model: st.est,
        now,
        dormant: t.info.dormant,
        nextAt: st.nextAt,
        pending: st.pending
      })
      if (e) list.push(e)
    }
    this.sink.estimates(list)
  }
}

async function readCwd(dir: string): Promise<string> {
  try {
    const y = await fs.readFile(join(dir, 'workspace.yaml'), 'utf8')
    const m = /^\s*(?:cwd|git_root|gitRoot|workspace|path):\s*["']?(.+?)["']?\s*$/m.exec(y)
    if (m) return m[1]
  } catch {
    /* ignore */
  }
  return ''
}
