import { describe, expect, it } from 'vitest'
import type { NeuralEvent, ProgressInfo, SessionInfo } from '../../shared/types'
import { sourceOf } from '../../shared/types'
import { Store } from '../../src/state'
import type { WaitReason } from '../../src/alerts'
import { DEFAULT_PRICING, type Pricing } from '../../shared/pricing'
import type { EventLine, FeedSnapshot } from '../../tui/feed'
import { sanitizeSettings } from '../../src/settings'
import { detailVM, eventLink, overviewVM } from '../../tui/view-model'

const NOW = 1_700_000_000_000
const info = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity: NOW - 1000, active: true, dormant: false, demo: false, source: sourceOf(id), ...over })
const progress = (id: string, over: Partial<ProgressInfo> = {}): ProgressInfo => ({ sessionId: id, items: [], done: 0, total: 0, ratio: 0, etaMs: null, rough: false, state: 'working', ...over })

function snap(store: Store, waiting = new Map<string, WaitReason>(), lines: EventLine[] = [], eventSeq = lines.length, pricing: Pricing = DEFAULT_PRICING, settings = sanitizeSettings(null)): FeedSnapshot {
  return {
    mode: 'live',
    settings,
    forced: {},
    configFile: '/c/config.json',
    pricing,
    claudeMode: 'unknown',
    claude: null,
    eventSeq,
    store,
    alerts: [...waiting].map(([sessionId, reason]) => ({ key: sessionId, sessionId, reason, since: NOW - 42_000, acked: false })),
    waiting,
    notices: [],
    unacked: 0,
    source: { home: '/h', retentionMin: 60, claudeRoot: null },
    events: (id, limit) => {
      const l = id ? lines.filter((x) => x.sessionId === id) : lines
      return limit != null ? l.slice(-limit) : l
    }
  }
}

describe('overviewVM', () => {
  it('transmet la vue d’utilisation Claude du Feed (jauge)', () => {
    const view = { mode: 'subscription' as const, five: { pct: 58, resetsAt: null }, seven: null, extra: null, fetchedAt: NOW, source: 'cache' as const }
    expect(overviewVM({ ...snap(new Store()), claudeMode: 'subscription', claude: view }, NOW).claude).toEqual(view)
    expect(overviewVM(snap(new Store()), NOW).claude).toBeNull()
  })

  it('hasProgress : vrai seulement si un plan ou une estimation existe', () => {
    const st = new Store()
    st.setInfos([info('a'), info('b')])
    st.get('a').progress = progress('a', { ratio: 0.5 })
    const vm = overviewVM(snap(st), NOW)
    expect(Object.fromEntries(vm.rows.map((r) => [r.id, r.hasProgress]))).toEqual({ a: true, b: false })
  })

  it('chaque ligne porte la source déduite de l’identifiant', () => {
    const st = new Store()
    st.setInfos([info('cc:abc'), info('vsc:1'), info('plain')])
    const vm = overviewVM(snap(st), NOW)
    expect(Object.fromEntries(vm.rows.map((r) => [r.id, r.source]))).toEqual({ 'cc:abc': 'claude', 'vsc:1': 'vscode', plain: 'copilot' })
  })

  it('tri : alerte, en cours, attente, terminée, dormante', () => {
    const st = new Store()
    st.setInfos([info('dorm', { dormant: true, lastActivity: NOW }), info('done'), info('wait'), info('work'), info('perm', { lastActivity: NOW - 99_000 })])
    st.get('done').progress = progress('done', { state: 'done' })
    st.get('wait').progress = progress('wait', { state: 'waiting' })
    st.get('work').progress = progress('work', { state: 'working' })
    const vm = overviewVM(snap(st, new Map([['perm', 'permission']])), NOW)
    expect(vm.rows.map((r) => r.status)).toEqual(['permission', 'working', 'waiting', 'done', 'dormant'])
    expect(vm.rows.map((r) => r.index)).toEqual([1, 2, 3, 4, 5])
    expect(vm.rows[0].waitSince).toBe(NOW - 42_000)
    expect(vm.totals).toMatchObject({ sessions: 5, working: 1, waiting: 1 })
    expect(vm.alerts[0]).toMatchObject({ sessionId: 'perm', name: 'perm', reason: 'permission' })
    expect(vm.source).toEqual({ home: '/h', retentionMin: 60, claudeRoot: null })
  })

  it('à état égal : activité la plus récente d’abord, puis id', () => {
    const st = new Store()
    st.setInfos([info('b'), info('a'), info('c', { lastActivity: NOW })])
    expect(overviewVM(snap(st), NOW).rows.map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })

  it('activité : todo en cours, sinon plan, sinon phase', () => {
    const st = new Store()
    st.setInfos([info('a')])
    const s = st.get('a')
    s.progress = progress('a', { phase: 'Tests', items: [{ text: 'a', done: true }, { text: 'Écrire le module', done: false }] })
    s.todos = [{ id: '1', title: 'fini', status: 'done' }, { id: '2', title: 'Migration du schéma', status: 'in_progress' }]
    expect(overviewVM(snap(st), NOW).rows[0].activity).toBe('Migration du schéma')
    s.todos = []
    expect(overviewVM(snap(st), NOW).rows[0].activity).toBe('Écrire le module')
    s.progress = progress('a', { phase: 'Tests' })
    expect(overviewVM(snap(st), NOW).rows[0].activity).toBe('Tests')
    s.progress = null
    expect(overviewVM(snap(st), NOW).rows[0].activity).toBe('')
  })

  it('contexte null quand contextMax est inconnu', () => {
    const st = new Store()
    st.setInfos([info('a'), info('b')])
    st.get('b').contextUsed = 50
    st.get('b').contextMax = 200
    const rows = overviewVM(snap(st), NOW).rows
    expect(rows.find((r) => r.id === 'a')!.context).toBeNull()
    expect(rows.find((r) => r.id === 'b')!.context).toBe(0.25)
  })

  it('compilation et tests : dernière durée, moyenne, échecs', () => {
    const st = new Store()
    const run = (callId: string, phase: 'start' | 'end', ts: number, success?: boolean): NeuralEvent =>
      ({ sessionId: 'a', ts, kind: 'tool', phase, callId, tool: 'bash', category: 'command', group: 'bash', label: 'pnpm build', run: 'build', success })
    for (const e of [run('1', 'start', 0), run('1', 'end', 40_000, true), run('2', 'start', 50_000), run('2', 'end', 70_000, false)]) st.machine.onEvent(e)
    const build = overviewVM(snap(st), NOW).runs.find((r) => r.kind === 'build')!
    expect(build).toMatchObject({ title: 'COMPILATION', lastMs: 20_000, avgMs: 30_000, fails: 1, running: 0 })
    expect(overviewVM(snap(st), NOW).runs.find((r) => r.kind === 'unit')).toMatchObject({ lastMs: null, avgMs: null })
  })
})

describe('detailVM', () => {
  it('null pour une session disparue', () => {
    const st = new Store()
    st.setInfos([info('a')])
    expect(detailVM(snap(st), 'zz', NOW)).toBeNull()
  })

  it('plan avec étape courante, fichiers triés et bornés à 15', () => {
    const st = new Store()
    st.setInfos([info('a')])
    const s = st.get('a')
    for (let i = 0; i < 20; i++) s.files.set(`f${i}.ts`, i === 7 ? 50 : 1)
    s.progress = progress('a', { items: [{ text: 'a', done: true }, { text: 'b', done: false }, { text: 'c', done: false }], etaMs: 60_000 })
    const lines: EventLine[] = Array.from({ length: 250 }, (_, i) => ({ ts: i, sessionId: 'a', text: { icon: '·', tone: 'system', text: 'e' + i, error: false } }))
    const vm = detailVM(snap(st, new Map(), lines), 'a', NOW)!
    expect(vm.files).toHaveLength(15)
    expect(vm.files[0]).toEqual({ path: 'f7.ts', edits: 50 })
    expect(vm.plan.map((p) => p.state)).toEqual(['done', 'cur', 'todo'])
    expect(vm.progress).toMatchObject({ etaMs: 60_000, endTs: NOW + 60_000 })
    expect(vm.events).toHaveLength(250)
    expect(vm.row.id).toBe('a')
  })
})

type UsageEvent = Extract<NeuralEvent, { kind: 'usage' }>
const usage = (id: string, ts: number, over: Partial<UsageEvent> = {}): UsageEvent => ({
  sessionId: id, ts, kind: 'usage', model: 'm', input: 1000, output: 100, cacheRead: 600, cacheWrite: 0, reasoning: 50,
  nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, ...over
})
const line = (sessionId: string, ts: number, text: string): EventLine => ({ ts, sessionId, text: { icon: '·', tone: 'system', text, error: false } })

describe('consommation, journal combiné et skills', () => {
  it('log mélange les sessions avec leur nom et leur couleur, 500 lignes au plus', () => {
    const st = new Store()
    st.setInfos([info('api-server'), info('web-ui')])
    const lines = Array.from({ length: 520 }, (_, i) => line(i % 2 ? 'web-ui' : 'api-server', NOW - 520_000 + i * 1000, 'e' + i))
    lines.push(line('gone-session-123', NOW, 'orpheline'))
    const vm = overviewVM(snap(st, new Map(), lines), NOW)
    expect(vm.log).toHaveLength(500)
    const last = vm.log[vm.log.length - 1]
    expect(last).toMatchObject({ sessionId: 'gone-session-123', name: 'gone-ses' })
    const prev = vm.log[vm.log.length - 2]
    expect(prev).toMatchObject({ sessionId: 'web-ui', name: 'web-ui', color: st.get('web-ui').color, text: { text: 'e519' } })
    expect(new Set(vm.log.map((l) => l.name))).toEqual(new Set(['api-server', 'web-ui', 'gone-ses']))
  })

  it('le journal est borné par display.logKeep, pas par content.logLines', () => {
    const st = new Store()
    st.setInfos([info('a')])
    const lines = Array.from({ length: 150 }, (_, i) => line('a', NOW - 150_000 + i * 1000, 'e' + i))
    const s = snap(st, new Map(), lines, 150, DEFAULT_PRICING, sanitizeSettings({ display: { logKeep: 100 }, content: { logLines: 20 } }))
    expect(overviewVM(s, NOW).log).toHaveLength(100)
    expect(detailVM(s, st.list()[0].id, NOW)!.events).toHaveLength(100)
  })

  it('la hauteur du graphique vient de display.chartRows', () => {
    const st = new Store()
    st.setInfos([info('a')])
    expect(overviewVM(snap(st), NOW).chartRows).toBe('auto')
    expect(overviewVM(snap(st, new Map(), [], 0, DEFAULT_PRICING, sanitizeSettings({ display: { chartRows: 9 } })), NOW).chartRows).toBe(9)
  })

  it('spans et ganttLayout viennent des sessions et de display.ganttLayout', () => {
    const st = new Store()
    st.setInfos([info('a')])
    st.get('a').apply({ sessionId: 'a', ts: NOW - 1000, kind: 'span', activity: 'think', start: NOW - 4000 })
    expect(overviewVM(snap(st), NOW).ganttLayout).toBe('activities')
    const lanes = snap(st, new Map(), [], 0, DEFAULT_PRICING, sanitizeSettings({ display: { ganttLayout: 'lanes' } }))
    expect(overviewVM(lanes, NOW).ganttLayout).toBe('lanes')
    expect(detailVM(lanes, 'a', NOW)!.ganttLayout).toBe('lanes')
    const vm = overviewVM(snap(st), NOW)
    expect(vm.spans).toHaveLength(1)
    expect(vm.spans[0]).toMatchObject({ kind: 'think', start: NOW - 4000, end: NOW - 1000 })
    expect(detailVM(snap(st), 'a', NOW)!.spans).toHaveLength(1)
  })

  it('fenêtre et repères du Gantt viennent des réglages ; un span plus vieux que la fenêtre est écarté', () => {
    const st = new Store()
    st.setInfos([info('a')])
    st.get('a').apply({ sessionId: 'a', ts: NOW - 6 * 60_000, kind: 'span', activity: 'think', start: NOW - 7 * 60_000 })
    const vm = overviewVM(snap(st), NOW)
    expect(vm.ganttWindowMs).toBe(300_000)
    expect(vm.ganttMarks).toBe(4)
    expect(vm.spans).toHaveLength(0)
    const wide = snap(st, new Map(), [], 0, DEFAULT_PRICING, sanitizeSettings({ display: { ganttWindowMin: 10, ganttMarks: 0 } }))
    expect(overviewVM(wide, NOW).spans).toHaveLength(1)
    const d = detailVM(wide, 'a', NOW)!
    expect(d.ganttWindowMs).toBe(600_000)
    expect(d.ganttMarks).toBe(0)
    expect(d.spans).toHaveLength(1)
  })

  it('avec deux sessions, les spans de la vue globale portent la session, ceux du détail non', () => {
    const st = new Store()
    st.setInfos([info('a'), info('b')])
    for (const id of ['a', 'b']) st.get(id).apply({ sessionId: id, ts: NOW - 1000, kind: 'span', activity: 'io', start: NOW - 2000 })
    const vm = overviewVM(snap(st), NOW)
    expect(vm.spans).toHaveLength(2)
    expect(vm.spans.every((x) => typeof x.session === 'string')).toBe(true)
    const d = detailVM(snap(st), 'a', NOW)!
    expect(d.spans).toHaveLength(1)
    expect(d.spans[0].session).toBeUndefined()
  })

  it('le journal de la vue globale garde le numéro de séquence du Feed', () => {
    const st = new Store()
    st.setInfos([info('a')])
    expect(overviewVM(snap(st, new Map(), [line('a', NOW, 'x')], 742), NOW).logSeq).toBe(742)
  })

  it('tokens globaux : totaux, série 10 min, consommation sur la fenêtre et pic', () => {
    const st = new Store()
    st.setInfos([info('a'), info('b')])
    st.get('a').apply(usage('a', NOW - 5_000))
    st.get('b').apply(usage('b', NOW - 65_000, { input: 2000, cacheRead: 0, output: 0, reasoning: 0 }))
    const t = overviewVM(snap(st), NOW).tokens
    expect(t).toMatchObject({ input: 3000, output: 100, cacheRead: 600, reasoning: 50, cachePct: 20 })
    expect(t.series).toHaveLength(61)
    expect(t.last10).toBe(1150 + 2000)
    expect(t.peakPerMin).toBe(2000 * 6)
  })

  it('spark d’une session suit ses usages ; vide pour une session dormante', () => {
    const st = new Store()
    st.setInfos([info('a'), info('z', { dormant: true })])
    st.get('a').apply(usage('a', NOW - 5_000))
    st.get('z').apply(usage('z', NOW - 5_000))
    const rows = overviewVM(snap(st), NOW).rows
    const a = rows.find((r) => r.id === 'a')!
    expect(a.spark).toHaveLength(61)
    expect(a.spark.findIndex((v) => v > 0)).toBe(59)
    expect(rows.find((r) => r.id === 'z')!.spark).toEqual([])
  })

  it('skills : vue globale additionnée, détail de la session seule avec sa série', () => {
    const st = new Store()
    st.setInfos([info('a'), info('b')])
    const a = st.get('a')
    a.apply({ sessionId: 'a', ts: NOW - 3000, kind: 'skill', name: 'tdd', trigger: 'user' })
    a.apply({ sessionId: 'a', ts: NOW - 2000, kind: 'skill', name: 'tdd', trigger: 'agent' })
    a.apply({ sessionId: 'a', ts: NOW - 1000, kind: 'tool', phase: 'start', callId: 'v', tool: 'view', category: 'read', group: 'view', label: 'SKILL.md', skill: 'tdd' })
    a.apply(usage('a', NOW - 5_000))
    st.get('b').apply({ sessionId: 'b', ts: NOW, kind: 'skill', name: 'tdd', trigger: 'user' })
    expect(overviewVM(snap(st), NOW).skills[0]).toMatchObject({ name: 'tdd', user: 2, agent: 1, read: 1, sessions: 2 })
    const d = detailVM(snap(st), 'a', NOW)!
    expect(d.skills).toHaveLength(1)
    expect(d.skills[0]).toMatchObject({ name: 'tdd', user: 1, agent: 1, read: 1, sessions: 1 })
    expect(d.series).toHaveLength(61)
    expect(d.series[59]).toBeGreaterThan(0)
  })
})

describe('unité de consommation', () => {
  const P: Pricing = { ...DEFAULT_PRICING, aiuUsd: 0.01 }
  function mixed(): Store {
    const st = new Store()
    st.setInfos([info('cc:a'), info('cop')])
    // 1M tokens d'entrée hors cache × 4 $ + 100k de sortie × 20 $ = 6 $
    st.get('cc:a').apply(usage('cc:a', NOW - 5_000, { model: 'claude-opus-5-5', input: 1_000_000, cacheRead: 0, output: 100_000, reasoning: 0 }))
    st.get('cop').apply(usage('cop', NOW - 5_000, { model: 'gpt-5', input: 100, cacheRead: 0, output: 10, reasoning: 0, nanoAiu: 2e9 }))
    return st
  }
  const amount = (vm: ReturnType<typeof overviewVM>, id: string) => vm.rows.find((r) => r.id === id)!.amount

  it('overviewVM convertit dans l’unité demandée', () => {
    const st = mixed()
    const aiu = overviewVM(snap(st, new Map(), [], 0, P), NOW)
    expect(aiu.unit).toBe('aiu')
    expect(amount(aiu, 'cop')).toEqual({ value: 2, estimated: false })
    expect(amount(aiu, 'cc:a')).toEqual({ value: expect.closeTo(600, 6), estimated: true })
    expect(aiu.cost.total).toEqual({ value: expect.closeTo(602, 6), estimated: true, excluded: [] })

    const usd = overviewVM(snap(st, new Map(), [], 0, P), NOW, 'usd')
    expect(usd.unit).toBe('usd')
    expect(amount(usd, 'cc:a')).toEqual({ value: expect.closeTo(6, 6), estimated: true })
    expect(amount(usd, 'cop')).toEqual({ value: expect.closeTo(0.02, 9), estimated: true })
    expect(usd.cost.total.value).toBeCloseTo(6.02, 6)

    const tok = overviewVM(snap(st, new Map(), [], 0, P), NOW, 'tokens')
    expect(amount(tok, 'cc:a')).toEqual({ value: 1_100_000, estimated: false })
    expect(tok.cost.total).toEqual({ value: 1_100_110, estimated: false, excluded: [] })
  })

  it('sans prix d’AIU : la session Claude Code vaut — et rend le total incomplet', () => {
    const vm = overviewVM(snap(mixed()), NOW, 'aiu')
    expect(amount(vm, 'cc:a').value).toBeNull()
    expect(vm.cost.total.excluded).toEqual(['cc:a'])
    expect(vm.aiuPriceMissing).toBe(true)
    expect(overviewVM(snap(mixed(), new Map(), [], 0, P), NOW, 'aiu').aiuPriceMissing).toBe(false)
    expect(overviewVM(snap(mixed()), NOW, 'tokens').aiuPriceMissing).toBe(false)
  })

  it('detailVM porte l’unité et le montant de la ligne', () => {
    const d = detailVM(snap(mixed(), new Map(), [], 0, P), 'cc:a', NOW, 'usd')!
    expect(d.unit).toBe('usd')
    expect(d.row.amount.value).toBeCloseTo(6, 6)
    expect(detailVM(snap(mixed(), new Map(), [], 0, P), 'cc:a', NOW)!.unit).toBe('aiu')
  })

  type ToolEvent = Extract<NeuralEvent, { kind: 'tool' }>
  function snapWithToolEvent(over: Partial<ToolEvent>): FeedSnapshot {
    const st = new Store()
    st.setInfos([info('a')])
    const event: ToolEvent = { kind: 'tool', sessionId: 'a', ts: NOW - 1000, phase: 'start', callId: 'c1', tool: 'view', category: 'read', group: 'view', label: 'a.ts', ...over }
    return snap(st, new Map(), [{ ts: NOW - 1000, sessionId: 'a', text: { icon: '◉', tone: 'read', text: 'READ a.ts', error: false }, event }])
  }
  it('journal de la vue globale : lien vers le fichier de l’appel', () => {
    expect(overviewVM(snapWithToolEvent({ path: '/r/a.ts', line: 3 }), NOW).log.at(-1)?.link).toBe('vscode://file/r/a.ts:3')
    expect(overviewVM(snapWithToolEvent({}), NOW).log.at(-1)?.link).toBeUndefined()
  })
  it('eventLink : seulement pour un appel d’outil qui a un chemin absolu', () => {
    expect(eventLink(undefined)).toBeUndefined()
    expect(eventLink({ kind: 'tool', sessionId: 'a', ts: 0, phase: 'end', callId: 'c', tool: 'view', category: 'read', group: 'view', label: 'x', path: 'src/x.ts' })).toBeUndefined()
    expect(eventLink({ kind: 'done', sessionId: 'a', ts: 0, success: true })).toBeUndefined()
  })
  it('fichiers édités du détail : lien pour un chemin absolu seulement', () => {
    const st = new Store()
    st.setInfos([info('a')])
    const id = st.list()[0].id
    const ed = (callId: string, file: string): NeuralEvent => ({ kind: 'tool', sessionId: id, ts: NOW - 1000, phase: 'start', callId, tool: 'edit', category: 'edit', group: 'edit', label: file, files: [file] })
    st.get(id).apply(ed('e1', 'C:\\r\\a.ts'))
    st.get(id).apply(ed('e2', 'rel/b.ts'))
    const files = detailVM(snap(st), id, NOW)!.files
    expect(files.find((f) => f.path === 'C:\\r\\a.ts')?.link).toBe('vscode://file/C:/r/a.ts')
    expect(files.find((f) => f.path === 'rel/b.ts')?.link).toBeUndefined()
  })
})

