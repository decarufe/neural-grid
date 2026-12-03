import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Proc } from '../electron/processes'
import {
  parseCandidatesArgs,
  parseStopArgs,
  guardedStop,
  ProcessControl,
  type AgentSession,
  type CandidatesResult,
  type ProcessDeps,
  systemDeps,
} from '../electron/processControl'
import { SessionManager } from '../electron/watcher'
import { ModelEstimator } from '../electron/estimator'

// Session Claude factice : claims lus dans un dossier temporaire `sessions/<pid>.json` (jamais le vrai ~/.claude).
// Aucun vrai relevé ni vrai arrêt : liste et kill sont injectés.

/** FILETIME de `procStart` et l'heure de création correspondante (ms epoch) */
const PROC_START = '134407233239263341'
const AGENT_CREATED = 1796249723926
const STARTED_AT = 1796249726784
const LOCAL = 'win32:h'

const P = (pid: number, ppid: number, created: number, name: string, cmd: string): Proc => ({ pid, ppid, name, cmd, created })

const SELF = P(process.pid, 1, AGENT_CREATED - 60_000, 'node.exe', 'node vitest')
const AGENT = P(121724, 9, AGENT_CREATED, 'claude.exe', 'claude')
const BASH = P(200, 121724, AGENT_CREATED + 5000, 'bash.exe', 'bash -c "pnpm exec vitest run"')
const KID = P(201, 200, AGENT_CREATED + 6000, 'node.exe', 'node vitest.mjs run')
const GRANDKID = P(202, 201, AGENT_CREATED + 7000, 'esbuild.exe', 'esbuild --service')
const TREE = [SELF, AGENT, BASH, KID, GRANDKID]

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ng-ctl-'))
  mkdirSync(join(dir, 'sessions'))
  writeFileSync(
    join(dir, 'sessions', '121724.json'),
    JSON.stringify({ pid: 121724, sessionId: 'u1', startedAt: STARTED_AT, procStart: PROC_START, pidDomain: LOCAL })
  )
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

interface Opts {
  source?: AgentSession['source']
  running?: AgentSession['running']
  procs?: Proc[]
  list?: ProcessDeps['list']
  stopEnabled?: () => boolean
  commandText?: ProcessDeps['commandText']
  kill?: ProcessDeps['kill']
}

function control(o: Opts = {}) {
  const deps: ProcessDeps = {
    list: o.list ?? vi.fn(async () => o.procs ?? TREE),
    kill: o.kill ?? vi.fn(),
    platform: 'win32',
    sleep: vi.fn(async () => {}),
    self: process.pid,
    session: (id) => (id === 'inconnue' ? null : { source: o.source ?? 'claude', dir: join(dir, 'copilot'), uuid: 'u1', running: o.running ?? [] }),
    commandText: o.commandText ?? (async () => null),
    claudeDir: dir,
    local: LOCAL,
    clock: () => AGENT_CREATED + 65_000,
    stopEnabled: o.stopEnabled ?? (() => true),
  }
  return Object.assign(new ProcessControl(deps), { fakes: deps })
}

const ok = (r: CandidatesResult) => {
  if (!r.ok) throw new Error('refus inattendu : ' + r.reason)
  return r
}

const brief = (c: { pid: number; preselected: boolean; warning?: string }) => [c.pid, c.preselected, c.warning]

describe('ProcessControl.candidates', () => {
  it('VS Code, démo, réglage désactivé : aucun relevé', async () => {
    const list = vi.fn(async () => [])
    expect(await control({ source: 'vscode', list }).candidates('s', { kind: 'agent' })).toEqual({ ok: false, reason: 'non pris en charge' })
    expect(await control({ source: 'demo', list }).candidates('s', { kind: 'agent' })).toEqual({ ok: false, reason: 'non pris en charge' })
    expect(await control({ stopEnabled: () => false, list }).candidates('s', { kind: 'agent' })).toEqual({ ok: false, reason: 'désactivé' })
    expect(await control({ list }).candidates('inconnue', { kind: 'agent' })).toEqual({ ok: false, reason: 'agent introuvable ou non vérifiable' })
    expect(list).not.toHaveBeenCalled()
  })

  it('agent non vérifiable (heure de création différente) : refus', async () => {
    expect(await control({ procs: [SELF, P(121724, 9, 5, 'claude.exe', 'claude')] }).candidates('cc:u1', { kind: 'agent' })).toEqual({
      ok: false,
      reason: 'agent introuvable ou non vérifiable',
    })
  })

  it('aucun fichier d’état pour la session : refus sans relevé', async () => {
    rmSync(join(dir, 'sessions', '121724.json'))
    const list = vi.fn(async () => TREE)
    expect(await control({ list }).candidates('cc:u1', { kind: 'agent' })).toEqual({ ok: false, reason: 'agent introuvable ou non vérifiable' })
    expect(list).not.toHaveBeenCalled()
  })

  it('neural-grid absent du relevé : refus (sa protection ne peut pas être garantie)', async () => {
    expect(await control({ procs: [AGENT, BASH, KID, GRANDKID] }).candidates('cc:u1', { kind: 'agent' })).toEqual({
      ok: false,
      reason: 'agent introuvable ou non vérifiable',
    })
  })

  it('commande : candidats avec jeton, puis arrêt par jeton seulement ; commande terminée refusée', async () => {
    const c = control({ procs: TREE, running: [{ callId: 'c1', since: 9_000, label: 'pnpm exec vitest run' }] })
    const r = await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })
    expect(r).toMatchObject({ ok: true, candidates: [{ pid: 200, descendants: 2, preselected: true }] })
    const view = ok(r).candidates[0]
    expect(view).toEqual({
      token: expect.stringMatching(/^[0-9a-f]{32}$/),
      pid: 200,
      name: 'bash.exe',
      cmd: BASH.cmd,
      ageMs: 60_000,
      descendants: 2,
      preselected: true,
    })
    expect((await c.stop([view.token])).stopped).toBe(3)
    expect(vi.mocked(c.fakes.kill).mock.calls.map((x) => x[0])).toEqual([200, 201, 202])
    expect(await c.stop([view.token])).toEqual({ stopped: 0, changed: true, failures: [] })
    const list = vi.mocked(c.fakes.list)
    list.mockClear()
    expect(await c.candidates('cc:u1', { kind: 'command', callId: 'zz' })).toEqual({ ok: false, reason: 'commande terminée' })
    expect(list).not.toHaveBeenCalled()
  })

  it('commande : le texte complet sert à la correspondance, le libellé seulement à défaut', async () => {
    const commandText = vi.fn(async () => 'pnpm exec vitest run')
    // le libellé tronqué ne correspond à rien ; le texte complet, si
    const c = control({ commandText, running: [{ callId: 'c1', since: 9_000, label: 'Get-…' }] })
    expect(ok(await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })).candidates.map(brief)).toEqual([[200, true, undefined]])
    expect(commandText).toHaveBeenCalledWith('cc:u1', 'c1')
    // texte indisponible (null) : la correspondance utilise le libellé
    const d = control({ running: [{ callId: 'c1', since: 9_000, label: 'esbuild --service' }] })
    expect(ok(await d.candidates('cc:u1', { kind: 'command', callId: 'c1' })).candidates.map(brief)).toEqual([[200, true, undefined]])
    const e = control({ running: [{ callId: 'c1', since: 9_000, label: 'Get-…' }] })
    expect(ok(await e.candidates('cc:u1', { kind: 'command', callId: 'c1' })).candidates.map(brief)).toEqual([[200, false, 'shell']])
  })

  it('commande sans processus correspondant : shells enfants de l’agent, avertissement, rien de présélectionné', async () => {
    const c = control({ running: [{ callId: 'c1', since: 9_000, label: 'Get-ChildItem' }] })
    expect(ok(await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })).candidates).toEqual([
      expect.objectContaining({ pid: 200, warning: 'shell', preselected: false, descendants: 2 }),
    ])
  })

  it('sous-agent : union des correspondances de ses commandes en cours, doublons fusionnés', async () => {
    const c = control({
      running: [
        { callId: 'c1', agentId: 'a1', since: 9_000, label: 'pnpm exec vitest run' },
        { callId: 'c2', agentId: 'a1', since: 9_000, label: 'vitest run pnpm' },
        { callId: 'c3', agentId: 'a2', since: 9_000, label: 'esbuild --service' },
        { callId: 'c4', since: 9_000, label: 'esbuild --service' },
      ],
    })
    const r = ok(await c.candidates('cc:u1', { kind: 'subagent', agentId: 'a1' }))
    expect(r.candidates).toEqual([expect.objectContaining({ pid: 200, preselected: true, descendants: 2 })])
    const none = await c.candidates('cc:u1', { kind: 'subagent', agentId: 'zz' })
    expect(none).toEqual({ ok: true, candidates: [], empty: true })
  })

  it('agent entier : l’agent et tous ses descendants, avertissement', async () => {
    const r = await control({ procs: TREE }).candidates('cc:u1', { kind: 'agent' })
    expect(r).toMatchObject({ ok: true, candidates: [{ pid: 121724, warning: 'agent', descendants: 3, preselected: true }] })
  })

  it('agent entier : neural-grid lancé depuis l’agent → refus', async () => {
    const self = { ...SELF, ppid: 202, created: AGENT_CREATED + 8000 }
    const c = control({ procs: [AGENT, BASH, KID, GRANDKID, self], running: [{ callId: 'c1', since: 9_000, label: 'pnpm exec vitest run' }] })
    expect(await c.candidates('cc:u1', { kind: 'agent' })).toEqual({ ok: false, reason: 'neural-grid dépend de cet agent' })
    // ni neural-grid ni ses ancêtres ne sont candidats, par commande ou en voyant tout
    expect(await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })).toEqual({ ok: true, candidates: [], empty: true })
    expect(await c.candidates('cc:u1', { kind: 'agent' }, true)).toEqual({ ok: true, candidates: [], empty: true })
  })

  it('voir tous les processus de l’agent : chaque descendant, sans présélection, même pour une commande terminée', async () => {
    const r = ok(await control().candidates('cc:u1', { kind: 'command', callId: 'zz' }, true))
    expect(r.candidates.map((x) => [x.pid, x.descendants, x.preselected])).toEqual([
      [200, 2, false],
      [201, 1, false],
      [202, 0, false],
    ])
  })

  it('Copilot : claims d’après les verrous du dossier de session ; le premier agent vérifié est retenu', async () => {
    const copilot = join(dir, 'copilot')
    mkdirSync(copilot)
    writeFileSync(join(copilot, 'inuse.100.lock'), '')
    writeFileSync(join(copilot, 'inuse.121724.lock'), '')
    const now = Date.now()
    const agent = { ...AGENT, created: now - 60_000 }
    const procs = [SELF, P(100, 1, now - 60_000, 'pwsh.exe', 'pwsh'), agent]
    const r = await control({ source: 'copilot', procs }).candidates('abc', { kind: 'agent' })
    expect(r).toMatchObject({ ok: true, candidates: [{ pid: 121724, warning: 'agent', descendants: 0 }] })
  })
})

describe('ProcessControl.stop', () => {
  it('jetons invalides ou expirés ignorés ; aucun valide → aucun relevé', async () => {
    const c = control()
    expect(await c.stop(['f'.repeat(32), 42 as unknown, null])).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(await c.stop('pas un tableau' as unknown as unknown[])).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(c.fakes.list).not.toHaveBeenCalled()
    expect(c.fakes.kill).not.toHaveBeenCalled()
  })

  it('PID réutilisé entre la confirmation et l’arrêt : rien n’est arrêté', async () => {
    let procs = TREE
    const c = control({ list: vi.fn(async () => procs) })
    const tok = ok(await c.candidates('cc:u1', { kind: 'agent' })).candidates[0].token
    procs = [SELF, AGENT, { ...BASH, created: BASH.created + 1 }, KID, GRANDKID]
    expect(await c.stop([tok])).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(c.fakes.kill).not.toHaveBeenCalled()
  })

  it('arrêt désactivé entre-temps : rien n’est arrêté, les jetons sont consommés', async () => {
    let on = true
    const c = control({ stopEnabled: () => on, running: [{ callId: 'c1', since: 9_000, label: 'pnpm exec vitest run' }] })
    const tok = ok(await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })).candidates[0].token
    on = false
    expect(await c.stop([tok])).toEqual({ stopped: 0, changed: true, failures: [] })
    on = true
    expect(await c.stop([tok])).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(c.fakes.kill).not.toHaveBeenCalled()
  })
})

describe('validation des entrées IPC', () => {
  it('parseCandidatesArgs : identifiants bornés, cible connue, nouvel objet', () => {
    expect(parseCandidatesArgs({ sessionId: 'cc:u1', target: { kind: 'command', callId: 'c1', pid: 4 }, all: true })).toEqual({
      sessionId: 'cc:u1',
      target: { kind: 'command', callId: 'c1' },
      all: true,
    })
    expect(parseCandidatesArgs({ sessionId: 's', target: { kind: 'subagent', agentId: 'a1' } })).toEqual({
      sessionId: 's',
      target: { kind: 'subagent', agentId: 'a1' },
      all: false,
    })
    expect(parseCandidatesArgs({ sessionId: 's', target: { kind: 'agent' }, all: false })).toEqual({ sessionId: 's', target: { kind: 'agent' }, all: false })
    for (const bad of [
      null,
      'x',
      { sessionId: '', target: { kind: 'agent' } },
      { sessionId: 'x'.repeat(201), target: { kind: 'agent' } },
      { sessionId: 's', target: { kind: 'pid', pid: 4 } },
      { sessionId: 's', target: { kind: 'command' } },
      { sessionId: 's', target: { kind: 'command', callId: 'y'.repeat(201) } },
      { sessionId: 's', target: { kind: 'subagent', agentId: 3 } },
      { sessionId: 's', target: { kind: 'agent' }, all: 'oui' },
      { sessionId: 's' },
    ]) {
      expect(parseCandidatesArgs(bad)).toBeNull()
    }
  })

  it('parseStopArgs : tableau d’au plus 50 jetons de 32 caractères hexadécimaux', () => {
    const t = 'a'.repeat(32)
    expect(parseStopArgs({ tokens: [t, 'b'.repeat(32)] })).toEqual([t, 'b'.repeat(32)])
    expect(parseStopArgs({ tokens: Array(50).fill(t) })).toHaveLength(50)
    for (const bad of [null, [t], { tokens: t }, { tokens: Array(51).fill(t) }, { tokens: ['A'.repeat(32)] }, { tokens: ['a'.repeat(31)] }, { tokens: [121724] }]) {
      expect(parseStopArgs(bad)).toBeNull()
    }
  })
})

describe('SessionManager.agentSession et commandText', () => {
  const SINK = { events: () => {}, sessions: () => {}, progress: () => {}, estimates: () => {} }

  it('Copilot CLI : source, dossier, identifiant, commandes en cours ; texte lu seulement si les détails sont activés', async () => {
    const home = join(dir, 'home')
    const id = 's-stop'
    const sdir = join(home, 'session-state', id)
    mkdirSync(sdir, { recursive: true })
    const line = (type: string, data: unknown) => JSON.stringify({ type, timestamp: new Date().toISOString(), data })
    writeFileSync(
      join(sdir, 'events.jsonl'),
      [
        line('session.start', { context: { cwd: 'D:/git/x' } }),
        line('tool.execution_start', { toolCallId: 'call-1', toolName: 'powershell', arguments: { command: 'pnpm test' } }),
        line('tool.execution_complete', { toolCallId: 'call-1', success: true, result: { content: 'vert' } }),
        line('tool.execution_start', { toolCallId: 'call-2', toolName: 'powershell', arguments: { command: 'pnpm exec vitest run' } }),
      ].join('\n') + '\n'
    )
    const mgr = new SessionManager(SINK, home, new ModelEstimator({ enabled: false, run: async () => '' }), [], null)
    await mgr['scan']()
    await mgr['poll']()
    const s = mgr.agentSession(id)
    expect(s).toMatchObject({ source: 'copilot', dir: sdir, uuid: id, running: [{ callId: 'call-2', label: expect.any(String) }] })
    expect(s!.running).toHaveLength(1)
    expect(s!.running[0].since).toBeGreaterThan(0)
    expect(mgr.agentSession('inconnue')).toBeNull()
    expect(await mgr.commandText(id, 'call-2', true)).toBe('pnpm exec vitest run')
    expect(await mgr.commandText(id, 'call-2', false)).toBeNull()
    expect(await mgr.commandText(id, 'absent', true)).toBeNull()
  })

  it('Claude Code : identifiant sans le préfixe cc:', async () => {
    const claude = join(dir, 'claude')
    mkdirSync(join(claude, 'projects', 'p'), { recursive: true })
    const ts = new Date().toISOString()
    writeFileSync(
      join(claude, 'projects', 'p', 'u1.jsonl'),
      [
        JSON.stringify({ type: 'user', sessionId: 'u1', cwd: 'C:\w\demo', timestamp: ts, message: { role: 'user', content: 'Bonjour' }, uuid: 'm1' }),
        JSON.stringify({ type: 'assistant', timestamp: ts, message: { id: 'msg_1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm exec vitest run' } }] } }),
      ].join('\n') + '\n'
    )
    const mgr = new SessionManager(SINK, join(dir, 'vide'), new ModelEstimator({ enabled: false, run: async () => '' }), [], claude)
    await mgr['scan']()
    await mgr['poll']()
    expect(mgr.agentSession('cc:u1')).toMatchObject({ source: 'claude', uuid: 'u1', running: [{ callId: 't1' }] })
    expect(await mgr.commandText('cc:u1', 't1', true)).toBe('pnpm exec vitest run')
  })
})

describe('guardedStop (neural:process-stop)', () => {
  const REPORT = { stopped: 2, changed: false, failures: [] }
  it('démo : rien n’est arrêté, même avec des jetons valides ; entrée invalide : rien non plus', async () => {
    const stop = vi.fn(async () => REPORT)
    const tokens = { tokens: ['a'.repeat(32)] }
    expect(await guardedStop(tokens, true, stop)).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(await guardedStop({ tokens: [4] }, false, stop)).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(stop).not.toHaveBeenCalled()
    expect(await guardedStop(tokens, false, stop)).toEqual(REPORT)
    expect(stop).toHaveBeenCalledWith(['a'.repeat(32)])
  })
})

describe('systemDeps', () => {
  it('kill : process.kill(pid) sous Windows, avec signal ailleurs ; jamais un PID nul ou négatif', () => {
    // process.kill remplacé : aucun vrai arrêt
    const spy = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      const win = systemDeps('win32')
      win.kill(200, 'SIGTERM')
      expect(spy).toHaveBeenLastCalledWith(200)
      expect(spy.mock.lastCall).toHaveLength(1)
      const nix = systemDeps('linux')
      nix.kill(201, 'SIGTERM')
      expect(spy).toHaveBeenLastCalledWith(201, 'SIGTERM')
      spy.mockClear()
      for (const pid of [0, -1, -201, 1.5, Number.NaN]) {
        win.kill(pid)
        nix.kill(pid, 'SIGKILL')
      }
      expect(spy).not.toHaveBeenCalled()
      expect(win.local).toMatch(/^win32:/)
      expect(nix.self).toBe(process.pid)
    } finally {
      spy.mockRestore()
    }
  })
})
