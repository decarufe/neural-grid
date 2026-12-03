// Application Ink : vue globale des sessions, détail d'une session, surcouches. Ne fait qu'afficher des lignes.
import { useEffect, useReducer, useRef, useState, type JSX } from 'react'
import { useInput, useStdout } from 'ink'
import type { FeedSnapshot } from '../feed'
import type { Settings } from '../../src/settings'
import { clampLogScroll, initialNav, navReduce, type LogCtx, type NavAction, type NavState } from '../nav'
import { configKeyToCommand, keyToCommand } from '../keys'
import { detailVM, overviewVM, type SessionRow } from '../view-model'
import { footerLine, logPageSize, logView, overviewLines } from './overview-lines'
import { detailChartRows, detailHeader, logLines, summaryLines, toolsLines } from './detail-lines'
import { helpLines, notificationLines } from './overlay-lines'
import { CONFIG_ITEMS, configItemLine, configLines } from './config-lines'
import { LineView } from './line-view'
import { C, type Line, type Seg } from './lines'
import { UNITS } from '../../src/cost'

export interface FeedLike {
  snapshot(): FeedSnapshot
  onChange(cb: () => void): () => void
  ack(): void
  setMode(m: 'live' | 'demo'): void
  updateSettings(mutate: (s: Settings) => void): void
  readonly mode: 'live' | 'demo'
}

/**
 * Lignes réservées hors du corps défilant : en-tête (3), pied (1) et une ligne libre. Un cadre aussi haut que le terminal
 * fait effacer tout l'écran à Ink à chaque rendu (scintillement).
 */
const CHROME_ROWS = 5

/** Touches retirées du pied du détail, dans cet ordre, quand la largeur manque ; [?] aide et [q] quitter restent toujours. */
const DETAIL_FOOTER_DROP = ['n', 'c', 'Tab', 'Échap', '↑↓']

export function detailFooter(unacked: number, width = Infinity): Line {
  let keys: [string, string][] = [['Tab', 'onglet'], ['↑↓', 'défiler'], ['Échap', 'retour'], ['n', `notifications${unacked ? ` (${unacked})` : ''}`], ['c', 'config'], ['?', 'aide'], ['q', 'quitter']]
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

  useInput((input, key) => {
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
    else if (cmd.type === 'unit') feed.updateSettings((s) => { s.cost.unit = UNITS[(UNITS.indexOf(s.cost.unit) + 1) % UNITS.length] })
    else dispatch(cmd)
  })

  const d = view.screen.name === 'detail' ? detailVM(snap, view.screen.id, now, unit) : null

  let top: Line[]
  let body: Line[]
  let footer: Line
  let scrolls = true
  if (d && view.screen.name === 'detail') {
    top = detailHeader(d, view.screen.tab, now)
    body = view.screen.tab === 'summary' ? summaryLines(d, now, width, detailChartRows(snap.settings.display.chartRows, termRows)) : view.screen.tab === 'tools' ? toolsLines(d, now, width) : logLines(d, width)
    footer = detailFooter(vm.unacked, width)
  } else {
    const all = overviewLines(vm, width, view.selectedId, termRows - 1, logView(vm, view))
    top = all.slice(0, 2)
    body = all.slice(2, -1)
    footer = all[all.length - 1] ?? footerLine(vm.unacked)
    scrolls = false
  }
  if (view.overlay !== 'none') {
    body = view.overlay === 'help' ? helpLines() : view.overlay === 'config' ? configLines(snap.settings, snap.forced, view.configCursor, width, snap.configFile) : notificationLines(snap.notices, now)
    scrolls = true
  }

  // Une page vaut la hauteur visible : le corps défilant (détail, surcouche) ou le journal de la vue globale.
  logRef.current = { ctx: { logSeq: vm.logSeq, logPage: scrolls ? height : logPageSize(vm, width, termRows - 1) }, len: vm.log.length }

  let shown = body
  if (scrolls) {
    const max = Math.max(0, body.length - height)
    maxScrollRef.current = max
    const scroll = view.overlay === 'config' ? Math.min(max, Math.max(0, configItemLine(view.configCursor) - height + 1)) : Math.min(view.scroll, max)
    shown = body.slice(scroll, scroll + height)
  } else maxScrollRef.current = 0
  return <LineView lines={[...top, ...shown, footer]} links={snap.settings.display.links} />
}
