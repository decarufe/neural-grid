import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NeuralEvent, SessionInfo } from "../../shared/types";
import { sourceOf } from "../../shared/types";
import type { WatcherSink } from "../../electron/watcher";
import { claudeRoot } from "../../electron/claudeCode";
import { DEFAULT_PRICING } from "../../shared/pricing";
import {
  EVENT_RING,
  Feed,
  liveEstimator,
  type FeedOptions,
  type Source,
} from "../../tui/feed";

const OPTS: FeedOptions = {
  mode: "live",
  home: "/nulle-part",
  vscode: false,
  claude: false,
  maxSessions: 5,
  retentionMin: 60,
  aiEstimate: false,
  sys: false,
};

/** Tarifs introuvables : jamais ~/.neural-grid ni ~/.claude.json pendant les tests. */
const NO_PRICING = { dir: join(tmpdir(), "ng-tui-sans-tarifs"), claudeJson: join(tmpdir(), "ng-tui-sans-tarifs", "claude.json") };

class FakeSource implements Source {
  sink!: WatcherSink;
  claudeDir?: string | null;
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

function setup(opts: Partial<FeedOptions> = {}) {
  const live = new FakeSource();
  const demo = new FakeSource();
  const feed = new Feed(
    { ...OPTS, ...opts },
    {
      createLive: (sink, claudeDir) => ((live.sink = sink), (live.claudeDir = claudeDir), live),
      createDemo: (sink) => ((demo.sink = sink), demo),
      pricing: NO_PRICING,
    },
  );
  feed.start();
  return { feed, live, demo };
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

  it("createLive reçoit la racine Claude Code, ou null avec claude: false", () => {
    const on = setup({ claude: true });
    expect(on.live.claudeDir).toBe(claudeRoot());
    expect(on.feed.snapshot().source.claudeRoot).toBe(claudeRoot());
    on.feed.stop();
    const off = setup({ claude: false });
    expect(off.live.claudeDir).toBeNull();
    expect(off.feed.snapshot().source.claudeRoot).toBeNull();
    off.feed.stop();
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
      claude: false,
      maxSessions: 5,
      retentionMin: 60,
      aiEstimate: false,
      sys: false,
    }, { pricing: NO_PRICING });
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

  it("avec claude: true, une session Claude Code de $CLAUDE_CONFIG_DIR apparaît dans le store", async () => {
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
    const feed = new Feed({ ...OPTS, home, claude: true }, { pricing: NO_PRICING });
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
    const feed = new Feed(OPTS, { createLive: () => new FakeSource(), createDemo: () => new FakeSource(), pricing: NO_PRICING });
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
