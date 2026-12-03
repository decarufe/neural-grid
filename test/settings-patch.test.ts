import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../src/settings'
import { applyPatch, diffSettings, parsePatch, type PatchOp } from '../src/settings-patch'

describe('diffSettings', () => {
  it('une opération par feuille modifiée, dans l’ordre des clés', () => {
    const a = defaultSettings(); const b = structuredClone(a)
    b.volume = 0.25; b.sounds.idle.sound = 'ping'
    expect(diffSettings(a, b)).toEqual([
      { op: 'set', path: 'volume', value: 0.25 },
      { op: 'set', path: 'sounds.idle.sound', value: 'ping' }
    ])
    expect(diffSettings(a, structuredClone(a))).toEqual([])
  })
  it('commands : une opération par feuille modifiée, rien si inchangé', () => {
    const a = defaultSettings(); const b = structuredClone(a)
    b.commands.details = false; b.commands.maxLines = 220; b.commands.stop = false
    expect(diffSettings(a, b)).toEqual([
      { op: 'set', path: 'commands.details', value: false },
      { op: 'set', path: 'commands.maxLines', value: 220 },
      { op: 'set', path: 'commands.stop', value: false }
    ])
    expect(diffSettings(a, structuredClone(a))).toEqual([])
    expect(parsePatch(diffSettings(a, b))).toEqual(diffSettings(a, b))
  })
  it('un tableau ordinaire est une feuille ; épinglées et masquées par élément', () => {
    const a = defaultSettings(); a.sessions.hidden = ['x']
    const b = structuredClone(a)
    b.theme.palette[0] = '#111111'; b.sessions.pinned = ['a', 'b']; b.sessions.hidden = []
    expect(diffSettings(a, b)).toEqual([
      { op: 'set', path: 'theme.palette', value: b.theme.palette },
      { op: 'add', path: 'sessions.pinned', id: 'a' },
      { op: 'add', path: 'sessions.pinned', id: 'b' },
      { op: 'remove', path: 'sessions.hidden', id: 'x' }
    ])
  })
})
describe('applyPatch', () => {
  it('fusionne sur le brut du disque et garde les clés inconnues', () => {
    const raw = { version: 1, future: { x: 1 }, sessions: { pinned: ['p1'], retentionMin: 30 } }
    expect(applyPatch(raw, [{ op: 'add', path: 'sessions.pinned', id: 'p2' }, { op: 'set', path: 'sessions.maxSessions', value: 7 }]))
      .toEqual({ version: 1, future: { x: 1 }, sessions: { pinned: ['p1', 'p2'], retentionMin: 30, maxSessions: 7 } })
    expect(raw.sessions.pinned).toEqual(['p1']) // brut non modifié
  })
  it('ajout sans doublon, retrait absent sans effet, brut invalide → { version: 1 }', () => {
    expect(applyPatch({ sessions: { pinned: ['a'] } }, [{ op: 'add', path: 'sessions.pinned', id: 'a' }, { op: 'remove', path: 'sessions.hidden', id: 'z' }]))
      .toEqual({ version: 1, sessions: { pinned: ['a'], hidden: [] } })
    expect(applyPatch('texte', [])).toEqual({ version: 1 })
    expect(applyPatch([1, 2], [])).toEqual({ version: 1 })
  })
})
describe('parsePatch', () => {
  it('rejette les chemins dangereux et les opérations mal formées', () => {
    expect(parsePatch([
      { op: 'set', path: '__proto__.polluted', value: 1 },
      { op: 'set', path: 'theme.constructor', value: 1 },
      { op: 'set', path: 'volume', value: 0.5 },
      { op: 'add', path: 'volume', id: 'x' },
      { op: 'set', path: 'sessions.pinned', value: ['a'] },
      { op: 'set', path: 'sessions.hidden', value: [] },
      { op: 'add', path: 'sessions.pinned', id: 's1' },
      { op: 'remove', path: 'sessions.hidden', id: 42 },
      'junk'
    ])).toEqual([{ op: 'set', path: 'volume', value: 0.5 }, { op: 'add', path: 'sessions.pinned', id: 's1' }])
    expect(parsePatch('x')).toEqual([])
    applyPatch({}, [{ op: 'set', path: '__proto__.polluted', value: 1 } as PatchOp])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
  it('rejette un set qui touche une liste (préfixe ou descendant), garde une feuille voisine', () => {
    expect(parsePatch([
      { op: 'set', path: 'sessions', value: { pinned: ['x'] } },
      { op: 'set', path: 'sessions.pinned.0', value: 'x' },
      { op: 'set', path: 'sessions.hidden.name', value: 'x' },
      { op: 'set', path: 'sessions.maxSessions', value: 7 }
    ])).toEqual([{ op: 'set', path: 'sessions.maxSessions', value: 7 }])
  })
})
