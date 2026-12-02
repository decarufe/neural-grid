// Navigation de la TUI : écran courant, sélection (suivie par id), surcouche, défilement. Réducteur pur.
import type { SessionRow } from './view-model'

export type DetailTab = 'summary' | 'tools' | 'log'
export type Screen = { name: 'overview' } | { name: 'detail'; id: string; tab: DetailTab }

export interface NavState {
  screen: Screen
  selectedId: string | null
  overlay: 'none' | 'help' | 'notifications'
  scroll: number
}

export type NavAction =
  | { type: 'up' }
  | { type: 'down' }
  | { type: 'open' }
  | { type: 'back' }
  | { type: 'jump'; index: number }
  | { type: 'tab'; dir: 1 | -1 }
  | { type: 'overlay'; which: 'help' | 'notifications' }
  | { type: 'sync' }

export const TABS: DetailTab[] = ['summary', 'tools', 'log']

export const initialNav: NavState = { screen: { name: 'overview' }, selectedId: null, overlay: 'none', scroll: 0 }

const detail = (id: string): Screen => ({ name: 'detail', id, tab: 'summary' })

/** Réduit une action. Renvoie le même objet quand rien ne change (sync est envoyé à chaque rendu). */
export function navReduce(state: NavState, action: NavAction, rows: SessionRow[]): NavState {
  const scrolling = state.overlay !== 'none' || state.screen.name === 'detail'
  switch (action.type) {
    case 'sync': {
      let s = state
      if (!s.selectedId || !rows.some((r) => r.id === s.selectedId)) {
        const first = rows[0]?.id ?? null
        if (first !== s.selectedId) s = { ...s, selectedId: first }
      }
      if (s.screen.name === 'detail') {
        const id = s.screen.id
        if (!rows.some((r) => r.id === id)) s = { ...s, screen: { name: 'overview' }, scroll: 0 }
      }
      return s
    }
    case 'up':
    case 'down': {
      const d = action.type === 'up' ? -1 : 1
      if (scrolling) {
        const scroll = Math.max(0, state.scroll + d)
        return scroll === state.scroll ? state : { ...state, scroll }
      }
      const i = rows.findIndex((r) => r.id === state.selectedId)
      const next = rows[Math.max(0, Math.min(rows.length - 1, (i < 0 ? 0 : i) + d))]
      return next && next.id !== state.selectedId ? { ...state, selectedId: next.id } : state
    }
    case 'open':
      if (state.overlay !== 'none' || state.screen.name !== 'overview' || !state.selectedId) return state
      if (!rows.some((r) => r.id === state.selectedId)) return state
      return { ...state, screen: detail(state.selectedId), scroll: 0 }
    case 'back':
      if (state.overlay !== 'none') return { ...state, overlay: 'none', scroll: 0 }
      if (state.screen.name === 'detail') return { ...state, screen: { name: 'overview' }, selectedId: state.screen.id, scroll: 0 }
      return state
    case 'jump': {
      const r = rows[action.index - 1]
      if (!r) return state
      return { ...state, screen: detail(r.id), selectedId: r.id, overlay: 'none', scroll: 0 }
    }
    case 'tab': {
      if (state.screen.name !== 'detail' || state.overlay !== 'none') return state
      const i = TABS.indexOf(state.screen.tab)
      const tab = TABS[(i + action.dir + TABS.length) % TABS.length]
      return { ...state, screen: { ...state.screen, tab }, scroll: 0 }
    }
    case 'overlay':
      return { ...state, overlay: state.overlay === action.which ? 'none' : action.which, scroll: 0 }
  }
}
