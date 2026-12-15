// Détail d'une session : en-tête fixe et trois onglets (résumé, outils, journal), en lignes stylées.
import { fmt, fmtDur, hmDay, hms } from '../../shared/format'
import { RUN_ICON } from '../../shared/activity'
import type { TodoStatus } from '../../shared/types'
import { CAT_COLOR, NO_SKILL } from '../../src/state'
import { execText, perExecText, skillTokensText, skillUsdText } from '../../src/skills'
import { CATEGORY_ICON, toneColor } from '../../src/event-text'
import { formatAmount, unitLabel } from '../../src/cost'
import type { ChartRows } from '../../src/settings'
import type { DetailTab } from '../nav'
import { eventLink, type DetailVM } from '../view-model'
import type { SubagentRow } from '../../src/derive'
import { vscodeUrl } from '../../shared/links'
import { logEntry } from './log-entry'
import { bar, C, clipLine, compact, fit, fitStart, flexWidth, kv, lineWidth, pct, STATUS_STYLE, type Line, type Seg } from './lines'
import { ganttGraph, type ChartView } from './gantt'
import { tokenGraph } from './overview-lines'

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'summary', label: 'RÉSUMÉ' },
  { id: 'tools', label: 'OUTILS' },
  { id: 'log', label: 'JOURNAL' }
]
const TODO_ICON: Record<TodoStatus, string> = { pending: '○', in_progress: '◐', done: '✔', blocked: '✖' }
const TODO_COLOR: Record<TodoStatus, string> = { pending: C.label, in_progress: C.working, done: C.done, blocked: C.alert }

const title = (text: string, extra = ''): Line => [{ text, color: C.title, bold: true }, ...(extra ? [{ text: '  ' + extra, color: C.label }] : [])]
const sep = (): Seg => ({ text: ' · ', color: C.label })

/** Trois lignes fixes : identité de la session, durées et coûts, onglets. */
export function detailHeader(vm: DetailVM, tab: DetailTab, now: number): Line[] {
  const r = vm.row
  const st = STATUS_STYLE[r.status]
  const model = r.model ? `${r.model}${r.effort ? ` [${r.effort}]` : ''}` : '…'
  const l1: Line = [
    { text: `‹ ${r.index} `, color: C.label },
    { text: r.name, color: r.color, bold: true },
    { text: '  ' },
    { text: st.label, color: st.color, bold: true },
    { text: '  ' + model, color: C.text },
    { text: '  ' + vm.cwd, color: C.label }
  ]
  const l2: Line = [
    ...kv('DÉBUT', vm.startedAt ? hmDay(vm.startedAt, now) : '—'), sep(),
    ...kv('ÉCOULÉ', vm.startedAt ? fmtDur(vm.elapsedMs) : '—'), sep(),
    ...kv(vm.unit === 'usd' ? 'COÛT' : unitLabel(vm.unit), formatAmount(r.amount, vm.unit), C.waiting), sep(),
    ...kv('CTX', r.context == null ? '—' : pct(r.context))
  ]
  const l3: Line = []
  TABS.forEach((t, i) => {
    if (i) l3.push(sep())
    l3.push({ text: ` ${t.label} `, color: t.id === tab ? C.title : C.label, bold: t.id === tab, inverse: t.id === tab })
  })
  l3.push({ text: '   Tab ⇄', color: C.label, dim: true })
  return [l1, l2, l3]
}

function stateText(vm: DetailVM): string {
  const p = vm.progress
  if (!p) return vm.row.status === 'working' ? 'EN COURS' : '—'
  if (p.state === 'done') return 'TERMINÉ'
  if (p.state === 'waiting' && vm.row.status !== 'working') return 'EN ATTENTE'
  return 'EN COURS'
}

/** Lignes du journal récent sur le résumé */
export const RECENT_LOG = 10
/** Colonnes du tableau SKILLS ; le nom prend toute la largeur restante, `SW.name` au moins. */
const SW = { name: 28, n: 4, tokens: 9, usd: 8, gap: 3, exec: 20 }
const PER_HEAD = "TOKENS/MIN D'EXÉC."
const SW_FIXED = 3 * SW.n + SW.tokens + SW.usd + SW.gap + SW.exec + 2 + PER_HEAD.length

/** Tableau SKILLS : usage, tokens, ≈$, exécutions ; `(aucun skill)` en dernier, atténué. */
function skillTable(vm: DetailVM, width: number): Line[] {
  if (!vm.skills.length) return [[{ text: '(aucun)', color: C.label }]]
  const nameW = flexWidth(width, SW_FIXED, SW.name)
  const head =
    fit('SKILL', nameW) + fit('E', SW.n, 'right') + fit('I', SW.n, 'right') + fit('L', SW.n, 'right') +
    fit('TOKENS', SW.tokens, 'right') + fit('≈$', SW.usd, 'right') + ' '.repeat(SW.gap) + fit('EXÉCUTION', SW.exec) + '  ' + PER_HEAD
  const out: Line[] = [[{ text: head, color: C.label, dim: true }]]
  const n = (v: number): Seg => ({ text: fit(v ? String(v) : '—', SW.n, 'right'), color: v ? C.text : C.label, bold: !!v })
  for (const k of vm.skills) {
    const row: Line = [
      { text: fit(k.name, nameW), color: CAT_COLOR.skill },
      n(k.user), n(k.agent), n(k.read),
      { text: fit(skillTokensText(k), SW.tokens, 'right'), color: k.tokens ? C.text : C.label },
      { text: fit(skillUsdText(k.usd, k.usdMissing), SW.usd, 'right'), color: k.usd.value == null ? C.label : C.waiting },
      { text: ' '.repeat(SW.gap) + fit(execText(k), SW.exec), color: k.execCount ? C.text : C.label },
      { text: '  ' + perExecText(k.perExecMin), color: k.perExecMin == null ? C.label : C.text }
    ]
    out.push(k.name === NO_SKILL ? row.map((s) => ({ text: s.text, color: C.label, dim: true })) : row)
  }
  return out.map((l) => clipLine(l, width))
}

/** Hauteur du graphique du détail : la valeur réglée, ou en `auto` un cinquième du terminal entre 4 et 10 lignes. */
export function detailChartRows(setting: ChartRows, termRows: number): number {
  return setting === 'auto' ? Math.min(10, Math.max(4, Math.floor(termRows / 5))) : setting
}

/** Colonnes d'une ligne de sous-agent : nom (jusqu'à 20), modèle (dès 100 colonnes), état, appels, tokens. */
const AW = { name: 20, model: 18, state: 17, calls: 11, tokens: 14, gap: 3, minCurrent: 10 }
/** Part fixe d'une ligne sans le nom ni le modèle : icône (2), état, appels, tokens. */
const AGENT_FIXED = 2 + AW.state + AW.calls + AW.tokens

/** Ligne d'un sous-agent ; un terminé est tout atténué. */
function subagentLine(r: SubagentRow, width: number): Line {
  const withModel = width >= 100
  const nameW = Math.min(AW.name, flexWidth(width, AGENT_FIXED, 8))
  const state = `${r.running ? 'en cours' : 'terminé'} ${fmtDur(r.durationMs)}`
  const cols: Seg[] = [
    { text: fit(r.name, nameW), color: C.text, bold: r.running },
    ...(withModel ? [{ text: fit(r.model, AW.model), color: C.label }] : []),
    { text: fit(state, AW.state), color: r.running ? C.working : C.label },
    { text: fit(`${r.calls} appels`, AW.calls, 'right'), color: C.text },
    { text: fit(`${compact(r.tokens)} tokens`, AW.tokens, 'right'), color: C.text }
  ]
  const line: Line = [{ text: '◈ ', color: r.running ? CAT_COLOR.subagent : C.label }, ...cols]
  const room = width - lineWidth(line) - AW.gap
  if (r.current && room >= AW.minCurrent)
    line.push(...clipLine([
      { text: ' '.repeat(AW.gap) },
      { text: RUN_ICON[r.current.kind] + ' ', color: CAT_COLOR[r.current.category] },
      { text: r.current.label, color: CAT_COLOR[r.current.category], link: vscodeUrl(r.current.path, r.current.line) ?? undefined }
    ], AW.gap + room))
  return clipLine(r.running ? line : line.map((s) => ({ text: s.text, color: C.label, dim: true })), width)
}

export function summaryLines(vm: DetailVM, now: number, width = 80, chartRows = 4, chart: ChartView = 'tokens'): Line[] {
  const out: Line[] = [title('PROGRESSION')]
  const p = vm.progress
  if (p) {
    out.push([{ text: bar(p.ratio, 30), color: vm.row.color }, { text: '  ' + pct(p.ratio), color: C.text, bold: true }])
    out.push([...kv('ÉTAT', stateText(vm)), sep(), ...kv('PHASE', p.phase || '—'), sep(), ...kv('ÉTAPES', `${p.done}/${p.total}`), ...(p.rough ? [{ text: ' (estimé grossier)', color: C.label }] : [])])
    out.push([
      ...kv('ETA', fmtDur(p.etaMs)), sep(),
      ...kv('FIN', p.endTs != null ? hms(p.endTs, false) : '—'), sep(),
      ...kv('COÛT PROJETÉ', vm.row.projected != null ? `≈${vm.row.projected.toFixed(1)} AIU` : '—', C.waiting)
    ])
  } else out.push([{ text: vm.row.source === 'claude' ? '—' : 'Aucune progression connue.', color: C.label }])
  out.push([], ...(chart === 'gantt' ? ganttGraph(vm.spans, now, width, chartRows, vm.ganttLayout, { windowMs: vm.ganttWindowMs, marks: vm.ganttMarks }) : tokenGraph(vm.series, width, chartRows)))

  const e = vm.estimate
  if (e) {
    const src = e.source === 'model' ? 'IA' : e.source === 'plan' ? 'PLAN' : 'ESTIMÉ'
    const rem = e.state === 'done' ? 'terminée' : e.endTs == null ? '' : e.endTs > now ? `reste ${fmtDur(e.endTs - now)}` : 'dépassée'
    out.push([], title('ESTIMATION GLOBALE'), [
      { text: `${hmDay(e.startTs, now)} → ${e.endTs != null ? hmDay(e.endTs, now) : '—'}`, color: C.text, bold: true },
      { text: `  ${src}`, color: e.source === 'model' ? C.done : C.label, bold: true },
      { text: `  ${pct(e.ratio)}`, color: C.text },
      ...(rem ? [{ text: '  ' + rem, color: rem === 'dépassée' ? C.alert : C.label }] : []),
      ...(e.pending ? [{ text: '  ⟳', color: C.waiting }] : [])
    ])
  }

  out.push([], title('EN EXÉCUTION'))
  if (vm.running.length)
    for (const r of vm.running) {
      const dur = fmtDur(now - r.since)
      out.push([
        ...clipLine([
          { text: RUN_ICON[r.kind] + ' ', color: CAT_COLOR[r.category] },
          { text: r.label, color: CAT_COLOR[r.category], link: vscodeUrl(r.path, r.line) ?? undefined }
        ], Math.max(1, width - 2 - [...dur].length)),
        { text: '  ' + dur, color: C.label }
      ])
    }
  else out.push([{ text: '(rien)', color: C.label }])

  out.push([], title('SOUS-AGENTS'))
  if (vm.subagents.rows.length) {
    for (const r of vm.subagents.rows) out.push(subagentLine(r, width))
    if (vm.subagents.hiddenDone) out.push([{ text: `+${vm.subagents.hiddenDone} terminés`, color: C.label }])
  } else out.push([{ text: '(aucun)', color: C.label }])

  out.push([], title('SKILLS'), ...skillTable(vm, width))

  const done = vm.todos.filter((t) => t.status === 'done').length
  out.push([], title(`TODO ${done}/${vm.todos.length}`))
  if (vm.todos.length) for (const t of vm.todos) out.push([{ text: TODO_ICON[t.status] + ' ', color: TODO_COLOR[t.status] }, { text: t.title, color: t.status === 'done' ? C.label : C.text }])
  else out.push([{ text: 'Aucune liste de todos.', color: C.label }])

  out.push([], title('PLAN'))
  if (vm.plan.length)
    for (const it of vm.plan) {
      if (it.state === 'done') out.push([{ text: '✔ ' + it.text, color: C.label }])
      else if (it.state === 'cur') out.push([{ text: '▸ ' + it.text, color: vm.row.color, bold: true }])
      else out.push([{ text: '· ' + it.text, color: C.text }])
    }
  else out.push([{ text: 'Aucun plan.md détecté — estimation par phases', color: C.label }])

  const filter = vm.logFilter ? ` · filtre ${vm.logFilter.shown}/${vm.logFilter.total}` : ''
  out.push([], title('JOURNAL RÉCENT', 'Tab → Journal complet' + filter), ...logLines(vm, width, false, RECENT_LOG))
  return out
}

const TW = { cat: 5, name: 28, calls: 8, fails: 8, avg: 12 }
const SUB_CATS = new Set(['mcp', 'skill', 'command', 'edit'])

/** Colonnes de largeur fixe du tableau OUTILS : CAT, APPELS, ÉCHECS, DURÉE MOY. et DERNIER (9). */
const TW_FIXED = TW.cat + TW.calls + TW.fails + TW.avg + 9
/** Part fixe d'une ligne MODÈLES (pourcentage et « n appels  x AIU ») ; la colonne du modèle prend le reste. */
const MODEL_FIXED = 36

export function toolsLines(vm: DetailVM, now: number, width = 80): Line[] {
  const nameW = flexWidth(width, TW_FIXED, TW.name)
  const out: Line[] = [[{ text: fit('CAT', TW.cat) + fit('OUTIL', nameW) + fit('APPELS', TW.calls, 'right') + fit('ÉCHECS', TW.fails, 'right') + fit('DURÉE MOY.', TW.avg, 'right') + '  DERNIER', color: C.label, dim: true }]]
  if (!vm.tools.length) out.push([{ text: 'Aucun appel d’outil.', color: C.label }])
  for (const t of vm.tools) {
    const run = t.running ? ` ●${t.running}` : ''
    const name = fit(t.group, nameW - run.length - 1)
    out.push([
      { text: fit(CATEGORY_ICON[t.category] ?? '·', TW.cat), color: CAT_COLOR[t.category] },
      { text: name, color: C.text },
      { text: run + ' ', color: C.working },
      { text: fit(String(t.count), TW.calls, 'right'), color: C.text },
      { text: fit(t.fails ? pct(t.done ? t.fails / t.done : 1) : '—', TW.fails, 'right'), color: t.fails ? C.alert : C.label },
      { text: fit(t.done ? fmtDur(t.totalMs / t.done) : '—', TW.avg, 'right'), color: C.text },
      { text: '  ' + (t.last ? fmtDur(now - t.last) : '—'), color: C.label }
    ])
    if (SUB_CATS.has(t.category) && t.subs.size) {
      const subs = [...t.subs].sort((a, b) => b[1] - a[1])
      const txt = subs.slice(0, 3).map(([k, v]) => `${k} ×${v}`).join(' · ') + (subs.length > 3 ? ` · +${subs.length - 3}` : '')
      out.push([{ text: ' '.repeat(TW.cat), color: C.label }, ...clipLine([{ text: txt, color: C.label, dim: true }], width - TW.cat)])
    }
  }

  out.push([], title('MODÈLES'))
  if (vm.models.length)
    for (const m of vm.models)
      out.push(clipLine([{ text: fit(m.model, flexWidth(width, MODEL_FIXED, 28)), color: C.text }, { text: fit(pct(m.share), 6, 'right'), color: C.text, bold: true }, { text: `  ${m.calls} appels  ${(m.nano / 1e9).toFixed(2)} AIU`, color: C.label }], width))
  else out.push([{ text: 'Aucun appel de modèle.', color: C.label }])

  const tk = vm.tokens
  out.push([], title('TOKENS'), [
    ...kv('in', fmt(tk.input)), { text: '   ' }, ...kv('out', fmt(tk.output)), { text: '   ' },
    ...kv('cache', `${tk.cachePct}%`), { text: '   ' }, ...kv('reasoning', fmt(tk.reasoning))
  ])
  out.push([...kv('CONTEXTE', vm.context ? `${fmt(vm.context.used)} / ${fmt(vm.context.max, 0)}` : '—')])

  const o = vm.ops
  out.push([], title('OPÉRATIONS'), [
    ...kv('appels', String(o.calls)), { text: '   ' }, ...kv('commandes', String(o.commands)), { text: '   ' },
    ...kv('fichiers', String(o.files)), { text: '   ' },
    { text: 'lignes ', color: C.label }, { text: `+${fmt(o.linesAdded)}`, color: C.working, bold: true }, { text: ' / ', color: C.label }, { text: `−${fmt(o.linesRemoved)}`, color: C.alert, bold: true }
  ], [
    ...kv('tours', String(o.turns)), { text: '   ' }, ...kv('sous-agents', String(o.agents)), { text: '   ' }, ...kv('messages', String(o.userMessages))
  ])

  out.push([], title('FICHIERS ÉDITÉS'))
  if (vm.files.length) for (const f of vm.files) out.push([{ text: fit(String(f.edits), 4, 'right') + '  ', color: C.working }, { text: fitStart(f.path, width - 6), color: C.text, link: f.link }])
  else out.push([{ text: 'Aucun fichier édité.', color: C.label }])
  return out
}

/**
 * Journal de la session, du plus récent au plus ancien, une commande par ligne ; `header` : rappel du filtre actif en
 * tête (onglet Journal) ; `limit` : nombre de lignes au plus.
 */
export function logLines(vm: DetailVM, width = 80, header = true, limit = Infinity): Line[] {
  const f = vm.logFilter
  const head: Line[] = header && f ? [clipLine([{ text: `filtre : ${f.shown}/${f.total} types affichés  [f] modifier`, color: C.label }], width)] : []
  if (!vm.events.length) return [...head, [{ text: f ? 'Aucun événement affiché (filtre).' : 'Aucun événement.', color: C.label }]]
  const out = head
  for (const e of [...vm.events].reverse()) {
    if (out.length >= limit) break
    out.push(...logEntry([
      { text: hms(e.ts) + ' ', color: C.label },
      { text: e.text.icon + ' ', color: toneColor(e.text.tone) }
    ], e.text, eventLink(e.event), width, limit - out.length))
  }
  return out
}
