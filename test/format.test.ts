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
