import { describe, expect, it } from 'vitest'
import { allShown } from '../../src/log-filter'
import { filterLines } from '../../tui/ui/filter-lines'
import { C } from '../../tui/ui/lines'
import { text } from './fixtures'

describe('surcouche du filtre du journal', () => {
  it('une ligne par type, cochée ou non, curseur ▶, compte en bas', () => {
    const lines = filterLines({ ...allShown(), read: false }, 2, 80)
    const t = lines.map(text)
    expect(t[0]).toContain('FILTRE DU JOURNAL')
    expect(t[0]).toContain('[t] tout afficher')
    expect(t.find((l) => l.includes('Commandes'))).toMatch(/^  \[x\] ❯ Commandes$/)
    expect(t.find((l) => l.includes('Fichiers lus'))).toMatch(/^▶ \[ \] ◉ Fichiers lus$/)
    expect(t.filter((l) => /\[[x ]\]/.test(l))).toHaveLength(10)
    expect(t.at(-1)).toContain('9/10 types affichés')
    expect(t.every((l) => [...l].length <= 80)).toBe(true)
    // un type masqué est atténué
    const hidden = lines.find((l) => text(l).includes('Fichiers lus'))!
    expect(hidden.some((s) => s.color === C.label && s.dim)).toBe(true)
  })

  it('coupée à la largeur', () => {
    expect(filterLines(allShown(), 0, 20).every((l) => [...text(l)].length <= 20)).toBe(true)
  })
})
