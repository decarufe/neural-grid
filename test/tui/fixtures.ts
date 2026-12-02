// Données de test partagées par les tests de rendu de la TUI.
import type { SessionRow, OverviewVM } from '../../tui/view-model'

export const NOW = new Date(2026, 11, 2, 14, 32, 5).getTime()

export function row(over: Partial<SessionRow> = {}): SessionRow {
  return {
    id: 'id-' + (over.name ?? 'x'), index: 1, name: 'x', color: '#00f0ff', status: 'working', waitSince: null,
    model: 'gpt-5', effort: '', ratio: 0.25, etaMs: null, credits: 2.1, projected: null, context: 0.31,
    running: { subagents: 0, commands: 0, tools: 0 }, activity: '', lastActivity: NOW, ...over
  }
}

export function overview(over: Partial<OverviewVM> = {}): OverviewVM {
  const rows = over.rows ?? [
    row({ id: 'api', index: 1, name: 'api-server', status: 'permission', waitSince: NOW - 42_000, model: 'claude-sonnet-4.5', ratio: 0.58, etaMs: 750_000, credits: 4.21, context: 0.62, running: { subagents: 1, commands: 2, tools: 0 }, activity: 'Migration du schéma' }),
    row({ id: 'web', index: 2, name: 'web-ui', status: 'working', model: 'gpt-5', ratio: 0.25, credits: 2.1, context: 0.31, running: { subagents: 0, commands: 1, tools: 0 }, activity: 'Écrire les tests' })
  ]
  return {
    mode: 'live', now: NOW,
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
    source: { home: 'C:/Users/u/.copilot', retentionMin: 60 },
    ...over
  }
}

export const flat = (lines: { text: string }[][]) => lines.map((l) => l.map((s) => s.text).join(''))
