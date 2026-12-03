import { describe, expect, it } from 'vitest'
import type { CandidateView, CandidatesResult, StopReport } from '../../shared/types'
import type { CommandRec } from '../../src/state'
import { lineWidth, type Line } from '../../tui/ui/lines'
import { moveStop, stopCursorLine, stopLines, stopTargetOptions, toggleStop, type StopStep } from '../../tui/ui/stop-lines'
import { NOW } from './fixtures'

const C = (over: Partial<CandidateView> = {}): CandidateView => ({ token: 't'.repeat(32), pid: 18244, name: 'node.exe', cmd: 'node C:\\w\\vitest.mjs run', ageMs: 872_000, descendants: 3, preselected: true, ...over })
const txt = (lines: Line[]) => lines.map((l) => l.map((s) => s.text).join(''))
const all = (s: StopStep, width = 120) => txt(stopLines(s, NOW, width)).join('\n')

describe('stopTargetOptions', () => {
  const rec: CommandRec = { callId: 'c1', label: 'pnpm test', since: NOW - 1000, end: null, success: null }
  it('commande, puis sous-agent si la commande en a un, puis agent entier', () => {
    expect(stopTargetOptions(rec, undefined).map((o) => o.target)).toEqual([{ kind: 'command', callId: 'c1' }, { kind: 'agent' }])
    const o = stopTargetOptions({ ...rec, agentId: 'ag1' }, 'explore')
    expect(o.map((x) => x.label)).toEqual(['cette commande', 'les commandes du sous-agent explore', "l'agent entier (la session sera fermée ; le tour en cours est perdu)"])
    expect(o[1].target).toEqual({ kind: 'subagent', agentId: 'ag1' })
  })
  it('sous-agent sans nom connu : libellé générique, nom nettoyé', () => {
    expect(stopTargetOptions({ ...rec, agentId: 'ag1' }, undefined)[1].label).toBe('les commandes du sous-agent ag1')
    expect(stopTargetOptions({ ...rec, agentId: 'ag1' }, 'a\u001b]52;c;ZXZpbA==\u0007b')[1].label).not.toContain('\u001b')
  })
})

describe('stopLines', () => {
  it('cible : options, curseur, aide des touches', () => {
    const options = stopTargetOptions({ callId: 'c1', label: 'x', since: 0, end: null, success: null }, undefined)
    const t = txt(stopLines({ step: 'target', options, cursor: 1 }, NOW, 120))
    expect(t.join('\n')).toContain('[Entrée]')
    expect(t.find((l) => l.includes('cette commande'))).toMatch(/^ {3}cette commande/)
    expect(t.find((l) => l.includes("l'agent entier"))).toMatch(/^ ▸ l'agent entier/)
    for (const l of stopLines({ step: 'target', options, cursor: 1 }, NOW, 30)) expect(lineWidth(l)).toBeLessThanOrEqual(30)
  })
  it('relevé en cours', () => expect(all({ step: 'loading' })).toContain('relevé des processus…'))

  it('confirmation : PID, nom, ligne de commande, durée, descendants, o / N', () => {
    const t = all({ step: 'confirm', chosen: [C()], target: 'command' })
    expect(t).toContain('Arrêter 18244 node.exe « node C:\\w\\vitest.mjs run » — lancé il y a 14m 32s — et 3 descendants ?')
    expect(t).toContain('o / N')
    expect(t).not.toContain('le sous-agent continue')
    expect(t).not.toContain('la session sera fermée')
  })
  it('confirmation : mise en garde du sous-agent et de l’agent (spec 5.6)', () => {
    expect(all({ step: 'confirm', chosen: [C()], target: 'subagent' })).toContain('le sous-agent continue : ses commandes arrêtées lui reviennent en échec')
    const agent = all({ step: 'confirm', chosen: [C({ warning: 'agent' })], target: 'agent' })
    expect(agent).toContain('la session sera fermée ; le tour en cours est perdu')
    expect(agent.split('la session sera fermée').length - 1).toBe(1)
  })
  it('confirmation : accord du singulier, ligne de commande repliée et nettoyée, aucune ligne trop large', () => {
    const one = all({ step: 'confirm', chosen: [C({ descendants: 1 })], target: 'command' })
    expect(one).toContain('et 1 descendant ?')
    const none = all({ step: 'confirm', chosen: [C({ descendants: 0 })], target: 'command' })
    expect(none).not.toContain('descendant')
    const evil = C({ cmd: 'node\n\t a\u001b]52;c;ZXZpbA==\u0007 \u001b[2J  b ' + 'z'.repeat(300) })
    const lines = stopLines({ step: 'confirm', chosen: [evil], target: 'command' }, NOW, 60)
    const joined = txt(lines).join('\n')
    expect(joined).toContain('« node a]52;c;ZXZpbA== [2J b')
    expect(joined).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(60)
    expect(joined).toContain('o / N')
  })

  it('candidats : cases, avertissements, raisons, aucune ligne trop large', () => {
    const r: CandidatesResult = { ok: true, candidates: [C(), C({ pid: 150, name: 'pwsh.exe', warning: 'shell', preselected: false })] }
    const t = txt(stopLines({ step: 'candidates', result: r, checked: new Set([18244]), cursor: 0 }, NOW, 80))
    expect(t.some((l) => l.includes('[x] 18244'))).toBe(true)
    expect(t.some((l) => l.includes('[ ] 150'))).toBe(true)
    expect(t.join('\n')).toContain('arrête toutes les commandes de ce shell')
    expect(t.join('\n')).toContain('lancé il y a 14m 32s')
    expect(t.join('\n')).toContain('+3 descendants')
    expect(t.join('\n')).toContain('[t]')
    for (const l of stopLines({ step: 'candidates', result: r, checked: new Set(), cursor: 1 }, NOW, 60)) expect(lineWidth(l)).toBeLessThanOrEqual(60)
    const agent: CandidatesResult = { ok: true, candidates: [C({ warning: 'agent', preselected: false })] }
    expect(all({ step: 'candidates', result: agent, checked: new Set(), cursor: 0 })).toContain('la session sera fermée ; le tour en cours est perdu')
  })
  it('candidats : toute raison est affichée, vide propose t', () => {
    const fail = (reason: string) => all({ step: 'candidates', result: { ok: false, reason } as CandidatesResult, checked: new Set(), cursor: 0 }, 80)
    expect(fail('agent introuvable ou non vérifiable')).toContain('arrêt impossible : agent introuvable ou non vérifiable')
    expect(fail('neural-grid dépend de cet agent')).toContain('arrêt impossible : neural-grid dépend de cet agent')
    const empty = all({ step: 'candidates', result: { ok: true, candidates: [], empty: true }, checked: new Set(), cursor: 0 }, 80)
    expect(empty).toContain('aucun processus correspondant')
    expect(empty).toContain("voir tous les processus de l'agent")
  })

  it('compte rendu', () => {
    const r = (x: StopReport) => all({ step: 'report', report: x }, 80)
    expect(r({ stopped: 4, changed: false, failures: [] })).toContain('4 processus arrêtés')
    expect(r({ stopped: 1, changed: false, failures: [] })).toContain('1 processus arrêté')
    expect(r({ stopped: 0, changed: true, failures: [] })).toContain("le processus a changé depuis la confirmation : rien n'a été arrêté")
    expect(r({ stopped: 1, changed: false, failures: [{ pid: 7, reason: 'accès refusé' }] })).toContain('7 : accès refusé')
  })
})

describe('état de l’arrêt', () => {
  const cands = (n: number): StopStep => ({ step: 'candidates', result: { ok: true, candidates: Array.from({ length: n }, (_, i) => C({ pid: 100 + i, token: String(i).repeat(32) })) }, checked: new Set([100]), cursor: 0 })
  it('moveStop borne le curseur', () => {
    const s = cands(2)
    expect(moveStop(s, -1)).toBe(s)
    const d = moveStop(s, 1)
    expect(d).toMatchObject({ cursor: 1 })
    expect(moveStop(d, 1)).toBe(d)
    const t: StopStep = { step: 'target', options: stopTargetOptions({ callId: 'c', label: '', since: 0, end: null, success: null }, undefined), cursor: 0 }
    expect(moveStop(t, 1)).toMatchObject({ cursor: 1 })
    expect(moveStop(moveStop(t, 1), 1)).toMatchObject({ cursor: 1 })
    const l: StopStep = { step: 'loading' }
    expect(moveStop(l, 1)).toBe(l)
  })
  it('toggleStop coche et décoche le candidat sous le curseur, sans toucher à l’original', () => {
    const s = cands(2)
    const on = toggleStop(moveStop(s, 1))
    expect(on.step === 'candidates' && [...on.checked].sort()).toEqual([100, 101])
    const off = toggleStop(s)
    expect(off.step === 'candidates' && off.checked.size).toBe(0)
    expect(s.step === 'candidates' && s.checked.has(100)).toBe(true)
  })
  it('stopCursorLine retrouve la ligne du curseur dans les lignes rendues', () => {
    const s = moveStop(cands(3), 1)
    const lines = txt(stopLines(s, NOW, 80))
    expect(lines[stopCursorLine(s, NOW, 80)]).toContain('▸')
    expect(lines[stopCursorLine(s, NOW, 80)]).toContain('101')
  })
})
