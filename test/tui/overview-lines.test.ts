import { describe, expect, it } from "vitest";
import { bar, optionalColumns } from "../../tui/ui/lines";
import { overviewLines } from "../../tui/ui/overview-lines";
import { flat, overview, row } from "./fixtures";

describe("lignes de la vue globale", () => {
  it("bar et colonnes optionnelles", () => {
    expect(bar(0.5, 4)).toBe("██░░");
    expect(bar(2, 3)).toBe("███");
    expect(bar(-1, 2)).toBe("░░");
    expect(optionalColumns(120)).toEqual(["model", "ctx", "activity"]);
    expect(optionalColumns(85)).toEqual(["ctx"]);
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
    expect(apiSegs.every((s) => s.inverse)).toBe(true);
    const webLine = flat(lines).find((l) => l.includes("web-ui"))!;
    expect(webLine.startsWith("   ")).toBe(true);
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
