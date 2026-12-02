// Application Ink : vue globale des sessions, détail d'une session, surcouches. Ne fait qu'afficher des lignes.
import { useEffect, useReducer, useRef, useState, type JSX } from 'react'
import { useInput, useStdout } from 'ink'
import type { FeedSnapshot } from '../feed'
import { initialNav, navReduce, type NavAction, type NavState } from '../nav'
import { keyToCommand } from '../keys'
import { detailVM, overviewVM, type SessionRow } from '../view-model'
import { overviewLines } from './overview-lines'
import { LineView } from './line-view'
import { C, type Line } from './lines'

export interface FeedLike {
  snapshot(): FeedSnapshot
  onChange(cb: () => void): () => void
  ack(): void
  setMode(m: 'live' | 'demo'): void
  readonly mode: 'live' | 'demo'
}

const TAB_LABEL = { summary: 'RÉSUMÉ', tools: 'OUTILS', log: 'JOURNAL' } as const

export function App(props: { feed: FeedLike; clock?: () => number; onQuit: () => void }): JSX.Element {
  const { feed, onQuit } = props
  const clock = props.clock ?? Date.now
  const { stdout } = useStdout()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const [nav, setNav] = useState<NavState>(initialNav)
  const rowsRef = useRef<SessionRow[]>([])

  useEffect(() => feed.onChange(refresh), [feed])
  useEffect(() => {
    const t = setInterval(refresh, 1000)
    return () => clearInterval(t)
  }, [])

  const now = clock()
  const snap = feed.snapshot()
  const vm = overviewVM(snap, now)
  rowsRef.current = vm.rows
  // La sélection suit un id : chaque rendu resynchronise l'état avec les lignes courantes.
  const view = navReduce(nav, { type: 'sync' }, vm.rows)
  const dispatch = (a: NavAction) => setNav((prev) => navReduce(navReduce(prev, { type: 'sync' }, rowsRef.current), a, rowsRef.current))

  useInput((input, key) => {
    const cmd = keyToCommand(input, key)
    if (!cmd) return
    if (cmd.type === 'quit') onQuit()
    else if (cmd.type === 'ack') feed.ack()
    else if (cmd.type === 'demo') feed.setMode(feed.mode === 'demo' ? 'live' : 'demo')
    else dispatch(cmd)
  })

  const width = stdout?.columns ?? 100
  let lines: Line[]
  if (view.screen.name === 'detail') {
    const d = detailVM(snap, view.screen.id, now)
    lines = d
      ? [
          [{ text: `‹ ${d.row.index} `, color: C.label }, { text: d.row.name, color: d.row.color, bold: true }],
          [{ text: (['summary', 'tools', 'log'] as const).map((t) => TAB_LABEL[t]).join(' · '), color: C.title }]
        ]
      : []
  } else lines = overviewLines(vm, width, view.selectedId)
  return <LineView lines={lines} />
}
