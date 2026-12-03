import { describe, expect, it } from 'vitest'
import { subagentsHtml } from '../src/hud/subagents'
import type { SubagentRow } from '../src/derive'

const NOW = 1_000_000_000
const agent = (over: Partial<SubagentRow> = {}): SubagentRow =>
  ({ id: 'a1', name: 'explore', model: 'm', running: true, durationMs: 134_000, calls: 38, tokens: 1_200_000, current: null, ...over })

describe('liste des sous-agents du dashboard', () => {
  it('subagentsHtml : colonnes, échappement, vide sans sous-agent', () => {
    const html = subagentsHtml({ rows: [{ id: 'a1', name: '<b>x</b>', model: 'm', running: true, durationMs: 134_000, calls: 38, tokens: 1_200_000, current: null }], hiddenDone: 2 }, NOW)
    expect(html).toContain('SOUS-AGENTS · 1'); expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain('en cours 2m 14s'); expect(html).toContain('38 appels'); expect(html).toContain('1.2M tokens'); expect(html).toContain('+2 terminés')
    expect(subagentsHtml({ rows: [], hiddenDone: 0 }, NOW)).toBe('')
  })

  it('classe run ou done selon l’état, « terminé » pour un sous-agent fini, pas de reste sans terminé caché', () => {
    const html = subagentsHtml({ rows: [agent(), agent({ id: 'a2', running: false, durationMs: 302_000 })], hiddenDone: 0 }, NOW)
    expect(html).toMatch(/class="sa run"/); expect(html).toMatch(/class="sa done"/)
    expect(html).toContain('terminé 5m 02s'); expect(html).not.toContain('terminés')
  })

  it('élément en cours : icône et libellé échappés, cliquable (data-path, data-line échappés) s’il a un chemin', () => {
    const cur = { id: 'c1', kind: 'tool' as const, category: 'edit' as const, label: 'a<b>.ts', since: NOW - 5000, agentId: 'a1', path: 'C:/p/"x"/a.ts', line: 7 }
    const html = subagentsHtml({ rows: [agent({ current: cur })], hiddenDone: 0 }, NOW)
    expect(html).toContain('⚙ a&lt;b&gt;.ts')
    expect(html).toContain('data-path="C:/p/&quot;x&quot;/a.ts"'); expect(html).toContain('data-line="7"')
    const sans = subagentsHtml({ rows: [agent({ current: { ...cur, path: undefined, line: undefined } })], hiddenDone: 0 }, NOW)
    expect(sans).toContain('⚙ a&lt;b&gt;.ts'); expect(sans).not.toContain('data-path')
  })
})
