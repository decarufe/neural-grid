import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NeuralEvent, SessionInfo } from '../shared/types'
import { normalizeStatus, parseTodoMarkdown, readSessionTodos, todosEventFromRaw, todosFromList } from '../electron/todos'
import { SessionManager, type WatcherSink } from '../electron/watcher'
import { ModelEstimator } from '../electron/estimator'
import { VsChatParser } from '../electron/vscodeChat'
import { SessionState } from '../src/state'
import { fmtPremium } from '../src/hud/charts'

const hasSqlite = typeof (process as any).getBuiltinModule === 'function' && !!(process as any).getBuiltinModule('node:sqlite')

function makeDb(file: string, rows: [string, string, string][]) {
  const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, status TEXT DEFAULT \'pending\')')
  const ins = db.prepare('INSERT INTO todos (id, title, status) VALUES (?, ?, ?)')
  for (const r of rows) ins.run(...r)
  db.close()
}

describe('todos : états et formats', () => {
  it('normalise les états des trois sources', () => {
    expect(['x', 'done', 'completed', 'DONE', '✔'].map(normalizeStatus)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(['in_progress', 'in-progress', 'In Progress', '~'].map(normalizeStatus)).toEqual(Array(4).fill('in_progress'))
    expect(['blocked', 'stopped', 'paused'].map(normalizeStatus)).toEqual(Array(3).fill('blocked'))
    expect([' ', '', 'pending', 'not-started', 'inconnu', undefined].map(normalizeStatus)).toEqual(Array(6).fill('pending'))
  })

  it('parseTodoMarkdown : cases à cocher, états nommés, titres tronqués', () => {
    const md = '- [ ] Lire le code\n- [x] Écrire les tests\n- [in_progress] Corriger **le bug**\n  * [done] Sous-tâche\n- pas une tâche\n- [pending] ' + 'a'.repeat(300)
    const items = parseTodoMarkdown(md)
    expect(items.map((i) => [i.status, i.title.slice(0, 20)])).toEqual([
      ['pending', 'Lire le code'],
      ['done', 'Écrire les tests'],
      ['in_progress', 'Corriger **le bug**'],
      ['done', 'Sous-tâche'],
      ['pending', 'a'.repeat(20)]
    ])
    expect(items[4].title).toHaveLength(120)
    expect(items.map((i) => i.id)).toEqual(['1', '2', '3', '4', '5'])
    expect(parseTodoMarkdown(undefined)).toEqual([])
    expect(parseTodoMarkdown('rien')).toEqual([])
  })

  it('todosFromList : format VS Code, entrées invalides ignorées', () => {
    expect(todosFromList([{ id: 1, title: 'A', status: 'not-started' }, { id: 2, title: 'B', status: 'in-progress' }, { title: '' }, null, 'x', { id: 3, title: 'C', status: 'completed' }])).toEqual([
      { id: '1', title: 'A', status: 'pending' },
      { id: '2', title: 'B', status: 'in_progress' },
      { id: '3', title: 'C', status: 'done' }
    ])
    expect(todosFromList(undefined)).toEqual([])
  })

  it('un appel update_todo du journal CLI produit un événement todos ; rien d’autre', () => {
    const raw = { type: 'tool.execution_start', timestamp: '2026-01-01T00:00:00.000Z', data: { toolName: 'update_todo', arguments: { todos: '- [x] A\n- [ ] B' } } }
    expect(todosEventFromRaw(raw, 's')).toMatchObject({ kind: 'todos', sessionId: 's', ts: Date.parse('2026-01-01T00:00:00.000Z'), items: [{ status: 'done' }, { status: 'pending' }] })
    expect(todosEventFromRaw({ ...raw, data: { toolName: 'view', arguments: {} } }, 's')).toBeNull()
    expect(todosEventFromRaw({ type: 'tool.execution_complete', data: { toolName: 'update_todo' } }, 's')).toBeNull()
  })

  it('le store garde le dernier instantané', () => {
    const s = new SessionState('s', 0)
    s.apply({ kind: 'todos', sessionId: 's', ts: 1, items: [{ id: '1', title: 'A', status: 'pending' }] })
    s.apply({ kind: 'todos', sessionId: 's', ts: 2, items: [{ id: '1', title: 'A', status: 'done' }, { id: '2', title: 'B', status: 'pending' }] })
    expect(s.todos.map((t) => t.status)).toEqual(['done', 'pending'])
  })
})

describe.skipIf(!hasSqlite)('todos : table SQL de session.db', () => {
  it('lit la table en lecture seule ; null si la base est absente ou sans table', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ng-todo-'))
    const db = join(dir, 'session.db')
    makeDb(db, [['a', 'Premier', 'done'], ['b', 'Second', 'in_progress'], ['c', 'Troisième', 'pending']])
    expect(await readSessionTodos(db)).toEqual([
      { id: 'a', title: 'Premier', status: 'done' },
      { id: 'b', title: 'Second', status: 'in_progress' },
      { id: 'c', title: 'Troisième', status: 'pending' }
    ])
    expect(await readSessionTodos(join(dir, 'absente.db'))).toBeNull()
    const other = join(dir, 'autre.db')
    const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite')
    const o = new DatabaseSync(other)
    o.exec('CREATE TABLE x (a)')
    o.close()
    expect(await readSessionTodos(other)).toBeNull()
  })

  it('le gestionnaire émet les todos de session.db une seule fois par changement ; une table vide n’efface rien', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ng-todo-'))
    const dir = join(home, 'session-state', 's1')
    mkdirSync(dir, { recursive: true })
    const ev = (o: object) => JSON.stringify({ timestamp: new Date().toISOString(), ...o })
    writeFileSync(
      join(dir, 'events.jsonl'),
      [
        ev({ type: 'session.start', data: { context: { cwd: 'C:/p' } } }),
        ev({ type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'update_todo', arguments: { todos: '- [ ] Via markdown' } } })
      ].join('\n') + '\n'
    )
    const events: NeuralEvent[] = []
    const sink: WatcherSink = { events: (e) => events.push(...e), sessions: (_s: SessionInfo[]) => {}, progress: () => {}, estimates: () => {} }
    const m = new SessionManager(sink, home, new ModelEstimator({ enabled: false, run: async () => '' }), [])
    await m.refresh()
    await (m as any).poll()
    const todos = () => events.filter((e): e is Extract<NeuralEvent, { kind: 'todos' }> => e.kind === 'todos')
    expect(todos().map((e) => e.items.map((i) => i.title))).toEqual([['Via markdown']])

    // Table vide : la liste de update_todo n'est pas écrasée
    makeDb(join(dir, 'session.db'), [])
    await (m as any).poll()
    expect(todos()).toHaveLength(1)

    // Table remplie : un seul événement, pas de répétition tant que la base ne change pas
    const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(join(dir, 'session.db'))
    db.exec("INSERT INTO todos (id, title, status) VALUES ('t1', 'Via SQL', 'in_progress')")
    db.close()
    await (m as any).poll()
    await (m as any).poll()
    expect(todos().map((e) => e.items.map((i) => i.title))).toEqual([['Via markdown'], ['Via SQL']])
  })
})

describe('todos : sessions VS Code', () => {
  it('manage_todo_list produit un événement todos, une seule fois par appel', () => {
    const T0 = 1_700_000_000_000
    const p = new VsChatParser('vsc:x', 'C:\\p')
    const part = (list: object[]) => ({
      kind: 'toolInvocationSerialized', toolCallId: 'c1', toolId: 'manage_todo_list', isComplete: true, startedAt: T0 + 5,
      toolSpecificData: { kind: 'todoList', todoList: list }
    })
    const lines = [
      { kind: 0, v: { creationDate: T0, requests: [] } },
      { kind: 2, k: ['requests'], v: [{ requestId: 'r', timestamp: T0, modelId: 'm', response: [] }] },
      { kind: 2, k: ['requests', 0, 'response'], v: [part([{ id: 1, title: 'Étape 1', status: 'in-progress' }, { id: 2, title: 'Étape 2', status: 'not-started' }])] }
    ].map((l) => JSON.stringify(l))
    const ev = lines.flatMap((l) => p.parse(l))
    const todos = ev.filter((e) => e.kind === 'todos')
    expect(todos).toHaveLength(1)
    expect(todos[0]).toMatchObject({ items: [{ title: 'Étape 1', status: 'in_progress' }, { title: 'Étape 2', status: 'pending' }] })
  })
})

describe('requêtes premium', () => {
  it('arrondi à 2 décimales', () => {
    expect(fmtPremium(0.1 + 0.2)).toBe('0.30')
    expect(fmtPremium(3)).toBe('3.00')
    expect(fmtPremium(0)).toBe('0.00')
    expect(fmtPremium(1.005)).toMatch(/^1\.0[01]$/)
    expect(fmtPremium(12.3456)).toBe('12.35')
    expect(fmtPremium(NaN)).toBe('—')
  })
})
