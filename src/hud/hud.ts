import type { EstimateInfo, ProgressInfo, TodoItem, TodoStatus } from '../../shared/types'
import type { SettingsStore } from '../settings'
import { BUCKET_MS, CAT_COLOR, WINDOW_MS, type SessionState, type Store } from '../state'
import { drawCredits, drawDonut, drawRings, drawStacked, fmt, fmtDur, fmtPremium, type Series } from './charts'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const ICON: Record<string, string> = { command: '❯', edit: '✎', read: '◉', skill: '✦', mcp: '⬡', subagent: '◈', web: '⌁', system: '·' }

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
function busyBadge(s: SessionState, now: number): string {
  if (s.info?.dormant) return ''
  const c = s.activity.counts(now)
  const parts = [c.subagents ? `◈${c.subagents}` : '', c.commands ? `❯${c.commands}` : '', c.tools ? `⚙${c.tools}` : ''].filter(Boolean)
  return parts.length ? `<span class="busy" title="${c.subagents} sous-agent(s), ${c.commands} commande(s), ${c.tools} autre(s) outil(s) en cours">${EQ}${parts.join(' ')}</span>` : ''
}

/** Liste détaillée des sous-agents et commandes en cours d'une session, avec leur durée et une barre animée. */
function runningList(s: SessionState, now: number): string {
  if (s.info?.dormant) return ''
  const items = s.activity.list(now)
  if (!items.length) return ''
  const rows = items
    .slice(0, 6)
    .map((i) => {
      const via = i.agentId && i.kind !== 'subagent' ? `<em>${esc(s.agents.get(i.agentId) ?? 'agent')} ▸</em> ` : ''
      const what = i.kind === 'subagent' ? 'AGENT' : i.kind === 'command' ? 'CMD' : 'OUTIL'
      return `<div class="ritem" style="--k:${CAT_COLOR[i.category]}">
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

/** Interpolation douce pour les gros chiffres. */
class Tween {
  private v = 0
  constructor(private el: HTMLElement, private digits = 2) {}
  set(target: number) {
    this.v += (target - this.v) * 0.25
    if (Math.abs(target - this.v) < 10 ** -this.digits) this.v = target
    this.el.textContent = this.v.toFixed(this.digits)
  }
}

export function hms(t: number, seconds = true): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}` + (seconds ? `:${p(d.getSeconds())}` : '')
}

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
  private credits = new Tween($('credits-total'), 2)
  private tabsHtml = ''
  private estHtml = ''
  private todosHtml = ''
  private progressHtml = ''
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
    const totalCredits = all.reduce((a, s) => a + s.credits, 0)
    const parts = [
      `<div class="tab global ${this.focus ? '' : 'active'}" data-id="" style="--c:#e8fbff"><span class="key">ESC</span>
        <div class="t1"><span class="dot"></span>GLOBAL</div>
        <div class="t2"><span>${all.length} sessions</span><b>${totalCredits.toFixed(1)}</b></div></div>`
    ]
    const now = Date.now()
    all.forEach((s, i) => {
      const p = s.progress
      const badge = busyBadge(s, now)
      const state = s.info?.dormant ? 'dormant' : p?.state === 'working' || badge ? 'working' : ''
      const wait = this.waiting.get(s.id)
      parts.push(`<div class="tab ${state} ${badge ? 'busy-on' : ''} ${wait ? 'alert' : ''} ${this.focus === s.id ? 'active' : ''}" data-id="${esc(s.id)}" style="--c:${s.color}">
        <span class="key">${i < 9 ? i + 1 : ''}</span>
        <div class="t1"><span class="dot"></span>${esc(s.name)}</div>
        <div class="t2"><span>${badge}${esc(s.model || '…')}</span><b>${s.credits.toFixed(2)}</b></div>
        <div class="bar"><i style="width:${Math.round((p?.ratio ?? 0) * 100)}%"></i></div></div>`)
    })
    const html = parts.join('')
    if (html !== this.tabsHtml) {
      this.tabsHtml = html
      $('tabs').innerHTML = syncAnims(html, now)
    }
  }

  private renderCredits(sessions: SessionState[], now: number) {
    const nano = sessions.reduce((a, s) => a + s.nano, 0)
    const premium = sessions.reduce((a, s) => a + s.premiumTotal, 0)
    const rate = sessions.reduce((a, s) => a + s.rate(now), 0) // nano/ms
    this.credits.set(nano / 1e9)
    $('credits-premium').textContent = fmtPremium(premium)
    $('credits-rate').textContent = ((rate * 60_000) / 1e9).toFixed(2)

    // Projection : crédits supplémentaires d'ici la fin estimée de chaque session
    let projectedExtra = 0
    let until = now
    for (const s of sessions) {
      const p = s.progress
      if (!p || p.state === 'done' || p.etaMs == null) continue
      const r = s.rate(now)
      projectedExtra += r * p.etaMs
      until = Math.max(until, now + p.etaMs)
    }
    const projected = (nano + projectedExtra) / 1e9
    $('credits-proj').textContent = until > now ? projected.toFixed(1) : '—'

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

  private renderTokens(sessions: SessionState[], now: number) {
    const t1 = Math.floor(now / BUCKET_MS) * BUCKET_MS
    const t0 = t1 - WINDOW_MS
    const map = new Map<number, number[]>()
    for (let t = t0; t <= t1; t += BUCKET_MS) map.set(t, [0, 0, 0, 0])
    for (const s of sessions)
      for (const b of s.buckets) {
        const v = map.get(b.t)
        if (!v) continue
        const k = 60_000 / BUCKET_MS
        v[0] += b.cache * k
        v[1] += b.input * k
        v[2] += b.output * k
        v[3] += b.reasoning * k
      }
    const data = [...map.entries()].map(([t, values]) => ({ t, values }))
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
    const agg = new Map<string, { nano: number; calls: number }>()
    for (const s of sessions)
      for (const [m, v] of s.models) {
        const a = agg.get(m) ?? { nano: 0, calls: 0 }
        a.nano += v.nano
        a.calls += v.calls
        agg.set(m, a)
      }
    const list = [...agg.entries()].sort((a, b) => b[1].nano - a[1].nano || b[1].calls - a[1].calls)
    const useNano = list.some(([, v]) => v.nano > 0)
    const colors = ['#00f0ff', '#ff2bd6', '#ffb300', '#39ff88', '#8a7dff', '#ff5a3c']
    const slices = list.map(([, v], i) => ({ value: useNano ? v.nano : v.calls, color: colors[i % colors.length] }))
    drawDonut($('c-models') as HTMLCanvasElement, slices, String(list.length), (performance.now() - this.start) / 1000)
    const total = slices.reduce((a, s) => a + s.value, 0) || 1
    $('models-list').innerHTML = list
      .slice(0, 6)
      .map(([m, v], i) => `<div class="row" style="--c:${colors[i % colors.length]}"><span>${esc(m)}</span><b>${Math.round(((useNano ? v.nano : v.calls) / total) * 100)}% · ${v.calls}</b></div>`)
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
    const agg = new Map<string, { category: string; group: string; count: number; fails: number; done: number; totalMs: number; last: number; running: number; subs: Map<string, number> }>()
    for (const s of sessions)
      for (const t of s.tools.values()) {
        const a = agg.get(t.key) ?? { category: t.category, group: t.group, count: 0, fails: 0, done: 0, totalMs: 0, last: 0, running: 0, subs: new Map() }
        a.count += t.count
        a.fails += t.fails
        a.done += t.done
        a.totalMs += t.totalMs
        a.last = Math.max(a.last, t.last)
        if (!s.info?.dormant) a.running += t.running
        for (const [k, v] of t.subs) a.subs.set(k, (a.subs.get(k) ?? 0) + v)
        agg.set(t.key, a)
      }

    // Répartition par catégorie
    const cats = new Map<string, number>()
    for (const t of agg.values()) cats.set(t.category, (cats.get(t.category) ?? 0) + t.count)
    const total = [...cats.values()].reduce((a, b) => a + b, 0) || 1
    const catList = [...cats.entries()].sort((a, b) => b[1] - a[1])
    const CAT_LABEL: Record<string, string> = { command: 'CMD', edit: 'EDIT', read: 'READ', skill: 'SKILL', mcp: 'MCP', subagent: 'AGENT', web: 'WEB', system: 'TOOL' }
    $('cat-bar').innerHTML = catList
      .map(([c, n]) => `<i style="--c:${CAT_COLOR[c as keyof typeof CAT_COLOR]};flex:${n}" title="${c}"></i>`)
      .join('')
    $('cat-legend').innerHTML = catList
      .map(([c, n]) => `<span style="--c:${CAT_COLOR[c as keyof typeof CAT_COLOR]}">${CAT_LABEL[c] ?? c} <b>${n}</b> <em>${Math.round((n / total) * 100)}%</em></span>`)
      .join('')

    const list = [...agg.values()].sort((a, b) => b.count - a.count).slice(0, this.settings.value.content.toolsRows)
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
      const pct = Math.round((p?.ratio ?? 0) * 100)
      const cost = this.projectedCost(focused, p)
      const curIdx = p ? p.items.findIndex((i) => !i.done) : -1
      const busy = !focused.info?.dormant && focused.activity.busy(now)
      const stateTxt = p ? (p.state === 'done' ? 'TERMINÉ' : p.state === 'waiting' && !busy ? 'EN ATTENTE' : 'EN COURS') : busy ? 'EN COURS' : '—'
      this.setProgress(el, `<div class="plan" style="--c:${focused.color}">
        <div class="plan-head">
          <div class="pct">${pct}%</div>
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
              <span class="pp">${pct}%</span>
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
    const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
    const diff = Math.round((day(ts) - day(now)) / 86_400_000)
    return (diff ? `${diff > 0 ? '+' : ''}${diff}j ` : '') + hms(ts, false)
  }

  /** Estimation globale des sessions longues (autopilot / goal) : début, fin estimée, progression. */
  private renderEstimate(all: SessionState[], now: number) {
    type Row = { s: SessionState; e: EstimateInfo }
    const rows = all
      .map((s) => ({ s, e: this.store.estimates.get(s.id) }))
      .filter((x): x is Row => !!x.e)
      .sort((a, b) => Number(a.e.state === 'done') - Number(b.e.state === 'done') || a.e.startTs - b.e.startTs)
    if (!rows.length) {
      const html = '<div class="est-empty">Aucune session autopilot ou goal détectée.<br/>Ce panneau estime le début, la fin et la progression des sessions longues.</div>'
      if (html !== this.estHtml) $('estimate').innerHTML = this.estHtml = html
      return
    }
    const start = Math.min(...rows.map((r) => r.e.startTs))
    const ends = rows.map((r) => r.e.endTs).filter((x): x is number => x != null)
    const unknownEnd = rows.some((r) => r.e.state !== 'done' && r.e.endTs == null)
    const end = ends.length ? Math.max(...ends) : null
    // Progression globale : moyenne des sessions pondérée par leur durée totale estimée
    let weight = 0
    let acc = 0
    for (const { e } of rows) {
      const span = Math.max(60_000, (e.endTs ?? now) - e.startTs)
      weight += span
      acc += e.ratio * span
    }
    const ratio = weight ? acc / weight : 0
    const pct = Math.round(ratio * 100)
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
    if (!p) return '—'
    if (p.state === 'done' || p.ratio >= 1) return s.credits.toFixed(1)
    if (p.ratio > 0.02) return (s.credits / p.ratio).toFixed(1)
    return '—'
  }
}

