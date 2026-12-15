import { describe, expect, it } from "vitest";
import { bar, lineWidth, optionalColumns } from "../../tui/ui/lines";
import { claudeGaugeLine, footerLine, logPageSize, logPages, logView, overviewLines, tokenGraph } from "../../tui/ui/overview-lines";
import type { ClaudeUsageView } from "../../shared/types";
import { flat, graphRows, NOW, overview, row, SERIES, skill, text } from "./fixtures";
import { NO_SKILL } from "../../src/state";
import { C, SELECTED_BG } from "../../tui/ui/lines";

describe("lignes de la vue globale", () => {
  it("chaque ligne de session porte son badge de source", () => {
    const vm = overview({ rows: [row({ id: "cc:1", name: "demo", source: "claude" }), row({ id: "x", index: 2, name: "web-ui", source: "copilot" })] });
    const t = overviewLines(vm, 120, "cc:1").map((l) => l.map((s) => s.text).join(""));
    expect(t.find((l) => l.includes("demo"))).toMatch(/CC demo/);
    expect(t.find((l) => l.includes("web-ui"))).toMatch(/CP web-ui/);
  });

  it("session Claude Code sans plan : — à la place de la barre et du pourcentage, même largeur, teinté si sélectionnée", () => {
    const mk = (over: Parameters<typeof row>[0]) => overview({ rows: [row({ name: "demo", ratio: 0, ...over })] });
    for (const width of [120, 90, 70]) {
      const plain = overviewLines(mk({ id: "cc:1", source: "claude", hasProgress: false }), width, null);
      const sel = overviewLines(mk({ id: "cc:1", source: "claude", hasProgress: false }), width, "cc:1");
      const planned = overviewLines(mk({ id: "cc:1", source: "claude", hasProgress: true }), width, null);
      const find = (ls: typeof plain) => flat(ls).find((l) => l.includes("CC demo"))!;
      const segs = plain.find((l) => l.some((x) => x.text === "CC "))!.map((x) => x.text);
      expect(segs).toContain("—".padEnd(width >= 100 ? 12 : 8));
      expect(segs).toContain("     —  ");
      expect(find(plain)).not.toMatch(/░|\b0%/);
      expect(find(plain).length).toBe(find(planned).length);
      expect(find(sel).length).toBe(find(plain).length);
      const selLine = sel.find((l) => l.map((s) => s.text).join("").includes("CC demo"))!;
      expect(selLine.every((s) => s.bg === SELECTED_BG)).toBe(true);
    }
  });

  it("session Copilot ou VS Code sans plan : barre et pourcentage inchangés", () => {
    for (const [id, source] of [["x", "copilot"], ["vsc:1", "vscode"]] as const) {
      const t = flat(overviewLines(overview({ rows: [row({ id, name: "demo", source, ratio: 0, hasProgress: false })] }), 120, null)).find((l) => l.includes("demo"))!;
      expect(t).toMatch(/░+\s+0%/);
    }
  });

  it("le badge de la ligne sélectionnée est teinté et la ligne ne s'élargit pas", () => {
    const vm = overview({ rows: [row({ id: "cc:1", name: "un-nom-de-session-tres-long", source: "claude" })] });
    for (const width of [120, 90, 70]) {
      const sel = overviewLines(vm, width, "cc:1");
      const other = overviewLines(vm, width, null);
      const idx = (ls: typeof sel) => ls.findIndex((l) => l.some((s) => s.text.includes("CC ")));
      const a = sel[idx(sel)];
      const b = other[idx(other)];
      expect(a.find((s) => s.text.includes("CC "))!.bg).toBe(SELECTED_BG);
      expect(a.every((s) => s.bg === SELECTED_BG)).toBe(true);
      expect(flat([a])[0].length).toBe(flat([b])[0].length);
    }
  });

  it("unité $ : valeurs marquées ≈, total incomplet signalé, colonne titrée $", () => {
    const vm = overview({
      unit: "usd",
      cost: { total: { value: 12.4, estimated: true, excluded: ["beta", "gamma"] }, ratePerMin: { value: 0.42, estimated: true, excluded: [] }, projected: null, premium: 3 },
      rows: [row({ id: "a", name: "alpha", amount: { value: 1.5, estimated: true } }), row({ id: "b", index: 2, name: "beta", amount: { value: null, estimated: true } })],
      // trois sessions suivies : alpha a un montant, beta et gamma non
      totals: { ...overview().totals, sessions: 3 },
    });
    const t = overviewLines(vm, 120, "a").map((l) => l.map((s) => s.text).join(""));
    expect(t[1]).toMatch(/≈\$12\.40/);
    expect(t[1]).toContain("incomplet · 2 sessions sans tarif");
    expect(t.find((l) => l.includes("alpha"))).toContain("≈$1.50");
    expect(t.find((l) => l.includes("beta") && !l.includes("incomplet"))).toContain("—");
    expect(t.some((l) => /SESSION.*\$/.test(l))).toBe(true);
  });

  it("ligne de consommation : libellés, unité et marque incomplet en couleur d’attente", () => {
    const vm = overview({
      unit: "usd",
      cost: {
        total: { value: 12.4, estimated: true, excluded: ["beta"] },
        ratePerMin: { value: 0.42, estimated: true, excluded: [] },
        projected: { value: 18.1, estimated: true, excluded: [] },
        premium: 3,
      },
    });
    const line = overviewLines(vm, 160, null)[1];
    const text = line.map((s) => s.text).join("");
    expect(text).toMatch(/^CONSOMMATION ≈\$12\.40   PREMIUM 3\.00   RYTHME ≈\$0\.42\/min   PROJETÉ ≈\$18\.10   \[u\] \$/);
    expect(text).toContain("incomplet · 1 session sans tarif");
    expect(line.find((s) => s.text.includes("incomplet"))!.color).toBe(C.waiting);
  });

  it("unité tokens : colonne TOKENS et valeurs sans ≈", () => {
    const vm = overview({
      unit: "tokens",
      cost: { total: { value: 1_200_000, estimated: false, excluded: [] }, ratePerMin: { value: 4000, estimated: false, excluded: [] }, projected: null, premium: 0 },
      rows: [row({ id: "a", name: "alpha", amount: { value: 312_000, estimated: false } })],
    });
    // à 70 colonnes, pas de colonne « TOKENS 10M » : le titre TOKENS est celui de la colonne de montant
    const t = flat(overviewLines(vm, 70, null));
    expect(t.find((l) => l.includes("alpha"))).toContain("312.0k");
    expect(t.some((l) => /SESSION.*TOKENS/.test(l) && !l.includes("TOKENS 10M"))).toBe(true);
    const wide = flat(overviewLines(vm, 120, null));
    expect(wide[1]).toMatch(/^CONSOMMATION 1\.2M .*\[u\] TOKENS/);
    expect(wide.join("\n")).not.toContain("≈");
  });

  it("unité AIU sans estimation : ligne CRÉDITS inchangée", () => {
    const t = overviewLines(overview(), 120, "web").map((l) => l.map((s) => s.text).join(""));
    expect(t[1]).toMatch(/^CRÉDITS 12\.40 AIU/);
  });

  it("terminal étroit : la ligne de consommation tient dans la largeur et garde la marque incomplet", () => {
    const vm = overview({
      unit: "usd",
      cost: {
        total: { value: 12.4, estimated: true, excluded: ["beta", "gamma"] },
        ratePerMin: { value: 0.42, estimated: true, excluded: [] },
        projected: { value: 18.1, estimated: true, excluded: [] },
        premium: 3,
      },
      totals: { ...overview().totals, sessions: 3 },
    });
    for (const width of [100, 80, 60]) {
      const line = flat(overviewLines(vm, width, null, 24))[1];
      expect([...line].length).toBeLessThanOrEqual(width);
      expect(line).toMatch(/^CONSOMMATION ≈\$12\.40/);
      expect(line).toContain("incomplet · 2 sessions sans tarif");
    }
  });

  it("AIU sans prix : — au lieu de ≈0.00, invite pricing.json, aucune ligne plus large que le terminal", () => {
    const vm = overview({
      unit: "aiu",
      aiuPriceMissing: true,
      cost: {
        total: { value: 0, estimated: true, excluded: ["api-server", "web-ui"] },
        ratePerMin: { value: 0, estimated: true, excluded: ["api-server", "web-ui"] },
        projected: { value: 0, estimated: true, excluded: ["api-server", "web-ui"] },
        premium: 0,
      },
    });
    for (const width of [120, 80]) {
      const t = flat(overviewLines(vm, width, null, 24));
      expect([...t[1]].length).toBeLessThanOrEqual(width);
      expect(t[1]).toMatch(/^CONSOMMATION —/);
      expect(t[1]).not.toContain("≈0.00");
      expect(t[1]).toContain("incomplet · 2 sessions sans tarif");
      expect(t[1]).toMatch(/prix (d'un )?AIU absent.*\[u\]/);
    }
    const wide = flat(overviewLines(vm, 200, null))[1];
    expect(wide).toContain("RYTHME —");
    expect(wide).toContain("PROJETÉ —");
    expect(wide).toContain("prix d'un AIU absent (pricing.json) · [u]");
  });

  it("AIU sans prix, une seule session exclue : total partiel et invite quand même", () => {
    const vm = overview({
      unit: "aiu",
      aiuPriceMissing: true,
      cost: {
        total: { value: 2.1, estimated: true, excluded: ["api-server"] },
        ratePerMin: { value: 0.1, estimated: true, excluded: ["api-server"] },
        projected: null,
        premium: 0,
      },
    });
    for (const width of [120, 80]) {
      const line = flat(overviewLines(vm, width, null, 24))[1];
      expect([...line].length).toBeLessThanOrEqual(width);
      expect(line).toMatch(/^CONSOMMATION ≈2\.10 AIU/);
      expect(line).toContain("incomplet · 1 session sans tarif");
      expect(line).toMatch(/prix (d'un )?AIU absent.*\[u\]/);
    }
  });

  it("pied à 80 et 100 colonnes : [?] aide et [q] quitter restent visibles, rien ne dépasse", () => {
    for (const width of [80, 100]) {
      for (const focused of [false, true]) {
        const vm = overview({ unacked: 12 });
        const lines = flat(overviewLines(vm, width, null, 24, focused ? logView(vm, { focus: "log", logScroll: 0, logSeq: 4 }) : undefined));
        const foot = lines[lines.length - 1];
        expect([...foot].length).toBeLessThanOrEqual(width);
        expect(foot).toContain("[?] aide");
        expect(foot).toContain("[q] quitter");
        expect(foot).toContain("[↑↓]");
      }
    }
    // assez large : toutes les touches
    const full = flat(overviewLines(overview(), 200, null)).at(-1)!;
    for (const k of ["[Entrée] détail", "[1-9] aller", "[d] démo", "[u] unité"]) expect(full).toContain(k);
  });

  it("le pied rappelle la touche c, avant l’aide", () => {
    const foot = flat(overviewLines(overview(), 200, null)).at(-1)!;
    expect(foot).toContain("[c] config [?] aide");
  });

  it("le pied rappelle la touche g, la première retirée quand la largeur manque", () => {
    expect(flat(overviewLines(overview(), 200, null)).at(-1)).toContain("[g] graphique");
    const text = (width: number) => footerLine(0, false, width).map((s) => s.text).join("");
    const full = text(Infinity);
    expect(full).toContain("[g] graphique");
    // un seul retrait suffit : seule la touche g disparaît
    const narrower = text([...full].length - 1);
    expect(narrower).not.toContain("[g]");
    for (const k of ["[d] démo", "[Entrée] détail", "[1-9] aller", "[u] unité", "[c] config"]) expect(narrower).toContain(k);
  });

  it("le pied rappelle la touche u", () => {
    expect(flat(overviewLines(overview(), 200, null)).at(-1)).toContain("[u] unité");
  });

  it("bar et colonnes optionnelles", () => {
    expect(bar(0.5, 4)).toBe("██░░");
    expect(bar(2, 3)).toBe("███");
    expect(bar(-1, 2)).toBe("░░");
    expect(optionalColumns(120)).toEqual(["model", "ctx", "spark", "activity"]);
    expect(optionalColumns(105)).toEqual(["ctx", "spark", "activity"]);
    expect(optionalColumns(85)).toEqual(["ctx", "spark"]);
    expect(optionalColumns(70)).toEqual([]);
  });

  it("alerte, sélection et colonnes à 120 colonnes", () => {
    const lines = overviewLines(overview(), 120, "api");
    const text = flat(lines).join("\n");
    for (const s of [
      "⚠ PERMISSION",
      "api-server",
      "58%",
      "claude-sonnet-4.5",
      "◈1 ❯2",
      "Migration du schéma",
      "CPU 34%",
      "RAM 61%",
      "CRÉDITS 12.40 AIU",
      "PROJETÉ ≈18.1",
      "depuis 42s",
      "notifications (3)",
      "TESTS UNITAIRES 1m 12s ✖1",
    ])
      expect(text).toContain(s);
    const apiLine = flat(lines).find(
      (l) => l.includes("api-server") && l.includes("58%"),
    )!;
    expect(apiLine.startsWith(" ▸")).toBe(true);
    const apiSegs = lines[flat(lines).indexOf(apiLine)];
    expect(apiSegs.every((s) => s.bg === SELECTED_BG)).toBe(true);
    const webLine = flat(lines).find((l) => l.includes("web-ui"))!;
    expect(webLine.startsWith("   ")).toBe(true);
  });

  it("la ligne sélectionnée a un fond teinté, sans vidéo inverse", () => {
    const lines = overviewLines(overview(), 120, "web");
    const sel = lines.find((l) => l.some((s) => s.text.includes(" ▸ ")))!;
    expect(sel.every((s) => s.bg === SELECTED_BG)).toBe(true);
    expect(sel.some((s) => s.inverse)).toBe(false);
    const other = lines.find(
      (l) => l.some((s) => s.text.includes("api-server")) && l !== sel,
    )!;
    expect(other.some((s) => s.bg)).toBe(false);
  });

  it("à 70 colonnes, sans modèle, contexte ni activité", () => {
    const text = flat(overviewLines(overview(), 70, "api")).join("\n");
    expect(text).not.toContain("claude-sonnet-4.5");
    expect(text).not.toContain("CTX");
    expect(text).not.toContain("Migration du schéma");
    expect(text).toContain("api-server");
  });

  it("pas de ligne d’alerte quand les alertes sont acquittées", () => {
    const vm = overview();
    vm.alerts[0].acked = true;
    expect(flat(overviewLines(vm, 120, null)).join("\n")).not.toContain(
      "depuis 42s",
    );
  });

  it("estimation globale", () => {
    const start = new Date(2026, 11, 2, 13, 5).getTime();
    const end = new Date(2026, 11, 2, 15, 40, 5).getTime();
    const vm = overview({
      estimate: {
        startTs: start,
        endTs: end,
        unknownEnd: true,
        ratio: 0.47,
        rows: [],
      },
    });
    expect(flat(overviewLines(vm, 120, null)).join("\n")).toContain(
      "ESTIMATION GLOBALE  13:05 → ≥ 15:40 (reste 1h 08m) · 47%",
    );
  });

  it("liste vide", () => {
    const text = flat(
      overviewLines(overview({ rows: [], alerts: [] }), 120, null),
    ).join("\n");
    expect(text).toContain(
      "Aucune session Copilot active dans C:/Users/u/.copilot/session-state (rétention 60 min). [d] démo",
    );
  });

  it("liste vide avec Claude Code : le message cite les deux dossiers", () => {
    const vm = overview({ rows: [], alerts: [] });
    vm.source = { home: "C:/Users/u/.copilot", retentionMin: 60, claudeRoot: "C:/Users/u/.claude" };
    const text = flat(overviewLines(vm, 160, null)).join("\n");
    expect(text).toContain(
      "Aucune session active dans C:/Users/u/.copilot/session-state ni dans C:/Users/u/.claude/projects (rétention 60 min). [d] démo",
    );
  });
});

describe("vue globale plus haute que le terminal", () => {
  it("fenêtre sur les sessions autour de la sélection ; en-tête, alerte et pied restent visibles", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      row({ id: "s" + (i + 1), index: i + 1, name: "sess-" + (i + 1) }),
    );
    rows[0] = {
      ...rows[0],
      id: "api",
      name: "api-server",
      status: "permission",
    };
    const lines = overviewLines(overview({ rows }), 120, "s20", 15);
    const t = flat(lines);
    expect(lines.length).toBeLessThanOrEqual(15);
    expect(t[0]).toContain("NEURAL//GRID");
    expect(t.join("\n")).toContain("CRÉDITS");
    expect(t.join("\n")).toContain("depuis 42s");
    expect(t.find((l) => l.includes("sess-20"))?.startsWith(" ▸")).toBe(true);
    expect(t[t.length - 1]).toContain("[q] quitter");
    expect(t.join("\n")).toMatch(/\d+–\d+ \/ 30/);
  });
  it("budgète les alertes pour garder une ligne de session et le pied visibles", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      row({ id: "s" + i, index: i + 1, name: "sess-" + i }),
    );
    const vm = overview({ rows });
    vm.alerts = Array.from({ length: 20 }, (_, i) => ({
      key: "q" + i,
      sessionId: "s" + i,
      name: "sess-" + i,
      reason: "question" as const,
      since: vm.now - 10_000,
      acked: false,
    }));
    const lines = overviewLines(vm, 120, "s20", 24);
    expect(lines.length).toBeLessThanOrEqual(24);
    expect(flat(lines).join("\n")).toContain("sess-20");
    expect(flat(lines).join("\n")).toMatch(/alertes|\+\d+ alertes|\+1 alertes/);
  });

  it("sans hauteur ou quand tout tient : toutes les sessions", () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row({ id: "s" + i, index: i + 1, name: "sess-" + i }),
    );
    expect(
      flat(overviewLines(overview({ rows }), 120, "s0", 40)).filter((l) =>
        l.includes("sess-"),
      ),
    ).toHaveLength(5);
  });
});

/** Lignes du graphique : gouttière de 8 caractères puis uniquement des blocs (au moins un). */
const isBar = (l: string) => /^.{8}[ ▁▂▃▄▅▆▇█]+$/u.test(l) && /[▁▂▃▄▅▆▇█]/u.test(l.slice(8));

describe("consommation, graphiques, skills et journal combiné", () => {
  it("ligne TOKENS, graphique 10 min, colonne par session et ligne SKILLS", () => {
    const lines = overviewLines(overview(), 120, "api");
    const t = flat(lines);
    const text = t.join("\n");
    expect(text).toContain("TOKENS in 1.2M · out 80k · cache 72% · reasoning 12k · 10 MIN 312k · pic 48k/min");
    expect(text).toContain("TOKENS/MIN · 10 DERNIÈRES MIN");
    expect(text).toContain("-10m");
    expect(t.filter(isBar)).toHaveLength(3);
    expect(text).toContain("TOKENS 10M");
    const apiLine = t.find((l) => l.includes("api-server") && l.includes("58%"))!;
    expect(apiLine).toMatch(/[▁▂▃▄▅▆▇█]/u);
    const sparkSeg = lines[t.indexOf(apiLine)].find((s) => /[▁▂▃▄▅▆▇█]/u.test(s.text) && !s.text.includes("░"))!;
    expect([...sparkSeg.text.trim()].length).toBeLessThanOrEqual(12);
    expect(text).toContain("SKILLS (2)  ✦ brainstorming 2E 1I · ✦ test-discipline 4L  (E explicite · I implicite · L lu)");
  });

  it("ligne SKILLS de la vue globale : tokens par skill, sans (aucun skill)", () => {
    const skills = [
      skill({ name: "tdd", user: 2, agent: 5, read: 0, tokens: 1_200_000 }),
      skill({ name: "brainstorming", user: 0, agent: 1, read: 0, tokens: 30_000, estimated: true }),
      skill({ name: "test-discipline", user: 0, agent: 0, read: 4 }),
      skill({ name: NO_SKILL, user: 0, agent: 0, read: 0, tokens: 40_000 }),
    ];
    const t = overviewLines(overview({ skills }), 160, "web").map((l) => l.map((s) => s.text).join(""));
    const line = t.find((l) => l.startsWith("SKILLS"))!;
    expect(line).toContain("SKILLS (3)  ✦ tdd 2E 5I 1.2M · ✦ brainstorming 1I ≈30.0k · ✦ test-discipline 4L  (");
    expect(line).not.toContain("(aucun skill)");
    // seul (aucun skill) : comme sans skill
    expect(flat(overviewLines(overview({ skills: [skills[3]] }), 120, null)).join("\n")).toContain("SKILLS —");
  });

  it("SKILLS — sans skill", () => {
    expect(flat(overviewLines(overview({ skills: [] }), 120, null)).join("\n")).toContain("SKILLS —");
  });

  it("journal combiné préfixé par la session, le plus récent en haut, échecs en rouge", () => {
    const lines = overviewLines(overview(), 120, null);
    const t = flat(lines);
    const at = t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"));
    expect(at).toBeGreaterThan(0);
    expect(t[at + 1]).toBe("14:32:00  api-server      ✎ EDIT src/db/schema.ts");
    expect(t[at + 2]).toContain("web-ui");
    expect(t[at + 2]).toContain("FAIL bash pnpm test");
    expect(lines[at + 2].find((s) => s.text.includes("FAIL"))?.color).toBe(C.alert);
    expect(lines[at + 1].find((s) => s.text.includes("api-server"))?.color).toBe("#00f0ff");
    expect(t[at + 4]).toContain("SKILL brainstorming · explicite");
    expect(t[t.length - 1]).toContain("[q] quitter");
  });

  it("sans hauteur : au plus 8 lignes de journal", () => {
    const log = Array.from({ length: 30 }, (_, i) => ({ ts: i, sessionId: "web", name: "web-ui", color: "#fff", text: { icon: "·", tone: "system" as const, text: "e" + i, error: false } }));
    const t = flat(overviewLines(overview({ log }), 120, null));
    const at = t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"));
    expect(t.slice(at + 1, -1)).toHaveLength(8);
    expect(t[at + 1]).toContain("e29");
  });

  it("à 24 lignes : tient, garde pied, alerte, une session et une ligne de journal", () => {
    const lines = overviewLines(overview(), 100, "api", 24);
    const t = flat(lines);
    expect(lines.length).toBeLessThanOrEqual(24);
    expect(t[t.length - 1]).toContain("[q] quitter");
    expect(t.join("\n")).toContain("depuis 42s");
    expect(t.some((l) => l.includes("api-server") && l.includes("58%"))).toBe(true);
    const at = t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"));
    expect(at).toBeGreaterThan(0);
    expect(t[at + 1]).toContain("EDIT src/db/schema.ts");
  });

  it("chart = gantt : le Gantt remplace le graphique des tokens, à hauteur égale", () => {
    const vm = overview();
    const tokens = flat(overviewLines(vm, 120, "api", 40, undefined, "tokens"));
    const gantt = flat(overviewLines(vm, 120, "api", 40, undefined, "gantt"));
    expect(tokens.join("\n")).toContain("TOKENS/MIN");
    expect(gantt.join("\n")).toContain("TEMPS PAR ACTIVITÉ");
    expect(gantt.join("\n")).not.toContain("TOKENS/MIN");
    expect(gantt.length).toBe(tokens.length);
    expect(gantt.some((l) => l.startsWith("TOKENS"))).toBe(true);
  });

  it("à 40 lignes le graphique grandit (11 lignes de barres) ; quand la hauteur manque, une seule ligne sparkline", () => {
    expect(flat(overviewLines(overview(), 120, "api", 40)).filter(isBar)).toHaveLength(11);
    const rows = Array.from({ length: 30 }, (_, i) => row({ id: "s" + i, index: i + 1, name: "sess-" + i }));
    const t = flat(overviewLines(overview({ rows }), 120, "s3", 14));
    expect(t.length).toBeLessThanOrEqual(14);
    expect(t.filter(isBar).length).toBeLessThanOrEqual(1);
  });

  it("les sessions remplissent la place en gardant 5 lignes de journal", () => {
    const rows = Array.from({ length: 30 }, (_, i) => row({ id: "s" + i, index: i + 1, name: "sess-" + i }));
    const log = Array.from({ length: 30 }, (_, i) => ({ ts: i, sessionId: "s1", name: "sess-1", color: "#fff", text: { icon: "·", tone: "system" as const, text: "evt" + i, error: false } }));
    const t = flat(overviewLines(overview({ rows, log }), 120, "s0", 40));
    expect(t.length).toBe(40);
    const at = t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"));
    expect(t.slice(at + 1, -1)).toHaveLength(5);
    expect(t.filter((l) => /^ [ ▸] /.test(l) && l.includes("sess-")).length).toBeGreaterThan(3);
  });

  it("aucune ligne ne dépasse 80 colonnes à 80×24", () => {
    for (const l of flat(overviewLines(overview(), 80, "api", 24)).slice(2, -1))
      if (l.includes("api-server") && l.includes("58%")) expect([...l].length).toBeLessThanOrEqual(80);
    expect(SERIES).toHaveLength(61);
  });
  const LOG60 = Array.from({ length: 60 }, (_, i) => ({ ts: NOW - (60 - i) * 1000, sessionId: "web", name: "web-ui", color: "#00f0ff", text: { icon: "❯", tone: "command" as const, text: `ligne ${i}`, error: false } }));

  it("journal non focalisé : le titre invite à Tab, sans indicateur ; le pied propose [Tab] journal", () => {
    const lines = overviewLines(overview({ log: LOG60, logSeq: 60 }), 120, "web", 30);
    const t = flat(lines);
    const title = lines[t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"))];
    expect(title.map((s) => s.text).join("")).toBe("JOURNAL · toutes les sessions  Tab journal");
    expect(title[title.length - 1]).toMatchObject({ text: "  Tab journal", dim: true });
    expect(t.some((l) => l.includes("entrées "))).toBe(false);
    expect(t[t.length - 1]).toContain("[Tab] journal");
    expect(t.some((l) => l.includes("ligne 59"))).toBe(true);
  });

  it("journal focalisé : titre en évidence, indicateur de position et nouvelles lignes", () => {
    const vm = overview({ log: LOG60, logSeq: 60 });
    const lines = overviewLines(vm, 100, "web", 30, { focused: true, offset: 11, fresh: 3 });
    const text = lines.map((l) => l.map((s) => s.text).join(""));
    expect(text.some((t) => t.startsWith("▶ JOURNAL · toutes les sessions") && t.includes("↑↓ PgPréc PgSuiv · Tab sessions"))).toBe(true);
    expect(text.some((t) => /entrées 12–\d+ \/ 60/.test(t) && t.includes("+3 nouvelles"))).toBe(true);
    expect(text.some((t) => t.includes("ligne 48"))).toBe(true); // 60 - 1 - 11
    expect(text.some((t) => t.includes("ligne 59"))).toBe(false);
    expect(lines).toHaveLength(30);
    const title = lines[text.findIndex((t) => t.startsWith("▶ JOURNAL"))];
    expect(title[0]).toMatchObject({ color: C.title, bold: true });
    expect(text[text.length - 1]).toContain("[Tab] sessions");
    // l'indicateur couvre exactement les lignes affichées
    const page = logPageSize(vm, 100, 30);
    expect(text.some((t) => t.includes(`entrées 12–${11 + page} / 60`))).toBe(true);
    expect(text.filter((t) => /^\d\d:\d\d:\d\d  web-ui/.test(t))).toHaveLength(page);
  });

  it("journal focalisé dans un terminal de 60×12 : hauteur respectée", () => {
    const lines = overviewLines(overview({ log: LOG60, logSeq: 60 }), 60, "web", 12, { focused: true, offset: 0, fresh: 0 });
    expect(lines).toHaveLength(12);
  });

  it("60×12 avec nouvelles lignes : l'indicateur tient dans la largeur, le titre se raccourcit", () => {
    const vm = overview({ log: LOG60, logSeq: 60 });
    const lines = overviewLines(vm, 60, "web", 12, { focused: true, offset: 20, fresh: 7 });
    expect(lines).toHaveLength(12);
    const t = flat(lines);
    const title = t.find((l) => l.startsWith("▶ JOURNAL"))!;
    expect([...title].length).toBeLessThanOrEqual(60);
    expect(title).toMatch(/entrées 21–\d+ \/ 60/);
    expect(title).toContain("+7 nouvelles");
    expect(logPageSize(vm, 60, 12)).toBeGreaterThanOrEqual(1);
  });

  it("le décalage est borné au plus ancien : la dernière page montre la ligne 0", () => {
    const vm = overview({ log: LOG60, logSeq: 60 });
    const page = logPageSize(vm, 100, 30);
    const t = flat(overviewLines(vm, 100, "web", 30, { focused: true, offset: 999, fresh: 0 }));
    expect(t.some((l) => l.includes(`entrées ${61 - page}–60 / 60`))).toBe(true);
    expect(t.some((l) => l.endsWith("ligne 0"))).toBe(true);
  });

  it("logView : décalage stable quand des lignes arrivent pendant le défilement", () => {
    expect(logView(overview({ logSeq: 80 }), { focus: "sessions", logScroll: 0, logSeq: 0 })).toEqual({ focused: false, offset: 0, fresh: 0 });
    expect(logView(overview({ logSeq: 80 }), { focus: "log", logScroll: 0, logSeq: 0 })).toEqual({ focused: true, offset: 0, fresh: 0 });
    expect(logView(overview({ logSeq: 80 }), { focus: "log", logScroll: 4, logSeq: 75 })).toEqual({ focused: true, offset: 9, fresh: 5 });
  });

  it("terminal très bas : la page du journal vaut au moins 1", () => {
    expect(logPageSize(overview(), 100, 5)).toBe(1);
  });
});

describe("jauge d'abonnement Claude", () => {
  const V: ClaudeUsageView = {
    mode: "subscription",
    five: { pct: 58, resetsAt: new Date(2026, 11, 2, 16, 40).getTime() },
    seven: { pct: 31, resetsAt: null },
    extra: null,
    fetchedAt: NOW - 20_000,
    source: "online",
  };
  const text = (l: ReturnType<typeof claudeGaugeLine>) => l!.map((s) => s.text).join("");

  it("jauge Claude : fenêtres 5 h et 7 j, remise et âge du relevé", () => {
    expect(text(claudeGaugeLine(V, NOW, 120))).toBe(
      "CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s",
    );
  });

  it("jauge au-delà de 80 % en couleur d’alerte ; vue vide masquée ; mode API sans jauge", () => {
    const hot = claudeGaugeLine({ ...V, five: { pct: 92, resetsAt: null } }, NOW, 120)!;
    expect(hot.find((s) => s.text.includes("92 %"))?.color).toBe(C.alert);
    expect(hot.find((s) => s.text.includes("31 %"))?.color).not.toBe(C.alert);
    expect(claudeGaugeLine({ ...V, five: null, seven: null }, NOW, 120)).toBeNull();
    expect(text(claudeGaugeLine({ ...V, mode: "api" }, NOW, 120))).toMatch(/^CLAUDE {2}API/);
    expect(text(claudeGaugeLine({ ...V, mode: "api" }, NOW, 120))).toBe("CLAUDE  API   coût réel au tarif API");
  });

  it("une erreur seule ne fait jamais apparaître la jauge (jamais connecté à Claude)", () => {
    const never: ClaudeUsageView = { mode: "unknown", five: null, seven: null, extra: null, fetchedAt: null, source: null, error: "jeton expiré" };
    expect(claudeGaugeLine(never, NOW, 120)).toBeNull();
    const t = flat(overviewLines(overview({ claude: never }), 120, "web"));
    expect(t.some((l) => l.includes("CLAUDE") || l.includes("jeton"))).toBe(false);
    expect(t).toEqual(flat(overviewLines(overview({ claude: null }), 120, "web")));
  });

  it("erreur atténuée après l’âge du relevé ; usage supplémentaire", () => {
    const l = claudeGaugeLine({ ...V, error: "HTTP 429", extra: { used: 12.4, limit: 50, currency: "USD" } }, NOW, 200)!;
    expect(text(l)).toMatch(/relevé il y a 20 s · HTTP 429   suppl\. 12\.40 \/ 50\.00 USD$/);
    expect(l.find((s) => s.text.includes("HTTP 429"))?.dim).toBe(true);
    expect(text(claudeGaugeLine({ ...V, extra: { used: 3, limit: null, currency: "EUR" } }, NOW, 200))).toMatch(/ {3}suppl\. 3\.00 EUR$/);
  });

  it("terminal étroit : la jauge tient dans la largeur, les deux pourcentages restent", () => {
    const full = { ...V, error: "réseau", extra: { used: 12.4, limit: 50, currency: "USD" } };
    for (const width of [100, 80, 70]) {
      const t = text(claudeGaugeLine(full, NOW, width));
      expect([...t].length).toBeLessThanOrEqual(width);
      expect(t).toContain("58 %");
      expect(t).toContain("31 %");
    }
  });

  it("la vue globale affiche la jauge sous la ligne crédits", () => {
    const t = overviewLines(overview({ claude: V }), 120, "web").map((l) => l.map((s) => s.text).join(""));
    expect(t[2]).toMatch(/^CLAUDE {2}abonnement/);
  });

  it("la jauge compte dans le budget de hauteur", () => {
    for (const height of [12, 15, 24]) {
      const lines = overviewLines(overview({ claude: V }), 120, "web", height);
      expect(lines.length).toBeLessThanOrEqual(height);
      expect(flat(lines)[lines.length - 1]).toContain("[q] quitter");
    }
    expect(flat(overviewLines(overview({ claude: V }), 120, "web", 24))[2]).toMatch(/^CLAUDE/);
  });
});

describe("journal combiné en pleine largeur", () => {
  it("aucune ligne plus large que le terminal", () => {
    const vm = overview({ log: [{ ...overview().log[0], text: { icon: "❯", tone: "command", text: "COMMAND " + "y".repeat(200), error: false } }] });
    const lines = overviewLines(vm, 100, "web", 40).filter((l) => text(l).includes("yyy"));
    expect(lines).toHaveLength(1);
    for (const l of lines) expect(lineWidth(l)).toBe(100);
    expect(text(lines[0]).endsWith("…")).toBe(true);
  });
  it("texte entier quand la largeur le permet", () => {
    const long = "COMMAND " + "y".repeat(150);
    const vm = overview({ log: [{ ...overview().log[0], text: { icon: "❯", tone: "command", text: long, error: false } }] });
    expect(overviewLines(vm, 200, "web", 40).map(text).join("\n")).toContain(long);
  });
});

describe("graphique des tokens plus haut", () => {
  it("graphique de 9 lignes : maximum, graduation du milieu, axe", () => {
    const g = tokenGraph(SERIES, 80, 9);
    expect(g).toHaveLength(9);
    expect(g[0][0].text).toBe("   48k ┤");
    expect(g[4][0].text).toBe("   24k ┤");
    expect(g[1][0].text).toBe("       │");
    expect(g[8].map((s) => s.text).join("")).toContain("TOKENS/MIN · 10 DERNIÈRES MIN");
  });
  it("sans graduation intermédiaire sous 5 lignes de barres", () => {
    const g = tokenGraph(SERIES, 80, 5);
    expect(g.map((l) => l[0].text).filter((t) => t.includes("┤"))).toEqual(["   48k ┤"]);
  });
  it("auto : 12 lignes sur un terminal haut, sans dépasser la hauteur", () => {
    const t = overviewLines(overview(), 120, "web", 60).map((l) => l.map((s) => s.text).join(""));
    expect(graphRows(t)).toBe(12);
    expect(t.length).toBeLessThanOrEqual(60);
  });
  it("auto : terminal bas, le graphique reste à 4 lignes (le journal garde LOG_LINES)", () => {
    const t = overviewLines(overview(), 120, "web", 20).map((l) => l.map((s) => s.text).join(""));
    expect(graphRows(t)).toBe(4);
  });
  it("le graphique grandit sans prendre les lignes de journal : au moins 8 lignes de journal", () => {
    const log = Array.from({ length: 30 }, (_, i) => ({ ts: i, sessionId: "web", name: "web-ui", color: "#fff", text: { icon: "·", tone: "system" as const, text: "e" + i, error: false } }));
    for (const height of [28, 31, 34, 40]) {
      const t = flat(overviewLines(overview({ log }), 120, "web", height));
      const at = t.findIndex((l) => l.startsWith("JOURNAL · toutes les sessions"));
      expect(t.length).toBeLessThanOrEqual(height);
      expect(t.slice(at + 1, -1).length).toBeGreaterThanOrEqual(8);
    }
  });
  it("sans hauteur : 4 lignes en auto, la valeur fixée sinon", () => {
    expect(graphRows(flat(overviewLines(overview(), 120, "web")))).toBe(4);
    expect(graphRows(flat(overviewLines(overview({ chartRows: 10 }), 120, "web")))).toBe(10);
    expect(graphRows(flat(overviewLines(overview({ chartRows: 3 }), 120, "web")))).toBe(3);
  });
  it("valeur fixe : 2 lignes ; 16 lignes rétrécit sur un terminal étroit et bas", () => {
    const two = overviewLines(overview({ chartRows: 2 }), 120, "web", 60).map((l) => l.map((s) => s.text).join(""));
    expect(graphRows(two)).toBe(2);
    const small = overviewLines(overview({ chartRows: 16 }), 60, "web", 20);
    const t = small.map((l) => l.map((s) => s.text).join(""));
    expect(small.length).toBeLessThanOrEqual(20);
    expect(t.some((l) => l.includes("api-server")) && t.some((l) => l.includes("web-ui"))).toBe(true);
    for (const l of small.filter((l) => /[┤│]/.test(l[0]?.text ?? ""))) expect(lineWidth(l)).toBeLessThanOrEqual(60);
  });
  it("filtre actif : le titre du journal l’indique ; journal vide → invite à f ; pied [f] filtre", () => {
    const log = Array.from({ length: 20 }, (_, i) => ({ ts: NOW - (20 - i) * 1000, sessionId: "web", name: "web-ui", color: "#00f0ff", text: { icon: "▶", tone: "user" as const, text: `ligne ${i}`, error: false } }));
    const vm = overview({ log, logSeq: 20, logFilter: { shown: 7, total: 10 } });
    const t = flat(overviewLines(vm, 120, "web", 30));
    expect(t.find((l) => l.startsWith("JOURNAL"))).toBe("JOURNAL · toutes les sessions · filtre 7/10  Tab journal");
    const focused = flat(overviewLines(vm, 120, "web", 30, logView(vm, { focus: "log", logScroll: 0, logSeq: 0 })));
    expect(focused.find((l) => l.startsWith("▶ JOURNAL"))).toContain("filtre 7/10");
    const empty = flat(overviewLines(overview({ log: [], logFilter: { shown: 0, total: 10 } }), 120, "web", 30));
    expect(empty).toContain("(aucun événement affiché · [f] filtre)");
    const none = flat(overviewLines(overview({ log: [] }), 120, "web", 30));
    expect(none).toContain("(aucun événement)");
    expect(none.find((l) => l.startsWith("JOURNAL"))).toBe("JOURNAL · toutes les sessions  Tab journal");
    expect(footerLine(0).map((s) => s.text).join("")).toContain("[f] filtre");
    const narrow = footerLine(0, false, 40).map((s) => s.text).join("");
    expect(narrow).not.toContain("[f]");
    expect(narrow).toContain("[?] aide");
    expect(narrow).toContain("[q] quitter");
  });
})

describe("journal combiné : entrées de plusieurs commandes", () => {
  /** `n` entrées de `h` lignes, la plus récente à la fin */
  const tall = (n: number, h: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...overview().log[1],
      text: { icon: "❯", tone: "command" as const, text: `COMMAND e${i}`, error: false, lines: Array.from({ length: h }, (_, k) => (k ? `        && e${i}.${k}` : `COMMAND e${i}.0`)) },
    }));
  const VIEW = { focused: true, fresh: 0 };

  it("une commande par ligne, seule la première porte l'heure et la session", () => {
    const t = flat(overviewLines(overview({ log: tall(1, 3) }), 100, "web", 40));
    const at = t.findIndex((l) => l.includes("COMMAND e0.0"));
    expect(t[at]).toContain("web-ui");
    const col = t[at].indexOf("e0.0");
    expect(t[at + 1]).toBe(" ".repeat(col) + "&& e0.1");
    expect(t[at + 2]).toBe(" ".repeat(col) + "&& e0.2");
  });

  it("la hauteur reste respectée, l'entrée coupée en bas le signale", () => {
    const vm = overview({ log: tall(20, 3), logSeq: 20 });
    for (let h = 12; h <= 40; h++) expect(overviewLines(vm, 100, "web", h, { ...VIEW, offset: 0 })).toHaveLength(h);
    const page = logPageSize(vm, 100, 30);
    const t = flat(overviewLines(vm, 100, "web", 30, { ...VIEW, offset: 0 }));
    expect(t.some((l) => l.includes(`entrées 1–${Math.ceil(page / 3)} / 20`))).toBe(true);
    if (page % 3) expect(t.some((l) => l.includes("… +"))).toBe(true);
  });

  it("le décalage maximal montre entière l'entrée la plus ancienne", () => {
    const vm = overview({ log: tall(20, 3), logSeq: 20 });
    const t = flat(overviewLines(vm, 100, "web", 30, { ...VIEW, offset: 999 }));
    expect(t.some((l) => l.includes("&& e0.2"))).toBe(true);
    expect(t.some((l) => l.includes("–20 / 20"))).toBe(true);
  });

  it("logPages : entrées d'une page vers le plus ancien, vers le plus récent, et en fin de journal", () => {
    const log = [...tall(10, 1), ...tall(10, 4)]; // les 10 plus récentes font 4 lignes
    expect(logPages(log, 8, 0)).toEqual({ older: 2, newer: 1, oldest: 8 });
    expect(logPages(log, 8, 10)).toEqual({ older: 8, newer: 2, oldest: 8 });
    expect(logPages(log, 2, 0)).toEqual({ older: 1, newer: 1, oldest: 2 }); // entrée plus haute que la page
    expect(logPages([], 8, 0)).toEqual({ older: 1, newer: 1, oldest: 0 });
  });
});
