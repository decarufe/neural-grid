import { describe, expect, it } from 'vitest'
import { createContext, normalize } from '../electron/normalize'
import { EndTracker } from '../electron/sessionEnd'

describe('fin de session et décision de permission (Copilot CLI)', () => {
  const ctx = createContext('s', [])

  it('session.shutdown → end shutdown, sans rien lire de data', () => {
    expect(normalize({ type: 'session.shutdown', timestamp: '2026-12-08T10:00:00Z', data: { shutdownType: 'routine', totalNanoAiu: 5 } }, ctx))
      .toEqual({ kind: 'end', sessionId: 's', ts: Date.parse('2026-12-08T10:00:00Z'), reason: 'shutdown' })
  })

  it('permission.completed : décision et source', () => {
    const done = (data: object) => normalize({ type: 'permission.completed', data: { requestId: 'r1', ...data } }, ctx)
    expect(done({ decisionSource: 'human_response', result: { kind: 'approved-for-location', locationKey: 'x' } })).toMatchObject({ kind: 'wait', phase: 'end', decision: 'approved', byUser: true })
    const denied = done({ result: { kind: 'denied-no-approval-rule-and-could-not-request-from-user' } })
    expect(denied).toEqual(expect.objectContaining({ decision: 'denied' }))
    expect(denied).not.toHaveProperty('byUser')
    expect(done({ decisionSource: 'host_policy', result: { kind: 'approved' } })).not.toHaveProperty('byUser')
    expect(done({ result: { kind: 'cancelled', reason: 'x' } })).toMatchObject({ decision: 'cancelled' })
    expect(done({ result: { kind: 'autre' } })).not.toHaveProperty('decision')
  })

  it('permission.requested : ni décision ni source', () => {
    const e = normalize({ type: 'permission.requested', data: { requestId: 'r1', decisionSource: 'human_response', result: { kind: 'approved' } } }, ctx)
    expect(e).not.toHaveProperty('decision')
    expect(e).not.toHaveProperty('byUser')
  })
})

describe('EndTracker', () => {
  const info = (dormant: boolean, lastActivity = 1000, active = !dormant) => ({ dormant, active, lastActivity })

  it('dormante : une seule fin idle, à la dernière activité', () => {
    const t = new EndTracker('s')
    expect(t.check(info(true))).toEqual({ kind: 'end', sessionId: 's', ts: 1000, reason: 'idle' })
    expect(t.check(info(true))).toBeNull()
  })

  it('active : rien', () => expect(new EndTracker('s').check(info(false))).toBeNull())

  it('dormante mais encore ouverte (Copilot CLI verrouillé) : pas de fin, puis une fin quand le verrou expire', () => {
    const t = new EndTracker('s')
    expect(t.check(info(true, 1000, true))).toBeNull()
    expect(t.check(info(true, 1000, false))).toEqual({ kind: 'end', sessionId: 's', ts: 1000, reason: 'idle' })
  })

  it('après un shutdown, pas de fin idle', () => {
    const t = new EndTracker('s')
    t.onEvent({ kind: 'end', sessionId: 's', ts: 900, reason: 'shutdown' })
    expect(t.check(info(true))).toBeNull()
  })

  it('réveillée après une fin idle, puis de nouveau dormante : nouvelle fin', () => {
    const t = new EndTracker('s')
    t.check(info(true))
    expect(t.check(info(false, 2000))).toBeNull()
    expect(t.check(info(true, 3000))).toMatchObject({ reason: 'idle', ts: 3000 })
  })

  it('shutdown puis reprise (événement session) puis inactivité : fin idle', () => {
    const t = new EndTracker('s')
    t.onEvent({ kind: 'end', sessionId: 's', ts: 900, reason: 'shutdown' })
    t.onEvent({ kind: 'session', sessionId: 's', ts: 950, cwd: 'c', project: 'p', version: '' })
    expect(t.check(info(true))).toMatchObject({ reason: 'idle' })
  })
})
