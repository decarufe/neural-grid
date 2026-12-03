import { describe, expect, it } from 'vitest'
import type { EstimateInfo, NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { Store } from '../src/state'
import { aggregateModels, aggregateSkills, aggregateTools, creditTotals, globalEstimate, projectedCost, sessionStatus, tokenFlux, tokenRate, tokenTotals } from '../src/derive'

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
