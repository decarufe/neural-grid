import { describe, expect, it } from 'vitest'
import type { NeuralEvent, ProgressInfo } from '../shared/types'
import { DEFAULT_PRICING, type Pricing } from '../shared/pricing'
import { SessionState } from '../src/state'
import {
  AIU_PRICE_HINT, aiuPriceMissing, costTotals, excludedSessions, formatAmount, formatTotal, incompleteText, modelAmounts, sessionAmount,
  sessionRate, unitLabel, UNITS
} from '../src/cost'

const NOW = 1_000_000_000
const P: Pricing = { ...DEFAULT_PRICING, aiuUsd: 0.01, premiumUsd: 0.04 }
type Usage = Extract<NeuralEvent, { kind: 'usage' }>
const usage = (o: Partial<Usage>): Usage => ({
  kind: 'usage', sessionId: 'x', ts: NOW, model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
  reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, ...o
})
const eta = (id: string, etaMs: number | null): ProgressInfo =>
  ({ sessionId: id, items: [], done: 0, total: 0, ratio: 0.5, etaMs, rough: false, state: 'working' })

describe('ventilation par modèle', () => {
  it('entrée hors cache, écriture 5 min = cacheWrite - cacheWrite1h, cumul par modèle', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ input: 1_110_000, cacheRead: 1_000_000, cacheWrite: 100_000, cacheWrite1h: 60_000, output: 50_000, nanoAiu: 5, premium: 1 }))
    s.apply(usage({ input: 300, cacheRead: 100, cacheWrite: 50, output: 7 }))
    expect(s.cost.byModel.get('claude-opus-5-5')).toEqual({ input: 10_150, output: 50_007, cacheRead: 1_000_100, cacheWrite5m: 40_050, cacheWrite1h: 60_000 })
    expect(s.cost.nano).toBe(5)
    expect(s.cost.premium).toBe(1)
  })
})

describe('sessionAmount', () => {
  it('Claude : $ calculés depuis la ventilation, estimés en abonnement, mesurés en API', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ input: 1_110_000, cacheRead: 1_000_000, cacheWrite: 100_000, cacheWrite1h: 60_000, output: 50_000 }))
    // 10k × 4 + 1M × 0.20 + 40k × 5 + 60k × 8 + 50k × 20 = 0.04 + 0.20 + 0.20 + 0.48 + 1.00 = 1.92 $
    expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(1.92, 6), estimated: false })
    expect(sessionAmount(s, 'usd', P, 'subscription').estimated).toBe(true)
    expect(sessionAmount(s, 'usd', P, 'unknown').estimated).toBe(true)
    expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: expect.closeTo(192, 4), estimated: true })
    expect(sessionAmount(s, 'aiu', { ...P, aiuUsd: null }, 'api')).toEqual({ value: null, estimated: true })
    expect(sessionAmount(s, 'tokens', P, 'api')).toEqual({ value: 1_160_000, estimated: false })
  })
  it('Copilot CLI : AIU mesurés, $ estimés ; sans prix d’AIU → —', () => {
    const s = new SessionState('abc', 0)
    s.apply(usage({ model: 'gpt-5', nanoAiu: 2e9, input: 100, output: 10 }))
    expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: 2, estimated: false })
    expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(0.02, 9), estimated: true })
    expect(sessionAmount(s, 'usd', { ...P, aiuUsd: null }, 'api')).toEqual({ value: null, estimated: true })
    expect(sessionAmount(s, 'tokens', P, 'api')).toEqual({ value: 110, estimated: false })
  })
  it('Copilot CLI : le checkpoint fait foi comme pour les crédits', () => {
    const s = new SessionState('abc', 0)
    s.apply(usage({ model: 'gpt-5', nanoAiu: 1e9 }))
    s.apply({ kind: 'checkpoint', sessionId: 'abc', ts: NOW, totalNanoAiu: 3e9, premiumRequests: 0, linesAdded: 0, linesRemoved: 0, filesModified: 0 } as NeuralEvent)
    expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: 3, estimated: false })
  })
  it('VS Code : requêtes premium converties en $ puis en AIU', () => {
    const s = new SessionState('vsc:1', 0)
    s.apply(usage({ model: 'gpt-5', premium: 3 }))
    expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(0.12, 9), estimated: true })
    expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: expect.closeTo(12, 9), estimated: true })
    expect(sessionAmount(s, 'usd', { ...P, premiumUsd: null }, 'api')).toEqual({ value: null, estimated: true })
  })
  it('modèle sans tarif : exclu s’il a des tokens, ignoré à zéro token', () => {
    const a = new SessionState('cc:a', 0); a.apply(usage({ model: '<synthetic>' })); a.apply(usage({ input: 1_000_000 }))
    expect(sessionAmount(a, 'usd', P, 'api').value).toBeCloseTo(4)
    expect(sessionAmount(a, 'aiu', P, 'api').value).toBeCloseTo(400)
    const b = new SessionState('cc:b', 0); b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    expect(sessionAmount(b, 'usd', P, 'api')).toEqual({ value: null, estimated: false })
    expect(sessionAmount(b, 'aiu', P, 'api')).toEqual({ value: null, estimated: true })
    expect(sessionAmount(b, 'tokens', P, 'api')).toEqual({ value: 10, estimated: false })
  })
})

describe('sessionRate', () => {
  it('Copilot CLI en AIU : rythme des crédits, mesuré', () => {
    const s = new SessionState('abc', 0)
    s.apply(usage({ model: 'gpt-5', ts: NOW - 120_000, nanoAiu: 1e9 }))
    s.apply(usage({ model: 'gpt-5', ts: NOW, nanoAiu: 2e9 }))
    // 2 AIU en 2 min
    expect(sessionRate(s, 'aiu', P, 'api', NOW)).toEqual({ value: expect.closeTo(1, 6), estimated: false })
  })
  it('tokens : seaux des 5 dernières minutes ÷ 5, mesuré', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ ts: NOW - 20 * 60_000, input: 999_999 }))
    s.apply(usage({ ts: NOW - 60_000, input: 600, cacheRead: 200, cacheWrite: 100, output: 400 }))
    expect(sessionRate(s, 'tokens', P, 'api', NOW)).toEqual({ value: 200, estimated: false })
  })
  it('autres cas : montant ÷ tokens × rythme en tokens, estimé ; null sans tokens ou sans tarif', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ ts: NOW - 60_000, input: 500_000 }))
    // 2 $ pour 500k tokens, 100k tokens/min → 0,40 $/min
    expect(sessionRate(s, 'usd', P, 'api', NOW)).toEqual({ value: expect.closeTo(0.4, 6), estimated: true })
    const v = new SessionState('vsc:1', 0)
    v.apply(usage({ model: 'gpt-5', premium: 2 }))
    expect(sessionRate(v, 'usd', P, 'api', NOW)).toEqual({ value: null, estimated: true })
    const b = new SessionState('cc:b', 0); b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    expect(sessionRate(b, 'usd', P, 'api', NOW).value).toBeNull()
  })
  it('session sans aucun usage : rythme nul, pas exclu', () => {
    expect(sessionRate(new SessionState('cc:z', 0), 'usd', P, 'api', NOW)).toEqual({ value: 0, estimated: false })
  })
})

describe('costTotals', () => {
  it('total partiel : marqué estimé, sessions exclues nommées', () => {
    const a = new SessionState('cc:a', 0); a.project = 'alpha'; a.apply(usage({ input: 1_000_000 }))
    const b = new SessionState('cc:b', 0); b.project = 'beta'; b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    const t = costTotals([a, b], 'usd', P, 'api', NOW)
    expect(t.total).toEqual({ value: expect.closeTo(4, 6), estimated: true, excluded: ['beta'] })
  })
  it('modèle <synthetic> à zéro token : total complet et mesuré', () => {
    const a = new SessionState('cc:a', 0); a.project = 'alpha'
    a.apply(usage({ model: '<synthetic>' })); a.apply(usage({ input: 1_000_000 }))
    expect(costTotals([a], 'usd', P, 'api', NOW).total).toEqual({ value: expect.closeTo(4, 6), estimated: false, excluded: [] })
  })
  it('sources mélangées en AIU : Copilot mesuré + Claude estimé → estimé', () => {
    const c = new SessionState('abc', 0); c.apply(usage({ model: 'gpt-5', nanoAiu: 2e9 }))
    const a = new SessionState('cc:a', 0); a.apply(usage({ input: 1_000_000 }))
    const t = costTotals([c, a], 'aiu', P, 'api', NOW)
    expect(t.total).toEqual({ value: expect.closeTo(402, 6), estimated: true, excluded: [] })
  })
  it('rythme et projection : rythme × ETA pour les sessions qui en ont un ; null sinon', () => {
    const c = new SessionState('abc', 0); c.project = 'cli'
    c.apply(usage({ model: 'gpt-5', ts: NOW - 120_000, nanoAiu: 1e9, premium: 1 }))
    c.apply(usage({ model: 'gpt-5', ts: NOW, nanoAiu: 2e9 }))
    let t = costTotals([c], 'aiu', P, 'api', NOW)
    expect(t.ratePerMin).toEqual({ value: expect.closeTo(1, 6), estimated: false, excluded: [] })
    expect(t.projected).toBeNull()
    expect(t.premium).toBe(1)
    c.progress = eta('abc', 10 * 60_000)
    t = costTotals([c], 'aiu', P, 'api', NOW)
    expect(t.projected).toEqual({ value: expect.closeTo(13, 6), estimated: true, excluded: [] })
  })
  it('projection : une session à ETA sans rythme convertible est nommée', () => {
    const v = new SessionState('vsc:1', 0); v.project = 'chat'
    v.apply(usage({ model: 'gpt-5', premium: 2 }))
    v.progress = eta('vsc:1', 60_000)
    const t = costTotals([v], 'usd', P, 'api', NOW)
    expect(t.total).toEqual({ value: expect.closeTo(0.08, 9), estimated: true, excluded: [] })
    expect(t.ratePerMin.excluded).toEqual(['chat'])
    expect(t.projected).toEqual({ value: expect.closeTo(0.08, 9), estimated: true, excluded: ['chat'] })
  })
})

describe('affichage', () => {
  it('formatAmount', () => {
    expect(formatAmount({ value: null, estimated: true }, 'usd')).toBe('—')
    expect(formatAmount({ value: null, estimated: false }, 'tokens')).toBe('—')
    expect(formatAmount({ value: 1.234, estimated: true }, 'usd')).toBe('≈$1.23')
    expect(formatAmount({ value: 1.234, estimated: false }, 'usd')).toBe('$1.23')
    expect(formatAmount({ value: 2, estimated: false }, 'aiu')).toBe('2.00')
    expect(formatAmount({ value: 192, estimated: true }, 'aiu')).toBe('≈192.00')
    expect(formatAmount({ value: 1_234_567, estimated: false }, 'tokens')).toBe('1.2M')
  })
  it('unités et libellés', () => {
    expect(UNITS).toEqual(['tokens', 'aiu', 'usd'])
    expect(UNITS.map(unitLabel)).toEqual(['TOKENS', 'AIU', '$'])
  })
})

describe('modelAmounts', () => {
  it('modelAmounts : part de chaque modèle dans l’unité, modèles sans tarif en dernier', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    s.apply(usage({ input: 1_000_000 }))
    expect(modelAmounts([s], 'usd', P, 'api')).toEqual([
      { model: 'claude-opus-5-5', amount: { value: expect.closeTo(4, 6), estimated: false } },
      { model: 'claude-mystery-9', amount: { value: null, estimated: false } }
    ])
    expect(modelAmounts([s], 'tokens', P, 'api')).toEqual([
      { model: 'claude-opus-5-5', amount: { value: 1_000_000, estimated: false } },
      { model: 'claude-mystery-9', amount: { value: 10, estimated: false } }
    ])
  })
  it('cumule un modèle sur plusieurs sessions, trie par valeur décroissante, AIU Copilot par modèle', () => {
    const a = new SessionState('cc:a', 0); a.apply(usage({ input: 250_000 })) // 1 $ → 100 AIU
    const b = new SessionState('cc:b', 0); b.apply(usage({ input: 250_000 }))
    const c = new SessionState('abc', 0)
    c.apply(usage({ model: 'gpt-5', nanoAiu: 300e9 })); c.apply(usage({ model: 'gpt-5-mini', nanoAiu: 1e9 }))
    expect(modelAmounts([a, b, c], 'aiu', P, 'api')).toEqual([
      { model: 'gpt-5', amount: { value: 300, estimated: false } },
      { model: 'claude-opus-5-5', amount: { value: expect.closeTo(200, 6), estimated: true } },
      { model: 'gpt-5-mini', amount: { value: 1, estimated: false } }
    ])
  })
  it('VS Code : requêtes premium réparties selon les appels de chaque modèle', () => {
    const v = new SessionState('vsc:1', 0)
    v.apply(usage({ model: 'gpt-5', premium: 3 })); v.apply(usage({ model: 'gpt-5' })); v.apply(usage({ model: 'gpt-4o', premium: 1 }))
    expect(modelAmounts([v], 'usd', P, 'api')).toEqual([
      { model: 'gpt-5', amount: { value: expect.closeTo(0.16 * 2 / 3, 9), estimated: true } },
      { model: 'gpt-4o', amount: { value: expect.closeTo(0.16 / 3, 9), estimated: true } }
    ])
  })
  it('modèle sans tarif à zéro token : 0, pas —', () => {
    const s = new SessionState('cc:1', 0); s.apply(usage({ model: '<synthetic>' }))
    expect(modelAmounts([s], 'usd', P, 'api')).toEqual([{ model: '<synthetic>', amount: { value: 0, estimated: false } }])
  })
})

describe('panneau AI CREDITS', () => {
  it('sessions exclues : union du total, du rythme et de la projection, comme la TUI', () => {
    const v = new SessionState('vsc:1', 0); v.project = 'chat'
    v.apply(usage({ model: 'gpt-5', premium: 2 })); v.progress = eta('vsc:1', 60_000)
    const b = new SessionState('cc:b', 0); b.project = 'beta'; b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    const t = costTotals([v, b], 'usd', P, 'api', NOW)
    expect(excludedSessions(t).sort()).toEqual(['beta', 'chat'])
  })
  it('texte de la marque incomplet', () => {
    expect(incompleteText(1)).toBe('incomplet · 1 session sans tarif')
    expect(incompleteText(3)).toBe('incomplet · 3 sessions sans tarif')
  })
  it('formatTotal : — quand aucune session n’a de montant, ≈ sur un total partiel, — sans projection', () => {
    expect(formatTotal({ value: 0, estimated: true, excluded: ['a', 'b'] }, 2, 'usd')).toBe('—')
    expect(formatTotal({ value: 4, estimated: true, excluded: ['b'] }, 2, 'usd')).toBe('≈$4.00')
    expect(formatTotal({ value: 2, estimated: false, excluded: [] }, 1, 'aiu')).toBe('2.00')
    expect(formatTotal({ value: 0, estimated: false, excluded: [] }, 0, 'aiu')).toBe('0.00')
    expect(formatTotal(null, 2, 'aiu')).toBe('—')
  })
  it('aiuPriceMissing : vrai seulement si un prix d’AIU rendrait une session convertible', () => {
    const noAiu = { ...P, aiuUsd: null }
    const a = new SessionState('cc:a', 0); a.apply(usage({ input: 1_000 }))
    const m = new SessionState('cc:m', 0); m.apply(usage({ model: 'claude-mystery-9', input: 10 }))
    const c = new SessionState('abc', 0); c.apply(usage({ model: 'gpt-5', nanoAiu: 1e9 }))
    expect(aiuPriceMissing([a], 'aiu', noAiu, 'unknown')).toBe(true)
    expect(aiuPriceMissing([a], 'usd', noAiu, 'unknown')).toBe(false)
    expect(aiuPriceMissing([m], 'aiu', noAiu, 'unknown')).toBe(false)
    expect(aiuPriceMissing([c], 'usd', noAiu, 'unknown')).toBe(true)
    expect(aiuPriceMissing([a, c], 'tokens', noAiu, 'unknown')).toBe(false)
    expect(aiuPriceMissing([a], 'aiu', P, 'unknown')).toBe(false)
    expect(AIU_PRICE_HINT).toBe("Réglez le prix d'un AIU pour convertir")
  })
})
