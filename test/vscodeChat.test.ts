import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { NeuralEvent, SessionInfo } from '../shared/types'
import { VsChatParser, vsToolName } from '../electron/vscodeChat'
import { SessionManager, type WatcherSink } from '../electron/watcher'
import { ModelEstimator } from '../electron/estimator'

const T0 = 1_700_000_000_000
const lines = [
  { kind: 0, v: { creationDate: T0, sessionId: 'abc', requests: [] } },
  { kind: 2, k: ['requests'], v: [{ requestId: 'r1', timestamp: T0 + 10, modelId: 'copilot/gpt-x', message: { text: 'secret' }, response: [] }] },
  { kind: 2, k: ['requests', 0, 'response'], v: [{ kind: 'toolInvocationSerialized', toolCallId: 'c1', toolId: 'copilot_readFile', isComplete: true, startedAt: T0 + 20, completedAt: T0 + 30 }] },
  { kind: 2, k: ['requests', 0, 'response'], v: [{ kind: 'toolInvocationSerialized', toolCallId: 'c2', toolId: 'run_in_terminal', isComplete: false, startedAt: T0 + 40 }] },
  { kind: 1, k: ['requests', 0, 'promptTokens'], v: 1000 },
  { kind: 1, k: ['requests', 0, 'completionTokens'], v: 50 },
  { kind: 1, k: ['requests', 0, 'modelState'], v: { value: 1, completedAt: T0 + 100 } }
].map((l) => JSON.stringify(l))

describe('sessions Copilot Chat de VS Code', () => {
  it('convertit le journal de mutations en événements (métadonnées seulement)', () => {
    const p = new VsChatParser('vsc:abc', 'C:\\src\\proj')
    const ev: NeuralEvent[] = lines.flatMap((l) => p.parse(l)).concat(p.parse('{pas du json'))
    expect(ev.map((e) => e.kind + ('phase' in e ? ':' + e.phase : ''))).toEqual([
      'session',
      'user',
      'model',
      'turn:start',
      'tool:start',
      'tool:end',
      'tool:start',
      'tool:end', // outil resté ouvert, fermé à la fin du tour
      'usage',
      'turn:end'
    ])
    expect(ev[0]).toMatchObject({ project: 'proj' })
    expect(ev[4]).toMatchObject({ category: 'read', model: 'copilot/gpt-x' })
    expect(ev[6]).toMatchObject({ category: 'command' })
    expect(ev[7]).toMatchObject({ callId: 'c2', success: false, category: 'command' })
    expect(ev[8]).toMatchObject({ input: 1000, output: 50, durationMs: 90 })
    expect(JSON.stringify(ev)).not.toContain('secret')
  })

  it('classe les outils VS Code et MCP', () => {
    expect(vsToolName('copilot_replaceString')).toBe('edit')
    expect(vsToolName('runSubagent')).toBe('task')
    expect(vsToolName('mcp_github_get_me', { type: 'mcp', label: 'GitHub' })).toBe('mcp__GitHub__github_get_me')
  })

  it('le gestionnaire suit les sessions VS Code avec leur dossier de travail', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ng-vsc-'))
    const user = join(home, 'Code', 'User')
    const ws = join(user, 'workspaceStorage', 'h1')
    mkdirSync(join(ws, 'chatSessions'), { recursive: true })
    const proj = join(home, 'mon-projet')
    writeFileSync(join(ws, 'workspace.json'), JSON.stringify({ folder: pathToFileURL(proj).href }))
    writeFileSync(join(ws, 'chatSessions', 'abc.jsonl'), lines.join('\n') + '\n')
    const sessions: SessionInfo[][] = []
    const events: NeuralEvent[] = []
    const sink: WatcherSink = { events: (e) => events.push(...e), sessions: (s) => sessions.push(s), progress: () => {}, estimates: () => {} }
    const m = new SessionManager(sink, join(home, '.copilot'), new ModelEstimator({ enabled: false, run: async () => '' }), [user])
    await m.refresh()
    expect(sessions.at(-1)).toMatchObject([{ id: 'vsc:abc', project: 'mon-projet', active: true }])
    expect((await m.listAvailable())[0]).toMatchObject({ id: 'vsc:abc', project: 'mon-projet', state: 'auto' })
    await (m as any).poll()
    expect(events.some((e) => e.kind === 'tool' && e.sessionId === 'vsc:abc')).toBe(true)
  })
})
