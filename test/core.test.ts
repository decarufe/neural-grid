import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyTool, patchFiles } from '../electron/classify'
import { createContext, normalize } from '../electron/normalize'
import { LineTailer } from '../electron/tail'
import { parsePlan, ProgressEstimator } from '../electron/progress'

const MCP = ['Context7', 'playwright', 'azure-devops']

describe('classifyTool', () => {
  it('commandes shell', () => {
    const c = classifyTool('powershell', { command: 'npm test -- --watch=false', description: 'x' })
    expect(c.category).toBe('command')
    expect(c.label).toBe('npm test -- --watch=false')
  })
  it('éditions avec chemin', () => {
    const c = classifyTool('edit', { path: 'D:\\git\\app\\src\\index.ts', old_str: 'a', new_str: 'b' })
    expect(c.category).toBe('edit')
    expect(c.files).toEqual(['D:\\git\\app\\src\\index.ts'])
    expect(c.label).toBe('src/index.ts')
  })
  it('apply_patch en texte brut', () => {
    const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Add File: src/b.ts\n+z\n*** End Patch'
    const c = classifyTool('apply_patch', patch)
    expect(c.category).toBe('edit')
    expect(c.files).toEqual(['src/a.ts', 'src/b.ts'])
  })
  it('skill', () => {
    expect(classifyTool('skill', { skill: 'dataviz' })).toMatchObject({ category: 'skill', group: 'dataviz' })
  })
  it('MCP déclaré (insensible à la casse)', () => {
    expect(classifyTool('context7-query-docs', {}, MCP)).toMatchObject({ category: 'mcp', group: 'context7', label: 'query-docs' })
    expect(classifyTool('azure-devops-wit_get_work_item', {}, MCP)).toMatchObject({ category: 'mcp', group: 'azure-devops' })
  })
  it('MCP non déclaré par heuristique', () => {
    expect(classifyTool('github-mcp-server-search_code', {}, MCP)).toMatchObject({ category: 'mcp', group: 'github-mcp-server', label: 'search_code' })
    expect(classifyTool('mcp__neon__run_sql', {})).toMatchObject({ category: 'mcp', group: 'neon', label: 'run_sql' })
  })
  it('lecture, web, sous-agents', () => {
    expect(classifyTool('grep', { pattern: 'foo' }).category).toBe('read')
    expect(classifyTool('web_fetch', { url: 'https://example.com/a' })).toMatchObject({ category: 'web', label: 'example.com' })
    expect(classifyTool('task', { name: 'explorer', prompt: 'secret' })).toMatchObject({ category: 'subagent', label: 'explorer' })
  })
  it('patchFiles format diff unifié', () => {
    expect(patchFiles('--- a/x.ts\n+++ b/x.ts\n@@')).toEqual(['x.ts'])
  })
})

describe('normalize', () => {
  it('usage_record → crédits et contexte', () => {
    const ctx = createContext('s1', MCP)
    const e = normalize(
      {
        type: 'session.usage_record',
        timestamp: '2026-11-17T02:55:45Z',
        data: {
          usage: {
            model: 'claude-sonnet-5.5', inputTokens: 66303, outputTokens: 120, cacheReadTokens: 60000,
            maxPromptTokens: 272000, cost: 1, copilotUsage: { totalNanoAiu: 850276000 }
          }
        }
      },
      ctx
    )
    expect(e).toMatchObject({ kind: 'usage', nanoAiu: 850276000, input: 66303, maxPrompt: 272000, premium: 1 })
  })
  it('associe start et complete, sans fuite de contenu', () => {
    const ctx = createContext('s1', MCP)
    const start = normalize(
      { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'edit', arguments: { path: 'a.ts', old_str: 'SECRET', new_str: 'SECRET2' } } },
      ctx
    )
    const end = normalize({ type: 'tool.execution_complete', data: { toolCallId: 'c1', success: false, result: { content: 'SECRET3' } } }, ctx)
    expect(start).toMatchObject({ kind: 'tool', phase: 'start', category: 'edit', files: ['a.ts'] })
    expect(end).toMatchObject({ kind: 'tool', phase: 'end', success: false, category: 'edit' })
    expect(JSON.stringify([start, end])).not.toContain('SECRET')
  })
  it('user.message ne transporte pas le texte', () => {
    const e = normalize({ type: 'user.message', data: { content: 'mot de passe', transformedContent: 'x' } }, createContext('s', []))
    expect(JSON.stringify(e)).not.toContain('passe')
  })
  it('checkpoint', () => {
    const e = normalize(
      {
        type: 'session.usage_checkpoint',
        data: {
          totalNanoAiu: 181160813000, totalPremiumRequests: 3,
          accountingSnapshot: { codeChanges: { linesAdded: 585, linesRemoved: 2, filesModifiedCount: 2, filesModified: ['x'] } }
        }
      },
      createContext('s', [])
    )
    expect(e).toMatchObject({ kind: 'checkpoint', totalNanoAiu: 181160813000, premiumRequests: 3, linesAdded: 585, filesModified: 2 })
  })
  it('ignore les types inconnus', () => {
    expect(normalize({ type: 'model.messages_snapshot', data: {} }, createContext('s', []))).toBeNull()
  })
})

describe('LineTailer', () => {
  it('gère les lignes partielles et la troncature', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ng-'))
    const f = join(dir, 'events.jsonl')
    writeFileSync(f, '{"a":1}\n{"b":')
    const t = new LineTailer(f)
    expect(await t.read()).toEqual(['{"a":1}'])
    appendFileSync(f, '2}\n')
    expect(await t.read()).toEqual(['{"b":2}'])
    expect(await t.read()).toEqual([])
    writeFileSync(f, '{"c":3}\n')
    expect(await t.read()).toEqual(['{"c":3}'])
  })
  it('fichier absent → aucune ligne', async () => {
    expect(await new LineTailer(join(tmpdir(), 'nope-' + Date.now())).read()).toEqual([])
  })
})

describe('progression', () => {
  it('parsePlan', () => {
    const items = parsePlan('# Plan\n- [x] Étape **une**\n- [ ] Étape deux\n1. [X] trois\n* [ ] quatre\ntexte')
    expect(items.map((i) => i.done)).toEqual([true, false, true, false])
    expect(items[0].text).toBe('Étape une')
  })
  it('ETA basé sur la durée des étapes', () => {
    const p = new ProgressEstimator('s')
    const t0 = 1_000_000
    p.onEvent({ kind: 'user', sessionId: 's', ts: t0 })
    p.setPlan('- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d', t0)
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 1000, phase: 'start' })
    p.setPlan('- [x] a\n- [ ] b\n- [ ] c\n- [ ] d', t0 + 60_000)
    p.setPlan('- [x] a\n- [x] b\n- [ ] c\n- [ ] d', t0 + 120_000)
    const s = p.snapshot(t0 + 120_000)
    expect(s.ratio).toBe(0.5)
    expect(s.state).toBe('working')
    expect(s.etaMs).toBeGreaterThan(100_000)
    expect(s.etaMs).toBeLessThan(140_000)
  })
  it('sans plan : heuristique par phases, puis attente', () => {
    const p = new ProgressEstimator('s')
    const t0 = 2_000_000
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0, phase: 'start' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 1000, phase: 'start', callId: '1', tool: 'edit', category: 'edit', group: 'edit', label: 'a.ts' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 2000, phase: 'start', callId: '2', tool: 'powershell', category: 'command', group: 'powershell', label: 'npm test' })
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 3000, phase: 'end' })
    const working = p.snapshot(t0 + 4000)
    expect(working.rough).toBe(true)
    expect(working.phase).toBe('vérification')
    const idle = p.snapshot(t0 + 120_000)
    expect(idle.state).toBe('waiting')
    expect(idle.ratio).toBe(1)
  })
})
