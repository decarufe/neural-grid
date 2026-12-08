import { describe, expect, it } from 'vitest'
import type { Category, NeuralEvent } from '../shared/types'
import { describeEvent } from '../src/event-text'
import { allShown, LOG_KIND_ICON, LOG_KIND_LABEL, LOG_KINDS, logKind, shownCount } from '../src/log-filter'

const b = { sessionId: 's', ts: 0 }
const tool = (category: Category, extra: object = {}): NeuralEvent => ({ ...b, kind: 'tool', phase: 'start', callId: 'c', tool: 't', category, group: 'g', label: 'l', ...extra })

const SAMPLES: NeuralEvent[] = [
  tool('command'), tool('read'), tool('edit'), tool('skill'), tool('read', { skill: 'tdd' }), tool('subagent'),
  tool('mcp'), tool('web'), tool('system'), tool('system', { tool: 'ask_user' }),
  { ...b, kind: 'tool', phase: 'end', callId: 'c', tool: 'bash', category: 'command', group: 'g', label: 'l', success: false },
  { ...b, kind: 'skill', name: 'x', trigger: 'user' },
  { ...b, kind: 'model', model: 'm' },
  { ...b, kind: 'usage', model: 'm', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0 },
  { ...b, kind: 'checkpoint', totalNanoAiu: 0, premiumRequests: 0, linesAdded: 0, linesRemoved: 0, filesModified: 0 },
  { ...b, kind: 'user' },
  { ...b, kind: 'wait', phase: 'end', reason: 'permission', requestId: 'r', byUser: true },
  { ...b, kind: 'session', cwd: '', project: 'p', version: '' },
  { ...b, kind: 'end', reason: 'idle' },
  { ...b, kind: 'done', success: true },
  { ...b, kind: 'subagent', phase: 'start', agentId: 'a', name: 'n' },
  { ...b, kind: 'subagent', phase: 'end', agentId: 'a', name: 'n' }
]

describe('type de journal des événements', () => {
  it('logKind : un type pour chaque ligne du journal', () => {
    expect(logKind(tool('command'))).toBe('command')
    expect(logKind(tool('read'))).toBe('read')
    expect(logKind(tool('edit'))).toBe('edit')
    expect(logKind(tool('skill'))).toBe('skill')
    expect(logKind(tool('read', { skill: 'tdd' }))).toBe('skill')
    expect(logKind(tool('subagent'))).toBe('agent')
    for (const c of ['mcp', 'web', 'system'] as const) expect(logKind(tool(c))).toBe('tool')
    expect(logKind(tool('system', { tool: 'ask_user' }))).toBe('user')
    expect(logKind(tool('system', { tool: 'AskUserQuestion' }))).toBe('user')
    expect(logKind(tool('system', { tool: 'vscode_askQuestions' }))).toBe('user')
    expect(logKind({ ...b, kind: 'tool', phase: 'end', callId: 'c', tool: 'bash', category: 'command', group: 'g', label: 'l', success: false })).toBe('command')
    expect(logKind({ ...b, kind: 'skill', name: 'x', trigger: 'user' })).toBe('skill')
    expect(logKind({ ...b, kind: 'model', model: 'm' })).toBe('model')
    expect(logKind({ ...b, kind: 'checkpoint', totalNanoAiu: 0, premiumRequests: 0, linesAdded: 0, linesRemoved: 0, filesModified: 0 })).toBe('model')
    expect(logKind({ ...b, kind: 'user' })).toBe('user')
    expect(logKind({ ...b, kind: 'wait', phase: 'end', reason: 'permission', requestId: 'r', byUser: true })).toBe('user')
    expect(logKind({ ...b, kind: 'session', cwd: '', project: 'p', version: '' })).toBe('start')
    expect(logKind({ ...b, kind: 'end', reason: 'idle' })).toBe('end')
    expect(logKind({ ...b, kind: 'done', success: true })).toBe('end')
    expect(logKind({ ...b, kind: 'subagent', phase: 'start', agentId: 'a', name: 'n' })).toBe('agent')
    expect(logKind({ ...b, kind: 'turn', phase: 'start' })).toBeNull()
  })

  it('toute ligne que describeEvent affiche a un type', () => {
    for (const e of SAMPLES) {
      expect(describeEvent(e)).not.toBeNull()
      expect(logKind(e)).not.toBeNull()
    }
  })

  it('allShown, shownCount, libellés et icônes', () => {
    expect(LOG_KINDS).toEqual(['command', 'model', 'read', 'edit', 'tool', 'skill', 'user', 'start', 'end', 'agent'])
    expect(shownCount(allShown())).toBe(10)
    expect(shownCount({ ...allShown(), read: false, end: false })).toBe(8)
    expect(allShown()).not.toBe(allShown())
    expect(LOG_KIND_LABEL.user).toBe('Interventions de l’utilisateur')
    expect(LOG_KIND_LABEL.agent).toBe('Sous-agents (début et fin)')
    expect(LOG_KIND_ICON.end).toBe('■')
    expect(LOG_KIND_ICON.tool).toBe('⬡')
  })
})
