import { SOURCE_BADGE, sourceOf, type ClaudeUsageView, type ProgressInfo, type TodoItem, type TodoStatus, type UsageWindow } from '../../shared/types'
import type { SettingsStore } from '../settings'
import { BUCKET_MS, CAT_COLOR, NO_SKILL, WINDOW_MS, type SessionState, type Store } from '../state'
import { execText, perExecText, skillRows, skillTokensText, skillUsdText, type SkillRowVM } from '../skills'
import { drawCredits, drawDonut, drawRings, drawStacked, fmt, fmtDur, fmtPremium, type Series } from './charts'
import { fmtAgo, hmDay, hms } from '../../shared/format'
import { aggregateTools, commandList, creditTotals, globalEstimate, projectedCost, tokenFlux } from '../derive'
import { DEFAULT_PRICING, type Pricing } from '../../shared/pricing'
import {
  AIU_PRICE_HINT, UNITS, aiuPriceMissing, costTotals, excludedSessions, formatAmount, formatTotal, incompleteText, modelAmounts,
  sessionAmount, unitLabel, type ClaudeMode, type Unit
} from '../cost'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const ICON: Record<string, string> = { command: '❯', edit: '✎', read: '◉', skill: '✦', mcp: '⬡', subagent: '◈', web: '⌁', system: '·' }
/** En-têtes de la table de SYNAPTIC LOAD selon l'onglet */
const TOOLS_HEAD = '<span></span><span>OUTIL</span><span>APP.</span><span>ÉCH.</span><span>⌀</span><span>DERN.</span>'
const SKILLS_HEAD =
  '<span>SKILL</span><span title="explicite">E</span><span title="implicite">I</span><span title="lu">L</span><span>TOKENS</span>' +
  '<span>≈$</span><span>EXÉCUTION</span><span>TOKENS/MIN D\'EXÉC.</span>'

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

/**
 * Remplace les jetons `{{sync:P}}` (P = période en ms) par un délai d'animation négatif calé sur l'horloge :
 * une animation CSS recréée par une réécriture du HTML reprend en phase au lieu de redémarrer à zéro.
 */
export function syncAnims(html: string, now = Date.now()): string {
  return html.replace(/\{\{sync:(\d+)\}\}/g, (_, p) => `animation-delay:-${Math.round(now % Number(p))}ms`)
}

/** Égaliseur animé « ça travaille » (trois barres). */
const EQ = '<span class="eq" style="{{sync:900}}"><b></b><b></b><b></b></span>'

/** Pastille compacte des travaux en cours : ◈ sous-agents · ❯ commandes · ⚙ autres outils. */
/** Une session Claude Code sans plan n'a pas de progression à afficher : « — » plutôt que 0 %. */
function progressText(s: SessionState, p: ProgressInfo | null): string {
  return p || sourceOf(s.id) !== 'claude' ? `${Math.round((p?.ratio ?? 0) * 100)}%` : '—'
}

function busyBadge(s: SessionState, now: number): string {
  if (s.info?.dormant) return ''
  const c = s.activity.counts(now)
  const parts = [c.subagents ? `◈${c.subagents}` : '', c.commands ? `❯${c.commands}` : '', c.tools ? `⚙${c.tools}` : ''].filter(Boolean)
  return parts.length ? `<span class="busy" title="${c.subagents} sous-agent(s), ${c.commands} commande(s), ${c.tools} autre(s) outil(s) en cours">${EQ}${parts.join(' ')}</span>` : ''
}

/** Attributs (échappés) d'une ligne cliquable qui ouvre le panneau Commande : seuls des identifiants, jamais de chemin. */
function cmdAttrs(sessionId: string, callId: string): string {
  return ` data-cmd="${esc(callId)}" data-session="${esc(sessionId)}"`
}

/** Liste détaillée des sous-agents et commandes en cours d'une session, avec leur durée et une barre animée. */
export function runningList(s: SessionState, now: number): string {
  if (s.info?.dormant) return ''
  const items = s.activity.list(now)
  if (!items.length) return ''
  const rows = items
    .slice(0, 6)
    .map((i) => {
      const via = i.agentId && i.kind !== 'subagent' ? `<em>${esc(s.agents.get(i.agentId)?.name ?? 'agent')} ▸</em> ` : ''
      const what = i.kind === 'subagent' ? 'AGENT' : i.kind === 'command' ? 'CMD' : 'OUTIL'
      const link = i.kind === 'command' ? cmdAttrs(s.id, i.id) : ''
      return `<div class="ritem${link ? ' cmd-link' : ''}" style="--k:${CAT_COLOR[i.category]}"${link}>
        <span class="ri">${ICON[i.category] ?? '·'}</span><span class="rk">${what}</span>
        <span class="rl">${via}${esc(i.label.length > 70 ? i.label.slice(0, 69) + '…' : i.label)}</span>
        <span class="rt">${fmtDur(now - i.since)}</span>
        <span class="rbar"><i style="{{sync:1600}}"></i></span>
      </div>`
    })
    .join('')
  const more = items.length > 6 ? `<div class="rmore">+${items.length - 6} autre(s)</div>` : ''
  return `<div class="running"><div class="run-h">${EQ}EN EXÉCUTION <b>${items.length}</b></div>${rows}${more}</div>`
}

/** Nombre de commandes terminées montrées sous EN EXÉCUTION. */
const DONE_SHOWN = 10
const DONE_ICON = { ok: '✓', failed: '✗', unknown: '?' }

/**
 * Dernières commandes terminées de la session, cliquables. Une session dormante n'exécute plus rien : ses commandes sans
 * fin vues sont rangées ici, finies à sa dernière activité et sans résultat (icône `?`), comme dans la TUI.
 */
export function doneCommandsList(s: SessionState, now: number): string {
  const { running, done } = commandList(s)
  const last = s.info?.lastActivity ?? s.lastTs
  const all = s.info?.dormant
    ? [...running.map((c) => ({ ...c, end: Math.max(c.since, last), success: null as boolean | null })), ...done].sort((a, b) => b.end! - a.end!)
    : done
  if (!all.length) return ''
  const rows = all
    .slice(0, DONE_SHOWN)
    .map((c) => {
      const kind = c.success === true ? 'ok' : c.success === false ? 'failed' : 'unknown'
      const via = c.agentId ? `<em>${esc(s.agents.get(c.agentId)?.name ?? 'agent')} ▸</em> ` : ''
      return `<div class="ditem cmd-link ${kind}"${cmdAttrs(s.id, c.callId)}>
        <span class="di">${DONE_ICON[kind]}</span>
        <span class="rl">${via}${esc(c.label.length > 70 ? c.label.slice(0, 69) + '…' : c.label)}</span>
        <span class="rt">${fmtDur(Math.max(0, c.end! - c.since))}</span>
      </div>`
    })
    .join('')
  return `<div class="running done"><div class="run-h">COMMANDES TERMINÉES <b>${all.length}</b></div>${rows}</div>`
}

/** Interpolation douce pour les gros chiffres ; `snap` saute directement à la cible (changement d'unité). */
class Tween {
  private v = 0
  constructor(private el: HTMLElement) {}
  set(target: number, format: (v: number) => string, snap = false) {
    this.v = snap ? target : this.v + (target - this.v) * 0.25
    if (Math.abs(target - this.v) < Math.max(0.005, Math.abs(target) * 1e-4)) this.v = target
    this.el.textContent = format(this.v)
  }
}

/** Seuil de la couleur d'alerte de la jauge Claude (en %). */
const GAUGE_HOT = 80

function gaugeWindow(label: string, w: UsageWindow, now: number): string {
  const pct = Math.max(0, Math.min(100, w.pct))
  const reset = w.resetsAt != null ? `remise ${hmDay(w.resetsAt, now)}` : ''
  return `<div class="cg-win${w.pct > GAUGE_HOT ? ' hot' : ''}"><label>${label}</label><span class="cg-bar"><i style="width:${Math.round(pct)}%"></i></span><b>${Math.round(w.pct)} %</b><em>${reset}</em></div>`
}

/**
 * Jauge d'abonnement Claude du panneau AI CREDITS : deux barres (5 h, 7 jours), remise, âge du relevé, classe `hot`
 * au-delà de 80 %. Mode API : coût réel, pas de jauge. Vue sans fenêtre → '' (masquée), même avec une erreur : un
 * utilisateur jamais connecté à Claude ne voit rien.
 */
/**
 * Tableau des skills de SYNAPTIC LOAD : mêmes colonnes que la TUI ; `(aucun skill)` atténué ; survol : nom, source,
 * sessions, part estimée (≈) ou exacte, et `incomplet · n sessions sans tarif` quand le $ est partiel (marqué `*`).
 */
export function skillsHtml(rows: SkillRowVM[], color: string): string {
  if (!rows.length) return '<div class="tempty">Aucun skill détecté.</div>'
  const num = (v: number) => `<span class="${v ? '' : 'z'}">${v || '—'}</span>`
  return rows
    .map((k) => {
      const none = k.name === NO_SKILL
      const tip = [
        k.name,
        ...(none ? [] : [`source : ${k.source ?? 'inconnue'}`]),
        `${k.sessions} session${k.sessions > 1 ? 's' : ''}`,
        k.estimated ? 'part estimée (≈)' : 'exacte',
        ...(k.usdMissing > 0 ? [incompleteText(k.usdMissing)] : [])
      ].join(' · ')
      return `<div class="srow${none ? ' none' : ''}" style="--c:${color}" title="${esc(tip)}">
          <span class="sname">${esc(k.name)}</span>${num(k.user)}${num(k.agent)}${num(k.read)}
          <span class="stk">${skillTokensText(k)}</span>
          <span class="susd${k.usdMissing > 0 && k.usd.value != null ? ' part' : ''}">${skillUsdText(k.usd, k.usdMissing)}</span>
          <span class="sx">${esc(execText(k))}</span>
          <span class="spm">${perExecText(k.perExecMin)}</span>
        </div>`
    })
    .join('')
}

export function claudeGaugeHtml(v: ClaudeUsageView | null, now: number): string {
  if (!v) return ''
  if (v.mode === 'api') return '<div class="cg-head"><b>CLAUDE</b><span>API</span><em>coût réel au tarif API</em></div>'
  if (!v.five && !v.seven) return ''
  const age = v.fetchedAt != null ? `relevé il y a ${fmtAgo(now - v.fetchedAt)}` : ''
  const err = v.error ? `<i class="cg-err">${age ? ' · ' : ''}${esc(v.error)}</i>` : ''
  const extra = v.extra
    ? `<div class="cg-extra">suppl. ${v.extra.used.toFixed(2)}${v.extra.limit != null ? ' / ' + v.extra.limit.toFixed(2) : ''} ${esc(v.extra.currency)}</div>`
    : ''
  return (
    `<div class="cg-head"><b>CLAUDE</b><span>${v.mode === 'subscription' ? 'abonnement' : 'mode inconnu'}</span><em>${age}${err}</em></div>` +
    (v.five ? gaugeWindow('5 h', v.five, now) : '') +
    (v.seven ? gaugeWindow('7 j', v.seven, now) : '') +
    extra
  )
}
/** Légende de l'unité à côté du total (le montant en $ porte déjà son symbole). */
const UNIT_CAPTION: Record<Unit, string> = { tokens: 'TOKENS', aiu: 'AIU', usd: 'USD' }

export { hms }

function valueAt(pts: { t: number; v: number }[], t: number): number {
  if (!pts.length || t < pts[0].t) return 0
  let lo = 0
  let hi = pts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (pts[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  return pts[lo].v
}

export class Hud {
  focus: string | null = null
  onFocus?: (id: string | null) => void
  /** clic droit sur la tuile d'une session */
  onSessionMenu?: (id: string, x: number, y: number) => void
  private credits = new Tween($('credits-total'))
  /** unité du dernier total animé ; null après un texte (—, invite) pour repartir sans animation */
  private creditsUnit: Unit | null = null
  /** tarifs partagés, reçus du processus principal */
  pricing: Pricing = DEFAULT_PRICING
  /** utilisation de l'abonnement Claude reçue du processus principal (vue nettoyée, sans jeton) */
  claude: ClaudeUsageView | null = null
  private gaugeHtml = ''
  private tabsHtml = ''
  private estHtml = ''
  private todosHtml = ''
  private progressHtml = ''
  /** onglet affiché par SYNAPTIC LOAD ; null avant le premier rendu */
  private toolsTab: 'tools' | 'skills' | null = null
  /** dernier HTML du tableau des skills écrit dans le panneau */
  private skillsHtml = ''
  private start = performance.now()

  /** sessions qui attendent une réponse (id → raison) : leur onglet clignote en rouge */
  waiting = new Map<string, string>()

  constructor(private store: Store, private settings: SettingsStore) {
    $('tabs').addEventListener('click', (e) => {
      const tab = (e.target as HTMLElement).closest('.tab') as HTMLElement | null
      if (tab) this.onFocus?.(tab.dataset.id || null)
    })
    $('tabs').addEventListener('contextmenu', (e) => {
      const tab = (e.target as HTMLElement).closest('.tab') as HTMLElement | null
      if (!tab?.dataset.id) return // onglet GLOBAL : pas de menu
      e.preventDefault()
      this.onSessionMenu?.(tab.dataset.id, e.clientX, e.clientY)
    })
    $('credits-units').addEventListener('click', (e) => {
      const unit = ((e.target as HTMLElement).closest('button') as HTMLElement | null)?.dataset.unit
      if (unit && (UNITS as string[]).includes(unit)) this.settings.update((s) => (s.cost.unit = unit as Unit))
    })
    $('tools-tabs').addEventListener('click', (e) => {
      const tab = ((e.target as HTMLElement).closest('button') as HTMLElement | null)?.dataset.tab
      if (tab === 'tools' || tab === 'skills') this.settings.update((s) => (s.content.toolsTab = tab))
    })
    $('estimate').addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('.erow') as HTMLElement | null
      if (row?.dataset.id) this.onFocus?.(row.dataset.id)
    })
    $('todos-list').addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('.tsum') as HTMLElement | null
      if (row?.dataset.id) this.onFocus?.(row.dataset.id)
    })
    $('progress').addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('.prow') as HTMLElement | null
      if (row?.dataset.id) this.onFocus?.(row.dataset.id)
    })
  }

  private scope(): SessionState[] {
    const all = this.store.list()
    if (this.focus) return all.filter((s) => s.id === this.focus)
    return all
  }

  /** Facturation Claude détectée par la jauge d'utilisation : convertit les tokens Claude en $ (estimés sauf en API). */
  private get claudeMode(): ClaudeMode {
    return this.claude?.mode ?? 'unknown'
  }

  render(now: number) {
    const sessions = this.scope()
    const all = this.store.list()
    const focused = this.focus ? this.store.sessions.get(this.focus) : null
    const scopeName = focused ? focused.name.toUpperCase() : 'GLOBAL'
    $('credits-scope').textContent = scopeName
    $('ops-scope').textContent = scopeName
    $('clock').textContent = hms(Date.now())

    this.renderTabs(all)
    this.renderCredits(sessions, now)
    this.renderTokens(sessions, now)
    this.renderContext(sessions)
    this.renderModels(sessions)
    this.renderTools(sessions, now)
    $('tools-scope').textContent = scopeName
    this.renderOps(sessions)
    this.renderProgress(all, focused ?? null, now)
    this.renderEstimate(all, now)
    this.renderTodos(all, focused ?? null)
  }

  private renderTabs(all: SessionState[]) {
    const unit = this.settings.value.cost.unit
    const total = costTotals(all, unit, this.pricing, this.claudeMode, Date.now()).total
    // Total partiel : la marque remplace le nombre de sessions, les sessions exclues sont nommées au survol
    const count = total.excluded.length
      ? `<span class="incomplete" title="${esc(total.excluded.join(', '))}">${incompleteText(total.excluded.length)}</span>`
      : `<span>${all.length} sessions</span>`
    const parts = [
      `<div class="tab global ${this.focus ? '' : 'active'}" data-id="" style="--c:#e8fbff"><span class="key">ESC</span>
        <div class="t1"><span class="dot"></span>GLOBAL</div>
        <div class="t2">${count}<b>${formatTotal(total, all.length, unit)}</b></div></div>`
    ]
    const now = Date.now()
    all.forEach((s, i) => {
      const p = s.progress
      const badge = busyBadge(s, now)
      const state = s.info?.dormant ? 'dormant' : p?.state === 'working' || badge ? 'working' : ''
      const wait = this.waiting.get(s.id)
      parts.push(`<div class="tab ${state} ${badge ? 'busy-on' : ''} ${wait ? 'alert' : ''} ${this.focus === s.id ? 'active' : ''}" data-id="${esc(s.id)}" style="--c:${s.color}">
        <span class="key">${i < 9 ? i + 1 : ''}</span>
        <div class="t1"><span class="dot"></span><b class="src">${SOURCE_BADGE[sourceOf(s.id)]}</b>${esc(s.name)}</div>
        <div class="t2"><span>${badge}${esc(s.model || '…')}</span><b>${formatAmount(sessionAmount(s, unit, this.pricing, this.claudeMode), unit)}</b></div>
        <div class="bar ${!p && sourceOf(s.id) === 'claude' ? 'none' : ''}"><i style="width:${Math.round((p?.ratio ?? 0) * 100)}%"></i></div></div>`)
    })
    const html = parts.join('')
    if (html !== this.tabsHtml) {
      this.tabsHtml = html
      $('tabs').innerHTML = syncAnims(html, now)
    }
  }

  private renderCredits(sessions: SessionState[], now: number) {
    const unit = this.settings.value.cost.unit
    const cost = costTotals(sessions, unit, this.pricing, this.claudeMode, now)
    for (const b of $('credits-units').querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', b.dataset.unit === unit)
    $('credits-unit').textContent = UNIT_CAPTION[unit]
    // Aucune session convertible : « — », ou l'invite à régler le prix d'un AIU si c'est lui qui manque
    const big = $('credits-total')
    const empty = sessions.length > 0 && cost.total.excluded.length >= sessions.length
    const hint = empty && aiuPriceMissing(sessions, unit, this.pricing, this.claudeMode)
    big.classList.toggle('hint', hint)
    if (empty) big.textContent = hint ? AIU_PRICE_HINT : '—'
    else this.credits.set(cost.total.value, (v) => formatAmount({ value: v, estimated: cost.total.estimated }, unit), unit !== this.creditsUnit)
    this.creditsUnit = empty ? null : unit
    const excluded = excludedSessions(cost)
    const mark = $('credits-incomplete')
    mark.classList.toggle('hidden', !excluded.length)
    mark.textContent = excluded.length ? incompleteText(excluded.length) : ''
    mark.title = excluded.join(', ')
    $('credits-premium').textContent = fmtPremium(cost.premium)
    this.renderGauge(now)
    $('credits-rate').textContent = formatTotal(cost.ratePerMin, sessions.length, unit)

    // Courbe : historique des crédits (AIU), quelle que soit l'unité affichée
    const totals = creditTotals(sessions, now)
    const nano = totals.credits * 1e9

    // Projection : crédits supplémentaires d'ici la fin estimée de chaque session
    let until = now
    for (const s of sessions) {
      const p = s.progress
      if (!p || p.state === 'done' || p.etaMs == null) continue
      until = Math.max(until, now + p.etaMs)
    }
    const projectedExtra = totals.projected != null ? totals.projected * 1e9 - nano : 0
    $('credits-proj').textContent = formatTotal(cost.projected, sessions.length, unit)

    const first = Math.min(...sessions.map((s) => s.credit[0]?.t ?? now), now)
    // Fenêtre : depuis le premier crédit (max 3 h), au moins 10 min
    const window0 = Math.min(Math.max(first, now - 3 * 3600_000), now - 3 * 60_000)
    // Série totale échantillonnée + une série fine par session
    const N = 140
    const total: { t: number; v: number }[] = []
    for (let i = 0; i <= N; i++) {
      const t = window0 + ((now - window0) * i) / N
      let v = 0
      for (const s of sessions) v += valueAt(s.credit, t)
      total.push({ t, v: v / 1e9 })
    }
    const series: Series[] = [{ color: this.focus ? sessions[0]?.color ?? '#00f0ff' : '#00f0ff', pts: total, width: 1.8, fill: true }]
    if (!this.focus && sessions.length > 1)
      for (const s of sessions) series.push({ color: s.color, pts: s.credit.map((p) => ({ t: p.t, v: p.v / 1e9 })), width: 0.8 })
    // La projection ne dépasse pas 50 % de largeur supplémentaire
    const maxUntil = now + (now - window0) * 0.5
    const proj = until > now ? { until: Math.min(until, maxUntil), value: (nano + projectedExtra * Math.min(1, (maxUntil - now) / (until - now))) / 1e9 } : null
    drawCredits($('c-credits') as HTMLCanvasElement, series, window0, now, proj)
  }

  /** Jauge Claude sous les sous-totaux ; masquée si le suivi Claude Code est désactivé. */
  private renderGauge(now: number) {
    const html = this.settings.value.claude.enabled ? claudeGaugeHtml(this.claude, now) : ''
    if (html === this.gaugeHtml) return
    this.gaugeHtml = html
    const el = $('credits-claude')
    el.innerHTML = html
    el.classList.toggle('hidden', !html)
  }

  private renderTokens(sessions: SessionState[], now: number) {
    const t1 = Math.floor(now / BUCKET_MS) * BUCKET_MS
    const t0 = t1 - WINDOW_MS
    const data = tokenFlux(sessions, now)
    drawStacked($('c-tokens') as HTMLCanvasElement, data, ['#1d5f7a', '#3cc8ff', '#ff2bd6', '#ffb300'], t0, t1)
    const tin = sessions.reduce((a, s) => a + s.tokens.input, 0)
    const tout = sessions.reduce((a, s) => a + s.tokens.output, 0)
    const tcache = sessions.reduce((a, s) => a + s.tokens.cacheRead, 0)
    $('tok-in').textContent = fmt(tin)
    $('tok-out').textContent = fmt(tout)
    $('tok-cache').textContent = tin ? Math.round((tcache / tin) * 100) + '%' : '0%'
  }

  private renderContext(sessions: SessionState[]) {
    const rows = sessions.filter((s) => s.contextMax > 0).slice(0, 6)
    const rings = rows.map((s) => ({ ratio: s.contextUsed / s.contextMax, color: s.color }))
    const main = rows.length === 1 ? rings[0].ratio : rings.length ? Math.max(...rings.map((r) => r.ratio)) : 0
    drawRings($('c-context') as HTMLCanvasElement, rings, `${Math.round(main * 100)}%`, rows.length > 1 ? 'MAX' : 'UTILISÉ')
    $('ctx-list').innerHTML = rows.length
      ? rows
          .map((s) => {
            const r = s.contextUsed / s.contextMax
            return `<div class="row ${r > 0.8 ? 'warn' : ''}" style="--c:${s.color}"><span>${esc(s.name)}</span><b>${fmt(s.contextUsed)} / ${fmt(s.contextMax, 0)}</b></div>`
          })
          .join('')
      : '<div class="row"><span>en attente de données…</span></div>'
  }

  private renderModels(sessions: SessionState[]) {
    const unit = this.settings.value.cost.unit
    const list = modelAmounts(sessions, unit, this.pricing, this.claudeMode)
    const sum = list.reduce((a, v) => a + (v.amount.value ?? 0), 0)
    const colors = ['#00f0ff', '#ff2bd6', '#ffb300', '#39ff88', '#8a7dff', '#ff5a3c']
    const slices = list.map((v, i) => ({ value: v.amount.value ?? 0, color: colors[i % colors.length] }))
    drawDonut($('c-models') as HTMLCanvasElement, slices, String(list.length), (performance.now() - this.start) / 1000)
    $('models-unit').textContent = `PAR ${unitLabel(unit)}`
    // Part en % seulement pour un modèle tarifé ; un modèle sans tarif affiche « — »
    $('models-list').innerHTML = list
      .slice(0, 6)
      .map((v, i) => {
        const share = v.amount.value != null && sum > 0 ? ` · ${Math.round((v.amount.value / sum) * 100)}%` : ''
        return `<div class="row" style="--c:${colors[i % colors.length]}"><span>${esc(v.model)}</span><b>${formatAmount(v.amount, unit)}${share}</b></div>`
      })
      .join('')
  }

  /** Liste de todos de l'agent : détail de la session focalisée, sinon un résumé par session. */
  private renderTodos(all: SessionState[], focused: SessionState | null) {
    const ICONS: Record<TodoStatus, string> = { pending: '○', in_progress: '◐', done: '✔', blocked: '✖' }
    const count = (items: TodoItem[]) => `${items.filter((t) => t.status === 'done').length}/${items.length}`
    let html: string
    if (focused) {
      const items = focused.todos
      $('todos-scope').textContent = `${focused.name.toUpperCase()} · ${items.length ? count(items) : '—'}`
      html = items.length
        ? items.map((t) => `<div class="${t.status}" style="--c:${focused.color}" title="${esc(t.title)}"><b class="ti">${ICONS[t.status]}</b><span>${esc(t.title)}</span></div>`).join('')
        : '<div class="tempty">Aucune liste de todos pour cette session.</div>'
    } else {
      $('todos-scope').textContent = 'GLOBAL'
      const rows = all.filter((s) => s.todos.length)
      html = rows.length
        ? rows
            .map((s) => {
              const cur = s.todos.find((t) => t.status === 'in_progress') ?? s.todos.find((t) => t.status === 'pending')
              return `<div class="tsum" data-id="${esc(s.id)}" style="--c:${s.color}"><b>${esc(s.name)}</b><i>${count(s.todos)}</i><span>${cur ? esc(cur.title) : 'terminé'}</span></div>`
            })
            .join('')
        : '<div class="tempty">Aucune liste de todos détectée.</div>'
    }
    if (html !== this.todosHtml) {
      this.todosHtml = html
      $('todos-list').innerHTML = html
    }
  }

  private renderTools(sessions: SessionState[], now: number) {
    const tools = aggregateTools(sessions)

    // Répartition par catégorie
    const cats = new Map<string, number>()
    for (const t of tools) cats.set(t.category, (cats.get(t.category) ?? 0) + t.count)
    const total = [...cats.values()].reduce((a, b) => a + b, 0) || 1
    const catList = [...cats.entries()].sort((a, b) => b[1] - a[1])
    const CAT_LABEL: Record<string, string> = { command: 'CMD', edit: 'EDIT', read: 'READ', skill: 'SKILL', mcp: 'MCP', subagent: 'AGENT', web: 'WEB', system: 'TOOL' }
    $('cat-bar').innerHTML = catList
      .map(([c, n]) => `<i style="--c:${CAT_COLOR[c as keyof typeof CAT_COLOR]};flex:${n}" title="${c}"></i>`)
      .join('')
    $('cat-legend').innerHTML = catList
      .map(([c, n]) => `<span style="--c:${CAT_COLOR[c as keyof typeof CAT_COLOR]}">${CAT_LABEL[c] ?? c} <b>${n}</b> <em>${Math.round((n / total) * 100)}%</em></span>`)
      .join('')

    const tab = this.settings.value.content.toolsTab
    for (const b of $('tools-tabs').querySelectorAll<HTMLElement>('button')) {
      b.classList.toggle('on', b.dataset.tab === tab)
      b.setAttribute('aria-selected', String(b.dataset.tab === tab))
    }
    if (tab !== this.toolsTab) {
      this.toolsTab = tab
      $('p-tools').classList.toggle('skills', tab === 'skills')
      $('tools-head').innerHTML = tab === 'skills' ? SKILLS_HEAD : TOOLS_HEAD
      this.skillsHtml = '' // la table des outils a remplacé celle des skills : réécrire au retour
    }
    if (tab === 'skills') return this.renderSkills(sessions)

    const list = tools.slice(0, this.settings.value.content.toolsRows)
    const max = Math.max(1, ...list.map((t) => t.count))
    $('tools-list').innerHTML = list
      .map((t) => {
        const c = CAT_COLOR[t.category as keyof typeof CAT_COLOR]
        const name = t.category === 'mcp' ? `${t.group}` : t.category === 'skill' ? `${t.group}` : t.group
        const tag = t.category === 'mcp' ? '<em class="tag">MCP</em>' : t.category === 'skill' ? '<em class="tag">SKILL</em>' : ''
        const subs = [...t.subs.entries()].sort((a, b) => b[1] - a[1])
        const showSubs = t.category === 'mcp' || t.category === 'skill' || t.category === 'command' || t.category === 'edit'
        const subTxt = showSubs && subs.length
          ? `<div class="tsub">${subs.slice(0, 3).map(([k, v]) => `${esc(k)} <b>×${v}</b>`).join(' · ')}${subs.length > 3 ? ` · +${subs.length - 3}` : ''}</div>`
          : ''
        const failPct = t.done ? Math.round((t.fails / t.done) * 100) : 0
        return `<div class="trow" style="--c:${c}">
          <span class="ic">${ICON[t.category] ?? '·'}</span>
          <div class="tname"><div class="tbar"><i style="width:${(t.count / max) * 100}%"></i></div><span>${tag}${esc(name)}${t.running ? ` <em class="run">●${t.running}</em>` : ''}</span>${subTxt}</div>
          <span class="tn">${t.count}</span>
          <span class="tf ${t.fails ? 'bad' : ''}">${t.fails ? failPct + '%' : '—'}</span>
          <span class="td">${t.done ? fmtDur(t.totalMs / t.done) : '—'}</span>
          <span class="tl">${t.last ? fmtDur(now - t.last) : '—'}</span>
        </div>`
      })
      .join('')
  }

  /** Onglet SKILLS : n'écrit le tableau que s'il change (le survol garde son infobulle entre deux rendus). */
  private renderSkills(sessions: SessionState[]) {
    const rows = skillRows(sessions, this.pricing, this.claudeMode).slice(0, this.settings.value.content.toolsRows)
    const html = skillsHtml(rows, CAT_COLOR.skill)
    if (html === this.skillsHtml) return
    this.skillsHtml = html
    $('tools-list').innerHTML = html
  }

  private renderOps(sessions: SessionState[]) {
    const sum = (f: (s: SessionState) => number) => sessions.reduce((a, s) => a + f(s), 0)
    const count = (cat: string) => sum((s) => [...s.tools.values()].filter((t) => t.category === cat).length)
    const tools = sessions.flatMap((s) => [...s.tools.values()].map((t) => ({ t, dormant: !!s.info?.dormant })))
    const done = tools.reduce((a, x) => a + x.t.done, 0)
    const fails = tools.reduce((a, x) => a + x.t.fails, 0)
    const ms = tools.reduce((a, x) => a + x.t.totalMs, 0)
    const run = tools.reduce((a, x) => a + (x.dormant ? 0 : x.t.running), 0)
    $('op-calls').textContent = fmt(sum((s) => s.calls), 1)
    $('op-cmd').textContent = String(sum((s) => s.commands))
    $('op-files').textContent = String(sum((s) => s.fileCount()))
    $('op-lines').innerHTML = `<span class="add">+${fmt(sum((s) => s.linesAdded), 1)}</span> <span class="del">-${fmt(sum((s) => s.linesRemoved), 1)}</span>`
    $('op-mcp').textContent = String(count('mcp'))
    $('op-skills').textContent = String(count('skill'))
    $('op-agents').textContent = String(sum((s) => s.agents.size))
    $('op-turns').textContent = fmt(sum((s) => s.turns), 1)
    $('op-fail').textContent = done ? `${((fails / done) * 100).toFixed(1)}%` : '0%'
    $('op-avg').textContent = done ? fmtDur(ms / done) : '—'
    $('op-run').textContent = String(run)
    $('op-time').textContent = ms ? fmtDur(ms) : '—'
  }

  private renderProgress(all: SessionState[], focused: SessionState | null, now: number) {
    const el = $('progress')
    if (focused) {
      $('prog-scope').textContent = `${focused.name.toUpperCase()} · PLAN`
      const p: ProgressInfo | null = focused.progress
      const cost = this.projectedCost(focused, p)
      const curIdx = p ? p.items.findIndex((i) => !i.done) : -1
      const busy = !focused.info?.dormant && focused.activity.busy(now)
      const stateTxt = p ? (p.state === 'done' ? 'TERMINÉ' : p.state === 'waiting' && !busy ? 'EN ATTENTE' : 'EN COURS') : busy ? 'EN COURS' : '—'
      this.setProgress(el, `<div class="plan" style="--c:${focused.color}">
        <div class="plan-head">
          <div class="pct">${progressText(focused, p)}</div>
          <div class="meta">
            ÉTAT <b>${stateTxt}</b><br/>
            PHASE <b>${esc(p?.phase ?? '—')}</b><br/>
            ÉTAPES <b>${p ? `${p.done}/${p.total}` : '—'}</b>${p?.rough ? ' <i>(estimé grossier)</i>' : ''}<br/>
            ETA <b>${fmtDur(p?.etaMs ?? null)}</b> · FIN <b>${p?.etaMs != null ? hms(now + p.etaMs, false) : '—'}</b><br/>
            COÛT PROJETÉ <b>${cost}</b>
          </div>
        </div>
        <div class="plan-side">
          ${runningList(focused, now)}
          ${doneCommandsList(focused, now)}
          <div class="plan-items">${(p?.items ?? [])
            .map((it, i) => `<div class="${it.done ? 'done' : i === curIdx ? 'cur' : 'todo'}">${esc(it.text)}</div>`)
            .join('') || '<div class="todo">Aucun plan.md détecté — estimation par phases</div>'}</div>
        </div>
      </div>`, now)
      return
    }
    $('prog-scope').textContent = 'PROGRESSION · ETA · COÛT PROJETÉ'
    this.setProgress(el, all.length
      ? all
          .map((s) => {
            const p = s.progress
            const pct = Math.round((p?.ratio ?? 0) * 100)
            const badge = busyBadge(s, now)
            const working = p?.state === 'working' || !!badge
            const eta = p?.state === 'done' ? 'OK' : p?.state === 'waiting' && !badge ? 'ATTENTE' : fmtDur(p?.etaMs ?? null)
            return `<div class="prow ${p?.state === 'done' ? 'done' : ''}" data-id="${esc(s.id)}" style="--c:${s.color}">
              <span class="pn">${esc(s.name)}</span>
              <div class="pb"><i style="width:${pct}%"></i>${working ? '<span class="scan" style="{{sync:2000}}"></span>' : ''}${badge}</div>
              <span class="pp">${progressText(s, p)}</span>
              <span class="pe">ETA <b>${eta}</b></span>
              <span class="pc">≈<b>${this.projectedCost(s, p)}</b></span>
            </div>`
          })
          .join('')
      : '<div class="prow"><span class="pn">AUCUNE SESSION</span></div>', now)
  }

  /** Réécrit le panneau de progression seulement si son contenu change ; les animations restent en phase. */
  private setProgress(el: HTMLElement, html: string, now: number) {
    if (html === this.progressHtml) return
    this.progressHtml = html
    el.innerHTML = syncAnims(html, now)
  }

  /** Heure du jour ; préfixe « +1j » / « -1j » quand ce n'est pas aujourd'hui. */
  private hmDay(ts: number, now: number): string {
    return hmDay(ts, now)
  }

  /** Estimation globale des sessions longues (autopilot / goal) : début, fin estimée, progression. */
  private renderEstimate(all: SessionState[], now: number) {
    const g = globalEstimate(all, this.store.estimates, now)
    if (!g) {
      const html = '<div class="est-empty">Aucune session autopilot ou goal détectée.<br/>Ce panneau estime le début, la fin et la progression des sessions longues.</div>'
      if (html !== this.estHtml) $('estimate').innerHTML = this.estHtml = html
      return
    }
    const byId = new Map(all.map((s) => [s.id, s]))
    const rows = g.rows.map((r) => ({ s: byId.get(r.sessionId)!, e: r.e }))
    const { startTs: start, endTs: end, unknownEnd } = g
    const pct = Math.round(g.ratio * 100)
    const left = end != null && end > now ? `<small>reste ${fmtDur(end - now)}</small>` : end != null && rows.some((r) => r.e.state !== 'done') ? '<small>dépassée</small>' : ''
    const summary = `<div class="est-sum">
        <div><label>DÉBUT</label><b>${this.hmDay(start, now)}</b></div>
        <div><label>FIN ESTIMÉE</label><b>${end != null ? (unknownEnd ? '≥ ' : '') + this.hmDay(end, now) : '—'}${left}</b></div>
        <div><label>PROGRESSION</label><b>${pct}%</b></div>
      </div>
      <div class="est-bar"><i style="width:${pct}%"></i></div>`
    const shown = rows.slice(0, this.settings.value.content.estimateRows)
    const list = shown
      .map(({ s, e }) => {
        const p = Math.round(e.ratio * 100)
        const rem = e.endTs != null && e.state !== 'done' ? (e.endTs > now ? `reste <b>${fmtDur(e.endTs - now)}</b>` : '<span class="late">dépassée</span>') : e.state === 'done' ? 'terminée' : ''
        const mins = (t: number) => Math.max(0, Math.round((t - now) / 60_000))
        let badge = ''
        let tip = ''
        if (e.source === 'model') {
          badge = '<em class="model">IA</em>'
          tip = e.pending
            ? 'Estimation du modèle en cours de mise à jour'
            : `Estimation du modèle il y a ${-mins(e.modelAt ?? now)} min${e.nextAt ? ` · prochaine mise à jour dans ${Math.max(0, mins(e.nextAt))} min` : ''}`
        } else if (e.source === 'plan') {
          badge = '<em>PLAN</em>'
          tip = 'Déduit des cases cochées du plan' + (e.pending ? ' · demande au modèle en cours' : e.nextAt ? ` · estimation du modèle dans ${Math.max(0, mins(e.nextAt))} min` : '')
        } else if (e.state === 'done') {
          tip = 'Objectif atteint'
        } else {
          badge = '<em>ESTIMÉ</em>'
          tip = 'Estimation grossière par phases' + (e.pending ? ' · demande au modèle en cours' : e.nextAt ? ` · estimation du modèle dans ${Math.max(0, mins(e.nextAt))} min` : '')
        }
        const refresh = e.pending ? ' ⟳' : ''
        return `<div class="erow ${e.state} ${this.focus === s.id ? 'focus' : ''}" data-id="${esc(s.id)}" style="--c:${s.color}" title="${esc(tip)}">
          <span class="en">${esc(s.name)}</span>
          <div class="eb"><i style="width:${p}%"></i></div>
          <span class="ep">${p}%</span>
          <span class="et">${badge}<b>${this.hmDay(e.startTs, now)}</b> → <b>${e.endTs != null ? this.hmDay(e.endTs, now) : '—'}</b>${rem ? ' · ' + rem : ''}${refresh}</span>
        </div>`
      })
      .join('')
    const more = rows.length > shown.length ? `<div class="est-empty">+ ${rows.length - shown.length} autre(s) session(s)</div>` : ''
    const html = summary + `<div class="est-list">${list}${more}</div>`
    if (html !== this.estHtml) $('estimate').innerHTML = this.estHtml = html
  }

  private projectedCost(s: SessionState, p: ProgressInfo | null): string {
    const c = projectedCost(s, p)
    return c == null ? '—' : c.toFixed(1)
  }
}

