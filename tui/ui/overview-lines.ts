// Vue globale : une ligne par session, totaux, alertes, estimation globale, compilation et tests.
import { SOURCE_BADGE, type ClaudeUsageView, type UsageWindow } from "../../shared/types";
import { fmtAgo, fmtDur, fmtPremium, hmDay, hms } from "../../shared/format";
import type { RunningCounts } from "../../shared/activity";
import { CAT_COLOR, NO_SKILL } from "../../src/state";
import { skillTokensText } from "../../src/skills";
import { toneColor } from "../../src/event-text";
import { excludedSessions, formatAmount, formatTotal, incompleteText, unitLabel, type Unit } from "../../src/cost";
import type { LogPages, NavState } from "../nav";
import type { LogFilterInfo, LogLine, OverviewVM, SessionRow } from "../view-model";
import { barChart, sparkline } from "./chart";
import { ganttGraph, type ChartView } from "./gantt";
import { entriesThatFit, logEntry } from "./log-entry";
import {
  bar,
  C,
  compact,
  fit,
  kv,
  lineWidth,
  optionalColumns,
  pct,
  SELECTED_BG,
  STATUS_STYLE,
  type ColumnId,
  type Line,
  type Seg,
} from "./lines";

const W = {
  mark: 3,
  index: 3,
  status: 14,
  name: 17,
  model: 20,
  eta: 10,
  /** consommation dans l'unité choisie : « ≈$123.45 » tient */
  amount: 8,
  ctx: 6,
  spark: 12,
  logName: 14,
};
/** Badge de source (2 caractères et une espace) devant le nom, pris sur la largeur du nom */
const BADGE_W = 3;
/** Gouttière à gauche du graphique global (échelle) */
const GUTTER = 8;
/** Lignes de journal sans hauteur imposée */
const LOG_LINES = 8;
/** Hauteur visée du graphique en `auto`, et sa part de base quand la place manque */
const CHART_AUTO = 12;
const CHART_BASE = 4;
/** Lignes de journal gardées avant d'ajouter des sessions */
const LOG_KEEP = 5;

/** Disposition du tableau des sessions : colonnes, largeur du nom, de la barre et de la colonne de tokens. */
interface Layout {
  cols: ColumnId[];
  barW: number;
  nameW: number;
  sparkW: number;
}

function layout(width: number): Layout {
  let cols = optionalColumns(width);
  const barW = width >= 100 ? 12 : 8;
  const narrow = cols.includes("spark") && !cols.includes("activity");
  // sans colonne optionnelle (moins de 80 colonnes), le nom cède 2 caractères à la colonne de consommation
  const nameW = narrow ? 14 : cols.length ? W.name : W.name - 2;
  let sparkW = 0;
  if (cols.includes("spark")) {
    if (cols.includes("activity")) sparkW = W.spark;
    else {
      // Sans colonne d'activité, la colonne de tokens prend la place qui reste, jusqu'à 12 caractères.
      const used = W.mark + W.index + W.status + nameW + barW + 8 + W.eta + W.amount + (cols.includes("ctx") ? W.ctx : 0);
      sparkW = Math.min(W.spark, width - used - 2);
    }
    if (sparkW < 4) cols = cols.filter((c) => c !== "spark");
  }
  return { cols, barW, nameW, sparkW };
}

export function badges(r: RunningCounts): string {
  return [
    r.subagents ? `◈${r.subagents}` : "",
    r.commands ? `❯${r.commands}` : "",
    r.tools ? `⚙${r.tools}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function headerLine(vm: OverviewVM): Line {
  const t = vm.totals;
  const out: Seg[] = [
    { text: "NEURAL//GRID", color: C.title, bold: true },
    { text: "  " },
    {
      text: vm.mode === "demo" ? "DÉMO" : "LIVE",
      color: vm.mode === "demo" ? C.waiting : C.working,
      bold: true,
    },
    { text: "  " + hms(vm.now), color: C.text },
    {
      text: `      ${t.sessions} session${t.sessions > 1 ? "s" : ""} · ${t.working} en cours`,
      color: C.label,
    },
  ];
  if (t.waiting)
    out.push({
      text: ` · ${t.waiting} attend${t.waiting > 1 ? "ent" : ""} une réponse`,
      color: C.alert,
      bold: true,
    });
  if (vm.machine) {
    const mem = vm.machine.memTotal
      ? vm.machine.memUsed / vm.machine.memTotal
      : 0;
    out.push(
      { text: "      " },
      ...kv("CPU", pct(vm.machine.cpu)),
      { text: "  " },
      ...kv("RAM", pct(mem)),
    );
  }
  return out;
}

/**
 * Consommation dans l'unité choisie : CRÉDITS en AIU mesurés, sinon CONSOMMATION (valeurs converties marquées ≈), puis
 * premium, rythme, projection et rappel de la touche u. Un total partiel porte « incomplet · n sessions sans tarif ».
 * Quand la largeur manque, le rappel, la projection, le rythme puis le premium tombent ; jamais le total ni la marque.
 */
function creditsLine(vm: OverviewVM, width: number): Line {
  const c = vm.cost;
  const u = vm.unit;
  const n = vm.totals.sessions;
  // `—` quand aucune session n'a de montant (jamais ≈0.00), comme le panneau AI CREDITS du dashboard
  const totalText = formatTotal(c.total, n, u);
  const total =
    u === "aiu" && !c.total.estimated
      ? kv("CRÉDITS", `${c.total.value.toFixed(2)} AIU`, C.waiting)
      : kv("CONSOMMATION", totalText + (u === "aiu" && totalText !== "—" ? " AIU" : ""), C.waiting);
  const rate = formatTotal(c.ratePerMin, n, u);
  const gap: Seg = { text: "   " };
  const optional: Seg[][] = [
    [gap, ...kv("PREMIUM", fmtPremium(c.premium))],
    [gap, ...kv("RYTHME", rate === "—" ? rate : `${rate}/min`)],
    [gap, ...kv("PROJETÉ", formatTotal(c.projected, n, u))],
    [gap, { text: "[u]", color: C.title }, { text: " " + unitLabel(u), color: C.label }],
  ];
  const missing = excludedSessions(c).length;
  const incomplete: Seg[] = missing ? [{ text: "  " + incompleteText(missing), color: C.waiting }] : [];
  // Prix d'un AIU absent : invite à le régler (ou à changer d'unité), raccourcie puis retirée si la largeur manque.
  const hints = vm.aiuPriceMissing ? ["  prix d'un AIU absent (pricing.json) · [u]", "  prix AIU absent · [u]"] : [];
  let hint: Seg[] = [];
  const build = () => [...total, ...optional.flat(), ...incomplete, ...hint];
  for (const text of hints) {
    hint = [{ text, color: C.label }];
    while (optional.length && lineWidth(build()) > width) optional.pop();
    if (lineWidth(build()) <= width) break;
    hint = [];
  }
  while (optional.length && lineWidth(build()) > width) optional.pop();
  return build();
}

/** Largeur des barres de la jauge Claude et seuil de la couleur d'alerte (en %). */
const GAUGE_W = 10;
const GAUGE_HOT = 80;

function gaugeWindow(label: string, w: UsageWindow): Seg[] {
  const color = w.pct > GAUGE_HOT ? C.alert : C.title;
  return [
    { text: "   " + label + " ", color: C.label },
    { text: "▕" + bar(w.pct / 100, GAUGE_W) + "▏", color },
    { text: ` ${Math.round(w.pct)} %`, color, bold: true },
  ];
}

/**
 * Jauge d'abonnement Claude (fenêtres de 5 h et de 7 jours), sous la ligne crédits. Mode API : coût réel, pas de jauge.
 * Vue sans fenêtre → null (ligne masquée), même avec une erreur : un utilisateur jamais connecté à Claude ne voit rien.
 * Quand la largeur manque, l'usage supplémentaire, l'erreur, l'âge du relevé, les remises puis le mode tombent ; jamais
 * les deux pourcentages.
 */
export function claudeGaugeLine(v: ClaudeUsageView, now: number, width: number): Line | null {
  const head: Seg = { text: "CLAUDE", color: C.title, bold: true };
  if (v.mode === "api")
    return [head, { text: "  API", color: C.text }, { text: "   coût réel au tarif API", color: C.label }];
  if (!v.five && !v.seven) return null;
  const parts = {
    mode: [{ text: "  " + (v.mode === "subscription" ? "abonnement" : "mode inconnu"), color: C.text }] as Seg[],
    five: v.five ? gaugeWindow("5 h", v.five) : [],
    reset5: v.five?.resetsAt != null ? [{ text: "  remise " + hmDay(v.five.resetsAt, now), color: C.label }] : [],
    seven: v.seven ? gaugeWindow("7 j", v.seven) : [],
    reset7: v.seven?.resetsAt != null ? [{ text: "  remise " + hmDay(v.seven.resetsAt, now), color: C.label }] : [],
    age: v.fetchedAt != null ? [{ text: `   relevé il y a ${fmtAgo(now - v.fetchedAt)}`, color: C.label }] : [],
    error: v.error ? [{ text: (v.fetchedAt != null ? " · " : "   ") + v.error, color: C.label, dim: true }] : [],
    extra: v.extra
      ? [
          {
            text: `   suppl. ${v.extra.used.toFixed(2)}${v.extra.limit != null ? " / " + v.extra.limit.toFixed(2) : ""} ${v.extra.currency}`,
            color: C.waiting,
          },
        ]
      : [],
  };
  const order = ["mode", "five", "reset5", "seven", "reset7", "age", "error", "extra"] as const;
  const drop: (keyof typeof parts)[] = ["extra", "error", "age", "reset7", "reset5", "mode"];
  const build = () => [head, ...order.flatMap((k) => parts[k])];
  while (drop.length && lineWidth(build()) > width) parts[drop.shift()!] = [];
  return build();
}

function tokensLine(vm: OverviewVM): Line {
  const t = vm.tokens;
  const sep: Seg = { text: " · ", color: C.label };
  return [
    { text: "TOKENS ", color: C.label },
    ...kv("in", compact(t.input)),
    sep,
    ...kv("out", compact(t.output)),
    sep,
    ...kv("cache", `${t.cachePct}%`),
    sep,
    ...kv("reasoning", compact(t.reasoning)),
    sep,
    ...kv("10 MIN", compact(t.last10), C.title),
    sep,
    ...kv("pic", `${compact(t.peakPerMin)}/min`),
  ];
}

/**
 * Graphique des tokens/min sur 10 min en `rows` lignes au total : `rows - 1` lignes de barres puis l'axe titré, ou une
 * seule ligne sparkline pour 1. Graduations : le maximum en haut et, à partir de 5 lignes de barres, la moitié du
 * chemin sur la ligne du milieu.
 */
export function tokenGraph(series: number[], width: number, rows: number): Line[] {
  const w = Math.max(1, width - GUTTER);
  if (rows === 1)
    return [
      [
        { text: fit("10 MIN", GUTTER), color: C.label },
        { text: sparkline(series, w), color: C.title },
      ],
    ];
  const barRows = Math.max(1, rows - 1);
  const max = Math.max(0, ...series);
  const mid = barRows >= 5 ? Math.floor(barRows / 2) : -1;
  const tick = (v: number) => fit(compact(v), GUTTER - 2, "right") + " ┤";
  const bars = barChart(series, w, barRows).map((b, i): Line => [
    {
      text: i === 0 ? tick(max) : i === mid ? tick((max * (barRows - i)) / barRows) : " ".repeat(GUTTER - 1) + "│",
      color: C.label,
    },
    { text: b, color: C.title },
  ]);
  const title = " TOKENS/MIN · 10 DERNIÈRES MIN ";
  const left = "-10m";
  const right = "0";
  const room = w - left.length - right.length;
  const axis =
    room >= title.length
      ? "─".repeat(Math.floor((room - title.length) / 2)) + title + "─".repeat(Math.ceil((room - title.length) / 2))
      : fit(title.trim(), Math.max(0, room));
  return [...bars, [{ text: " ".repeat(GUTTER) + left + axis + right, color: C.label }]];
}

/** Ligne SKILLS : chaque skill avec son usage et ses tokens compacts ; `(aucun skill)` exclu (ni ligne ni compte). */
function skillsLine(vm: OverviewVM): Line {
  const skills = vm.skills.filter((k) => k.name !== NO_SKILL);
  if (!skills.length) return [{ text: "SKILLS —", color: C.label }];
  const out: Seg[] = [{ text: `SKILLS (${skills.length})  `, color: C.label }];
  skills.forEach((k, i) => {
    if (i) out.push({ text: " · ", color: C.label });
    const counts = [k.user ? `${k.user}E` : "", k.agent ? `${k.agent}I` : "", k.read ? `${k.read}L` : ""]
      .filter(Boolean)
      .join(" ");
    out.push(
      { text: "✦ ", color: CAT_COLOR.skill },
      { text: k.name, color: C.text },
      ...(counts ? [{ text: " " + counts, color: CAT_COLOR.skill, bold: true }] : []),
      ...(k.tokens ? [{ text: " " + skillTokensText(k), color: C.text }] : []),
    );
  });
  out.push({ text: "  (E explicite · I implicite · L lu)", color: C.label, dim: true });
  return out;
}

/** Affichage du journal combiné : focus, lignes au-dessus de la plus récente, lignes arrivées pendant le défilement. */
export interface LogView {
  focused: boolean;
  offset: number;
  fresh: number;
}

/**
 * Pages du journal combiné, en entrées entières (elles ont une hauteur variable) : celles visibles à partir de `offset`,
 * celles de la page juste plus récente, et celles de la page la plus ancienne. `page` : hauteur en lignes de terminal.
 */
export function logPages(log: LogLine[], page: number, offset: number): LogPages {
  const n = log.length;
  const texts = log.map((l) => l.text);
  const top = Math.max(0, n - offset); // les entrées `texts[top…]` sont plus récentes que la page affichée
  return {
    older: Math.max(1, entriesThatFit(texts.slice(0, top).reverse(), page)),
    newer: Math.max(1, entriesThatFit(texts.slice(top), page)),
    oldest: entriesThatFit(texts, page),
  };
}

const LOG_TITLE = "JOURNAL · toutes les sessions";

/**
 * LogView de la vue globale. Pendant un défilement, le décalage suit les lignes arrivées depuis son début
 * (`vm.logSeq - nav.logSeq`) : les lignes affichées ne bougent pas.
 */
export function logView(vm: OverviewVM, nav: Pick<NavState, "focus" | "logScroll" | "logSeq">): LogView {
  const fresh = nav.logScroll > 0 ? Math.max(0, vm.logSeq - nav.logSeq) : 0;
  return { focused: nav.focus === "log", offset: nav.logScroll > 0 ? nav.logScroll + fresh : 0, fresh };
}

/** Titre du journal ; focalisé, il porte l'indicateur de position et se raccourcit pour qu'il tienne dans `width`. */
function logTitle(view: LogView | undefined, position: string, width: number, filter: LogFilterInfo | null): Line {
  const suffix = filter ? ` · filtre ${filter.shown}/${filter.total}` : "";
  if (!view?.focused)
    return [
      { text: LOG_TITLE + suffix, color: C.title, bold: true },
      { text: "  Tab journal", color: C.label, dim: true },
    ];
  const hint = "  ↑↓ PgPréc PgSuiv · Tab sessions";
  const full = "▶ " + LOG_TITLE + suffix;
  const title =
    [full + hint, full, "▶ JOURNAL" + suffix, "▶ JOURNAL"].find((t) => [...t].length + [...position].length <= width) ?? "▶ JOURNAL";
  return [
    { text: title, color: C.title, bold: true },
    ...(position ? [{ text: position, color: C.title }] : []),
  ];
}

/**
 * Journal combiné : l'entrée la plus récente en haut, préfixée par sa session, une commande par ligne. `view.offset`
 * entrées récentes sont sautées (borné à la page la plus ancienne) ; `limit` compte des lignes de terminal.
 */
function combinedLog(log: LogLine[], limit: number, view?: LogView, width = Infinity, filter: LogFilterInfo | null = null): Line[] {
  const n = log.length;
  const page = Math.max(0, limit);
  const offset = Math.max(0, Math.min(view?.offset ?? 0, n - logPages(log, page, 0).oldest));
  const rows: Line[] = [];
  let shown = 0;
  while (rows.length < page && offset + shown < n) {
    const l = log[n - 1 - offset - shown++];
    rows.push(
      ...logEntry(
        [
          { text: hms(l.ts) + "  ", color: C.label },
          { text: fit(l.name, W.logName), color: l.color, bold: true },
          { text: "  " + l.text.icon + " ", color: toneColor(l.text.tone) },
        ],
        l.text,
        l.link,
        width,
        page - rows.length,
      ),
    );
  }
  let position = "";
  if (view?.focused && n) {
    position = `  entrées ${offset + 1}–${offset + shown} / ${n}`;
    if (view.fresh > 0) position += `  +${view.fresh} nouvelles`;
  }
  const out: Line[] = [logTitle(view, position, width, filter)];
  if (limit <= 0) return out;
  if (!n) return [...out, [{ text: filter ? "(aucun événement affiché · [f] filtre)" : "(aucun événement)", color: C.label }]];
  return [...out, ...rows];
}

function alertLines(vm: OverviewVM, limit?: number): Line[] {
  const alerts = vm.alerts.filter((a) => !a.acked);
  const visible =
    limit == null
      ? alerts
      : alerts.slice(0, Math.max(0, limit - (alerts.length > limit ? 1 : 0)));
  const out = visible.map((a) => {
    const idx = vm.rows.find((r) => r.id === a.sessionId)?.index;
    const what =
      a.reason === "permission" ? "attend une PERMISSION" : "pose une QUESTION";
    return [
      {
        text: `⚠ ${a.name} ${what} depuis ${fmtDur(vm.now - a.since)}`,
        color: C.alert,
        bold: true,
      },
      {
        text: `   [a] acquitter${idx && idx <= 9 ? `  [${idx}] voir` : ""}`,
        color: C.label,
      },
    ];
  });
  if (limit != null && alerts.length > visible.length) {
    out.push([
      {
        text: `+${alerts.length - visible.length} alertes supplémentaires`,
        color: C.alert,
        bold: true,
      },
    ]);
  }
  return out;
}

function tableHeader(lay: Layout, range: string, unit: Unit): Line {
  const { cols, barW } = lay;
  let s =
    fit("", W.mark) +
    fit("#", W.index) +
    fit("ÉTAT", W.status) +
    fit("SESSION", lay.nameW);
  if (cols.includes("model")) s += fit("MODÈLE", W.model);
  s +=
    fit("PROGRESSION", barW + 8) +
    fit("ETA", W.eta) +
    fit(unitLabel(unit), W.amount, "right");
  if (cols.includes("ctx")) s += fit("CTX", W.ctx, "right");
  if (cols.includes("spark")) s += "  " + fit("TOKENS 10M", lay.sparkW);
  if (cols.includes("activity")) s += "  ACTIVITÉ";
  return [
    { text: s, color: C.label, dim: true },
    ...(range ? [{ text: range, color: C.title }] : []),
  ];
}

function rowLine(r: SessionRow, lay: Layout, selected: boolean, unit: Unit): Line {
  const { cols, barW } = lay;
  const st = STATUS_STYLE[r.status];
  const segs: Seg[] = [
    {
      text: (selected ? " ▸ " : "   ") + fit(String(r.index), W.index),
      color: C.text,
      bold: selected,
    },
    { text: fit(st.label, W.status), color: st.color, bold: true },
    { text: SOURCE_BADGE[r.source] + " ", color: C.label },
    { text: fit(r.name, lay.nameW - BADGE_W), color: r.color, bold: true },
  ];
  if (cols.includes("model"))
    segs.push({ text: fit(r.model || "…", W.model), color: C.text });
  // Une session Claude Code sans plan n'a pas de progression : « — » à la place de la barre et du pourcentage.
  if (r.source === "claude" && !r.hasProgress)
    segs.push(
      { text: fit("—", barW), color: C.label },
      { text: fit("—", 6, "right") + "  ", color: C.label },
    );
  else
    segs.push(
      { text: bar(r.ratio, barW), color: r.color },
      { text: fit(pct(r.ratio), 6, "right") + "  ", color: C.text },
    );
  segs.push({
    text: fit(r.status === "done" ? "OK" : fmtDur(r.etaMs), W.eta),
    color: C.label,
  });
  segs.push({
    text: fit(formatAmount(r.amount, unit), W.amount, "right"),
    color: C.waiting,
  });
  if (cols.includes("ctx"))
    segs.push({
      text: fit(r.context == null ? "—" : pct(r.context), W.ctx, "right"),
      color: r.context != null && r.context > 0.8 ? C.alert : C.text,
    });
  if (cols.includes("spark"))
    segs.push({ text: "  " + sparkline(r.spark, lay.sparkW), color: r.color });
  if (cols.includes("activity")) {
    const b = badges(r.running);
    segs.push(
      { text: "  " + (b ? b + " " : ""), color: C.working },
      { text: r.activity, color: C.label },
    );
  }
  if (selected) for (const s of segs) s.bg = SELECTED_BG;
  return segs;
}

function estimateLine(vm: OverviewVM): Line | null {
  const e = vm.estimate;
  if (!e) return null;
  const end =
    e.endTs != null ? (e.unknownEnd ? "≥ " : "") + hmDay(e.endTs, vm.now) : "—";
  const left =
    e.endTs != null && e.endTs > vm.now
      ? ` (reste ${fmtDur(e.endTs - vm.now)})`
      : e.endTs != null && e.rows.some((r) => r.e.state !== "done")
        ? " (dépassée)"
        : "";
  return [
    { text: "ESTIMATION GLOBALE  ", color: C.label },
    {
      text: `${hmDay(e.startTs, vm.now)} → ${end}${left} · ${pct(e.ratio)}`,
      color: C.text,
      bold: true,
    },
  ];
}

function runsLine(vm: OverviewVM): Line {
  const out: Seg[] = [];
  vm.runs.forEach((r, i) => {
    if (i) out.push({ text: " · ", color: C.label });
    out.push({ text: r.title + " ", color: C.label });
    let v = r.lastMs != null ? fmtDur(r.lastMs) : "—";
    if (r.avgMs != null && r.avgMs !== r.lastMs)
      v += ` (moy. ${fmtDur(r.avgMs)})`;
    out.push({ text: v, color: C.text, bold: true });
    if (r.fails) out.push({ text: ` ✖${r.fails}`, color: C.alert });
    if (r.running) out.push({ text: ` ●${r.running}`, color: C.working });
  });
  return out;
}

/** Touches retirées du pied, dans cet ordre, quand la largeur manque ; ↑↓, [?] aide et [q] quitter restent toujours. */
const FOOTER_DROP = ["g", "f", "d", "1-9", "Entrée", "u", "c", "a", "Tab", "n"];

export function footerLine(unacked: number, logFocused = false, width = Infinity): Line {
  let keys: [string, string][] = [
    ["↑↓", logFocused ? "défiler" : "choisir"],
    ["Entrée", "détail"],
    ["1-9", "aller"],
    ["Tab", logFocused ? "sessions" : "journal"],
    ["f", "filtre"],
    ["a", "acquitter"],
    ["n", `notifications${unacked ? ` (${unacked})` : ""}`],
    ["u", "unité"],
    ["d", "démo"],
    ["g", "graphique"],
    ["c", "config"],
    ["?", "aide"],
    ["q", "quitter"],
  ];
  const build = (): Line =>
    keys.flatMap(([k, label], i): Seg[] => [
      { text: (i ? " " : "") + `[${k}]`, color: C.title },
      { text: " " + label, color: C.label },
    ]);
  for (const drop of FOOTER_DROP) {
    if (lineWidth(build()) <= width) break;
    keys = keys.filter(([k]) => k !== drop);
  }
  return build();
}

/** Répartition de la hauteur entre les blocs de la vue globale. */
interface Budget {
  alerts: Line[];
  /** lignes du graphique, axe compris ; 0 : pas de graphique, 1 : sparkline */
  graphRows: number;
  rowsShown: number;
  /** lignes de journal sous son titre ; -1 : pas de journal */
  logLimit: number;
  singles: { claude: boolean; tokens: boolean; skills: boolean; est: boolean; runs: boolean };
}

/**
 * Avec `height`, la place se répartit par priorité : en-tête, crédits et pied > alertes > au moins 3 sessions >
 * (journal focalisé : son titre et 5 lignes) > lignes jauge Claude, tokens, skills, estimation et runs > graphique
 * (4 lignes au plus, sinon 1) > autres sessions tant que le journal garde 5 lignes > croissance du graphique jusqu'à sa
 * hauteur visée (12 en `auto`, `display.chartRows` sinon) tant que le journal garde `LOG_LINES` lignes > journal.
 */
function budget(vm: OverviewVM, hasEst: boolean, hasGauge: boolean, height: number | undefined, logFocused: boolean): Budget {
  const target = vm.chartRows === "auto" ? CHART_AUTO : vm.chartRows;
  const base = Math.min(CHART_BASE, target);
  if (height == null)
    return {
      alerts: alertLines(vm),
      graphRows: vm.chartRows === "auto" ? base : target,
      rowsShown: vm.rows.length,
      logLimit: LOG_LINES,
      singles: { claude: hasGauge, tokens: true, skills: true, est: hasEst, runs: true },
    };
  let left = height - 3; // en-tête, crédits, pied
  const alerts = alertLines(vm, Math.max(0, left - 2));
  left -= alerts.length;
  const n = vm.rows.length;
  let rowsShown = n;
  if (n) {
    rowsShown = Math.max(1, Math.min(3, n, left - 1));
    left = Math.max(0, left - 1 - rowsShown);
  } else left = Math.max(0, left - 3);
  // Le journal focalisé doit montrer des lignes : il passe avant les lignes simples et le graphique.
  const reserved = logFocused ? Math.min(left, 1 + LOG_KEEP) : 0;
  left -= reserved;
  const take = () => (left > 0 ? (left--, true) : false);
  const singles = { claude: hasGauge && take(), tokens: take(), skills: take(), est: hasEst && take(), runs: take() };
  let graphRows = left >= base ? base : left >= 1 ? 1 : 0;
  left -= graphRows;
  if (n > rowsShown) {
    const extra = Math.min(n - rowsShown, Math.max(0, left + reserved - 1 - LOG_KEEP));
    rowsShown += extra;
    left -= extra;
  }
  left += reserved;
  // Le graphique entier grandit en dernier : le journal garde au moins LOG_LINES lignes (sous son titre).
  if (graphRows === base) {
    const grow = Math.min(target - base, Math.max(0, left - 1 - LOG_LINES));
    graphRows += grow;
    left -= grow;
  }
  return { alerts, graphRows, rowsShown, logLimit: left >= 2 ? left - 1 : -1, singles };
}

/** Lignes visibles du journal focalisé (une page pour PgPréc / PgSuiv), au moins 1. */
export function logPageSize(vm: OverviewVM, width: number, height: number): number {
  const gauge = vm.claude ? claudeGaugeLine(vm.claude, vm.now, width) : null;
  return Math.max(1, budget(vm, !!vm.estimate, !!gauge, height, true).logLimit);
}

/**
 * Lignes de la vue globale, de haut en bas : en-tête, crédits, jauge Claude, tokens, graphique 10 min, alertes, sessions, skills,
 * estimation, compilation et tests, journal combiné, pied. Avec `height`, la place se répartit selon `budget` ; les
 * sessions qui ne tiennent pas laissent place à une fenêtre centrée sur la sélection.
 */
export function overviewLines(
  vm: OverviewVM,
  width: number,
  selectedId: string | null,
  height?: number,
  log?: LogView,
  chart: ChartView = "tokens",
): Line[] {
  const lay = layout(width);
  const est = estimateLine(vm);
  const gauge = vm.claude ? claudeGaugeLine(vm.claude, vm.now, width) : null;
  const { alerts, graphRows, rowsShown, logLimit, singles } = budget(vm, !!est, !!gauge, height, !!log?.focused);

  const body: Line[] = [];
  if (!vm.rows.length) {
    body.push(
      [],
      [
        {
          text: vm.source.claudeRoot
            ? `Aucune session active dans ${vm.source.home}/session-state ni dans ${vm.source.claudeRoot}/projects (rétention ${vm.source.retentionMin} min). [d] démo`
            : `Aucune session Copilot active dans ${vm.source.home}/session-state (rétention ${vm.source.retentionMin} min). [d] démo`,
          color: C.label,
        },
      ],
      [],
    );
  } else {
    let rows = vm.rows;
    let range = "";
    if (rows.length > rowsShown) {
      const sel = Math.max(
        0,
        rows.findIndex((r) => r.id === selectedId),
      );
      const start = Math.max(
        0,
        Math.min(rows.length - rowsShown, sel - Math.floor(rowsShown / 2)),
      );
      rows = rows.slice(start, start + rowsShown);
      range = `  ${start + 1}–${start + rows.length} / ${vm.rows.length}`;
    }
    body.push(tableHeader(lay, range, vm.unit));
    for (const r of rows) body.push(rowLine(r, lay, r.id === selectedId, vm.unit));
  }

  return [
    headerLine(vm),
    creditsLine(vm, width),
    ...(singles.claude && gauge ? [gauge] : []),
    ...(singles.tokens ? [tokensLine(vm)] : []),
    ...(graphRows
      ? chart === "gantt"
        ? ganttGraph(vm.spans, vm.now, width, graphRows, vm.ganttLayout, { windowMs: vm.ganttWindowMs, marks: vm.ganttMarks })
        : tokenGraph(vm.tokens.series, width, graphRows)
      : []),
    ...alerts,
    ...body,
    ...(singles.skills ? [skillsLine(vm)] : []),
    ...(singles.est && est ? [est] : []),
    ...(singles.runs ? [runsLine(vm)] : []),
    ...(logLimit >= 0 ? combinedLog(vm.log, logLimit, log, width, vm.logFilter) : []),
    footerLine(vm.unacked, !!log?.focused, width),
  ];
}
