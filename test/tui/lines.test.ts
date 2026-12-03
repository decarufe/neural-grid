import { describe, expect, it } from 'vitest'
import { clipLine, fitStart, flexWidth, lineWidth } from '../../tui/ui/lines'

describe('aides de largeur', () => {
  it('flexWidth : largeur restante, au moins le minimum', () => {
    expect(flexWidth(120, 42, 28)).toBe(78)
    expect(flexWidth(80, 42, 28)).toBe(38)
    expect(flexWidth(60, 42, 28)).toBe(28)
  })
  it('fitStart : garde la fin, … au début, complète comme fit', () => {
    expect(fitStart('C:/a/b/c/file.ts', 10)).toBe('…c/file.ts')
    expect(fitStart('abc', 5)).toBe('abc  ')
    expect(fitStart('abcdef', 1)).toBe('f')
  })
  it('lineWidth : somme des caractères visibles', () => {
    expect(lineWidth([{ text: 'ab' }, { text: '✦ é' }])).toBe(5)
  })
  it('clipLine : coupe avec …', () => {
    expect(clipLine([{ text: 'abc' }, { text: 'defgh' }], 6)).toEqual([{ text: 'abc' }, { text: 'de…' }])
  })
})
