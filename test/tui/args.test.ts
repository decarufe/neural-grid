import { describe, expect, it } from 'vitest'
import { parseTuiArgs, USAGE } from '../../tui/args'

describe('options de la TUI', () => {
  it('défauts : live, 10 sessions, 60 min, VS Code et cloche actifs, estimation IA désactivée', () => {
    expect(parseTuiArgs([])).toEqual({ ok: true, options: { demo: false, maxSessions: 10, retentionMin: 60, vscode: true, aiEstimate: false, bell: true } })
  })
  it('toutes les options', () => {
    expect(parseTuiArgs(['--demo', '--max', '3', '--retention', '120', '--no-vscode', '--ai-estimate', '--no-bell', '--home', 'D:/copilot'])).toEqual({
      ok: true, options: { demo: true, maxSessions: 3, retentionMin: 120, vscode: false, aiEstimate: true, bell: false, home: 'D:/copilot' }
    })
  })
  it('--max 0 refusé avec un message qui nomme --max', () => {
    const r = parseTuiArgs(['--max', '0'])
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.help).toBe(false)
      expect(r.message).toContain('--max')
    }
  })
  it('--max non numérique refusé', () => {
    const r = parseTuiArgs(['--max', 'dix'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('--max')
  })
  it('--retention 20000 refusé', () => {
    const r = parseTuiArgs(['--retention', '20000'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('--retention')
  })
  it('option inconnue refusée', () => {
    const r = parseTuiArgs(['--vitesse'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('--vitesse')
  })
  it('--help', () => {
    expect(parseTuiArgs(['--help'])).toMatchObject({ ok: false, help: true })
    expect(parseTuiArgs(['-h'])).toMatchObject({ ok: false, help: true })
    expect(USAGE).toContain('pnpm tui')
  })
})
