import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { NeuralEvent, SessionInfo } from '../shared/types'
import { VsChatParser, vsToolName, vsToolPath } from '../electron/vscodeChat'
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
    // Index des commandes : la ligne de la mutation qui a créé l'appel `run_in_terminal`
    const ref = m.commandRef('vsc:abc', 'c2')!
    expect(ref).toMatchObject({ source: 'vscode', start: { file: join(ws, 'chatSessions', 'abc.jsonl') } })
    expect(readFileSync(ref.start!.file).subarray(ref.start!.offset, ref.start!.offset + ref.start!.length).toString()).toBe(lines[3])
    expect(m.commandRef('vsc:abc', 'c1')).toBeUndefined() // lecture de fichier, pas une commande
  })
})

describe('vsToolPath', () => {
  it('URI de lecture avec ligne, édition, recherche sans chemin', () => {
    expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file:///c%3A/r/a%20b.ts#12-40': {} } } })).toEqual({ path: 'c:/r/a b.ts', line: 12 })
    expect(vsToolPath({ toolId: 'copilot_applyPatch', pastTenseMessage: { uris: { 'file:///home/u/a.ts': {} } } })).toEqual({ path: '/home/u/a.ts' })
    expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file:///c%3A/s/SKILL.md?vscodeLinkType%3Dskill': {} } } })).toEqual({ path: 'c:/s/SKILL.md' })
    expect(vsToolPath({ toolId: 'copilot_findTextInFiles', invocationMessage: { uris: { 'file:///c%3A/r/a.ts': {} } } })).toEqual({})
  })
  it('hôte UNC, schéma autre que file, entrée invalide', () => {
    expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file://srv/share/a.ts': {} } } })).toEqual({ path: '//srv/share/a.ts' })
    expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'vscode-userdata:/x/a.ts': {} } } })).toEqual({})
    expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file:///a.ts': {} } }, pastTenseMessage: { uris: { 'file:///b.ts': {} } } })).toEqual({ path: '/a.ts' })
    expect(vsToolPath(null)).toEqual({})
    expect(vsToolPath({ toolId: 'readFile', invocationMessage: 'x' })).toEqual({})
  })
  it('VsChatParser : le chemin est sur les événements, les fichiers ne sont pas comptés', () => {
    const p = new VsChatParser('vsc:x', 'C:\\r')
    const part = { kind: 'toolInvocationSerialized', toolCallId: 'c1', toolId: 'copilot_replaceString', invocationMessage: { value: 'x', uris: { 'file:///c%3A/r/a.ts': {} } }, isComplete: true, startedAt: T0, completedAt: T0 + 5 }
    const ev = p.parse(JSON.stringify({ kind: 0, v: { creationDate: T0, requests: [{ timestamp: T0, modelId: 'm', response: [part] }] } }))
    const tools = ev.filter((e) => e.kind === 'tool')
    expect(tools).toHaveLength(2)
    for (const t of tools) expect(t).toMatchObject({ path: 'c:/r/a.ts', category: 'edit' })
    for (const t of tools) expect((t as any).files).toEqual([])
  })
})

describe('VsChatParser : commandes de terminal', () => {
  const parse = (part: object) =>
    new VsChatParser('vsc:x', 'C:\\r').parse(
      JSON.stringify({ kind: 0, v: { creationDate: T0, requests: [{ timestamp: T0, modelId: 'm', response: [{ kind: 'toolInvocationSerialized', toolCallId: 'c1', toolId: 'run_in_terminal', startedAt: T0, ...part }] }] } })
    )
  const toolStartOf = (out: NeuralEvent[]) => out.find((e) => e.kind === 'tool' && e.phase === 'start')

  it('commande de terminal VS Code : libellé tronqué de la ligne de commande et détection des tests', () => {
    const out = parse({ toolSpecificData: { kind: 'terminal', commandLine: { original: 'pnpm test --run' } } })
    expect(toolStartOf(out)).toMatchObject({ category: 'command', label: 'pnpm test --run', run: 'unit' })
  })

  it('ligne de commande trop longue : libellé tronqué ; sans ligne de commande : libellé de l’outil', () => {
    const long = 'echo ' + 'x'.repeat(500)
    const label = (toolStartOf(parse({ toolSpecificData: { commandLine: { original: long } } })) as any).label as string
    expect(label.length).toBeLessThan(long.length)
    expect(label.startsWith('echo xxx')).toBe(true)
    expect(toolStartOf(parse({ toolSpecificData: { commandLine: { original: 12 } } }))).toMatchObject({ category: 'command', label: 'run_in_terminal' })
    expect(toolStartOf(parse({}))).toMatchObject({ category: 'command', label: 'run_in_terminal' })
  })
})

describe('VsChatParser : chemin tardif', () => {
  it('le chemin du pastTenseMessage reprend à la fin de l’appel si le début n’en avait pas', () => {
    const p = new VsChatParser('vsc:x', 'C:\\r')
    const base = { kind: 'toolInvocationSerialized', toolCallId: 'c1', toolId: 'copilot_readFile', startedAt: T0 }
    const first = p.parse(JSON.stringify({ kind: 0, v: { creationDate: T0, requests: [{ timestamp: T0, modelId: 'm', response: [base] }] } }))
    expect(first.find((e) => e.kind === 'tool')).not.toHaveProperty('path')
    const done = p.parse(JSON.stringify({ kind: 1, k: ['requests', 0, 'response'], v: [{ ...base, isComplete: true, completedAt: T0 + 5, pastTenseMessage: { uris: { 'file:///c%3A/r/a.ts#7': {} } } }] }))
    expect(done.find((e) => e.kind === 'tool' && e.phase === 'end')).toMatchObject({ path: 'c:/r/a.ts', line: 7 })
  })
})
