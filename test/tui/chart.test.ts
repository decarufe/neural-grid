import { describe, expect, it } from 'vitest'
import { barChart, sparkline } from '../../tui/ui/chart'

describe('sparkline', () => {
  it('zéros → espaces, max → █, échelle sur le max', () => {
    expect(sparkline([0, 0, 0], 3)).toBe('   ')
    expect(sparkline([0, 5, 10], 3)).toBe(' ▄█')
    expect(sparkline([0, 0.01, 10], 3)).toBe(' ▁█')
  })
  it('rééchantillonne en moyennant par groupe', () => {
    expect(sparkline([1, 1, 2, 2], 2)).toBe('▄█')
    expect(sparkline(Array.from({ length: 61 }, (_, i) => i), 12)).toHaveLength(12)
  })
  it('un débit constant donne des colonnes égales, quelle que soit la taille des groupes', () => {
    expect(sparkline(new Array(61).fill(1000), 12)).toBe('█'.repeat(12))
    expect(barChart(new Array(61).fill(1000), 52, 3)).toEqual(['█'.repeat(52), '█'.repeat(52), '█'.repeat(52)])
  })
  it('largeur exacte même avec moins de valeurs, ou aucune', () => {
    expect(sparkline([1, 2], 4)).toHaveLength(4)
    expect(sparkline([], 5)).toBe('     ')
    expect(sparkline([3], 0)).toBe('')
  })
})

describe('barChart', () => {
  it('hauteur et largeur exactes, du haut vers le bas, blocs en huitièmes', () => {
    expect(barChart([0, 5, 10], 3, 2)).toEqual(['  █', ' ██'])
    expect(barChart([0, 3, 12], 3, 1)).toEqual([' ▂█'])
  })
  it('colonne pleine au max, rien pour zéro', () => {
    const lines = barChart(Array.from({ length: 61 }, (_, i) => (i === 30 ? 100 : 0)), 61, 3)
    expect(lines).toHaveLength(3)
    for (const l of lines) {
      expect([...l]).toHaveLength(61)
      expect([...l][30]).toBe('█')
      expect([...l][0]).toBe(' ')
    }
    expect(barChart([0, 0], 4, 2)).toEqual(['    ', '    '])
  })
})
