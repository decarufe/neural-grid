import { describe, expect, it } from 'vitest'
import { fmt, fmtDur, hmDay } from '../shared/format'
import { describeEvent } from '../src/event-text'

describe('formats et texte des événements', () => {
  it('describeEvent : textes du journal du dashboard', () => {
    const b = { sessionId: 's', ts: 0 }
    expect(describeEvent({ ...b, kind: 'model', model: 'gpt-5', effort: 'high' })).toEqual({ icon: '◆', tone: 'model', text: 'MODEL ⇒ gpt-5 [high]', error: false })
    expect(describeEvent({ ...b, kind: 'user' })?.text).toBe('USER PROMPT RECEIVED')
    expect(describeEvent({ ...b, kind: 'subagent', phase: 'start', agentId: 'a', name: 'explore' })).toMatchObject({ icon: '◈', tone: 'agent', text: 'AGENT SPAWN explore' })
    const tool = { ...b, kind: 'tool' as const, callId: 'c', tool: 'bash', category: 'command' as const, group: 'bash', label: 'pnpm test' }
    expect(describeEvent({ ...tool, phase: 'start' })).toMatchObject({ icon: '❯', tone: 'command', text: 'COMMAND pnpm test' })
    expect(describeEvent({ ...tool, phase: 'end', success: true })).toBeNull()
    expect(describeEvent({ ...tool, phase: 'end', success: false })).toMatchObject({ text: 'FAIL bash pnpm test', error: true })
    expect(describeEvent({ ...b, kind: 'turn', phase: 'start' })).toBeNull()
    expect(describeEvent({ ...b, kind: 'todos', items: [] })).toBeNull()
    expect(describeEvent({ ...b, kind: 'skill', name: 'tdd', trigger: 'user' })).toEqual({ icon: '✦', tone: 'skill', text: 'SKILL tdd · explicite', error: false })
    expect(describeEvent({ ...b, kind: 'skill', name: 'tdd', trigger: 'agent' })?.text).toBe('SKILL tdd · implicite')
    const view = { ...b, kind: 'tool' as const, callId: 'v', tool: 'view', category: 'read' as const, group: 'view', label: 'tdd/SKILL.md', skill: 'tdd' }
    expect(describeEvent({ ...view, phase: 'start' })).toMatchObject({ icon: '✦', tone: 'skill', text: 'SKILL tdd · lu (SKILL.md)' })
  })

  it('describeEvent : commandes d’un appel, une par ligne au début, sur une seule ligne en échec', () => {
    const tool = { kind: 'tool' as const, sessionId: 's', ts: 0, callId: 'c', tool: 'bash', category: 'command' as const, group: 'bash', label: 'cd a && b; c', commands: ['cd a', '&& b', 'c'] }
    expect(describeEvent({ ...tool, phase: 'start' })).toMatchObject({ text: 'COMMAND cd a && b; c', lines: ['COMMAND cd a', '        && b', '        c'] })
    expect(describeEvent({ ...tool, phase: 'end', success: false })).toMatchObject({ text: 'FAIL bash cd a && b; c', lines: ['FAIL bash cd a && b ; c'] })
    expect(describeEvent({ ...tool, commands: undefined, phase: 'start' })?.lines).toBeUndefined()
  })

  it('describeEvent : fin de session, fin de tâche, permission décidée par l’utilisateur, usage', () => {
    const b = { sessionId: 's', ts: 0 }
    expect(describeEvent({ ...b, kind: 'end', reason: 'shutdown' })).toEqual({ icon: '■', tone: 'link', text: 'SESSION END · fermée', error: false })
    expect(describeEvent({ ...b, kind: 'end', reason: 'idle' })?.text).toBe('SESSION END · inactive')
    expect(describeEvent({ ...b, kind: 'done', success: true })).toEqual({ icon: '✔', tone: 'link', text: 'TASK COMPLETE', error: false })
    expect(describeEvent({ ...b, kind: 'done', success: false })).toEqual({ icon: '✗', tone: 'link', text: 'TASK FAILED', error: true })
    const wait = { ...b, kind: 'wait' as const, reason: 'permission' as const, requestId: 'r' }
    expect(describeEvent({ ...wait, phase: 'end', decision: 'approved', byUser: true })).toEqual({ icon: '▶', tone: 'user', text: 'PERMISSION · accordée', error: false })
    expect(describeEvent({ ...wait, phase: 'end', decision: 'denied', byUser: true })?.text).toBe('PERMISSION · refusée')
    expect(describeEvent({ ...wait, phase: 'end', decision: 'cancelled', byUser: true })?.text).toBe('PERMISSION · annulée')
    expect(describeEvent({ ...wait, phase: 'end', byUser: true })?.text).toBe('PERMISSION · répondue')
    // accordée automatiquement (host_policy) ou simple demande : pas de ligne
    expect(describeEvent({ ...wait, phase: 'end', decision: 'approved' })).toBeNull()
    expect(describeEvent({ ...wait, phase: 'start' })).toBeNull()
    const usage = { ...b, kind: 'usage' as const, model: 'claude-opus-5-5', input: 12_000, output: 800, cacheRead: 0, cacheWrite: 0, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0 }
    expect(describeEvent(usage)?.text).toBe('claude-opus-5-5 · in 12.0k · out 800')
    expect(describeEvent({ ...usage, cacheRead: 9000, nanoAiu: 2_500_000_000 })?.text).toBe('claude-opus-5-5 · in 12.0k · out 800 · cache 9.0k · 2.50 AIU')
  })

  it('hmDay préfixe le décalage de jour', () => {
    const now = new Date(2026, 11, 2, 10, 0).getTime()
    expect(hmDay(new Date(2026, 11, 2, 14, 5).getTime(), now)).toBe('14:05')
    expect(hmDay(new Date(2026, 11, 3, 1, 30).getTime(), now)).toBe('+1j 01:30')
  })

  it('fmt et fmtDur : non-régression', () => {
    expect(fmt(1500)).toBe('1.5k')
    expect(fmtDur(3_725_000)).toBe('1h 02m')
  })
})
