import { describe, expect, it } from 'vitest'
import { initialNav, navReduce, type NavAction, type NavState } from '../../tui/nav'
import { row } from './fixtures'

const rows = [row({ id: 'a', index: 1 }), row({ id: 'b', index: 2 }), row({ id: 'c', index: 3 })]
const run = (actions: NavAction[], r = rows, start: NavState = initialNav) => actions.reduce((s, a) => navReduce(s, a, r), start)

describe('navigation', () => {
  it('sync sélectionne la première ligne, puis renvoie le même état', () => {
    const s = navReduce(initialNav, { type: 'sync' }, rows)
    expect(s.selectedId).toBe('a')
    expect(navReduce(s, { type: 'sync' }, rows)).toBe(s)
  })

  it('la sélection suit l’id quand le tri change', () => {
    const s = run([{ type: 'sync' }, { type: 'down' }])
    expect(s.selectedId).toBe('b')
    const resorted = [rows[1], rows[2], rows[0]]
    const t = navReduce(s, { type: 'sync' }, resorted)
    expect(t.selectedId).toBe('b')
    expect(navReduce(t, { type: 'down' }, resorted).selectedId).toBe('c')
  })

  it('haut et bas ne bouclent pas', () => {
    expect(run([{ type: 'sync' }, { type: 'up' }]).selectedId).toBe('a')
    expect(run([{ type: 'sync' }, { type: 'down' }, { type: 'down' }, { type: 'down' }]).selectedId).toBe('c')
  })

  it('open puis back revient sur la même session', () => {
    const s = run([{ type: 'sync' }, { type: 'down' }, { type: 'open' }])
    expect(s.screen).toEqual({ name: 'detail', id: 'b', tab: 'summary' })
    expect(s.scroll).toBe(0)
    const t = navReduce(s, { type: 'back' }, rows)
    expect(t.screen).toEqual({ name: 'overview' })
    expect(t.selectedId).toBe('b')
  })

  it('en détail, haut et bas font défiler sans descendre sous 0', () => {
    const s = run([{ type: 'sync' }, { type: 'open' }, { type: 'down' }, { type: 'down' }, { type: 'up' }])
    expect(s.scroll).toBe(1)
    expect(run([{ type: 'up' }, { type: 'up' }], rows, s).scroll).toBe(0)
  })

  it('jump ouvre le détail depuis les deux écrans ; hors limites ne fait rien', () => {
    const s = run([{ type: 'sync' }, { type: 'jump', index: 3 }])
    expect(s.screen).toEqual({ name: 'detail', id: 'c', tab: 'summary' })
    expect(navReduce(s, { type: 'jump', index: 1 }, rows).screen).toEqual({ name: 'detail', id: 'a', tab: 'summary' })
    expect(navReduce(s, { type: 'jump', index: 9 }, rows)).toBe(s)
    const o = run([{ type: 'sync' }])
    expect(navReduce(o, { type: 'jump', index: 4 }, rows)).toBe(o)
  })

  it('session disparue en détail : sync ramène à la vue globale', () => {
    const s = run([{ type: 'sync' }, { type: 'jump', index: 2 }])
    const t = navReduce(s, { type: 'sync' }, [rows[0], rows[2]])
    expect(t.screen).toEqual({ name: 'overview' })
    expect(t.selectedId).toBe('a')
  })

  it('back ferme d’abord la surcouche', () => {
    const s = run([{ type: 'sync' }, { type: 'open' }, { type: 'overlay', which: 'help' }])
    expect(s.overlay).toBe('help')
    const t = navReduce(s, { type: 'back' }, rows)
    expect(t.overlay).toBe('none')
    expect(t.screen.name).toBe('detail')
    expect(navReduce(t, { type: 'back' }, rows).screen.name).toBe('overview')
    expect(navReduce(initialNav, { type: 'back' }, rows)).toBe(initialNav)
  })

  it('tab boucle summary → tools → log → summary, et à rebours', () => {
    const s = run([{ type: 'sync' }, { type: 'open' }])
    const tabs = (dir: 1 | -1, n: number) => {
      let x = s
      const out: string[] = []
      for (let i = 0; i < n; i++) {
        x = navReduce(x, { type: 'tab', dir }, rows)
        out.push(x.screen.name === 'detail' ? x.screen.tab : '')
      }
      return out
    }
    expect(tabs(1, 3)).toEqual(['tools', 'log', 'summary'])
    expect(tabs(-1, 1)).toEqual(['log'])
  })
})
