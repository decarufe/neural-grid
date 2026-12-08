import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClaudeUsageView, NeuralEvent, SessionInfo } from "../../shared/types";
import { sourceOf } from "../../shared/types";
import type { WatcherSink } from "../../electron/watcher";
import { claudeRoot } from "../../electron/claudeCode";
import { DEFAULT_PRICING } from "../../shared/pricing";
import { sanitizeSettings } from "../../src/settings";
import { readConfig, writeConfig } from "../../electron/config";
import type { Override } from "../../tui/args";
import {
  EVENT_RING,
  Feed,
  liveEstimator,
  type ClaudeUsageSource,
  type FeedOptions,
  type Source,
} from "../../tui/feed";

const NO_CLAUDE: Override = { path: "claude.enabled", value: false, flag: "--no-claude" };

const OPTS: FeedOptions = {
  mode: "live",
  home: "/nulle-part",
  vscode: false,
  overrides: [NO_CLAUDE],
  aiEstimate: false,
  sys: false,
};

/** Dossier de config.json : temporaire, jamais le vrai ~/.neural-grid. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ng-tui-config-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Tarifs introuvables : jamais ~/.neural-grid ni ~/.claude.json pendant les tests. */
const NO_PRICING = { dir: join(tmpdir(), "ng-tui-sans-tarifs"), claudeJson: join(tmpdir(), "ng-tui-sans-tarifs", "claude.json") };

class FakeSource implements Source {
  sink!: WatcherSink;
  claudeDir?: string | null;
  setConfig = vi.fn();
  commandDetail?: Source["commandDetail"];
  agentSession?: Source["agentSession"];
  commandText?: Source["commandText"];
  started = 0;
  stopped = 0;
  resent = 0;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
  resend() {
    this.resent++;
  }
}

const VIEW: ClaudeUsageView = {
  mode: "subscription",
  five: { pct: 58, resetsAt: null },
  seven: { pct: 31, resetsAt: null },
  extra: null,
  fetchedAt: 1,
  source: "online",
};

/** Client d'utilisation factice : aucun fichier de Claude lu, aucun appel réseau. */
class FakeUsage implements ClaudeUsageSource {
  options: Parameters<ClaudeUsageSource["setOptions"]>[0][] = [];
  ticks = 0;
  constructor(public view: ClaudeUsageView = VIEW) {}
  setOptions(o: Parameters<ClaudeUsageSource["setOptions"]>[0]) {
    this.options.push(o);
  }
  async tick() {
    this.ticks++;
    return this.view;
  }
}

function setup(opts: Partial<FeedOptions> = {}, usage = new FakeUsage()) {
  const live = new FakeSource();
  const demo = new FakeSource();
  const feed = new Feed(
    { ...OPTS, ...opts },
    {
      createLive: (sink, claudeDir) => ((live.sink = sink), (live.claudeDir = claudeDir), live),
      createDemo: (sink) => ((demo.sink = sink), demo),
      createClaudeUsage: () => usage,
      pricing: NO_PRICING,
      config: { dir, intervalMs: 20 },
    },
  );
  feed.start();
  return { feed, live, demo, usage };
}

const info = (id: string): SessionInfo => ({
  id,
  cwd: "/w/" + id,
  project: id,
  lastActivity: Date.now(),
  active: true,
  dormant: false,
  demo: false,
  source: sourceOf(id),
});
const tool = (id: string, callId: string, ts = Date.now()): NeuralEvent => ({
  sessionId: id,
  ts,
  kind: "tool",
  phase: "start",
  callId,
  tool: "bash",
  category: "command",
  group: "bash",
  label: "pnpm test",
});

describe("Feed", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("les événements du sink alimentent le store et le journal", () => {
    const { feed, live } = setup();
    live.sink.events([
      {
        sessionId: "s1",
        ts: Date.now(),
        kind: "session",
        cwd: "/w/s1",
        project: "s1",
        version: "1.0",
      },
      tool("s1", "c1"),
    ]);
    live.sink.sessions([info("s1")]);
    const snap = feed.snapshot();
    expect(snap.store.list()[0].commands).toBe(1);
    const ev = snap.events("s1");
    expect(ev[ev.length - 1].text.text).toBe("COMMAND pnpm test");
    expect(snap.source).toEqual({ home: "/nulle-part", retentionMin: 60, claudeRoot: null });
    feed.stop();
  });

  it("le filtre du journal masque les types désactivés ; eventSeq ne compte que les lignes visibles", () => {
    const settings = sanitizeSettings({ display: { logShow: { command: false } } });
    const { feed, live } = setup({ settings });
    live.sink.events([tool("s1", "c1", 1000), { sessionId: "s1", ts: 2000, kind: "user" }]);
    const s = feed.snapshot();
    expect(s.events().map((l) => l.text.text)).toEqual(["USER PROMPT RECEIVED"]);
    expect(s.eventSeq).toBe(1);
    feed.updateSettings((st) => {
      st.display.logShow.command = true;
    });
    expect(feed.snapshot().events().map((l) => l.text.text)).toEqual(["COMMAND pnpm test", "USER PROMPT RECEIVED"]);
    expect(feed.snapshot().eventSeq).toBe(2);
    feed.stop();
  });

  it("limit s’applique après le filtre ; chaque ligne porte son type", () => {
    const settings = sanitizeSettings({ display: { logShow: { command: false } } });
    const { feed, live } = setup({ settings });
    live.sink.events([
      tool("s1", "c1", 1000),
      tool("s1", "c2", 2000),
      { sessionId: "s1", ts: 3000, kind: "tool", phase: "start", callId: "r1", tool: "view", category: "read", group: "view", label: "a.ts" },
      tool("s1", "c3", 4000),
    ]);
    expect(feed.snapshot().events(undefined, 1).map((l) => l.kind)).toEqual(["read"]);
    expect(feed.snapshot().events("s1", 5).map((l) => l.kind)).toEqual(["read"]);
    feed.stop();
  });

  it("rejeu massif : un seul onChange par fenêtre et journal borné", () => {
    const { feed, live } = setup();
    const cb = vi.fn();
    feed.onChange(cb);
    live.sink.events(
      Array.from({ length: 10_000 }, (_, i) => tool("s1", "c" + i)),
    );
    vi.advanceTimersByTime(250);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(feed.snapshot().events().length).toBe(EVENT_RING);
    feed.stop();
  });

  it("eventSeq compte toutes les lignes ajoutées, au-delà de EVENT_RING", () => {
    const { feed, live } = setup();
    expect(feed.snapshot().eventSeq).toBe(0);
    live.sink.events(
      Array.from({ length: EVENT_RING + 5 }, (_, i) => tool("s1", "c" + i)),
    );
    const snap = feed.snapshot();
    expect(snap.events().length).toBe(EVENT_RING);
    expect(snap.eventSeq).toBe(EVENT_RING + 5);
    live.sink.events([tool("s1", "encore")]);
    expect(feed.snapshot().eventSeq).toBe(EVENT_RING + 6);
    feed.stop();
  });

  it("trie les rejeux par horodatage avant la troncature du journal", () => {
    const { feed, live } = setup();
    live.sink.events([tool("s-new", "new", 200), tool("s-old", "old", 100)]);
    const events = feed.snapshot().events();
    expect(events.map((e) => e.ts)).toEqual([100, 200]);
    feed.stop();
  });

  it("les émissions de la source inactive sont ignorées", () => {
    const { feed, demo } = setup();
    demo.sink.events([tool("d1", "c1")]);
    demo.sink.sessions([info("d1")]);
    expect(feed.snapshot().store.sessions.size).toBe(0);
    feed.stop();
  });

  it("setMode réinitialise le store et rejoue le live", () => {
    const { feed, live, demo } = setup();
    live.sink.events([tool("s1", "c1")]);
    live.sink.sessions([info("s1")]);
    feed.setMode("demo");
    expect(demo.started).toBe(1);
    expect(live.stopped).toBe(1);
    demo.sink.events([tool("d1", "c1")]);
    feed.setMode("live");
    expect(feed.mode).toBe("live");
    expect(feed.snapshot().store.sessions.size).toBe(0);
    expect(feed.snapshot().events().length).toBe(0);
    expect(demo.stopped).toBe(1);
    expect(live.started).toBe(2);
    expect(live.resent).toBe(1);
    feed.stop();
  });

  it("purge le journal et les alertes des sessions évincées", () => {
    const { feed, live } = setup();
    live.sink.sessions([info("s1")]);
    live.sink.events([tool("s1", "c1", 100)]);
    live.sink.events([
      {
        sessionId: "s1",
        ts: Date.now(),
        kind: "wait",
        phase: "start",
        reason: "permission",
        requestId: "q1",
      },
    ]);
    vi.advanceTimersByTime(4000);
    expect(feed.snapshot().waiting.has("s1")).toBe(true);
    live.sink.sessions([]);
    expect(feed.snapshot().events("s1")).toHaveLength(0);
    expect(feed.snapshot().waiting.has("s1")).toBe(false);
    expect(feed.snapshot().alerts).toHaveLength(0);
    feed.stop();
  });

  it("une permission en attente déclenche la cloche", () => {
    const { feed, live } = setup();
    const bell = vi.fn();
    feed.onBell(bell);
    live.sink.sessions([info("s1")]);
    live.sink.events([
      {
        sessionId: "s1",
        ts: Date.now(),
        kind: "wait",
        phase: "start",
        reason: "permission",
        requestId: "r1",
      },
    ]);
    vi.advanceTimersByTime(4000);
    expect(bell).toHaveBeenCalled();
    expect(feed.snapshot().waiting.get("s1")).toBe("permission");
    expect(feed.snapshot().alerts).toHaveLength(1);
    feed.ack();
    expect(feed.snapshot().alerts[0].acked).toBe(true);
    feed.stop();
  });

  it("createLive reçoit toujours la racine Claude Code ; setConfig porte claude.enabled", () => {
    const on = setup({ overrides: [] });
    expect(on.live.claudeDir).toBe(claudeRoot());
    expect(on.live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ claude: expect.objectContaining({ enabled: true }) }));
    expect(on.feed.snapshot().source.claudeRoot).toBe(claudeRoot());
    on.feed.stop();
    const off = setup({ overrides: [NO_CLAUDE] });
    expect(off.live.claudeDir).toBe(claudeRoot());
    expect(off.live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ claude: expect.objectContaining({ enabled: false }) }));
    expect(off.feed.snapshot().source.claudeRoot).toBeNull();
    off.feed.stop();
  });

  it("le Feed publie la vue d’utilisation Claude sans jamais exposer le jeton", async () => {
    const { feed, usage } = setup({ overrides: [{ path: "claude.mode", value: "subscription", flag: "--claude-mode" }] });
    expect(feed.snapshot().claude).toBeNull();
    expect(feed.snapshot().claudeMode).toBe("unknown");
    await vi.advanceTimersByTimeAsync(0);
    expect(usage.ticks).toBe(1);
    // exactement la vue nettoyée renvoyée par tick() : aucun autre champ
    expect(feed.snapshot().claude).toEqual(VIEW);
    expect(Object.keys(feed.snapshot().claude!).sort()).toEqual(Object.keys(VIEW).sort());
    expect(feed.snapshot().claudeMode).toBe("subscription");
    feed.stop();
  });

  it("tick() toutes les 15 s ; wanted suit les sessions cc: suivies ; mode et accès réseau transmis", async () => {
    const { feed, live, usage } = setup({ overrides: [{ path: "claude.mode", value: "api", flag: "--claude-mode" }, { path: "claude.online", value: false, flag: "--no-claude-online" }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(usage.options.at(-1)).toEqual({ online: false, override: "api", wanted: false });
    live.sink.sessions([info("cc:1")]);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(usage.ticks).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(usage.ticks).toBe(2);
    expect(usage.options.at(-1)).toEqual({ online: false, override: "api", wanted: true });
    live.sink.sessions([info("x")]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(usage.options.at(-1)?.wanted).toBe(false);
    feed.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(usage.ticks).toBe(3);
  });

  it("défauts du fichier : mode auto, appel en ligne autorisé", async () => {
    const { feed, usage } = setup({ overrides: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(usage.options.at(-1)).toEqual({ online: true, override: "auto", wanted: false });
    feed.stop();
  });

  it("avec claude.enabled faux, aucun client d’utilisation ni jauge", async () => {
    let created = 0;
    const feed = new Feed(OPTS, {
      createLive: () => new FakeSource(),
      createDemo: () => new FakeSource(),
      createClaudeUsage: () => (created++, new FakeUsage()),
      pricing: NO_PRICING,
      config: { dir },
    });
    feed.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(created).toBe(0);
    expect(feed.snapshot().claude).toBeNull();
    feed.stop();
  });

  it("une erreur seule (jamais connecté à Claude) est publiée telle quelle, mode inconnu", async () => {
    const never: ClaudeUsageView = { mode: "unknown", five: null, seven: null, extra: null, fetchedAt: null, source: null, error: "jeton expiré" };
    const { feed } = setup({ overrides: [] }, new FakeUsage(never));
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.snapshot().claude).toEqual(never);
    expect(feed.snapshot().claudeMode).toBe("unknown");
    feed.stop();
  });

  it("commandDetail passe les réglages effectifs à la source", async () => {
    const { feed, live } = setup({ settings: sanitizeSettings({ commands: { maxLines: 40, details: false } }) });
    live.commandDetail = vi.fn(async () => ({ unavailable: "désactivé" as const }));
    await expect(feed.commandDetail("s1", "c1")).resolves.toEqual({ unavailable: "désactivé" });
    expect(live.commandDetail).toHaveBeenCalledWith("s1", "c1", { maxLines: 40, enabled: false });
    feed.stop();
  });

  it("commandDetail : source sans la méthode (démo) ou en échec → introuvable, sans rien journaliser", async () => {
    const { feed, live, demo } = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(feed.commandDetail("s1", "c1")).resolves.toEqual({ unavailable: "introuvable" });
    live.commandDetail = vi.fn(async () => {
      throw new Error("SECRET-CONTENU");
    });
    await expect(feed.commandDetail("s1", "c1")).resolves.toEqual({ unavailable: "introuvable" });
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    // en démo, la source live n'est pas interrogée même si elle sait répondre
    live.commandDetail = vi.fn(async () => ({ unavailable: "format inconnu" as const }));
    feed.setMode("demo");
    expect(demo.commandDetail).toBeUndefined();
    await expect(feed.commandDetail("s1", "c1")).resolves.toEqual({ unavailable: "introuvable" });
    expect(live.commandDetail).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
    feed.stop();
  });

  it("stop arrête les sources et les minuteries", () => {
    const { feed, live } = setup();
    const cb = vi.fn();
    feed.onChange(cb);
    live.sink.events([tool("s1", "c1")]);
    feed.stop();
    vi.advanceTimersByTime(1000);
    expect(cb).not.toHaveBeenCalled();
    expect(live.stopped).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Feed : intégration avec SessionManager", () => {
  it("une session sur le disque apparaît dans le store", async () => {
    const home = mkdtempSync(join(tmpdir(), "ng-tui-"));
    const dir = join(home, "session-state", "s-a");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "events.jsonl"),
      JSON.stringify({
        type: "session.start",
        timestamp: new Date().toISOString(),
        data: { context: { cwd: "D:/git/s-a" } },
      }) + "\n",
    );
    const feed = new Feed({
      mode: "live",
      home,
      vscode: false,
      overrides: [NO_CLAUDE],
      aiEstimate: false,
      sys: false,
    }, { pricing: NO_PRICING, config: { dir } });
    try {
      const ids = await new Promise<string[]>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("aucune session reçue")),
          8000,
        );
        feed.onChange(() => {
          const list = feed
            .snapshot()
            .store.list()
            .map((s) => s.id);
          if (list.includes("s-a")) {
            clearTimeout(timer);
            resolve(list);
          }
        });
        feed.start();
      });
      expect(ids).toContain("s-a");
    } finally {
      feed.stop();
      rmSync(home, { recursive: true, force: true });
    }
  }, 10_000);

  it("avec claude.enabled vrai, une session Claude Code de $CLAUDE_CONFIG_DIR apparaît dans le store", async () => {
    // Racine synthétique dans un dossier temporaire : jamais ~/.claude.
    const home = mkdtempSync(join(tmpdir(), "ng-tui-"));
    const cc = mkdtempSync(join(tmpdir(), "ng-tui-cc-"));
    const proj = join(cc, "projects", "C--w-demo");
    mkdirSync(proj, { recursive: true });
    writeFileSync(
      join(proj, "s-c.jsonl"),
      JSON.stringify({ type: "user", cwd: "C:\\w\\demo", timestamp: new Date().toISOString(), message: { role: "user", content: "x" } }) + "\n",
    );
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = cc;
    const feed = new Feed({ ...OPTS, home, overrides: [] }, { pricing: NO_PRICING, config: { dir }, createClaudeUsage: () => new FakeUsage() });
    try {
      expect(feed.snapshot().source.claudeRoot).toBe(cc);
      const ids = await new Promise<string[]>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("aucune session reçue")), 8000);
        feed.onChange(() => {
          const list = feed.snapshot().store.list().map((s) => s.id);
          if (list.includes("cc:s-c")) {
            clearTimeout(timer);
            resolve(list);
          }
        });
        feed.start();
      });
      expect(ids).toContain("cc:s-c");
    } finally {
      feed.stop();
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
      rmSync(home, { recursive: true, force: true });
      rmSync(cc, { recursive: true, force: true });
    }
  }, 10_000);
});

describe("Feed : estimation par le modèle", () => {
  it("désactivée par défaut : aucun appel au modèle", () => {
    expect(liveEstimator(false)?.enabled).toBe(false);
    expect(liveEstimator(true)).toBeUndefined();
  });
});

describe("Feed : tarifs", () => {
  const until = async (cond: () => boolean, what: string) => {
    const end = Date.now() + 4000;
    while (!cond()) {
      if (Date.now() > end) throw new Error(what);
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it("tarifs par défaut et mode Claude inconnu avant tout chargement", () => {
    const feed = new Feed(OPTS, { createLive: () => new FakeSource(), createDemo: () => new FakeSource(), pricing: NO_PRICING, config: { dir } });
    expect(feed.snapshot().pricing).toEqual(DEFAULT_PRICING);
    expect(feed.snapshot().claudeMode).toBe("unknown");
  });

  it("le Feed charge les tarifs et les relit quand le fichier change", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ng-tui-pricing-"));
    const file = join(dir, "pricing.json");
    writeFileSync(file, JSON.stringify({ premiumUsd: 0.05 }));
    const feed = new Feed(OPTS, {
      createLive: () => new FakeSource(),
      createDemo: () => new FakeSource(),
      pricing: { dir, claudeJson: join(dir, "absent.json"), intervalMs: 20 },
      config: { dir },
    });
    const changed = vi.fn();
    feed.onChange(changed);
    try {
      feed.start();
      await until(() => feed.snapshot().pricing.premiumUsd === 0.05, "tarifs non chargés");
      writeFileSync(file, JSON.stringify({ premiumUsd: 0.07 }));
      const later = new Date(Date.now() + 10_000);
      utimesSync(file, later, later);
      await until(() => feed.snapshot().pricing.premiumUsd === 0.07, "tarifs non relus");
      await until(() => changed.mock.calls.length > 0, "aucun onChange");
    } finally {
      feed.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Feed : réglages de config.json", () => {
  it("applique à chaud les réglages du fichier", async () => {
    const { feed, live } = setup({ settings: sanitizeSettings({ sessions: { maxSessions: 7 } }), overrides: [] });
    expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ maxSessions: 7, retentionMin: 60, autoDiscover: true, claude: expect.objectContaining({ enabled: true }) }));
    await writeConfig([{ op: "set", path: "sessions.retentionMin", value: 240 }], dir);
    await vi.waitFor(() => expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ retentionMin: 240 })));
    feed.stop();
  });

  it("une option l’emporte pour l’exécution sans être écrite", async () => {
    writeFileSync(join(dir, "config.json"), JSON.stringify({ version: 1, sessions: { retentionMin: 240 } }));
    const { feed, live } = setup({ settings: (await readConfig(dir)).settings, overrides: [{ path: "sessions.retentionMin", value: 15, flag: "--retention" }, NO_CLAUDE] });
    expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ retentionMin: 15 }));
    expect(feed.snapshot().forced).toEqual({ "sessions.retentionMin": "--retention", "claude.enabled": "--no-claude" });
    expect(feed.snapshot().settings.sessions.retentionMin).toBe(15);
    expect(feed.snapshot().configFile).toBe(join(dir, "config.json"));
    feed.updateSettings((s) => { s.sessions.maxSessions = 9; });
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).sessions).toEqual({ retentionMin: 240, maxSessions: 9 }));
    expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ maxSessions: 9, retentionMin: 15 }));
    feed.stop();
  });

  it("updateSettings écrit seulement la clé modifiée ; un fichier invalide reste intact au démarrage", async () => {
    writeFileSync(join(dir, "config.json"), "{cassé");
    const { feed } = setup({ settings: (await readConfig(dir)).settings });
    expect(feed.snapshot().settings.sessions.maxSessions).toBe(5);
    expect(readFileSync(join(dir, "config.json"), "utf8")).toBe("{cassé");
    feed.updateSettings((s) => { s.cost.unit = "usd"; });
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toEqual({ version: 1, cost: { unit: "usd" } }));
    feed.stop();
  });

  it("claude.enabled à chaud : le client d’utilisation s’éteint, se rallume, et les options le suivent", async () => {
    const { feed, live, usage } = setup({ overrides: [] });
    await vi.waitFor(() => expect(feed.snapshot().claude).toEqual(VIEW));
    feed.updateSettings((s) => { s.claude.enabled = false; });
    expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ claude: expect.objectContaining({ enabled: false }) }));
    expect(feed.snapshot().claude).toBeNull();
    expect(feed.snapshot().source.claudeRoot).toBeNull();
    const ticks = usage.ticks;
    feed.updateSettings((s) => { s.claude.enabled = true; s.claude.mode = "api"; });
    await vi.waitFor(() => expect(usage.ticks).toBe(ticks + 1));
    expect(usage.options.at(-1)).toMatchObject({ override: "api", online: true });
    feed.updateSettings((s) => { s.claude.online = false; });
    expect(usage.options.at(-1)).toMatchObject({ override: "api", online: false });
    feed.stop();
  });

  it("stop arrête la surveillance du fichier", async () => {
    const { feed, live } = setup({ overrides: [] });
    feed.stop();
    const calls = live.setConfig.mock.calls.length;
    await writeConfig([{ op: "set", path: "sessions.retentionMin", value: 480 }], dir);
    await new Promise((r) => setTimeout(r, 120));
    expect(live.setConfig.mock.calls.length).toBe(calls);
  });
});

describe("Feed : arrêt des processus", () => {
  /** Session Copilot factice : verrou `inuse.<pid>.lock` dans un dossier temporaire ; relevé et kill injectés. */
  function stopSetup(settings?: Partial<FeedOptions>) {
    const sdir = join(dir, "session");
    mkdirSync(sdir);
    writeFileSync(join(sdir, "inuse.121724.lock"), "");
    const now = Date.now();
    const procs = [
      { pid: process.pid, ppid: 1, name: "node.exe", cmd: "tui", created: now - 120_000 },
      { pid: 121724, ppid: 9, name: "copilot.exe", cmd: "copilot", created: now - 60_000 },
      { pid: 200, ppid: 121724, name: "pwsh.exe", cmd: "pwsh -c pnpm exec vitest run", created: now - 30_000 },
    ];
    const list = vi.fn(async () => procs);
    const kill = vi.fn();
    const live = new FakeSource();
    live.agentSession = vi.fn(() => ({ source: "copilot" as const, dir: sdir, uuid: "s1", running: [{ callId: "c1", since: now - 31_000, label: "pnpm…" }] }));
    live.commandText = vi.fn(async () => "pnpm exec vitest run");
    const feed = new Feed(
      { ...OPTS, ...settings },
      {
        createLive: () => live,
        createDemo: () => new FakeSource(),
        createClaudeUsage: () => new FakeUsage(),
        pricing: NO_PRICING,
        config: { dir, intervalMs: 20 },
        processDeps: { list, kill, platform: "win32", sleep: async () => {}, local: "win32:h", claudeDir: null },
      },
    );
    feed.start();
    return { feed, live, list, kill };
  }

  it("délègue au ProcessControl de la source live : candidats avec jeton, puis arrêt par jeton", async () => {
    const { feed, live, kill } = stopSetup();
    const r = await feed.processCandidates("s1", { kind: "command", callId: "c1" });
    expect(r).toMatchObject({ ok: true, candidates: [{ pid: 200, preselected: true }] });
    expect(live.agentSession).toHaveBeenCalledWith("s1");
    // commands.details effectif transmis à la lecture du texte
    expect(live.commandText).toHaveBeenCalledWith("s1", "c1", true);
    const tok = r.ok ? r.candidates[0].token : "";
    expect(await feed.stopProcesses([tok])).toEqual({ stopped: 1, changed: false, failures: [] });
    expect(kill).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith(200);
    feed.stop();
  });

  it("commands.stop faux → désactivé ; commands.details faux → texte non lu", async () => {
    const { feed, live, list } = stopSetup({ settings: sanitizeSettings({ commands: { stop: false } }) });
    expect(await feed.processCandidates("s1", { kind: "agent" })).toEqual({ ok: false, reason: "désactivé" });
    expect(list).not.toHaveBeenCalled();
    feed.updateSettings((s) => { s.commands.stop = true; s.commands.details = false; });
    expect((await feed.processCandidates("s1", { kind: "command", callId: "c1" })).ok).toBe(true);
    expect(live.commandText).toHaveBeenLastCalledWith("s1", "c1", false);
    feed.stop();
  });

  it("démo : non pris en charge, rien n’est relevé ni arrêté", async () => {
    const { feed, list, kill } = stopSetup();
    const r = await feed.processCandidates("s1", { kind: "agent" });
    const tok = r.ok ? r.candidates[0].token : "";
    list.mockClear();
    feed.setMode("demo");
    expect(await feed.processCandidates("s1", { kind: "agent" })).toEqual({ ok: false, reason: "non pris en charge" });
    expect(await feed.stopProcesses([tok])).toEqual({ stopped: 0, changed: true, failures: [] });
    expect(list).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
    feed.stop();
  });
});
