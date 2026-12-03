import { describe, expect, it } from 'vitest'
import type { Category, NeuralEvent } from '../shared/types'
import { ActivityTracker, AGENT_STALE_MS, SHOW_AFTER_MS, TOOL_STALE_MS } from '../shared/activity'
import { syncAnims } from '../src/hud/hud'

const tool = (phase: 'start' | 'end', callId: string, ts: number, category: Category = 'command', extra: Partial<NeuralEvent> = {}): NeuralEvent =>
  ({ kind: 'tool', sessionId: 's', ts, phase, callId, tool: category === 'command' ? 'powershell' : 'x', category, group: 'g', label: `lbl-${callId}`, ...extra }) as NeuralEvent
const agent = (phase: 'start' | 'end', agentId: string, ts: number, name = 'explore'): NeuralEvent => ({ kind: 'subagent', sessionId: 's', ts, phase, agentId, name })

describe('ActivityTracker', () => {
  it('outil : chemin et ligne repris du début de l’appel', () => {
    const a = new ActivityTracker()
    a.onEvent(tool('start', 'r1', 1000, 'read', { path: 'C:\\r\\a.ts', line: 9 }))
    a.onEvent(tool('start', 'r2', 1000, 'read'))
    const [r1, r2] = a.list(1000 + SHOW_AFTER_MS)
    expect(r1).toMatchObject({ id: 'r1', path: 'C:\\r\\a.ts', line: 9 })
    expect(r2.path).toBeUndefined()
    expect(r2.line).toBeUndefined()
  })

  it('commande : en cours entre le début et la fin, affichée après le délai anti-scintillement', () => {
    const a = new ActivityTracker()
    a.onEvent(tool('start', 'c1', 1000))
    expect(a.busy(1500)).toBe(true)
    expect(a.list(1500)).toEqual([]) // trop récente pour être affichée
    expect(a.list(1000 + SHOW_AFTER_MS)).toMatchObject([{ id: 'c1', kind: 'command', label: 'lbl-c1', since: 1000 }])
    a.onEvent(tool('end', 'c1', 5000))
    expect(a.busy(5000)).toBe(false)
    expect(a.list(5000)).toEqual([])
  })

  it('sous-agent : affiché tout de suite, l’appel task qui le porte n’est pas répété', () => {
    const a = new ActivityTracker()
    a.onEvent(tool('start', 'task1', 1000, 'subagent'))
    a.onEvent(agent('start', 'task1', 1001, 'reviewer'))
    expect(a.list(1002)).toMatchObject([{ id: 'task1', kind: 'subagent', label: 'reviewer' }])
    expect(a.counts(1002)).toEqual({ subagents: 1, commands: 0, tools: 0 })
    expect(a.activeAgents(1002)).toEqual(['task1'])
    a.onEvent(agent('end', 'task1', 9000))
    expect(a.busy(9000)).toBe(false) // l'appel task est fermé avec le sous-agent
  })

  it('les outils restés ouverts dans un sous-agent se ferment avec lui', () => {
    const a = new ActivityTracker()
    a.onEvent(agent('start', 'ag', 1000))
    a.onEvent(tool('start', 'inner', 1100, 'command', { agentId: 'ag' }))
    a.onEvent(tool('start', 'main', 1200))
    a.onEvent(agent('end', 'ag', 2000))
    expect(a.list(10_000).map((i) => i.id)).toEqual(['main'])
  })

  it('compte par nature et trie du plus ancien au plus récent', () => {
    const a = new ActivityTracker()
    a.onEvent(tool('start', 'm', 3000, 'mcp'))
    a.onEvent(tool('start', 'c', 2000))
    a.onEvent(agent('start', 'ag', 4000))
    const now = 10_000
    expect(a.list(now).map((i) => i.id)).toEqual(['c', 'm', 'ag'])
    expect(a.counts(now)).toEqual({ subagents: 1, commands: 1, tools: 1 })
  })

  it('ignore les questions à l’utilisateur', () => {
    const a = new ActivityTracker()
    a.onEvent({ kind: 'tool', sessionId: 's', ts: 1, phase: 'start', callId: 'q', tool: 'ask_user', category: 'system', group: 'ask_user', label: '?' })
    a.onEvent({ kind: 'tool', sessionId: 's', ts: 1, phase: 'start', callId: 'v', tool: 'vscode_askQuestions', category: 'system', group: 'x', label: '?' })
    expect(a.busy(10)).toBe(false)
  })

  it('syncAnims : délai négatif calé sur l’horloge, pour reprendre l’animation en phase', () => {
    expect(syncAnims('<i style="{{sync:900}}"></i><b style="{{sync:2000}}"></b>', 10_450)).toBe(
      '<i style="animation-delay:-550ms"></i><b style="animation-delay:-450ms"></b>'
    )
  })

  it('les entrées sans fin finissent par être périmées', () => {
    const a = new ActivityTracker()
    a.onEvent(tool('start', 'c', 0))
    a.onEvent(agent('start', 'ag', 0))
    expect(a.list(TOOL_STALE_MS + 1).map((i) => i.id)).toEqual(['ag'])
    expect(a.busy(TOOL_STALE_MS + 1)).toBe(true)
    expect(a.busy(AGENT_STALE_MS + 1)).toBe(false)
    a.clear()
    expect(a.busy(1)).toBe(false)
  })
})
