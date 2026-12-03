import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
// Objet mutable (et non l'espace de noms ESM, scellé) : l'espion voit les appels du module
import { promises as fsp } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ancestors,
  childrenOf,
  descendants,
  listProcesses,
  parsePs,
  parseWin32,
  protectedPids,
  type Proc
} from '../electron/processes'
import {
  claudeAgentClaims,
  copilotAgentClaims,
  filetimeToMs,
  verifyAgent
} from '../electron/agentPid'

// Aucun vrai relevé de processus ni vrai ~/.claude : liste et exécution sont injectées, fichiers fabriqués.
let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ng-proc-'))
  mkdirSync(join(dir, 'sessions'))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const P = (pid: number, ppid: number, created: number, name = 'x.exe', cmd = name): Proc => ({ pid, ppid, name, cmd, created })

describe('relevé des processus', () => {
  it('parseWin32 et parsePs', () => {
    expect(parseWin32('{"ProcessId":5,"ParentProcessId":1,"Name":"a.exe","CommandLine":null,"Created":1000}')).toEqual([P(5, 1, 1000, 'a.exe', '')])
    expect(parseWin32('pas du json')).toEqual([])
    const ps = parsePs('  412     1 Wed Dec  3 04:29:50 2026 /usr/bin/node /x/vitest.mjs run\n')
    expect(ps[0]).toMatchObject({ pid: 412, ppid: 1, name: 'node', cmd: '/usr/bin/node /x/vitest.mjs run' })
    expect(ps[0].created).toBe(Date.parse('Wed Dec 3 04:29:50 2026'))
  })

  it('parseWin32 : tableau, entrées sans ProcessId entier ignorées', () => {
    const json = JSON.stringify([
      { ProcessId: 7, ParentProcessId: 0, Name: 'b.exe', CommandLine: 'b.exe -x', Created: 5 },
      { ProcessId: 'x', ParentProcessId: 0, Name: 'c.exe' },
      { ParentProcessId: 0, Name: 'd.exe' },
      null
    ])
    expect(parseWin32(json)).toEqual([P(7, 0, 5, 'b.exe', 'b.exe -x')])
  })

  it('arbre : un parent plus jeune que l’enfant n’est pas un parent (PID réutilisé)', () => {
    // 13 porte le PPID 10 mais date de 3 s avant lui : PID réutilisé, pas un enfant
    const procs = [P(10, 1, 5000), P(11, 10, 6000), P(12, 11, 7000), P(13, 10, 2000)]
    expect(descendants(procs, 10).map((p) => p.pid)).toEqual([11, 12])
    expect(ancestors(procs, 12).map((p) => p.pid)).toEqual([11, 10])
    expect(ancestors(procs, 13).map((p) => p.pid)).toEqual([])
  })

  it('arbre : tolérance d’une seconde sur l’âge (lstart de ps est à la seconde)', () => {
    expect(childrenOf([P(10, 1, 5000), P(11, 10, 4000)], 10).map((p) => p.pid)).toEqual([11])
    expect(childrenOf([P(10, 1, 5000), P(11, 10, 3999)], 10)).toEqual([])
    expect(childrenOf([P(11, 10, 4000)], 10)).toEqual([])
  })

  it('arbre : cycle de PPID sans boucle infinie', () => {
    const procs = [P(1000, 2000, 1000), P(2000, 1000, 1000)]
    expect(ancestors(procs, 1000).map((p) => p.pid)).toEqual([2000])
    expect(descendants(procs, 1000).map((p) => p.pid)).toEqual([2000])
  })

  it('protectedPids : neural-grid, ses ancêtres (TUI lancée depuis l’agent) et ses enfants', () => {
    const procs = [P(100, 1, 0, 'claude.exe'), P(200, 100, 10, 'bash.exe'), P(300, 200, 20, 'node.exe'), P(400, 300, 30, 'copilot.exe'), P(500, 100, 40)]
    expect([...protectedPids(procs, 300)].sort((a, b) => a - b)).toEqual([0, 1, 4, 100, 200, 300, 400])
  })

  it('protectedPids : PID parent réutilisé par un processus plus récent, l’agent reste protégé', () => {
    // 200 (ancien parent de neural-grid) est mort, son PID est repris à 9000 ; le PPID de 300 le désigne encore
    const procs = [P(100, 1, 1000, 'claude.exe'), P(200, 100, 9000), P(300, 200, 3000)]
    expect([...protectedPids(procs, 300)].sort((a, b) => a - b)).toEqual([0, 1, 4, 100, 200, 300])
  })

  it('protectedPids : self d’âge inconnu (created 0), ses ancêtres et ses enfants restent protégés', () => {
    const procs = [P(100, 1, 1000, 'claude.exe'), P(200, 100, 2000), P(300, 200, 0), P(400, 300, 0)]
    expect([...protectedPids(procs, 300)].sort((a, b) => a - b)).toEqual([0, 1, 4, 100, 200, 300, 400])
  })

  it('protectedPids : un cycle de PPID ne boucle pas', () => {
    const procs = [P(10, 20, 5), P(20, 10, 5), P(30, 20, 5)]
    expect([...protectedPids(procs, 30)].sort((a, b) => a - b)).toEqual([0, 1, 4, 10, 20, 30])
  })

  it('arbre : un enfant d’âge inconnu (created 0) n’est pas un descendant de l’agent', () => {
    const procs = [P(100, 1, 1000, 'claude.exe'), P(150, 100, 0), P(160, 100, 2000), P(170, 150, 3000)]
    expect(childrenOf(procs, 100).map((p) => p.pid)).toEqual([160])
    expect(descendants(procs, 100).map((p) => p.pid)).toEqual([160])
  })

  it('listProcesses : commande exécutée, délai et taille bornés ; échec → []', async () => {
    const exec = vi.fn(async () => '[]')
    await listProcesses({ platform: 'win32', exec })
    expect(exec).toHaveBeenCalledWith('powershell.exe', expect.arrayContaining(['-NoProfile', '-NonInteractive']), { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 })
    expect(await listProcesses({ platform: 'linux', exec: async () => { throw new Error('x') } })).toEqual([])
  })

  it('listProcesses : ps ailleurs que sous Windows', async () => {
    const exec = vi.fn(async () => '  412     1 Wed Dec  3 04:29:50 2026 /usr/bin/node a\n')
    const out = await listProcesses({ platform: 'linux', exec })
    expect(exec).toHaveBeenCalledWith('ps', ['-A', '-ww', '-o', 'pid=,ppid=,lstart=,command='], expect.objectContaining({ timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }))
    expect(out.map((p) => p.pid)).toEqual([412])
  })

  it('listProcesses : ps lancé en locale C (lstart en anglais quelle que soit la langue du système)', async () => {
    const exec = vi.fn(async (_f: string, _a: string[], _o: { env?: NodeJS.ProcessEnv }) => '')
    await listProcesses({ platform: 'darwin', exec })
    const env = exec.mock.calls[0][2].env
    expect(env?.LC_ALL).toBe('C')
    expect(env?.LANG).toBe('C')
    expect(env?.PATH).toBe(process.env.PATH)
  })
})

describe('agent vérifié', () => {
  it('filetimeToMs et claims Claude : seulement les .json, jamais les .key', async () => {
    expect(filetimeToMs('134407233239263341')).toBe(1796249723926)
    expect(filetimeToMs(12)).toBeNull()
    expect(filetimeToMs('abc')).toBeNull()
    writeFileSync(join(dir, 'sessions', '121724.json'), JSON.stringify({ pid: 121724, sessionId: 'u1', startedAt: 1796249726784, procStart: '134407233239263341', pidDomain: 'win32:h' }))
    writeFileSync(join(dir, 'sessions', '121724.key'), 'secret')
    writeFileSync(join(dir, 'sessions', '5.json'), JSON.stringify({ pid: 5, sessionId: 'autre', startedAt: 1 }))
    writeFileSync(join(dir, 'sessions', '6.json'), 'pas du json')
    const spy = vi.spyOn(fsp, 'readFile')
    expect(await claudeAgentClaims(dir, 'u1', 'win32')).toEqual([{ pid: 121724, exact: 1796249723926, notAfter: 1796249726784, domain: 'win32:h' }])
    expect(spy).toHaveBeenCalled()
    expect(spy.mock.calls.some((c) => String(c[0]).endsWith('.key'))).toBe(false)
  })

  it('claims Claude : hors Windows, pas de heure exacte ; dossier absent → []', async () => {
    writeFileSync(join(dir, 'sessions', '9.json'), JSON.stringify({ pid: 9, sessionId: 'u1', startedAt: 50, procStart: '134407233239263341' }))
    expect(await claudeAgentClaims(dir, 'u1', 'linux')).toEqual([{ pid: 9, notAfter: 50 }])
    expect(await claudeAgentClaims(join(dir, 'absent'), 'u1', 'win32')).toEqual([])
  })

  it('verifyAgent : heure exacte, domaine, nom', () => {
    const procs = [P(121724, 9, 1796249723926, 'claude.exe')]
    expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926, domain: 'win32:h' }, 'win32:h')).toMatchObject({ ok: true })
    expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926 + 5000 }, 'win32:h').ok).toBe(false)
    expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926, domain: 'linux:wsl' }, 'win32:h').ok).toBe(false)
    expect(verifyAgent([P(121724, 9, 1796249723926, 'notepad.exe')], { pid: 121724, exact: 1796249723926 }, 'win32:h').ok).toBe(false)
    expect(verifyAgent(procs, { pid: 999 }, 'win32:h').ok).toBe(false)
  })

  it('verifyAgent : sans heure exacte, borne par notAfter (+2 s) et 7 jours', () => {
    const t = 1_800_000_000_000
    const at = (created: number) => [P(7, 1, created, 'copilot-runtime.exe')]
    expect(verifyAgent(at(t), { pid: 7, notAfter: t }, 'l').ok).toBe(true)
    expect(verifyAgent(at(t + 2000), { pid: 7, notAfter: t }, 'l').ok).toBe(true)
    expect(verifyAgent(at(t + 2001), { pid: 7, notAfter: t }, 'l').ok).toBe(false)
    expect(verifyAgent(at(t - 7 * 86_400_000), { pid: 7, notAfter: t }, 'l').ok).toBe(true)
    expect(verifyAgent(at(t - 7 * 86_400_000 - 1), { pid: 7, notAfter: t }, 'l').ok).toBe(false)
    // exact présent : notAfter n'est pas consulté
    expect(verifyAgent(at(t), { pid: 7, exact: t, notAfter: t - 10 * 86_400_000 }, 'l').ok).toBe(true)
    expect(verifyAgent([P(7, 1, t, 'claude.exe')], { pid: 7, notAfter: t }, 'l').ok).toBe(true)
    expect(verifyAgent([P(7, 1, t, 'node')], { pid: 7, notAfter: t }, 'l').ok).toBe(true)
  })

  it('verifyAgent : une déclaration sans aucune preuve horaire est refusée', () => {
    const t = 1_800_000_000_000
    expect(verifyAgent([P(7, 1, t, 'claude.exe')], { pid: 7 }, 'l').ok).toBe(false)
    expect(verifyAgent([P(7, 1, t, 'node')], { pid: 7, domain: 'l' }, 'l').ok).toBe(false)
  })

  it('copilotAgentClaims : PID du nom du verrou, date du verrou', async () => {
    writeFileSync(join(dir, 'inuse.87900.lock'), '87900\n'); writeFileSync(join(dir, 'inuse.87900.hold'), '')
    writeFileSync(join(dir, 'events.jsonl'), '')
    const claims = await copilotAgentClaims(dir)
    expect(claims).toHaveLength(1)
    const [c] = claims
    expect(c.pid).toBe(87900); expect(typeof c.notAfter).toBe('number')
    expect(await copilotAgentClaims(join(dir, 'absent'))).toEqual([])
  })
})
