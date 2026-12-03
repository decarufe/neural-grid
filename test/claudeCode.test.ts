import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NeuralEvent } from '../shared/types'
import { ClaudeParser, claudeRoot, listClaudeAgents, listClaudeFiles, readClaudeMeta } from '../electron/claudeCode'

// Extraits synthétiques et anonymisés : aucune donnée de transcript réel.
const L = {
  first: JSON.stringify({ type: 'user', sessionId: 's1', cwd: 'C:\\w\\demo', version: '2.1.334', timestamp: '2026-12-02T10:00:00.000Z', message: { role: 'user', content: 'Bonjour' }, uuid: 'u1' }),
  cmd: JSON.stringify({ type: 'user', timestamp: '2026-12-02T10:00:01.000Z', message: { role: 'user', content: '<command-name>/superpowers:brainstorming</command-name>\n<command-message>…</command-message>' } }),
  a1: (blocks: unknown[], extra: object = {}) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T10:00:02.000Z', attributionSkill: 'superpowers:brainstorming', effort: 'high', message: { id: 'msg_1', model: 'claude-opus-5-5', content: blocks, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 60 } } }, ...extra }),
  result: (id: string, err = false) => JSON.stringify({ type: 'user', timestamp: '2026-12-02T10:00:09.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'SECRET-RESULT', ...(err ? { is_error: true } : {}) }] } }),
  title: JSON.stringify({ type: 'ai-title', aiTitle: 'Refonte du parseur', sessionId: 's1' })
}

const kinds = (ev: NeuralEvent[]) => ev.map((e) => e.kind)

describe('ClaudeParser', () => {
  it('session, puis utilisateur', () => {
    const ev = new ClaudeParser('cc:s1').parse(L.first)
    expect(kinds(ev)).toEqual(['session', 'user'])
    expect(ev[0]).toMatchObject({ sessionId: 'cc:s1', cwd: 'C:\\w\\demo', project: 'demo', version: '2.1.334', ts: Date.parse('2026-12-02T10:00:00.000Z') })
  })

  it('la session n’est émise qu’une fois', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.first)
    expect(kinds(p.parse(L.first))).toEqual(['user'])
  })

  it('une réponse sur plusieurs lignes ne compte ses tokens qu’une fois', () => {
    const p = new ClaudeParser('cc:s1')
    const a = p.parse(L.a1([{ type: 'text', text: 'x' }]))
    const b = p.parse(L.a1([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }]))
    const usages = [...a, ...b].filter((e) => e.kind === 'usage')
    expect(usages).toHaveLength(1)
    expect(usages[0]).toMatchObject({ model: 'claude-opus-5-5', input: 1110, cacheRead: 1000, cacheWrite: 100, cacheWrite1h: 60, output: 50, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, bySkill: 'superpowers:brainstorming' })
    expect(a.find((e) => e.kind === 'model')).toMatchObject({ model: 'claude-opus-5-5', effort: 'high' })
    expect(b.find((e) => e.kind === 'model')).toBeUndefined()
  })

  it('un nouveau parseur (rejeu) a un nouvel ensemble d’ids', () => {
    const line = L.a1([{ type: 'text', text: 'x' }])
    const p1 = new ClaudeParser('cc:s1')
    expect(p1.parse(line).filter((e) => e.kind === 'usage')).toHaveLength(1)
    expect(p1.parse(line).filter((e) => e.kind === 'usage')).toHaveLength(0)
    expect(new ClaudeParser('cc:s1').parse(line).filter((e) => e.kind === 'usage')).toHaveLength(1)
  })

  it('usage hors de tout skill : bySkill vide ; cacheWrite1h absent → 0', () => {
    const line = JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T10:00:02.000Z', message: { id: 'm2', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 3, output_tokens: 4 } } })
    expect(new ClaudeParser('cc:s1').parse(line).find((e) => e.kind === 'usage')).toMatchObject({ input: 3, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 4, bySkill: '' })
  })

  it('modèle : émis au changement seulement, jamais pour <synthetic>', () => {
    const p = new ClaudeParser('cc:s1')
    const line = (id: string, model: string) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T10:00:02.000Z', message: { id, model, content: [] } })
    const models = [line('a', 'claude-opus-5-5'), line('b', '<synthetic>'), line('c', 'claude-opus-5-5'), line('d', 'claude-sonnet-5')]
      .flatMap((l) => p.parse(l))
      .filter((e) => e.kind === 'model')
    expect(models.map((e) => (e.kind === 'model' ? e.model : ''))).toEqual(['claude-opus-5-5', 'claude-sonnet-5'])
  })

  it('outil : start classé et attribué, end avec succès ou échec, sans le résultat', () => {
    const p = new ClaudeParser('cc:s1')
    const start = p.parse(L.a1([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }])).find((e) => e.kind === 'tool')
    expect(start).toMatchObject({ phase: 'start', callId: 't1', tool: 'Bash', category: 'command', run: 'unit', bySkill: 'superpowers:brainstorming', model: 'claude-opus-5-5' })
    const end = p.parse(L.result('t1', true))
    expect(end).toEqual([expect.objectContaining({ kind: 'tool', phase: 'end', callId: 't1', success: false, category: 'command', tool: 'Bash' })])
    expect(JSON.stringify(end)).not.toContain('SECRET-RESULT')
    p.parse(L.a1([{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: 'C:\\w\\demo\\a.ts' } }]))
    expect(p.parse(L.result('t9'))).toEqual([expect.objectContaining({ phase: 'end', callId: 't9', success: true, category: 'read' })])
  })

  it('résultat d’un appel inconnu : rien', () => {
    expect(new ClaudeParser('cc:s1').parse(L.result('inconnu'))).toEqual([])
  })

  it('outil Skill → skill implicite ; commande /X suivie d’une réponse attribuée → skill explicite', () => {
    const p = new ClaudeParser('cc:s1')
    expect(p.parse(L.cmd).filter((e) => e.kind === 'skill')).toEqual([])
    const ev = p.parse(L.a1([{ type: 'tool_use', id: 't2', name: 'Skill', input: { skill: 'tdd' } }]))
    const skills = ev.filter((e) => e.kind === 'skill')
    expect(skills).toEqual([
      expect.objectContaining({ name: 'superpowers:brainstorming', trigger: 'user' }),
      expect.objectContaining({ name: 'tdd', trigger: 'agent' })
    ])
    // émis une seule fois
    expect(p.parse(L.a1([{ type: 'text', text: 'y' }], { message: { id: 'msg_x', model: 'claude-opus-5-5', content: [] } })).filter((e) => e.kind === 'skill')).toEqual([])
  })

  it('commande /X : l’expansion isMeta et les résultats d’outils n’abandonnent pas l’attente', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.cmd)
    p.parse(JSON.stringify({ type: 'user', isMeta: true, timestamp: '2026-12-02T10:00:01.500Z', message: { role: 'user', content: [{ type: 'text', text: 'contenu du skill' }] } }))
    p.parse(L.result('zz'))
    expect(p.parse(L.a1([])).filter((e) => e.kind === 'skill')).toEqual([expect.objectContaining({ name: 'superpowers:brainstorming', trigger: 'user' })])
  })

  it('commande /clear sans réponse attribuée : aucun skill', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(JSON.stringify({ type: 'user', timestamp: 't', message: { role: 'user', content: '<command-name>/clear</command-name>' } }))
    expect(p.parse(L.first).filter((e) => e.kind === 'skill')).toEqual([])
  })

  it('commande abandonnée au message utilisateur suivant', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.cmd)
    p.parse(L.first)
    expect(p.parse(L.a1([])).filter((e) => e.kind === 'skill')).toEqual([])
  })

  it('TodoWrite → todos, titres tronqués et statuts', () => {
    const ev = new ClaudeParser('cc:s1').parse(L.a1([{ type: 'tool_use', id: 't3', name: 'TodoWrite', input: { todos: [{ content: 'a'.repeat(200), status: 'completed', activeForm: 'x' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }] } }]))
    const t = ev.find((e) => e.kind === 'todos')
    expect(t?.kind).toBe('todos')
    if (t?.kind !== 'todos') return
    expect(t.items.map((i) => [i.title.length, i.status])).toEqual([[120, 'done'], [1, 'in_progress'], [1, 'pending']])
    expect(ev.find((e) => e.kind === 'tool')).toMatchObject({ category: 'system' })
  })

  it('TodoWrite d’un sous-agent : la liste de todos de la session n’est pas remplacée', () => {
    const p = new ClaudeParser('cc:s1')
    const input = { todos: [{ content: 'tâche du sous-agent', status: 'in_progress' }] }
    const sub = p.parse(L.a1([{ type: 'tool_use', id: 'tT', name: 'TodoWrite', input }], { isSidechain: true, agentId: 'ag1' }), 'ag1')
    expect(sub.find((e) => e.kind === 'todos')).toBeUndefined()
    expect(sub.find((e) => e.kind === 'tool')).toMatchObject({ agentId: 'ag1', tool: 'TodoWrite' })
    const side = p.parse(L.a1([{ type: 'tool_use', id: 'tU', name: 'TodoWrite', input }], { isSidechain: true, agentId: 'ag2' }))
    expect(side.find((e) => e.kind === 'todos')).toBeUndefined()
  })

  it('ligne de sous-agent et lien avec l’appel Agent du parent', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.a1([{ type: 'tool_use', id: 'tA', name: 'Agent', input: { subagent_type: 'Explore' } }]))
    expect(p.linkAgent({ agentId: 'ag1', name: 'Explore', toolUseId: 'tA', model: 'claude-haiku-5-5' }, 5)).toEqual([
      expect.objectContaining({ kind: 'subagent', phase: 'start', agentId: 'ag1', name: 'Explore', model: 'claude-haiku-5-5', ts: 5 })
    ])
    expect(p.linkAgent({ agentId: 'ag1', name: 'Explore', toolUseId: 'tA' }, 6)).toEqual([])
    const sub = p.parse(L.a1([{ type: 'text', text: 'x' }], { isSidechain: true, agentId: 'ag1', message: { id: 'msg_s', model: 'claude-haiku-5-5', content: [], usage: { input_tokens: 1, output_tokens: 1 } } }), 'ag1')
    expect(sub.find((e) => e.kind === 'usage')).toMatchObject({ agentId: 'ag1', model: 'claude-haiku-5-5' })
    // le modèle d'un sous-agent ne change pas celui de la session
    expect(sub.find((e) => e.kind === 'model')).toBeUndefined()
    const end = p.parse(L.result('tA'))
    expect(kinds(end)).toEqual(['tool', 'subagent'])
    expect(end[1]).toMatchObject({ phase: 'end', agentId: 'ag1', name: 'Explore' })
  })

  it('isSidechain sans agentId passé : agentId de la ligne', () => {
    const p = new ClaudeParser('cc:s1')
    const ev = p.parse(L.a1([{ type: 'tool_use', id: 'tS', name: 'Grep', input: { pattern: 'x' } }], { isSidechain: true, agentId: 'ag2' }))
    expect(ev.find((e) => e.kind === 'usage')).toMatchObject({ agentId: 'ag2' })
    expect(ev.find((e) => e.kind === 'tool')).toMatchObject({ agentId: 'ag2' })
  })

  it('lien de sous-agent après son résultat : fin immédiate', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.a1([{ type: 'tool_use', id: 'tB', name: 'Agent', input: { subagent_type: 'Plan' } }]))
    expect(kinds(p.parse(L.result('tB')))).toEqual(['tool'])
    const ev = p.linkAgent({ agentId: 'ag3', name: 'Plan', toolUseId: 'tB' }, 7)
    expect(ev.map((e) => (e.kind === 'subagent' ? e.phase : e.kind))).toEqual(['start', 'end'])
  })

  it('titre, lignes ignorées, ligne illisible ou coupée', () => {
    const p = new ClaudeParser('cc:s1')
    for (const l of [L.title, '{"type":"api-request","body":"x"}', '{"type":"api-request-blob"}', '{"type":"file-history-snapshot"}', '{"type":"attachment","cwd":"C:\\\\w"}', '{"type":"system","cwd":"C:\\\\w"}', '{"type":"assistant","mess', '', 'null', '42'])
      expect(p.parse(l)).toEqual([])
  })

  it('une ligne coupée n’empêche pas la suivante d’être lue', () => {
    const p = new ClaudeParser('cc:s1')
    const full = L.a1([{ type: 'text', text: 'x' }])
    expect(p.parse(full.slice(0, 40))).toEqual([])
    expect(p.parse(full).filter((e) => e.kind === 'usage')).toHaveLength(1)
  })

  it('aucun événement « wait » (permission non observable)', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.a1([{ type: 'tool_use', id: 'tP', name: 'Bash', input: { command: 'ls' } }]))
    const ev = p.parse(JSON.stringify({ type: 'user', permissionDecision: 'allow', timestamp: '2026-12-02T10:00:09.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tP', content: 'x' }] } }))
    expect(kinds(ev)).toEqual(['tool'])
  })

  it('ne conserve jamais le texte des messages', () => {
    const ev = new ClaudeParser('cc:s1').parse(JSON.stringify({ type: 'user', cwd: 'C:\\w', timestamp: 't', message: { role: 'user', content: 'MOT-DE-PASSE-123' } }))
    expect(kinds(ev)).toEqual(['session', 'user'])
    expect(JSON.stringify(ev)).not.toContain('MOT-DE-PASSE')
    const ev2 = new ClaudeParser('cc:s1').parse(L.a1([{ type: 'thinking', thinking: 'PENSEE-SECRETE' }, { type: 'text', text: 'TEXTE-SECRET' }]))
    expect(JSON.stringify(ev2)).not.toMatch(/SECRETE?/)
  })
})

describe('ClaudeParser : intervalles de temps (spans)', () => {
  const T = Date.parse('2026-12-02T10:00:00.000Z')
  const at = (ms: number) => new Date(T + ms).toISOString()
  const userAt = (ms: number) => JSON.stringify({ type: 'user', timestamp: at(ms), message: { role: 'user', content: 'Bonjour' } })
  const resultAt = (ms: number, id: string) => JSON.stringify({ type: 'user', timestamp: at(ms), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] } })
  const assistantAt = (ms: number, id: string, block: unknown, extra: object = {}) =>
    JSON.stringify({ type: 'assistant', timestamp: at(ms), message: { id, model: 'claude-opus-5-5', content: [block] }, ...extra })
  const spans = (ev: NeuralEvent[]) => ev.filter((e) => e.kind === 'span')

  it('un tour : réflexion, texte et tool_use donnent think puis io ; après le tool_result, io jusqu’au bloc suivant', () => {
    const p = new ClaudeParser('cc:s1')
    const ev = [
      userAt(0),
      assistantAt(4000, 'm1', { type: 'thinking', thinking: 'x' }),
      assistantAt(4400, 'm1', { type: 'text', text: 'x' }),
      assistantAt(6000, 'm1', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
      resultAt(12000, 't1'),
      assistantAt(15000, 'm2', { type: 'text', text: 'x' })
    ].flatMap((l) => p.parse(l))
    expect(spans(ev).map((e) => (e.kind === 'span' ? [e.activity, e.start, e.ts] : []))).toEqual([
      ['think', T, T + 4000],
      ['io', T + 4000, T + 4400],
      ['io', T + 4400, T + 6000],
      ['io', T + 12000, T + 15000]
    ])
  })

  it('un bloc redacted_thinking compte comme de la réflexion', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(userAt(0))
    expect(spans(p.parse(assistantAt(3000, 'm1', { type: 'redacted_thinking', data: 'x' })))).toMatchObject([{ activity: 'think', start: T, ts: T + 3000 }])
  })

  it('un intervalle de plus de 10 min (repère ancien) ne donne aucun span', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(userAt(0))
    expect(spans(p.parse(assistantAt(600_001, 'm1', { type: 'thinking', thinking: 'x' })))).toEqual([])
    // exactement 10 min : encore un span
    const q = new ClaudeParser('cc:s1')
    q.parse(userAt(0))
    expect(spans(q.parse(assistantAt(600_000, 'm1', { type: 'text', text: 'x' })))).toHaveLength(1)
  })

  it('une ligne assistant sans repère (début de lecture en cours de fichier) ne donne aucun span', () => {
    const p = new ClaudeParser('cc:s1')
    expect(spans(p.parse(assistantAt(4000, 'm1', { type: 'thinking', thinking: 'x' })))).toEqual([])
    // mais elle pose le repère de la suivante
    expect(spans(p.parse(assistantAt(5000, 'm1', { type: 'text', text: 'x' })))).toMatchObject([{ activity: 'io', start: T + 4000, ts: T + 5000 }])
  })

  it('un intervalle nul ou négatif (ligne en retard) ne donne aucun span et ne recule pas le repère', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(userAt(5000))
    expect(spans(p.parse(assistantAt(5000, 'm1', { type: 'text', text: 'x' })))).toEqual([])
    expect(spans(p.parse(assistantAt(3000, 'm1', { type: 'text', text: 'x' })))).toEqual([])
    expect(spans(p.parse(assistantAt(7000, 'm1', { type: 'text', text: 'x' })))).toMatchObject([{ start: T + 5000, ts: T + 7000 }])
  })

  it('une ligne assistant sans bloc de réflexion, de texte ni d’outil ne donne aucun span', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(userAt(0))
    expect(spans(p.parse(assistantAt(2000, 'm1', { type: 'image' })))).toEqual([])
  })

  it('chaque sous-agent a son propre repère', () => {
    const p = new ClaudeParser('cc:s1')
    const sub = { isSidechain: true, agentId: 'a1' }
    const ev = [
      p.parse(userAt(0)),
      p.parse(assistantAt(1000, 's1', { type: 'text', text: 'x' }, sub), 'a1'),
      p.parse(assistantAt(2000, 'm1', { type: 'text', text: 'x' })),
      p.parse(assistantAt(5000, 's2', { type: 'thinking', thinking: 'x' }, sub), 'a1'),
      p.parse(assistantAt(9000, 'm2', { type: 'thinking', thinking: 'x' }))
    ].flat()
    expect(spans(ev).map((e) => (e.kind === 'span' ? [e.agentId ?? null, e.activity, e.start, e.ts] : []))).toEqual([
      [null, 'io', T, T + 2000],
      ['a1', 'think', T + 1000, T + 5000],
      [null, 'think', T + 2000, T + 9000]
    ])
  })

  it('un span ne porte aucun contenu', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(userAt(0))
    const main = spans(p.parse(assistantAt(1000, 'm1', { type: 'thinking', thinking: 'PENSEE-SECRETE' })))[0]
    expect(Object.keys(main)).toEqual(['kind', 'sessionId', 'ts', 'activity', 'start'])
    p.parse(assistantAt(2000, 's1', { type: 'text', text: 'x' }, { isSidechain: true, agentId: 'a1' }), 'a1')
    const sub = spans(p.parse(assistantAt(3000, 's2', { type: 'text', text: 'TEXTE-SECRET' }, { isSidechain: true, agentId: 'a1' }), 'a1'))[0]
    expect(Object.keys(sub)).toEqual(['kind', 'sessionId', 'ts', 'activity', 'start', 'agentId'])
    expect(JSON.stringify([main, sub])).not.toMatch(/SECRET/)
  })
})

describe('fichiers Claude Code', () => {
  it('claudeRoot suit CLAUDE_CONFIG_DIR', () => {
    expect(claudeRoot({ CLAUDE_CONFIG_DIR: 'D:\\cc' })).toBe('D:\\cc')
    expect(claudeRoot({})).toBe(join(homedir(), '.claude'))
  })

  it('listClaudeFiles, readClaudeMeta et listClaudeAgents sur un dossier temporaire', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ng-cc-'))
    const proj = join(root, 'projects', 'C--w-demo')
    const sub = join(proj, 's1', 'subagents')
    mkdirSync(sub, { recursive: true })
    const file = join(proj, 's1.jsonl')
    writeFileSync(file, [L.first, L.title, ''].join('\n'))
    writeFileSync(join(proj, 'notes.txt'), 'x')
    writeFileSync(join(sub, 'agent-ag1.jsonl'), L.a1([], { isSidechain: true, agentId: 'ag1' }) + '\n')
    writeFileSync(join(sub, 'agent-ag1.meta.json'), JSON.stringify({ agentType: 'Explore', toolUseId: 'tA' }))
    writeFileSync(join(sub, 'agent-ag2.jsonl'), '')
    writeFileSync(join(sub, 'agent-ag2.meta.json'), JSON.stringify({ description: 'd'.repeat(80) }))

    const files = await listClaudeFiles(root)
    expect(files).toEqual([expect.objectContaining({ id: 'cc:s1', uuid: 's1', file, subDir: sub })])
    expect(files[0].size).toBeGreaterThan(0)
    expect(files[0].mtime).toBeGreaterThan(0)
    expect(await listClaudeFiles(join(root, 'absent'))).toEqual([])

    expect(await readClaudeMeta(file)).toEqual({ cwd: 'C:\\w\\demo', title: 'Refonte du parseur' })
    expect(await readClaudeMeta(join(root, 'absent.jsonl'))).toEqual({ cwd: '', title: '' })

    const agents = (await listClaudeAgents(sub)).sort((a, b) => a.meta.agentId.localeCompare(b.meta.agentId))
    expect(agents).toEqual([
      { file: join(sub, 'agent-ag1.jsonl'), meta: { agentId: 'ag1', name: 'Explore', toolUseId: 'tA' } },
      { file: join(sub, 'agent-ag2.jsonl'), meta: { agentId: 'ag2', name: expect.any(String) } }
    ])
    expect(agents[1].meta.name.length).toBe(40)
    expect(await listClaudeAgents(join(root, 'absent'))).toEqual([])
  })

  it('readClaudeMeta lit la tête et la fin d’un gros fichier', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ng-cc-big-'))
    const file = join(dir, 'big.jsonl')
    const filler = JSON.stringify({ type: 'progress', pad: 'p'.repeat(1000) })
    const old = JSON.stringify({ type: 'ai-title', aiTitle: 'Ancien titre' })
    const lines = [L.first, old, ...Array.from({ length: 600 }, () => filler), L.title]
    writeFileSync(file, lines.join('\n') + '\n')
    expect(await readClaudeMeta(file)).toEqual({ cwd: 'C:\\w\\demo', title: 'Refonte du parseur' })
  })
})

describe('ClaudeParser : chemin et ligne', () => {
  const ISO = '2026-12-02T10:00:02.000Z'
  it('Read relatif : chemin absolu sur le cwd et ligne de départ', () => {
    const p = new ClaudeParser('cc:1')
    p.parse(JSON.stringify({ type: 'user', cwd: '/home/u/r', message: { content: 'go' }, timestamp: ISO }))
    const out = p.parse(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/x.ts', offset: 5 } }] }, timestamp: ISO }))
    expect(out.find((e) => e.kind === 'tool')).toMatchObject({ path: '/home/u/r/src/x.ts', line: 5 })
  })
  it('chemin repris à la fin de l’appel ; sans cwd connu, un chemin relatif est omis', () => {
    const p = new ClaudeParser('cc:2')
    const start = p.parse(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'a.ts' } }] }, timestamp: ISO }))
    expect(start.find((e) => e.kind === 'tool')).not.toHaveProperty('path')
    const q = new ClaudeParser('cc:3')
    q.parse(JSON.stringify({ type: 'user', cwd: '/r', message: { content: 'go' }, timestamp: ISO }))
    q.parse(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/r/a.ts' } }] }, timestamp: ISO }))
    const end = q.parse(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] }, timestamp: ISO }))
    expect(end.find((e) => e.kind === 'tool')).toMatchObject({ phase: 'end', path: '/r/a.ts' })
  })
  it('le cwd d’un sous-agent est retenu s’il vient en premier', () => {
    const p = new ClaudeParser('cc:4')
    p.parse(JSON.stringify({ type: 'user', cwd: '/sub', isSidechain: true, agentId: 'ag1', message: { content: 'go' }, timestamp: ISO }), 'ag1')
    const out = p.parse(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'x', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }] }, timestamp: ISO }), 'ag1')
    expect(out.find((e) => e.kind === 'tool')).toMatchObject({ path: '/sub/a.ts' })
  })
})
