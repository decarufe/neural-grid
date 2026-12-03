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

  it('montre au moins un skill explicite et un implicite en 20 s', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const skills = run(seed, 20_000).filter((e): e is Extract<NeuralEvent, { kind: 'skill' }> => e.kind === 'skill')
      expect(skills.some((e) => e.trigger === 'user'), `graine ${seed} : explicite`).toBe(true)
      expect(skills.some((e) => e.trigger === 'agent'), `graine ${seed} : implicite`).toBe(true)
    }
  })

  it('lit parfois un SKILL.md sans l’invoquer', () => {
    const reads = run(3, 120_000).filter((e) => e.kind === 'tool' && e.phase === 'start' && e.skill)
    expect(reads.length).toBeGreaterThan(0)
  })
})

describe('démo : temps de réflexion', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('la démo émet des spans think dont le début précède la fin, et l\'usage qui suit couvre le reste', () => {
    const events = run(1, 20_000)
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
