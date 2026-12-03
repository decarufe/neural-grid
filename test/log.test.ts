import { describe, expect, it } from 'vitest'
import type { NeuralEvent } from '../shared/types'
import { Store } from '../src/state'
import { formatLogLine } from '../src/hud/log'

type ToolEvent = Extract<NeuralEvent, { kind: 'tool' }>
const toolEvent = (over: Partial<ToolEvent>): ToolEvent => ({
  kind: 'tool', sessionId: 's', ts: 1_700_000_000_000, phase: 'start', callId: 'c1', tool: 'view', category: 'read', group: 'view', label: 'a.ts', ...over
})

describe('formatLogLine', () => {
  it('formatLogLine : attributs de lien échappés, rien sans chemin', () => {
    const store = new Store()
    expect(formatLogLine(toolEvent({ path: 'C:\\r\\"a".ts', line: 3 }), store)).toContain('data-path="C:\\r\\&quot;a&quot;.ts" data-line="3"')
    expect(formatLogLine(toolEvent({}), store)).not.toContain('data-path')
  })

  it('formatLogLine : classe file seulement pour un chemin absolu, sans data-line sans ligne', () => {
    const store = new Store()
    const abs = formatLogLine(toolEvent({ path: '/r/<b>.ts' }), store)!
    expect(abs).toContain('class="msg file"')
    expect(abs).toContain('data-path="/r/&lt;b&gt;.ts"')
    expect(abs).not.toContain('data-line')
    expect(formatLogLine(toolEvent({ path: 'src/a.ts' }), store)).not.toContain('data-path')
  })
})
