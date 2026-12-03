import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PRICING, normalizePricing, rateFor } from '../shared/pricing'
import { loadPricing, neuralHome, savePricing, watchPricing } from '../electron/pricing'

const dirs: string[] = []
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'ng-pricing-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const rate = (n: number) => ({ input: n, output: n, cacheWrite5m: n, cacheWrite1h: n, cacheRead: n })

describe('rateFor', () => {
  it('clé exacte, suffixe [1m] ou date retirés, plus long préfixe', () => {
    expect(rateFor('claude-opus-5-5', DEFAULT_PRICING)?.input).toBe(4)
    expect(rateFor('claude-opus-5-5[1m]', DEFAULT_PRICING)?.output).toBe(20)
    expect(rateFor('claude-haiku-4-5-20251001', DEFAULT_PRICING)?.cacheRead).toBe(0.1)
    expect(rateFor('claude-sonnet-5-5-preview', DEFAULT_PRICING)?.input).toBe(2)
    expect(rateFor('gpt-5', DEFAULT_PRICING)).toBeNull()
    expect(rateFor('<synthetic>', DEFAULT_PRICING)).toBeNull()
  })

  it('le plus long préfixe l’emporte sur un préfixe plus court', () => {
    expect(rateFor('claude-fable-5-2-x', DEFAULT_PRICING)?.input).toBe(8)
    expect(rateFor('claude-fable-5-x', DEFAULT_PRICING)?.input).toBe(10)
  })
})

describe('normalizePricing', () => {
  it('garde les défauts pour les valeurs absentes, négatives ou non finies', () => {
    const p = normalizePricing({ aiuUsd: -1, premiumUsd: 0.05, claude: { 'claude-opus-5-5': { input: 'x', output: 30 } } })
    expect(p.aiuUsd).toBeNull()
    expect(p.premiumUsd).toBe(0.05)
    expect(p.claude['claude-opus-5-5']).toMatchObject({ input: 4, output: 30 })
  })

  it('entrée inconnue ou illisible → défauts ; nouveau modèle incomplet ignoré', () => {
    expect(normalizePricing(null)).toEqual(DEFAULT_PRICING)
    expect(normalizePricing('x')).toEqual(DEFAULT_PRICING)
    const p = normalizePricing({ aiuUsd: Infinity, claude: { 'claude-new-9': { input: 1 }, 'claude-new-8': rate(2) } })
    expect(p.aiuUsd).toBeNull()
    expect(p.claude['claude-new-9']).toBeUndefined()
    expect(p.claude['claude-new-8']).toEqual(rate(2))
  })
})

describe('neuralHome', () => {
  it('$NEURAL_GRID_HOME sinon ~/.neural-grid', () => {
    expect(neuralHome({ NEURAL_GRID_HOME: 'X:\\h' })).toBe('X:\\h')
    expect(neuralHome({})).toMatch(/\.neural-grid$/)
  })
})

describe('fichier de tarifs', () => {
  it('additionalModelCostsCache a priorité sur les défauts, pas sur un modèle fixé par l’utilisateur', async () => {
    const dir = tmp()
    const cj = join(tmp(), 'claude.json')
    const cost = (i: number, o: number, w: number, w1: number, r: number) => ({
      inputTokens: i, outputTokens: o, promptCacheWriteTokens: w, promptCacheWrite1hTokens: w1, promptCacheReadTokens: r
    })
    writeFileSync(cj, JSON.stringify({
      additionalModelCostsCache: {
        'claude-opus-5-5': cost(3, 15, 3.75, 6, 0.3),
        'claude-new-9': cost(1, 2, 1.25, 2, 0.1),
        'claude-bad': { inputTokens: -1 }
      }
    }))
    writeFileSync(join(dir, 'pricing.json'), JSON.stringify({ claude: { 'claude-new-9': rate(7) }, userModels: ['claude-new-9'] }))
    const p = await loadPricing(dir, cj)
    expect(p.claude['claude-opus-5-5']).toEqual({ input: 3, output: 15, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3 })
    expect(p.claude['claude-new-9']).toEqual(rate(7))
    expect(p.claude['claude-bad']).toBeUndefined()
  })

  it('claude.json absent ou illisible → tarifs de pricing.json / défauts', async () => {
    const dir = tmp()
    expect(await loadPricing(dir, join(dir, 'absent.json'))).toEqual(DEFAULT_PRICING)
    const cj = join(dir, 'claude.json')
    writeFileSync(cj, '{pas du json')
    expect(await loadPricing(dir, cj)).toEqual(DEFAULT_PRICING)
  })

  it('savePricing puis loadPricing donnent la même valeur ; fichier illisible → défauts', async () => {
    const dir = tmp()
    const none = join(dir, 'none.json')
    const p = { ...DEFAULT_PRICING, aiuUsd: 0.01, claude: { ...DEFAULT_PRICING.claude, 'claude-x': rate(9) } }
    await savePricing(p, join(dir, 'sub'), ['claude-x'])
    expect(await loadPricing(join(dir, 'sub'), none)).toEqual(p)
    writeFileSync(join(dir, 'pricing.json'), '{cassé')
    expect(await loadPricing(dir, none)).toEqual(DEFAULT_PRICING)
  })
})

describe('savePricing et userModels', () => {
  const cacheFor = (model: string): string => {
    const cj = join(tmp(), 'claude.json')
    writeFileSync(cj, JSON.stringify({
      additionalModelCostsCache: {
        [model]: { inputTokens: 1, outputTokens: 2, promptCacheWriteTokens: 3, promptCacheWrite1hTokens: 4, promptCacheReadTokens: 5 }
      }
    }))
    return cj
  }

  it('conserve les userModels existants : le cache de claude.json ne reprend pas le dessus', async () => {
    const dir = tmp()
    writeFileSync(join(dir, 'pricing.json'), JSON.stringify({ claude: { 'claude-x': rate(7) }, userModels: ['claude-x'] }))
    const cj = cacheFor('claude-x')
    const p = await loadPricing(dir, cj)
    expect(p.claude['claude-x']).toEqual(rate(7))
    await savePricing(p, dir)
    expect((await loadPricing(dir, cj)).claude['claude-x']).toEqual(rate(7))
  })

  it('ajoute les modèles passés à ceux déjà fixés (union sans doublon)', async () => {
    const dir = tmp()
    writeFileSync(join(dir, 'pricing.json'), JSON.stringify({ userModels: ['claude-x', 'claude-y'] }))
    await savePricing({ ...DEFAULT_PRICING, claude: { ...DEFAULT_PRICING.claude, 'claude-y': rate(8) } }, dir, ['claude-y', 'claude-z'])
    const saved = JSON.parse(readFileSync(join(dir, 'pricing.json'), 'utf8'))
    expect([...saved.userModels].sort()).toEqual(['claude-x', 'claude-y', 'claude-z'])
    const cj = cacheFor('claude-y')
    expect((await loadPricing(dir, cj)).claude['claude-y']).toEqual(rate(8))
  })

  it('n’écrit que les modèles fixés et ceux déjà présents : les tarifs par défaut ne sont pas figés dans le fichier', async () => {
    const dir = tmp()
    const none = join(dir, 'none.json')
    const edited = { ...DEFAULT_PRICING, aiuUsd: 0.01, claude: { ...DEFAULT_PRICING.claude, 'claude-opus-5-5': rate(3) } }
    await savePricing(edited, dir, ['claude-opus-5-5'])
    const saved = JSON.parse(readFileSync(join(dir, 'pricing.json'), 'utf8'))
    expect(Object.keys(saved.claude)).toEqual(['claude-opus-5-5'])
    expect(saved).toMatchObject({ aiuUsd: 0.01, premiumUsd: 0.04, userModels: ['claude-opus-5-5'] })
    // un défaut non modifié vient toujours de DEFAULT_PRICING : une version future qui le change s'applique
    const loaded = await loadPricing(dir, none)
    expect(loaded).toEqual(edited)
    expect(loaded.claude['claude-sonnet-5-5']).toBe(DEFAULT_PRICING.claude['claude-sonnet-5-5'])
    // prix d'un AIU remis à « aucun » : null écrit, relu null
    await savePricing({ ...edited, aiuUsd: null }, dir)
    expect((await loadPricing(dir, none)).aiuUsd).toBeNull()
  })

  it('garde les modèles déjà présents dans le fichier, avec leur nouveau tarif', async () => {
    const dir = tmp()
    const none = join(dir, 'none.json')
    writeFileSync(join(dir, 'pricing.json'), JSON.stringify({ claude: { 'claude-old': rate(2) } }))
    const p = await loadPricing(dir, none)
    await savePricing({ ...p, claude: { ...p.claude, 'claude-old': rate(5) }, premiumUsd: 0.05 }, dir)
    const saved = JSON.parse(readFileSync(join(dir, 'pricing.json'), 'utf8'))
    expect(saved.claude).toEqual({ 'claude-old': rate(5) })
    expect(saved.premiumUsd).toBe(0.05)
  })

  it('fichier absent ou illisible : pas de liste précédente, seuls les modèles passés sont fixés', async () => {
    const dir = tmp()
    await savePricing(DEFAULT_PRICING, dir)
    expect(JSON.parse(readFileSync(join(dir, 'pricing.json'), 'utf8')).userModels).toEqual([])
    writeFileSync(join(dir, 'pricing.json'), '{cassé')
    await savePricing(DEFAULT_PRICING, dir, ['claude-y'])
    expect(JSON.parse(readFileSync(join(dir, 'pricing.json'), 'utf8')).userModels).toEqual(['claude-y'])
  })
})

describe('watchPricing', () => {
  it('relit le fichier quand sa date de modification change', async () => {
    const dir = tmp()
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'pricing.json')
    writeFileSync(file, JSON.stringify({ premiumUsd: 0.04 }))
    utimesSync(file, new Date(2026, 0, 1), new Date(2026, 0, 1))
    const seen: number[] = []
    const stop = watchPricing((p) => seen.push(p.premiumUsd ?? -1), dir, 20, join(dir, 'absent-claude.json'))
    try {
      await new Promise((r) => setTimeout(r, 80))
      expect(seen).toEqual([]) // pas de changement : pas de rappel
      writeFileSync(file, JSON.stringify({ premiumUsd: 0.09 }))
      utimesSync(file, new Date(2026, 0, 2), new Date(2026, 0, 2))
      await new Promise((r) => setTimeout(r, 120))
      expect(seen).toEqual([0.09])
    } finally {
      stop()
    }
  })
})
