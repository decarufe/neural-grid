import type { Category, EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import type { WatcherSink } from './watcher'
import { classifyTool } from './classify'

/** Durée simulée (ms) d'une commande de compilation ou de tests, selon sa famille. */
const RUN_DURATION: Record<string, [number, number]> = {
  build: [6000, 18000],
  unit: [3000, 9000],
  ui: [14000, 34000],
  system: [18000, 42000]
}

/**
 * La démo avance dix fois moins vite que le temps réel (à la vitesse 1) : sans ce facteur, ses agents agissaient
 * à un rythme irréaliste. Les durées simulées ci-dessous sont en temps simulé.
 */
const SLOWDOWN = 10

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)]

interface Profile {
  project: string
  cwd: string
  models: string[]
  files: string[]
  skills: string[]
  mcp: [string, string[]][]
  commands: string[]
  plan: string[]
}

const PROFILES: Profile[] = [
  {
    project: 'orbital-api',
    cwd: 'D:/git/orbital-api',
    models: ['claude-sonnet-5.5', 'gpt-6.1-sol'],
    files: ['src/routes/orbit.ts', 'src/db/schema.ts', 'src/auth/jwt.ts', 'test/orbit.spec.ts', 'README.md'],
    skills: ['test-driven-development', 'systematic-debugging'],
    mcp: [['context7', ['resolve-library-id', 'query-docs']], ['github-mcp-server', ['search_code', 'get_file_contents']]],
    commands: ['npm test', 'npm run build', 'git status', 'npx tsc --noEmit && npm run lint && npm test -- --reporter=dot | tail -20', 'npm run lint', 'npm run test:integration'],
    plan: ['Analyser les routes existantes', 'Concevoir le schéma', 'Implémenter /orbit', 'Sécuriser par JWT', 'Écrire les tests', 'Documenter l\'API']
  },
  {
    project: 'quantum-ui',
    cwd: 'D:/git/quantum-ui',
    models: ['claude-opus-5.5', 'claude-haiku-5.5'],
    files: ['src/App.tsx', 'src/components/Grid.tsx', 'src/hooks/useStream.ts', 'src/styles/neon.css', 'vite.config.ts'],
    skills: ['frontend-design', 'dataviz'],
    mcp: [['playwright', ['browser_navigate', 'browser_take_screenshot', 'browser_click']], ['memory', ['read_graph', 'add_observations']]],
    commands: ['pnpm dev', 'pnpm test', 'pnpm build', 'git diff --stat', 'pnpm test:e2e', 'npx playwright test'],
    plan: ['Inventaire des composants', 'Refonte de la grille', 'Hook de flux temps réel', 'Thème néon', 'Tests visuels Playwright']
  },
  {
    project: 'neuro-ingest',
    cwd: 'D:/git/neuro-ingest',
    models: ['gpt-6.1-sol', 'claude-sonnet-5.5'],
    files: ['ingest/pipeline.py', 'ingest/parsers/jsonl.py', 'tests/test_pipeline.py', 'pyproject.toml'],
    skills: ['writing-plans', 'verification-before-completion'],
    mcp: [['sequentialthinking', ['sequentialthinking']], ['azure-devops', ['wit_get_work_item', 'repo_list_pull_requests']]],
    commands: ['pytest -q', 'ruff check .', 'python -m ingest --dry-run', 'git fetch --prune; git log -5 --oneline; git diff --stat origin/main', 'pytest tests/system -q', 'python -m compileall ingest'],
    plan: ['Lire le ticket ADO', 'Planifier le pipeline', 'Parser JSONL', 'Gestion des erreurs', 'Tests pytest', 'Validation finale']
  }
]

interface Sim {
  info: SessionInfo
  p: Profile
  model: string
  step: number
  planDone: number
  started: number
  nextAt: number
  callSeq: number
  stepStart: number[]
  totalNano: number
  premium: number
  linesAdded: number
  linesRemoved: number
  filesTouched: Set<string>
  context: number
  open: { callId: string; e: NeuralEvent; endAt: number }[]
  /** demandes de permission en attente d'une réponse (alertes) */
  waits: { requestId: string; endAt: number }[]
  finishedAt: number
  /** session « autopilot / goal » simulée : alimente le panneau d'estimation globale */
  long: boolean
  realStart: number
  /** ancienneté fictive au lancement (la démo ne dure pas des heures) */
  offsetMs: number
  endReal: number
  agent?: { id: string; name: string; until: number }
}

/** Simulateur de plusieurs sessions Copilot en parallèle. */
export class DemoEngine {
  private sims: Sim[] = []
  private timer: NodeJS.Timeout | null = null
  private speed = 1
  private t = Date.now()
  private lastReal = Date.now()
  private launchIdx = 0

  constructor(private sink: WatcherSink) {}

  setSpeed(s: number) {
    this.speed = Math.max(0.25, Math.min(8, s))
  }

  start() {
    this.sims = []
    this.launchIdx = 0
    this.t = Date.now()
    this.lastReal = Date.now()
    this.launch()
    this.launch()
    this.timer = setInterval(() => this.tick(), 100)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.sims = []
  }

  private launch() {
    const p = PROFILES[this.launchIdx++ % PROFILES.length]
    const id = `demo-${p.project}-${Math.random().toString(36).slice(2, 6)}`
    const sim: Sim = {
      info: { id, cwd: p.cwd, project: p.project, lastActivity: this.t, active: true, dormant: false, demo: true, source: sourceOf(id) },
      p,
      model: p.models[0],
      step: 0,
      planDone: 0,
      started: this.t,
      nextAt: this.t + 500,
      callSeq: 0,
      stepStart: [this.t],
      totalNano: 0,
      premium: 0,
      linesAdded: 0,
      linesRemoved: 0,
      filesTouched: new Set(),
      context: rnd(18000, 30000),
      open: [],
      waits: [],
      finishedAt: 0,
      long: this.launchIdx % 3 !== 0,
      realStart: Date.now(),
      offsetMs: rnd(25, 80) * 60_000,
      endReal: 0
    }
    this.sims.push(sim)
    const s = sim.info.id
    this.emit([
      { kind: 'session', sessionId: s, ts: this.t, cwd: p.cwd, project: p.project, version: 'demo' },
      { kind: 'model', sessionId: s, ts: this.t, model: sim.model, effort: pick(['medium', 'high']) },
      { kind: 'user', sessionId: s, ts: this.t },
      // L'utilisateur démarre souvent par un skill explicite (`/nom`)
      ...(this.launchIdx === 1 || Math.random() < 0.7 ? [this.skill(sim, p.skills[0], 'user')] : []),
      this.todos(sim)
    ])
    this.publishSessions()
  }

  private publishSessions() {
    this.sink.sessions(this.sims.map((s) => ({ ...s.info })))
  }

  /** Millisecondes réelles par milliseconde simulée. */
  private realPerSim() {
    return SLOWDOWN / this.speed
  }

  private emit(e: NeuralEvent[]) {
    // Le temps simulé ne s'écoule pas au rythme réel : on horodate en temps réel pour les graphiques.
    const now = Date.now()
    // Une durée simulée (span, durée d'appel) est convertie en temps réel, comme celle des outils.
    const real = (simMs: number) => Math.round(simMs * this.realPerSim())
    if (e.length) this.sink.events(e.map((x) =>
      x.kind === 'span' ? { ...x, start: now - real(this.t - x.start), ts: now - real(this.t - x.ts) }
        : x.kind === 'usage' ? { ...x, ts: now, durationMs: real(x.durationMs) }
          : { ...x, ts: now }))
  }

  private tick() {
    const now = Date.now()
    this.t += (now - this.lastReal) * this.speed / SLOWDOWN
    this.lastReal = now
    const out: NeuralEvent[] = []

    for (const sim of this.sims) {
      // Fin des appels en cours
      sim.open = sim.open.filter((o) => {
        if (this.t < o.endAt) return true
        const e = o.e as Extract<NeuralEvent, { kind: 'tool' }>
        const fail = e.category === 'command' && (e.run || /test|tsc|pytest/.test(e.label)) && Math.random() < 0.22
        out.push({ ...e, ts: this.t, phase: 'end', success: !fail })
        return false
      })
      sim.waits = sim.waits.filter((w) => {
        if (this.t < w.endAt) return true
        out.push({ kind: 'wait', sessionId: sim.info.id, ts: this.t, phase: 'end', reason: 'permission', requestId: w.requestId, decision: 'approved', byUser: true })
        return false
      })
      if (sim.agent && this.t > sim.agent.until) {
        out.push({ kind: 'subagent', sessionId: sim.info.id, ts: this.t, phase: 'end', agentId: sim.agent.id, name: sim.agent.name })
        sim.agent = undefined
      }
      if (sim.finishedAt) continue
      if (this.t < sim.nextAt) continue
      this.act(sim, out)
      sim.info.lastActivity = this.t
    }

    // Cycle de vie : retire les sessions terminées, en relance de nouvelles.
    const before = this.sims.length
    this.sims = this.sims.filter((s) => !s.finishedAt || this.t - s.finishedAt < 45_000)
    for (const s of this.sims) if (s.finishedAt && !s.info.dormant && this.t - s.finishedAt > 15_000) {
      s.info.dormant = true
      out.push({ kind: 'end', sessionId: s.info.id, ts: this.t, reason: 'shutdown' })
      this.publishSessions()
    }
    const live = this.sims.filter((s) => !s.finishedAt).length
    if (live < 3 && Math.random() < (0.004 * this.speed) / SLOWDOWN) this.launch()
    if (this.sims.length !== before) this.publishSessions()

    this.emit(out)
    for (const sim of this.sims) this.sink.progress(this.progress(sim))
    this.sink.estimates(this.sims.filter((s) => s.long).map((s) => this.estimate(s)))
  }

  /** Estimation globale simulée d'une session autopilot (la 1re comme issue du modèle, les autres du plan). */
  private estimate(sim: Sim): EstimateInfo {
    const now = Date.now()
    const p = this.progress(sim)
    const startTs = sim.realStart - sim.offsetMs
    if (sim.finishedAt && !sim.endReal) sim.endReal = now
    const done = !!sim.finishedAt
    const elapsed = now - startTs
    const modelAt = sim.realStart + 8000
    return {
      sessionId: sim.info.id,
      startTs,
      endTs: done ? sim.endReal : p.ratio > 0.03 ? startTs + elapsed / p.ratio : null,
      ratio: p.ratio,
      state: p.state,
      source: sim.p === PROFILES[0] ? 'model' : 'plan',
      modelAt: sim.p === PROFILES[0] ? modelAt : null,
      nextAt: done || sim.p !== PROFILES[0] ? null : modelAt + 10 * 60_000,
      pending: false
    }
  }

  private skill(sim: Sim, name: string, trigger: 'user' | 'agent', agentId?: string): NeuralEvent {
    return { kind: 'skill', sessionId: sim.info.id, ts: this.t, name, trigger, source: 'plugin', ...(agentId ? { agentId } : {}) }
  }

  private tool(sim: Sim, out: NeuralEvent[], category: Category, group: string, label: string, tool: string, files?: string[], agentId?: string, durMs?: number, skill?: string) {
    const callId = `${sim.info.id}-c${sim.callSeq++}`
    const model = agentId ? sim.p.models[sim.p.models.length - 1] : sim.model
    const { run, commands } = category === 'command' ? classifyTool(tool, { command: label }) : {}
    const e: NeuralEvent = { kind: 'tool', sessionId: sim.info.id, ts: this.t, phase: 'start', callId, tool, category, group, label, commands, files, run, agentId, model, ...(skill ? { skill } : {}) }
    out.push(e)
    const [lo, hi] = run ? RUN_DURATION[run] : category === 'command' ? [1500, 6000] : category === 'subagent' ? [6000, 12000] : [250, 1800]
    const dur = durMs ?? rnd(lo, hi)
    sim.open.push({ callId, e, endAt: this.t + dur })
  }

  private act(sim: Sim, out: NeuralEvent[]) {
    const s = sim.info.id
    const p = sim.p
    const phase = sim.planDone / p.plan.length
    sim.step++

    // Un « tour » de modèle
    out.push({ kind: 'turn', sessionId: s, ts: this.t, phase: 'start', agentId: sim.agent?.id })
    const input = Math.round(sim.context)
    const output = Math.round(rnd(200, 2600))
    const cacheRead = Math.round(input * rnd(0.6, 0.92))
    const reasoning = Math.round(rnd(0, 900))
    const nano = Math.round(((input - cacheRead) * 1400 + cacheRead * 140 + output * 7000 + reasoning * 7000) * 120)
    sim.totalNano += nano
    const prem = Math.random() < 0.08 ? 1 : 0
    sim.premium += prem
    // Durée totale du tour : parfois précédée d'une réflexion chronométrée (span think), l'usage couvre le reste
    const total = Math.round(rnd(1500, 9000))
    let io = total
    if (Math.random() < 0.6) {
      io = Math.round(total * 0.4)
      out.push({ kind: 'span', sessionId: s, ts: this.t - io, activity: 'think', start: this.t - total, ...(sim.agent ? { agentId: sim.agent.id } : {}) })
    }
    out.push({
      kind: 'usage', sessionId: s, ts: this.t, model: sim.agent ? p.models[p.models.length - 1] : sim.model,
      input, output, cacheRead, cacheWrite: Math.round(rnd(0, 4000)), reasoning, nanoAiu: nano, premium: prem,
      durationMs: io, maxPrompt: 272000, agentId: sim.agent?.id
    })
    sim.context = Math.min(265000, sim.context + rnd(1500, 7000))
    if (sim.context > 230000 && Math.random() < 0.3) sim.context = rnd(40000, 60000) // compaction

    // Actions selon la phase du travail
    const r = Math.random()
    const agentId = sim.agent?.id
    if (phase < 0.3) {
      if (r < 0.08) {
        // Lecture directe d'un SKILL.md (sans invocation)
        const name = pick(p.skills)
        this.tool(sim, out, 'read', 'view', `view skills/${name}/SKILL.md`, 'view', undefined, agentId, undefined, name)
      } else if (r < 0.45) {
        const f = pick(p.files)
        this.tool(sim, out, 'read', 'view', `view ${f}`, 'view', undefined, agentId)
      } else if (r < 0.65) this.tool(sim, out, 'read', 'grep', `grep ${pick(['TODO', 'export', 'auth', 'stream'])}`, 'grep', undefined, agentId)
      else if (r < 0.85) {
        const [srv, tools] = pick(p.mcp)
        this.tool(sim, out, 'mcp', srv, pick(tools), `${srv}-${pick(tools)}`, undefined, agentId)
      } else {
        this.tool(sim, out, 'skill', p.skills[0], p.skills[0], 'skill')
        out.push(this.skill(sim, p.skills[0], 'agent', agentId))
      }
    } else if (phase < 0.8) {
      if (r < 0.5) {
        const f = pick(p.files)
        sim.filesTouched.add(f)
        sim.linesAdded += Math.round(rnd(4, 80))
        sim.linesRemoved += Math.round(rnd(0, 25))
        this.tool(sim, out, 'edit', pick(['edit', 'apply_patch', 'create']), f, 'edit', [f], agentId)
      } else if (r < 0.65) this.tool(sim, out, 'command', 'powershell', pick(p.commands), 'powershell', undefined, agentId)
      else if (r < 0.8) {
        const [srv, tools] = pick(p.mcp)
        this.tool(sim, out, 'mcp', srv, pick(tools), `${srv}-${pick(tools)}`, undefined, agentId)
      } else if (r < 0.9 && !sim.agent) {
        const name = pick(['explore', 'code-review', 'research', 'tester'])
        const id = `${s}-agent-${sim.step}`
        sim.agent = { id, name, until: this.t + rnd(8000, 16000) }
        this.tool(sim, out, 'subagent', 'agents', name, 'task')
        out.push({ kind: 'subagent', sessionId: s, ts: this.t, phase: 'start', agentId: id, name, model: p.models[p.models.length - 1] })
        // Un sous-agent charge souvent un skill de lui-même (implicite)
        out.push(this.skill(sim, pick(p.skills), 'agent', id))
      } else this.tool(sim, out, 'read', 'view', `view ${pick(p.files)}`, 'view', undefined, agentId)
    } else {
      if (r < 0.55) this.tool(sim, out, 'command', 'powershell', pick(p.commands.filter((c) => /test|build|tsc|pytest|ruff|lint/.test(c))) ?? p.commands[0], 'powershell')
      else if (r < 0.75) {
        this.tool(sim, out, 'skill', p.skills[1], p.skills[1], 'skill')
        out.push(this.skill(sim, p.skills[1], 'agent'))
      }
      else {
        const f = pick(p.files)
        sim.filesTouched.add(f)
        sim.linesAdded += Math.round(rnd(1, 20))
        this.tool(sim, out, 'edit', 'edit', f, 'edit', [f])
      }
    }
    out.push({ kind: 'turn', sessionId: s, ts: this.t + 50, phase: 'end', agentId: sim.agent?.id })

    if (Math.random() < 0.04 && p.models.length > 1) {
      sim.model = sim.model === p.models[0] ? p.models[1] : p.models[0]
      out.push({ kind: 'model', sessionId: s, ts: this.t, model: sim.model, effort: pick(['low', 'medium', 'high']) })
    }

    // La session attend une décision de l'utilisateur : permission à accorder, ou question posée par l'agent
    if (!sim.waits.length && !sim.open.some((o) => (o.e as { tool?: string }).tool === 'ask_user')) {
      const w = Math.random()
      if (w < 0.025) {
        const requestId = `${sim.info.id}-perm${sim.callSeq++}`
        sim.waits.push({ requestId, endAt: this.t + rnd(7000, 16000) })
        out.push({ kind: 'wait', sessionId: s, ts: this.t, phase: 'start', reason: 'permission', requestId })
      } else if (w < 0.045) this.tool(sim, out, 'system', 'ask_user', 'Question posée à l’utilisateur', 'ask_user', undefined, undefined, rnd(8000, 18000))
    }

    // Progression du plan
    if (Math.random() < 0.11) {
      sim.planDone++
      sim.stepStart.push(this.t)
      out.push(this.todos(sim))
      out.push({
        kind: 'checkpoint', sessionId: s, ts: this.t, totalNanoAiu: sim.totalNano, premiumRequests: sim.premium,
        linesAdded: sim.linesAdded, linesRemoved: sim.linesRemoved, filesModified: sim.filesTouched.size
      })
      if (sim.planDone >= p.plan.length) {
        sim.finishedAt = this.t
        out.push({ kind: 'done', sessionId: s, ts: this.t, success: true })
        out.push({ kind: 'user', sessionId: s, ts: this.t })
        if (Math.random() < 0.4) out.push(this.skill(sim, pick(p.skills), 'user'))
      }
    }
    sim.nextAt = this.t + rnd(900, 2600)
  }

  /** Liste de todos simulée d'après les étapes du plan. */
  private todos(sim: Sim): NeuralEvent {
    const done = Math.min(sim.p.plan.length, sim.planDone)
    return {
      kind: 'todos',
      sessionId: sim.info.id,
      ts: this.t,
      items: sim.p.plan.map((title, i) => ({ id: String(i + 1), title, status: i < done ? 'done' : i === done ? 'in_progress' : 'pending' }))
    }
  }

  private progress(sim: Sim): ProgressInfo {
    const total = sim.p.plan.length
    const done = Math.min(total, sim.planDone)
    const durations = sim.stepStart.slice(1).map((t, i) => t - sim.stepStart[i])
    const avg = (durations.reduce((a, b) => a + b, 0) + 20000 * 2) / (durations.length + 2)
    const since = this.t - sim.stepStart[sim.stepStart.length - 1]
    const eta = done >= total ? 0 : Math.max(0, avg * (total - done) - Math.min(since, avg * 0.9)) * this.realPerSim()
    return {
      sessionId: sim.info.id,
      items: sim.p.plan.map((text, i) => ({ text, done: i < done })),
      done,
      total,
      ratio: done / total,
      etaMs: sim.finishedAt ? null : eta,
      rough: false,
      state: sim.finishedAt ? 'done' : 'working',
      phase: done / total < 0.3 ? 'exploration' : done / total < 0.8 ? 'implémentation' : 'vérification'
    }
  }
}
