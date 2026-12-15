// Navigation de la TUI : écran courant, sélection (suivie par id), surcouche, défilement, focus du journal. Réducteur pur.
import type { SessionRow } from './view-model'
import { CONFIG_ITEMS } from './ui/config-lines'
import { LOG_KINDS } from '../src/log-filter'
import type { ChartView } from './ui/gantt'

export type DetailTab = 'summary' | 'tools' | 'log'
export type Screen = { name: 'overview' } | { name: 'detail'; id: string; tab: DetailTab }

export interface NavState {
  screen: Screen
  selectedId: string | null
  overlay: 'none' | 'help' | 'notifications' | 'config' | 'filter' | 'commands' | 'command' | 'stop'
  scroll: number
  /** page de configuration : réglage sélectionné */
  configCursor: number
  /** filtre du journal : type sélectionné (indice dans LOG_KINDS) */
  filterCursor: number
  /** liste des commandes : ligne sélectionnée (en cours puis terminées) */
  cmdCursor: number
  /** vue d'une commande : identifiant d'appel de la commande ouverte ; null sinon (gardé pendant l'arrêt lancé depuis cette vue) */
  cmdId: string | null
  /** vue globale : ce qui reçoit ↑↓ et PgPréc/PgSuiv */
  focus: 'sessions' | 'log'
  /** entrées du journal combiné au-dessus de la plus récente */
  logScroll: number
  /** numéro de séquence du journal quand le défilement a commencé ; 0 si logScroll === 0 */
  logSeq: number
  /** graphique des tokens/min ou Gantt du temps par activité (vue globale et résumé) ; gardé en ouvrant et en quittant le détail */
  chart: ChartView
}

/** Pages du journal combiné, en entrées : une entrée peut prendre plusieurs lignes de terminal. */
export interface LogPages {
  /** entrées visibles : un PgPréc avance d'autant vers le plus ancien */
  older: number
  /** entrées de la page juste au-dessus : un PgSuiv */
  newer: number
  /** entrées de la page la plus ancienne : borne du défilement */
  oldest: number
}

/** Contexte du journal combiné : séquence courante du Feed et hauteur visible (une page). */
export interface LogCtx {
  logSeq: number
  logPage: number
  /** journal combiné ; absent : une ligne par entrée, donc `logPage` partout */
  logPages?: LogPages
  /** liste des commandes : nombre de lignes sélectionnables (en cours + terminées) */
  cmdCount?: number
}

export type NavAction =
  | { type: 'up' }
  | { type: 'down' }
  | { type: 'open' }
  | { type: 'back' }
  | { type: 'jump'; index: number }
  | { type: 'tab'; dir: 1 | -1 }
  | { type: 'overlay'; which: 'help' | 'notifications' | 'config' | 'filter' }
  | { type: 'cfg-move'; dir: 1 | -1 }
  | { type: 'flt-move'; dir: 1 | -1 }
  | { type: 'commands' }
  | { type: 'cmd-move'; dir: 1 | -1 }
  | { type: 'cmd-open'; callId: string }
  | { type: 'stop-open' }
  | { type: 'stop-close' }
  | { type: 'page'; dir: 1 | -1 }
  | { type: 'home' }
  | { type: 'chart' }
  | { type: 'sync' }

export const TABS: DetailTab[] = ['summary', 'tools', 'log']

export const initialNav: NavState = {
  screen: { name: 'overview' }, selectedId: null, overlay: 'none', scroll: 0, configCursor: 0, filterCursor: 0, cmdCursor: 0, cmdId: null, focus: 'sessions', logScroll: 0, logSeq: 0, chart: 'tokens'
}

/** sans contexte (tests, appels anciens) : une page de 10 lignes */
const NO_CTX: LogCtx = { logSeq: 0, logPage: 10 }

const detail = (id: string): Screen => ({ name: 'detail', id, tab: 'summary' })

/** Nouveau décalage du journal ; le numéro de séquence est figé au premier défilement et oublié au retour à 0. */
function moveLog(state: NavState, logScroll: number, ctx: LogCtx): NavState {
  const v = Math.max(0, logScroll)
  if (v === state.logScroll) return state
  if (v === 0) return { ...state, logScroll: 0, logSeq: 0 }
  return { ...state, logScroll: v, logSeq: state.logScroll === 0 ? ctx.logSeq : state.logSeq }
}

const blurLog = (state: NavState): NavState => ({ ...state, focus: 'sessions', logScroll: 0, logSeq: 0 })

/**
 * Borne le défilement du journal à la page la plus ancienne (`logLen` entrées, dont les nouvelles depuis le début du
 * défilement). Reste en mode défilé (au moins 1) tant que le journal dépasse une page.
 */
export function clampLogScroll(state: NavState, ctx: LogCtx, logLen: number): NavState {
  if (state.logScroll === 0) return state
  const fresh = Math.max(0, ctx.logSeq - state.logSeq)
  const page = ctx.logPages?.oldest ?? ctx.logPage
  const max = logLen <= page ? 0 : Math.max(1, logLen - page - fresh)
  if (state.logScroll <= max) return state
  return max === 0 ? { ...state, logScroll: 0, logSeq: 0 } : { ...state, logScroll: max }
}

/** Fin de l'arrêt : retour à la vue d'où il est parti (la commande ouverte, sinon la liste). */
const stopClosed = (state: NavState): NavState => ({ ...state, overlay: state.cmdId ? 'command' : 'commands', scroll: 0 })

/** Réduit une action. Renvoie le même objet quand rien ne change (sync est envoyé à chaque rendu). */
export function navReduce(state: NavState, action: NavAction, rows: SessionRow[], ctx: LogCtx = NO_CTX): NavState {
  const scrolling = state.overlay !== 'none' || state.screen.name === 'detail'
  const logOn = !scrolling && state.focus === 'log'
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
      // les commandes sont celles d'une session : sans détail ouvert, plus de liste ni de vue
      if (s.screen.name !== 'detail' && (s.overlay === 'commands' || s.overlay === 'command' || s.overlay === 'stop')) s = { ...s, overlay: 'none', scroll: 0, cmdCursor: 0, cmdId: null }
      return s
    }
    case 'up':
    case 'down': {
      const d = action.type === 'up' ? -1 : 1
      if (scrolling) {
        const scroll = Math.max(0, state.scroll + d)
        return scroll === state.scroll ? state : { ...state, scroll }
      }
      if (logOn) return moveLog(state, state.logScroll - d, ctx)
      const i = rows.findIndex((r) => r.id === state.selectedId)
      const next = rows[Math.max(0, Math.min(rows.length - 1, (i < 0 ? 0 : i) + d))]
      return next && next.id !== state.selectedId ? { ...state, selectedId: next.id } : state
    }
    case 'open':
      if (state.overlay !== 'none' || state.screen.name !== 'overview' || !state.selectedId) return state
      if (!rows.some((r) => r.id === state.selectedId)) return state
      return { ...state, screen: detail(state.selectedId), scroll: 0 }
    case 'back':
      if (state.overlay === 'stop') return stopClosed(state)
      if (state.overlay === 'command') return { ...state, overlay: 'commands', scroll: 0, cmdId: null }
      if (state.overlay !== 'none') return { ...state, overlay: 'none', scroll: 0, cmdCursor: 0 }
      if (state.screen.name === 'detail') return { ...state, screen: { name: 'overview' }, selectedId: state.screen.id, scroll: 0 }
      if (state.focus === 'log') return blurLog(state)
      return state
    case 'jump': {
      const r = rows[action.index - 1]
      if (!r) return state
      return { ...state, screen: detail(r.id), selectedId: r.id, overlay: 'none', scroll: 0, cmdCursor: 0, cmdId: null }
    }
    case 'tab': {
      if (state.overlay !== 'none') return state
      if (state.screen.name === 'overview') return state.focus === 'log' ? blurLog(state) : { ...state, focus: 'log' }
      const i = TABS.indexOf(state.screen.tab)
      const tab = TABS[(i + action.dir + TABS.length) % TABS.length]
      return { ...state, screen: { ...state.screen, tab }, scroll: 0 }
    }
    case 'page': {
      if (logOn) return moveLog(state, state.logScroll - action.dir * ((action.dir < 0 ? ctx.logPages?.older : ctx.logPages?.newer) ?? ctx.logPage), ctx)
      const scroll = Math.max(0, state.scroll + action.dir * ctx.logPage)
      return !scrolling || scroll === state.scroll ? state : { ...state, scroll }
    }
    case 'home':
      if (logOn) return moveLog(state, 0, ctx)
      return scrolling && state.scroll !== 0 ? { ...state, scroll: 0 } : state
    case 'chart':
      return state.overlay !== 'none' ? state : { ...state, chart: state.chart === 'tokens' ? 'gantt' : 'tokens' }
    case 'overlay': {
      const overlay = state.overlay === action.which ? 'none' : action.which
      const next: NavState = { ...state, overlay, scroll: 0, configCursor: 0, filterCursor: 0, cmdCursor: 0, cmdId: null }
      // changer le filtre change les lignes visibles : le journal revient au plus récent (pas de « +N nouvelles » faussé)
      return overlay === 'filter' ? { ...next, logScroll: 0, logSeq: 0 } : next
    }
    case 'flt-move': {
      if (state.overlay !== 'filter') return state
      const filterCursor = Math.max(0, Math.min(LOG_KINDS.length - 1, state.filterCursor + action.dir))
      return filterCursor === state.filterCursor ? state : { ...state, filterCursor }
    }
    case 'cfg-move': {
      if (state.overlay !== 'config') return state
      const configCursor = Math.max(0, Math.min(CONFIG_ITEMS.length - 1, state.configCursor + action.dir))
      return configCursor === state.configCursor ? state : { ...state, configCursor }
    }
    case 'commands':
      if (state.overlay !== 'none' || state.screen.name !== 'detail') return state
      return { ...state, overlay: 'commands', scroll: 0, cmdCursor: 0, cmdId: null }
    case 'cmd-move': {
      if (state.overlay !== 'commands') return state
      const cmdCursor = Math.max(0, Math.min((ctx.cmdCount ?? 0) - 1, state.cmdCursor + action.dir))
      return cmdCursor === state.cmdCursor ? state : { ...state, cmdCursor }
    }
    case 'cmd-open':
      return state.overlay === 'commands' ? { ...state, overlay: 'command', scroll: 0, cmdId: action.callId } : state
    case 'stop-open':
      return state.overlay === 'commands' || state.overlay === 'command' ? { ...state, overlay: 'stop', scroll: 0 } : state
    case 'stop-close':
      return state.overlay === 'stop' ? stopClosed(state) : state
  }
}
