import { describe, expect, it } from 'vitest'
import type { NeuralEvent, ProgressInfo, SessionInfo } from '../shared/types'
import { sourceOf } from '../shared/types'
import { createContext, normalize } from '../electron/normalize'
import { selectSessions } from '../electron/watcher'
import { Store } from '../src/state'
import { AlertManager, QUESTION_TOOLS, type AlertSink, type AlertView } from '../src/alerts'
import { defaultSettings, EVENTS, nearestRetention, RETENTION_STEPS, retentionText, SettingsStore, sanitizeSettings, SOUND_IDS } from '../src/settings'
import { allShown } from '../src/log-filter'
import { PRESETS, soundDuration } from '../src/audio'

describe('réglages', () => {
  it('valeurs par défaut : un son par événement, volumes plus forts pour les alertes critiques', () => {
    const d = defaultSettings()
    for (const e of EVENTS) expect(d.sounds[e.id]).toMatchObject({ enabled: true, sound: e.sound, volume: e.volume })
    const vol = (id: string) => d.sounds[id as keyof typeof d.sounds].volume
    expect(vol('permission')).toBeGreaterThan(vol('idle'))
    expect(vol('idle')).toBeGreaterThan(vol('failure'))
    expect(vol('failure')).toBeGreaterThan(vol('session') - 0.01)
  })
  it('sanitizeSettings : ignore ce qui est invalide et borne les nombres', () => {
    const s = sanitizeSettings({
      volume: 9, muted: 'oui', sounds: { permission: { sound: 'inconnu', volume: -3, enabled: false }, idle: { sound: 'ping' } },
      alert: { graceSec: 999, repeatSec: 0 }, theme: { cyan: 'rouge', magenta: '#ABCDEF', palette: ['#111111', 'x'] },
      nodes: { labelNear: 4, labelFar: 1, show: { leaf: false } }, panels: { log: false }, content: { toolsRows: 1000, ops: { calls: false } },
      sessions: { maxSessions: -5, retentionMin: 99999 }, ai: { estimate: false }, extra: 'ignoré'
    })
    expect(s.volume).toBe(1)
    expect(s.muted).toBe(false) // mauvais type → défaut
    expect(s.sounds.permission).toMatchObject({ sound: 'klaxon', volume: 0, enabled: false })
    expect(s.sounds.idle.sound).toBe('ping')
    expect(s.alert).toMatchObject({ graceSec: 30, repeatSec: 2 })
    expect(s.theme.cyan).toBe('#00f0ff')
    expect(s.theme.magenta).toBe('#abcdef')
    expect(s.theme.palette[0]).toBe('#111111')
    expect(s.theme.palette[1]).toBe(defaultSettings().theme.palette[1])
    expect(s.nodes.labelFar).toBe(4) // jamais en dessous de labelNear
    expect(s.nodes.show.leaf).toBe(false)
    expect(s.panels.log).toBe(false)
    expect(s.content.toolsRows).toBe(20)
    expect(s.content.ops.calls).toBe(false)
    expect(s.sessions).toMatchObject({ maxSessions: 1, retentionMin: 10080, autoDiscover: true, pinned: [], hidden: [] })
    expect(s.ai.estimate).toBe(false)
    expect(sanitizeSettings(null)).toEqual(defaultSettings())
    expect(sanitizeSettings('texte')).toEqual(defaultSettings())
  })
  it('sanitizeSettings : onglet de SYNAPTIC LOAD, OUTILS par défaut, SKILLS gardé, valeur inconnue ignorée', () => {
    expect(defaultSettings().content.toolsTab).toBe('tools')
    expect(sanitizeSettings({ content: { toolsTab: 'skills' } }).content.toolsTab).toBe('skills')
    expect(sanitizeSettings({ content: { toolsTab: 'modèles' } }).content.toolsTab).toBe('tools')
    expect(sanitizeSettings({ content: { toolsTab: 3 } }).content.toolsTab).toBe('tools')
  })
  it('display : chartRows auto ou 2..16, liens activés par défaut, logKeep 100..2000, ganttLayout activités ou couloirs', () => {
    expect(defaultSettings().display).toEqual({ chartRows: 'auto', links: true, logKeep: 500, ganttLayout: 'activities', ganttWindowMin: 5, ganttMarks: 4, logShow: allShown() })
    expect(sanitizeSettings({ display: { chartRows: 40, links: 'x', logKeep: 5000 } }).display).toEqual({ chartRows: 16, links: true, logKeep: 2000, ganttLayout: 'activities', ganttWindowMin: 5, ganttMarks: 4, logShow: allShown() })
    expect(sanitizeSettings({ display: { chartRows: 1.6, links: false, logKeep: 30 } }).display).toEqual({ chartRows: 2, links: false, logKeep: 100, ganttLayout: 'activities', ganttWindowMin: 5, ganttMarks: 4, logShow: allShown() })
    expect(sanitizeSettings({ display: { ganttLayout: 'lanes' } }).display.ganttLayout).toBe('lanes')
    expect(sanitizeSettings({ display: { ganttLayout: 'diagonale' } }).display.ganttLayout).toBe('activities')
    expect(sanitizeSettings({ display: { logKeep: 740 } }).display.logKeep).toBe(700)
    expect(sanitizeSettings({ display: { logKeep: 'beaucoup' } }).display.logKeep).toBe(500)
    expect(sanitizeSettings({ display: { chartRows: 'grand' } }).display.chartRows).toBe('auto')
  })
  it('display : fenêtre du Gantt parmi 1/5/10/15/30/60 (5 sinon), repères 0..10 (4 si non numérique)', () => {
    const win = (v: unknown) => sanitizeSettings({ display: { ganttWindowMin: v } }).display.ganttWindowMin
    expect(win(30)).toBe(30)
    expect(win(7)).toBe(5)
    expect(win('10')).toBe(5)
    const marks = (v: unknown) => sanitizeSettings({ display: { ganttMarks: v } }).display.ganttMarks
    expect(marks(0)).toBe(0)
    expect(marks(99)).toBe(10)
    expect(marks(-3)).toBe(0)
    expect(marks(2.6)).toBe(3)
    expect(marks('x')).toBe(4)
  })
  it('commands : défauts, bornes et pas de 20', () => {
    expect(defaultSettings().commands).toEqual({ details: true, maxLines: 200, stop: true })
    expect(sanitizeSettings({ commands: { details: false, maxLines: 5000, stop: 'x' } }).commands).toEqual({ details: false, maxLines: 2000, stop: true })
    expect(sanitizeSettings({ commands: { maxLines: 3 } }).commands.maxLines).toBe(20)
    expect(sanitizeSettings({ commands: { maxLines: 131 } }).commands.maxLines).toBe(140)
    expect(sanitizeSettings({ commands: { maxLines: 'beaucoup' } }).commands.maxLines).toBe(200)
  })
  it('commands : valeurs non finies ou section absente ou mal typée → défauts', () => {
    const d = { details: true, maxLines: 200, stop: true }
    expect(sanitizeSettings({ commands: { maxLines: NaN } }).commands.maxLines).toBe(200)
    expect(sanitizeSettings({ commands: { maxLines: Infinity } }).commands.maxLines).toBe(200)
    expect(sanitizeSettings({ commands: { maxLines: -40 } }).commands.maxLines).toBe(20)
    expect(sanitizeSettings({ commands: 'x' }).commands).toEqual(d)
    expect(sanitizeSettings({}).commands).toEqual(d)
  })
  it('SettingsStore : reset d’une section ou de tout, sur un magasin en mémoire', () => {
    const st = new SettingsStore({ volume: 0.25, sounds: { idle: { sound: 'ping' } } })
    expect(st.value.sounds.idle.sound).toBe('ping')
    st.reset('sounds')
    expect(st.value.sounds.idle.sound).toBe('chime')
    expect(st.value.volume).toBe(0.25)
    st.reset()
    expect(st.value.volume).toBe(defaultSettings().volume)
    expect(new SettingsStore().value).toEqual(defaultSettings())
  })
  it('chaque son proposé est défini ; la gravité détermine l’intrusion par défaut', () => {
    for (const id of SOUND_IDS) expect(PRESETS[id]).toBeDefined()
    expect(PRESETS.none).toEqual([])
    expect(soundDuration('klaxon')).toBeGreaterThan(1.5)
    expect(soundDuration('blip')).toBeLessThan(0.2)
    const d = defaultSettings()
    expect(soundDuration(d.sounds.permission.sound)).toBeGreaterThan(soundDuration(d.sounds.session.sound))
  })
})

describe('événements d’attente', () => {
  it('normalize : permission.requested / completed et session.task_complete', () => {
    const ctx = createContext('s', [])
    expect(normalize({ type: 'permission.requested', timestamp: '2026-11-17T05:00:00Z', data: { requestId: 'r1' } }, ctx)).toMatchObject({ kind: 'wait', phase: 'start', reason: 'permission', requestId: 'r1' })
    expect(normalize({ type: 'permission.completed', data: { requestId: 'r1' } }, ctx)).toMatchObject({ kind: 'wait', phase: 'end', requestId: 'r1' })
    expect(normalize({ type: 'permission.requested', data: {} }, ctx)).toBeNull()
    expect(normalize({ type: 'session.task_complete', data: { success: true, summary: 'texte' } }, ctx)).toEqual(expect.objectContaining({ kind: 'done', success: true }))
    expect(JSON.stringify(normalize({ type: 'session.task_complete', data: { success: false, summary: 'SECRET' } }, ctx))).not.toContain('SECRET')
  })
  it('QUESTION_TOOLS reconnaît les outils qui attendent une réponse', () => {
    expect(QUESTION_TOOLS.test('ask_user')).toBe(true)
    expect(QUESTION_TOOLS.test('vscode_askQuestions')).toBe(true)
    expect(QUESTION_TOOLS.test('view')).toBe(false)
  })
})

describe('AlertManager', () => {
  const NOW = 1_700_000_000_000
  function setup(over: (s: ReturnType<typeof defaultSettings>) => void = () => {}) {
    const store = new Store()
    store.setInfos([info('a'), info('b', { dormant: true })])
    const settings = new SettingsStore()
    settings.update(over)
    const played: string[] = []
    const toasts: string[] = []
    let attention = false
    const changes: AlertView[][] = []
    const sink: AlertSink = { changed: (l) => changes.push(l), toast: (t) => toasts.push(t), attention: (on) => (attention = on) }
    let now = NOW
    const m = new AlertManager(store, settings, { playEvent: (id) => played.push(id) }, sink, () => now)
    return { m, store, settings, played, toasts, changes, advance: (ms: number) => (now += ms), get attention() { return attention } }
  }
  function info(id: string, over: Partial<SessionInfo> = {}): SessionInfo {
    return { id, cwd: '', project: id, lastActivity: NOW, active: true, dormant: false, demo: false, source: sourceOf(id), ...over }
  }
  const perm = (id: string, phase: 'start' | 'end', ts: number, sessionId = 'a'): NeuralEvent => ({ kind: 'wait', sessionId, ts, phase, reason: 'permission', requestId: id })
  const tool = (phase: 'start' | 'end', ts: number, extra: Partial<Extract<NeuralEvent, { kind: 'tool' }>> = {}): NeuralEvent => ({
    kind: 'tool', sessionId: 'a', ts, phase, callId: 'c1', tool: 'ask_user', category: 'system', group: 'ask_user', label: 'q', ...extra
  })

  it('permission : alerte seulement après le délai de grâce ; une permission accordée aussitôt ne fait rien', () => {
    const t = setup()
    t.m.onEvent(perm('r1', 'start', NOW))
    t.m.tick()
    expect(t.played).toEqual([])
    t.advance(1000)
    t.m.onEvent(perm('r1', 'end', NOW + 1000)) // accordée automatiquement en 1 s
    t.advance(5000)
    t.m.tick()
    expect(t.played).toEqual([])
    expect(t.m.list()).toEqual([])
    // une vraie attente
    t.m.onEvent(perm('r2', 'start', NOW + 6000))
    t.advance(3000)
    t.m.tick()
    expect(t.played).toEqual(['permission'])
    expect(t.m.list()).toHaveLength(1)
    expect(t.m.waiting().get('a')).toBe('permission')
    expect(t.attention).toBe(true)
  })
  it('l’alerte critique se répète jusqu’à l’acquittement, puis cesse ; elle se ferme quand l’attente est résolue', () => {
    const t = setup((s) => (s.alert.repeatSec = 10))
    t.m.onEvent(perm('r1', 'start', NOW))
    t.advance(3500)
    t.m.tick()
    expect(t.played).toEqual(['permission'])
    t.advance(5000)
    t.m.tick()
    expect(t.played).toHaveLength(1) // pas encore 10 s
    t.advance(6000)
    t.m.tick()
    expect(t.played).toHaveLength(2)
    t.m.ack()
    expect(t.attention).toBe(false)
    t.advance(60_000)
    t.m.tick()
    expect(t.played).toHaveLength(2) // acquittée : silence
    expect(t.m.waiting().has('a')).toBe(true) // mais la session reste marquée
    t.m.onEvent(perm('r1', 'end', NOW + 70_000))
    t.m.tick()
    expect(t.m.list()).toEqual([])
    expect(t.m.waiting().size).toBe(0)
  })
  it('question (ask_user) : alerte après 0,5 s ; résolue par la fin de l’appel ou par un message de l’utilisateur', () => {
    const t = setup()
    t.m.onEvent(tool('start', NOW))
    t.advance(600)
    t.m.tick()
    expect(t.played).toEqual(['question'])
    t.m.onEvent(tool('end', NOW + 700))
    t.m.tick()
    expect(t.m.list()).toEqual([])
    t.m.onEvent(tool('start', NOW + 800, { callId: 'c2' }))
    t.advance(2000)
    t.m.tick()
    expect(t.m.list()).toHaveLength(1)
    t.m.onEvent({ kind: 'user', sessionId: 'a', ts: NOW + 3000 })
    t.m.tick()
    expect(t.m.list()).toEqual([])
  })
  it('ignore les sessions dormantes et les attentes de l’historique abandonnées', () => {
    const t = setup()
    t.m.onEvent(perm('old', 'start', NOW - 2 * 3_600_000 - 1, 'b')) // session dormante
    t.m.onEvent(perm('stale', 'start', NOW - 7 * 3_600_000)) // ouverte depuis plus de 6 h
    t.m.tick()
    expect(t.played).toEqual([])
    expect(t.m.list()).toEqual([])
  })
  it('un événement désactivé ne sonne pas mais l’alerte visuelle reste', () => {
    const t = setup((s) => (s.sounds.permission.enabled = false))
    t.m.onEvent(perm('r1', 'start', NOW))
    t.advance(4000)
    t.m.tick()
    expect(t.played).toEqual([])
    expect(t.m.list()).toHaveLength(1)
  })
  it('échec, tâche terminée : seulement pour les événements récents, échecs limités à un son / 10 s', () => {
    const t = setup()
    t.m.onEvent(tool('end', NOW - 60_000, { tool: 'powershell', success: false })) // historique
    t.m.onEvent({ kind: 'done', sessionId: 'a', ts: NOW - 60_000, success: true })
    expect(t.played).toEqual([])
    t.m.onEvent(tool('end', NOW - 1000, { tool: 'powershell', success: false }))
    t.m.onEvent(tool('end', NOW - 500, { tool: 'powershell', success: false, callId: 'c2' }))
    expect(t.played).toEqual(['failure'])
    t.m.onEvent({ kind: 'done', sessionId: 'a', ts: NOW - 100, success: true })
    expect(t.played).toEqual(['failure', 'complete'])
    expect(t.toasts.length).toBeGreaterThan(0)
  })
  it('pas d’alerte « en attente » tant qu’une commande ou un sous-agent tourne', () => {
    const t = setup()
    const prog = (state: ProgressInfo['state']): ProgressInfo => ({ sessionId: 'a', items: [], done: 0, total: 0, ratio: 0, etaMs: null, rough: true, state })
    const s = t.store.get('a')
    s.apply({ kind: 'subagent', sessionId: 'a', ts: NOW, phase: 'start', agentId: 'ag', name: 'explore' })
    t.m.onProgress(prog('working'))
    t.m.onProgress(prog('waiting')) // silence prolongé, mais le sous-agent travaille
    expect(t.played).toEqual([])
    s.apply({ kind: 'subagent', sessionId: 'a', ts: NOW + 1, phase: 'end', agentId: 'ag', name: 'explore' })
    s.apply({ kind: 'tool', sessionId: 'a', ts: NOW + 2, phase: 'start', callId: 'b', tool: 'powershell', category: 'command', group: 'powershell', label: 'pnpm build' })
    t.m.onProgress(prog('waiting')) // une commande tourne encore
    expect(t.played).toEqual([])
    s.apply({ kind: 'tool', sessionId: 'a', ts: NOW + 3, phase: 'end', callId: 'b', tool: 'powershell', category: 'command', group: 'powershell', label: 'pnpm build', success: true })
    t.m.onProgress(prog('waiting')) // vraiment en attente
    expect(t.played).toEqual(['idle'])
  })
  it('session en attente (working → waiting), contexte saturé, nouvelle session, objectif atteint', () => {
    const t = setup()
    const prog = (state: ProgressInfo['state']): ProgressInfo => ({ sessionId: 'a', items: [], done: 0, total: 0, ratio: 0, etaMs: null, rough: true, state })
    t.m.onProgress(prog('waiting')) // état initial : rien
    expect(t.played).toEqual([])
    t.m.onProgress(prog('working'))
    t.m.onProgress(prog('waiting'))
    expect(t.played).toEqual(['idle'])

    const s = t.store.get('a')
    s.contextMax = 100
    s.contextUsed = 90
    t.m.tick()
    t.m.tick()
    expect(t.played).toEqual(['idle', 'context']) // une seule fois
    s.contextUsed = 50
    t.m.tick()
    s.contextUsed = 95
    t.m.tick()
    expect(t.played.filter((p) => p === 'context')).toHaveLength(2) // ré-armé après retour sous 75 %

    t.m.onSessions([info('a')]) // première liste : silencieuse
    t.m.onSessions([info('a'), info('c')])
    expect(t.played).toContain('session')
    const before = t.played.length
    t.m.onSessions([info('a'), info('c'), info('d', { dormant: true })]) // dormante : silencieuse
    expect(t.played).toHaveLength(before)

    const est = (state: 'working' | 'done') => ({ sessionId: 'a', startTs: 0, endTs: 1, ratio: 1, state, source: 'plan' as const, modelAt: null, nextAt: null, pending: false })
    t.m.onEstimates([est('done')]) // première réception : référence silencieuse
    expect(t.played).not.toContain('mission')
    t.m.onEstimates([est('working')])
    t.m.onEstimates([est('done')])
    expect(t.played).toContain('mission')
  })
  it('test() simule une attente qui expire seule ; reset() efface tout', () => {
    const t = setup()
    t.m.test('question')
    expect(t.m.list()).toHaveLength(1)
    expect(t.played).toEqual(['question'])
    t.advance(10_000)
    t.m.tick()
    expect(t.m.list()).toEqual([])
    t.m.onEvent(perm('r1', 'start', NOW + 10_000))
    t.advance(14_000)
    t.m.tick()
    expect(t.m.list()).toHaveLength(1)
    t.m.reset()
    expect(t.m.list()).toEqual([])
  })
})

describe('configuration de l’historique de sessions', () => {
  it('selectSessions respecte le nombre maximal et la durée de rétention configurables', () => {
    const now = 10_000_000_000
    const list = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, mtime: now - (i + 1) * 3_600_000 })) // 1 h, 2 h, 3 h, 4 h
    expect(selectSessions(list, now, 2, 5 * 3_600_000).map((c) => c.id)).toEqual(['a', 'b']) // maximum
    expect(selectSessions(list, now, 10, 150 * 60_000).map((c) => c.id)).toEqual(['a', 'b']) // rétention
    expect(selectSessions(list, now, 10, 30 * 60_000)).toEqual([])
    expect(selectSessions(list, now, 0, 5 * 3_600_000)).toEqual([])
  })
  it('sanitizeSettings : la rétention est ramenée au palier le plus proche', () => {
    expect(sanitizeSettings({ sessions: { retentionMin: 100 } }).sessions.retentionMin).toBe(120)
    expect(sanitizeSettings({ sessions: { retentionMin: 0 } }).sessions.retentionMin).toBe(15)
    expect(sanitizeSettings({ sessions: { retentionMin: 'x' } }).sessions.retentionMin).toBe(60)
    expect(sanitizeSettings({}).sessions).toMatchObject({ maxSessions: 5, retentionMin: 60 })
  })
  it('sanitizeSettings : reprise des anciens réglages keepRecent et activeWindowMin', () => {
    expect(sanitizeSettings({ sessions: { keepRecent: 8, activeWindowMin: 240 } }).sessions).toMatchObject({ maxSessions: 8, retentionMin: 240 })
    expect(sanitizeSettings({ sessions: { keepRecent: 0, activeWindowMin: 45 } }).sessions).toMatchObject({ maxSessions: 5, retentionMin: 30 })
    // les nouveaux réglages l'emportent sur les anciens
    expect(sanitizeSettings({ sessions: { keepRecent: 8, maxSessions: 3, activeWindowMin: 240, retentionMin: 1440 } }).sessions).toMatchObject({ maxSessions: 3, retentionMin: 1440 })
  })
  it('retentionText : minutes, heures et jours', () => {
    expect(RETENTION_STEPS.map(retentionText)).toEqual(['15 min', '30 min', '1 h', '2 h', '4 h', '8 h', '12 h', '24 h', '2 j', '3 j', '7 j'])
    expect(retentionText(90)).toBe('1 h 30')
    expect(nearestRetention(2000)).toBe(1440)
  })
})
