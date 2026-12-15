import { afterEach, describe, expect, it, vi } from 'vitest'
import { stripVTControlCharacters } from 'node:util'
import { Box } from 'ink'
import { render, cleanup } from 'ink-testing-library'
import type { CandidateView, CandidatesResult, CommandDetail, NeuralEvent, SessionInfo, StopReport } from '../../shared/types'
import { sourceOf } from '../../shared/types'
import { Store } from '../../src/state'
import { defaultSettings } from '../../src/settings'
import { DEFAULT_PRICING } from '../../shared/pricing'
import type { FeedSnapshot } from '../../tui/feed'
import { App, detailFooter, type FeedLike } from '../../tui/ui/app'
import { LineView, stripControls } from '../../tui/ui/line-view'

const info = (id: string, lastActivity: number): SessionInfo => ({ id, cwd: '/w/' + id, project: id, lastActivity, active: true, dormant: false, demo: false, source: sourceOf(id) })

const DETAIL: CommandDetail = { command: 'pnpm test --run', commandHidden: 0, cwd: '/w/s1', since: Date.now() - 90_000, durationMs: 90_000, state: 'failed', exitCode: 1, lines: ['FAIL a', 'boom'], hiddenBefore: 0 }
const CAND: CandidateView = { token: 't'.repeat(32), pid: 18244, name: 'node.exe', cmd: 'node vitest.mjs run', ageMs: 872_000, descendants: 3, preselected: true }

type FakeFeed = FeedLike & { ack: ReturnType<typeof vi.fn>; setMode: ReturnType<typeof vi.fn>; updateSettings: ReturnType<typeof vi.fn>; commandDetail: ReturnType<typeof vi.fn>; processCandidates: ReturnType<typeof vi.fn>; stopProcesses: ReturnType<typeof vi.fn> }

function fakeFeed(over: Partial<FeedSnapshot> = {}): FakeFeed {
  const store = new Store()
  const now = Date.now()
  store.setInfos([info('alpha-svc', now), info('beta-app', now - 60_000)])
  const snap: FeedSnapshot = {
    mode: 'live', settings: defaultSettings(), forced: {}, configFile: '/c/config.json', store, alerts: [], waiting: new Map(), notices: [], unacked: 0, pricing: DEFAULT_PRICING, claudeMode: 'unknown', claude: null,
    source: { home: '/h', retentionMin: 60, claudeRoot: null },
    eventSeq: 0,
    events: () => [],
    ...over
  }
  return { mode: 'live', snapshot: () => snap, onChange: () => () => {}, ack: vi.fn(), setMode: vi.fn(), updateSettings: vi.fn(), commandDetail: vi.fn(async () => DETAIL), processCandidates: vi.fn(async (): Promise<CandidatesResult> => ({ ok: true, candidates: [CAND] })), stopProcesses: vi.fn(async (): Promise<StopReport> => ({ stopped: 2, changed: false, failures: [] })) }
}

/** Une session `id` avec une commande terminée en échec (c1) et, sur demande, une commande en cours (c2). */
function withCommand(id = 's1', opts: { dormant?: boolean; running?: boolean; agent?: boolean } = {}): Partial<FeedSnapshot> {
  const store = new Store()
  const now = Date.now()
  store.setInfos([{ ...info(id, now), dormant: !!opts.dormant }])
  const st = store.sessions.get(id)!
  st.commandLog.push({ callId: 'c1', label: 'pnpm test', since: now - 300_000, end: now - 210_000, success: false })
  if (opts.running) st.commandLog.push({ callId: 'c2', label: 'pnpm build', since: now - 60_000, end: null, success: null, ...(opts.agent ? { agentId: 'ag1' } : {}) })
  if (opts.agent) st.agents.set('ag1', { id: 'ag1', name: 'explore', model: '', start: now - 100_000, end: null, tokens: 0, calls: 0, last: now })
  return { store }
}

const tick = () => new Promise((r) => setTimeout(r, 60))

describe('App', () => {
  afterEach(() => cleanup())

  it('LineView applique le fond d’un segment', () => {
    const { lastFrame } = render(<LineView lines={[[{ text: 'abc', bg: '#16303d' }]]} />)
    expect(lastFrame()).toContain('abc')
  })

  it('stripControls retire les caractères de contrôle C0, DEL et C1, garde tabulation, saut de ligne et accents', () => {
    expect(stripControls('a\u001b]52;c;ZXZpbA==\u0007b')).toBe('a]52;c;ZXZpbA==b')
    expect(stripControls('\u001b[31mrouge\u001b[0m')).toBe('[31mrouge[0m')
    expect(stripControls('x\u0000\u0008\u000b\u001f\u007f\u0080\u009by')).toBe('xy')
    expect(stripControls('rm \u202e-rf\u202c x\u2066y\u2069\u2028z\u2029')).toBe('rm -rf xyz')
    expect(stripControls('é ≈ — ✦\tfin\n')).toBe('é ≈ — ✦\tfin\n')
  })

  it('LineView n’émet aucune séquence d’échappement venue du texte (OSC 52, CSI)', () => {
    const { lastFrame } = render(<LineView lines={[[{ text: 'todo \u001b]52;c;ZXZpbA==\u0007 \u009b2J fin' }]]} />)
    const frame = lastFrame() ?? ''
    expect(frame).toContain('fin')
    expect(frame).not.toContain('\u001b]52')
    expect(frame).not.toContain('\u0007')
    expect(frame).not.toContain('\u009b')
  })

  it('Entrée ouvre le détail, Échap revient', async () => {
    const { lastFrame, stdin } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    expect(lastFrame()).toContain('alpha-svc')
    stdin.write('\u001B[B')
    await tick()
    stdin.write('\r')
    await tick()
    expect(lastFrame()).toContain('beta-app')
    expect(lastFrame()).toContain('RÉSUMÉ')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).not.toContain('RÉSUMÉ')
    expect(lastFrame()).toContain('alpha-svc')
  })

  it('x ouvre la liste, Entrée la vue (lecture), Échap oublie le contenu', async () => {
    const feed = fakeFeed(withCommand())
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('\r'); await tick() // détail de la session
    stdin.write('x'); await tick(); expect(lastFrame()).toContain('COMMANDES')
    expect(feed.commandDetail).not.toHaveBeenCalled() // aucune lecture tant qu'aucune commande n'est ouverte
    stdin.write('\r'); await tick(); await tick()
    expect(feed.commandDetail).toHaveBeenCalledWith('s1', 'c1'); expect(lastFrame()).toContain('FAIL a')
    stdin.write('\u001B'); await tick(); expect(lastFrame()).not.toContain('FAIL a'); expect(lastFrame()).toContain('COMMANDES')
    stdin.write('\r'); await tick(); await tick(); expect(feed.commandDetail).toHaveBeenCalledTimes(2) // relu à chaque ouverture
    stdin.write('\u001B'); await tick(); stdin.write('\u001B'); await tick()
    expect(lastFrame()).not.toContain('COMMANDES'); expect(lastFrame()).toContain('RÉSUMÉ')
  })

  it('relevé… pendant la lecture, puis le contenu ; une réponse tardive après la fermeture est ignorée', async () => {
    const feed = fakeFeed(withCommand())
    let resolve!: (d: CommandDetail) => void
    feed.commandDetail.mockImplementation(() => new Promise<CommandDetail>((r) => (resolve = r)))
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('\r'); await tick(); stdin.write('x'); await tick(); stdin.write('\r'); await tick()
    expect(lastFrame()).toContain('relevé…')
    resolve(DETAIL); await tick(); expect(lastFrame()).toContain('FAIL a'); expect(lastFrame()).not.toContain('relevé…')
    stdin.write('\u001B'); await tick() // liste
    stdin.write('\r'); await tick() // rouvre : nouvelle lecture en attente
    stdin.write('\u001B'); await tick() // referme avant la réponse
    resolve(DETAIL); await tick()
    expect(lastFrame()).not.toContain('FAIL a'); expect(lastFrame()).toContain('COMMANDES')
  })

  it('une lecture en échec ou indisponible s’affiche sans casser la vue', async () => {
    const feed = fakeFeed(withCommand())
    feed.commandDetail.mockRejectedValue(new Error('boom'))
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('\r'); await tick(); stdin.write('x'); await tick(); stdin.write('\r'); await tick(); await tick()
    expect(lastFrame()).toContain('sortie indisponible : introuvable dans le transcript')
    feed.commandDetail.mockResolvedValue({ unavailable: 'désactivé' })
    stdin.write('\u001B'); await tick(); stdin.write('\r'); await tick(); await tick()
    expect(lastFrame()).toContain('sortie indisponible : désactivée dans la configuration')
  })

  it('une commande ouverte en cours est relue une seule fois quand elle se termine', async () => {
    const base = fakeFeed(withCommand('s1', { running: true }))
    const cbs = new Set<() => void>()
    const feed = Object.assign(base, { onChange: (cb: () => void) => (cbs.add(cb), () => cbs.delete(cb)) })
    feed.commandDetail.mockResolvedValue({ ...DETAIL, state: 'running', lines: [], exitCode: undefined })
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('\r'); await tick(); stdin.write('x'); await tick()
    expect(lastFrame()!.indexOf('pnpm build')).toBeGreaterThan(-1)
    stdin.write('\r'); await tick(); await tick() // la commande en cours est la première ligne
    expect(feed.commandDetail).toHaveBeenLastCalledWith('s1', 'c2')
    expect(lastFrame()).toContain('sortie disponible à la fin de la commande')
    expect(feed.commandDetail).toHaveBeenCalledTimes(1)
    feed.commandDetail.mockResolvedValue({ ...DETAIL, state: 'ok', exitCode: 0, lines: ['compilé'] })
    const rec = base.snapshot().store.sessions.get('s1')!.commandLog.find((c) => c.callId === 'c2')!
    rec.end = Date.now(); rec.success = true
    cbs.forEach((cb) => cb()); await tick(); await tick()
    expect(feed.commandDetail).toHaveBeenCalledTimes(2)
    expect(lastFrame()).toContain('compilé')
    cbs.forEach((cb) => cb()); await tick(); await tick()
    expect(feed.commandDetail).toHaveBeenCalledTimes(2)
  })

  it('liste : sous-agent, session dormante (terminées, ?), arrêt proposé selon la source et les réglages', async () => {
    const open = async (over: Partial<FeedSnapshot>) => {
      const r = render(<App feed={fakeFeed(over)} onQuit={() => {}} />)
      r.stdin.write('\r'); await tick(); r.stdin.write('x'); await tick()
      return r
    }
    const live = await open(withCommand('s1', { running: true, agent: true }))
    expect(live.lastFrame()).toMatch(/EN COURS[\s\S]*❯ pnpm build[\s\S]*explore[\s\S]*TERMINÉES[\s\S]*✗ pnpm test/)
    expect(live.lastFrame()).toContain('[s] arrêter')
    cleanup()
    const claude = await open(withCommand('cc:abc'))
    expect(claude.lastFrame()).toContain('[s] arrêter')
    cleanup()
    const vsc = await open(withCommand('vsc:abc'))
    expect(vsc.lastFrame()).toContain('COMMANDES'); expect(vsc.lastFrame()).not.toContain('[s] arrêter')
    cleanup()
    const demo = await open({ ...withCommand(), mode: 'demo' })
    expect(demo.lastFrame()).not.toContain('[s] arrêter')
    cleanup()
    const noStop = defaultSettings(); noStop.commands.stop = false
    const off = await open({ ...withCommand(), settings: noStop })
    expect(off.lastFrame()).not.toContain('[s] arrêter')
    cleanup()
    const dormant = await open(withCommand('s1', { running: true, dormant: true }))
    expect(dormant.lastFrame()).not.toContain('EN COURS')
    expect(dormant.lastFrame()).toMatch(/TERMINÉES[\s\S]*\? pnpm build/)
  })

  it('session dormante : la vue d’une commande sans fin vue ne dit pas « en cours »', async () => {
    const feed = fakeFeed(withCommand('s1', { running: true, dormant: true }))
    feed.commandDetail.mockResolvedValue({ ...DETAIL, state: 'running', lines: [], exitCode: undefined })
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('\r'); await tick(); stdin.write('x'); await tick(); stdin.write('\r'); await tick(); await tick()
    expect(feed.commandDetail).toHaveBeenCalledWith('s1', 'c2')
    expect(lastFrame()).toContain('fin non vue')
    expect(lastFrame()).toContain('sortie non relevée (session inactive)')
    expect(lastFrame()).not.toContain('sortie disponible à la fin de la commande')
    expect(lastFrame()).not.toContain('· en cours')
  })

  it('le pied du détail rappelle x, et l’aide la décrit', async () => {
    const { lastFrame, stdin } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    stdin.write('\r'); await tick()
    expect(lastFrame()).toContain('[x] commandes')
    stdin.write('?'); await tick()
    expect(lastFrame()).toContain('commandes de la session')
  })

  describe('arrêt depuis la TUI', () => {
    const open = (feed: FakeFeed) => {
      const r = render(<App feed={feed} onQuit={() => {}} />)
      r.stdin.write('\r')
      return r
    }
    const ENTER = '\r', ESC = '\u001B', DOWN = '\u001B[B'

    it('cible, candidats, Entrée n’arrête rien, o arrête par jeton', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick()
      expect(lastFrame()).toContain('cette commande')
      expect(lastFrame()).toContain("l'agent entier")
      expect(feed.processCandidates).not.toHaveBeenCalled()
      stdin.write(ENTER); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenCalledWith('cc:u1', { kind: 'command', callId: 'c1' }, false)
      expect(lastFrame()).toContain('[x] 18244')
      stdin.write(ENTER); await tick(); expect(lastFrame()).toContain('o / N')
      expect(lastFrame()).toContain('Arrêter 18244 node.exe « node vitest.mjs run » — lancé il y a 14m 32s — et 3 descendants ?')
      stdin.write(ENTER); await tick(); expect(feed.stopProcesses).not.toHaveBeenCalled()
      expect(lastFrame()).toContain('[x] 18244') // revenu aux candidats
      stdin.write(ENTER); await tick(); stdin.write('o'); await tick(); await tick()
      expect(feed.stopProcesses).toHaveBeenCalledTimes(1)
      expect(feed.stopProcesses).toHaveBeenCalledWith(['t'.repeat(32)])
      expect(lastFrame()).toContain('2 processus arrêtés')
      stdin.write(ESC); await tick(); expect(lastFrame()).toContain('COMMANDES')
    })

    it('toute autre touche que o revient aux candidats sans rien arrêter', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick(); stdin.write(ENTER); await tick(); await tick()
      for (const key of ['y', 'O', ' ', ESC, 'q', DOWN]) {
        stdin.write(ENTER); await tick(); expect(lastFrame()).toContain('o / N')
        stdin.write(key); await tick()
        expect(lastFrame()).toContain('[x] 18244'); expect(lastFrame()).not.toContain('o / N')
      }
      stdin.write('o'); await tick() // hors confirmation, o ne fait rien
      expect(feed.stopProcesses).not.toHaveBeenCalled()
    })

    it('Espace décoche : sans candidat coché, Entrée ne demande pas de confirmation ; seuls les cochés partent', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      feed.processCandidates.mockResolvedValue({ ok: true, candidates: [CAND, { ...CAND, pid: 99, token: 'u'.repeat(32), name: 'pwsh.exe', warning: 'shell', preselected: false }] })
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick(); stdin.write(ENTER); await tick(); await tick()
      expect(lastFrame()).toContain('[ ] 99'); expect(lastFrame()).toContain('arrête toutes les commandes de ce shell')
      stdin.write(' '); await tick(); expect(lastFrame()).toContain('[ ] 18244')
      stdin.write(ENTER); await tick(); expect(lastFrame()).not.toContain('o / N')
      stdin.write(DOWN); await tick(); stdin.write(' '); await tick(); expect(lastFrame()).toContain('[x] 99')
      stdin.write(ENTER); await tick(); expect(lastFrame()).toContain('Arrêter 99 pwsh.exe'); expect(lastFrame()).not.toContain('Arrêter 18244')
      stdin.write('o'); await tick(); await tick()
      expect(feed.stopProcesses).toHaveBeenCalledWith(['u'.repeat(32)])
    })

    it('sous-agent : choix de la cible, mise en garde à la confirmation', async () => {
      const feed = fakeFeed(withCommand('s1', { running: true, agent: true }))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick()
      expect(lastFrame()).toContain('les commandes du sous-agent explore')
      stdin.write(DOWN); await tick(); stdin.write(ENTER); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenCalledWith('s1', { kind: 'subagent', agentId: 'ag1' }, false)
      stdin.write(ENTER); await tick()
      expect(lastFrame()).toContain('le sous-agent continue : ses commandes arrêtées lui reviennent en échec')
    })

    it('agent entier depuis la vue d’une commande ; t relève tous les processus ; Échap revient à la vue', async () => {
      const feed = fakeFeed(withCommand('s1', { running: true, agent: true }))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write(ENTER); await tick(); await tick()
      stdin.write('s'); await tick()
      expect(lastFrame()).toContain('cette commande')
      stdin.write(DOWN); await tick(); stdin.write(DOWN); await tick(); stdin.write(ENTER); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenLastCalledWith('s1', { kind: 'agent' }, false)
      feed.processCandidates.mockResolvedValue({ ok: true, candidates: [{ ...CAND, warning: 'agent', preselected: false }, { ...CAND, pid: 5, token: 'v'.repeat(32) }] })
      stdin.write('t'); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenLastCalledWith('s1', { kind: 'agent' }, true)
      expect(lastFrame()).toContain('la session sera fermée ; le tour en cours est perdu')
      stdin.write(ESC); await tick(); expect(lastFrame()).toContain('COMMANDE'); expect(lastFrame()).toContain('pnpm test --run'); expect(lastFrame()).not.toContain('[x] 18244')
      expect(feed.stopProcesses).not.toHaveBeenCalled()
    })

    it('terminal bas : la confirmation garde la question, o / N et les mises en garde à l’écran ; trop bas, o ne confirme pas', async () => {
      const cands = [0, 1, 2, 3, 4].map((i) => ({ ...CAND, pid: 100 + i, token: String(i).repeat(32), name: `p${i}.exe`, ...(i === 0 ? { warning: 'shell' as const } : {}) }))
      const run = async (rows: number) => {
        const feed = fakeFeed(withCommand('s1', { running: true, agent: true }))
        feed.processCandidates.mockResolvedValue({ ok: true, candidates: cands })
        const r = open(feed);
        (r.stdout as unknown as { rows: number }).rows = rows
        await tick(); r.stdin.write('x'); await tick(); r.stdin.write('s'); await tick(); r.stdin.write(DOWN); await tick(); r.stdin.write(ENTER); await tick(); await tick()
        return { feed, ...r }
      }
      // 5 cochés (présélectionnés), terminal de 12 lignes : corps de 7 lignes
      const ok = await run(12)
      ok.stdin.write(ENTER); await tick()
      const frame = ok.lastFrame() ?? ''
      expect(frame).toContain('Arrêter ces 5 processus ?'); expect(frame).toContain('o / N')
      expect(frame).toContain('arrête toutes les commandes de ce shell'); expect(frame).toContain('le sous-agent continue')
      expect(frame).toMatch(/… et \d+ autres? processus?/)
      ok.stdin.write('o'); await tick(); await tick()
      expect(ok.feed.stopProcesses).toHaveBeenCalledTimes(1)
      expect(ok.feed.stopProcesses.mock.calls[0][0]).toHaveLength(5)
      cleanup()
      // terminal de 8 lignes : corps de 3 lignes, les mises en garde ne tiennent pas
      const tiny = await run(8)
      tiny.stdin.write(ENTER); await tick()
      expect(tiny.lastFrame()).toContain('agrandissez le terminal'); expect(tiny.lastFrame()).not.toContain('o / N')
      tiny.stdin.write('o'); await tick(); await tick()
      expect(tiny.feed.stopProcesses).not.toHaveBeenCalled()
    })

    it('raison, résultat vide et compte rendu d’un processus changé', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      const go = async (r: CandidatesResult) => {
        feed.processCandidates.mockResolvedValue(r)
        const o = open(feed)
        await tick(); o.stdin.write('x'); await tick(); o.stdin.write('s'); await tick(); o.stdin.write(ENTER); await tick(); await tick()
        return o
      }
      const fail = await go({ ok: false, reason: 'neural-grid dépend de cet agent' })
      expect(fail.lastFrame()).toContain('arrêt impossible : neural-grid dépend de cet agent')
      fail.stdin.write(ENTER); await tick(); expect(fail.lastFrame()).toContain('arrêt impossible'); fail.stdin.write(ESC); await tick()
      expect(fail.lastFrame()).toContain('COMMANDES')
      cleanup()
      const empty = await go({ ok: true, candidates: [], empty: true })
      expect(empty.lastFrame()).toContain('aucun processus correspondant')
      cleanup()
      feed.stopProcesses.mockResolvedValue({ stopped: 0, changed: true, failures: [] })
      const changed = await go({ ok: true, candidates: [CAND] })
      changed.stdin.write(ENTER); await tick(); changed.stdin.write('o'); await tick(); await tick()
      expect(changed.lastFrame()).toContain("le processus a changé depuis la confirmation : rien n'a été arrêté")
    })

    it('un relevé qui échoue affiche une raison, jamais d’arrêt', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      feed.processCandidates.mockRejectedValue(new Error('boom'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick(); stdin.write(ENTER); await tick(); await tick()
      expect(lastFrame()).toContain('arrêt impossible')
      expect(feed.stopProcesses).not.toHaveBeenCalled()
    })

    it('s ne fait rien : arrêt désactivé, VS Code, démo', async () => {
      const noStop = defaultSettings(); noStop.commands.stop = false
      for (const over of [withCommand('vsc:abc'), { ...withCommand(), mode: 'demo' as const }, { ...withCommand('cc:u1'), settings: noStop }]) {
        const feed = fakeFeed(over)
        const { lastFrame, stdin } = open(feed)
        await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick()
        expect(lastFrame()).toContain('COMMANDES'); expect(lastFrame()).not.toContain('cette commande')
        stdin.write(ENTER); await tick(); stdin.write('s'); await tick() // vue d'une commande
        expect(lastFrame()).not.toContain('cette commande')
        expect(feed.processCandidates).not.toHaveBeenCalled()
        cleanup()
      }
    })

    it('s ne fait rien dans la vue globale', async () => {
      const feed = fakeFeed()
      const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
      await tick(); stdin.write('s'); await tick()
      expect(lastFrame()).not.toContain("l'agent entier"); expect(lastFrame()).not.toContain('ARRÊTER')
      expect(feed.processCandidates).not.toHaveBeenCalled()
    })

    /** Une session `id` sans aucune commande vue. */
    const noCommand = (id: string): Partial<FeedSnapshot> => {
      const store = new Store()
      store.setInfos([info(id, Date.now())])
      return { store }
    }

    it('session sans commande : s depuis le détail ouvre l’arrêt de l’agent entier, confirmé par o', async () => {
      const feed = fakeFeed(noCommand('cc:u1'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('s'); await tick()
      expect(lastFrame()).toContain('ARRÊTER'); expect(lastFrame()).toContain("l'agent entier")
      expect(lastFrame()).not.toContain('cette commande')
      expect(feed.processCandidates).not.toHaveBeenCalled()
      stdin.write(ENTER); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenCalledWith('cc:u1', { kind: 'agent' }, false)
      stdin.write(ENTER); await tick()
      expect(lastFrame()).toContain('o / N'); expect(lastFrame()).toContain('la session sera fermée ; le tour en cours est perdu')
      expect(feed.stopProcesses).not.toHaveBeenCalled()
      stdin.write('o'); await tick(); await tick()
      expect(feed.stopProcesses).toHaveBeenCalledWith(['t'.repeat(32)])
      stdin.write(ESC); await tick(); expect(lastFrame()).toContain('Aucune commande dans cette session.')
    })

    it('session sans commande : s depuis la liste vide ouvre l’arrêt de l’agent entier ; l’en-tête le propose', async () => {
      const feed = fakeFeed(noCommand('s1'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('x'); await tick()
      expect(lastFrame()).toContain("[s] arrêter l'agent")
      stdin.write('s'); await tick()
      expect(lastFrame()).toContain("l'agent entier"); expect(lastFrame()).not.toContain('cette commande')
      stdin.write(ENTER); await tick(); await tick()
      expect(feed.processCandidates).toHaveBeenCalledWith('s1', { kind: 'agent' }, false)
      stdin.write(ESC); await tick(); expect(lastFrame()).toContain('Aucune commande dans cette session.')
    })

    it('session sans commande : s ne fait rien si l’arrêt est désactivé, en démo ou pour VS Code', async () => {
      const noStop = defaultSettings(); noStop.commands.stop = false
      for (const over of [noCommand('vsc:abc'), { ...noCommand('s1'), mode: 'demo' as const }, { ...noCommand('cc:u1'), settings: noStop }]) {
        const feed = fakeFeed(over)
        const { lastFrame, stdin } = open(feed)
        await tick(); stdin.write('s'); await tick()
        expect(lastFrame()).not.toContain("l'agent entier")
        stdin.write('x'); await tick(); expect(lastFrame()).not.toContain('[s] arrêter')
        stdin.write('s'); await tick()
        expect(lastFrame()).not.toContain("l'agent entier")
        expect(feed.processCandidates).not.toHaveBeenCalled()
        cleanup()
      }
    })

    it('s depuis le détail d’une session qui a des commandes ne fait rien (la liste x les propose)', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('s'); await tick()
      expect(lastFrame()).not.toContain("l'agent entier"); expect(lastFrame()).not.toContain('ARRÊTER')
    })

    it('la vue d’une commande rappelle [s] arrêter quand l’arrêt est permis', async () => {
      const go = async (over: Partial<FeedSnapshot>) => {
        const r = open(fakeFeed(over))
        await tick(); r.stdin.write('x'); await tick(); r.stdin.write(ENTER); await tick(); await tick()
        return r.lastFrame()!.split('\n').find((l) => l.includes('COMMANDE'))!
      }
      expect(await go(withCommand('cc:u1'))).toContain('[s] arrêter')
      cleanup()
      expect(await go(withCommand('vsc:abc'))).not.toContain('[s] arrêter')
    })

    it('l’aide décrit s, aucune ligne plus large que le terminal', async () => {
      const feed = fakeFeed(withCommand('cc:u1'))
      feed.processCandidates.mockResolvedValue({ ok: true, candidates: [{ ...CAND, cmd: 'node ' + 'x'.repeat(300) }] })
      const { lastFrame, stdin } = open(feed)
      await tick(); stdin.write('?'); await tick(); expect(lastFrame()).toContain('arrêter une commande')
      stdin.write(ESC); await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick(); stdin.write(ENTER); await tick(); await tick()
      for (const step of [() => {}, () => stdin.write(ENTER)]) {
        step(); await tick()
        for (const l of (lastFrame() ?? '').split('\n')) expect([...stripVTControlCharacters(l)].length).toBeLessThanOrEqual(100)
      }
    })
  })

  it('x ne fait rien dans la vue globale ; aucune ligne plus large que le terminal', async () => {
    const feed = fakeFeed(withCommand())
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('x'); await tick(); expect(lastFrame()).not.toContain('COMMANDES')
    feed.commandDetail.mockResolvedValue({ ...DETAIL, lines: ['y'.repeat(500)] })
    stdin.write('\r'); await tick(); stdin.write('x'); await tick(); stdin.write('\r'); await tick(); await tick()
    for (const l of lastFrame()!.split('\n')) expect([...l].length).toBeLessThanOrEqual(100)
  })

  it('u écrit l’unité suivante dans les réglages', () => {
    const feed = fakeFeed(); const { stdin } = render(<App feed={feed} onQuit={() => {}} />)
    stdin.write('u')
    const s = defaultSettings(); feed.updateSettings.mock.calls[0][0](s)
    expect(s.cost.unit).toBe('usd')
  })

  it('c ouvre la configuration ; Entrée écrit ; réglage forcé ignoré ; Échap ferme', async () => {
    const feed = fakeFeed({ forced: { 'sessions.retentionMin': '--retention' } })
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    stdin.write('c'); await tick()
    expect(lastFrame()).toContain('CONFIGURATION')
    expect(lastFrame()).toContain('/c/config.json')
    expect(lastFrame()).toContain('forcé par --retention')
    stdin.write('\r'); await tick()
    const s = defaultSettings(); feed.updateSettings.mock.calls[0][0](s); expect(s.sessions.autoDiscover).toBe(false)
    stdin.write('\u001B[B'); await tick(); stdin.write('\u001B[B'); await tick()
    stdin.write('\r'); await tick() // Rétention, forcée
    stdin.write('\u001B[C'); await tick()
    expect(feed.updateSettings).toHaveBeenCalledTimes(1)
    stdin.write('\u001B[B'); await tick(); stdin.write('\u001B[C'); await tick() // Sessions Claude Code, flèche droite
    expect(feed.updateSettings).toHaveBeenCalledTimes(2)
    stdin.write('\u001B'); await tick()
    expect(lastFrame()).not.toContain('CONFIGURATION')
  })

  it('le défilement de la configuration garde le réglage choisi visible', async () => {
    const { lastFrame, stdin } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    stdin.write('c'); await tick()
    for (let i = 0; i < 12; i++) { stdin.write('j'); await tick() }
    expect(lastFrame()).toContain('▸ Lignes conservées')
  })

  it('terminal bas : le défilement du filtre du journal garde le type choisi visible', async () => {
    const { lastFrame, stdin, stdout } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    ;(stdout as unknown as { rows: number }).rows = 12
    await tick()
    stdin.write('f'); await tick()
    for (let i = 0; i < 9; i++) { stdin.write('j'); await tick() }
    expect(lastFrame()).toContain('▶ [x] ◈ Sous-agents (début et fin)')
    for (let i = 0; i < 9; i++) { stdin.write('k'); await tick() }
    expect(lastFrame()).toContain('▶ [x] ❯ Commandes')
  })

  it('le pied du détail tient dans 80 colonnes, avec ou sans notifications, et garde l’aide et quitter', () => {
    const text = (unacked: number, width: number) => detailFooter(unacked, width).map((s) => s.text).join('')
    for (const unacked of [0, 3, 12]) {
      for (const width of [80, 60, 40, 30]) {
        const t = text(unacked, width)
        expect([...t].length).toBeLessThanOrEqual(width)
        expect(t).toContain('[?] aide')
        expect(t).toContain('[q] quitter')
      }
    }
    const wide = text(3, 200)
    for (const k of ['[Tab] onglet', '[↑↓] défiler', '[Échap] retour', '[x] commandes', '[n] notifications (3)', '[c] config', '[?] aide', '[q] quitter']) expect(wide).toContain(k)
  })

  it('c ferme aussi la configuration ; le pied du détail rappelle c', async () => {
    const { lastFrame, stdin } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    stdin.write('c'); await tick()
    expect(lastFrame()).toContain('CONFIGURATION')
    stdin.write('c'); await tick()
    expect(lastFrame()).not.toContain('CONFIGURATION')
    stdin.write('\r'); await tick()
    expect(lastFrame()).toContain('[c] config')
  })

  it('u fait défiler l’unité : AIU → $ → TOKENS → AIU, dans la vue globale comme dans le détail', async () => {
    // le Feed réel applique la modification aux réglages puis prévient la vue : on le simule
    const base = fakeFeed()
    const cbs = new Set<() => void>()
    const feed: FeedLike = { ...base, onChange: (cb) => (cbs.add(cb), () => cbs.delete(cb)), updateSettings: (m) => { m(base.snapshot().settings); cbs.forEach((cb) => cb()) } }
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    const header = () => lastFrame()!.split('\n').find((l) => l.includes('SESSION'))!
    const credits = () => lastFrame()!.split('\n')[1]
    expect(header()).toMatch(/AIU/)
    expect(credits()).toMatch(/^CRÉDITS 0\.00 AIU/)
    stdin.write('u')
    await tick()
    expect(header()).toMatch(/\s\$\s/)
    expect(credits()).toMatch(/^CONSOMMATION /)
    stdin.write('u')
    await tick()
    expect(header()).toMatch(/SESSION.*TOKENS\s/)
    stdin.write('\r')
    await tick()
    expect(lastFrame()).toContain('TOKENS 0')
    stdin.write('u')
    await tick()
    expect(lastFrame()).toContain('AIU 0.00')
  })

  it('aucune ligne ne dépasse la largeur du terminal', async () => {
    const { lastFrame, stdout } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    const cols = stdout.columns ?? 100
    for (const l of lastFrame()!.split('\n')) expect([...l].length).toBeLessThanOrEqual(cols)
  })

  it('la vue globale affiche le journal combiné des deux sessions, dans la largeur et la hauteur', async () => {
    const feed = fakeFeed()
    const snap = feed.snapshot()
    const base = Date.now() - 50_000
    const lines = Array.from({ length: 40 }, (_, i) => ({
      ts: base + i * 1000,
      sessionId: i % 2 ? 'beta-app' : 'alpha-svc',
      text: { icon: '❯', tone: 'command' as const, text: `COMMAND journal-${i}`, error: false }
    }))
    snap.events = (id, limit) => {
      const l = id ? lines.filter((x) => x.sessionId === id) : lines
      return limit != null ? l.slice(-limit) : l
    }
    const { lastFrame, stdout } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    const frame = lastFrame()!
    expect(frame).toContain('JOURNAL · toutes les sessions')
    const rows = frame.split('\n')
    const j39 = rows.find((l) => l.includes('journal-39'))
    const j38 = rows.find((l) => l.includes('journal-38'))
    expect(j39).toContain('beta-app')
    expect(j38).toContain('alpha-svc')
    expect(rows.indexOf(j39!)).toBeLessThan(rows.indexOf(j38!))
    const cols = stdout.columns ?? 100
    for (const l of rows) expect([...l].length).toBeLessThanOrEqual(cols)
    expect(rows.length).toBeLessThan((stdout as { rows?: number }).rows ?? 24)
  })

  it('le graphique du résumé occupe la largeur du terminal', async () => {
    const { lastFrame, stdin, stdout } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    await tick()
    stdin.write('\r')
    await tick()
    const axis = lastFrame()!.split('\n').find((l) => l.includes('TOKENS/MIN · 10 DERNIÈRES MIN'))!
    expect([...axis.trimEnd()].length).toBe(stdout.columns ?? 100)
  })

  it('g bascule le graphique entre tokens/min et temps par activité, dans la vue globale puis dans le résumé', async () => {
    const { lastFrame, stdin, stdout } = render(<App feed={fakeFeed()} onQuit={() => {}} />)
    ;(stdout as unknown as { rows: number }).rows = 40
    await tick()
    expect(lastFrame()).toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
    stdin.write('g'); await tick()
    expect(lastFrame()).toContain('TEMPS PAR ACTIVITÉ')
    expect(lastFrame()).not.toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
    stdin.write('\r'); await tick()
    expect(lastFrame()).toContain('TEMPS PAR ACTIVITÉ')
    stdin.write('g'); await tick()
    expect(lastFrame()).toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
    expect(lastFrame()).not.toContain('TEMPS PAR ACTIVITÉ')
  })

  it('le pied du détail propose g, retiré en premier quand la largeur manque', () => {
    const text = (width: number) => detailFooter(0, width).map((s) => s.text).join('')
    expect(text(200)).toContain('[g] graphique')
    const full = [...text(200)].length
    expect(text(full - 1)).not.toContain('[g]')
    expect(text(full - 1)).toContain('[n] notifications')
  })

  it('a acquitte, d bascule en démo, q quitte', async () => {
    const feed = fakeFeed()
    const onQuit = vi.fn()
    const { stdin } = render(<App feed={feed} onQuit={onQuit} />)
    await tick()
    stdin.write('a')
    await tick()
    expect(feed.ack).toHaveBeenCalled()
    stdin.write('d')
    await tick()
    expect(feed.setMode).toHaveBeenCalledWith('demo')
    stdin.write('q')
    await tick()
    expect(onQuit).toHaveBeenCalled()
  })
})

describe('App : détail et surcouches', () => {
  afterEach(() => cleanup())

  function feedWithEvents(): FeedLike {
    const f = fakeFeed()
    const snap = f.snapshot()
    const base = Date.now() - 200_000
    const lines = Array.from({ length: 80 }, (_, i) => ({ ts: base + i * 1000, sessionId: 'alpha-svc', text: { icon: '❯', tone: 'command' as const, text: `COMMAND étape-${i}`, error: false } }))
    snap.events = (id, limit) => {
      const l = id ? lines.filter((x) => x.sessionId === id) : lines
      return limit != null ? l.slice(-limit) : l
    }
    snap.notices = [{ id: 1, ts: Date.now(), text: 'Nouvelle session · alpha-svc', severity: 'info', popup: false, acked: true }]
    return f
  }

  it('Tab passe à OUTILS, ↓ fait défiler le journal', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('1')
    await tick()
    expect(lastFrame()).toContain('SOUS-AGENTS')
    stdin.write('\t')
    await tick()
    expect(lastFrame()).toContain('APPELS')
    stdin.write('\t')
    await tick()
    expect(lastFrame()).toContain('COMMAND étape-79')
    stdin.write('\u001B[B')
    await tick()
    expect(lastFrame()).not.toContain('COMMAND étape-79')
    expect(lastFrame()).toContain('COMMAND étape-78')
  })

  it('n ouvre les notifications, Échap les ferme', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('n')
    await tick()
    expect(lastFrame()).toContain('NOTIFICATIONS')
    expect(lastFrame()).toContain('Nouvelle session · alpha-svc')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).not.toContain('NOTIFICATIONS')
    expect(lastFrame()).toContain('alpha-svc')
  })

  it('? ouvre l’aide', async () => {
    const { lastFrame, stdin } = render(<App feed={feedWithEvents()} onQuit={() => {}} />)
    await tick()
    stdin.write('?')
    await tick()
    expect(lastFrame()).toContain('AIDE')
  })
})

describe('App : sessions qui vont et viennent, hauteur', () => {
  afterEach(() => cleanup())

  it('une session disparue ferme son détail ; son retour ne le rouvre pas', async () => {
    const store = new Store()
    const now = Date.now()
    const both = [info('alpha-svc', now), info('beta-app', now - 60_000)]
    store.setInfos(both)
    const cbs = new Set<() => void>()
    const snap: FeedSnapshot = { mode: 'live', settings: defaultSettings(), forced: {}, configFile: '/c/config.json', store, alerts: [], waiting: new Map(), notices: [], unacked: 0, pricing: DEFAULT_PRICING, claudeMode: 'unknown', claude: null, source: { home: '/h', retentionMin: 60, claudeRoot: null }, eventSeq: 0, events: () => [] }
    const feed: FeedLike = { mode: 'live', snapshot: () => snap, onChange: (cb) => (cbs.add(cb), () => cbs.delete(cb)), ack: () => {}, setMode: () => {}, updateSettings: () => {}, commandDetail: async () => ({ unavailable: 'introuvable' }), processCandidates: async () => ({ ok: false, reason: 'désactivé' }), stopProcesses: async () => ({ stopped: 0, changed: true, failures: [] }) }
    const changed = () => cbs.forEach((cb) => cb())
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    stdin.write('2')
    await tick()
    expect(lastFrame()).toContain('RÉSUMÉ')
    store.setInfos([both[0]])
    changed()
    await tick()
    expect(lastFrame()).not.toContain('RÉSUMÉ')
    store.setInfos(both)
    changed()
    await tick()
    expect(lastFrame()).not.toContain('RÉSUMÉ')
  })

  it('Tab focalise le journal de la vue globale : ↑ et PgPréc remontent, la position tient quand des lignes arrivent, Échap revient', async () => {
    const store = new Store()
    const now = Date.now()
    store.setInfos([info('alpha-svc', now), info('beta-app', now - 60_000)])
    const lines = Array.from({ length: 80 }, (_, i) => ({ ts: now - 100_000 + i * 1000, sessionId: 'alpha-svc', text: { icon: '·', tone: 'system' as const, text: `evt-${i}.`, error: false } }))
    const cbs = new Set<() => void>()
    const snap: FeedSnapshot = {
      mode: 'live', settings: defaultSettings(), forced: {}, configFile: '/c/config.json', store, alerts: [], waiting: new Map(), notices: [], unacked: 0, pricing: DEFAULT_PRICING, claudeMode: 'unknown', claude: null, source: { home: '/h', retentionMin: 60, claudeRoot: null },
      eventSeq: lines.length,
      events: (id, limit) => (limit != null ? lines.slice(-limit) : lines).filter((l) => !id || l.sessionId === id)
    }
    const feed: FeedLike = { mode: 'live', snapshot: () => snap, onChange: (cb) => (cbs.add(cb), () => cbs.delete(cb)), ack: () => {}, setMode: () => {}, updateSettings: () => {}, commandDetail: async () => ({ unavailable: 'introuvable' }), processCandidates: async () => ({ ok: false, reason: 'désactivé' }), stopProcesses: async () => ({ stopped: 0, changed: true, failures: [] }) }
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    expect(lastFrame()).toContain('JOURNAL · toutes les sessions  Tab journal')
    expect(lastFrame()).toContain('evt-79.')
    stdin.write('\t')
    await tick()
    expect(lastFrame()).toContain('▶ JOURNAL')
    expect(lastFrame()).toContain('[Tab] sessions')
    expect(lastFrame()).toMatch(/entrées 1–\d+ \/ 80/)
    stdin.write('\u001B[A')
    await tick()
    expect(lastFrame()).not.toContain('evt-79.')
    expect(lastFrame()).toContain('evt-78.')
    expect(lastFrame()).toMatch(/entrées 2–\d+ \/ 80/)
    // trois lignes arrivent : la vue ne bouge pas, l'indicateur les signale
    for (let i = 80; i < 83; i++) lines.push({ ts: now + i, sessionId: 'alpha-svc', text: { icon: '·', tone: 'system' as const, text: `evt-${i}.`, error: false } })
    snap.eventSeq = lines.length
    cbs.forEach((cb) => cb())
    await tick()
    expect(lastFrame()).toContain('evt-78.')
    expect(lastFrame()).not.toContain('evt-79.')
    expect(lastFrame()).toContain('+3 nouvelles')
    expect(lastFrame()).toMatch(/entrées 5–\d+ \/ 83/)
    stdin.write('\u001B[5~')
    await tick()
    expect(lastFrame()).not.toContain('evt-78.')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).toContain('JOURNAL · toutes les sessions  Tab journal')
    expect(lastFrame()).toContain('evt-82.')
    expect(lastFrame()).not.toContain('nouvelles')
  })

  it('le cadre laisse une ligne libre sous la hauteur du terminal', async () => {
    const feed = fakeFeed()
    const snap = feed.snapshot()
    const lines = Array.from({ length: 80 }, (_, i) => ({ ts: Date.now() - 100_000 + i * 1000, sessionId: 'alpha-svc', text: { icon: '·', tone: 'system' as const, text: 'e' + i, error: false } }))
    snap.events = (id, limit) => (limit != null ? lines.slice(-limit) : lines).filter((l) => !id || l.sessionId === id)
    const { lastFrame, stdin, stdout } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    stdin.write('1')
    await tick()
    stdin.write('	')
    await tick()
    stdin.write('	')
    await tick()
    expect(lastFrame()).toContain('e79')
    const rows = (stdout as { rows?: number }).rows ?? 24
    expect(lastFrame()!.split('\n').length).toBeLessThan(rows)
  })

  const strip = (s: string) => stripVTControlCharacters(s)
  it('LineView : lien OSC 8 autour du texte visible, rien sans liens', () => {
    const seg = { text: 'a.ts', link: 'vscode://file/C:/a.ts' }
    expect(render(<LineView lines={[[seg]]} />).lastFrame()).toContain('\u001b]8;;vscode://file/C:/a.ts\u0007a.ts\u001b]8;;\u0007')
    expect(render(<LineView lines={[[seg]]} links={false} />).lastFrame()).toBe('a.ts')
  })
  it('LineView : un lien tronqué garde la largeur visible du terminal', () => {
    const line = [{ text: 'AB ' }, { text: 'y.ts-very-long-name-here', link: 'vscode://file/C:/x/y.ts' }, { text: ' tail-xxxxxxxxxxxx' }]
    const f = render(<Box width={20}><LineView lines={[line]} /></Box>).lastFrame()!
    expect([...strip(f)].length).toBe(20)
  })
  it('App : liens du journal selon display.links', () => {
    const now = Date.now()
    const event: NeuralEvent = { kind: 'tool', sessionId: 'alpha-svc', ts: now - 1000, phase: 'start', callId: 'c1', tool: 'view', category: 'read', group: 'view', label: 'a.ts', path: 'C:\\r\\a.ts', line: 4 }
    const events = () => [{ ts: now - 1000, sessionId: 'alpha-svc', text: { icon: '◉', tone: 'read' as const, text: 'READ a.ts', error: false }, event }]
    const on = render(<App feed={fakeFeed({ events })} onQuit={() => {}} />).lastFrame()!
    expect(on).toContain('\u001b]8;;vscode://file/C:/r/a.ts:4\u0007')
    const settings = defaultSettings()
    settings.display.links = false
    const off = render(<App feed={fakeFeed({ events, settings })} onQuit={() => {}} />).lastFrame()!
    expect(off).toContain('READ a.ts')
    expect(off).not.toContain('\u001b]8;;')
  })
  it('f puis Entrée masque les commandes : le journal combiné ne les montre plus, le réglage est écrit', async () => {
    const store = new Store()
    const now = Date.now()
    store.setInfos([info('alpha-svc', now)])
    const settings = defaultSettings()
    const lines = [
      { ts: now - 2000, sessionId: 'alpha-svc', kind: 'command' as const, text: { icon: '❯', tone: 'command' as const, text: 'COMMAND pnpm lint', error: false } },
      { ts: now - 1000, sessionId: 'alpha-svc', kind: 'user' as const, text: { icon: '▶', tone: 'user' as const, text: 'USER PROMPT RECEIVED', error: false } }
    ]
    const cbs = new Set<() => void>()
    const snap: FeedSnapshot = {
      mode: 'live', settings, forced: {}, configFile: '/c/config.json', store, alerts: [], waiting: new Map(), notices: [], unacked: 0, pricing: DEFAULT_PRICING, claudeMode: 'unknown', claude: null, source: { home: '/h', retentionMin: 60, claudeRoot: null },
      eventSeq: 2,
      events: () => lines.filter((l) => settings.display.logShow[l.kind])
    }
    const updateSettings = vi.fn((mutate: (s: typeof settings) => void) => {
      mutate(settings)
      cbs.forEach((cb) => cb())
    })
    const feed: FeedLike = { mode: 'live', snapshot: () => snap, onChange: (cb) => (cbs.add(cb), () => cbs.delete(cb)), ack: () => {}, setMode: () => {}, updateSettings, commandDetail: async () => ({ unavailable: 'introuvable' }), processCandidates: async () => ({ ok: false, reason: 'désactivé' }), stopProcesses: async () => ({ stopped: 0, changed: true, failures: [] }) }
    const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
    await tick()
    expect(lastFrame()).toContain('COMMAND pnpm lint')
    stdin.write('f')
    await tick()
    expect(lastFrame()).toContain('FILTRE DU JOURNAL')
    stdin.write('\r')
    await tick()
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(settings.display.logShow.command).toBe(false)
    expect(lastFrame()).toContain('9/10 types affichés')
    stdin.write('\u001B')
    await tick()
    expect(lastFrame()).not.toContain('COMMAND pnpm lint')
    expect(lastFrame()).toContain('USER PROMPT RECEIVED')
    expect(lastFrame()).toContain('filtre 9/10')
    // t réaffiche tout
    stdin.write('f')
    await tick()
    stdin.write('t')
    await tick()
    expect(settings.display.logShow.command).toBe(true)
  })
})
