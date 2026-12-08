import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NeuralEvent } from '../shared/types'
import { DemoEngine } from '../electron/demo'
import type { WatcherSink } from '../electron/watcher'

/** Générateur pseudo-aléatoire déterministe (LCG) pour rendre la démo reproductible. */
function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function run(seed: number, ms: number): NeuralEvent[] {
  vi.useFakeTimers({ now: 1_700_000_000_000 })
  vi.spyOn(Math, 'random').mockImplementation(seeded(seed))
  const events: NeuralEvent[] = []
  const sink: WatcherSink = { events: (e) => events.push(...e), sessions: () => {}, progress: () => {}, estimates: () => {} }
  const demo = new DemoEngine(sink)
  demo.start()
  vi.advanceTimersByTime(ms)
  demo.stop()
  return events
}

describe('démo : skills', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('montre au moins un skill explicite et un implicite en 200 s', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const skills = run(seed, 200_000).filter((e): e is Extract<NeuralEvent, { kind: 'skill' }> => e.kind === 'skill')
      expect(skills.some((e) => e.trigger === 'user'), `graine ${seed} : explicite`).toBe(true)
      expect(skills.some((e) => e.trigger === 'agent'), `graine ${seed} : implicite`).toBe(true)
    }
  })

  it('lit parfois un SKILL.md sans l’invoquer', () => {
    const reads = run(3, 1_200_000).filter((e) => e.kind === 'tool' && e.phase === 'start' && e.skill)
    expect(reads.length).toBeGreaterThan(0)
  })
})

describe('démo : temps de réflexion', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('la démo émet des spans think dont le début précède la fin, et l\'usage qui suit couvre le reste', () => {
    const events = run(1, 200_000)
    const spans = events.filter((e): e is Extract<NeuralEvent, { kind: 'span' }> => e.kind === 'span' && e.activity === 'think')
    expect(spans.length).toBeGreaterThan(0)
    for (const span of spans) {
      expect(span.start).toBeLessThan(span.ts)
      const i = events.indexOf(span)
      const usage = events.slice(i + 1).find((e): e is Extract<NeuralEvent, { kind: 'usage' }> => e.kind === 'usage' && e.sessionId === span.sessionId)
      expect(usage, 'usage qui suit').toBeDefined()
      expect(usage!.ts - usage!.durationMs).toBe(span.ts)
    }
  })
})

describe('démo : rythme proche du réel', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('va dix fois moins vite : tours espacés d’au moins 9 s, lectures d’au moins 2,5 s, réflexions d’au moins 9 s', () => {
    const events = run(1, 600_000)
    const turns = new Map<string, number[]>()
    for (const e of events) if (e.kind === 'turn' && e.phase === 'start') turns.set(e.sessionId, [...(turns.get(e.sessionId) ?? []), e.ts])
    const gaps = [...turns.values()].flatMap((ts) => ts.slice(1).map((t, i) => t - ts[i]))
    expect(gaps.length).toBeGreaterThan(5)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(9000)

    const starts = new Map<string, number>()
    const reads: number[] = []
    for (const e of events) {
      if (e.kind !== 'tool' || e.category !== 'read') continue
      if (e.phase === 'start') starts.set(e.callId, e.ts)
      else if (starts.has(e.callId)) reads.push(e.ts - starts.get(e.callId)!)
    }
    expect(reads.length).toBeGreaterThan(0)
    expect(Math.min(...reads)).toBeGreaterThanOrEqual(2500)

    const thinks = events.filter((e): e is Extract<NeuralEvent, { kind: 'span' }> => e.kind === 'span' && e.activity === 'think')
    expect(thinks.length).toBeGreaterThan(0)
    for (const t of thinks) expect(t.ts - t.start).toBeGreaterThanOrEqual(9000)
  })
  it('une session terminée se ferme (une seule fin shutdown, après done) ; une permission est accordée par l’utilisateur', () => {
    const events = run(7, 3_600_000)
    // la fermeture suit la fin de 15 s simulées (150 s réelles) : seules les sessions terminées assez tôt sont vérifiées
    const last = Math.max(...events.map((e) => e.ts))
    const done = events.filter((e) => e.kind === 'done' && e.ts < last - 300_000)
    expect(done.length).toBeGreaterThan(0)
    for (const d of done) {
      const ends = events.filter((e) => e.kind === 'end' && e.sessionId === d.sessionId)
      expect(ends).toEqual([expect.objectContaining({ reason: 'shutdown' })])
      expect(ends[0].ts).toBeGreaterThanOrEqual(d.ts)
    }
    const granted = events.filter((e) => e.kind === 'wait' && e.phase === 'end')
    expect(granted.length).toBeGreaterThan(0)
    for (const w of granted) expect(w).toMatchObject({ decision: 'approved', byUser: true })
  })
})
