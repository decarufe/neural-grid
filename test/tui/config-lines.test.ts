import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../../src/settings'
import { CONFIG_ITEMS, configItemLine, configLines } from '../../tui/ui/config-lines'
import { SELECTED_BG } from '../../tui/ui/lines'

describe('page de configuration', () => {
  it('groupes dans l’ordre, valeurs par défaut, sélection teintée', () => {
    const lines = configLines(defaultSettings(), {}, 0, 100, 'C:/u/.neural-grid/config.json')
    const t = lines.map((l) => l.map((s) => s.text).join(''))
    expect(t[0]).toContain('CONFIGURATION  C:/u/.neural-grid/config.json')
    expect(t[1]).toBe('[↑↓] choisir  [Entrée/Espace] changer  [←→] ajuster  [Échap] fermer')
    const groups = ['SESSIONS', 'CLAUDE', 'AFFICHAGE', 'JOURNAL', 'COMMANDES'].map((g) => t.indexOf(g))
    expect(groups.every((v, i) => v > 0 && (i === 0 || v > groups[i - 1]))).toBe(true)
    expect(t[configItemLine(0)]).toMatch(/^ ▸ Suivi automatique\s+oui/)
    expect(lines[configItemLine(0)].every((s) => s.bg === SELECTED_BG)).toBe(true)
    expect(t.find((l) => l.includes('Rétention'))).toMatch(/Rétention\s+1 h/)
    expect(t.find((l) => l.includes('Hauteur du graphique'))).toMatch(/auto/)
    expect(t.find((l) => l.includes('Unité de consommation'))).toMatch(/AIU/)
    expect(t.find((l) => l.includes('Lignes conservées'))).toMatch(/Lignes conservées\s+500/)
  })

  it('groupe COMMANDES après JOURNAL, valeurs et pas', () => {
    const t = configLines(defaultSettings(), {}, 0, 100, 'f').map((l) => l.map((s) => s.text).join(''))
    expect(t.indexOf('COMMANDES')).toBeGreaterThan(t.indexOf('JOURNAL'))
    expect(t.find((l) => l.includes('Vue des commandes'))).toMatch(/activée/)
    expect(t.find((l) => l.includes('Lignes de sortie'))).toMatch(/Lignes de sortie\s+200/)
    expect(t.find((l) => l.includes('Arrêt de processus'))).toMatch(/autorisé/)
    const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
    const s = defaultSettings()
    item('commands.maxLines').step(s, 1, false); expect(s.commands.maxLines).toBe(220)
    s.commands.maxLines = 2000; item('commands.maxLines').step(s, 1, true); expect(s.commands.maxLines).toBe(20)
    item('commands.stop').step(s, 1, true); expect(s.commands.stop).toBe(false)
  })

  it('COMMANDES : textes des deux états, bornes sans retour, ordre des trois réglages', () => {
    const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
    const s = defaultSettings()
    item('commands.details').step(s, 1, false)
    expect(s.commands.details).toBe(false)
    expect(item('commands.details').text(s)).toBe('désactivée')
    s.commands.stop = false
    expect(item('commands.stop').text(s)).toBe('désactivé')
    s.commands.maxLines = 2000; item('commands.maxLines').step(s, 1, false); expect(s.commands.maxLines).toBe(2000)
    s.commands.maxLines = 20; item('commands.maxLines').step(s, -1, false); expect(s.commands.maxLines).toBe(20)
    expect(CONFIG_ITEMS.filter((i) => i.group === 'COMMANDES').map((i) => i.path)).toEqual(['commands.details', 'commands.maxLines', 'commands.stop'])
    const t = configLines(defaultSettings(), {}, 14, 100, 'f').map((l) => l.map((x) => x.text).join(''))
    expect(t[configItemLine(14)]).toMatch(/^ ▸ Lignes de sortie/)
  })

  it('un réglage par ligne, dans l’ordre de la fiche, repérable par configItemLine', () => {
    const t = configLines(defaultSettings(), {}, 3, 100, 'f').map((l) => l.map((s) => s.text).join(''))
    CONFIG_ITEMS.forEach((item, i) => expect(t[configItemLine(i)]).toContain(item.label))
    expect(t[configItemLine(3)]).toMatch(/^ ▸ Sessions Claude Code/)
    expect(t[configItemLine(0)].startsWith('   Suivi automatique')).toBe(true)
    expect(CONFIG_ITEMS.map((i) => i.path)).toEqual([
      'sessions.autoDiscover', 'sessions.maxSessions', 'sessions.retentionMin', 'claude.enabled', 'claude.mode', 'claude.online',
      'cost.unit', 'display.chartRows', 'display.ganttLayout', 'display.ganttWindowMin', 'display.ganttMarks', 'display.links', 'display.logKeep', 'commands.details', 'commands.maxLines', 'commands.stop'
    ])
  })

  it('réglage forcé par une option', () => {
    const t = configLines(defaultSettings(), { 'sessions.retentionMin': '--retention' }, 0, 100, 'f').map((l) => l.map((s) => s.text).join(''))
    expect(t.find((l) => l.includes('Rétention'))).toContain('forcé par --retention')
  })

  it('aucune ligne ne dépasse la largeur', () => {
    const lines = configLines(defaultSettings(), { 'sessions.retentionMin': '--retention' }, 2, 40, 'C:/très/long/chemin/vers/.neural-grid/config.json')
    for (const l of lines) expect([...l.map((s) => s.text).join('')].length).toBeLessThanOrEqual(40)
  })

  it('textes des valeurs', () => {
    const s = defaultSettings()
    s.claude.mode = 'subscription'; s.cost.unit = 'usd'; s.display.links = false; s.display.chartRows = 8; s.claude.online = false
    const text = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!.text(s)
    expect(text('claude.mode')).toBe('abonnement')
    expect(text('cost.unit')).toBe('$')
    expect(text('display.links')).toBe('désactivés')
    expect(text('display.chartRows')).toBe('8 lignes')
    expect(text('display.ganttLayout')).toBe('une ligne par activité')
    s.display.ganttLayout = 'lanes'; expect(text('display.ganttLayout')).toBe('un couloir par catégorie')
    expect(text('display.ganttWindowMin')).toBe('5 min')
    expect(text('display.ganttMarks')).toBe('4')
    s.display.ganttMarks = 0; expect(text('display.ganttMarks')).toBe('aucun')
    expect(CONFIG_ITEMS.find((i) => i.path === 'display.ganttWindowMin')!.label).toBe('Fenêtre du Gantt')
    expect(CONFIG_ITEMS.find((i) => i.path === 'display.ganttMarks')!.label).toBe('Repères du Gantt')
    expect(text('claude.online')).toBe('non')
    s.claude.mode = 'api'; expect(text('claude.mode')).toBe('API')
  })

  it('pas : bornes, paliers de rétention, retour au début avec Entrée', () => {
    const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
    const s = defaultSettings()
    item('sessions.retentionMin').step(s, 1, false); expect(s.sessions.retentionMin).toBe(120)
    s.sessions.retentionMin = 15; item('sessions.retentionMin').step(s, -1, false); expect(s.sessions.retentionMin).toBe(15)
    item('display.chartRows').step(s, 1, false); expect(s.display.chartRows).toBe(2)
    s.display.chartRows = 16; item('display.chartRows').step(s, 1, false); expect(s.display.chartRows).toBe(16)
    item('display.chartRows').step(s, 1, true); expect(s.display.chartRows).toBe('auto')
    item('display.ganttLayout').step(s, 1, false); expect(s.display.ganttLayout).toBe('lanes')
    item('display.ganttLayout').step(s, 1, false); expect(s.display.ganttLayout).toBe('lanes')
    item('display.ganttLayout').step(s, 1, true); expect(s.display.ganttLayout).toBe('activities')
    item('display.ganttWindowMin').step(s, 1, false); expect(s.display.ganttWindowMin).toBe(10)
    s.display.ganttWindowMin = 60; item('display.ganttWindowMin').step(s, 1, false); expect(s.display.ganttWindowMin).toBe(60)
    item('display.ganttWindowMin').step(s, 1, true); expect(s.display.ganttWindowMin).toBe(1)
    item('display.ganttMarks').step(s, -1, false); expect(s.display.ganttMarks).toBe(3)
    s.display.ganttMarks = 10; item('display.ganttMarks').step(s, 1, false); expect(s.display.ganttMarks).toBe(10)
    item('display.ganttMarks').step(s, 1, true); expect(s.display.ganttMarks).toBe(0)
    item('display.logKeep').step(s, 1, false); expect(s.display.logKeep).toBe(600)
    s.display.logKeep = 2000; item('display.logKeep').step(s, 1, false); expect(s.display.logKeep).toBe(2000)
    s.display.logKeep = 100; item('display.logKeep').step(s, -1, false); expect(s.display.logKeep).toBe(100)
    item('display.links').step(s, -1, false); expect(s.display.links).toBe(false)
    item('claude.mode').step(s, 1, true); expect(s.claude.mode).toBe('api')
  })

  it('pas : nombre de sessions borné à 1..30, booléens inversés, unité, mode', () => {
    const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
    const s = defaultSettings()
    s.sessions.maxSessions = 30; item('sessions.maxSessions').step(s, 1, false); expect(s.sessions.maxSessions).toBe(30)
    item('sessions.maxSessions').step(s, 1, true); expect(s.sessions.maxSessions).toBe(1)
    s.sessions.maxSessions = 1; item('sessions.maxSessions').step(s, -1, false); expect(s.sessions.maxSessions).toBe(1)
    item('sessions.maxSessions').step(s, 1, false); expect(s.sessions.maxSessions).toBe(2)
    item('sessions.autoDiscover').step(s, -1, false); expect(s.sessions.autoDiscover).toBe(false)
    item('claude.enabled').step(s, 1, true); expect(s.claude.enabled).toBe(false)
    s.claude.mode = 'subscription'; item('claude.mode').step(s, 1, false); expect(s.claude.mode).toBe('subscription')
    item('claude.mode').step(s, 1, true); expect(s.claude.mode).toBe('auto')
    s.cost.unit = 'tokens'; item('cost.unit').step(s, -1, false); expect(s.cost.unit).toBe('tokens')
    s.display.chartRows = 'auto'; item('display.chartRows').step(s, -1, false); expect(s.display.chartRows).toBe('auto')
  })
})
