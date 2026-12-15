import { describe, expect, it } from 'vitest'
import type { EventLine } from '../../tui/feed'
import type { NeuralEvent } from '../../shared/types'
import { detailChartRows, detailHeader, logLines, summaryLines, toolsLines } from '../../tui/ui/detail-lines'
import { helpLines, notificationLines } from '../../tui/ui/overlay-lines'
import { C, lineWidth } from '../../tui/ui/lines'
import { NO_SKILL } from '../../src/state'
import type { DetailVM, SkillRowVM } from '../../tui/view-model'
import { detail, ev, flat, graphRows, model, NOW, row, skill, text, tool } from './fixtures'

describe('détail d’une session', () => {
  const agentRows = (): DetailVM['subagents'] => ({ rows: [
    { id: 'a1', name: 'explore', model: 'claude-haiku-4-5', running: true, durationMs: 134_000, calls: 38, tokens: 1_200_000, current: { id: 'c1', kind: 'command', category: 'command', label: 'pnpm test', since: NOW - 5000, agentId: 'a1' } },
    { id: 'a2', name: 'review', model: 'claude-opus-5-5', running: false, durationMs: 302_000, calls: 12, tokens: 300_000, current: null }
  ], hiddenDone: 5 })

  it('summaryLines avec chart = gantt affiche le Gantt sur chartRows lignes', () => {
    const vm = detail()
    const tokens = flat(summaryLines(vm, NOW, 120, 6))
    const gantt = flat(summaryLines(vm, NOW, 120, 6, 'gantt'))
    // le tableau SKILLS contient aussi « TOKENS/MIN » : on teste le titre de l'axe du graphique
    expect(tokens.join('\n')).toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
    expect(gantt.join('\n')).toContain('TEMPS PAR ACTIVITÉ')
    expect(gantt.join('\n')).not.toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
    expect(gantt.length).toBe(tokens.length)
  })

  it('section SOUS-AGENTS après EN EXÉCUTION : actif, terminé atténué, reste résumé', () => {
    const vm = detail({ subagents: agentRows() })
    const lines = summaryLines(vm, NOW, 120)
    const t = lines.map((l) => l.map((s) => s.text).join(''))
    const i = t.indexOf('SOUS-AGENTS')
    expect(i).toBeGreaterThan(t.indexOf('EN EXÉCUTION'))
    expect(t[i + 1]).toMatch(/^◈ explore\s+claude-haiku-4-5\s+en cours 2m 14s\s+38 appels\s+1\.2M tokens\s+❯ pnpm test$/)
    expect(t[i + 2]).toMatch(/^◈ review\s+claude-opus-5-5\s+terminé 5m 02s\s+12 appels\s+300k tokens/)
    expect(lines[i + 2].every((s) => s.dim)).toBe(true)
    expect(t[i + 3]).toBe('+5 terminés')
    for (const w of [60, 80, 120]) for (const l of summaryLines(vm, NOW, w).slice(i, i + 3)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
  })

  it('sous-agents : actif en gras, état en C.working ; sans sous-agent « (aucun) »', () => {
    const lines = summaryLines(detail({ subagents: agentRows() }), NOW, 120)
    const i = flat(lines).indexOf('SOUS-AGENTS')
    expect(lines[i + 1].find((s) => s.text.startsWith('explore'))).toMatchObject({ bold: true })
    expect(lines[i + 1].find((s) => s.text.startsWith('en cours'))).toMatchObject({ color: C.working })
    const none = summaryLines(detail(), NOW, 120)
    const j = flat(none).indexOf('SOUS-AGENTS')
    expect(flat(none)[j + 1]).toBe('(aucun)')
  })

  it('sous-agents : modèle masqué sous 100 colonnes, élément en cours omis faute de place, lien vers son fichier', () => {
    const vm = detail({ subagents: agentRows() })
    const narrow = flat(summaryLines(vm, NOW, 99))
    const i = narrow.indexOf('SOUS-AGENTS')
    expect(narrow[i + 1]).not.toContain('claude-haiku-4-5')
    expect(narrow[i + 1]).toContain('❯ pnpm test')
    // sans modèle : 67 colonnes fixes, il faut au moins 10 caractères de plus pour montrer l'élément en cours
    expect(flat(summaryLines(vm, NOW, 76))[i + 1]).not.toContain('❯')
    expect(flat(summaryLines(vm, NOW, 77))[i + 1]).toMatch(/❯ pnpm te…$/)
    const withPath = agentRows()
    withPath.rows[0].current = { ...withPath.rows[0].current!, path: 'C:/p/src/a.ts', line: 7 }
    const lines = summaryLines(detail({ subagents: withPath }), NOW, 120)
    const seg = lines[flat(lines).indexOf('SOUS-AGENTS') + 1].find((s) => s.text === 'pnpm test')
    expect(seg?.link).toBe('vscode://file/C:/p/src/a.ts:7')
  })

  it('sous-agents : le nom rétrécit sous 64 colonnes, aucune ligne ne dépasse la largeur', () => {
    const vm = detail({ subagents: agentRows() })
    for (const w of [50, 56, 60, 63, 64]) {
      const lines = summaryLines(vm, NOW, w)
      const i = flat(lines).indexOf('SOUS-AGENTS')
      for (const l of lines.slice(i, i + 4)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
    }
    const t = flat(summaryLines(vm, NOW, 60))
    expect(t[t.indexOf('SOUS-AGENTS') + 1]).toContain('en cours 2m 14s')
  })

  it('session Claude Code sans plan : progression et ETA affichent —', () => {
    const lines = summaryLines(detail({ row: row({ source: 'claude', ratio: 0, etaMs: null }), progress: null }), NOW, 100)
    expect(lines.map((l) => l.map((s) => s.text).join('')).join('\n')).toMatch(/PROGRESSION\s+—/)
  })

  it('en-tête : session, état, modèle, durées, onglet actif en inverse', () => {
    const lines = detailHeader(detail(), 'tools', NOW)
    expect(lines).toHaveLength(3)
    const t = flat(lines)
    expect(t[0]).toContain('‹ 2 web-ui')
    expect(t[0]).toContain('● EN COURS')
    expect(t[0]).toContain('gpt-5 [high]')
    expect(t[0]).toContain('D:/git/web-ui')
    expect(t[1]).toContain('ÉCOULÉ 1h 02m')
    expect(t[1]).toContain('AIU 2.10')
    expect(t[1]).toContain('CTX 31%')
    const active = lines[2].find((s) => s.text.includes('OUTILS'))!
    expect(active.inverse).toBe(true)
    expect(lines[2].find((s) => s.text.includes('RÉSUMÉ'))!.inverse).toBeFalsy()
  })

  it('en-tête : montant dans l’unité choisie, ≈ si estimé, — sans tarif', () => {
    const usd = flat(detailHeader(detail({ unit: 'usd', row: row({ amount: { value: 1.5, estimated: true } }) }), 'summary', NOW))
    expect(usd[1]).toContain('COÛT ≈$1.50')
    const none = flat(detailHeader(detail({ unit: 'usd', row: row({ amount: { value: null, estimated: true } }) }), 'summary', NOW))
    expect(none[1]).toContain('COÛT —')
    const tok = flat(detailHeader(detail({ unit: 'tokens', row: row({ amount: { value: 312_000, estimated: false } }) }), 'summary', NOW))
    expect(tok[1]).toContain('TOKENS 312.0k')
  })

  it('résumé : progression, travaux en cours, todos et plan', () => {
    const text = flat(summaryLines(detail(), NOW)).join('\n')
    for (const s of ['PROGRESSION', '58%', 'ÉTAPES 7/12', 'PHASE Implémentation', 'ETA 12m 30s', '◈ explore', '1m 30s', '❯ pnpm test', '◐', 'Écrire les tests', 'TODO 0/2', '✔ Analyser', '▸ Coder', '· Livrer'])
      expect(text).toContain(s)
  })

  it('résumé sans plan, sans travail en cours, avec estimation globale', () => {
    const vm = detail({
      plan: [], running: [],
      estimate: { sessionId: 'web', startTs: new Date(2026, 11, 2, 13, 5).getTime(), endTs: NOW + 3_600_000, ratio: 0.4, state: 'working', source: 'model', modelAt: NOW, nextAt: null, pending: true }
    })
    const text = flat(summaryLines(vm, NOW)).join('\n')
    expect(text).toContain('Aucun plan.md détecté')
    expect(text).toContain('(rien)')
    expect(text).toContain('ESTIMATION GLOBALE')
    expect(text).toContain('13:05 →')
    expect(text).toContain('IA')
    expect(text).toContain('reste 1h 00m')
    expect(text).toContain('⟳')
  })

  it('résumé : graphique 10 min, skills et journal récent (plus récent en premier, 10 lignes)', () => {
    const ev = (i: number): EventLine => ({ ts: NOW - (20 - i) * 1000, sessionId: 'web', text: { icon: '❯', tone: 'command', text: 'COMMAND étape-' + i, error: false } })
    const lines = summaryLines(detail({ events: Array.from({ length: 20 }, (_, i) => ev(i)) }), NOW, 100)
    const t = flat(lines)
    const axis = t.findIndex((l) => l.includes('TOKENS/MIN · 10 DERNIÈRES MIN'))
    expect(axis).toBeGreaterThan(t.indexOf('PROGRESSION'))
    expect(axis).toBeLessThan(t.findIndex((l) => l.startsWith('EN EXÉCUTION')))
    for (const l of t.slice(axis - 3, axis)) {
      expect([...l]).toHaveLength(100)
      expect(l).toMatch(/[▁▂▃▄▅▆▇█]/u)
    }
    const sk = t.findIndex((l) => l === 'SKILLS')
    expect(sk).toBeGreaterThan(t.findIndex((l) => l.startsWith('EN EXÉCUTION')))
    expect(t[sk + 1]).toMatch(/^SKILL\s+E\s+I\s+L\s+TOKENS/)
    expect(t[sk + 2]).toMatch(/^tdd\s+1\s+2\s+3\s+—\s+0\.00\s+—\s+—$/)
    const j = t.findIndex((l) => l.startsWith('JOURNAL RÉCENT'))
    expect(t[j]).toContain('Tab → Journal complet')
    expect(t[j + 1]).toContain('COMMAND étape-19')
    expect(t[j + 2]).toContain('COMMAND étape-18')
    expect(t.slice(j + 1)).toHaveLength(10)
  })

  it('tableau SKILLS du détail : colonnes, ≈, exécutions et (aucun skill) en dernier', () => {
    const skills: SkillRowVM[] = [
      { name: 'test-driven-dev', user: 2, agent: 5, read: 1, tokens: 1_200_000, usd: { value: 3.1, estimated: true }, usdMissing: 0, execCount: 9, execMs: 860_000, perExecMin: 84_000, estimated: false, sessions: 1 },
      { name: NO_SKILL, user: 0, agent: 0, read: 0, tokens: 40_000, usd: { value: 0.1, estimated: true }, usdMissing: 0, execCount: 0, execMs: 0, perExecMin: null, estimated: false, sessions: 1 }
    ]
    const lines = summaryLines(detail({ skills }), NOW, 120)
    const t = lines.map((l) => l.map((s) => s.text).join(''))
    const head = t.findIndex((l) => l.includes('SKILL') && l.includes('TOKENS/MIN'))
    expect(t[head]).toMatch(/SKILL\s+E\s+I\s+L\s+TOKENS\s+≈\$\s+EXÉCUTION\s+TOKENS\/MIN D'EXÉC\./)
    expect(t[head + 1]).toMatch(/test-driven-dev\s+2\s+5\s+1\s+1\.2M\s+3\.10\s+.*×9\s+14m 20s\s+84k/)
    expect(t[head + 2]).toMatch(/\(aucun skill\).*—\s*$/)
    // (aucun skill) atténué, en couleur d'étiquette
    expect(lines[head + 2].every((s) => s.dim && s.color === C.label)).toBe(true)
    expect(lines[head + 1].some((s) => s.dim)).toBe(false)
  })

  it('tableau SKILLS : ≈ devant TOKENS si estimé, famille d’exécution, $ sans tarif en —', () => {
    const skills = [
      skill({ name: 'tdd', user: 1, agent: 0, read: 0, tokens: 52_000, estimated: true, execCount: 2, execMs: 90_000, execFamilies: ['test'], perExecMin: 34_667 }),
      skill({ name: 'brainstorming', user: 1, agent: 0, read: 0, tokens: 1000, usd: { value: null, estimated: true }, execCount: 3, execMs: 30_000, execFamilies: ['build', 'script'], perExecMin: 2000 })
    ]
    const t = flat(summaryLines(detail({ skills }), NOW, 120))
    expect(t.find((l) => l.startsWith('tdd'))).toMatch(/≈52\.0k\s+0\.00\s+tests ×2  1m 30s\s+35k$/)
    expect(t.find((l) => l.startsWith('brainstorming'))).toMatch(/1\.0k\s+—\s+exéc\. ×3  30s\s+2\.0k$/)
    // total partiel (sessions sans tarif) : marqué *
    const part = flat(summaryLines(detail({ skills: [skill({ name: 'x', user: 1, agent: 0, read: 0, tokens: 10, usd: { value: 3.1, estimated: true }, usdMissing: 1 })] }), NOW, 120))
    expect(part.find((l) => l.startsWith('x '))).toMatch(/10\s+3\.10\*\s+—/)
  })

  it('tableau SKILLS : le nom prend toute la largeur restante (28 au moins), jamais plus large que le terminal', () => {
    const long = 'superpowers:a-very-long-skill-name-that-goes-on-and-on-xyz12'
    expect(long).toHaveLength(60)
    const skills = [skill({ name: long, user: 1, agent: 0, read: 0, tokens: 1000, execCount: 1, execMs: 60_000, execFamilies: ['test'], perExecMin: 1000 })]
    const wide = flat(summaryLines(detail({ skills }), NOW, 160))
    const row160 = wide.find((l) => l.startsWith('superpowers:'))!
    expect(row160).toContain(long)
    expect([...row160].length).toBeLessThanOrEqual(160)
    const head160 = wide.find((l) => l.startsWith('SKILL '))!
    expect(head160.indexOf(' E ')).toBeGreaterThanOrEqual(60)
    for (const l of wide) expect([...l].length).toBeLessThanOrEqual(160)

    const narrow = flat(summaryLines(detail({ skills }), NOW, 80))
    const row80 = narrow.find((l) => l.startsWith('superpowers:'))!
    expect(row80.startsWith(long.slice(0, 27) + '…')).toBe(true)
    for (const l of narrow) expect([...l].length).toBeLessThanOrEqual(80)
  })

  it('résumé : (aucun) sans skill, aucun événement', () => {
    const t = flat(summaryLines(detail({ skills: [], events: [] }), NOW))
    expect(t[t.findIndex((l) => l === 'SKILLS') + 1]).toBe('(aucun)')
    expect(t[t.length - 1]).toBe('Aucun événement.')
  })

  it('outils : échecs en pourcentage et sous-clés', () => {
    const lines = toolsLines(detail(), NOW)
    const t = flat(lines)
    const bash = t.find((l) => l.includes('bash'))!
    expect(bash).toContain('20%')
    expect(bash).toContain('●1')
    expect(bash).toContain('5s')
    expect(t.join('\n')).toContain('pnpm test ×6')
    expect(t.join('\n')).not.toContain('pwd ×1')
    for (const s of ['MODÈLES', 'gpt-5', '100%', 'TOKENS', 'cache 75%', 'CONTEXTE', 'OPÉRATIONS', '+120', 'FICHIERS ÉDITÉS', 'src/app.ts'])
      expect(t.join('\n')).toContain(s)
  })

  it('journal : le plus récent en premier, échec en rouge', () => {
    const lines = logLines(detail({ events: [ev('COMMAND ls', false, NOW - 2000), ev('FAIL bash pnpm test', true, NOW - 1000)] }))
    const t = flat(lines)
    expect(t[0]).toContain('FAIL bash pnpm test')
    expect(t[1]).toContain('COMMAND ls')
    expect(lines[0].some((s) => s.color === C.alert && s.text.includes('FAIL'))).toBe(true)
    expect(lines[1].some((s) => s.color === C.alert)).toBe(false)
  })
})

const LONG = 'mcp-server-with-a-very-long-name::tool_name_that_is_long_too' // 60 caractères

describe('pleine largeur', () => {
  it('OUTILS : le nom prend la largeur restante, coupé avec … sinon, aucune ligne trop large', () => {
    const vm = detail({ tools: [tool({ group: LONG })], models: [model({ model: 'claude-opus-5-5-a-very-long-model-id-for-tests' })], files: [{ path: 'C:/very/long/path/to/some/deep/folder/file-name.ts', edits: 3 }] })
    expect(toolsLines(vm, NOW, 160).map(text).join('\n')).toContain(LONG)
    const at80 = toolsLines(vm, NOW, 80)
    expect(at80.map(text).find((l) => l.includes('mcp-server'))).toMatch(/…/)
    for (const w of [80, 120, 200]) for (const l of toolsLines(vm, NOW, w)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
    const file = toolsLines(vm, NOW, 40).map(text).find((l) => l.includes('file-name.ts'))!
    expect(file).toMatch(/^\s+3 {2}….*file-name\.ts$/)
  })

  it('OUTILS : les colonnes chiffrées restent alignées sur l’en-tête quand le nom s’élargit', () => {
    const vm = detail({ tools: [tool({ group: 'bash', count: 10 })] })
    for (const w of [80, 140]) {
      const t = toolsLines(vm, NOW, w).map(text)
      const head = t[0]
      expect(t.find((l) => l.includes('bash'))!.indexOf('10') + 2).toBe(head.indexOf('APPELS') + 'APPELS'.length)
    }
  })

  it('OUTILS : la ligne des sous-éléments est coupée à la largeur', () => {
    const subs = new Map([['x'.repeat(100), 4]])
    const vm = detail({ tools: [tool({ category: 'command', group: 'bash', subs })] })
    const l = toolsLines(vm, NOW, 60).map(text).find((x) => x.includes('xxx'))!
    expect([...l].length).toBe(60)
    expect(l.endsWith('…')).toBe(true)
  })

  it('journal : texte jusqu’au bord, coupé avec …', () => {
    const long = 'COMMAND ' + 'x'.repeat(150)
    const vm = detail({ events: [ev(long)] })
    const [l100] = logLines(vm, 100)
    expect(lineWidth(l100)).toBe(100)
    expect(text(l100).endsWith('…')).toBe(true)
    expect(text(logLines(vm, 200)[0])).toContain(long)
  })

  it('EN EXÉCUTION : le libellé est coupé, la durée reste visible', () => {
    const vm = detail({ running: [{ id: 'c1', kind: 'command', category: 'command', label: 'pnpm ' + 'z'.repeat(150), since: NOW - 5_000 }] })
    const t = flat(summaryLines(vm, NOW, 100))
    const l = t.find((x) => x.includes('zzz'))!
    expect([...l].length).toBe(100)
    expect(l).toMatch(/…  5s$/)
  })

  it('journal : une commande par ligne ; le journal récent reste à 10 lignes', () => {
    const e = ev('COMMAND a && b')
    const many = { ...e, text: { ...e.text, lines: ['COMMAND a', '        && b', '        && c'] } }
    const t = flat(logLines(detail({ events: [many] }), 100))
    expect(t).toHaveLength(3)
    expect(t[1]).toBe(' '.repeat(t[0].indexOf('a', t[0].indexOf('COMMAND'))) + '&& b')
    const s = flat(summaryLines(detail({ events: Array(6).fill(many) }), NOW, 100))
    const recent = s.slice(s.findIndex((l) => l.startsWith('JOURNAL RÉCENT')) + 1)
    expect(recent).toHaveLength(10)
    expect(recent[9]).toContain('… +2 lignes')
  })

  it('le journal récent du résumé suit la largeur', () => {
    const vm = detail({ events: [ev('COMMAND ' + 'x'.repeat(150))] })
    for (const l of summaryLines(vm, NOW, 120)) expect(lineWidth(l)).toBeLessThanOrEqual(120)
    expect(flat(summaryLines(vm, NOW, 200)).join('\n')).toContain('x'.repeat(150))
  })
})

describe('surcouches', () => {
  it('notifications : la plus récente en premier, acquittée marquée', () => {
    const t = flat(notificationLines([
      { id: 1, ts: NOW - 60_000, text: 'Nouvelle session · web-ui', severity: 'info', popup: false, acked: true },
      { id: 2, ts: NOW, text: 'api-server · attend une permission', severity: 'critical', popup: true, acked: false }
    ], NOW))
    const i1 = t.findIndex((l) => l.includes('attend une permission'))
    const i2 = t.findIndex((l) => l.includes('Nouvelle session'))
    expect(i1).toBeGreaterThan(-1)
    expect(i1).toBeLessThan(i2)
    expect(t[i2]).toContain('✓')
    expect(t[i1]).not.toContain('✓')
  })

  it('aide : le tableau des touches', () => {
    const text = flat(helpLines()).join('\n')
    for (const s of ['AIDE', 'Tab', 'acquitter', 'quitter']) expect(text).toContain(s)
  })
})

describe('graphique du détail', () => {
  it('hauteur du graphique du détail selon le terminal', () => {
    expect([detailChartRows('auto', 24), detailChartRows('auto', 40), detailChartRows('auto', 100), detailChartRows(6, 24)]).toEqual([4, 8, 10, 6])
    const t = summaryLines(detail(), NOW, 100, 8).map((l) => l.map((s) => s.text).join(''))
    expect(graphRows(t)).toBe(8)
  })
  it('4 lignes par défaut', () => {
    expect(graphRows(flat(summaryLines(detail(), NOW, 100)))).toBe(4)
  })

  type ToolEvent = Extract<NeuralEvent, { kind: 'tool' }>
  const toolEvent = (over: Partial<ToolEvent>): EventLine => ({
    ts: NOW - 1000, sessionId: 'web', text: { icon: '◉', tone: 'read', text: 'READ a.ts', error: false },
    event: { kind: 'tool', sessionId: 'web', ts: NOW - 1000, phase: 'start', callId: 'c1', tool: 'view', category: 'read', group: 'view', label: 'a.ts', ...over }
  })
  it('FICHIERS, journal et éléments en cours portent le lien ; sans chemin, pas de lien', () => {
    const vm = detail({ files: [{ path: 'C:\\r\\src\\a.ts', edits: 2, link: 'vscode://file/C:/r/src/a.ts' }], events: [toolEvent({ path: 'C:\\r\\a.ts', line: 12 }), toolEvent({})] })
    expect(toolsLines(vm, NOW, 100).flat().find((s) => s.text.includes('a.ts'))?.link).toBe('vscode://file/C:/r/src/a.ts')
    const log = logLines(vm, 100)
    expect(log.flat().filter((s) => s.link).map((s) => s.link)).toEqual(['vscode://file/C:/r/a.ts:12'])
  })
  it('EN EXÉCUTION : le libellé d’un outil qui a un chemin est un lien, l’icône non', () => {
    const vm = detail({ running: [{ id: 't1', kind: 'tool', category: 'read', label: 'a.ts', since: NOW - 5_000, path: '/r/a.ts', line: 7 }, { id: 'c1', kind: 'command', category: 'command', label: 'pnpm test', since: NOW - 5_000 }] })
    const linked = summaryLines(vm, NOW, 100).flat().filter((s) => s.link)
    expect(linked.map((s) => [s.text, s.link])).toEqual([['a.ts', 'vscode://file/r/a.ts:7']])
    expect(flat(summaryLines(vm, NOW, 100)).join('\n')).toContain('⚙ a.ts')
  })
  it('filtre actif : en-tête du journal, rappel dans JOURNAL RÉCENT, journal vide expliqué', () => {
    const f = { shown: 7, total: 10 }
    const vm = detail({ events: [ev('COMMAND ls')], logFilter: f })
    expect(text(logLines(vm, 80)[0])).toBe('filtre : 7/10 types affichés  [f] modifier')
    expect(text(logLines(vm, 80, false)[0])).toContain('COMMAND ls')
    expect(flat(logLines(detail({ events: [], logFilter: f }), 80, false))).toEqual(['Aucun événement affiché (filtre).'])
    expect(flat(logLines(detail({ events: [] }), 80))).toEqual(['Aucun événement.'])
    expect(text(logLines(detail({ events: [ev('COMMAND ls')] }), 80)[0])).toContain('COMMAND ls')
    const t = flat(summaryLines(vm, NOW))
    const j = t.findIndex((l) => l.startsWith('JOURNAL RÉCENT'))
    expect(t[j]).toContain('Tab → Journal complet · filtre 7/10')
    expect(t[j + 1]).toContain('COMMAND ls')
  })
})
