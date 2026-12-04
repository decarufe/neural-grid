import { describe, expect, it } from 'vitest'
import type { GanttSpan } from '../../src/derive'
import type { TimeKind } from '../../shared/types'
import { ganttGraph, TIME_COLOR } from '../../tui/ui/gantt'
import { C, lineWidth, type Line } from '../../tui/ui/lines'
import { NOW, text } from './fixtures'

/** Span de `startAgo` à `endAgo` ms avant `NOW`. */
const sp = (kind: TimeKind, startAgo: number, endAgo: number, label = '', extra: Partial<GanttSpan> = {}): GanttSpan =>
  ({ kind, start: NOW - startAgo, end: NOW - endAgo, open: false, label, agent: false, ...extra })

/** Segment qui contient `s`. */
const segOf = (l: Line, s: string) => l.find((x) => x.text.includes(s))

describe('ganttGraph', () => {
  it('renvoie exactement rows lignes, jamais plus larges que width', () => {
    const long = 'pnpm exec ' + 'x'.repeat(190)
    const spans = [
      sp('io', 590_000, 500_000),
      sp('think', 500_000, 400_000),
      sp('command', 400_000, 100_000, long),
      sp('tool', 300_000, 250_000, 'Read a.ts', { agent: true, session: 'api-server' }),
      sp('tool', 280_000, 200_000, 'Grep foo'),
      sp('io', 30_000, 0, '', { open: true })
    ]
    for (const layout of ['activities', 'lanes'] as const)
      for (const width of [80, 30])
        for (let rows = 1; rows <= 12; rows++)
          for (const s of [spans, []]) {
            for (const opts of [{}, { windowMs: 3_600_000, marks: 10 }, { windowMs: 60_000, marks: 4 }]) {
              const lines = ganttGraph(s, NOW, width, rows, layout, opts)
              expect(lines).toHaveLength(rows)
              for (const l of lines) expect(lineWidth(l)).toBeLessThanOrEqual(width)
            }
          }
    // terminal étroit : le libellé de 200 caractères est tronqué avec « … »
    const narrow = ganttGraph(spans, NOW, 30, 7, 'activities').map(text)
    expect(narrow.find((l) => l.includes('pnpm exec'))).toContain('…')
  })

  it('activities : libellés dans les barres, couleur de fond de la catégorie', () => {
    const lines = ganttGraph([sp('think', 300_000, 240_000), sp('command', 240_000, 0, 'pnpm test')], NOW, 80, 3, 'activities')
    expect(text(lines[0])).toContain('Réflexion 1m 00s')
    expect(text(lines[1])).toContain('pnpm test 4m 00s')
    expect(segOf(lines[1], 'pnpm')!.bg).toBe(TIME_COLOR.command)
    expect(segOf(lines[1], 'pnpm')!.color).toBe('#0a0f14')
    expect(text(lines[0]).startsWith('   -5m ┤')).toBe(true)
    expect(text(lines[1]).startsWith('   -4m ┤')).toBe(true)
    expect(text(lines[2])).toContain('TEMPS PAR ACTIVITÉ · 10 MIN')
    expect(text(lines[2]).startsWith(' '.repeat(8) + '-10m')).toBe(true)
  })

  it("activities : fenêtre fixe, l'axe ne se resserre plus", () => {
    const lines = ganttGraph([sp('command', 6_000, 0, 'pnpm test')], NOW, 80, 2, 'activities', { windowMs: 300_000 })
    expect(text(lines[1]).startsWith(' '.repeat(8) + '-5m')).toBe(true)
    expect(text(lines[1])).toContain('TEMPS PAR ACTIVITÉ · 5 MIN')
    const bar = text(lines[0]).slice(8)
    expect(bar.trimEnd().endsWith('pnpm test 6s')).toBe(true)
    // barre de 6 s sur 5 min : les dernières colonnes seulement
    const bg = lines[0].filter((x) => x.bg === TIME_COLOR.command).map((x) => x.text).join('')
    expect(bg.length).toBeLessThanOrEqual(2)
  })

  it('span commencé avant la fenêtre : coupé à gauche, durée complète', () => {
    const lines = ganttGraph([sp('think', 400_000, 200_000)], NOW, 80, 2, 'activities', { windowMs: 300_000 })
    expect(text(lines[0]).startsWith('   -6m ┤')).toBe(true)
    expect(text(lines[0])).toContain('Réflexion 3m 20s')
    expect(lines[0][1].bg).toBe(TIME_COLOR.think)
    expect(lines[0][1].text.startsWith('Réflexion')).toBe(true)
  })

  it('sans activité : « aucune activité sur 1 min »', () => {
    const lines = ganttGraph([], NOW, 80, 3, 'activities', { windowMs: 60_000 })
    expect(text(lines[0])).toContain('aucune activité sur 1 min')
    expect(text(lines[2])).toContain('-1m')
  })

  it('lanes : axe -15m et titre · 15 MIN', () => {
    const lines = ganttGraph([], NOW, 80, 5, 'lanes', { windowMs: 900_000 })
    expect(text(lines[4]).startsWith(' '.repeat(12) + '-15m')).toBe(true)
    expect(text(lines[4])).toContain('TEMPS PAR ACTIVITÉ · 15 MIN')
  })

  it("repères : ┊ dans les cases vides seulement, ┴ sur l'axe", () => {
    const lines = ganttGraph([], NOW, 80, 4, 'activities', { windowMs: 300_000, marks: 3 })
    for (const i of [1, 2]) {
      const t = [...text(lines[i])]
      for (const x of [18, 36, 54]) expect(t[8 + x]).toBe('┊')
      expect(t.filter((c) => c === '┊')).toHaveLength(3)
      expect(segOf(lines[i], '┊')!.color).toBe(C.label)
    }
    const axisLine = [...text(lines[3])]
    expect(axisLine[8 + 18]).toBe('┴')
    expect(axisLine[8 + 54]).toBe('┴')
    expect(text(lines[3])).toContain('TEMPS PAR ACTIVITÉ · 5 MIN')
    expect(text(lines[3]).startsWith(' '.repeat(8) + '-5m')).toBe(true)
    // lignes de couloirs et bande : mêmes repères
    const lanes = ganttGraph([], NOW, 84, 5, 'lanes', { windowMs: 300_000, marks: 3 })
    expect([...text(lanes[0])][12 + 18]).toBe('┊')
    const [band] = ganttGraph([], NOW, 80, 1, 'activities', { windowMs: 300_000, marks: 3 })
    expect([...text(band)][8 + 36]).toBe('┊')
  })

  it('un repère ne recouvre jamais une barre ni un libellé', () => {
    const lines = ganttGraph([sp('command', 300_000, 0, 'pnpm test')], NOW, 80, 2, 'activities', { windowMs: 300_000, marks: 4 })
    expect(text(lines[0])).not.toContain('┊')
    expect(text(lines[0])).toContain('pnpm test 5m 00s')
    const lanes = ganttGraph([sp('think', 300_000, 0)], NOW, 80, 5, 'lanes', { windowMs: 300_000, marks: 4 })
    expect(text(lanes[1])).not.toContain('┊')
    expect(text(lanes[0])).toContain('┊')
  })

  it('activities : un libellé plus long que sa barre déborde en couleur sans fond', () => {
    const lines = ganttGraph([sp('tool', 600_000, 540_000, 'Read src/un/chemin/assez/long.ts')], NOW, 80, 2, 'activities')
    const l = lines[0]
    expect(text(l)).toContain('Read src/un/chemin/assez/long.ts 1m 00s')
    expect(l[1].bg).toBe(TIME_COLOR.tool)
    const out = segOf(l, '1m')!
    expect(out.color).toBe(TIME_COLOR.tool)
    expect(out.bg).toBeUndefined()
  })

  it('activities : une activité au bord droit garde son libellé entier, aligné à droite', () => {
    const lines = ganttGraph([sp('think', 60_000, 50_000), sp('tool', 300, 0, 'Read a.ts')], NOW, 80, 3, 'activities')
    expect(text(lines[1]).trimEnd().endsWith('Read a.ts 0s')).toBe(true)
    expect(text(lines[1])).toHaveLength(80)
  })

  it('activities : un span ouvert finit par ▸ ; agent → ↳ ; session → préfixe « nom · »', () => {
    const lines = ganttGraph(
      [sp('command', 5_000, 0, 'pnpm build', { open: true, agent: true, session: 'api' }), sp('think', 4_000, 1_000, '', { session: 'web' })],
      NOW, 80, 3, 'activities'
    )
    expect(text(lines[0])).toContain('api · ↳ pnpm build 5s ▸')
    expect(text(lines[1])).toContain('web · Réflexion 3s')
    expect(text(lines[1])).not.toContain('▸')
    expect(text(lines[1])).not.toContain('↳')
  })

  it('activities : sans activité, « aucune activité sur 10 min »', () => {
    const lines = ganttGraph([], NOW, 80, 4, 'activities')
    expect(lines).toHaveLength(4)
    expect(text(lines[0])).toContain('aucune activité sur 10 min')
    expect(segOf(lines[0], 'aucune')!.color).toBe(C.label)
    expect(text(lines[1])).toBe(' '.repeat(7) + '│')
    expect(text(lines[3])).toContain('TEMPS PAR ACTIVITÉ')
  })

  it('activities : moins de spans que de lignes → spans en bas, le plus récent en dernier', () => {
    const lines = ganttGraph([sp('command', 6_000, 0, 'pnpm test'), sp('think', 10_000, 6_000)], NOW, 80, 5, 'activities')
    expect(text(lines[0])).toBe(' '.repeat(7) + '│')
    expect(text(lines[1])).toBe(' '.repeat(7) + '│')
    expect(text(lines[2])).toContain('Réflexion')
    expect(text(lines[3])).toContain('pnpm test')
  })

  it('activities : gouttière courte au-delà de 6 caractères, jamais de « … »', () => {
    const lines = ganttGraph([sp('think', 185_000, 180_000), sp('tool', 30_000, 0, 'Read a.ts')], NOW, 80, 3, 'activities')
    expect(text(lines[0]).startsWith('   -3m ┤')).toBe(true)
    expect(text(lines[1]).startsWith('  -30s ┤')).toBe(true)
  })

  it("lanes : quatre couloirs nommés dans l'ordre, axe -10m", () => {
    const lines = ganttGraph([sp('io', 30_000, 0)], NOW, 80, 5, 'lanes')
    expect(lines).toHaveLength(5)
    expect(text(lines[0]).startsWith('Envoi/réc. │')).toBe(true)
    expect(text(lines[1]).startsWith('Réflexion  │')).toBe(true)
    expect(text(lines[2]).startsWith('Commandes  │')).toBe(true)
    expect(text(lines[3]).startsWith('Outils     │')).toBe(true)
    expect(text(lines[4]).startsWith(' '.repeat(12) + '-10m')).toBe(true)
    expect(text(lines[4])).toContain('TEMPS PAR ACTIVITÉ · 10 MIN')
  })

  it('lanes : le nom est sur la ligne du milieu du couloir, le reste aux premiers couloirs', () => {
    const lines = ganttGraph([], NOW, 80, 11, 'lanes').map(text)
    // 10 lignes de barres : 3, 3, 2, 2
    expect(lines[1].startsWith('Envoi/réc.')).toBe(true)
    expect(lines[4].startsWith('Réflexion')).toBe(true)
    expect(lines[6].startsWith('Commandes')).toBe(true)
    expect(lines[8].startsWith('Outils')).toBe(true)
    for (const i of [0, 2, 3, 5, 7, 9]) expect(lines[i].startsWith(' '.repeat(11) + '│')).toBe(true)
  })

  it('lanes : une commande de 2 min affiche son libellé sur fond ambre ; deux outils parallèles forment un seul segment', () => {
    const lines = ganttGraph(
      [
        sp('command', 180_000, 60_000, 'pnpm test'),
        sp('tool', 300_000, 200_000, 'Read a.ts'),
        sp('tool', 280_000, 150_000, 'Grep foo'),
        sp('think', 590_000, 560_000),
        sp('think', 500_000, 490_000)
      ],
      NOW, 80, 5, 'lanes'
    )
    const cmd = segOf(lines[2], 'pnpm test')!
    expect(cmd.bg).toBe(TIME_COLOR.command)
    expect(cmd.bg).toBe('#ffb300')
    const tools = lines[3].filter((s) => s.bg === TIME_COLOR.tool)
    expect(tools).toHaveLength(1)
    expect(tools[0].text).toContain('Grep foo')
    expect(text(lines[3])).not.toContain('Read a.ts')
    // réflexion : deux segments séparés, durée cumulée de chacun
    expect(text(lines[1])).toContain('30s')
    expect(text(lines[1])).toContain('█')
  })

  it('lanes : deux spans think parallèles de 5 min sur le même segment affichent 5m 00s (union), pas 10m 00s', () => {
    const lines = ganttGraph([sp('think', 400_000, 100_000), sp('think', 400_000, 100_000)], NOW, 80, 5, 'lanes')
    expect(text(lines[1])).toContain('5m 00s')
    expect(text(lines[1])).not.toContain('10m')
  })

  it('lanes avec moins de 4 lignes de barres = rendu activities', () => {
    const spans = [sp('think', 10_000, 6_000), sp('command', 6_000, 0, 'pnpm test')]
    expect(ganttGraph(spans, NOW, 80, 4, 'lanes')).toEqual(ganttGraph(spans, NOW, 80, 4, 'activities'))
  })

  it('rows = 1 : bande « TEMPS » colorée par la catégorie dominante', () => {
    for (const layout of ['activities', 'lanes'] as const) {
      const [l, ...rest] = ganttGraph([sp('think', 600_000, 300_000), sp('command', 300_000, 0, 'x')], NOW, 80, 1, layout)
      expect(rest).toHaveLength(0)
      expect(text(l)).toBe('TEMPS   ' + '█'.repeat(72))
      expect(l[1]).toEqual({ text: '█'.repeat(36), color: TIME_COLOR.think })
      expect(l[2]).toEqual({ text: '█'.repeat(36), color: TIME_COLOR.command })
    }
    // égalité : command > tool > think > io ; colonne vide = espace
    const [tie] = ganttGraph([sp('io', 300_000, 0), sp('tool', 300_000, 0), sp('think', 300_000, 0)], NOW, 80, 1, 'activities')
    expect(text(tie)).toBe('TEMPS   ' + ' '.repeat(36) + '█'.repeat(36))
    expect(tie.at(-1)!.color).toBe(TIME_COLOR.tool)
  })
})
