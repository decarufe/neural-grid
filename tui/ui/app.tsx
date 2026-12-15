// Application Ink : vue globale des sessions, détail d'une session, surcouches. Ne fait qu'afficher des lignes.
import { useEffect, useReducer, useRef, useState, type JSX } from 'react'
import { useInput, useStdout } from 'ink'
import type { FeedSnapshot } from '../feed'
import type { Settings } from '../../src/settings'
import { clampLogScroll, initialNav, navReduce, type LogCtx, type NavAction, type NavState } from '../nav'
import { commandsKeyToCommand, configKeyToCommand, filterKeyToCommand, keyToCommand, stopKeyToCommand } from '../keys'
import { detailVM, overviewVM, type SessionRow } from '../view-model'
import { footerLine, logPageSize, logPages, logView, overviewLines } from './overview-lines'
import { detailChartRows, detailHeader, logLines, summaryLines, toolsLines } from './detail-lines'
import { helpLines, notificationLines } from './overlay-lines'
import { CONFIG_ITEMS, configItemLine, configLines } from './config-lines'
import { filterCursorLine, filterLines } from './filter-lines'
import { LOG_KINDS } from '../../src/log-filter'
import { LineView } from './line-view'
import { C, type Line, type Seg } from './lines'
import { UNITS } from '../../src/cost'
import { commandList } from '../../src/derive'
import { sourceOf, type CandidatesResult, type CommandDetail, type StopReport, type StopTarget } from '../../shared/types'
import { commandCursorLine, commandListFor, commandListLines, commandLoadingLines, commandViewLines } from './command-lines'
import { agentStopOptions, confirmFits, moveStop, stopChosen, stopCursorLine, stopLines, stopTargetOptions, toggleStop, type StopStep } from './stop-lines'

export interface FeedLike {
  snapshot(): FeedSnapshot
  onChange(cb: () => void): () => void
  ack(): void
  setMode(m: 'live' | 'demo'): void
  updateSettings(mutate: (s: Settings) => void): void
  /** texte complet et sortie d'une commande, lus à la demande ; jamais gardés par le Feed */
  commandDetail(sessionId: string, callId: string): Promise<CommandDetail>
  /** processus candidats à l'arrêt, relevés à la demande ; chaque candidat porte un jeton à usage unique */
  processCandidates(sessionId: string, target: StopTarget, all?: boolean): Promise<CandidatesResult>
  /** arrête les processus des jetons confirmés ; le Feed refait un relevé et n'arrête rien si un processus a changé */
  stopProcesses(tokens: string[]): Promise<StopReport>
  readonly mode: 'live' | 'demo'
}

/**
 * Lignes réservées hors du corps défilant : en-tête (3), pied (1) et une ligne libre. Un cadre aussi haut que le terminal
 * fait effacer tout l'écran à Ink à chaque rendu (scintillement).
 */
const CHROME_ROWS = 5

/** Touches retirées du pied du détail, dans cet ordre, quand la largeur manque ; [?] aide et [q] quitter restent toujours. */
const DETAIL_FOOTER_DROP = ['g', 'f', 'n', 'x', 'c', 'Tab', 'Échap', '↑↓']

export function detailFooter(unacked: number, width = Infinity): Line {
  let keys: [string, string][] = [['Tab', 'onglet'], ['↑↓', 'défiler'], ['Échap', 'retour'], ['x', 'commandes'], ['f', 'filtre'], ['g', 'graphique'], ['n', `notifications${unacked ? ` (${unacked})` : ''}`], ['c', 'config'], ['?', 'aide'], ['q', 'quitter']]
  const build = (): Line => keys.flatMap(([k, label], i): Seg[] => [{ text: (i ? ' ' : '') + `[${k}]`, color: C.title }, { text: ' ' + label, color: C.label }])
  const wide = (l: Line) => l.reduce((n, s) => n + [...s.text].length, 0)
  for (const drop of DETAIL_FOOTER_DROP) {
    if (wide(build()) <= width) break
    keys = keys.filter(([k]) => k !== drop)
  }
  return build()
}

export function App(props: { feed: FeedLike; clock?: () => number; onQuit: () => void }): JSX.Element {
  const { feed, onQuit } = props
  const clock = props.clock ?? Date.now
  const { stdout } = useStdout()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const [nav, setNav] = useState<NavState>(initialNav)
  const rowsRef = useRef<SessionRow[]>([])
  const maxScrollRef = useRef(0)
  const logRef = useRef<{ ctx: LogCtx; len: number }>({ ctx: { logSeq: 0, logPage: 1 }, len: 0 })
  // Vue d'une commande : le contenu vit ici seulement, demandé à l'ouverture et oublié à la fermeture.
  const [cmdDetail, setCmdDetail] = useState<CommandDetail | null>(null)
  const cmdReq = useRef(0)
  const cmdReread = useRef(false)
  // Arrêt : l'état vit ici seulement (jamais dans le Feed) et est oublié à la fermeture ; `stopReq` écarte une réponse périmée.
  const [stop, setStop] = useState<StopStep | null>(null)
  const stopReq = useRef(0)
  const stopCtx = useRef<{ sessionId: string; target: StopTarget } | null>(null)
  const stopBack = useRef<StopStep | null>(null)
  const stopBusy = useRef(false)

  useEffect(() => feed.onChange(refresh), [feed])
  useEffect(() => {
    const t = setInterval(refresh, 1000)
    return () => clearInterval(t)
  }, [])

  const now = clock()
  const snap = feed.snapshot()
  const unit = snap.settings.cost.unit
  const vm = overviewVM(snap, now, unit)
  rowsRef.current = vm.rows
  const width = stdout?.columns ?? 100
  const termRows = stdout?.rows ?? 24
  const height = Math.max(3, termRows - CHROME_ROWS)
  // La sélection suit un id : chaque rendu resynchronise l'état avec les lignes courantes.
  const view = navReduce(nav, { type: 'sync' }, vm.rows)
  // … et garde le résultat : un détail fermé parce que sa session a disparu ne se rouvre pas à son retour.
  useEffect(() => {
    if (view !== nav) setNav(view)
  })
  const dispatch = (a: NavAction) =>
    setNav((prev) => {
      const { ctx, len } = logRef.current
      const next = clampLogScroll(navReduce(navReduce(prev, { type: 'sync' }, rowsRef.current), a, rowsRef.current, ctx), ctx, len)
      return next.scroll > maxScrollRef.current ? { ...next, scroll: maxScrollRef.current } : next
    })

  // Commandes de la session ouverte (liste ou vue d'une commande)
  const cmdSessionId = view.screen.name === 'detail' ? view.screen.id : null
  const cmdSession = cmdSessionId && (view.overlay === 'commands' || view.overlay === 'command' || view.overlay === 'stop') ? snap.store.sessions.get(cmdSessionId) : undefined
  const cmdLastActivity = cmdSession ? cmdSession.info?.lastActivity ?? cmdSession.lastTs : 0
  const cmdList = cmdSession ? commandListFor(commandList(cmdSession), !!cmdSession.info?.dormant, cmdLastActivity) : { running: [], done: [] }
  const cmdFlat = [...cmdList.running, ...cmdList.done]
  const cmdCursor = Math.min(view.cmdCursor, Math.max(0, cmdFlat.length - 1))
  const openId = view.overlay === 'command' || view.overlay === 'stop' ? view.cmdId : null
  const openCall = cmdSessionId && openId ? cmdFlat.find((c) => c.callId === openId) : undefined

  const agentName = (id: string | undefined) => (id ? cmdSession?.agents.get(id)?.name : undefined)
  // l'arrêt n'est proposé que pour Copilot CLI et Claude Code en live (revérifié à chaque touche)
  const source = cmdSessionId ? sourceOf(cmdSessionId) : null
  const detailSession = cmdSessionId ? snap.store.sessions.get(cmdSessionId) : undefined
  const canStop = snap.settings.commands.stop && snap.mode === 'live' && !!detailSession && !detailSession.info?.demo && (source === 'claude' || source === 'copilot')
  // session sans aucune commande vue : `s` vise l'agent entier (parité avec le bouton « Arrêter l'agent… » du dashboard)
  const noCommands = !detailSession?.commandLog.length

  const readCommand = (sessionId: string, callId: string) => {
    const req = ++cmdReq.current
    const keep = (d: CommandDetail) => {
      if (cmdReq.current === req) setCmdDetail(d)
    }
    feed.commandDetail(sessionId, callId).then(keep, () => keep({ unavailable: 'introuvable' }))
  }
  useEffect(() => {
    if (!cmdSessionId || !openId) return
    cmdReread.current = false
    readCommand(cmdSessionId, openId)
    return () => {
      cmdReq.current++
      setCmdDetail(null)
    }
  }, [feed, cmdSessionId, openId])
  // Une commande ouverte pendant qu'elle tournait est relue une seule fois quand elle se termine.
  // (la fin vient de la commande enregistrée, pas de la liste affichée : une session dormante y met des fins fictives)
  const ended = !!cmdSession?.commandLog.some((c) => c.callId === openId && c.end !== null)
  const shownRunning = !!cmdDetail && 'state' in cmdDetail && cmdDetail.state === 'running'
  useEffect(() => {
    if (!cmdSessionId || !openId || !ended || !shownRunning || cmdReread.current) return
    cmdReread.current = true
    readCommand(cmdSessionId, openId)
  })

  useEffect(() => {
    if (view.overlay === 'stop') return
    stopReq.current++
    stopBack.current = null
    setStop(null)
  }, [view.overlay])

  const openStop = () => {
    const call = view.overlay === 'command' ? openCall : view.overlay === 'commands' ? cmdFlat[cmdCursor] : undefined
    if (!canStop || !cmdSessionId || !call) return
    stopReq.current++
    stopBack.current = null
    stopCtx.current = { sessionId: cmdSessionId, target: { kind: 'command', callId: call.callId } }
    setStop({ step: 'target', options: stopTargetOptions(call, agentName(call.agentId)), cursor: 0 })
    dispatch({ type: 'stop-open' })
  }
  /**
   * Session sans commande, depuis sa liste (vide) ou son détail : seule cible, l'agent entier. Mêmes gardes que `openStop`
   * (`canStop` : réglage, live, source). Depuis le détail, la liste vide s'ouvre dessous : Échap y revient.
   */
  const openAgentStop = () => {
    if (!canStop || !cmdSessionId || !noCommands) return
    if (view.overlay !== 'commands' && !(view.overlay === 'none' && view.screen.name === 'detail')) return
    stopReq.current++
    stopBack.current = null
    stopCtx.current = { sessionId: cmdSessionId, target: { kind: 'agent' } }
    setStop({ step: 'target', options: agentStopOptions(), cursor: 0 })
    if (view.overlay === 'none') dispatch({ type: 'commands' })
    dispatch({ type: 'stop-open' })
  }
  /** Relevé des processus de la cible choisie (`all` : tous ceux de l'agent). */
  const fetchCandidates = (all: boolean) => {
    const ctx = stopCtx.current
    if (!ctx) return
    const req = ++stopReq.current
    setStop({ step: 'loading' })
    const keep = (result: CandidatesResult) => {
      if (stopReq.current !== req) return
      const checked = new Set(result.ok ? result.candidates.filter((c) => c.preselected).map((c) => c.pid) : [])
      setStop({ step: 'candidates', result, checked, cursor: 0 })
    }
    feed.processCandidates(ctx.sessionId, ctx.target, all).then(keep, () => keep({ ok: false, reason: 'agent introuvable ou non vérifiable' }))
  }
  /** Arrête les candidats confirmés, par jeton ; appelé seulement par la touche `o` de l'étape de confirmation. */
  const confirmStop = (step: StopStep & { step: 'confirm' }) => {
    if (!step.chosen.length) return
    const req = ++stopReq.current
    stopBusy.current = true
    setStop({ step: 'loading' })
    const done = (report: StopReport) => {
      stopBusy.current = false
      if (stopReq.current === req) setStop({ step: 'report', report })
    }
    feed.stopProcesses(step.chosen.map((c) => c.token)).then(done, () => done({ stopped: 0, changed: true, failures: [] }))
  }

  useInput((input, key) => {
    if (view.overlay === 'stop') {
      const step = stop ?? ({ step: 'loading' } as StopStep)
      let c = stopKeyToCommand(input, key, step.step)
      if (!c) return
      if (c.type === 'quit') return onQuit()
      if (stopBusy.current) return // arrêt en cours : aucune touche n'agit avant le compte rendu
      if (!canStop) c = { type: 'stop-close' } // réglage coupé entre-temps : plus rien ne part
      if (c.type === 'stop-close') dispatch({ type: 'stop-close' })
      else if (c.type === 'stop-move') setStop(moveStop(step, c.dir))
      else if (c.type === 'stop-toggle') setStop(toggleStop(step))
      else if (c.type === 'stop-all') fetchCandidates(true)
      else if (c.type === 'stop-enter') {
        if (step.step === 'target') {
          const option = step.options[step.cursor]
          if (option && stopCtx.current) {
            stopCtx.current = { ...stopCtx.current, target: option.target }
            fetchCandidates(false)
          }
        } else if (step.step === 'candidates' && stopCtx.current) {
          const chosen = stopChosen(step)
          if (!chosen.length) return
          stopBack.current = step
          setStop({ step: 'confirm', chosen, target: stopCtx.current.target.kind })
        }
      } else if (c.type === 'stop-cancel') {
        if (stopBack.current) setStop(stopBack.current)
        else dispatch({ type: 'stop-close' })
      } else if (c.type === 'stop-confirm' && step.step === 'confirm') {
        // `o` ne confirme que ce qui est entièrement visible : question, mises en garde et au moins un processus
        if (confirmFits(step, width, height)) confirmStop(step)
        else if (stopBack.current) setStop(stopBack.current)
      }
      return
    }
    if (view.overlay === 'commands') {
      const c = commandsKeyToCommand(input, key)
      if (!c) return
      if (c.type === 'quit') onQuit()
      else if (c.type === 'stop') noCommands ? openAgentStop() : openStop()
      else if (c.type === 'cmd-enter') {
        const rec = cmdFlat[cmdCursor]
        if (rec) dispatch({ type: 'cmd-open', callId: rec.callId })
      } else dispatch(c)
      return
    }
    if (view.overlay === 'filter') {
      const flt = filterKeyToCommand(input, key)
      if (!flt) return
      if (flt.type === 'quit') onQuit()
      else if (flt.type === 'flt-toggle') {
        const k = LOG_KINDS[view.filterCursor]
        if (k) feed.updateSettings((s) => { s.display.logShow[k] = !s.display.logShow[k] })
      } else if (flt.type === 'flt-all') feed.updateSettings((s) => { for (const k of LOG_KINDS) s.display.logShow[k] = true })
      else dispatch(flt)
      return
    }
    if (view.overlay === 'config') {
      const cfg = configKeyToCommand(input, key)
      if (!cfg) return
      if (cfg.type === 'quit') onQuit()
      else if (cfg.type === 'cfg-change') {
        const item = CONFIG_ITEMS[view.configCursor]
        const forced: Partial<Record<string, string>> = snap.forced
        // un réglage imposé par une option de la ligne de commande n'est pas modifiable ici
        if (item && !forced[item.path]) feed.updateSettings((s) => item.step(s, cfg.dir, cfg.wrap))
      } else dispatch(cfg)
      return
    }
    const cmd = keyToCommand(input, key)
    if (!cmd) return
    if (cmd.type === 'quit') onQuit()
    else if (cmd.type === 'ack') feed.ack()
    else if (cmd.type === 'demo') feed.setMode(feed.mode === 'demo' ? 'live' : 'demo')
    else if (cmd.type === 'stop') {
      if (view.overlay === 'command') openStop()
      else if (view.overlay === 'none') openAgentStop()
    } else if (cmd.type === 'unit') feed.updateSettings((s) => { s.cost.unit = UNITS[(UNITS.indexOf(s.cost.unit) + 1) % UNITS.length] })
    else dispatch(cmd)
  })

  const d = view.screen.name === 'detail' ? detailVM(snap, view.screen.id, now, unit) : null

  let top: Line[]
  let body: Line[]
  let footer: Line
  let scrolls = true
  if (d && view.screen.name === 'detail') {
    top = detailHeader(d, view.screen.tab, now)
    body = view.screen.tab === 'summary' ? summaryLines(d, now, width, detailChartRows(snap.settings.display.chartRows, termRows), view.chart) : view.screen.tab === 'tools' ? toolsLines(d, now, width) : logLines(d, width)
    footer = detailFooter(vm.unacked, width)
  } else {
    const all = overviewLines(vm, width, view.selectedId, termRows - 1, logView(vm, view), view.chart)
    top = all.slice(0, 2)
    body = all.slice(2, -1)
    footer = all[all.length - 1] ?? footerLine(vm.unacked)
    scrolls = false
  }
  if (view.overlay !== 'none') {
    body = view.overlay === 'help' ? helpLines()
      : view.overlay === 'filter' ? filterLines(snap.settings.display.logShow, view.filterCursor, width)
      : view.overlay === 'config' ? configLines(snap.settings, snap.forced, view.configCursor, width, snap.configFile)
      : view.overlay === 'commands' ? commandListLines(cmdList, agentName, cmdCursor, now, width, canStop)
      : view.overlay === 'stop' ? stopLines(stop ?? { step: 'loading' }, width, height)
      : view.overlay === 'command' ? (cmdDetail ? commandViewLines(cmdDetail, agentName(('agentId' in cmdDetail ? cmdDetail.agentId : undefined) ?? openCall?.agentId), now, width, cmdSession?.info?.dormant ? cmdLastActivity : undefined, canStop) : commandLoadingLines(canStop))
      : notificationLines(snap.notices, now)
    scrolls = true
  }

  // Une page vaut la hauteur visible : le corps défilant (détail, surcouche) ou le journal de la vue globale.
  const logPage = scrolls ? height : logPageSize(vm, width, termRows - 1)
  logRef.current = { ctx: { logSeq: vm.logSeq, logPage, ...(scrolls ? {} : { logPages: logPages(vm.log, logPage, logView(vm, view).offset) }), cmdCount: cmdFlat.length }, len: vm.log.length }

  let shown = body
  if (scrolls) {
    const max = Math.max(0, body.length - height)
    maxScrollRef.current = max
    const scroll = view.overlay === 'config' ? Math.min(max, Math.max(0, configItemLine(view.configCursor) - height + 1))
      : view.overlay === 'filter' ? Math.min(max, Math.max(0, filterCursorLine(view.filterCursor) - height + 1))
      : view.overlay === 'commands' ? Math.min(max, Math.max(0, commandCursorLine(cmdList, cmdCursor) - height + 1))
      : view.overlay === 'stop' ? Math.min(max, Math.max(0, stopCursorLine(stop ?? { step: 'loading' }, width, height) - height + 1))
      : Math.min(view.scroll, max)
    shown = body.slice(scroll, scroll + height)
  } else maxScrollRef.current = 0
  return <LineView lines={[...top, ...shown, footer]} links={snap.settings.display.links} />
}
