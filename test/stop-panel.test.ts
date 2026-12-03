import { describe, expect, it, vi } from 'vitest'
import type { CandidateView, CandidatesResult, StopReport } from '../shared/types'
import { closeCommandPanel, renderCommandPanel } from '../src/hud/command-panel'
import { renderStopLoading, renderStopPanel, renderStopReport, stopAgentButtonHtml, stopAvailable } from '../src/hud/stop-panel'
import { miniDom, type MiniElement } from './helpers/mini-dom'

function setup() {
  const doc = miniDom()
  const host = doc.createElement('div')
  return { doc, host, h: host as unknown as HTMLElement, d: doc as unknown as Pick<Document, 'createElement'> }
}
const cand = (over: Partial<CandidateView> = {}): CandidateView => ({
  token: 'a'.repeat(32),
  pid: 18244,
  name: 'node.exe',
  cmd: 'node server.js --port 3000',
  ageMs: 872_000,
  descendants: 3,
  preselected: true,
  ...over
})
const handlers = () => ({ onStop: vi.fn(), onCancel: vi.fn(), onAll: vi.fn() })
const buttons = (host: MiniElement) => host.querySelectorAll('button')
const byText = (host: MiniElement, t: string | ((s: string) => boolean)) =>
  buttons(host).find((b) => (typeof t === 'string' ? b.textContent === t : t(b.textContent)))!
const key = (k: string) => ({ type: 'keydown', key: k, bubbles: true })

describe("panneau d'arrêt", () => {
  it('texte inerte, Annuler a le focus, bouton explicite avec le PID', () => {
    const { doc, host, h, d } = setup()
    const hd = handlers()
    renderStopPanel(h, { ok: true, candidates: [cand({ cmd: '<script>x</script>' })] }, 0, hd, { doc: d })
    expect(host.querySelector('script')).toBeNull()
    expect(host.textContent).toContain('<script>x</script>')
    expect(doc.activeElement?.textContent).toBe('Annuler')
    byText(host, 'Arrêter le processus 18244').click()
    expect(hd.onStop).toHaveBeenCalledWith(['a'.repeat(32)])
    expect(doc.innerHtmlUse).toEqual([])
  })

  it('contrôles bidi et séparateurs Unicode retirés de la commande et du nom (même nettoyage que la TUI)', () => {
    const { host, h, d } = setup()
    renderStopPanel(h, { ok: true, candidates: [cand({ name: 'no\u202ede.exe', cmd: 'node a.js \u2066--x\u2069\u2028\x1b' })] }, 0, handlers(), { doc: d })
    expect(host.textContent).toContain('node.exe')
    expect(host.textContent).toContain('node a.js --x')
    expect(host.textContent).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u2028\u2029\x1b]/)
  })

  it('une ligne par candidat : case cochée si présélectionné, PID, nom, commande, âge, descendants', () => {
    const { host, h, d } = setup()
    renderStopPanel(h, { ok: true, candidates: [cand(), cand({ token: 'b'.repeat(32), pid: 7, name: 'pwsh.exe', cmd: 'pwsh -NoLogo', ageMs: 4000, descendants: 1, preselected: false })] }, 0, handlers(), { doc: d })
    const boxes = host.querySelectorAll('input')
    expect(boxes.map((b) => b.checked)).toEqual([true, false])
    expect(boxes.every((b) => b.type === 'checkbox')).toBe(true)
    const t = host.textContent
    expect(t).toContain('18244')
    expect(t).toContain('node.exe')
    expect(t).toContain('node server.js --port 3000')
    expect(t).toContain('lancé il y a 14m 32s')
    expect(t).toContain('+3 descendants')
    expect(t).toContain('lancé il y a 4s')
    expect(t).toContain('+1 descendant')
    expect(t).not.toContain('+1 descendants')
  })

  it('Échap sur le panneau et clic sur le fond appellent onCancel ; un clic dans le panneau, non', () => {
    const { host, h, d } = setup()
    const hd = handlers()
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, hd, { doc: d })
    host.dispatchEvent(key('Escape'))
    expect(hd.onCancel).toHaveBeenCalledTimes(1)
    host.dispatchEvent(key('Enter'))
    expect(hd.onCancel).toHaveBeenCalledTimes(1)
    host.dispatchEvent({ type: 'click', bubbles: true })
    expect(hd.onCancel).toHaveBeenCalledTimes(2)
    // un clic sur une ligne remonte jusqu'au fond : ce n'est pas un clic hors du panneau
    host.querySelectorAll('input')[0].click()
    expect(hd.onCancel).toHaveBeenCalledTimes(2)
    // Échap pressé sur le bouton Annuler (focus) remonte aussi
    byText(host, 'Annuler').dispatchEvent(key('Escape'))
    expect(hd.onCancel).toHaveBeenCalledTimes(3)
  })

  it('Annuler appelle onCancel', () => {
    const { host, h, d } = setup()
    const hd = handlers()
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, hd, { doc: d })
    byText(host, 'Annuler').click()
    expect(hd.onCancel).toHaveBeenCalledTimes(1)
    expect(hd.onStop).not.toHaveBeenCalled()
  })

  it('aucune case cochée : bouton désactivé ; avertissement du shell ; refus affiché', () => {
    const { host, h, d } = setup()
    renderStopPanel(h, { ok: true, candidates: [cand({ token: 'b'.repeat(32), pid: 150, name: 'pwsh.exe', cmd: 'pwsh', ageMs: 1000, descendants: 0, preselected: false, warning: 'shell' })] }, 0, handlers(), { doc: d })
    const stop = byText(host, (t) => t.startsWith('Arrêter'))
    expect(stop.disabled).toBe(true)
    stop.click()
    expect(host.textContent).toContain('arrête toutes les commandes de ce shell')
    renderStopPanel(h, { ok: false, reason: 'non pris en charge' }, 0, handlers(), { doc: d })
    expect(host.textContent).toContain('arrêt impossible : non pris en charge')
    expect(buttons(host).map((b) => b.textContent)).toEqual(['Annuler'])
    renderStopPanel(h, { ok: false, reason: 'neural-grid dépend de cet agent' }, 0, handlers(), { doc: d })
    expect(host.textContent).toContain('arrêt impossible : neural-grid dépend de cet agent')
  })

  it('cocher et décocher met à jour le bouton ; seuls les jetons cochés partent, dans l\'ordre de la liste', () => {
    const { host, h, d } = setup()
    const hd = handlers()
    const list: CandidatesResult = {
      ok: true,
      candidates: [cand({ token: 't1'.padEnd(32, '0'), pid: 11, preselected: false }), cand({ token: 't2'.padEnd(32, '0'), pid: 22, preselected: false }), cand({ token: 't3'.padEnd(32, '0'), pid: 33, preselected: true })]
    }
    renderStopPanel(h, list, 0, hd, { doc: d })
    const boxes = host.querySelectorAll('input')
    const label = () => byText(host, (t) => t.startsWith('Arrêter')).textContent
    expect(label()).toBe('Arrêter le processus 33')
    boxes[0].checked = true
    boxes[0].dispatchEvent({ type: 'change' })
    expect(label()).toBe('Arrêter 2 processus')
    boxes[2].checked = false
    boxes[2].dispatchEvent({ type: 'change' })
    expect(label()).toBe('Arrêter le processus 11')
    boxes[1].checked = true
    boxes[1].dispatchEvent({ type: 'change' })
    byText(host, 'Arrêter 2 processus').click()
    expect(hd.onStop).toHaveBeenCalledWith(['t1'.padEnd(32, '0'), 't2'.padEnd(32, '0')])
    boxes[0].checked = false
    boxes[0].dispatchEvent({ type: 'change' })
    boxes[1].checked = false
    boxes[1].dispatchEvent({ type: 'change' })
    expect(byText(host, 'Arrêter').disabled).toBe(true)
  })

  it('aucun candidat : message, et « voir tous les processus de l\'agent » appelle onAll', () => {
    const { host, h, d } = setup()
    const hd = handlers()
    renderStopPanel(h, { ok: true, candidates: [], empty: true }, 0, hd, { doc: d })
    expect(host.textContent).toContain('aucun processus correspondant')
    byText(host, "voir tous les processus de l'agent").click()
    expect(hd.onAll).toHaveBeenCalledTimes(1)
    expect(buttons(host).some((b) => b.textContent?.startsWith('Arrêter'))).toBe(false)
  })

  it('le lien « voir tous » existe aussi avec des candidats, et disparaît quand la liste complète est déjà affichée', () => {
    const { host, h, d } = setup()
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, handlers(), { doc: d })
    expect(byText(host, "voir tous les processus de l'agent")).toBeTruthy()
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, handlers(), { doc: d, all: true })
    expect(byText(host, "voir tous les processus de l'agent")).toBeUndefined()
  })

  it('avertissements : agent, shell, et note selon la cible', () => {
    const { host, h, d } = setup()
    renderStopPanel(h, { ok: true, candidates: [cand({ warning: 'agent' })] }, 0, handlers(), { doc: d })
    expect(host.textContent).toContain('la session sera fermée ; le tour en cours est perdu')
    expect(host.textContent).not.toContain('le sous-agent continue')
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, handlers(), { doc: d, target: 'subagent' })
    expect(host.textContent).toContain('le sous-agent continue : ses commandes arrêtées lui reviennent en échec')
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, handlers(), { doc: d, target: 'agent' })
    expect(host.textContent).toContain('la session sera fermée ; le tour en cours est perdu')
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, handlers(), { doc: d, target: 'command' })
    expect(host.textContent).not.toContain('le sous-agent continue')
    expect(host.textContent).not.toContain('la session sera fermée')
  })

  it('remplacer le panneau ne cumule pas les écouteurs ; un autre panneau ne déclenche plus onCancel', () => {
    const { host, h, d } = setup()
    const first = handlers()
    const second = handlers()
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, first, { doc: d })
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, second, { doc: d })
    host.dispatchEvent(key('Escape'))
    expect(first.onCancel).not.toHaveBeenCalled()
    expect(second.onCancel).toHaveBeenCalledTimes(1)
    // le panneau Commande qui prend la place : Échap n'atteint plus l'ancien gestionnaire
    renderCommandPanel(h, { unavailable: 'introuvable' }, { label: 'x', now: 0 }, d)
    host.dispatchEvent(key('Escape'))
    host.dispatchEvent({ type: 'click', bubbles: true })
    expect(second.onCancel).toHaveBeenCalledTimes(1)
    renderStopPanel(h, { ok: true, candidates: [cand()] }, 0, second, { doc: d })
    closeCommandPanel(h)
    host.dispatchEvent(key('Escape'))
    expect(second.onCancel).toHaveBeenCalledTimes(1)
  })
})

describe("relevé en cours et compte rendu d'arrêt", () => {
  it('relevé en cours : message, Annuler a le focus', () => {
    const { doc, host, h, d } = setup()
    const onCancel = vi.fn()
    renderStopLoading(h, 'relevé des processus…', onCancel, d)
    expect(host.textContent).toContain('relevé des processus…')
    expect(doc.activeElement?.textContent).toBe('Annuler')
    byText(host, 'Annuler').click()
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('arrêt en cours : pas de bouton Annuler', () => {
    const { host, h, d } = setup()
    renderStopLoading(h, 'arrêt en cours…', undefined, d)
    expect(host.textContent).toContain('arrêt en cours…')
    expect(buttons(host)).toEqual([])
  })

  const report = (r: Partial<StopReport>): StopReport => ({ stopped: 0, changed: false, failures: [], ...r })
  it('compte rendu : nombre arrêté, singulier, échecs', () => {
    const { host, h, d } = setup()
    renderStopReport(h, report({ stopped: 4 }), { doc: d })
    expect(host.textContent).toContain('4 processus arrêtés')
    renderStopReport(h, report({ stopped: 1 }), { doc: d })
    expect(host.textContent).toContain('1 processus arrêté')
    expect(host.textContent).not.toContain('1 processus arrêtés')
    renderStopReport(h, report({ stopped: 1, failures: [{ pid: 150, reason: 'accès refusé' }, { pid: 9, reason: 'déjà terminé' }] }), { doc: d })
    expect(host.textContent).toContain('150 : accès refusé')
    expect(host.textContent).toContain('9 : déjà terminé')
  })

  it("compte rendu : le processus a changé, rien d'arrêté, bouton Fermer avec le focus", () => {
    const { doc, host, h, d } = setup()
    const onClose = vi.fn()
    renderStopReport(h, report({ changed: true }), { doc: d, onClose })
    expect(host.textContent).toContain("le processus a changé depuis la confirmation : rien n'a été arrêté")
    expect(doc.activeElement?.textContent).toBe('Fermer')
    byText(host, 'Fermer').click()
    expect(onClose).toHaveBeenCalledTimes(1)
    renderStopReport(h, report({}), { doc: d })
    expect(host.textContent).toContain('aucun processus arrêté')
  })

  it('le contenu du compte rendu reste du texte', () => {
    const { doc, host, h, d } = setup()
    renderStopReport(h, report({ failures: [{ pid: 3, reason: '<img src=x onerror=1>' as 'accès refusé' }] }), { doc: d })
    expect(host.querySelector('img')).toBeNull()
    expect(host.textContent).toContain('<img src=x onerror=1>')
    expect(doc.innerHtmlUse).toEqual([])
  })
})

describe("boutons d'entrée", () => {
  it('panneau Commande : « Arrêter cette commande… » et, avec un sous-agent, « Arrêter les commandes du sous-agent… »', () => {
    const { host, h, d } = setup()
    const onCommand = vi.fn()
    const onSubagent = vi.fn()
    const view = { command: 'pnpm test', commandHidden: 0, cwd: 'C:/w', since: 0, durationMs: 1, state: 'running' as const, lines: [], hiddenBefore: 0 }
    renderCommandPanel(h, view, { label: 'x', now: 0, stop: { onCommand, onSubagent } }, d)
    byText(host, 'Arrêter cette commande…').click()
    byText(host, 'Arrêter les commandes du sous-agent…').click()
    expect(onCommand).toHaveBeenCalledTimes(1)
    expect(onSubagent).toHaveBeenCalledTimes(1)
    renderCommandPanel(h, view, { label: 'x', now: 0, stop: { onCommand } }, d)
    expect(byText(host, 'Arrêter les commandes du sous-agent…')).toBeUndefined()
    expect(byText(host, 'Arrêter cette commande…')).toBeTruthy()
    // le focus reste sur « Fermer »
    renderCommandPanel(h, { unavailable: 'introuvable' }, { label: 'x', now: 0, stop: { onCommand } }, d)
    expect(byText(host, 'Arrêter cette commande…')).toBeTruthy()
  })

  it("panneau Commande sans réglage d'arrêt : aucun bouton Arrêter", () => {
    const { host, h, d } = setup()
    renderCommandPanel(h, { command: 'c', commandHidden: 0, cwd: 'w', since: 0, durationMs: 1, state: 'ok', lines: [], hiddenBefore: 0 }, { label: 'x', now: 0 }, d)
    expect(buttons(host).some((b) => b.textContent?.startsWith('Arrêter'))).toBe(false)
    renderCommandPanel(h, { unavailable: 'introuvable' }, { label: 'x', now: 0 }, d)
    expect(buttons(host).some((b) => b.textContent?.startsWith('Arrêter'))).toBe(false)
  })

  it("l'arrêt n'est proposé que si commands.stop est vrai, hors démo, pour Copilot CLI et Claude Code", () => {
    expect(stopAvailable('abc', true, 'live')).toBe(true)
    expect(stopAvailable('cc:abc', true, 'live')).toBe(true)
    expect(stopAvailable('vsc:abc', true, 'live')).toBe(false)
    expect(stopAvailable('abc', false, 'live')).toBe(false)
    expect(stopAvailable('abc', true, 'demo')).toBe(false)
  })

  it("bouton « Arrêter l'agent… » de l'en-tête : identifiant échappé, absent quand l'arrêt n'est pas proposé", () => {
    const html = stopAgentButtonHtml('cc:a"b', true, 'live')
    expect(html).toContain("Arrêter l'agent…")
    expect(html).toContain('data-stop-agent="cc:a&quot;b"')
    expect(html).not.toContain('a"b')
    expect(stopAgentButtonHtml('cc:a', false, 'live')).toBe('')
    expect(stopAgentButtonHtml('vsc:a', true, 'live')).toBe('')
    expect(stopAgentButtonHtml('a', true, 'demo')).toBe('')
  })
})
