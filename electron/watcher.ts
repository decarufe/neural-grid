import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { AppConfig, AvailableSession, EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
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

export type SessionState = AvailableSession['state']

/** Choix de l'utilisateur : découverte automatique, sessions épinglées (toujours suivies) et masquées (jamais suivies). */
export interface SelectionOptions {
  autoDiscover?: boolean
  pinned?: ReadonlySet<string>
  hidden?: ReadonlySet<string>
}

/**
 * État de suivi de chaque session. Masquée : jamais suivie. Épinglée : toujours suivie. Sinon, si la découverte
 * automatique est active : suivie quand elle a été modifiée depuis moins de `dropMs`, ou si elle fait partie des
 * `keep` plus récentes (les sessions masquées ne comptent pas dans ce quota).
 */
export function sessionStates(
  candidates: SessionCandidate[],
  now: number,
  keep = KEEP_RECENT,
  dropMs = DROP_MS,
  opts: SelectionOptions = {}
): Map<string, SessionState> {
  const hidden = opts.hidden ?? new Set<string>()
  const pinned = opts.pinned ?? new Set<string>()
  const auto = new Set<string>()
  if (opts.autoDiscover !== false) {
    const byRecency = candidates.filter((c) => !hidden.has(c.id)).sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
    byRecency.forEach((c, i) => {
      if (i < keep || now - c.mtime <= dropMs) auto.add(c.id)
    })
  }
  const out = new Map<string, SessionState>()
  for (const c of candidates) out.set(c.id, hidden.has(c.id) ? 'hidden' : pinned.has(c.id) ? 'pinned' : auto.has(c.id) ? 'auto' : 'off')
  return out
}

/**
 * Sessions à suivre : toutes celles modifiées depuis moins de DROP_MS, plus les `keep` plus récentes
 * quel que soit leur âge (elles apparaissent alors « dormantes »), plus les sessions épinglées, moins les masquées.
 */
export function selectSessions(
  candidates: SessionCandidate[],
  now: number,
  keep = KEEP_RECENT,
  dropMs = DROP_MS,
  opts: SelectionOptions = {}
): SessionCandidate[] {
  const states = sessionStates(candidates, now, keep, dropMs, opts)
  return [...candidates]
    .sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
    .filter((c) => {
      const s = states.get(c.id)
      return s === 'pinned' || s === 'auto'
    })
}

const MAX_CHOICES = 500
const idList = (v: unknown): Set<string> =>
  new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 128).slice(0, MAX_CHOICES))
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
  private autoDiscover = true
  private pinned = new Set<string>()
  private hidden = new Set<string>()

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
    this.autoDiscover = c.autoDiscover !== false
    this.hidden = idList(c.hidden)
    this.pinned = idList(c.pinned)
    for (const id of this.hidden) this.pinned.delete(id) // une session masquée ne peut pas être épinglée
    void this.scan()
  }

  private selection(): SelectionOptions {
    return { autoDiscover: this.autoDiscover, pinned: this.pinned, hidden: this.hidden }
  }

  /**
   * Relit le contenu disponible : nouvelles sessions, plans et objectifs modifiés. Les sessions déjà suivies ne sont pas
   * rejouées (leurs événements ne sont lus qu'une fois) ; la liste suivie est recalculée d'après les choix courants.
   */
  async refresh(): Promise<void> {
    for (const t of this.tracked.values()) {
      t.planMtime = 0
      t.objectiveMtime = 0
    }
    await this.scan()
  }

  /** Sessions présentes sur le disque (les plus récentes d'abord), avec titre et état de suivi. */
  async listAvailable(limit = 300): Promise<AvailableSession[]> {
    let names: string[]
    try {
      names = (await fs.readdir(this.root, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !this.estimator.ignored.has(d.name))
        .map((d) => d.name)
    } catch {
      return []
    }
    const found = (
      await Promise.all(
        names.map(async (id) => {
          try {
            const st = await fs.stat(join(this.root, id, 'events.jsonl'))
            return { id, mtime: st.mtimeMs, size: st.size }
          } catch {
            return null
          }
        })
      )
    ).filter((c): c is { id: string; mtime: number; size: number } => c !== null)
    const states = sessionStates(found, Date.now(), this.keep, this.dropMs, this.selection())
    const top = found.sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id)).slice(0, limit)
    return Promise.all(
      top.map(async (c) => {
        const meta = await readMeta(join(this.root, c.id))
        const state = states.get(c.id) ?? 'off'
        return {
          id: c.id,
          project: projectName(meta.cwd) || c.id.slice(0, 8),
          title: meta.title,
          lastActivity: c.mtime,
          size: c.size,
          state,
          tracked: state === 'pinned' || state === 'auto'
        }
      })
    )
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
    const selected = selectSessions(found, now, this.keep, this.dropMs, this.selection())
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

/** Dossier de travail et titre d'une session, lus dans workspace.yaml (affichage local uniquement). */
async function readMeta(dir: string): Promise<{ cwd: string; title: string }> {
  try {
    const y = await fs.readFile(join(dir, 'workspace.yaml'), 'utf8')
    const cwd = /^\s*(?:cwd|git_root|gitRoot|workspace|path):\s*["']?(.+?)["']?\s*$/m.exec(y)?.[1] ?? ''
    const title = /^name:\s*["']?(.+?)["']?\s*$/m.exec(y)?.[1] ?? ''
    return { cwd, title: title.length > 90 ? title.slice(0, 89) + '…' : title }
  } catch {
    return { cwd: '', title: '' }
  }
}

async function readCwd(dir: string): Promise<string> {
  return (await readMeta(dir)).cwd
}
