import type { Category, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'

export const PALETTE = ['#00f0ff', '#ff2bd6', '#ffb300', '#39ff88', '#8a7dff', '#ff5a3c', '#3cc8ff', '#e6ff3c']
export const CAT_COLOR: Record<Category, string> = {
  command: '#ffb300',
  edit: '#39ff88',
  read: '#3cc8ff',
  skill: '#ff2bd6',
  mcp: '#8a7dff',
  subagent: '#ff5a3c',
  web: '#00f0ff',
  system: '#9fb3c8'
}

export const BUCKET_MS = 10_000
export const WINDOW_MS = 10 * 60_000

export interface ToolStat {
  key: string
  category: Category
  group: string
  count: number
  fails: number
  /** appels terminés (pour la durée moyenne) */
  done: number
  totalMs: number
  last: number
  running: number
  /** sous-outils / commandes / fichiers → nombre d'appels */
  subs: Map<string, number>
}

export function subKey(e: { category: Category; label: string; files?: string[] }): string[] {
  if (e.category === 'edit' && e.files?.length) return e.files.map((f) => f.replace(/\\/g, '/').split('/').slice(-2).join('/'))
  const l = e.label.length > 48 ? e.label.slice(0, 47) + '…' : e.label
  return [l]
}

export interface TokenBucket {
  t: number
  input: number
  output: number
  cache: number
  reasoning: number
}

export class SessionState {
  project = ''
  cwd = ''
  model = ''
  effort = ''
  version = ''
  colorIdx: number
  info: SessionInfo | null = null
  nanoUsage = 0
  nanoCheckpoint = 0
  premium = 0
  premiumCheckpoint = 0
  tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
  contextUsed = 0
  contextMax = 0
  calls = 0
  turns = 0
  commands = 0
  edits = 0
  linesAdded = 0
  linesRemoved = 0
  filesModified = 0
  files = new Map<string, number>()
  tools = new Map<string, ToolStat>()
  models = new Map<string, { nano: number; calls: number; tokens: number }>()
  /** Courbe cumulée des crédits (t, nano) */
  credit: { t: number; v: number }[] = []
  buckets: TokenBucket[] = []
  progress: ProgressInfo | null = null
  lastTs = 0
  firstTs = 0
  agents = new Map<string, string>()
  agentCalls = new Map<string, number>()
  userMessages = 0
  pendingCalls = new Map<string, { ts: number; key: string }>()

  constructor(public id: string, colorIdx: number) {
    this.colorIdx = colorIdx
  }

  get color() {
    return PALETTE[this.colorIdx % PALETTE.length]
  }
  get nano() {
    return Math.max(this.nanoUsage, this.nanoCheckpoint)
  }
  get credits() {
    return this.nano / 1e9
  }
  get premiumTotal() {
    // usage.cost n'est pas un compteur fiable : le checkpoint fait foi lorsqu'il existe.
    return this.premiumCheckpoint > 0 ? this.premiumCheckpoint : this.premium
  }
  get name() {
    return this.project || this.id.slice(0, 8)
  }

  private bucket(ts: number): TokenBucket {
    const t = Math.floor(ts / BUCKET_MS) * BUCKET_MS
    let b = this.buckets[this.buckets.length - 1]
    if (!b || b.t < t) {
      b = { t, input: 0, output: 0, cache: 0, reasoning: 0 }
      this.buckets.push(b)
      const cut = t - WINDOW_MS * 3
      while (this.buckets.length && this.buckets[0].t < cut) this.buckets.shift()
    } else if (b.t > t) {
      // événement en retard (rejeu) : on cherche le bon seau
      const found = this.buckets.find((x) => x.t === t)
      if (found) return found
    }
    return b
  }

  apply(e: NeuralEvent) {
    if (!this.firstTs) this.firstTs = e.ts
    this.lastTs = Math.max(this.lastTs, e.ts)
    switch (e.kind) {
      case 'session':
        if (e.cwd) this.cwd = e.cwd
        if (e.project) this.project = e.project
        this.version = e.version
        break
      case 'model':
        this.model = e.model
        this.effort = e.effort ?? ''
        break
      case 'user':
        this.userMessages++
        break
      case 'turn':
        if (e.phase === 'start') this.turns++
        break
      case 'usage': {
        this.nanoUsage += e.nanoAiu
        this.premium += e.premium
        this.tokens.input += e.input
        this.tokens.output += e.output
        this.tokens.cacheRead += e.cacheRead
        this.tokens.cacheWrite += e.cacheWrite
        this.tokens.reasoning += e.reasoning
        if (!e.agentId) {
          this.contextUsed = e.input
          if (e.maxPrompt) this.contextMax = e.maxPrompt
        }
        if (!this.model) this.model = e.model
        const m = this.models.get(e.model) ?? { nano: 0, calls: 0, tokens: 0 }
        m.nano += e.nanoAiu
        m.calls++
        m.tokens += e.input + e.output
        this.models.set(e.model, m)
        const b = this.bucket(e.ts)
        b.input += Math.max(0, e.input - e.cacheRead)
        b.cache += e.cacheRead
        b.output += e.output
        b.reasoning += e.reasoning
        this.pushCredit(e.ts)
        break
      }
      case 'checkpoint':
        this.nanoCheckpoint = Math.max(this.nanoCheckpoint, e.totalNanoAiu)
        this.premiumCheckpoint = Math.max(this.premiumCheckpoint, e.premiumRequests)
        if (e.linesAdded || e.linesRemoved) {
          this.linesAdded = e.linesAdded
          this.linesRemoved = e.linesRemoved
        }
        if (e.filesModified) this.filesModified = e.filesModified
        this.pushCredit(e.ts)
        break
      case 'tool': {
        if (e.phase === 'start') {
          this.calls++
          if (e.category === 'command') this.commands++
          if (e.category === 'edit') {
            this.edits++
            for (const f of e.files ?? []) this.files.set(f, (this.files.get(f) ?? 0) + 1)
          }
        }
        const key = `${e.category}:${e.group}`
        const st =
          this.tools.get(key) ??
          { key, category: e.category, group: e.group, count: 0, fails: 0, done: 0, totalMs: 0, last: 0, running: 0, subs: new Map() }
        if (e.phase === 'start') {
          st.count++
          st.running++
          this.pendingCalls.set(e.callId, { ts: e.ts, key })
          for (const k of subKey(e)) {
            st.subs.set(k, (st.subs.get(k) ?? 0) + 1)
            if (st.subs.size > 60) st.subs.delete(st.subs.keys().next().value!)
          }
          if (e.agentId) this.agentCalls.set(e.agentId, (this.agentCalls.get(e.agentId) ?? 0) + 1)
        } else {
          if (e.success === false) st.fails++
          const p = this.pendingCalls.get(e.callId)
          if (p) {
            this.pendingCalls.delete(e.callId)
            st.running = Math.max(0, st.running - 1)
            st.done++
            st.totalMs += Math.max(0, e.ts - p.ts)
          }
        }
        st.last = e.ts
        this.tools.set(key, st)
        break
      }
      case 'subagent':
        if (e.phase === 'start') this.agents.set(e.agentId, e.name)
        break
    }
  }

  private pushCredit(ts: number) {
    const v = this.nano
    const last = this.credit[this.credit.length - 1]
    if (last && ts - last.t < 1000) last.v = v
    else this.credit.push({ t: ts, v })
    if (this.credit.length > 4000) this.credit.splice(0, this.credit.length - 4000)
  }

  /** Taux de crédits récent (nano / ms) sur les 5 dernières minutes. */
  rate(now: number): number {
    const pts = this.credit
    if (pts.length < 2) return 0
    const from = now - 5 * 60_000
    let a = pts.find((p) => p.t >= from) ?? pts[0]
    const b = pts[pts.length - 1]
    if (b.t - a.t < 10_000) a = pts[0]
    const dt = Math.max(1, Math.max(b.t, now - 1) - a.t)
    return (b.v - a.v) / dt
  }

  fileCount() {
    return Math.max(this.filesModified, this.files.size)
  }
}

export class Store {
  sessions = new Map<string, SessionState>()
  infos: SessionInfo[] = []
  mode: 'live' | 'demo' = 'live'
  private nextColor = 0

  reset() {
    this.sessions.clear()
    this.infos = []
    this.nextColor = 0
  }

  get(id: string): SessionState {
    let s = this.sessions.get(id)
    if (!s) {
      s = new SessionState(id, this.nextColor++)
      this.sessions.set(id, s)
    }
    return s
  }

  setInfos(list: SessionInfo[]) {
    this.infos = list
    const ids = new Set(list.map((i) => i.id))
    for (const i of list) {
      const s = this.get(i.id)
      s.info = i
      if (!s.project && i.project) s.project = i.project
      if (!s.cwd && i.cwd) s.cwd = i.cwd
    }
    for (const id of [...this.sessions.keys()]) if (!ids.has(id)) this.sessions.delete(id)
  }

  list(): SessionState[] {
    return [...this.sessions.values()].filter((s) => s.info)
  }
}
