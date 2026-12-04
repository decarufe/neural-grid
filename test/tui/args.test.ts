import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../../src/settings'
import { applyOverrides, parseTuiArgs, USAGE } from '../../tui/args'
import { VERSION } from '../../tui/version'

describe('options de la TUI', () => {
  it('défauts : live, VS Code et cloche actifs, estimation IA désactivée, aucune valeur prioritaire', () => {
    expect(parseTuiArgs([])).toEqual({ ok: true, options: { demo: false, overrides: [], vscode: true, aiEstimate: false, bell: true } })
  })
  it('options propres à la TUI', () => {
    expect(parseTuiArgs(['--demo', '--no-vscode', '--ai-estimate', '--no-bell', '--home', 'D:/copilot'])).toEqual({
      ok: true, options: { demo: true, overrides: [], vscode: false, aiEstimate: true, bell: false, home: 'D:/copilot' }
    })
  })
  it('les options de réglage deviennent des valeurs prioritaires, absentes sans option', () => {
    expect(parseTuiArgs([])).toMatchObject({ ok: true, options: { overrides: [] } })
    expect(parseTuiArgs(['--max', '12', '--retention', '120', '--no-claude', '--claude-mode', 'abonnement', '--no-claude-online']))
      .toMatchObject({ ok: true, options: { overrides: [
        { path: 'sessions.maxSessions', value: 12, flag: '--max' },
        { path: 'sessions.retentionMin', value: 120, flag: '--retention' },
        { path: 'claude.enabled', value: false, flag: '--no-claude' },
        { path: 'claude.mode', value: 'subscription', flag: '--claude-mode' },
        { path: 'claude.online', value: false, flag: '--no-claude-online' }
      ] } })
  })
  it('--claude et --claude-online gardent le drapeau tel que tapé', () => {
    expect(parseTuiArgs(['--claude', '--claude-online'])).toMatchObject({ ok: true, options: { overrides: [
      { path: 'claude.enabled', value: true, flag: '--claude' },
      { path: 'claude.online', value: true, flag: '--claude-online' }
    ] } })
    expect(parseTuiArgs(['--claude-mode', 'api'])).toMatchObject({ ok: true, options: { overrides: [{ path: 'claude.mode', value: 'api', flag: '--claude-mode' }] } })
  })
  it('--claude-mode invalide refusé ; l’aide dit que les options sont prioritaires', () => {
    const bad = parseTuiArgs(['--claude-mode', 'x'])
    expect(bad).toMatchObject({ ok: false, help: false })
    if (!bad.ok) expect(bad.message).toContain('--claude-mode')
    expect(USAGE).toContain('--no-claude-online')
    expect(USAGE).not.toContain('défaut 10')
    expect(USAGE.match(/prioritaire sur config\.json pour cette exécution/g)).toHaveLength(5)
  })
  it('applyOverrides ne modifie pas les réglages du fichier', () => {
    const s = defaultSettings()
    const e = applyOverrides(s, [{ path: 'sessions.retentionMin', value: 15, flag: '--retention' }])
    expect(e.sessions.retentionMin).toBe(15); expect(s.sessions.retentionMin).toBe(60)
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
    expect(USAGE.startsWith('Usage : neural-tui [options]')).toBe(true)
    expect(USAGE).toContain('-v, --version')
  })
  it('--version et -v demandent la version', () => {
    expect(parseTuiArgs(['--version'])).toEqual({ ok: false, help: false, version: true, message: '' })
    expect(parseTuiArgs(['-v'])).toEqual({ ok: false, help: false, version: true, message: '' })
  })
  it('VERSION vaut dev hors build', () => {
    expect(VERSION).toBe('dev')
  })
})
