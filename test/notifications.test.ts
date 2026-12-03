import { describe, expect, it } from 'vitest'
import type { SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { MAX_NOTICES, NotificationCenter } from '../src/notifications'
import { AlertManager, type AlertSink } from '../src/alerts'
import { SettingsStore } from '../src/settings'
import { Store } from '../src/state'

describe('NotificationCenter', () => {
  it('un popup reste en attente jusqu’à son acquittement ; l’entrée reste dans la liste', () => {
    let t = 1000
    const c = new NotificationCenter(() => t++)
    let changes = 0
    c.onChange(() => changes++)
    const a = c.add('A', 'info', 's1', true)
    const b = c.add('B', 'warning', undefined, true)
    expect(c.pending.map((n) => n.text)).toEqual(['A', 'B'])
    expect(changes).toBe(2)
    c.ack(a.id)
    expect(c.pending.map((n) => n.text)).toEqual(['B'])
    expect(c.list.map((n) => [n.text, n.acked])).toEqual([['A', true], ['B', false]])
    c.ack(a.id) // déjà acquittée : rien ne change
    c.ack(999) // inconnue
    expect(changes).toBe(3)
    c.ackAll()
    expect(c.pending).toEqual([])
    expect(c.list).toHaveLength(2)
    expect(b.acked).toBe(true)
    c.ackAll() // plus rien à acquitter
    expect(changes).toBe(4)
  })

  it('sans popup : dans la liste seulement, déjà acquittée', () => {
    const c = new NotificationCenter()
    c.add('critique', 'critical', 's', false)
    expect(c.pending).toEqual([])
    expect(c.list[0]).toMatchObject({ popup: false, acked: true })
  })

  it('effacer vide la liste et les popups en attente ; la liste est plafonnée', () => {
    const c = new NotificationCenter()
    c.add('A', 'info', undefined, true)
    c.clear()
    expect(c.list).toEqual([])
    expect(c.pending).toEqual([])
    let changes = 0
    c.onChange(() => changes++)
    c.clear() // déjà vide : pas de notification
    expect(changes).toBe(0)
    for (let i = 0; i < MAX_NOTICES + 25; i++) c.add('n' + i, 'info')
    expect(c.list).toHaveLength(MAX_NOTICES)
    expect(c.list[0].text).toBe('n25')
  })

  it('désabonnement', () => {
    const c = new NotificationCenter()
    let n = 0
    const off = c.onChange(() => n++)
    c.add('A', 'info')
    off()
    c.add('B', 'info')
    expect(n).toBe(1)
  })
})

describe('AlertManager → liste de notifications', () => {
  const info = (id: string): SessionInfo => ({ id, cwd: '', project: id, lastActivity: Date.now(), active: true, dormant: false, demo: false, source: sourceOf(id) })
  function setup(toasts = true) {
    const store = new Store()
    store.setInfos([info('a')])
    const settings = new SettingsStore(null)
    settings.update((s) => (s.alert.toasts = toasts))
    const center = new NotificationCenter()
    const sink: AlertSink = {
      changed: () => {},
      toast: (t, sev, id) => center.add(t, sev, id, true),
      record: (t, sev, id) => center.add(t, sev, id),
      attention: () => {}
    }
    const m = new AlertManager(store, settings, { playEvent: () => {} }, sink)
    return { m, center }
  }

  it('un événement non critique crée un popup à acquitter', () => {
    const t = setup()
    t.m.onEvent({ kind: 'done', sessionId: 'a', ts: Date.now(), success: true })
    expect(t.center.pending.map((n) => n.text)).toEqual(['a · Tâche terminée'])
  })

  it('notifications brèves désactivées : l’événement va dans la liste sans popup', () => {
    const t = setup(false)
    t.m.onEvent({ kind: 'done', sessionId: 'a', ts: Date.now(), success: true })
    expect(t.center.pending).toEqual([])
    expect(t.center.list.map((n) => n.text)).toEqual(['a · Tâche terminée'])
  })

  it('une alerte critique est inscrite dans la liste, sans second popup', () => {
    const t = setup()
    t.m.onEvent({ kind: 'wait', sessionId: 'a', ts: Date.now() - 10_000, phase: 'start', reason: 'permission', requestId: 'r' })
    t.m.tick()
    t.m.tick() // une seule inscription par alerte
    expect(t.center.pending).toEqual([])
    expect(t.center.list.map((n) => [n.text, n.severity])).toEqual([['a · attend une permission', 'critical']])
  })
})
