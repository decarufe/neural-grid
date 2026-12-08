// Données de test partagées par les tests de rendu de la TUI.
import type { EventLine } from '../../tui/feed'
import type { Line } from '../../tui/ui/lines'
import type { DetailVM, SessionRow, OverviewVM, SkillRowVM } from '../../tui/view-model'

export const NOW = new Date(2026, 11, 2, 14, 32, 5).getTime()

/** Débit de tokens sur 10 min (61 seaux) : silence au début, puis une vague jusqu'à 48k/min. */
export const SERIES = Array.from({ length: 61 }, (_, i) => (i < 10 ? 0 : Math.round(24_000 + 24_000 * Math.sin(i / 5))))

/** Skill sans tokens ni exécution attribués. */
export const skill = (k: Pick<SkillRowVM, 'name' | 'user' | 'agent' | 'read'> & Partial<SkillRowVM>): SkillRowVM =>
  ({ tokens: 0, usd: { value: 0, estimated: true }, usdMissing: 0, execCount: 0, execMs: 0, perExecMin: null, estimated: false, sessions: 1, ...k })

const line = (sessionId: string, name: string, color: string, ago: number, icon: string, tone: 'command' | 'edit' | 'skill', text: string, error = false) =>
  ({ ts: NOW - ago, sessionId, name, color, text: { icon, tone, text, error } })

export function row(over: Partial<SessionRow> = {}): SessionRow {
  return {
    id: 'id-' + (over.name ?? 'x'), source: 'copilot', hasProgress: true, index: 1, name: 'x', color: '#00f0ff', status: 'working', waitSince: null,
    model: 'gpt-5', effort: '', ratio: 0.25, etaMs: null, credits: 2.1, projected: null, context: 0.31,
    running: { subagents: 0, commands: 0, tools: 0 }, activity: '', lastActivity: NOW, spark: SERIES,
    amount: { value: over.credits ?? 2.1, estimated: false }, ...over
  }
}

export function overview(over: Partial<OverviewVM> = {}): OverviewVM {
  const rows = over.rows ?? [
    row({ id: 'api', index: 1, name: 'api-server', status: 'permission', waitSince: NOW - 42_000, model: 'claude-sonnet-4.5', ratio: 0.58, etaMs: 750_000, credits: 4.21, context: 0.62, running: { subagents: 1, commands: 2, tools: 0 }, activity: 'Migration du schéma' }),
    row({ id: 'web', index: 2, name: 'web-ui', status: 'working', model: 'gpt-5', ratio: 0.25, credits: 2.1, context: 0.31, running: { subagents: 0, commands: 1, tools: 0 }, activity: 'Écrire les tests' })
  ]
  return {
    mode: 'live', now: NOW, unit: 'aiu',
    cost: {
      total: { value: 12.4, estimated: false, excluded: [] },
      ratePerMin: { value: 0.42, estimated: false, excluded: [] },
      projected: { value: 18.1, estimated: true, excluded: [] },
      premium: 3
    },
    totals: { credits: 12.4, premium: 3, ratePerMin: 0.42, projected: 18.1, sessions: rows.length, working: 1, waiting: 1 },
    machine: { cpu: 0.34, memUsed: 61, memTotal: 100 },
    runs: [
      { kind: 'build', title: 'COMPILATION', lastMs: 42_000, avgMs: 38_000, fails: 0, running: 0 },
      { kind: 'unit', title: 'TESTS UNITAIRES', lastMs: 72_000, avgMs: 72_000, fails: 1, running: 0 },
      { kind: 'ui', title: 'TESTS UI', lastMs: null, avgMs: null, fails: 0, running: 0 },
      { kind: 'system', title: 'TESTS SYSTÈME', lastMs: null, avgMs: null, fails: 0, running: 0 }
    ],
    alerts: [{ sessionId: 'api', name: 'api-server', reason: 'permission', since: NOW - 42_000, acked: false }],
    estimate: null,
    rows,
    unacked: 3,
    source: { home: 'C:/Users/u/.copilot', retentionMin: 60, claudeRoot: null },
    tokens: { input: 1_200_000, output: 80_000, cacheRead: 864_000, reasoning: 12_000, cachePct: 72, series: SERIES, last10: 312_000, peakPerMin: 48_000 },
    skills: [
      skill({ name: 'brainstorming', user: 2, agent: 1, read: 0 }),
      skill({ name: 'test-discipline', user: 0, agent: 0, read: 4 })
    ],
    log: [
      line('api', 'api-server', '#00f0ff', 30_000, '✦', 'skill', 'SKILL brainstorming · explicite'),
      line('web', 'web-ui', '#ff2bd6', 20_000, '❯', 'command', 'COMMAND pnpm test'),
      line('web', 'web-ui', '#ff2bd6', 10_000, '❯', 'command', 'FAIL bash pnpm test', true),
      line('api', 'api-server', '#00f0ff', 5_000, '✎', 'edit', 'EDIT src/db/schema.ts')
    ],
    logSeq: 4,
    claude: null,
    aiuPriceMissing: false,
    chartRows: 'auto',
    spans: [],
    ganttLayout: 'activities',
    ganttWindowMs: 300_000,
    ganttMarks: 4,
    logFilter: null,
    ...over
  }
}

/** Hauteur du graphique des tokens dans des lignes en texte : de la première graduation (┤) au titre de l'axe. */
export const graphRows = (t: string[]): number => t.findIndex((l) => l.includes('TOKENS/MIN')) - t.findIndex((l) => l.includes('┤')) + 1

/** Texte visible d'une ligne. */
export const text = (l: Line): string => l.map((s) => s.text).join('')

/** Outil agrégé (catégorie mcp, sans sous-éléments) ; `group` et le reste se surchargent. */
export const tool = (over: Partial<DetailVM['tools'][number]> = {}): DetailVM['tools'][number] =>
  ({ key: 'mcp:' + (over.group ?? 'tool'), category: 'mcp', group: 'tool', count: 3, fails: 0, done: 3, totalMs: 3_000, last: NOW - 3_000, running: 0, subs: new Map(), ...over })

/** Modèle agrégé. */
export const model = (over: Partial<DetailVM['models'][number]> = {}): DetailVM['models'][number] =>
  ({ model: 'gpt-5', nano: 2.1e9, calls: 12, share: 1, ...over })

/** Événement du journal d'une session (commande, non erroné par défaut). */
export const ev = (t: string, error = false, ts = NOW - 1000): EventLine => ({ ts, sessionId: 'web', text: { icon: '❯', tone: 'command', text: t, error } })

export const flat = (lines: { text: string }[][]) => lines.map((l) => l.map((s) => s.text).join(''))

export function detail(over: Partial<DetailVM> = {}): DetailVM {
  return {
    row: row({ id: 'web', index: 2, name: 'web-ui', effort: 'high' }),
    unit: 'aiu',
    cwd: 'D:/git/web-ui', version: '1.0.3', startedAt: NOW - 3_720_000, elapsedMs: 3_720_000,
    progress: { ratio: 0.58, done: 7, total: 12, rough: false, phase: 'Implémentation', etaMs: 750_000, endTs: NOW + 750_000, state: 'working' },
    estimate: null,
    running: [
      { id: 'a1', kind: 'subagent', category: 'subagent', label: 'explore', since: NOW - 90_000 },
      { id: 'c1', kind: 'command', category: 'command', label: 'pnpm test', since: NOW - 5_000 }
    ],
    todos: [{ id: '1', title: 'Écrire les tests', status: 'in_progress' }, { id: '2', title: 'Documenter', status: 'pending' }],
    plan: [{ text: 'Analyser', state: 'done' }, { text: 'Coder', state: 'cur' }, { text: 'Livrer', state: 'todo' }],
    tokens: { input: 120_000, output: 8_000, cacheRead: 90_000, reasoning: 2_000, cachePct: 75 },
    context: { used: 62_000, max: 200_000 },
    ops: { calls: 40, commands: 10, files: 4, linesAdded: 120, linesRemoved: 30, turns: 6, agents: 1, userMessages: 3 },
    tools: [{ key: 'command:bash', category: 'command', group: 'bash', count: 10, fails: 2, done: 10, totalMs: 50_000, last: NOW - 3_000, running: 1, subs: new Map([['pnpm test', 6], ['git status', 3], ['ls', 1], ['pwd', 1]]) }],
    models: [{ model: 'gpt-5', nano: 2.1e9, calls: 12, share: 1 }],
    files: [{ path: 'src/app.ts', edits: 5 }],
    events: [],
    series: SERIES,
    skills: [skill({ name: 'tdd', user: 1, agent: 2, read: 3 })],
    subagents: { rows: [], hiddenDone: 0 },
    spans: [],
    ganttLayout: 'activities',
    ganttWindowMs: 300_000,
    ganttMarks: 4,
    logFilter: null,
    ...over
  }
}
