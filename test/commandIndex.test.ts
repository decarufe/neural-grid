import { describe, expect, it } from 'vitest'
import type { LineRef, NeuralEvent } from '../shared/types'
import { CommandIndex, COMMAND_INDEX_MAX, indexCopilotRaw, indexEvents } from '../electron/commandIndex'
import { isCommandCall } from '../shared/command-kind'

const ref = (offset: number, length = 10): LineRef => ({ file: 'f', offset, length })

describe('CommandIndex', () => {
  it('début puis fin, sous-agent, en cours', () => {
    const idx = new CommandIndex('claude')
    idx.start('c1', ref(0), 1000, 'ag1')
    idx.start('c2', ref(20), 2000)
    idx.end('c1', ref(40), 5000)
    expect(idx.get('c1')).toEqual({ callId: 'c1', source: 'claude', agentId: 'ag1', since: 1000, endTs: 5000, start: ref(0), end: ref(40) })
    expect(idx.running().map((r) => r.callId)).toEqual(['c2'])
  })

  it('borne : la plus ancienne sort', () => {
    expect(COMMAND_INDEX_MAX).toBe(2000)
    const idx = new CommandIndex('copilot', 3)
    for (let i = 0; i < 4; i++) idx.start('c' + i, ref(i * 10), i)
    expect(idx.get('c0')).toBeUndefined()
    expect(idx.get('c3')).toBeDefined()
  })

  it('libellé tronqué conservé ; fin sans début : l’entrée est créée et n’est pas « en cours »', () => {
    const idx = new CommandIndex('vscode')
    idx.start('c1', ref(0), 10, undefined, 'pnpm test')
    expect(idx.get('c1')).toMatchObject({ label: 'pnpm test' })
    idx.end('c9', ref(50), 99)
    expect(idx.get('c9')).toEqual({ callId: 'c9', source: 'vscode', since: 99, endTs: 99, end: ref(50) })
    expect(idx.running().map((r) => r.callId)).toEqual(['c1'])
  })

  it('shell noté avant un début jamais vu : la fin donne la date, pas since 0 (durée de ~56 ans)', () => {
    const idx = new CommandIndex('copilot')
    idx.setShell('c1', 'sh1')
    idx.end('c1', ref(40), 5000)
    expect(idx.get('c1')).toMatchObject({ since: 5000, endTs: 5000, shellId: 'sh1' })
  })

  it('running trie par début croissant', () => {
    const idx = new CommandIndex('copilot')
    idx.start('b', ref(10), 20)
    idx.start('a', ref(0), 10)
    expect(idx.running().map((r) => r.callId)).toEqual(['a', 'b'])
  })

  it('shell asynchrone Copilot : sortie = dernier read_powershell du même shellId', () => {
    const idx = new CommandIndex('copilot')
    const reads = new Map<string, string>()
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'x', mode: 'async', shellId: 's1' } } }, ref(0), reads)
    idx.start('c1', ref(0), 1)
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'r1', toolName: 'read_powershell', arguments: { shellId: 's1', delay: 5 } } }, ref(30), reads)
    indexCopilotRaw(idx, { type: 'tool.execution_complete', data: { toolCallId: 'r1' } }, ref(60), reads)
    indexCopilotRaw(idx, { type: 'tool.execution_complete', data: { toolCallId: 'zz' } }, ref(90), reads)
    expect(idx.get('c1')).toMatchObject({ shellId: 's1', shellOutput: ref(60), shellReadId: 'r1' })
  })

  it('indexCopilotRaw : commande synchrone ou entrée illisible, rien n’est noté', () => {
    const idx = new CommandIndex('copilot')
    const reads = new Map<string, string>()
    idx.start('c1', ref(0), 1)
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'x', shellId: 's1' } } }, ref(0), reads)
    indexCopilotRaw(idx, null, ref(0), reads)
    indexCopilotRaw(idx, 'texte', ref(0), reads)
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: null }, ref(0), reads)
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'r1', toolName: 'read_powershell', arguments: {} } }, ref(0), reads)
    expect(idx.get('c1')?.shellId).toBeUndefined()
    expect(reads.size).toBe(0)
  })

  it('indexEvents : seules les commandes, position de la ligne', () => {
    const idx = new CommandIndex('copilot')
    indexEvents(idx, { text: '{"toolCallId":"c1","v1"}', offset: 120, length: 33 }, 'C:/s/events.jsonl', [
      { kind: 'tool', sessionId: 's', ts: 7, phase: 'start', callId: 'c1', tool: 'powershell', category: 'command', group: 'pnpm', label: 'pnpm test' },
      { kind: 'tool', sessionId: 's', ts: 7, phase: 'start', callId: 'v1', tool: 'view', category: 'read', group: 'view', label: 'a.ts' }
    ] as NeuralEvent[])
    expect(idx.get('c1')?.start).toEqual({ file: 'C:/s/events.jsonl', offset: 120, length: 33 })
    expect(idx.get('c1')).toMatchObject({ since: 7, label: 'pnpm test' })
    expect(idx.get('v1')).toBeUndefined()
  })

  it('indexEvents : la fin d’une commande, avec l’identifiant du sous-agent au début', () => {
    const idx = new CommandIndex('claude')
    indexEvents(idx, { text: '{"id":"c1"}', offset: 0, length: 5 }, 'a.jsonl', [
      { kind: 'tool', sessionId: 's', ts: 1, phase: 'start', callId: 'c1', tool: 'Bash', category: 'command', group: 'bash', label: 'ls', agentId: 'ag1' }
    ] as NeuralEvent[])
    indexEvents(idx, { text: '{"tool_use_id":"c1"}', offset: 5, length: 7 }, 'a.jsonl', [
      { kind: 'tool', sessionId: 's', ts: 9, phase: 'end', callId: 'c1', tool: 'Bash', category: 'command', group: 'bash', label: 'ls', agentId: 'ag1', success: true }
    ] as NeuralEvent[])
    expect(idx.get('c1')).toEqual({
      callId: 'c1', source: 'claude', agentId: 'ag1', label: 'ls', since: 1, endTs: 9,
      start: { file: 'a.jsonl', offset: 0, length: 5 }, end: { file: 'a.jsonl', offset: 5, length: 7 }
    })
    expect(idx.running()).toEqual([])
  })

  it('isCommandCall : les commandes, pas les appels auxiliaires de shell', () => {
    expect(isCommandCall({ category: 'command', tool: 'powershell' })).toBe(true)
    expect(isCommandCall({ category: 'command', tool: 'Bash' })).toBe(true)
    expect(isCommandCall({ category: 'command', tool: 'run_in_terminal' })).toBe(true)
    for (const tool of ['read_powershell', 'stop_bash', 'list_shell', 'write_powershell', 'WRITE_BASH'])
      expect(isCommandCall({ category: 'command', tool })).toBe(false)
    expect(isCommandCall({ category: 'read', tool: 'view' })).toBe(false)
  })

  it('indexEvents : un read_powershell n’est ni indexé ni en cours ; le shell garde sa sortie', () => {
    const idx = new CommandIndex('copilot')
    const reads = new Map<string, string>()
    const tool = (callId: string, name: string, phase: 'start' | 'end', ts: number) =>
      ({ kind: 'tool', sessionId: 's', ts, phase, callId, tool: name, category: 'command', group: 'powershell', label: name }) as NeuralEvent
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'x', mode: 'async', shellId: 's1' } } }, ref(0), reads)
    indexEvents(idx, { text: '"c1"', offset: 0, length: 4 }, 'f', [tool('c1', 'powershell', 'start', 1)])
    indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'r1', toolName: 'read_powershell', arguments: { shellId: 's1' } } }, ref(30), reads)
    indexEvents(idx, { text: '"r1"', offset: 30, length: 4 }, 'f', [tool('r1', 'read_powershell', 'start', 2)])
    expect(idx.running().map((r) => r.callId)).toEqual(['c1'])
    expect(idx.get('r1')).toBeUndefined()
    indexCopilotRaw(idx, { type: 'tool.execution_complete', data: { toolCallId: 'r1' } }, ref(60), reads)
    indexEvents(idx, { text: '"r1"', offset: 60, length: 4 }, 'f', [tool('r1', 'read_powershell', 'end', 3)])
    expect(idx.get('r1')).toBeUndefined()
    expect(idx.get('c1')).toMatchObject({ shellId: 's1', shellOutput: ref(60), shellReadId: 'r1' })
  })

  it('indexEvents : une ligne qui ne porte pas l’appel (fin forcée VS Code) donne endTs sans emplacement', () => {
    const idx = new CommandIndex('vscode')
    const ev = (phase: 'start' | 'end', ts: number) =>
      ({ kind: 'tool', sessionId: 's', ts, phase, callId: 'c2', tool: 'run_in_terminal', category: 'command', group: 'run_in_terminal', label: 'x' }) as NeuralEvent
    indexEvents(idx, { text: '{"toolCallId":"c2"}', offset: 0, length: 19 }, 'f', [ev('start', 1)])
    indexEvents(idx, { text: '{"k":["requests",0,"modelState"]}', offset: 19, length: 33 }, 'f', [ev('end', 9)])
    expect(idx.get('c2')).toEqual({ callId: 'c2', source: 'vscode', label: 'x', since: 1, endTs: 9, start: { file: 'f', offset: 0, length: 19 } })
    expect(idx.running()).toEqual([])
    // Début sans l'identifiant dans la ligne : entrée sans emplacement de début
    indexEvents(idx, { text: '{}', offset: 52, length: 2 }, 'f', [{ ...ev('start', 5), callId: 'c3' } as NeuralEvent])
    expect(idx.get('c3')).toMatchObject({ callId: 'c3', since: 5 })
    expect(idx.get('c3')?.start).toBeUndefined()
  })
})
