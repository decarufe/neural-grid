import { describe, expect, it } from 'vitest'
import type { CommandView, NeuralEvent, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { closeCommandPanel, renderCommandLoading, renderCommandPanel } from '../src/hud/command-panel'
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
      { label: 'x', now: 5000 },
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
    renderCommandPanel(h, { unavailable: 'trop volumineux' }, { label: 'pnpm test', now: 0 }, d)
    expect(host.textContent).toContain('sortie indisponible : trop volumineuse pour être affichée')
    expect(doc.innerHtmlUse).toEqual([])
  })

  it('en cours : durée depuis le début, état et message de sortie différée', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ state: 'running', since: 1000, durationMs: 0, lines: [], agentId: 'a1' }), { label: 'x', agentName: 'explore', now: 66_000 }, d)
    const t = host.textContent
    expect(t).toContain('Commande')
    expect(t).toContain('dossier C:/w')
    expect(t).toContain('en cours')
    expect(t).toContain('1m 05s')
    expect(t).toContain('sous-agent explore')
    expect(t).toContain('sortie disponible à la fin de la commande')
  })

  it('états terminés : code de sortie, et sortie vide', () => {
    const a = setup()
    renderCommandPanel(a.h, view({ state: 'failed', exitCode: 2, lines: [] }), { label: 'x', now: 0 }, a.d)
    expect(a.host.textContent).toContain('échec (code 2)')
    expect(a.host.textContent).toContain('(aucune sortie)')
    const b = setup()
    renderCommandPanel(b.h, view({ state: 'ok', exitCode: 0 }), { label: 'x', now: 0 }, b.d)
    expect(b.host.textContent).toContain('terminée (code 0)')
    const c = setup()
    renderCommandPanel(c.h, view({ state: 'interrupted' }), { label: 'x', now: 0 }, c.d)
    expect(c.host.textContent).toContain('interrompue')
  })

  it('commande tronquée : nombre de lignes de commande masquées', () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, view({ commandHidden: 7 }), { label: 'x', now: 0 }, d)
    expect(host.textContent).toContain('… 7 lignes de commande masquées')
  })

  it('« Fermer » a le focus et appelle onClose ; remplacer le panneau ne cumule rien', () => {
    const { doc, host, h, d } = setup()
    let closed = 0
    renderCommandPanel(h, view(), { label: 'x', now: 0, onClose: () => closed++ }, d)
    renderCommandPanel(h, view({ command: 'seconde' }), { label: 'x', now: 0, onClose: () => closed++ }, d)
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
