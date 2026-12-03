import { describe, expect, it } from 'vitest'
import type { NeuralEvent } from '../shared/types'
import { DEFAULT_PRICING, type Pricing } from '../shared/pricing'
import { NO_SKILL, SessionState } from '../src/state'
import { execText, skillRows, skillUsdText, type SkillRowVM } from '../src/skills'
import { skillsHtml } from '../src/hud/hud'

const NOW = 1_000_000_000
type UsageEvent = Extract<NeuralEvent, { kind: 'usage' }>
const usage = (id: string, over: Partial<UsageEvent> = {}): UsageEvent => ({
  sessionId: id, ts: NOW, kind: 'usage', model: 'claude-opus-5-5', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0,
  nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, ...over
})
const P: Pricing = { ...DEFAULT_PRICING, aiuUsd: 0.01 }

describe('lignes de skills (TUI et dashboard)', () => {
  it('$ additionné par skill sur les sessions, sessions sans tarif comptées, toujours ≈ ; (aucun skill) en dernier', () => {
    const a = new SessionState('cc:1', 0)
    a.apply(usage('cc:1', { bySkill: 'tdd' })) // 1 M tokens d'entrée Opus 5.5 = 4 $
    a.apply(usage('cc:1', { bySkill: '', input: 10 }))
    const b = new SessionState('cop', 1)
    b.apply({ sessionId: 'cop', ts: NOW, kind: 'skill', name: 'tdd', trigger: 'user' })
    b.apply(usage('cop', { model: 'gpt-5', input: 100, nanoAiu: 3e9 })) // 3 AIU × 0,01 $
    const c = new SessionState('cc:2', 2)
    c.apply(usage('cc:2', { model: 'mystère', bySkill: 'tdd' })) // sans tarif : part null
    const rows = skillRows([a, b, c], P, 'api')
    expect(rows.map((r) => r.name)).toEqual(['tdd', NO_SKILL])
    const [tdd] = rows
    expect(tdd.usd.value).toBeCloseTo(4.03, 6)
    expect(tdd.usd.estimated).toBe(true)
    expect(tdd).toMatchObject({ user: 1, tokens: 2_000_100, sessions: 3, estimated: true, execCount: 0, perExecMin: null })
    // la part de cc:2 ne se convertit pas : total partiel, signalé
    expect(tdd.usdMissing).toBe(1)
    expect(skillUsdText(tdd.usd, tdd.usdMissing)).toBe('4.03*')
    expect(skillRows([c], P, 'api')[0]).toMatchObject({ usd: { value: null, estimated: true }, usdMissing: 1 })
    expect(skillUsdText({ value: null, estimated: true }, 1)).toBe('—')
    expect(skillRows([a], P, 'api')[0].usdMissing).toBe(0)
    expect(skillUsdText({ value: 4, estimated: true }, 0)).toBe('4.00')
    // Copilot sans prix d'un AIU : part non convertie, comptée
    expect(skillRows([a, b], DEFAULT_PRICING, 'api')[0]).toMatchObject({ usdMissing: 1 })
  })

  it('HTML du tableau SKILLS du dashboard : marque et infobulle d’un total partiel, (aucun skill) atténué', () => {
    const row = (over: Partial<SkillRowVM>): SkillRowVM => ({
      name: 'tdd', user: 1, agent: 0, read: 0, tokens: 1000, usd: { value: 3.1, estimated: true }, usdMissing: 0,
      execCount: 0, execMs: 0, perExecMin: null, estimated: false, source: 'plugin', sessions: 2, ...over
    })
    const full = skillsHtml([row({})], '#ff2bd6')
    expect(full).toContain('title="tdd · source : plugin · 2 sessions · exacte"')
    expect(full).toContain('>3.10<')
    expect(full).not.toContain('incomplet')
    const one = skillsHtml([row({ usdMissing: 1 })], '#ff2bd6')
    expect(one).toContain('<span class="susd part">3.10*</span>')
    expect(one).toContain('exacte · incomplet · 1 session sans tarif"')
    expect(skillsHtml([row({ usdMissing: 2 })], '#ff2bd6')).toContain('incomplet · 2 sessions sans tarif')
    const none = skillsHtml([row({ name: NO_SKILL, sessions: 1 })], '#ff2bd6')
    expect(none).toContain('class="srow none"')
    expect(none).toContain('title="(aucun skill) · 1 session · exacte"')
    expect(skillsHtml([row({ name: '<b>' })], '#ff2bd6')).toContain('&lt;b&gt;')
    expect(skillsHtml([], '#ff2bd6')).toContain('Aucun skill détecté.')
    // même entrée → même HTML (le panneau n'est réécrit que s'il change)
    expect(skillsHtml([row({})], '#ff2bd6')).toBe(full)
  })

  it('tokens par minute d’exécution et familles d’exécution', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage('cc:1', { bySkill: 'tdd', input: 120_000 }))
    const tool = (phase: 'start' | 'end', ts: number, run?: 'unit'): NeuralEvent =>
      ({ sessionId: 'cc:1', ts, kind: 'tool', phase, callId: 'c', tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', bySkill: 'tdd', ...(run ? { run } : {}) })
    s.apply(tool('start', NOW, 'unit'))
    s.apply(tool('end', NOW + 60_000))
    const [k] = skillRows([s], P, 'api')
    expect(k).toMatchObject({ execCount: 1, execMs: 60_000, perExecMin: 120_000, execFamilies: ['test'] })
    expect(execText(k)).toBe('tests ×1  1m 00s')
  })

  it('libellé d’exécution : famille unique, familles mêlées, aucune exécution', () => {
    const base = { execCount: 9, execMs: 860_000 }
    expect(execText({ ...base, execFamilies: ['build'] })).toBe('compil. ×9  14m 20s')
    expect(execText({ ...base, execFamilies: ['script'] })).toBe('scripts ×9  14m 20s')
    expect(execText({ ...base, execFamilies: ['build', 'test'] })).toBe('exéc. ×9  14m 20s')
    expect(execText({ ...base })).toBe('exéc. ×9  14m 20s')
    expect(execText({ execCount: 0, execMs: 0 })).toBe('—')
  })
})
