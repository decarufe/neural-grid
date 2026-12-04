import { describe, expect, it } from 'vitest'
import type { NeuralEvent, SessionInfo } from '../shared/types'
import { timeSpans } from '../src/derive'
import { TOOL_STALE_MS } from '../shared/activity'
import { SPAN_MAX, SessionState, WINDOW_MS } from '../src/state'

const T = 1_000_000

const span = (activity: 'io' | 'think', start: number, ts: number, agentId?: string): NeuralEvent => ({
  sessionId: 's1',
  ts,
  kind: 'span',
  activity,
  start,
  ...(agentId ? { agentId } : {})
})

const usage = (ts: number, durationMs: number): NeuralEvent => ({
  sessionId: 's1',
  ts,
  kind: 'usage',
  model: 'm',
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  nanoAiu: 0,
  premium: 0,
  durationMs,
  maxPrompt: 0
})

const tool = (phase: 'start' | 'end', ts: number, callId: string, name: string, category: 'command' | 'read' | 'system', label = '', agentId?: string): NeuralEvent => ({
  sessionId: 's1',
  ts,
  kind: 'tool',
  phase,
  callId,
  tool: name,
  category,
  group: name,
  label,
  ...(agentId ? { agentId } : {})
})

const info = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  id: 's1',
  cwd: 'C:/w',
  project: 'p',
  lastActivity: T,
  active: true,
  dormant: false,
  demo: false,
  source: 'claude',
  ...over
})

describe('journal des intervalles de temps', () => {
  it('span think puis deux io contigus : le second io prolonge le premier', () => {
    const s = new SessionState('s1', 0)
    s.apply(span('think', T, T + 4000))
    s.apply(span('io', T + 4000, T + 4400))
    s.apply(span('io', T + 4400, T + 6000))
    expect(s.spans).toEqual([
      { kind: 'think', start: T, end: T + 4000, label: '' },
      { kind: 'io', start: T + 4000, end: T + 6000, label: '' }
    ])
  })

  it('deux io contigus sur des fils différents ne fusionnent pas', () => {
    const s = new SessionState('s1', 0)
    s.apply(span('io', T, T + 1000))
    s.apply(span('io', T + 1000, T + 2000, 'a1'))
    expect(s.spans.length).toBe(2)
    expect(s.spans[1].agentId).toBe('a1')
  })

  it('usage : durationMs > 0 → io [ts - durationMs, ts] ; durationMs 0 → aucun span', () => {
    const s = new SessionState('s1', 0)
    s.apply(usage(T + 3000, 2500))
    s.apply(usage(T + 9000, 0))
    expect(s.spans).toEqual([{ kind: 'io', start: T + 500, end: T + 3000, label: '' }])
  })

  it('outils : Bash → command, Read → tool, read_powershell → tool, AskUserQuestion ignoré ; la fin ferme par callId', () => {
    const s = new SessionState('s1', 0)
    s.apply(tool('start', T, 'c1', 'Bash', 'command', 'pnpm test'))
    s.apply(tool('start', T + 100, 'c2', 'Read', 'read', 'src/a.ts'))
    s.apply(tool('start', T + 200, 'c3', 'read_powershell', 'command', ''))
    s.apply(tool('start', T + 300, 'c4', 'AskUserQuestion', 'system', 'Quoi ?'))
    s.apply(tool('start', T + 400, 'c5', 'ask_user', 'system', 'Quoi ?'))
    expect(s.spans.map((x) => [x.kind, x.label, x.end])).toEqual([
      ['command', 'pnpm test', null],
      ['tool', 'Read src/a.ts', null],
      ['tool', 'read_powershell', null]
    ])
    s.apply(tool('end', T + 5000, 'c1', 'Bash', 'command', 'pnpm test'))
    s.apply(tool('end', T + 6000, 'c2', 'Read', 'read', 'src/a.ts'))
    s.apply(tool('end', T + 7000, 'c4', 'AskUserQuestion', 'system', 'Quoi ?'))
    expect(s.spans.map((x) => [x.kind, x.end])).toEqual([
      ['command', T + 5000],
      ['tool', T + 6000],
      ['tool', null]
    ])
    expect(s.spans.some((x) => x.label.includes('Quoi'))).toBe(false)
  })

  it('un start rejoué (même callId ouvert) ne crée pas de doublon', () => {
    const s = new SessionState('s1', 0)
    s.apply(tool('start', T, 'c1', 'Read', 'read', 'a'))
    s.apply(tool('start', T + 10, 'c1', 'Read', 'read', 'a'))
    expect(s.spans.length).toBe(1)
  })

  it("au-delà de SPAN_MAX : le span terminé à la fin la plus ancienne sort, même inséré en dernier ; les spans ouverts restent", () => {
    const s = new SessionState('s1', 0)
    for (let i = 0; i < SPAN_MAX; i++) {
      // fins croissantes, non contiguës : aucune fusion
      s.apply(span('io', T + 10_000 + i * 100, T + 10_000 + i * 100 + 50))
    }
    s.apply(tool('start', T + 5000, 'open', 'Read', 'read', 'x'))
    s.apply(span('io', T, T + 1))
    expect(s.spans.length).toBe(SPAN_MAX + 1)
    expect(s.spans.some((x) => x.end === T + 1)).toBe(false)
    expect(s.spans.some((x) => x.end === null && x.label === 'Read x')).toBe(true)
  })
})

describe('timeSpans', () => {
  it('garde les spans qui finissent dans les 10 dernières min, triés par début', () => {
    const s = new SessionState('s1', 0)
    const now = T + 2 * WINDOW_MS
    s.apply(span('io', now - 1000, now - 500))
    s.apply(span('think', now - WINDOW_MS - 5000, now - WINDOW_MS - 1000)) // trop ancien
    s.apply(span('think', now - WINDOW_MS - 2000, now - WINDOW_MS)) // finit pile à la limite
    s.apply(span('io', now - 3000, now - 2000))
    const out = timeSpans([s], now)
    expect(out.map((x) => x.start)).toEqual([now - WINDOW_MS - 2000, now - 3000, now - 1000])
    expect(out.every((x) => !x.open)).toBe(true)
  })

  it('timeSpans : windowMs borne la fenêtre', () => {
    const s = new SessionState('s1', 0)
    const now = T + 2 * WINDOW_MS
    s.apply(span('io', now - 7 * 60_000, now - 6 * 60_000))
    expect(timeSpans([s], now)).toHaveLength(1)
    expect(timeSpans([s], now, false, 300_000)).toHaveLength(0)
  })

  it('un span ouvert finit à now (open: true) ; session dormante : à info.lastActivity (open: false)', () => {
    const s = new SessionState('s1', 0)
    s.apply(tool('start', T, 'c1', 'Bash', 'command', 'pnpm test'))
    const now = T + 60_000
    expect(timeSpans([s], now)).toEqual([
      { kind: 'command', start: T, end: now, open: true, label: 'pnpm test', agent: false }
    ])
    s.info = info({ dormant: true, lastActivity: T + 20_000 })
    expect(timeSpans([s], now)).toEqual([
      { kind: 'command', start: T, end: T + 20_000, open: false, label: 'pnpm test', agent: false }
    ])
  })

  it("un io est découpé autour des outils du même fil ; un outil d'un autre fil ne le coupe pas ; un io couvert disparaît", () => {
    const s = new SessionState('s1', 0)
    s.apply(span('io', T, T + 10_000))
    s.apply(tool('start', T + 2000, 'c1', 'Bash', 'command', 'pnpm test'))
    s.apply(tool('end', T + 5000, 'c1', 'Bash', 'command', 'pnpm test'))
    s.apply(span('io', T + 20_000, T + 30_000))
    s.apply(tool('start', T + 22_000, 'c2', 'Read', 'read', 'a', 'a1'))
    s.apply(tool('end', T + 25_000, 'c2', 'Read', 'read', 'a', 'a1'))
    s.apply(span('io', T + 40_000, T + 43_000))
    s.apply(tool('start', T + 39_000, 'c3', 'Read', 'read', 'b'))
    s.apply(tool('end', T + 44_000, 'c3', 'Read', 'read', 'b'))
    const out = timeSpans([s], T + 60_000).filter((x) => x.kind === 'io')
    expect(out.map((x) => [x.start - T, x.end - T])).toEqual([
      [0, 2000],
      [5000, 10_000],
      [20_000, 30_000]
    ])
  })

  it('un io est aussi découpé par un outil ouvert (fin = now)', () => {
    const s = new SessionState('s1', 0)
    s.apply(span('io', T, T + 10_000))
    s.apply(tool('start', T + 6000, 'c1', 'Read', 'read', 'a'))
    const out = timeSpans([s], T + 12_000).filter((x) => x.kind === 'io')
    expect(out.map((x) => [x.start - T, x.end - T])).toEqual([[0, 6000]])
  })

  it('un span ouvert depuis TOOL_STALE_MS est ignoré (session active) ; depuis TOOL_STALE_MS - 1 il reste', () => {
    const s = new SessionState('s1', 0)
    s.apply(tool('start', T, 'c1', 'Bash', 'command', 'vieux'))
    s.apply(tool('start', T + 1, 'c2', 'Read', 'read', 'récent'))
    const out = timeSpans([s], T + TOOL_STALE_MS)
    expect(out.map((x) => [x.label, x.open])).toEqual([['Read récent', true]])
  })

  it('session dormante : un span qui commence après la dernière activité a une durée nulle, jamais négative', () => {
    const s = new SessionState('s1', 0)
    s.apply(tool('start', T + 5000, 'c1', 'Bash', 'command', 'x'))
    s.info = info({ dormant: true, lastActivity: T })
    const [g] = timeSpans([s], T + 10_000)
    expect(g.end).toBe(g.start)
  })

  it('withSession → session = nom de la session ; agentId → agent: true', () => {
    const s = new SessionState('s1', 0)
    s.project = 'proj'
    s.apply(span('io', T, T + 1000))
    s.apply(span('think', T + 1000, T + 2000, 'a1'))
    const now = T + 3000
    const plain = timeSpans([s], now)
    expect(plain.every((x) => x.session === undefined)).toBe(true)
    const withS = timeSpans([s], now, true)
    expect(withS.map((x) => [x.session, x.agent])).toEqual([
      ['proj', false],
      ['proj', true]
    ])
  })
})
