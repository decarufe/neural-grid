import { describe, expect, it } from 'vitest'
import type { EventLine } from '../../tui/feed'
import { detailHeader, logLines, summaryLines, toolsLines } from '../../tui/ui/detail-lines'
import { helpLines, notificationLines } from '../../tui/ui/overlay-lines'
import { C } from '../../tui/ui/lines'
import { detail, flat, NOW, row } from './fixtures'

describe('détail d’une session', () => {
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
    expect(t[sk + 1]).toMatch(/EXPL\.\s+IMPL\.\s+LU\s+DERNIER/)
    expect(t[sk + 2]).toMatch(/^tdd\s+1\s+2\s+3\s+30s$/)
    const j = t.findIndex((l) => l.startsWith('JOURNAL RÉCENT'))
    expect(t[j]).toContain('Tab → Journal complet')
    expect(t[j + 1]).toContain('COMMAND étape-19')
    expect(t[j + 2]).toContain('COMMAND étape-18')
    expect(t.slice(j + 1)).toHaveLength(10)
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
    const ev = (ts: number, text: string, error = false): EventLine => ({ ts, sessionId: 'web', text: { icon: '❯', tone: 'command', text, error } })
    const lines = logLines(detail({ events: [ev(NOW - 2000, 'COMMAND ls'), ev(NOW - 1000, 'FAIL bash pnpm test', true)] }))
    const t = flat(lines)
    expect(t[0]).toContain('FAIL bash pnpm test')
    expect(t[1]).toContain('COMMAND ls')
    expect(lines[0].some((s) => s.color === C.alert && s.text.includes('FAIL'))).toBe(true)
    expect(lines[1].some((s) => s.color === C.alert)).toBe(false)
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
