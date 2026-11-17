import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { LineTailer } from './tail'
import { createContext, normalize, projectName, type NormalizeContext } from './normalize'
import { ProgressEstimator } from './progress'

export const DORMANT_MS = 10 * 60_000
export const DROP_MS = 30 * 60_000
const POLL_MS = 300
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
  replayed: boolean
}

export interface WatcherSink {
  events(e: NeuralEvent[]): void
  sessions(s: SessionInfo[]): void
  progress(p: ProgressInfo): void
}

/** Surveille toutes les sessions Copilot CLI actives et diffuse leurs événements normalisés. */
export class SessionManager {
  private tracked = new Map<string, Tracked>()
  private timers: NodeJS.Timeout[] = []
  private mcpServers: string[] = []
  private root: string
  private lastSessionsJson = ''

  constructor(private sink: WatcherSink, home = copilotHome()) {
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
      t.replayed = false
    }
    this.publishSessions()
  }

  hasActive(): boolean {
    for (const t of this.tracked.values()) if (t.info.active) return true
    return false
  }

  private async scan() {
    let dirs: string[] = []
    try {
      dirs = (await fs.readdir(this.root, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => d.name)
    } catch {
      return
    }
    const now = Date.now()
    const seen = new Set<string>()
    await Promise.all(
      dirs.map(async (id) => {
        const dir = join(this.root, id)
        let mtime = 0
        let locked = false
        try {
          const st = await fs.stat(join(dir, 'events.jsonl'))
          mtime = st.mtimeMs
        } catch {
          return
        }
        if (now - mtime > DROP_MS) return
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
            replayed: false
          }
          this.tracked.set(id, t)
        }
        t.info.lastActivity = Math.max(t.info.lastActivity, mtime)
        const recent = now - t.info.lastActivity < DORMANT_MS
        t.info.active = recent || (locked && now - t.info.lastActivity < DROP_MS)
        t.info.dormant = !recent
      })
    )
    for (const id of [...this.tracked.keys()]) if (!seen.has(id)) this.tracked.delete(id)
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
        out.push(e)
      }
      if (lines.length && t.replayed) t.info.lastActivity = Date.now()
      t.replayed = true
      await this.checkPlan(t)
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

  private emitProgress() {
    for (const t of this.tracked.values()) this.sink.progress(t.progress.snapshot())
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
