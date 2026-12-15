import { describe, expect, it } from 'vitest'
import { entryHeight, logEntry, LOG_ENTRY_LINES } from '../../tui/ui/log-entry'
import { lineWidth, type Line } from '../../tui/ui/lines'
import type { EventText } from '../../src/event-text'

const text = (l: Line) => l.map((s) => s.text).join('')
const entry = (n: number): EventText => ({ icon: '❯', tone: 'command', text: 'COMMAND c0', error: false, lines: Array.from({ length: n }, (_, i) => (i ? '        ' : 'COMMAND ') + 'c' + i) })
const prefix: Line = [{ text: '14:00:00 ' }, { text: '❯ ' }]

describe('logEntry', () => {
  it('sans lines : une seule ligne, le texte de l’événement', () => {
    const t: EventText = { icon: '✎', tone: 'edit', text: 'EDIT a.ts', error: false }
    expect(entryHeight(t)).toBe(1)
    expect(logEntry(prefix, t, undefined, 80).map(text)).toEqual(['14:00:00 ❯ EDIT a.ts'])
  })
  it('une commande par ligne, alignées sous la première', () => {
    expect(logEntry(prefix, entry(3), undefined, 80).map(text)).toEqual([
      '14:00:00 ❯ COMMAND c0',
      '                   c1',
      '                   c2'
    ])
  })
  it('au plus LOG_ENTRY_LINES lignes, puis le compte des lignes masquées', () => {
    expect(entryHeight(entry(LOG_ENTRY_LINES))).toBe(LOG_ENTRY_LINES)
    const t = logEntry(prefix, entry(LOG_ENTRY_LINES + 4), undefined, 80).map(text)
    expect(t).toHaveLength(entryHeight(entry(LOG_ENTRY_LINES + 4)))
    expect(t).toHaveLength(LOG_ENTRY_LINES + 1)
    expect(t.at(-1)!.trim()).toBe('… +4 lignes')
    expect(logEntry(prefix, entry(LOG_ENTRY_LINES + 1), undefined, 80).map(text).at(-1)!.trim()).toBe('… +1 ligne')
  })
  it('coupée par la hauteur : la dernière ligne visible compte le reste, dans la largeur', () => {
    const t = logEntry(prefix, entry(14), undefined, 80, 3).map(text)
    expect(t).toHaveLength(3)
    expect(t[2]).toBe('                   c2 … +11 lignes')
    const narrow = logEntry(prefix, entry(5), undefined, 30, 1)
    expect(narrow).toHaveLength(1)
    expect(lineWidth(narrow[0])).toBeLessThanOrEqual(30)
    expect(text(narrow[0])).toContain('… +4 lignes')
    expect(logEntry(prefix, entry(3), undefined, 80, 0)).toEqual([])
  })
  it('chaque ligne est coupée à la largeur', () => {
    const long: EventText = { ...entry(1), lines: ['COMMAND ' + 'x'.repeat(100), '        ' + 'y'.repeat(100)] }
    for (const l of logEntry(prefix, long, undefined, 60)) {
      expect(lineWidth(l)).toBe(60)
      expect(text(l).endsWith('…')).toBe(true)
    }
  })
})
