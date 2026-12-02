// Vue globale : une ligne par session, totaux, alertes, estimation globale, compilation et tests.
import { fmtDur, fmtPremium, hmDay, hms } from "../../shared/format";
import type { RunningCounts } from "../../shared/activity";
import type { OverviewVM, SessionRow } from "../view-model";
import {
  bar,
  C,
  fit,
  kv,
  optionalColumns,
  pct,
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
  aiu: 6,
  ctx: 6,
};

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

function creditsLine(vm: OverviewVM): Line {
  const t = vm.totals;
  return [
    ...kv("CRÉDITS", `${t.credits.toFixed(2)} AIU`, C.waiting),
    { text: "   " },
    ...kv("PREMIUM", fmtPremium(t.premium)),
    { text: "   " },
    ...kv("RYTHME", `${t.ratePerMin.toFixed(2)}/min`),
    { text: "   " },
    ...kv("PROJETÉ", t.projected != null ? `≈${t.projected.toFixed(1)}` : "—"),
  ];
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

function tableHeader(cols: ColumnId[], barW: number, range: string): Line {
  let s =
    fit("", W.mark) +
    fit("#", W.index) +
    fit("ÉTAT", W.status) +
    fit("SESSION", W.name);
  if (cols.includes("model")) s += fit("MODÈLE", W.model);
  s +=
    fit("PROGRESSION", barW + 8) +
    fit("ETA", W.eta) +
    fit("AIU", W.aiu, "right");
  if (cols.includes("ctx")) s += fit("CTX", W.ctx, "right");
  if (cols.includes("activity")) s += "  ACTIVITÉ";
  return [
    { text: s, color: C.label, dim: true },
    ...(range ? [{ text: range, color: C.title }] : []),
  ];
}

function rowLine(
  r: SessionRow,
  cols: ColumnId[],
  barW: number,
  selected: boolean,
): Line {
  const st = STATUS_STYLE[r.status];
  const segs: Seg[] = [
    {
      text: (selected ? " ▸ " : "   ") + fit(String(r.index), W.index),
      color: C.text,
      bold: selected,
    },
    { text: fit(st.label, W.status), color: st.color, bold: true },
    { text: fit(r.name, W.name), color: r.color, bold: true },
  ];
  if (cols.includes("model"))
    segs.push({ text: fit(r.model || "…", W.model), color: C.text });
  segs.push(
    { text: bar(r.ratio, barW), color: r.color },
    { text: fit(pct(r.ratio), 6, "right") + "  ", color: C.text },
  );
  segs.push({
    text: fit(r.status === "done" ? "OK" : fmtDur(r.etaMs), W.eta),
    color: C.label,
  });
  segs.push({
    text: fit(r.credits.toFixed(2), W.aiu, "right"),
    color: C.waiting,
  });
  if (cols.includes("ctx"))
    segs.push({
      text: fit(r.context == null ? "—" : pct(r.context), W.ctx, "right"),
      color: r.context != null && r.context > 0.8 ? C.alert : C.text,
    });
  if (cols.includes("activity")) {
    const b = badges(r.running);
    segs.push(
      { text: "  " + (b ? b + " " : ""), color: C.working },
      { text: r.activity, color: C.label },
    );
  }
  if (selected) for (const s of segs) s.inverse = true;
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

export function footerLine(unacked: number): Line {
  const keys: [string, string][] = [
    ["↑↓", "choisir"],
    ["Entrée", "détail"],
    ["1-9", "aller"],
    ["a", "acquitter"],
    ["n", `notifications${unacked ? ` (${unacked})` : ""}`],
    ["d", "démo"],
    ["?", "aide"],
    ["q", "quitter"],
  ];
  return keys.flatMap(([k, label], i): Seg[] => [
    { text: (i ? " " : "") + `[${k}]`, color: C.title },
    { text: " " + label, color: C.label },
  ]);
}

/**
 * Lignes de la vue globale. Avec `height`, les sessions qui ne tiennent pas sont remplacées par une fenêtre centrée sur
 * la sélection : l'en-tête, les alertes et le pied restent toujours visibles.
 */
export function overviewLines(
  vm: OverviewVM,
  width: number,
  selectedId: string | null,
  height?: number,
): Line[] {
  const cols = optionalColumns(width);
  const barW = width >= 100 ? 12 : 8;
  const baseHead: Line[] = [headerLine(vm), creditsLine(vm)];
  const est = estimateLine(vm);
  const tail: Line[] = [
    ...(est ? [est] : []),
    runsLine(vm),
    footerLine(vm.unacked),
  ];
  let head = [...baseHead, ...alertLines(vm)];
  if (height != null) {
    const alertLimit = Math.max(0, height - baseHead.length - tail.length - 2);
    head = [...baseHead, ...alertLines(vm, alertLimit)];
  }
  const body: Line[] = [];
  if (!vm.rows.length) {
    body.push(
      [],
      [
        {
          text: `Aucune session Copilot active dans ${vm.source.home}/session-state (rétention ${vm.source.retentionMin} min). [d] démo`,
          color: C.label,
        },
      ],
      [],
    );
  } else {
    let rows = vm.rows;
    let range = "";
    if (height != null) {
      const avail = Math.max(1, height - head.length - tail.length - 1);
      if (rows.length > avail) {
        const sel = Math.max(
          0,
          rows.findIndex((r) => r.id === selectedId),
        );
        const start = Math.max(
          0,
          Math.min(rows.length - avail, sel - Math.floor(avail / 2)),
        );
        rows = rows.slice(start, start + avail);
        range = `  ${start + 1}–${start + rows.length} / ${vm.rows.length}`;
      }
    }
    body.push(tableHeader(cols, barW, range));
    for (const r of rows)
      body.push(rowLine(r, cols, barW, r.id === selectedId));
  }
  return [...head, ...body, ...tail];
}
