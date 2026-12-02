import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, cleanup } from 'ink-testing-library'
import type { SessionInfo } from '../../shared/types'
import { Store } from '../../src/state'
import type { FeedSnapshot } from '../../tui/feed'
import { App, type FeedLike } from '../../tui/ui/app'

const info = (id: string, lastActivity: number): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity, active: true, dormant: false, demo: false })

function fakeFeed(): FeedLike & { ack: ReturnType<typeof vi.fn>; setMode: ReturnType<typeof vi.fn> } {
  const store = new Store()
  const now = Date.now()
  store.setInfos([info('alpha-svc', now), info('beta-app', now - 60_000)])
  const snap: FeedSnapshot = {
    mode: 'live', store, alerts: [], waiting: new Map(), notices: [], unacked: 0,
    source: { home: '/h', retentionMin: 60 },
    events: () => []
  }
  return { mode: 'live', snapshot: () => snap, onChange: () => () => {}, ack: vi.fn(), setMode: vi.fn() }
}

const tick = () => new Promise((r) => setTimeout(r, 60))

describe('App', () => {
  afterEach(() => cleanup())

  it('Entrée ouvre le détail, Échap revient', async () => {
    const { lastFrame, stdin } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    expect(lastFrame()).toContain('alpha-svc')
    stdin.write('\u001B[B')
    await tick()
    stdin.write('\r')
    await tick()
    expect(lastFrame()).toContain('beta-app')
    expect(lastFrame()).toContain('RÉSUMÉ')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).not.toContain('RÉSUMÉ')
    expect(lastFrame()).toContain('alpha-svc')
  })

  it('aucune ligne ne dépasse la largeur du terminal', async () => {
    const { lastFrame, stdout } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    const cols = stdout.columns ?? 100
    for (const l of lastFrame()!.split('\n')) expect([...l].length).toBeLessThanOrEqual(cols)
  })

  it('a acquitte, d bascule en démo, q quitte', async () => {
    const feed = fakeFeed()
    const onQuit = vi.fn()
    const { stdin } = render(<App feed={feed} onQuit={onQuit} />)
    await tick()
    stdin.write('a')
    await tick()
    expect(feed.ack).toHaveBeenCalled()
    stdin.write('d')
    await tick()
    expect(feed.setMode).toHaveBeenCalledWith('demo')
    stdin.write('q')
    await tick()
    expect(onQuit).toHaveBeenCalled()
  })
})
