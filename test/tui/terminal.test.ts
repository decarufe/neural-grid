import { describe, expect, it } from 'vitest'
import { altScreen } from '../../tui/terminal'

describe('terminal', () => {
  it('restore est idempotent et rétablit le curseur', () => {
    const writes: string[] = []
    const screen = altScreen({ write: (s: string) => writes.push(s) })
    screen.enter()
    screen.restore()
    screen.restore()
    expect(writes).toEqual(['\x1b[?1049h\x1b[?25l', '\x1b[?25h\x1b[?1049l'])
  })
  it('restore sans enter ne fait rien', () => {
    const writes: string[] = []
    altScreen({ write: (s: string) => writes.push(s) }).restore()
    expect(writes).toEqual([])
  })
})
