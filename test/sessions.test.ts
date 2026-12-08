import { describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sourceOf, type AppConfig, type NeuralEvent, type SessionInfo } from "../shared/types";
import {
  isEstimateCwd,
  RETENTION_MS,
  selectSessions,
  SessionManager,
  sessionStates,
  type WatcherSink,
} from "../electron/watcher";
import { ModelEstimator } from "../electron/estimator";
import { defaultSettings, sanitizeSettings, setSessionsTracked } from "../src/settings";
import { allShown } from "../src/log-filter";
import { AlertManager } from "../src/alerts";
import { Store } from "../src/state";
import { SettingsStore } from "../src/settings";

const NOW = 10_000_000_000;
const H = 3_600_000;

describe("sessions d’estimation", () => {
  it("identifie le dossier temporaire sans exclure un workspace réel portant le préfixe", () => {
    expect(isEstimateCwd(join(tmpdir(), "neuralgrid-est-abcd"))).toBe(true);
    expect(isEstimateCwd(join("D:/work", "neuralgrid-est-dashboard"))).toBe(
      false,
    );
  });
});
const cand = (id: string, ageMs: number) => ({ id, mtime: NOW - ageMs });

describe("choix des sessions à suivre", () => {
  const list = [
    cand("a", 1 * H),
    cand("b", 2 * H),
    cand("c", 3 * H),
    cand("d", 4 * H),
    cand("e", 5 * H),
  ];

  it("états : auto (quota), épinglée, masquée, non suivie", () => {
    const st = sessionStates(list, NOW, 2, 6 * H, {
      pinned: new Set(["d"]),
      hidden: new Set(["a"]),
    });
    expect([...st]).toEqual([
      ["a", "hidden"],
      ["b", "auto"], // masquer « a » libère une place dans le quota : b et c sont les 2 plus récentes
      ["c", "auto"],
      ["d", "pinned"],
      ["e", "off"],
    ]);
  });
  it("sans découverte automatique : seules les sessions épinglées sont suivies", () => {
    const out = selectSessions(list, NOW, 5, 24 * H, {
      autoDiscover: false,
      pinned: new Set(["c", "e"]),
    });
    expect(out.map((c) => c.id)).toEqual(["c", "e"]);
    expect(
      selectSessions(list, NOW, 5, 24 * H, { autoDiscover: false }),
    ).toEqual([]);
  });
  it("rétention de 1 h : seules les sessions actives dans l’heure, et au plus les n plus récentes", () => {
    const many = [
      ...Array.from({ length: 8 }, (_, i) => cand("r" + i, 60_000 * (i + 1))),
      cand("vieille", 61 * 60_000),
    ];
    expect(selectSessions(many, NOW, 5, H).map((c) => c.id)).toEqual([
      "r0",
      "r1",
      "r2",
      "r3",
      "r4",
    ]);
    expect(selectSessions(many, NOW, 20, H).map((c) => c.id)).toEqual([
      "r0",
      "r1",
      "r2",
      "r3",
      "r4",
      "r5",
      "r6",
      "r7",
    ]);
    expect(selectSessions(many, NOW, 20, 2 * H).map((c) => c.id)).toContain(
      "vieille",
    );
  });
  it("le maximum plafonne même les sessions actives récentes ; une session masquée libère une place", () => {
    const many = Array.from({ length: 8 }, (_, i) => cand("r" + i, 60_000 + i));
    expect(selectSessions(many, NOW, 2, H).map((c) => c.id)).toEqual([
      "r0",
      "r1",
    ]);
    expect(
      selectSessions(many, NOW, 2, H, { hidden: new Set(["r0"]) }).map(
        (c) => c.id,
      ),
    ).toEqual(["r1", "r2"]);
  });
  it("une session épinglée reste suivie hors de la fenêtre de rétention", () => {
    const st = sessionStates(list, NOW, 5, 90 * 60_000, {
      pinned: new Set(["e"]),
    });
    expect([...st]).toEqual([
      ["a", "auto"],
      ["b", "off"],
      ["c", "off"],
      ["d", "off"],
      ["e", "pinned"],
    ]);
  });
  it("sans options : 5 sessions au plus, actives depuis moins d’une heure", () => {
    expect(RETENTION_MS).toBe(H);
    expect(selectSessions(list, NOW).map((c) => c.id)).toEqual(["a"]);
    const fresh = Array.from({ length: 7 }, (_, i) =>
      cand("f" + i, 60_000 + i),
    );
    expect(selectSessions(fresh, NOW)).toHaveLength(5);
  });
  it("sanitizeSettings : listes de sessions bornées, sans doublon ; masquée l’emporte sur épinglée", () => {
    const s = sanitizeSettings({
      sessions: {
        autoDiscover: false,
        pinned: ["x", "x", "y", 3, "", "z"],
        hidden: ["y", "q"],
      },
    });
    expect(s.sessions.autoDiscover).toBe(false);
    expect(s.sessions.pinned).toEqual(["x", "z"]);
    expect(s.sessions.hidden).toEqual(["y", "q"]);
    const big = sanitizeSettings({
      sessions: { pinned: Array.from({ length: 2000 }, (_, i) => "id" + i) },
    });
    expect(big.sessions.pinned).toHaveLength(500);
    expect(
      sanitizeSettings({ sessions: { pinned: "pas une liste" } }).sessions
        .pinned,
    ).toEqual([]);
  });
  it("sanitizeSettings : réglage Claude Code par défaut, valeurs invalides ignorées", () => {
    expect(sanitizeSettings({}).claude).toEqual({ enabled: true, mode: "auto", online: true });
    expect(sanitizeSettings({ claude: { enabled: false, mode: "subscription", online: false } }).claude).toEqual({
      enabled: false,
      mode: "subscription",
      online: false,
    });
    expect(sanitizeSettings({ claude: { enabled: "non", mode: "gratuit", online: 1 } }).claude).toEqual({
      enabled: true,
      mode: "auto",
      online: true,
    });
  });
  it("sanitizeSettings : display.logShow par défaut tout affiché ; valeurs invalides → true", () => {
    expect(defaultSettings().display.logShow).toEqual(allShown());
    expect(sanitizeSettings({ display: { logShow: { read: false, edit: "non", end: 0 } } }).display.logShow).toEqual({ ...allShown(), read: false });
    expect(sanitizeSettings({ display: { logShow: "tout" } }).display.logShow).toEqual(allShown());
    expect(sanitizeSettings({ display: { logShow: [false] } }).display.logShow).toEqual(allShown());
    expect(sanitizeSettings({ display: { logShow: null } }).display.logShow).toEqual(allShown());
  });

  it("setSessionsTracked : retirer masque et désépingle, suivre épingle et démasque", () => {
    const s = sanitizeSettings({
      sessions: { pinned: ["a", "b"], hidden: ["c"] },
    });
    setSessionsTracked(s, ["a", "z"], false);
    expect(s.sessions.pinned).toEqual(["b"]);
    expect(s.sessions.hidden).toEqual(["c", "a", "z"]);
    setSessionsTracked(s, ["c"], true);
    expect(s.sessions.pinned).toEqual(["b", "c"]);
    expect(s.sessions.hidden).toEqual(["a", "z"]);
    setSessionsTracked(s, ["a"], false); // déjà masquée : pas de doublon
    expect(s.sessions.hidden).toEqual(["a", "z"]);
  });
  it("retirer une session via le magasin de réglages notifie les abonnés", () => {
    const store = new SettingsStore(null);
    let seen: string[] = [];
    store.onChange((v) => (seen = v.sessions.hidden));
    store.update((cfg) => setSessionsTracked(cfg, ["s1"], false));
    expect(seen).toEqual(["s1"]);
  });
});

describe("SessionManager : liste disponible et actualisation", () => {
  function fakeHome() {
    const home = mkdtempSync(join(tmpdir(), "ng-sess-"));
    const root = join(home, "session-state");
    const make = (
      id: string,
      ageMs: number,
      title = "",
      cwd = "D:/git/" + id,
    ) => {
      const dir = join(root, id);
      mkdirSync(dir, { recursive: true });
      const events = join(dir, "events.jsonl");
      writeFileSync(
        events,
        JSON.stringify({
          type: "session.start",
          timestamp: new Date(Date.now() - ageMs).toISOString(),
          data: { context: { cwd } },
        }) + "\n",
      );
      writeFileSync(
        join(dir, "workspace.yaml"),
        `id: ${id}\ncwd: ${cwd}\nname: ${title}\n`,
      );
      const t = new Date(Date.now() - ageMs);
      utimesSync(events, t, t);
    };
    return { home, root, make };
  }
  const cfg = (over: Partial<AppConfig> = {}): AppConfig => ({
    maxSessions: 2,
    retentionMin: 8 * 60,
    aiEstimate: false,
    autoDiscover: true,
    pinned: [],
    hidden: [],
    ...over,
  });
  function manager(home: string) {
    const sessions: SessionInfo[][] = [];
    const sink: WatcherSink = {
      events: () => {},
      sessions: (s) => sessions.push(s),
      progress: () => {},
      estimates: () => {},
    };
    const m = new SessionManager(
      sink,
      home,
      new ModelEstimator({ enabled: false, run: async () => "" }),
    );
    return { m, last: () => sessions[sessions.length - 1] ?? [] };
  }

  it("liste les sessions du disque avec projet, titre, état de suivi ; l’actualisation voit les nouvelles", async () => {
    const f = fakeHome();
    f.make("s-new", 2 * 60_000, "Refonte du module");
    f.make("s-old1", 5 * H);
    f.make("s-old2", 6 * H);
    f.make("s-old3", 7 * H);
    const { m, last } = manager(f.home);
    m.setConfig(cfg());
    await m.refresh();
    const list = await m.listAvailable();
    expect(list.map((s) => s.id)).toEqual([
      "s-new",
      "s-old1",
      "s-old2",
      "s-old3",
    ]);
    expect(list[0]).toMatchObject({
      project: "s-new",
      title: "Refonte du module",
      state: "auto",
      tracked: true,
    });
    expect(list.map((s) => s.state)).toEqual(["auto", "auto", "off", "off"]); // 4 dans la rétention de 8 h, maximum de 2
    expect(
      last()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["s-new", "s-old1"]);

    m.setConfig(cfg({ retentionMin: 60 })); // rétention de 1 h : les sessions de plus de 5 h sortent
    await m.refresh();
    expect(last().map((s) => s.id)).toEqual(["s-new"]);
    expect((await m.listAvailable()).map((s) => s.state)).toEqual([
      "auto",
      "off",
      "off",
      "off",
    ]);
    m.setConfig(cfg());
    await m.refresh();

    f.make("s-fresh", 30_000); // apparaît sur le disque : l'actualisation la trouve
    await m.refresh();
    expect(last().map((s) => s.id)).toContain("s-fresh");
  });
  it("épingler une ancienne session la suit ; masquer une session la retire ; hors découverte automatique : seulement les épinglées", async () => {
    const f = fakeHome();
    f.make("s-a", 2 * 60_000);
    f.make("s-b", 3 * 60_000);
    f.make("s-ancienne", 9 * H);
    const { m, last } = manager(f.home);
    m.setConfig(cfg({ pinned: ["s-ancienne"], hidden: ["s-a"] }));
    await m.refresh();
    expect(
      last()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["s-ancienne", "s-b"]);
    const states = Object.fromEntries(
      (await m.listAvailable()).map((s) => [s.id, s.state]),
    );
    expect(states).toEqual({
      "s-a": "hidden",
      "s-b": "auto",
      "s-ancienne": "pinned",
    });

    m.setConfig(cfg({ autoDiscover: false, pinned: ["s-b"] }));
    await m.refresh();
    expect(last().map((s) => s.id)).toEqual(["s-b"]);
    expect(m.hasSessions()).toBe(true);
  });
  it("ignore les identifiants invalides de la configuration et les dossiers sans journal", async () => {
    const f = fakeHome();
    f.make("s-ok", 60_000);
    mkdirSync(join(f.root, "sans-journal"), { recursive: true });
    const { m, last } = manager(f.home);
    m.setConfig({
      ...cfg(),
      pinned: ["../..", 12 as unknown as string, "x".repeat(500)],
      hidden: [null as unknown as string],
    });
    await m.refresh();
    expect(last().map((s) => s.id)).toEqual(["s-ok"]);
    expect((await m.listAvailable()).map((s) => s.id)).toEqual(["s-ok"]);
  });
  it("valeurs de configuration non numériques : maximum et rétention par défaut", async () => {
    const f = fakeHome();
    f.make("s-1", 60_000);
    f.make("s-2", 2 * H);
    const { m, last } = manager(f.home);
    m.setConfig(cfg({ maxSessions: NaN, retentionMin: NaN }));
    await m.refresh();
    expect(last().map((s) => s.id)).toEqual(["s-1"]); // rétention par défaut : 1 h
  });
  it("sessions toutes hors rétention : rien n’est suivi mais le mode live reste justifié (pas de bascule en démo)", async () => {
    const f = fakeHome();
    f.make("s-vieille", 5 * H);
    const { m } = manager(f.home);
    m.setConfig(cfg({ retentionMin: 60 }));
    await m.refresh();
    expect(m.hasSessions()).toBe(true);
    m.setConfig(cfg({ retentionMin: 60, hidden: ["s-vieille"] })); // masquée : plus aucune session découvrable
    await m.refresh();
    expect(m.hasSessions()).toBe(false);
    m.setConfig(cfg({ retentionMin: 60, autoDiscover: false }));
    await m.refresh();
    expect(m.hasSessions()).toBe(false);
  });

  it("les sessions éphémères de l’estimation par le modèle (autre processus) ne sont pas des sessions de l’utilisateur", async () => {
    const f = fakeHome();
    f.make("s-reelle", 60_000);
    f.make("s-estim", 30_000, "", join(tmpdir(), "neuralgrid-est-Ab12cd"));
    const { m, last } = manager(f.home);
    m.setConfig(cfg({ maxSessions: 1 }));
    await m.refresh();
    expect(last().map((s) => s.id)).toEqual(["s-reelle"]);
    expect((await m.listAvailable()).map((s) => s.id)).toEqual(["s-reelle"]);
  });
});

describe("notification de nouvelle session", () => {
  function setup() {
    const store = new Store();
    const settings = new SettingsStore(null);
    const toasts: [string, string | undefined][] = [];
    const notes: [string, string][] = [];
    const played: string[] = [];
    const m = new AlertManager(
      store,
      settings,
      { playEvent: (id) => played.push(id) },
      {
        changed: () => {},
        toast: (t, _s, id) => toasts.push([t, id]),
        attention: () => {},
        notify: (t, b) => notes.push([t, b]),
      },
    );
    return { m, store, settings, toasts, notes, played };
  }
  const info = (id: string, dormant = false): SessionInfo => ({
    id,
    cwd: "",
    project: id,
    lastActivity: Date.now(),
    active: !dormant,
    dormant,
    demo: false,
    source: sourceOf(id),
  });

  it("toast cliquable, son et notification du bureau pour une session qui démarre", () => {
    const t = setup();
    t.store.setInfos([info("a"), info("b")]);
    t.m.onSessions([info("a")]); // liste initiale : silencieuse
    expect(t.played).toEqual([]);
    t.m.onSessions([info("a"), info("b")]);
    expect(t.played).toEqual(["session"]);
    expect(t.toasts).toEqual([["Nouvelle session · b", "b"]]);
    expect(t.notes).toEqual([["Nouvelle session Copilot", "b"]]);
  });
  it("les notifications du bureau se désactivent ; une session dormante épinglée n’est pas « nouvelle »", () => {
    const t = setup();
    t.settings.update((s) => (s.alert.desktop = false));
    t.store.setInfos([info("a"), info("b"), info("c", true)]);
    t.m.onSessions([info("a")]);
    t.m.onSessions([info("a"), info("b"), info("c", true)]);
    expect(t.notes).toEqual([]);
    expect(t.toasts.map((x) => x[0])).toEqual(["Nouvelle session · b"]);
  });
  it("une alerte critique notifie aussi le bureau", () => {
    const t = setup();
    t.store.setInfos([info("a")]);
    t.m.onEvent({
      kind: "wait",
      sessionId: "a",
      ts: Date.now() - 10_000,
      phase: "start",
      reason: "permission",
      requestId: "r",
    });
    t.m.tick();
    expect(t.notes).toEqual([["Réponse attendue", "a attend une permission"]]);
  });
});

it('sourceOf déduit la source du préfixe de l’id', () => {
  expect(sourceOf('cc:1234')).toBe('claude')
  expect(sourceOf('vsc:abcd')).toBe('vscode')
  expect(sourceOf('0f1e2d')).toBe('copilot')
})

describe("SessionManager : index des commandes Copilot CLI", () => {
  const line = (type: string, data: unknown) => JSON.stringify({ type, timestamp: new Date().toISOString(), data });

  it("le SessionManager note l’emplacement des deux lignes de la commande, refait au resend", async () => {
    const home = mkdtempSync(join(tmpdir(), "ng-idx-"));
    const id = "s-cmd";
    const dir = join(home, "session-state", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "events.jsonl"),
      [
        line("session.start", { context: { cwd: "D:/git/x" } }),
        line("tool.execution_start", { toolCallId: "call-1", toolName: "powershell", arguments: { command: "pnpm test" } }),
        line("tool.execution_complete", { toolCallId: "call-1", success: true }),
        line("tool.execution_start", { toolCallId: "call-2", toolName: "powershell", arguments: { command: "sleep 9", mode: "async", shellId: "sh1" } }),
        line("tool.execution_start", { toolCallId: "rd-1", toolName: "read_powershell", arguments: { shellId: "sh1", delay: 5 } }),
        line("tool.execution_complete", { toolCallId: "rd-1", success: true }),
      ].join("\n") + "\n",
    );
    const mgr = new SessionManager(
      { events: () => {}, sessions: () => {}, progress: () => {}, estimates: () => {} },
      home,
      new ModelEstimator({ enabled: false, run: async () => "" }),
    );
    await mgr["scan"]();
    await mgr["poll"]();
    const slice = (r: { file: string; offset: number; length: number }) =>
      readFileSync(r.file).subarray(r.offset, r.offset + r.length).toString();
    const r = mgr.commandRef(id, "call-1")!;
    expect(slice(r.start!)).toContain('"tool.execution_start"');
    expect(slice(r.end!)).toContain('"tool.execution_complete"');
    expect(r).toMatchObject({ source: "copilot", label: "pnpm test" });
    // Commande asynchrone : en cours, avec la dernière lecture de son shell
    expect(mgr.runningCommands(id).map((c) => c.callId)).toEqual(["call-2"]);
    const async2 = mgr.commandRef(id, "call-2")!;
    expect(async2.shellId).toBe("sh1");
    expect(slice(async2.shellOutput!)).toContain('"toolCallId":"rd-1"');
    expect(mgr.commandRef(id, "absent")).toBeUndefined();
    // Le sondage du shell n'est pas une commande : pas d'entrée, mais sa sortie reste liée à la commande asynchrone
    expect(mgr.commandRef(id, "rd-1")).toBeUndefined();

    mgr.resend();
    expect(mgr.commandRef(id, "call-1")).toBeUndefined();
    expect(mgr.runningCommands(id)).toEqual([]);
    await mgr["poll"]();
    expect(mgr.commandRef(id, "call-1")!.start).toEqual(r.start);
  });
});

describe("SessionManager : sessions Claude Code", () => {
  // Transcripts synthétiques et anonymisés dans un dossier temporaire : aucune donnée réelle.
  const first = JSON.stringify({ type: "user", sessionId: "s1", cwd: "C:\\w\\demo", version: "2.1.334", timestamp: "2026-12-02T10:00:00.000Z", message: { role: "user", content: "Bonjour" } });
  const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 };
  const reply = (blocks: unknown[]) => JSON.stringify({ type: "assistant", timestamp: "2026-12-02T10:00:02.000Z", message: { id: "msg_1", model: "claude-opus-5-5", content: blocks, usage } });
  const title = JSON.stringify({ type: "ai-title", aiTitle: "Refonte du parseur", sessionId: "s1" });
  const sub = JSON.stringify({ type: "assistant", isSidechain: true, timestamp: "2026-12-02T10:00:05.000Z", message: { id: "msg_sub", model: "claude-haiku-5", content: [], usage: { input_tokens: 7, output_tokens: 3 } } });

  function fixture() {
    const copilotDir = mkdtempSync(join(tmpdir(), "ng-cop-"));
    const claudeDir = mkdtempSync(join(tmpdir(), "ng-cc-"));
    const proj = join(claudeDir, "projects", "C--w-demo");
    const subDir = join(proj, "s1", "subagents");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(
      join(proj, "s1.jsonl"),
      [first, reply([{ type: "text", text: "x" }]), reply([{ type: "tool_use", id: "tA", name: "Agent", input: { description: "explorer" } }]), title].join("\n") + "\n",
    );
    writeFileSync(join(subDir, "agent-ag1.jsonl"), sub + "\n");
    writeFileSync(join(subDir, "agent-ag1.meta.json"), JSON.stringify({ agentType: "Explore", toolUseId: "tA" }));
    return { copilotDir, claudeDir };
  }
  const DISABLED_ESTIMATOR = new ModelEstimator({ enabled: false, run: async () => "" });
  const cfg = (over: Partial<AppConfig> = {}): AppConfig => ({
    maxSessions: 5,
    retentionMin: 60,
    aiEstimate: false,
    autoDiscover: true,
    pinned: [],
    hidden: [],
    ...over,
  });

  it("suit une session Claude Code récente avec son sous-agent, sans double comptage après resend", async () => {
    const { copilotDir, claudeDir } = fixture();
    const events: NeuralEvent[] = [];
    let sessions: SessionInfo[] = [];
    const m = new SessionManager(
      { events: (e) => events.push(...e), sessions: (s) => (sessions = s), progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      claudeDir,
    );
    await m["scan"]();
    await m["poll"]();
    await m["poll"]();
    expect(sessions).toEqual([expect.objectContaining({ id: "cc:s1", project: "demo", source: "claude" })]);
    expect(events.filter((e) => e.kind === "usage" && !e.agentId)).toHaveLength(1);
    expect(events.some((e) => e.kind === "subagent" && e.phase === "start" && e.agentId === "ag1")).toBe(true);
    expect(events.filter((e) => e.kind === "usage" && e.agentId === "ag1")).toHaveLength(1);
    const totals = (list: NeuralEvent[]) => {
      const store = new Store();
      for (const e of [...list].sort((a, b) => a.ts - b.ts)) store.get(e.sessionId).apply(e);
      return store.get("cc:s1").tokens;
    };
    const before = totals(events);
    expect(before).toMatchObject({ input: 1110 + 7, output: 50 + 3 });

    events.length = 0;
    m.resend();
    await m["poll"]();
    expect(events.filter((e) => e.kind === "usage" && !e.agentId)).toHaveLength(1);
    expect(events.filter((e) => e.kind === "usage" && e.agentId === "ag1")).toHaveLength(1);
    expect(events.some((e) => e.kind === "subagent" && e.phase === "start" && e.agentId === "ag1")).toBe(true);
    // Rejeu dans un Store remis à zéro : mêmes totaux, rien n'est compté deux fois
    expect(totals(events)).toEqual(before);
  });

  it("session Claude Code dormante : une seule fin idle, à la dernière activité, même après resend", async () => {
    const { copilotDir, claudeDir } = fixture();
    const old = new Date(Date.now() - 20 * 60_000);
    utimesSync(join(claudeDir, "projects", "C--w-demo", "s1.jsonl"), old, old);
    const events: NeuralEvent[] = [];
    let sessions: SessionInfo[] = [];
    const m = new SessionManager(
      { events: (e) => events.push(...e), sessions: (s) => (sessions = s), progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      claudeDir,
    );
    await m["scan"]();
    await m["poll"]();
    await m["poll"]();
    expect(sessions[0]).toMatchObject({ id: "cc:s1", dormant: true });
    expect(events.filter((e) => e.kind === "end")).toEqual([
      expect.objectContaining({ sessionId: "cc:s1", reason: "idle", ts: sessions[0].lastActivity }),
    ]);
    events.length = 0;
    m.resend();
    await m["poll"]();
    await m["poll"]();
    expect(events.filter((e) => e.kind === "end")).toHaveLength(1);
  });

  it("session Copilot CLI fermée (session.shutdown) puis dormante : une seule fin, shutdown", async () => {
    const copilotDir = mkdtempSync(join(tmpdir(), "ng-cop-"));
    const dir = join(copilotDir, "session-state", "sess-end");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "events.jsonl");
    writeFileSync(
      file,
      [
        { type: "session.start", timestamp: "2026-12-02T10:00:00.000Z", data: { context: { cwd: "C:\\w\\demo" } } },
        { type: "user.message", timestamp: "2026-12-02T10:00:01.000Z", data: {} },
        { type: "session.shutdown", timestamp: "2026-12-02T10:05:00.000Z", data: { shutdownType: "routine" } },
      ].map((o) => JSON.stringify(o)).join("\n") + "\n",
    );
    const old = new Date(Date.now() - 20 * 60_000);
    utimesSync(file, old, old);
    const events: NeuralEvent[] = [];
    const m = new SessionManager(
      { events: (e) => events.push(...e), sessions: () => {}, progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      null,
    );
    await m["scan"]();
    await m["poll"]();
    await m["poll"]();
    expect(events.filter((e) => e.kind === "end")).toEqual([expect.objectContaining({ sessionId: "sess-end", reason: "shutdown" })]);
  });

  it("session Copilot CLI dormante mais encore ouverte (verrou) : pas de fin idle", async () => {
    const copilotDir = mkdtempSync(join(tmpdir(), "ng-cop-"));
    const dir = join(copilotDir, "session-state", "sess-open");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "events.jsonl");
    writeFileSync(
      file,
      [
        { type: "session.start", timestamp: "2026-12-02T10:00:00.000Z", data: { context: { cwd: "C:\\w\\demo" } } },
        { type: "user.message", timestamp: "2026-12-02T10:00:01.000Z", data: {} },
      ].map((o) => JSON.stringify(o)).join("\n") + "\n",
    );
    writeFileSync(join(dir, "inuse.4242.lock"), "");
    const old = new Date(Date.now() - 20 * 60_000);
    utimesSync(file, old, old);
    const events: NeuralEvent[] = [];
    let sessions: SessionInfo[] = [];
    const m = new SessionManager(
      { events: (e) => events.push(...e), sessions: (s) => (sessions = s), progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      null,
    );
    await m["scan"]();
    await m["poll"]();
    await m["poll"]();
    expect(sessions[0]).toMatchObject({ id: "sess-open", dormant: true, active: true });
    expect(events.filter((e) => e.kind === "end")).toEqual([]);
  });

  it("claude.enabled = false : aucune session Claude Code ; hasClaudeSessions suit les sessions cc: suivies", async () => {
    const { copilotDir, claudeDir } = fixture();
    let sessions: SessionInfo[] = [];
    const m = new SessionManager(
      { events: () => {}, sessions: (s) => (sessions = s), progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      claudeDir,
    );
    expect(m.hasClaudeSessions()).toBe(false);
    m.setConfig(cfg());
    await m.refresh();
    expect(sessions.map((s) => s.id)).toEqual(["cc:s1"]);
    expect(m.hasClaudeSessions()).toBe(true);
    m.setConfig(cfg({ claude: { enabled: false, mode: "auto", online: true } }));
    await m.refresh();
    expect(sessions).toEqual([]);
    expect(m.hasClaudeSessions()).toBe(false);
    expect(await m.listAvailable()).toEqual([]);
  });

  it("index des commandes : transcript principal et sous-agent, chacun avec son fichier, refait au resend", async () => {
    const { copilotDir, claudeDir } = fixture();
    const proj = join(claudeDir, "projects", "C--w-demo");
    const main = join(proj, "s1.jsonl");
    const subFile = join(proj, "s1", "subagents", "agent-ag1.jsonl");
    appendFileSync(
      main,
      [
        reply([{ type: "tool_use", id: "tB", name: "Bash", input: { command: "pnpm test" } }]),
        JSON.stringify({ type: "user", timestamp: "2026-12-02T10:00:03.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tB", content: "ok" }] } }),
      ].join("\n") + "\n",
    );
    appendFileSync(
      subFile,
      JSON.stringify({ type: "assistant", isSidechain: true, timestamp: "2026-12-02T10:00:06.000Z", message: { id: "msg_sub2", model: "claude-haiku-5", content: [{ type: "tool_use", id: "tS", name: "Bash", input: { command: "ls" } }], usage: { input_tokens: 1, output_tokens: 1 } } }) + "\n",
    );
    const m = new SessionManager(
      { events: () => {}, sessions: () => {}, progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      claudeDir,
    );
    await m["scan"]();
    await m["poll"]();
    const slice = (r: { file: string; offset: number; length: number }) =>
      readFileSync(r.file).subarray(r.offset, r.offset + r.length).toString();
    const a = m.commandRef("cc:s1", "tB")!;
    expect(a).toMatchObject({ source: "claude", label: "pnpm test" });
    expect(a.agentId).toBeUndefined();
    expect(a.start!.file).toBe(main);
    expect(slice(a.start!)).toContain('"id":"tB"');
    expect(slice(a.end!)).toContain('"tool_use_id":"tB"');
    const b = m.commandRef("cc:s1", "tS")!;
    expect(b).toMatchObject({ source: "claude", agentId: "ag1", label: "ls" });
    expect(b.start!.file).toBe(subFile);
    expect(slice(b.start!)).toContain('"id":"tS"');
    expect(m.runningCommands("cc:s1").map((r) => r.callId)).toEqual(["tS"]);
    expect(m.commandRef("cc:s1", "absent")).toBeUndefined();
    expect(m.commandRef("inconnue", "tB")).toBeUndefined();
    expect(m.runningCommands("inconnue")).toEqual([]);

    m.resend();
    expect(m.commandRef("cc:s1", "tB")).toBeUndefined();
    await m["poll"]();
    expect(m.commandRef("cc:s1", "tB")!.start).toEqual(a.start);
  });

  it("listAvailable donne le titre aiTitle d’une session Claude Code", async () => {
    const { copilotDir, claudeDir } = fixture();
    const m = new SessionManager(
      { events: () => {}, sessions: () => {}, progress: () => {}, estimates: () => {} },
      copilotDir,
      DISABLED_ESTIMATOR,
      [],
      claudeDir,
    );
    expect(await m.listAvailable()).toEqual([
      expect.objectContaining({ id: "cc:s1", title: "Refonte du parseur", project: "demo", state: "auto", tracked: true }),
    ]);
  });
});
