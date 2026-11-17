import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NeuralEvent } from '../shared/types'
import { createContext, normalize } from '../electron/normalize'
import { buildEstimate, MissionTracker, parseObjective } from '../electron/mission'
import { buildPrompt, cleanupSession, copilotArgs, ModelEstimator, parseEstimateReply, resolveCopilot } from '../electron/estimator'

describe('mission : autopilot / goal', () => {
  const OBJ = {
    version: 1,
    nextId: 3,
    current: {
      id: 2, objective: 'Migrer le module X', status: 'active', autopilotOrigin: 'objective', turnCount: 33, tokenCount: 18_829_269,
      creditCountNanoAiu: '619083970000', createdAt: '2026-11-17T05:13:36.574Z', updatedAt: '2026-11-17T13:53:31.287Z'
    }
  }
  it('normalize : session.mode_changed', () => {
    const ctx = createContext('s', [])
    expect(normalize({ type: 'session.mode_changed', timestamp: '2026-11-17T05:00:00Z', data: { previousMode: 'plan', newMode: 'autopilot' } }, ctx)).toMatchObject({ kind: 'mode', mode: 'autopilot' })
    expect(normalize({ type: 'session.mode_changed', data: { newMode: 'inconnu' } }, ctx)).toBeNull()
  })
  it('parseObjective lit début, statut, tours, tokens et crédits', () => {
    const o = parseObjective(OBJ)!
    expect(o).toMatchObject({ status: 'active', turns: 33, tokens: 18_829_269, nanoAiu: 619083970000 })
    expect(o.createdAt).toBe(Date.parse('2026-11-17T05:13:36.574Z'))
    expect(parseObjective({})).toBeNull()
    expect(parseObjective({ current: { createdAt: 'pas une date' } })).toBeNull()
  })
  it('une session est « longue » avec un objectif ou en autopilot', () => {
    const m = new MissionTracker()
    expect(m.qualifies).toBe(false)
    m.onEvent({ kind: 'mode', sessionId: 's', ts: 1000, mode: 'autopilot' })
    expect(m.qualifies).toBe(true)
    expect(m.startTs).toBe(1000)
    m.onEvent({ kind: 'mode', sessionId: 's', ts: 2000, mode: 'interactive' })
    expect(m.qualifies).toBe(false)
    m.setObjective(parseObjective(OBJ))
    expect(m.qualifies).toBe(true)
    expect(m.startTs).toBe(Date.parse('2026-11-17T05:13:36.574Z')) // le début de l'objectif prime
  })
  it('compte l’activité récente (fenêtre de 10 min)', () => {
    const m = new MissionTracker()
    const tool = (ts: number): NeuralEvent => ({ kind: 'tool', sessionId: 's', ts, phase: 'start', callId: 'c' + ts, tool: 'x', category: 'edit', group: 'edit', label: 'a' })
    m.onEvent(tool(1_000))
    m.onEvent(tool(900_000))
    m.onEvent(tool(1_000_000))
    expect(m.tools).toBe(3)
    expect(m.edits).toBe(3)
    expect(m.recentTools(1_000_000)).toBe(2)
  })

  const base = (over: Partial<Parameters<typeof buildEstimate>[0]> = {}) => {
    const tracker = new MissionTracker()
    tracker.setObjective(parseObjective(OBJ))
    return { sessionId: 's', tracker, plan: null, model: null, now: Date.parse('2026-11-17T09:13:36.574Z'), dormant: false, nextAt: null, pending: false, ...over }
  }
  it('buildEstimate : aucune session longue → null', () => {
    expect(buildEstimate(base({ tracker: new MissionTracker() }))).toBeNull()
  })
  it('buildEstimate : estimation du modèle extrapolée dans le temps', () => {
    const at = Date.parse('2026-11-17T09:00:00Z')
    const model = { at, progress: 0.4, remainingMs: 100 * 60_000 }
    const e0 = buildEstimate(base({ model, now: at }))!
    expect(e0).toMatchObject({ source: 'model', ratio: 0.4, endTs: at + 100 * 60_000, modelAt: at })
    const e1 = buildEstimate(base({ model, now: at + 50 * 60_000 }))!
    expect(e1.ratio).toBeCloseTo(0.7, 5) // à mi-chemin du temps restant
    const late = buildEstimate(base({ model, now: at + 500 * 60_000 }))!
    expect(late.ratio).toBeLessThanOrEqual(0.98) // dépassée : jamais 100 % tant que l'objectif n'est pas atteint
  })
  it('buildEstimate : plan.md sinon heuristique', () => {
    const plan = { sessionId: 's', items: [], done: 2, total: 4, ratio: 0.5, etaMs: 3_600_000, rough: false, state: 'working' as const }
    const e = buildEstimate(base({ plan }))!
    expect(e).toMatchObject({ source: 'plan', ratio: 0.5 })
    expect(e.endTs).toBe(base().now + 3_600_000)
    const rough = buildEstimate(base({ plan: { ...plan, rough: true } }))!
    expect(rough.source).toBe('heuristic')
    expect(buildEstimate(base())!.endTs).toBeNull()
  })
  it('buildEstimate : objectif atteint → 100 % et fin réelle', () => {
    const tracker = new MissionTracker()
    tracker.setObjective(parseObjective({ current: { ...OBJ.current, status: 'completed' } }))
    const e = buildEstimate(base({ tracker }))!
    expect(e).toMatchObject({ state: 'done', ratio: 1, endTs: Date.parse('2026-11-17T13:53:31.287Z'), nextAt: null })
  })
  it('buildEstimate : session dormante → en attente', () => {
    expect(buildEstimate(base({ dormant: true }))!.state).toBe('waiting')
  })
})

describe('estimateur par modèle', () => {
  const EMPTY = { objective: '', elapsedMs: 0, turns: 0, tokens: 0, credits: 0, tools: 0, recentTools: 0, edits: 0, runs: 0, runFails: 0, plan: [], previous: null, now: 0 }
  const ok = async () => '{"progress": 25, "remainingMinutes": 60}'

  it('parseEstimateReply : bloc markdown, texte autour, bornes', () => {
    expect(parseEstimateReply('```json\n{"progress": 40, "remainingMinutes": 90}\n```')).toEqual({ progress: 0.4, remainingMs: 90 * 60_000 })
    expect(parseEstimateReply('Voici : {"progress": 150, "remainingMinutes": -5} merci')).toEqual({ progress: 1, remainingMs: 0 })
    expect(parseEstimateReply('{"progress": 10, "remainingMinutes": 999999}')!.remainingMs).toBe(7 * 24 * 60 * 60_000)
    expect(parseEstimateReply('pas de json')).toBeNull()
    expect(parseEstimateReply('{"progress": "x", "remainingMinutes": 3}')).toBeNull()
  })
  it('buildPrompt : objectif, compteurs et plan ; borné en taille', () => {
    const p = buildPrompt({
      ...EMPTY, objective: 'Migrer le module X', elapsedMs: 3 * 3_600_000, turns: 33, tokens: 2_000_000, credits: 61.9, tools: 120, recentTools: 8, edits: 14, runs: 5, runFails: 1,
      plan: [{ text: 'Étape A', done: true }, { text: 'Étape B', done: false }], previous: { at: 0, progress: 0.3, remainingMs: 120 * 60_000 }, now: 20 * 60_000
    })
    expect(p).toContain('Migrer le module X')
    expect(p).toContain('3 h 00 min')
    expect(p).toContain('(1/2 done)')
    expect(p).toContain('[x] Étape A')
    expect(p).toContain('30% done')
    expect(buildPrompt(EMPTY)).toContain('(not available)')
    const long = buildPrompt({ ...EMPTY, objective: 'x'.repeat(5000), plan: Array.from({ length: 50 }, (_, i) => ({ text: 'p' + i, done: false })) })
    expect(long.length).toBeLessThan(4000)
  })

  it('première demande aussitôt, puis toutes les 10 minutes ; seulement si la session est active', async () => {
    let now = 1_000_000
    const calls: string[] = []
    const est = new ModelEstimator({ enabled: true, now: () => now, run: async (_p, sid) => (calls.push(sid), ok()) })
    est.tick('s', false, () => 'prompt')
    await est.idle()
    expect(calls).toHaveLength(0) // inactive : aucun appel (et aucun coût)
    est.tick('s', true, () => 'prompt')
    expect(est.get('s').pending).toBe(true)
    await est.idle()
    expect(calls).toHaveLength(1)
    expect(est.get('s')).toMatchObject({ pending: false, nextAt: now + 10 * 60_000, est: { at: now, progress: 0.25, remainingMs: 60 * 60_000 } })
    now += 5 * 60_000
    est.tick('s', true, () => 'prompt')
    await est.idle()
    expect(calls).toHaveLength(1)
    now += 5 * 60_000
    est.tick('s', true, () => 'prompt')
    await est.idle()
    expect(calls).toHaveLength(2)
    expect(est.ignored.has(calls[0]) && est.ignored.has(calls[1])).toBe(true) // sessions créées par nos appels : masquées
    expect(calls[0]).not.toBe(calls[1])
  })
  it('échec : conserve l’estimation précédente et réessaie avec un délai croissant', async () => {
    let now = 0
    let fail = false
    const est = new ModelEstimator({ enabled: true, now: () => now, run: async () => (fail ? Promise.reject(new Error('quota')) : ok()) })
    est.tick('s', true, () => 'p')
    await est.idle()
    const first = est.get('s').est
    now += 10 * 60_000
    fail = true
    est.tick('s', true, () => 'p')
    await est.idle()
    expect(est.get('s').est).toEqual(first)
    expect(est.get('s').nextAt).toBe(now + 60_000)
    now += 60_000
    est.tick('s', true, () => 'p')
    await est.idle()
    expect(est.get('s').nextAt).toBe(now + 120_000)
  })
  it('réponse illisible = échec ; désactivé = aucun appel ; rien à estimer = aucun appel', async () => {
    let n = 0
    const bad = new ModelEstimator({ enabled: true, run: async () => (n++, 'bof') })
    bad.tick('s', true, () => 'p')
    await bad.idle()
    expect(bad.get('s').est).toBeNull()
    const off = new ModelEstimator({ enabled: false, run: async () => (n++, ok()) })
    off.tick('s', true, () => 'p')
    await off.idle()
    expect(off.get('s').nextAt).toBeNull()
    const none = new ModelEstimator({ enabled: true, run: async () => (n++, ok()) })
    none.tick('s', true, () => null)
    await none.idle()
    expect(n).toBe(1) // seul « bad » a appelé le modèle
  })
  it('les demandes sont exécutées une à la fois', async () => {
    let running = 0
    let max = 0
    const est = new ModelEstimator({
      enabled: true,
      run: async () => {
        max = Math.max(max, ++running)
        await new Promise((r) => setTimeout(r, 5))
        running--
        return ok()
      }
    })
    for (const id of ['a', 'b', 'c']) est.tick(id, true, () => 'p')
    await est.idle()
    expect(max).toBe(1)
    expect(est.get('c').est).not.toBeNull()
  })

  it('copilotArgs : invite en un seul argument, outils restreints, plafond de crédits', () => {
    const prompt = 'ligne 1\n"; calc.exe & echo $(whoami)'
    const a = copilotArgs(prompt, '00000000-0000-4000-8000-000000000000', 'claude-haiku-4.5')
    expect(a[a.indexOf('-p') + 1]).toBe(prompt)
    expect(a.slice(a.indexOf('--available-tools'), a.indexOf('--available-tools') + 2)).toEqual(['--available-tools', 'view'])
    expect(a).toContain('--max-ai-credits')
    expect(a).toContain('--no-ask-user')
    expect(a).toContain('--session-id')
  })
  it('resolveCopilot (Windows) : node + npm-loader.js à côté du shim, sans shell', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ng-cp-'))
    writeFileSync(join(dir, 'copilot.cmd'), '@echo off')
    expect(resolveCopilot({ PATH: dir }, 'win32')).toBeNull() // loader absent
    mkdirSync(join(dir, 'node_modules', '@github', 'copilot'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', '@github', 'copilot', 'npm-loader.js'), '')
    const r = resolveCopilot({ PATH: dir }, 'win32')!
    expect(r.prefix).toEqual([join(dir, 'node_modules', '@github', 'copilot', 'npm-loader.js')])
    expect(r.file).toBe('node')
    expect(resolveCopilot({ PATH: join(dir, 'vide') }, 'win32')).toBeNull()
  })
  it('cleanupSession : ne supprime que le dossier <uuid> d’une session dans session-state', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ng-home-'))
    const id = '123e4567-e89b-42d3-a456-426614174000'
    mkdirSync(join(home, 'session-state', id), { recursive: true })
    writeFileSync(join(home, 'session-state', id, 'events.jsonl'), '{}')
    mkdirSync(join(home, 'session-state', 'autre-session'), { recursive: true })
    expect(await cleanupSession(home, '..')).toBe(false)
    expect(await cleanupSession(home, '../..')).toBe(false)
    expect(await cleanupSession(home, 'autre-session')).toBe(false)
    expect(existsSync(join(home, 'session-state', 'autre-session'))).toBe(true)
    expect(await cleanupSession(home, id)).toBe(true)
    expect(existsSync(join(home, 'session-state', id))).toBe(false)
    expect(existsSync(join(home, 'session-state'))).toBe(true)
  })
})
