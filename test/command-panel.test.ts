import { describe, expect, it } from 'vitest'
import type { CommandView, NeuralEvent, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { closeCommandPanel, CommandReread, renderCommandLoading, renderCommandPanel } from '../src/hud/command-panel'
import { commandStatus } from '../shared/command-text'
import { doneCommandsList, runningList } from '../src/hud/hud'
import { SessionState, Store } from '../src/state'
import { miniDom } from './helpers/mini-dom'

const view = (over: Partial<CommandView> = {}): CommandView => ({
  command: 'pnpm test',
  commandHidden: 0,
  cwd: 'C:/w',
  since: 0,
  durationMs: 5000,
  state: 'ok',
  lines: ['ok'],
  hiddenBefore: 0,
  ...over
})

function setup() {
  const doc = miniDom()
  const host = doc.createElement('div')
  return { doc, host, h: host as unknown as HTMLElement, d: doc as unknown as Pick<Document, 'createElement'> }
}

describe('panneau Commande', () => {
  it('le contenu est inséré comme texte, jamais comme HTML', () => {
    const { doc, host, h, d } = setup()
    renderCommandPanel(
      h,
      { command: '<img src=x onerror=alert(1)>', commandHidden: 0, cwd: 'C:/w', since: 0, durationMs: 5000, state: 'ok', lines: ['<b>gras</b>', 'fin'], hiddenBefore: 3 },
      { label: 'x' },
      d
    )
    expect(host.querySelector('img')).toBeNull()
    expect(host.querySelector('b')).toBeNull()
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(host.textContent).toContain('<b>gras</b>')
    expect(host.textContent).toContain('… 3 lignes masquées au début')
    expect(doc.innerHtmlUse).toEqual([])
    closeCommandPanel(h)
    expect(host.childNodes.length).toBe(0)
    expect(doc.innerHtmlUse).toEqual([])
  })

  it('indisponible : message, sans jamais lire ni écrire innerHTML', () => {
    const { doc, host, h, d } = setup()
    renderCommandPanel(h, { unavailable: 'trop volumineux' }, { label: 'pnpm test' }, d)
    expect(host.textContent).toContain('sortie indisponible : trop volumineuse pour être affichée')
    expect(doc.innerHtmlUse).toEqual([])
  })

  it('en cours : état et message de sortie différée ; pas de durée figée au rendu', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ state: 'running', since: 1000, durationMs: 0, lines: [], agentId: 'a1' }), { label: 'x', agentName: 'explore' }, d)
    const t = host.textContent
    expect(t).toContain('Commande')
    expect(t).toContain('dossier C:/w')
    expect(t).toContain('en cours')
    expect(t).not.toContain('durée')
    expect(t).toContain('sous-agent explore')
    expect(t).toContain('sortie disponible à la fin de la commande')
  })

  it('session dormante : fin non vue, durée arrêtée à la dernière activité, sortie non relevée (mêmes textes que la TUI)', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ state: 'running', since: 1000, durationMs: 0, lines: [] }), { label: 'x', dormantEnd: 61_000 }, d)
    const t = host.textContent
    expect(t).toContain('fin non vue')
    expect(t).toContain('durée 1m 00s')
    expect(t).toContain('sortie non relevée (session inactive)')
    expect(t).not.toContain('en cours')
    expect(t).not.toContain('sortie disponible à la fin de la commande')
  })

  it('session dormante : une commande déjà terminée garde son état et sa durée', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ state: 'failed', exitCode: 1, durationMs: 90_000 }), { label: 'x', dormantEnd: 5_000 }, d)
    expect(host.textContent).toContain('échec (code 1)')
    expect(host.textContent).toContain('durée 1m 30s')
    expect(host.textContent).not.toContain('fin non vue')
  })

  it('états terminés : code de sortie, et sortie vide', () => {
    const a = setup()
    renderCommandPanel(a.h, view({ state: 'failed', exitCode: 2, lines: [] }), { label: 'x' }, a.d)
    expect(a.host.textContent).toContain('échec (code 2)')
    expect(a.host.textContent).toContain('(aucune sortie)')
    const b = setup()
    renderCommandPanel(b.h, view({ state: 'ok', exitCode: 0 }), { label: 'x' }, b.d)
    expect(b.host.textContent).toContain('terminée (code 0)')
    const c = setup()
    renderCommandPanel(c.h, view({ state: 'interrupted' }), { label: 'x' }, c.d)
    expect(c.host.textContent).toContain('interrompue')
  })

  it('commande tronquée : nombre de lignes de commande masquées', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ commandHidden: 7 }), { label: 'x' }, d)
    expect(host.textContent).toContain('… 7 lignes de commande masquées')
  })

  it('« Fermer » a le focus et appelle onClose ; remplacer le panneau ne cumule rien', () => {
    const { doc, host, h, d } = setup()
    let closed = 0
    renderCommandPanel(h, view(), { label: 'x', onClose: () => closed++ }, d)
    renderCommandPanel(h, view({ command: 'seconde' }), { label: 'x', onClose: () => closed++ }, d)
    expect(host.textContent.match(/Commande/g)?.length).toBe(1)
    expect(host.textContent).toContain('seconde')
    const btn = host.querySelector('button')!
    expect(btn.textContent).toBe('Fermer')
    expect(doc.activeElement).toBe(btn)
    btn.click()
    expect(closed).toBe(1)
  })

  it('relevé en cours : message et bouton Fermer', () => {
    const { host, h, d } = setup()
    renderCommandLoading(h, { label: 'pnpm test', onClose: () => {} }, d)
    expect(host.textContent).toContain('relevé…')
    expect(host.querySelector('button')?.textContent).toBe('Fermer')
  })
})

describe('commandStatus (textes partagés TUI / dashboard)', () => {
  it('états, code de sortie, durée', () => {
    expect(commandStatus(view({ state: 'ok', exitCode: 0, durationMs: 5000 }), 99_000)).toEqual({ lost: false, state: 'terminée (code 0)', durationMs: 5000, note: undefined })
    expect(commandStatus(view({ state: 'failed', exitCode: 2 }), 0).state).toBe('échec (code 2)')
    expect(commandStatus(view({ state: 'interrupted', exitCode: 130 }), 0).state).toBe('interrompue')
    expect(commandStatus(view({ state: 'running', since: 1000 }), 61_000)).toEqual({ lost: false, state: 'en cours', durationMs: 60_000, note: 'sortie disponible à la fin de la commande' })
  })
  it('session dormante : fin non vue, durée arrêtée (jamais négative), sortie non relevée ; une commande terminée est inchangée', () => {
    expect(commandStatus(view({ state: 'running', since: 1000 }), 999_000, 31_000)).toEqual({ lost: true, state: 'fin non vue', durationMs: 30_000, note: 'sortie non relevée (session inactive)' })
    expect(commandStatus(view({ state: 'running', since: 9000 }), 0, 1000).durationMs).toBe(0)
    expect(commandStatus(view({ state: 'ok', durationMs: 5000 }), 0, 1000)).toMatchObject({ lost: false, state: 'terminée', durationMs: 5000 })
  })
})

type Ev = Parameters<CommandReread['onEvent']>[0]
const endEv = (sessionId: string, callId: string): Ev =>
  ({ sessionId, ts: 1, kind: 'tool', phase: 'end', callId, tool: 'bash', category: 'command', group: 'bash', label: 'x', success: true })

describe('relecture du panneau Commande à la fin de l’appel', () => {
  it('une commande affichée en cours est relue une seule fois, à la fin de son appel', () => {
    const r = new CommandReread()
    expect(r.shown('a', 'c1', 1, view({ state: 'running' }), { lost: false, ended: false, reread: false })).toBe(false)
    expect(r.onEvent({ ...endEv('a', 'c1'), phase: 'start' } as Ev, 1)).toBe(false)
    expect(r.onEvent(endEv('a', 'autre'), 1)).toBe(false)
    expect(r.onEvent(endEv('b', 'c1'), 1)).toBe(false)
    expect(r.onEvent(endEv('a', 'c1'), 1)).toBe(true)
    expect(r.onEvent(endEv('a', 'c1'), 1)).toBe(false)
  })
  it('la relecture n’en déclenche jamais une autre, même si elle rend encore « en cours »', () => {
    const r = new CommandReread()
    expect(r.shown('a', 'c1', 2, view({ state: 'running' }), { lost: false, ended: true, reread: true })).toBe(false)
    expect(r.onEvent(endEv('a', 'c1'), 2)).toBe(false)
  })
  it('fin déjà reçue pendant la lecture : relue tout de suite', () => {
    const r = new CommandReread()
    expect(r.shown('a', 'c1', 1, view({ state: 'running' }), { lost: false, ended: true, reread: false })).toBe(true)
  })
  it('rien à relire : terminée, indisponible, session dormante, ou panneau remplacé depuis', () => {
    const r = new CommandReread()
    expect(r.shown('a', 'c1', 1, view({ state: 'ok' }), { lost: false, ended: true, reread: false })).toBe(false)
    expect(r.onEvent(endEv('a', 'c1'), 1)).toBe(false)
    expect(r.shown('a', 'c1', 1, { unavailable: 'introuvable' }, { lost: false, ended: true, reread: false })).toBe(false)
    expect(r.shown('a', 'c1', 1, view({ state: 'running' }), { lost: true, ended: false, reread: false })).toBe(false)
    expect(r.onEvent(endEv('a', 'c1'), 1)).toBe(false)
    r.shown('a', 'c1', 3, view({ state: 'running' }), { lost: false, ended: false, reread: false })
    expect(r.onEvent(endEv('a', 'c1'), 4)).toBe(false) // le panneau Arrêt (ou un autre) a remplacé la commande
  })
})

const NOW = 1_000_000_000
const info = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity: NOW, active: true, dormant: false, demo: false, source: sourceOf(id), ...over })
type ToolEvent = Extract<NeuralEvent, { kind: 'tool' }>
const cmd = (id: string, callId: string, phase: 'start' | 'end', ts: number, over: Partial<ToolEvent> = {}): ToolEvent =>
  ({ sessionId: id, ts, kind: 'tool', phase, callId, tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', ...over })
function session(over: Partial<SessionInfo> = {}): SessionState {
  const s = new Store()
  s.setInfos([info('a', over)])
  return s.get('a')
}

describe('lignes de commandes du HUD', () => {
  it('une commande en cours porte data-cmd (échappé) et data-session', () => {
    const s = session()
    s.apply(cmd('a', 'c"1', 'start', NOW - 5_000, { label: '<b>x</b>' }))
    const html = runningList(s, NOW)
    expect(html).toContain('data-cmd="c&quot;1"')
    expect(html).toContain('data-session="a"')
    expect(html).toContain('cmd-link')
    expect(html).not.toContain('<b>x</b>')
  })

  it('un outil qui n’est pas une commande n’est pas cliquable', () => {
    const s = session()
    s.apply(cmd('a', 'r1', 'start', NOW - 5_000, { category: 'read', tool: 'view', group: 'view' }))
    expect(runningList(s, NOW)).not.toContain('data-cmd')
  })

  it('COMMANDES TERMINÉES : 10 dernières, icônes, data-cmd', () => {
    const s = session()
    for (let i = 0; i < 12; i++) {
      s.apply(cmd('a', 'c' + i, 'start', NOW - 100_000 + i * 1000))
      s.apply(cmd('a', 'c' + i, 'end', NOW - 99_000 + i * 1000, { success: i !== 11 }))
    }
    const html = doneCommandsList(s, NOW)
    expect(html).toContain('COMMANDES TERMINÉES')
    expect(html.match(/data-cmd=/g)?.length).toBe(10)
    expect(html).toContain('data-cmd="c11"')
    expect(html).not.toContain('data-cmd="c1"')
    expect(html).toContain('✗')
    expect(html).toContain('✓')
  })

  it('session dormante : une commande sans fin est rangée avec une icône ?', () => {
    const s = session({ dormant: true, lastActivity: NOW - 60_000 })
    s.apply(cmd('a', 'c1', 'start', NOW - 100_000))
    expect(runningList(s, NOW)).toBe('')
    const html = doneCommandsList(s, NOW)
    expect(html).toContain('data-cmd="c1"')
    expect(html).toContain('<span class="di">?</span>')
    expect(html).not.toContain('✓')
  })

  it('aucune commande terminée : rien', () => {
    expect(doneCommandsList(session(), NOW)).toBe('')
  })
})
