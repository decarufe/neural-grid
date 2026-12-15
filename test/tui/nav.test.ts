import { describe, expect, it } from 'vitest'
import { clampLogScroll, initialNav, navReduce, type NavAction, type NavState } from '../../tui/nav'
import { CONFIG_ITEMS } from '../../tui/ui/config-lines'
import { row } from './fixtures'

const rows = [row({ id: 'a', index: 1 }), row({ id: 'b', index: 2 }), row({ id: 'c', index: 3 })]
const ROWS = rows
const ctx = { logSeq: 100, logPage: 10 }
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
  it('Tab sur la vue globale bascule le focus vers le journal puis revient', () => {
    const a = navReduce(initialNav, { type: 'tab', dir: 1 }, ROWS, ctx)
    expect(a.focus).toBe('log')
    const b = navReduce({ ...a, logScroll: 4, logSeq: 90 }, { type: 'tab', dir: 1 }, ROWS, ctx)
    expect(b).toMatchObject({ focus: 'sessions', logScroll: 0, logSeq: 0 })
    expect(navReduce(initialNav, { type: 'tab', dir: -1 }, ROWS, ctx).focus).toBe('log')
    const help = { ...initialNav, overlay: 'help' as const }
    expect(navReduce(help, { type: 'tab', dir: 1 }, ROWS, ctx)).toBe(help)
  })

  it('journal focalisé : ↑ remonte, PgSuiv/PgPréc par page, Début revient au plus récent', () => {
    const f = { ...initialNav, focus: 'log' as const }
    const up = navReduce(f, { type: 'up' }, ROWS, ctx)
    expect(up).toMatchObject({ logScroll: 1, logSeq: 100, selectedId: f.selectedId })
    expect(navReduce(up, { type: 'page', dir: -1 }, ROWS, ctx).logScroll).toBe(11)
    expect(navReduce(up, { type: 'page', dir: 1 }, ROWS, ctx).logScroll).toBe(0)
    expect(navReduce({ ...up, logScroll: 7 }, { type: 'home' }, ROWS, ctx)).toMatchObject({ logScroll: 0, logSeq: 0 })
  })

  it('journal focalisé : le numéro de séquence est pris au premier défilement seulement', () => {
    const f = { ...initialNav, focus: 'log' as const }
    const up = navReduce(f, { type: 'up' }, ROWS, ctx)
    const later = navReduce(up, { type: 'up' }, ROWS, { logSeq: 130, logPage: 10 })
    expect(later).toMatchObject({ logScroll: 2, logSeq: 100 })
    expect(navReduce({ ...up, logScroll: 1 }, { type: 'down' }, ROWS, ctx)).toMatchObject({ logScroll: 0, logSeq: 0 })
    expect(navReduce(f, { type: 'down' }, ROWS, ctx)).toBe(f)
    expect(navReduce(f, { type: 'page', dir: -1 }, ROWS, ctx)).toMatchObject({ logScroll: 10, logSeq: 100 })
  })

  it('journal focalisé : la sélection des sessions ne bouge pas, Entrée et 1–9 restent actifs', () => {
    const f = navReduce(run([{ type: 'sync' }]), { type: 'tab', dir: 1 }, ROWS, ctx)
    expect(navReduce(f, { type: 'down' }, ROWS, ctx).selectedId).toBe('a')
    expect(navReduce(f, { type: 'open' }, ROWS, ctx).screen).toEqual({ name: 'detail', id: 'a', tab: 'summary' })
    expect(navReduce(f, { type: 'jump', index: 2 }, ROWS, ctx).screen).toEqual({ name: 'detail', id: 'b', tab: 'summary' })
  })

  it('Échap rend le focus aux sessions et recale le journal', () => {
    const r = navReduce({ ...initialNav, focus: 'log', logScroll: 3, logSeq: 50 }, { type: 'back' }, ROWS, ctx)
    expect(r).toMatchObject({ focus: 'sessions', logScroll: 0, logSeq: 0, screen: { name: 'overview' } })
    const o = navReduce({ ...initialNav, focus: 'log', logScroll: 3, logSeq: 50, overlay: 'help' }, { type: 'back' }, ROWS, ctx)
    expect(o).toMatchObject({ overlay: 'none', focus: 'log', logScroll: 3 })
  })

  it('détail et surcouche : PgPréc/PgSuiv défilent par page, Début revient en haut', () => {
    const d = run([{ type: 'sync' }, { type: 'open' }])
    const p = navReduce(d, { type: 'page', dir: 1 }, ROWS, ctx)
    expect(p.scroll).toBe(10)
    expect(navReduce(p, { type: 'page', dir: -1 }, ROWS, ctx).scroll).toBe(0)
    expect(navReduce({ ...p, scroll: 4 }, { type: 'page', dir: -1 }, ROWS, ctx).scroll).toBe(0)
    expect(navReduce(p, { type: 'home' }, ROWS, ctx).scroll).toBe(0)
    const help = { ...initialNav, overlay: 'help' as const }
    expect(navReduce(help, { type: 'page', dir: 1 }, ROWS, ctx).scroll).toBe(10)
    const o = run([{ type: 'sync' }])
    expect(navReduce(o, { type: 'page', dir: 1 }, ROWS, ctx)).toBe(o)
    expect(navReduce(o, { type: 'home' }, ROWS, ctx)).toBe(o)
  })

  it('clampLogScroll borne le défilement au plus ancien, sans quitter le mode défilé', () => {
    const s = { ...initialNav, focus: 'log' as const, logScroll: 90, logSeq: 100 }
    // 60 lignes, page de 10, 5 nouvelles depuis le début du défilement : au plus 60 - 10 - 5
    expect(clampLogScroll(s, { logSeq: 105, logPage: 10 }, 60).logScroll).toBe(45)
    expect(clampLogScroll(s, { logSeq: 200, logPage: 10 }, 60)).toMatchObject({ logScroll: 1, logSeq: 100 })
    expect(clampLogScroll(s, { logSeq: 100, logPage: 10 }, 8)).toMatchObject({ logScroll: 0, logSeq: 0 })
    const ok = { ...s, logScroll: 3 }
    expect(clampLogScroll(ok, { logSeq: 100, logPage: 10 }, 60)).toBe(ok)
    expect(clampLogScroll(initialNav, { logSeq: 100, logPage: 10 }, 0)).toBe(initialNav)
  })

  it('entrées de plusieurs lignes : PgPréc / PgSuiv et la borne suivent le nombre d’entrées visibles', () => {
    const f = { ...initialNav, focus: 'log' as const, logScroll: 8, logSeq: 100 }
    const c = { logSeq: 100, logPage: 10, logPages: { older: 3, newer: 5, oldest: 4 } }
    expect(navReduce(f, { type: 'page', dir: -1 }, ROWS, c).logScroll).toBe(11)
    expect(navReduce(f, { type: 'page', dir: 1 }, ROWS, c).logScroll).toBe(3)
    expect(clampLogScroll({ ...f, logScroll: 90 }, c, 60).logScroll).toBe(56)
    expect(clampLogScroll(f, c, 4)).toMatchObject({ logScroll: 0, logSeq: 0 })
  })

  it('surcouche de configuration : curseur borné, Échap ferme', () => {
    let s = navReduce(initialNav, { type: 'overlay', which: 'config' }, [])
    expect(s).toMatchObject({ overlay: 'config', configCursor: 0 })
    for (let i = 0; i < 20; i++) s = navReduce(s, { type: 'cfg-move', dir: 1 }, [])
    expect(s.configCursor).toBe(CONFIG_ITEMS.length - 1)
    for (let i = 0; i < 20; i++) s = navReduce(s, { type: 'cfg-move', dir: -1 }, [])
    expect(s.configCursor).toBe(0)
    expect(navReduce(s, { type: 'back' }, []).overlay).toBe('none')
  })
  it('le curseur de configuration repart de 0 à la réouverture', () => {
    let s = navReduce(initialNav, { type: 'overlay', which: 'config' }, [])
    s = navReduce(s, { type: 'cfg-move', dir: 1 }, [])
    s = navReduce(navReduce(s, { type: 'back' }, []), { type: 'overlay', which: 'config' }, [])
    expect(s.configCursor).toBe(0)
  })
  it('cfg-move hors de la configuration ne fait rien', () => {
    expect(navReduce(initialNav, { type: 'cfg-move', dir: 1 }, [])).toBe(initialNav)
  })
  it('chart bascule tokens ⇄ gantt, ignoré sous une surcouche, gardé en ouvrant et en quittant le détail', () => {
    expect(initialNav.chart).toBe('tokens')
    const g = navReduce(initialNav, { type: 'chart' }, rows)
    expect(g.chart).toBe('gantt')
    expect(navReduce(g, { type: 'chart' }, rows).chart).toBe('tokens')
    const help = { ...initialNav, overlay: 'help' as const }
    expect(navReduce(help, { type: 'chart' }, rows)).toBe(help)
    const inDetail = run([{ type: 'sync' }, { type: 'chart' }, { type: 'open' }])
    expect(inDetail.screen.name).toBe('detail')
    expect(inDetail.chart).toBe('gantt')
    expect(navReduce(inDetail, { type: 'back' }, rows).chart).toBe('gantt')
  })
  describe('commandes de la session', () => {
    const inDetail = () => run([{ type: 'sync' }, { type: 'open' }])
    const cctx = { logSeq: 0, logPage: 10, cmdCount: 3 }

    it('x n’ouvre la liste que depuis le détail', () => {
      expect(navReduce(initialNav, { type: 'commands' }, rows).overlay).toBe('none')
      const s = navReduce(inDetail(), { type: 'commands' }, rows)
      expect(s).toMatchObject({ overlay: 'commands', cmdCursor: 0, cmdId: null })
      expect(s.screen.name).toBe('detail')
      expect(navReduce(navReduce(inDetail(), { type: 'overlay', which: 'help' }, rows), { type: 'commands' }, rows).overlay).toBe('help')
    })

    it('commands → command → commands → none', () => {
      let s = navReduce(inDetail(), { type: 'commands' }, rows)
      s = navReduce(s, { type: 'cmd-move', dir: 1 }, rows, cctx)
      s = navReduce(s, { type: 'cmd-open', callId: 'c7' }, rows, cctx)
      expect(s).toMatchObject({ overlay: 'command', cmdId: 'c7', cmdCursor: 1, scroll: 0 })
      s = navReduce(s, { type: 'back' }, rows)
      expect(s).toMatchObject({ overlay: 'commands', cmdId: null, cmdCursor: 1 })
      s = navReduce(s, { type: 'back' }, rows)
      expect(s).toMatchObject({ overlay: 'none', cmdCursor: 0, cmdId: null })
      expect(s.screen.name).toBe('detail')
    })

    it('cmd-move est borné par le nombre de lignes du contexte', () => {
      let s = navReduce(inDetail(), { type: 'commands' }, rows)
      s = navReduce(s, { type: 'cmd-move', dir: -1 }, rows, cctx)
      expect(s.cmdCursor).toBe(0)
      for (let i = 0; i < 5; i++) s = navReduce(s, { type: 'cmd-move', dir: 1 }, rows, cctx)
      expect(s.cmdCursor).toBe(2)
      expect(navReduce(s, { type: 'cmd-move', dir: 1 }, rows, cctx)).toBe(s)
      expect(navReduce(s, { type: 'cmd-move', dir: 1 }, rows, { logSeq: 0, logPage: 10, cmdCount: 0 }).cmdCursor).toBe(0)
    })

    it('cmd-move et cmd-open ne font rien hors de la liste', () => {
      const d = inDetail()
      expect(navReduce(d, { type: 'cmd-move', dir: 1 }, rows, cctx)).toBe(d)
      expect(navReduce(d, { type: 'cmd-open', callId: 'c1' }, rows)).toBe(d)
    })

    it('dans la vue d’une commande, ↑↓ font défiler', () => {
      let s = navReduce(navReduce(inDetail(), { type: 'commands' }, rows), { type: 'cmd-open', callId: 'c1' }, rows)
      s = navReduce(s, { type: 'down' }, rows)
      expect(s.scroll).toBe(1)
      expect(navReduce(s, { type: 'home' }, rows).scroll).toBe(0)
    })

    it('une autre surcouche ou un saut referme la vue et oublie la commande ; la session disparue ferme tout', () => {
      const s = navReduce(navReduce(inDetail(), { type: 'commands' }, rows), { type: 'cmd-open', callId: 'c1' }, rows)
      expect(navReduce(s, { type: 'overlay', which: 'help' }, rows)).toMatchObject({ overlay: 'help', cmdId: null })
      expect(navReduce(s, { type: 'jump', index: 2 }, rows)).toMatchObject({ overlay: 'none', cmdId: null, cmdCursor: 0 })
      const gone = navReduce(s, { type: 'sync' }, [rows[1], rows[2]])
      expect(gone).toMatchObject({ overlay: 'none', cmdId: null })
      expect(gone.screen.name).toBe('overview')
    })

    it('l’arrêt s’ouvre depuis la liste ou la vue d’une commande, et Échap y revient', () => {
      const list = navReduce(inDetail(), { type: 'commands' }, rows)
      const fromList = navReduce(list, { type: 'stop-open' }, rows)
      expect(fromList).toMatchObject({ overlay: 'stop', cmdId: null, scroll: 0 })
      expect(navReduce(fromList, { type: 'stop-close' }, rows)).toMatchObject({ overlay: 'commands', cmdId: null })
      expect(navReduce(fromList, { type: 'back' }, rows)).toMatchObject({ overlay: 'commands' })
      const view = navReduce(list, { type: 'cmd-open', callId: 'c1' }, rows)
      const fromView = navReduce(view, { type: 'stop-open' }, rows)
      expect(fromView).toMatchObject({ overlay: 'stop', cmdId: 'c1' })
      expect(navReduce(fromView, { type: 'stop-close' }, rows)).toMatchObject({ overlay: 'command', cmdId: 'c1' })
    })

    it('stop-open et stop-close ne font rien ailleurs ; une session disparue ferme l’arrêt', () => {
      const d = inDetail()
      expect(navReduce(d, { type: 'stop-open' }, rows)).toBe(d)
      expect(navReduce(initialNav, { type: 'stop-open' }, rows)).toBe(initialNav)
      expect(navReduce(d, { type: 'stop-close' }, rows)).toBe(d)
      const s = navReduce(navReduce(inDetail(), { type: 'commands' }, rows), { type: 'stop-open' }, rows)
      const gone = navReduce(s, { type: 'sync' }, [rows[1], rows[2]])
      expect(gone).toMatchObject({ overlay: 'none', cmdId: null })
    })
  })
  it('f ouvre le filtre, curseur borné ; ouvrir le filtre ramène le journal au plus récent', () => {
    let s: NavState = { ...initialNav, focus: 'log', logScroll: 7, logSeq: 40 }
    s = navReduce(s, { type: 'overlay', which: 'filter' }, rows)
    expect(s).toMatchObject({ overlay: 'filter', filterCursor: 0, logScroll: 0, logSeq: 0 })
    s = navReduce(s, { type: 'flt-move', dir: -1 }, rows)
    expect(s.filterCursor).toBe(0)
    for (let i = 0; i < 20; i++) s = navReduce(s, { type: 'flt-move', dir: 1 }, rows)
    expect(s.filterCursor).toBe(9)
    expect(navReduce(s, { type: 'back' }, rows).overlay).toBe('none')
    // hors de la surcouche, flt-move ne fait rien
    expect(navReduce(initialNav, { type: 'flt-move', dir: 1 }, rows)).toBe(initialNav)
  })
})
