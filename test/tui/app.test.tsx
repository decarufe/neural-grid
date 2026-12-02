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

describe('App : détail et surcouches', () => {
  afterEach(() => cleanup())

  function feedWithEvents(): FeedLike {
    const f = fakeFeed()
    const snap = f.snapshot()
    const base = Date.now() - 200_000
    const lines = Array.from({ length: 80 }, (_, i) => ({ ts: base + i * 1000, sessionId: 'alpha-svc', text: { icon: '❯', tone: 'command' as const, text: `COMMAND étape-${i}`, error: false } }))
    snap.events = (id, limit) => {
      const l = id ? lines.filter((x) => x.sessionId === id) : lines
      return limit != null ? l.slice(-limit) : l
    }
    snap.notices = [{ id: 1, ts: Date.now(), text: 'Nouvelle session · alpha-svc', severity: 'info', popup: false, acked: true }]
    return f
  }

  it('Tab passe à OUTILS, ↓ fait défiler le journal', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('1')
    await tick()
    expect(lastFrame()).toContain('Aucun plan.md détecté')
    stdin.write('\t')
    await tick()
    expect(lastFrame()).toContain('APPELS')
    stdin.write('\t')
    await tick()
    expect(lastFrame()).toContain('COMMAND étape-79')
    stdin.write('\u001B[B')
    await tick()
    expect(lastFrame()).not.toContain('COMMAND étape-79')
    expect(lastFrame()).toContain('COMMAND étape-78')
  })

  it('n ouvre les notifications, Échap les ferme', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('n')
    await tick()
    expect(lastFrame()).toContain('NOTIFICATIONS')
    expect(lastFrame()).toContain('Nouvelle session · alpha-svc')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).not.toContain('NOTIFICATIONS')
    expect(lastFrame()).toContain('alpha-svc')
  })

  it('? ouvre l’aide', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('?')
    await tick()
    expect(lastFrame()).toContain('AIDE')
  })
})
