import { describe, expect, it } from 'vitest'
import type { CommandDetail } from '../../shared/types'
import type { CommandRec } from '../../src/state'
import { commandCursorLine, commandListFor, commandListLines, commandViewLines } from '../../tui/ui/command-lines'
import { SELECTED_BG, lineWidth, type Line } from '../../tui/ui/lines'
import { NOW } from './fixtures'

const text = (lines: Line[]) => lines.map((l) => l.map((s) => s.text).join(''))

describe('commandListLines', () => {
  const list = {
    running: [{ callId: 'c2', label: 'pnpm build', since: NOW - 65_000, end: null, success: null, agentId: 'ag1' }],
    done: [{ callId: 'c1', label: 'pnpm test', since: NOW - 300_000, end: NOW - 120_000, success: false }]
  }

  it('liste : en cours puis terminées, sélection, sous-agent, largeur', () => {
    const lines = commandListLines(list, (id) => (id === 'ag1' ? 'explore' : undefined), 0, NOW, 100, true)
    const t = text(lines)
    expect(t[0]).toContain('[s] arrêter')
    expect(t.indexOf('EN COURS')).toBeLessThan(t.indexOf('TERMINÉES'))
    expect(t.find((l) => l.includes('pnpm build'))).toMatch(/^ ▸ ❯ pnpm build.*1m 05s.*explore/)
    expect(t.find((l) => l.includes('pnpm test'))).toMatch(/✗ pnpm test.*3m 00s/)
    expect(text(commandListLines(list, () => undefined, 0, NOW, 100, false))[0]).not.toContain('[s]')
    for (const w of [40, 80]) for (const l of commandListLines(list, () => undefined, 1, NOW, w, true)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
  })

  it('seule la ligne sélectionnée a le fond de sélection ; la sélection traverse les deux groupes', () => {
    const bgs = (cursor: number) => commandListLines(list, () => undefined, cursor, NOW, 100, false).filter((l) => l.some((s) => s.bg === SELECTED_BG)).map((l) => l.map((s) => s.text).join(''))
    expect(bgs(0)).toEqual([expect.stringContaining('pnpm build')])
    expect(bgs(1)).toEqual([expect.stringContaining('pnpm test')])
  })

  it('commandCursorLine désigne la ligne sélectionnée, avec ou sans commande en cours', () => {
    const many = { running: [list.running[0], { ...list.running[0], callId: 'c3', label: 'pnpm dev' }], done: [list.done[0], { ...list.done[0], callId: 'c4', label: 'pnpm lint' }] }
    for (const l of [list, many, { running: [], done: many.done }]) {
      const n = l.running.length + l.done.length
      for (let c = 0; c < n; c++) {
        const lines = commandListLines(l, () => undefined, c, NOW, 100, false)
        expect(lines.map((x, i) => (x.some((s) => s.bg === SELECTED_BG) ? i : -1)).filter((i) => i >= 0)).toEqual([commandCursorLine(l, c)])
      }
    }
  })

  it('réussie : ✓ ; libellé multiligne ramené sur une ligne ; aucune commande', () => {
    const ok = { running: [], done: [{ callId: 'c', label: 'echo a\n\tb \u001b]52;c;x\u0007', since: NOW - 5_000, end: NOW, success: true }] }
    const t = text(commandListLines(ok, () => undefined, 0, NOW, 80, false))
    expect(t.find((l) => l.includes('echo'))).toMatch(/^ ▸ ✓ echo a b .*5s/)
    expect(t).not.toContain('EN COURS')
    expect(text(commandListLines({ running: [], done: [] }, () => undefined, 0, NOW, 80, false)).join('\n')).toContain('Aucune commande')
  })
})

describe('commandListFor : session dormante', () => {
  const rec = (over: Partial<CommandRec>): CommandRec => ({ callId: 'c', label: 'l', since: NOW - 600_000, end: null, success: null, ...over })
  const list = { running: [rec({ callId: 'r' })], done: [rec({ callId: 'd', since: NOW - 900_000, end: NOW - 800_000, success: true })] }

  it('session vivante : liste inchangée', () => {
    expect(commandListFor(list, false, NOW - 100_000)).toBe(list)
  })
  it('session dormante : les commandes en cours passent dans TERMINÉES, fin = dernière activité, icône ?', () => {
    const l = commandListFor(list, true, NOW - 100_000)
    expect(l.running).toEqual([])
    expect(l.done.map((c) => c.callId)).toEqual(['r', 'd'])
    expect(l.done[0]).toMatchObject({ end: NOW - 100_000, success: null })
    const t = text(commandListLines(l, () => undefined, 0, NOW, 100, false))
    expect(t).not.toContain('EN COURS')
    expect(t.find((x) => x.includes('l') && x.includes('▸'))).toMatch(/^ ▸ \? l.*8m 20s/)
  })
  it('fin jamais avant le début', () => {
    expect(commandListFor(list, true, NOW - 700_000).done.find((c) => c.callId === 'r')).toMatchObject({ end: NOW - 600_000 })
  })
})

describe('commandViewLines', () => {
  const d: CommandDetail = { command: 'pnpm test --run ' + 'x'.repeat(150), commandHidden: 0, cwd: 'C:/w', since: NOW - 90_000, durationMs: 90_000, state: 'failed', exitCode: 1, lines: ['FAIL a', 'y'.repeat(300)], hiddenBefore: 1234 }

  it('vue : en-tête, lignes masquées, sortie coupée à la largeur, états', () => {
    const t = text(commandViewLines(d, 'explore', NOW, 80))
    expect(t.join('\n')).toContain('x'.repeat(10))
    expect(t.some((l) => l.includes('dossier C:/w'))).toBe(true)
    expect(t.some((l) => /durée 1m 30s · échec \(code 1\)/.test(l))).toBe(true)
    expect(t).toContain('sous-agent explore')
    expect(t).toContain('… 1234 lignes masquées au début')
    expect(t).toContain('FAIL a')
    for (const l of commandViewLines(d, undefined, NOW, 80)) expect(lineWidth(l)).toBeLessThanOrEqual(80)
    expect(text(commandViewLines(d, undefined, NOW, 80)).some((l) => l.startsWith('sous-agent'))).toBe(false)
    expect(text(commandViewLines({ ...d, state: 'running', lines: [], hiddenBefore: 0 }, undefined, NOW, 80))).toContain('sortie disponible à la fin de la commande')
    expect(text(commandViewLines({ unavailable: 'désactivé' }, undefined, NOW, 80))).toContain('sortie indisponible : désactivée dans la configuration')
  })

  it('le texte complet est replié sur la largeur, ligne à ligne ; lignes de commande masquées signalées', () => {
    const multi: CommandDetail = { ...d, command: 'a'.repeat(100) + '\nsecond', commandHidden: 7, hiddenBefore: 0 }
    const lines = commandViewLines(multi, undefined, NOW, 40)
    const t = text(lines)
    expect(t.filter((l) => /^a+$/.test(l)).map((l) => l.length)).toEqual([40, 40, 20])
    expect(t).toContain('second')
    expect(t).toContain('… 7 lignes de commande masquées')
    for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(40)
  })

  it('états : en cours, terminée, interrompue ; une durée en cours suit l’horloge', () => {
    const head = (over: Partial<CommandDetail>) => text(commandViewLines({ ...d, hiddenBefore: 0, ...over } as CommandDetail, undefined, NOW, 100)).find((l) => l.startsWith('début'))!
    expect(head({ state: 'ok', exitCode: 0 })).toMatch(/^début \d\d:\d\d:\d\d · durée 1m 30s · terminée \(code 0\)$/)
    expect(head({ state: 'interrupted', exitCode: undefined })).toMatch(/· interrompue$/)
    expect(head({ state: 'running', durationMs: 0, exitCode: undefined })).toMatch(/durée 1m 30s · en cours$/)
  })

  it('session dormante : fin non vue, durée figée à la dernière activité, sortie non relevée', () => {
    const run: CommandDetail = { ...d, state: 'running', exitCode: undefined, durationMs: 0, lines: [], hiddenBefore: 0 }
    const t = text(commandViewLines(run, undefined, NOW, 100, NOW - 30_000))
    expect(t.find((l) => l.startsWith('début'))).toMatch(/^début \d\d:\d\d:\d\d · durée 1m 00s · fin non vue$/)
    expect(t).toContain('sortie non relevée (session inactive)')
    expect(t.join(' ')).not.toContain('en cours')
    expect(t).not.toContain('sortie disponible à la fin de la commande')
    // la durée ne grandit plus avec l'horloge
    expect(text(commandViewLines(run, undefined, NOW + 3_600_000, 100, NOW - 30_000)).find((l) => l.startsWith('début'))).toContain('durée 1m 00s')
    // fin jamais avant le début
    expect(text(commandViewLines(run, undefined, NOW, 100, NOW - 500_000)).find((l) => l.startsWith('début'))).toContain('durée 0s')
    // une commande déjà terminée n'est pas modifiée par le paramètre
    expect(text(commandViewLines(d, undefined, NOW, 100, NOW - 30_000)).find((l) => l.startsWith('début'))).toContain('durée 1m 30s · échec (code 1)')
  })

  it('sortie vide ; séquences de terminal retirées', () => {
    const t = text(commandViewLines({ ...d, hiddenBefore: 0, lines: ['a\u001b]52;c;x\u0007\tb', ''], state: 'ok', exitCode: 0 }, undefined, NOW, 80))
    expect(t.join('\n')).not.toContain('\u001b')
    expect(t.join('\n')).not.toContain('\u0007')
    expect(t.join('\n')).not.toContain('\t')
    expect(t.some((l) => l.startsWith('a]52;c;x'))).toBe(true)
    expect(text(commandViewLines({ ...d, hiddenBefore: 0, lines: [], state: 'ok', exitCode: 0 }, undefined, NOW, 80))).toContain('(aucune sortie)')
  })
})
