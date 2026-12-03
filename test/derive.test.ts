import { describe, expect, it } from 'vitest'
import type { EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { SessionState, Store } from '../src/state'
import { aggregateModels, aggregateSkills, aggregateTools, commandList, creditTotals, globalEstimate, NO_SKILL, projectedCost, sessionStatus, subagentList, tokenFlux, tokenRate, tokenTotals, tokensPerExecMin } from '../src/derive'

const NOW = 1_000_000_000
const info = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity: NOW, active: true, dormant: false, demo: false, source: sourceOf(id), ...over })
const progress = (id: string, over: Partial<ProgressInfo> = {}): ProgressInfo => ({ sessionId: id, items: [], done: 0, total: 0, ratio: 0, etaMs: null, rough: false, state: 'working', ...over })
type ToolEvent = Extract<NeuralEvent, { kind: 'tool' }>
const toolStart = (id: string, callId: string, over: Partial<ToolEvent> = {}): ToolEvent =>
  ({ sessionId: id, ts: NOW - 5_000, kind: 'tool', phase: 'start', callId, tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', ...over })
const estimate = (id: string, over: Partial<EstimateInfo> = {}): EstimateInfo =>
  ({ sessionId: id, startTs: 0, endTs: null, ratio: 0, state: 'working', source: 'heuristic', modelAt: null, nextAt: null, pending: false, ...over })

function store(...infos: SessionInfo[]) {
  const s = new Store()
  s.setInfos(infos)
  return s
}

describe('sessionStatus', () => {
  it('une attente de permission prime, même pour une session dormante', () => {
    const s = store(info('a', { dormant: true })).get('a')
    expect(sessionStatus(s, 'permission', NOW)).toBe('permission')
  })
  it('un outil en cours avec une progression « waiting » : en cours', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'c1'))
    s.progress = progress('a', { state: 'waiting' })
    expect(sessionStatus(s, undefined, NOW)).toBe('working')
  })
  it('progression « waiting » sans travail en cours : en attente', () => {
    const s = store(info('a')).get('a')
    s.progress = progress('a', { state: 'waiting' })
    expect(sessionStatus(s, undefined, NOW)).toBe('waiting')
  })
  it('session dormante : dormante', () => {
    const s = store(info('a', { dormant: true })).get('a')
    s.progress = progress('a', { state: 'done' })
    expect(sessionStatus(s, undefined, NOW)).toBe('dormant')
  })
})

describe('projectedCost', () => {
  const withCredits = (aiu: number) => {
    const s = store(info('a')).get('a')
    s.apply({ sessionId: 'a', ts: NOW, kind: 'checkpoint', totalNanoAiu: aiu * 1e9, premiumRequests: 0, linesAdded: 0, linesRemoved: 0, filesModified: 0 })
    return s
  }
  it('2 AIU à 50 % → 4 ; 1 % → null ; terminé → les crédits', () => {
    const s = withCredits(2)
    expect(projectedCost(s, progress('a', { ratio: 0.5 }))).toBe(4)
    expect(projectedCost(s, progress('a', { ratio: 0.01 }))).toBeNull()
    expect(projectedCost(s, progress('a', { ratio: 0.3, state: 'done' }))).toBe(2)
    expect(projectedCost(s, null)).toBeNull()
  })
})

describe('agrégats', () => {
  it('aggregateTools additionne les sessions et ignore les travaux en cours des sessions dormantes', () => {
    const st = store(info('a'), info('b', { dormant: true }))
    st.get('a').apply(toolStart('a', 'a1'))
    st.get('a').apply({ ...toolStart('a', 'a1'), phase: 'end', ts: NOW, success: true })
    st.get('a').apply(toolStart('a', 'a2'))
    st.get('b').apply(toolStart('b', 'b1'))
    const tools = aggregateTools(st.list())
    const bash = tools.find((t) => t.key === 'command:bash')!
    expect(bash.count).toBe(3)
    expect(bash.running).toBe(1)
    expect(bash.done).toBe(1)
    expect(bash.totalMs).toBe(5_000)
  })
  it('aggregateTools trie par nombre d’appels décroissant', () => {
    const st = store(info('a'))
    st.get('a').apply(toolStart('a', 'r1', { category: 'read', group: 'view', tool: 'view' }))
    st.get('a').apply(toolStart('a', 'c1'))
    st.get('a').apply(toolStart('a', 'c2'))
    expect(aggregateTools(st.list()).map((t) => t.key)).toEqual(['command:bash', 'read:view'])
  })
  it('aggregateModels sans nano : part calculée sur les appels, somme 1', () => {
    const st = store(info('a'))
    const usage = (model: string): NeuralEvent => ({ sessionId: 'a', ts: NOW, kind: 'usage', model, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0 })
    for (const m of ['gpt-5', 'gpt-5', 'gpt-5', 'haiku']) st.get('a').apply(usage(m))
    const models = aggregateModels(st.list())
    expect(models.map((m) => m.model)).toEqual(['gpt-5', 'haiku'])
    expect(models[0].share).toBeCloseTo(0.75)
    expect(models.reduce((a, m) => a + m.share, 0)).toBeCloseTo(1)
  })
})

describe('globalEstimate', () => {
  it('ratio pondéré par la durée, sessions non terminées d’abord ; null sans estimation', () => {
    const st = store(info('a'), info('b'))
    const est = new Map([
      ['b', estimate('b', { startTs: 0, endTs: 30 * 60_000, ratio: 1, state: 'done' })],
      ['a', estimate('a', { startTs: 0, endTs: 60 * 60_000, ratio: 0.5 })]
    ])
    const g = globalEstimate(st.list(), est, 10 * 60_000)!
    expect(g.ratio).toBeCloseTo((0.5 * 60 + 1 * 30) / 90)
    expect(g.rows.map((r) => r.sessionId)).toEqual(['a', 'b'])
    expect(g).toMatchObject({ startTs: 0, endTs: 60 * 60_000, unknownEnd: false })
    expect(globalEstimate(st.list(), new Map(), NOW)).toBeNull()
  })
})

describe('creditTotals', () => {
  const cp = (id: string, ts: number, aiu: number, premium = 0): NeuralEvent =>
    ({ sessionId: id, ts, kind: 'checkpoint', totalNanoAiu: aiu * 1e9, premiumRequests: premium, linesAdded: 0, linesRemoved: 0, filesModified: 0 })
  it('total, rythme par minute et projection jusqu’à l’ETA ; projection null sans ETA', () => {
    const st = store(info('a'), info('b'))
    st.get('a').apply(cp('a', NOW - 60_000, 1))
    st.get('a').apply(cp('a', NOW, 2, 1.5))
    st.get('b').apply(cp('b', NOW, 0.5, 0.5))
    expect(creditTotals(st.list(), NOW)).toMatchObject({ credits: 2.5, premium: 2, projected: null })
    expect(creditTotals(st.list(), NOW).ratePerMin).toBeCloseTo(1)
    st.get('a').progress = progress('a', { etaMs: 60_000 })
    expect(creditTotals(st.list(), NOW).projected).toBeCloseTo(3.5)
  })
})

type UsageEvent = Extract<NeuralEvent, { kind: 'usage' }>
const usage = (id: string, ts: number, over: Partial<UsageEvent> = {}): UsageEvent => ({
  sessionId: id, ts, kind: 'usage', model: 'm', input: 1000, output: 100, cacheRead: 600, cacheWrite: 0, reasoning: 50,
  nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, ...over
})
const skill = (id: string, name: string, trigger: 'user' | 'agent', ts = NOW): NeuralEvent => ({ sessionId: id, ts, kind: 'skill', name, trigger })

describe('flux de tokens', () => {
  it('tokenFlux additionne les seaux des sessions, en tokens/min, et ignore ce qui sort de la fenêtre', () => {
    const st = store(info('a'), info('b'))
    st.get('a').apply(usage('a', NOW - 20 * 60_000)) // hors fenêtre (10 min)
    st.get('a').apply(usage('a', NOW - 5_000))
    st.get('b').apply(usage('b', NOW - 5_000, { input: 2000, cacheRead: 1000, output: 10, reasoning: 0 }))
    const flux = tokenFlux([st.get('a'), st.get('b')], NOW)
    expect(flux).toHaveLength(61)
    expect(flux[0].t).toBe(NOW - 10 * 60_000)
    expect(flux[60].t).toBe(NOW)
    // seau NOW-10s : cache 600+1000, input (1000-600)+(2000-1000), output 110, reasoning 50 ; ×6 pour passer en /min
    expect(flux[59].values).toEqual([1600 * 6, 1400 * 6, 110 * 6, 50 * 6])
    expect(flux.filter((p) => p.values.some((v) => v > 0))).toHaveLength(1)
  })
  it('tokenRate somme les quatre valeurs par seau', () => {
    const st = store(info('a'))
    st.get('a').apply(usage('a', NOW - 5_000))
    const r = tokenRate([st.get('a')], NOW)
    expect(r).toHaveLength(61)
    expect(r[59]).toBe((600 + 400 + 100 + 50) * 6)
    expect(r[0]).toBe(0)
  })
  it('relevés en retard (sous-agents rejoués après le fil principal) : rangés à leur heure, jamais dans le dernier seau', () => {
    const st = store(info('a'))
    const s = st.get('a')
    s.apply(usage('a', NOW - 5_000))
    s.apply(usage('a', NOW - 125_000)) // dans la fenêtre, sans seau existant
    s.apply(usage('a', NOW - 3 * 3_600_000)) // bien plus ancien que la fenêtre
    const r = tokenRate([s], NOW)
    expect(r[59]).toBe(1150 * 6)
    expect(r[47]).toBe(1150 * 6)
    expect(r.reduce((a, v) => a + v, 0)).toBe(2 * 1150 * 6)
    expect(s.buckets.map((b) => b.t)).toEqual([...s.buckets.map((b) => b.t)].sort((a, b) => a - b))
    expect(s.tokens.input).toBe(3000) // les totaux de la session gardent tout
  })
  it('tokenTotals : totaux et part du cache', () => {
    const st = store(info('a'), info('b'))
    st.get('a').apply(usage('a', NOW))
    st.get('b').apply(usage('b', NOW, { input: 3000, cacheRead: 2400, output: 20, reasoning: 5 }))
    expect(tokenTotals([st.get('a'), st.get('b')])).toEqual({ input: 4000, output: 120, cacheRead: 3000, reasoning: 55, cachePct: 75 })
    expect(tokenTotals([]).cachePct).toBe(0)
  })
})

describe('skills', () => {
  it('SessionState compte explicite, implicite et lectures de SKILL.md (au démarrage seulement)', () => {
    const s = store(info('a')).get('a')
    s.apply(skill('a', 'tdd', 'user', NOW - 3000))
    s.apply(skill('a', 'tdd', 'agent', NOW - 2000))
    s.apply(toolStart('a', 'c1', { tool: 'view', category: 'read', group: 'view', label: 'tdd/SKILL.md', skill: 'tdd', ts: NOW - 1000 }))
    s.apply(toolStart('a', 'c1', { phase: 'end', tool: 'view', category: 'read', group: 'view', label: 'tdd/SKILL.md', skill: 'tdd', ts: NOW, success: true }))
    expect(s.skills.get('tdd')).toMatchObject({ name: 'tdd', user: 1, agent: 1, read: 1, last: NOW - 1000 })
  })
  it('aggregateSkills additionne par nom et trie par total puis par dernier usage', () => {
    const st = store(info('a'), info('b'))
    st.get('a').apply(skill('a', 'tdd', 'user', NOW - 9000))
    st.get('b').apply(skill('b', 'tdd', 'agent', NOW - 8000))
    st.get('a').apply(skill('a', 'plans', 'agent', NOW - 1000))
    st.get('b').apply(skill('b', 'debug', 'user', NOW - 500))
    const agg = aggregateSkills([st.get('a'), st.get('b')])
    expect(agg.map((x) => x.name)).toEqual(['tdd', 'debug', 'plans'])
    expect(agg[0]).toMatchObject({ user: 1, agent: 1, read: 0, last: NOW - 8000 })
  })
})

describe('attribution aux skills', () => {
  const tool = (phase: 'start' | 'end', callId: string, over: Partial<ToolEvent>, ts: number, id = 'cc:1'): ToolEvent =>
    toolStart(id, callId, { phase, ts, ...over })

  it('Claude : tokens exacts par bySkill, réponses hors skill dans (aucun skill)', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage('cc:1', NOW, { input: 1000, output: 100, bySkill: 'tdd' }))
    s.apply(usage('cc:1', NOW, { input: 10, output: 5, bySkill: '' }))
    const [tdd, none] = aggregateSkills([s])
    expect(tdd).toMatchObject({ name: 'tdd', tokens: 1100, estimated: false })
    expect(none).toMatchObject({ name: NO_SKILL, tokens: 15, user: 0, agent: 0, read: 0 })
    expect(tdd.cost.byModel.get('m')).toMatchObject({ input: 400, cacheRead: 600, output: 100 })
    expect([...tdd.sessions]).toEqual(['cc:1'])
  })
  it('Claude : bySkill exact même si une fenêtre est ouverte', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(skill('cc:1', 'brainstorming', 'user'))
    s.apply(usage('cc:1', NOW, { input: 10, output: 0, bySkill: '' }))
    const byName = new Map(aggregateSkills([s]).map((k) => [k.name, k]))
    expect(byName.get('brainstorming')).toMatchObject({ tokens: 0, estimated: false })
    expect(byName.get(NO_SKILL)).toMatchObject({ tokens: 10, estimated: false })
  })
  it('Copilot : fenêtre ouverte par un skill, fermée par le message suivant, marquée estimée', () => {
    const s = new SessionState('abc', 0)
    s.apply(skill('abc', 'brainstorming', 'user'))
    s.apply(usage('abc', NOW, { model: 'gpt-5', input: 500, output: 50 }))
    s.apply({ kind: 'user', sessionId: 'abc', ts: NOW })
    s.apply(usage('abc', NOW, { model: 'gpt-5', input: 7, output: 3 }))
    const byName = new Map(aggregateSkills([s]).map((k) => [k.name, k]))
    expect(byName.get('brainstorming')).toMatchObject({ tokens: 550, estimated: true, user: 1 })
    expect(byName.get(NO_SKILL)).toMatchObject({ tokens: 10, estimated: false })
  })
  it('Copilot : un nouveau skill remplace la fenêtre, la fin de tâche la ferme', () => {
    const s = new SessionState('abc', 0)
    s.apply(skill('abc', 'plans', 'agent'))
    s.apply(skill('abc', 'tdd', 'agent'))
    s.apply(usage('abc', NOW, { input: 100, output: 0 }))
    s.apply({ kind: 'done', sessionId: 'abc', ts: NOW, success: true })
    s.apply(usage('abc', NOW, { input: 1, output: 0 }))
    const byName = new Map(aggregateSkills([s]).map((k) => [k.name, k]))
    expect(byName.get('plans')).toMatchObject({ tokens: 0, estimated: false, agent: 1 })
    expect(byName.get('tdd')).toMatchObject({ tokens: 100, estimated: true })
    expect(byName.get(NO_SKILL)).toMatchObject({ tokens: 1 })
  })
  it('exécutions : tests et compilations, scripts de plus de 30 s ; commande courte ignorée', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(tool('start', 'c1', { category: 'command', run: 'unit', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c1', { category: 'command' }, NOW + 90_000))
    s.apply(tool('start', 'c2', { category: 'command', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c2', { category: 'command' }, NOW + 45_000))
    s.apply(tool('start', 'c3', { category: 'command', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c3', { category: 'command' }, NOW + 2_000))
    s.apply(tool('start', 'c4', { category: 'read', group: 'view', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c4', { category: 'read', group: 'view' }, NOW + 60_000))
    s.apply(usage('cc:1', NOW, { input: 270_000, output: 0, bySkill: 'tdd' }))
    const [k] = aggregateSkills([s])
    expect(k).toMatchObject({ name: 'tdd', execCount: 2, execMs: 135_000, estimated: false })
    expect([...k.execFamilies].sort()).toEqual(['script', 'test'])
    expect(tokensPerExecMin(k)).toBe(120_000)
    expect(s.tools.get('command:bash')).toMatchObject({ count: 3, done: 3, running: 0 })
  })
  it('exécution dans une fenêtre Copilot : estimée ; sans exécution, tokens/min nul', () => {
    const s = new SessionState('abc', 0)
    s.apply(skill('abc', 'tdd', 'agent'))
    s.apply(tool('start', 'c1', { category: 'command', run: 'build' }, NOW, 'abc'))
    s.apply(tool('end', 'c1', { category: 'command' }, NOW + 5_000, 'abc'))
    const [k] = aggregateSkills([s])
    expect(k).toMatchObject({ name: 'tdd', execCount: 1, execMs: 5_000, estimated: true })
    expect([...k.execFamilies]).toEqual(['build'])
    const none = new SessionState('cc:2', 0)
    none.apply(usage('cc:2', NOW, { bySkill: 'x' }))
    expect(tokensPerExecMin(aggregateSkills([none])[0])).toBeNull()
  })
  it('agrégat sur deux sessions : sommes, sessions et estimation combinées', () => {
    const a = new SessionState('cc:1', 0)
    a.apply(usage('cc:1', NOW, { input: 50, output: 0, bySkill: '' }))
    a.apply(usage('cc:1', NOW, { input: 1000, output: 100, bySkill: 'tdd' }))
    a.apply(tool('start', 'c1', { category: 'command', run: 'unit', bySkill: 'tdd' }, NOW))
    a.apply(tool('end', 'c1', { category: 'command' }, NOW + 60_000))
    const b = new SessionState('cop', 1)
    b.apply(skill('cop', 'tdd', 'user'))
    b.apply(usage('cop', NOW, { input: 200, output: 20, cacheRead: 0, nanoAiu: 3e9, premium: 1 }))
    b.apply(tool('start', 'c1', { category: 'command', run: 'unit' }, NOW, 'cop'))
    b.apply(tool('end', 'c1', { category: 'command' }, NOW + 30_000, 'cop'))
    // (aucun skill) vu en premier et à égalité d'usage : toujours en dernier
    expect(aggregateSkills([a]).map((k) => k.name)).toEqual(['tdd', NO_SKILL])
    const agg = aggregateSkills([a, b])
    expect(agg.map((k) => k.name)).toEqual(['tdd', NO_SKILL])
    const [tdd] = agg
    expect(tdd).toMatchObject({ tokens: 1320, execCount: 2, execMs: 90_000, estimated: true, user: 1 })
    expect([...tdd.sessions].sort()).toEqual(['cc:1', 'cop'])
    expect([...tdd.execFamilies]).toEqual(['test'])
    expect(tdd.cost).toMatchObject({ nano: 3e9, premium: 1 })
    expect(tdd.cost.byModel.get('m')).toMatchObject({ input: 600, cacheRead: 600, output: 120 })
    // l'agrégat ne modifie pas l'état des sessions
    expect(a.skills.get('tdd')!.cost.byModel.get('m')).toMatchObject({ input: 400, output: 100 })
    expect([...a.skills.get('tdd')!.sessions]).toEqual(['cc:1'])
  })
})

describe('sous-agents', () => {
  const T = NOW - 600_000
  const agentTool = (callId: string, over: Partial<ToolEvent>, ts: number, id = 'cc:1'): ToolEvent => toolStart(id, callId, { ts, ...over })
  const agentUsage = (over: Partial<UsageEvent>, ts: number, id = 'cc:1'): UsageEvent => usage(id, ts, { input: 0, output: 0, ...over })
  const subStart = (id: string, agentId: string, ts: number, name = agentId): NeuralEvent => ({ kind: 'subagent', sessionId: id, ts, phase: 'start', agentId, name })

  /** `running` actifs (début échelonné, une commande ouverte dans le plus récent) et `done` terminés, début le plus ancien d'abord. */
  function sessionWith({ running, done, now }: { running: number; done: number; now: number }): SessionState {
    const s = new SessionState('cc:1', 0)
    for (let i = 0; i < done; i++) {
      s.apply(subStart('cc:1', `d${i}`, now - 7_200_000 + i * 60_000))
      s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: now - 7_200_000 + i * 60_000 + 30_000, phase: 'end', agentId: `d${i}`, name: `d${i}` })
    }
    for (let i = 0; i < running; i++) s.apply(subStart('cc:1', `r${i}`, now - 600_000 + i * 60_000))
    s.apply(agentTool('cmd', { agentId: `r${running - 1}` }, now - 10_000))
    return s
  }

  it('enregistrement : nom, modèle, appels, tokens, début et fin', () => {
    const s = new SessionState('cc:1', 0)
    s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T, phase: 'start', agentId: 'a1', name: 'explore', model: 'claude-haiku-4-5' })
    s.apply(agentTool('c1', { agentId: 'a1' }, T + 1000)); s.apply(agentTool('c2', { agentId: 'a1' }, T + 2000))
    s.apply(agentUsage({ input: 1000, output: 200, agentId: 'a1' }, T + 3000))
    s.apply(agentUsage({ input: 50, output: 5 }, T + 3000))
    s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T + 134_000, phase: 'end', agentId: 'a1', name: 'explore' })
    expect(s.agents.get('a1')).toMatchObject({ name: 'explore', model: 'claude-haiku-4-5', calls: 2, tokens: 1200, start: T, end: T + 134_000 })
  })
  it('agentId vu avant son démarrage : créé puis complété, début le plus ancien', () => {
    const s = new SessionState('abc', 0)
    s.apply(agentTool('c1', { agentId: 'zz' }, T, 'abc'))
    expect(s.agents.get('zz')).toMatchObject({ name: 'agent', start: T, calls: 1 })
    s.apply({ kind: 'subagent', sessionId: 'abc', ts: T + 5000, phase: 'start', agentId: 'zz', name: 'review' })
    expect(s.agents.get('zz')).toMatchObject({ name: 'review', start: T })
  })
  it('modèle repris de l’usage s’il manque, jamais écrasé ensuite ; dernière activité = plus grand horodatage', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(subStart('cc:1', 'a1', T))
    s.apply(agentUsage({ agentId: 'a1', model: 'm1' }, T + 9000))
    s.apply(agentUsage({ agentId: 'a1', model: 'm2' }, T + 2000))
    expect(s.agents.get('a1')).toMatchObject({ model: 'm1', last: T + 9000 })
  })
  it('un sous-agent relancé après sa fin redevient actif', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(subStart('cc:1', 'a1', T))
    s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T + 1000, phase: 'end', agentId: 'a1', name: 'a1' })
    s.apply(subStart('cc:1', 'a1', T + 2000))
    expect(s.agents.get('a1')).toMatchObject({ start: T, end: null })
  })
  it('200 enregistrements au plus : le plus ancien terminé est retiré, les actifs restent', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(subStart('cc:1', 'actif', T))
    for (let i = 0; i < 250; i++) {
      s.apply(subStart('cc:1', `d${i}`, T + 1 + i))
      s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T + 1 + i, phase: 'end', agentId: `d${i}`, name: 'x' })
    }
    expect(s.agents.size).toBe(200)
    expect(s.agents.has('actif')).toBe(true)
    expect(s.agents.has('d0')).toBe(false)
    expect(s.agents.has('d249')).toBe(true)
  })
  it('liste : actifs d’abord, terminés les plus récents, reste résumé, élément en cours', () => {
    const s = sessionWith({ running: 3, done: 10, now: NOW }) // un appel de commande ouvert dans le plus récent actif
    const { rows, hiddenDone } = subagentList(s, NOW)
    expect(rows).toHaveLength(8); expect(hiddenDone).toBe(5)
    expect(rows.slice(0, 3).every((r) => r.running)).toBe(true)
    expect(rows[0].durationMs).toBeLessThanOrEqual(rows[1].durationMs) // actifs : début le plus récent d'abord
    expect(rows[0].current).toMatchObject({ kind: 'command', label: 'pnpm test' })
    expect(rows[1].current).toBeNull()
    expect(rows.slice(3).map((r) => r.id)).toEqual(['d9', 'd8', 'd7', 'd6', 'd5']) // terminés : fin la plus récente d'abord
    expect(rows[3]).toMatchObject({ running: false, durationMs: 30_000, current: null })
  })
  it('liste : tous les actifs sont montrés même au-delà du maximum, aucun terminé alors', () => {
    const s = sessionWith({ running: 10, done: 2, now: NOW })
    const { rows, hiddenDone } = subagentList(s, NOW)
    expect(rows).toHaveLength(10); expect(rows.every((r) => r.running)).toBe(true); expect(hiddenDone).toBe(2)
    expect(subagentList(s, NOW, 12).rows).toHaveLength(12)
  })
  it('liste : session dormante, plus aucun actif ; sans sous-agent, liste vide', () => {
    const s = sessionWith({ running: 2, done: 1, now: NOW })
    s.info = info('cc:1', { dormant: true })
    expect(subagentList(s, NOW).rows.every((r) => !r.running && r.current === null)).toBe(true)
    expect(subagentList(new SessionState('x', 0), NOW)).toEqual({ rows: [], hiddenDone: 0 })
  })
})

describe('historique des commandes', () => {
  it('début, fin, échec, sous-agent ; seules les commandes', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'c1', { ts: NOW - 9000, label: 'pnpm test' }))
    s.apply(toolStart('a', 'c2', { ts: NOW - 8000, label: 'pnpm build', agentId: 'ag1' }))
    s.apply(toolStart('a', 'r1', { ts: NOW - 7000, category: 'read', group: 'read', label: 'a.ts' }))
    s.apply({ sessionId: 'a', ts: NOW - 1000, kind: 'tool', phase: 'end', callId: 'c1', tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', success: false })
    const { running, done } = commandList(s)
    expect(running.map((c) => c.callId)).toEqual(['c2'])
    expect(running[0]).toMatchObject({ agentId: 'ag1', end: null, success: null })
    expect(done).toEqual([{ callId: 'c1', label: 'pnpm test', since: NOW - 9000, end: NOW - 1000, success: false }])
  })
  it('les appels auxiliaires de shell (read_powershell…) ne sont pas des commandes, ni au début ni à la fin', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'c1', { ts: NOW - 9000, tool: 'powershell', label: 'pnpm test' }))
    s.apply(toolStart('a', 'r1', { ts: NOW - 8000, tool: 'read_powershell', group: 'powershell', label: 'read_powershell' }))
    s.apply(toolStart('a', 'r2', { ts: NOW - 7000, tool: 'stop_bash', label: 'stop_bash' }))
    s.apply({ sessionId: 'a', ts: NOW - 1000, kind: 'tool', phase: 'end', callId: 'r2', tool: 'stop_bash', category: 'command', group: 'bash', label: 'stop_bash', success: true })
    const { running, done } = commandList(s)
    expect(running.map((c) => c.callId)).toEqual(['c1'])
    expect(done).toEqual([])
  })
  it('début rejoué avec le même callId : une seule entrée, fermée par la fin', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'c1', { ts: NOW - 9000 }))
    s.apply(toolStart('a', 'c1', { ts: NOW - 9000 }))
    s.apply({ sessionId: 'a', ts: NOW - 1000, kind: 'tool', phase: 'end', callId: 'c1', tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', success: true })
    const { running, done } = commandList(s)
    expect(running).toEqual([])
    expect(done.map((c) => c.callId)).toEqual(['c1'])
  })
  it('au plus 50 terminées, les plus récentes ; les en cours toujours gardées', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'run', { ts: NOW - 999_000 }))
    for (let i = 0; i < 60; i++) {
      s.apply(toolStart('a', 'c' + i, { ts: NOW - 100_000 + i }))
      s.apply({ sessionId: 'a', ts: NOW - 50_000 + i, kind: 'tool', phase: 'end', callId: 'c' + i, tool: 'bash', category: 'command', group: 'bash', label: 'x', success: true })
    }
    const { running, done } = commandList(s)
    expect(running.map((c) => c.callId)).toEqual(['run'])
    expect(done).toHaveLength(50)
    expect(done[0].callId).toBe('c59'); expect(done[49].callId).toBe('c10')
  })
})
