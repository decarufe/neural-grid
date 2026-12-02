import { describe, expect, it } from 'vitest'
import type { NeuralEvent, ProgressInfo, SessionInfo } from '../../shared/types'
import { Store } from '../../src/state'
import type { WaitReason } from '../../src/alerts'
import type { EventLine, FeedSnapshot } from '../../tui/feed'
import { detailVM, overviewVM } from '../../tui/view-model'

const NOW = 1_700_000_000_000
const info = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity: NOW - 1000, active: true, dormant: false, demo: false, ...over })
const progress = (id: string, over: Partial<ProgressInfo> = {}): ProgressInfo => ({ sessionId: id, items: [], done: 0, total: 0, ratio: 0, etaMs: null, rough: false, state: 'working', ...over })

function snap(store: Store, waiting = new Map<string, WaitReason>(), lines: EventLine[] = []): FeedSnapshot {
  return {
    mode: 'live',
    store,
    alerts: [...waiting].map(([sessionId, reason]) => ({ key: sessionId, sessionId, reason, since: NOW - 42_000, acked: false })),
    waiting,
    notices: [],
    unacked: 0,
    source: { home: '/h', retentionMin: 60 },
    events: (id, limit) => {
      const l = id ? lines.filter((x) => x.sessionId === id) : lines
      return limit != null ? l.slice(-limit) : l
    }
  }
}

describe('overviewVM', () => {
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
    expect(vm.source).toEqual({ home: '/h', retentionMin: 60 })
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
    expect(vm.events).toHaveLength(200)
    expect(vm.row.id).toBe('a')
  })
})
