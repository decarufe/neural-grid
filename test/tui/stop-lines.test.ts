import { describe, expect, it } from 'vitest'
import type { CandidateView, CandidatesResult, StopReport } from '../../shared/types'
import type { CommandRec } from '../../src/state'
import { lineWidth, type Line } from '../../tui/ui/lines'
import { confirmFits, moveStop, stopCursorLine, stopLines, stopTargetOptions, toggleStop, type StopStep } from '../../tui/ui/stop-lines'
import { NOW } from './fixtures'

const C = (over: Partial<CandidateView> = {}): CandidateView => ({ token: 't'.repeat(32), pid: 18244, name: 'node.exe', cmd: 'node C:\\w\\vitest.mjs run', ageMs: 872_000, descendants: 3, preselected: true, ...over })
const txt = (lines: Line[]) => lines.map((l) => l.map((s) => s.text).join(''))
const all = (s: StopStep, width = 120) => txt(stopLines(s, width)).join('\n')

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
    const t = txt(stopLines({ step: 'target', options, cursor: 1 }, 120))
    expect(t.join('\n')).toContain('[Entrée]')
    expect(t.find((l) => l.includes('cette commande'))).toMatch(/^ {3}cette commande/)
    expect(t.find((l) => l.includes("l'agent entier"))).toMatch(/^ ▸ l'agent entier/)
    for (const l of stopLines({ step: 'target', options, cursor: 1 }, 30)) expect(lineWidth(l)).toBeLessThanOrEqual(30)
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
    const lines = stopLines({ step: 'confirm', chosen: [evil], target: 'command' }, 60)
    const joined = txt(lines).join('\n')
    expect(joined).toContain('« node a]52;c;ZXZpbA== [2J b')
    expect(joined).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/)
    for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(60)
    expect(joined).toContain('o / N')
  })

  it('candidats : cases, avertissements, raisons, aucune ligne trop large', () => {
    const r: CandidatesResult = { ok: true, candidates: [C(), C({ pid: 150, name: 'pwsh.exe', warning: 'shell', preselected: false })] }
    const t = txt(stopLines({ step: 'candidates', result: r, checked: new Set([18244]), cursor: 0 }, 80))
    expect(t.some((l) => l.includes('[x] 18244'))).toBe(true)
    expect(t.some((l) => l.includes('[ ] 150'))).toBe(true)
    expect(t.join('\n')).toContain('arrête toutes les commandes de ce shell')
    expect(t.join('\n')).toContain('lancé il y a 14m 32s')
    expect(t.join('\n')).toContain('+3 descendants')
    expect(t.join('\n')).toContain('[t]')
    for (const l of stopLines({ step: 'candidates', result: r, checked: new Set(), cursor: 1 }, 60)) expect(lineWidth(l)).toBeLessThanOrEqual(60)
    const agent: CandidatesResult = { ok: true, candidates: [C({ warning: 'agent', preselected: false })] }
    expect(all({ step: 'candidates', result: agent, checked: new Set(), cursor: 0 })).toContain('la session sera fermée ; le tour en cours est perdu')
  })
  it('candidats : la ligne de commande du candidat sous le curseur est repliée en entier, les autres sur une ligne', () => {
    const cmd = 'node C:/w/server.js ' + Array.from({ length: 30 }, (_, i) => `--option-${i}=valeur${i}`).join(' ') + ' --fin-distincte'
    const r: CandidatesResult = { ok: true, candidates: [C({ cmd }), C({ pid: 150, cmd: cmd.replace('--fin-distincte', '--autre-fin') })] }
    const s: StopStep = { step: 'candidates', result: r, checked: new Set(), cursor: 0 }
    const lines = stopLines(s, 80)
    for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(80)
    const t = txt(lines)
    const sel = t.findIndex((l) => l.includes('▸'))
    const other = t.findIndex((l) => l.includes('150'))
    expect(t.slice(sel + 1, other).join('').replace(/\s/g, '')).toBe(cmd.replace(/\s/g, ''))
    expect(t.slice(sel + 1, other).length).toBeGreaterThan(2)
    expect(t[other + 1]).toContain('…') // le candidat non sélectionné reste sur une ligne
    expect(t[other + 2] ?? '').not.toContain('--autre-fin')
    // le curseur sur le second : c'est sa commande qui se replie, jusqu'à sa fin distincte
    const t2 = txt(stopLines({ ...s, cursor: 1 }, 80)).join('')
    expect(t2).toContain('--autre-fin')
    expect(t2).not.toContain('--fin-distincte')
  })

  it('candidats : le repli est borné par la hauteur, le bloc sélectionné reste visible avec le défilement', () => {
    const r: CandidatesResult = { ok: true, candidates: [C({ pid: 101 }), C({ pid: 102, cmd: 'node ' + 'y'.repeat(5000), warning: 'shell' })] }
    const s: StopStep = { step: 'candidates', result: r, checked: new Set(), cursor: 1 }
    for (const h of [3, 6, 12, 30]) {
      const lines = txt(stopLines(s, 80, h))
      const cur = stopCursorLine(s, 80, h)
      const scroll = Math.max(0, cur - h + 1)
      const shown = lines.slice(scroll, scroll + h)
      expect(shown.some((l) => l.includes('▸') && l.includes('102')), `h=${h}`).toBe(true)
      expect(shown.join('\n')).toContain('arrête toutes les commandes de ce shell')
      expect(shown.join('\n')).toContain('…')
    }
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
  it('stopCursorLine désigne la dernière ligne du bloc du candidat sous le curseur (ligne ▸ et sa commande)', () => {
    const s = moveStop(cands(3), 1)
    const lines = txt(stopLines(s, 80))
    const cur = stopCursorLine(s, 80)
    expect(lines[cur - 1]).toContain('▸')
    expect(lines[cur - 1]).toContain('101')
    expect(lines[cur]).toContain('vitest.mjs run')
  })
})

describe('confirmation et hauteur du terminal', () => {
  const many = (n: number, over: Partial<CandidateView> = {}) => Array.from({ length: n }, (_, i) => C({ pid: 1000 + i, token: String(i % 10).repeat(32), name: `proc${i}.exe`, cmd: 'node ' + 'x'.repeat(250), ...over }))
  const confirm = (chosen: CandidateView[], target: 'command' | 'subagent' | 'agent') => ({ step: 'confirm', chosen, target }) as StopStep
  const WARNINGS = ['le sous-agent continue : ses commandes arrêtées lui reviennent en échec', 'arrête toutes les commandes de ce shell', 'la session sera fermée ; le tour en cours est perdu']

  it('à toute hauteur utile, la question, o / N et toutes les mises en garde sont visibles, la liste est bornée', () => {
    const s = confirm([...many(5), C({ pid: 77, name: 'pwsh.exe', warning: 'shell' }), C({ pid: 78, name: 'agent.exe', warning: 'agent' })], 'subagent')
    expect(confirmFits(s, 100, 3)).toBe(false)
    for (const width of [80, 100]) for (let h = 8; h <= 40; h++) {
      expect(confirmFits(s, width, h)).toBe(true)
      const lines = stopLines(s, width, h)
      const t = txt(lines).join('\n')
      expect(lines.length).toBeLessThanOrEqual(h)
      expect(t).toContain('Arrêter ces 7 processus ?')
      expect(t).toContain('o / N')
      for (const w of WARNINGS) expect(t).toContain(w)
      for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(width)
      expect(t).toContain('Arrêter 1000 proc0.exe') // au moins le premier est montré
      const shown = (t.match(/^Arrêter \d+ /gm) ?? []).length
      if (shown < 7) expect(t).toContain(`… et ${7 - shown} autre${7 - shown > 1 ? 's' : ''} processus`)
    }
  })
  it('un seul processus tient dans une hauteur minimale ; sans place, la confirmation est refusée et n’affiche pas o / N', () => {
    const one = confirm([C()], 'command')
    expect(confirmFits(one, 100, 3)).toBe(true)
    expect(stopLines(one, 100, 3).length).toBeLessThanOrEqual(3)
    const tight = confirm([C({ warning: 'shell' }), C({ pid: 2 })], 'subagent')
    expect(confirmFits(tight, 100, 3)).toBe(false)
    const t = txt(stopLines(tight, 100, 3)).join('\n')
    expect(t).toContain('agrandissez le terminal')
    expect(t).not.toContain('o / N')
  })
  it('sans hauteur donnée, tout est montré', () => {
    const t = txt(stopLines(confirm(many(4), 'command'), 100)).join('\n')
    for (let i = 0; i < 4; i++) expect(t).toContain(`Arrêter ${1000 + i} proc${i}.exe`)
    expect(t).not.toContain('autres processus')
  })
})

describe('confirmation : la commande est coupée, jamais la durée ni les descendants', () => {
  const SUFFIX = '— lancé il y a 14m 32s — et 3 descendants ?'
  const long = (n: number, pid = 4000) => C({ pid, name: `p${pid}.exe`, cmd: 'node ' + 'x'.repeat(n) })
  const confirm = (chosen: CandidateView[]) => ({ step: 'confirm', chosen, target: 'command' }) as StopStep
  /** une entrée par ligne `Arrêter <pid> …`, rejointe avec ses lignes de repli */
  const entries = (lines: Line[]) => txt(lines).join('').split(/(?=Arrêter \d{4,} )/).filter((e) => /^Arrêter \d{4,} /.test(e))

  it('commande de 250 caractères ou plus à 80 colonnes : durée et descendants visibles ; coupée seulement si la place manque', () => {
    for (const n of [250, 400, 5000]) for (const h of [undefined, 40, 12, 5, 4]) {
      const lines = stopLines(confirm([long(n)]), 80, h)
      const [e] = entries(lines)
      expect(e, `n=${n} h=${h}`).toContain(SUFFIX)
      const need = 1 + Math.ceil((n + 5 + 60) / 80) // question + entrée entière (environ)
      if (h === undefined || need < h) expect(e, `n=${n} h=${h}`).toContain('node ' + 'x'.repeat(n) + ' »')
      if (h !== undefined && need > h + 1) expect(e, `n=${n} h=${h}`).toContain('…')
      for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(80)
      if (h) expect(lines.length).toBeLessThanOrEqual(h)
    }
    expect(entries(stopLines(confirm([long(20)]), 80))[0]).not.toContain('…') // une commande courte reste entière
  })

  it('un seul processus dans un terminal de 40 lignes : la ligne de commande entière, sans plafond de 3 lignes', () => {
    const lines = stopLines(confirm([long(400)]), 80, 40)
    const [e] = entries(lines)
    expect(e).toContain('node ' + 'x'.repeat(400) + ' »')
    expect(e).not.toContain('…')
    expect(lines.length).toBeGreaterThan(4)
  })

  it('plusieurs processus et la place manque : chacun montré garde son suffixe, la place est partagée', () => {
    const s = confirm([long(400, 4001), long(400, 4002)])
    const lines = stopLines(s, 80, 9)
    const shown = entries(lines)
    expect(shown).toHaveLength(2)
    for (const e of shown) { expect(e).toContain(SUFFIX); expect(e).toContain('…') }
    expect(lines.length).toBeLessThanOrEqual(9)
    // assez de place : toutes entières
    const big = entries(stopLines(s, 80, 40))
    for (const e of big) expect(e).not.toContain('…')
  })

  it('toute entrée affichée garde son suffixe, à toute hauteur et largeur, ou la confirmation est refusée', () => {
    const s = confirm([long(300, 4001), long(300, 4002), long(10, 4003)])
    for (const width of [30, 50, 80]) for (let h = 1; h <= 30; h++) {
      const lines = stopLines(s, width, h)
      const shown = entries(lines)
      if (!confirmFits(s, width, h)) { expect(txt(lines).join('\n')).not.toContain('o / N'); continue }
      expect(lines.length, `w=${width} h=${h}`).toBeLessThanOrEqual(h)
      expect(shown.length).toBeGreaterThan(0)
      for (const e of shown) expect(e, `w=${width} h=${h}`).toContain(SUFFIX)
      const hidden = 3 - shown.length
      if (hidden > 0) expect(txt(lines).join('\n')).toContain(`… et ${hidden} autre${hidden > 1 ? 's' : ''} processus`)
    }
  })

  it('hauteur juste suffisante : la première entrée tient sur une ligne avec son suffixe ; en dessous, refus', () => {
    const one = confirm([long(300)])
    expect(confirmFits(one, 80, 2)).toBe(true)
    const [e] = entries(stopLines(one, 80, 2))
    expect(e).toContain(SUFFIX); expect(e).toContain('…')
    expect(confirmFits(one, 80, 1)).toBe(false)
    // largeur trop étroite pour le suffixe sur la hauteur donnée
    expect(confirmFits(one, 20, 3)).toBe(false)
    expect(confirmFits(one, 20, 8)).toBe(true)
    expect(entries(stopLines(one, 20, 8))[0]).toContain(SUFFIX)
  })
})
