// Pipeline de données sans interface : sources (sessions Copilot et Claude Code, ou démo) → Store, alertes, notifications et journal.
// Reprend le câblage de electron/main.ts (sources étiquetées) et de src/main.ts (ingestion), sans DOM ni Electron.
import { homedir } from "node:os";
import { join } from "node:path";
import { sourceOf, type ClaudeUsageView, type NeuralEvent } from "../shared/types";
import {
  copilotHome,
  SessionManager,
  type WatcherSink,
} from "../electron/watcher";
import { ModelEstimator } from "../electron/estimator";
import { DemoEngine } from "../electron/demo";
import { SysMonitor } from "../electron/sysmon";
import { vscodeUserDirs } from "../electron/vscodeChat";
import { claudeRoot } from "../electron/claudeCode";
import { Store } from "../src/state";
import { AlertManager, type AlertView, type WaitReason } from "../src/alerts";
import { EVENT_BY_ID, SettingsStore } from "../src/settings";
import { NotificationCenter, type Notice } from "../src/notifications";
import { describeEvent, type EventText } from "../src/event-text";
import type { ClaudeMode } from "../src/cost";
import { DEFAULT_PRICING, type Pricing } from "../shared/pricing";
import { loadPricing, neuralHome, watchPricing } from "../electron/pricing";
import { ClaudeUsageClient } from "../electron/claudeUsage";

export interface FeedOptions {
  mode: "live" | "demo";
  /** dossier de Copilot CLI ; défaut : copilotHome() */
  home?: string;
  vscode: boolean;
  /** suit aussi les sessions Claude Code (racine : claudeRoot()) */
  claude: boolean;
  maxSessions: number;
  retentionMin: number;
  aiEstimate: boolean;
  /** délai minimal entre deux notifications onChange ; défaut 250 ms */
  throttleMs?: number;
  /** mesure CPU/RAM ; défaut true */
  sys?: boolean;
  /** facturation Claude Code imposée ; défaut 'auto' (détectée) */
  claudeMode?: "auto" | "api" | "subscription";
  /** autorise l'appel en ligne de la jauge d'utilisation Claude ; défaut false (cache local seulement) */
  claudeOnline?: boolean;
}

/** Ce que le Feed utilise du client d'utilisation Claude (voir ClaudeUsageClient) ; le jeton n'en sort jamais. */
export interface ClaudeUsageSource {
  setOptions(o: { online: boolean; override: "auto" | "api" | "subscription"; wanted: boolean }): void;
  tick(): Promise<ClaudeUsageView>;
}

export interface Source {
  start(): void;
  stop(): void;
  resend?(): void;
}

export interface FeedDeps {
  /** `claudeDir` : racine de Claude Code à lire, null avec `claude: false` */
  createLive?: (sink: WatcherSink, claudeDir: string | null) => Source;
  createDemo?: (sink: WatcherSink) => Source;
  /** client d'utilisation Claude (défaut : ClaudeUsageClient sur claudeRoot(), ~/.claude.json et neuralHome()) */
  createClaudeUsage?: () => ClaudeUsageSource;
  /** emplacement des tarifs (défauts : neuralHome() et ~/.claude.json) ; les tests y passent un dossier temporaire */
  pricing?: { dir?: string; claudeJson?: string; intervalMs?: number };
}

export interface EventLine {
  ts: number;
  sessionId: string;
  text: EventText;
  event?: NeuralEvent;
}

export interface FeedSnapshot {
  mode: "live" | "demo";
  store: Store;
  alerts: AlertView[];
  waiting: Map<string, WaitReason>;
  notices: Notice[];
  unacked: number;
  /** tarifs de <neuralHome>/pricing.json, relus quand le fichier change ; DEFAULT_PRICING avant le premier chargement */
  pricing: Pricing;
  /** facturation Claude Code détectée par la jauge ; 'unknown' avant le premier relevé ou avec claude: false */
  claudeMode: ClaudeMode;
  /** utilisation de l'abonnement Claude (vue nettoyée, sans jeton) ; null avant le premier relevé ou avec claude: false */
  claude: ClaudeUsageView | null;
  /** d'où viennent les sessions (affiché quand la liste est vide) */
  source: { home: string; retentionMin: number; claudeRoot: string | null };
  /** lignes ajoutées au journal depuis le démarrage : monotone, non borné par EVENT_RING */
  eventSeq: number;
  /** lignes du journal, les plus récentes à la fin */
  events(sessionId?: string, limit?: number): EventLine[];
}

/**
 * Estimateur passé à SessionManager. Sans --ai-estimate : un estimateur désactivé, donc aucun appel au modèle
 * (l'app Electron ouverte en même temps paie déjà les siens). Avec : undefined, l'estimateur par défaut du watcher.
 */
export function liveEstimator(aiEstimate: boolean): ModelEstimator | undefined {
  return aiEstimate
    ? undefined
    : new ModelEstimator({ enabled: false, run: async () => "" });
}

/** Nombre de lignes conservées dans le journal. */
export const EVENT_RING = 2000;
const TICK_MS = 500;
/** Relève de la jauge Claude ; le client limite lui-même les appels en ligne à un par minute pour la machine. */
export const CLAUDE_USAGE_MS = 15_000;

export class Feed {
  private current: "live" | "demo";
  private readonly store = new Store();
  private readonly notices = new NotificationCenter();
  private readonly alerts: AlertManager;
  private ring: EventLine[] = [];
  private eventSeq = 0;
  private live: Source | null = null;
  private demo: Source | null = null;
  private sys: SysMonitor | null = null;
  private pricing: Pricing = DEFAULT_PRICING;
  private stopPricing: (() => void) | null = null;
  private usage: ClaudeUsageSource | null = null;
  private usageTimer: NodeJS.Timeout | null = null;
  private usageBusy = false;
  private claude: ClaudeUsageView | null = null;
  private stopped = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private changeTimer: NodeJS.Timeout | null = null;
  private changeCbs = new Set<() => void>();
  private bellCbs = new Set<() => void>();
  private readonly home: string;
  private readonly claudeDir: string | null;
  private readonly throttleMs: number;

  constructor(
    private opts: FeedOptions,
    private deps: FeedDeps = {},
  ) {
    this.current = opts.mode;
    this.store.mode = opts.mode;
    this.home = opts.home ?? copilotHome();
    this.claudeDir = opts.claude ? claudeRoot() : null;
    this.throttleMs = opts.throttleMs ?? 250;
    this.alerts = new AlertManager(
      this.store,
      new SettingsStore(null),
      {
        playEvent: (id) => {
          if (EVENT_BY_ID[id]?.severity === "critical")
            for (const cb of this.bellCbs) cb();
        },
      },
      {
        changed: () => this.changed(),
        toast: (text, sev, sessionId) =>
          this.notices.add(text, sev, sessionId, true),
        record: (text, sev, sessionId) =>
          this.notices.add(text, sev, sessionId),
        attention: () => {},
      },
    );
    this.notices.onChange(() => this.changed());
  }

  get mode(): "live" | "demo" {
    return this.current;
  }

  start(): void {
    this.stopped = false;
    this.live = this.createLive(this.sink("live"));
    this.demo = this.createDemo(this.sink("demo"));
    this.live.start();
    if (this.current === "demo") this.demo.start();
    this.tickTimer = setInterval(() => this.alerts.tick(), TICK_MS);
    if (this.opts.sys !== false) {
      this.sys = new SysMonitor();
      this.sys.start((m) => this.store.machine.onSys(m));
    }
    this.startPricing();
    this.startUsage();
  }

  /** Jauge Claude : un relevé tout de suite puis toutes les 15 s, seulement si les sessions Claude Code sont suivies. */
  private startUsage(): void {
    if (!this.claudeDir) return;
    this.usage ??= this.deps.createClaudeUsage
      ? this.deps.createClaudeUsage()
      : new ClaudeUsageClient({ claudeDir: this.claudeDir, claudeJson: join(homedir(), ".claude.json"), stateDir: neuralHome() });
    this.usageTimer = setInterval(() => this.tickUsage(), CLAUDE_USAGE_MS);
    this.tickUsage();
  }

  private tickUsage(): void {
    const usage = this.usage;
    if (!usage || this.usageBusy || this.stopped) return;
    this.usageBusy = true;
    usage.setOptions({
      online: this.opts.claudeOnline === true,
      override: this.opts.claudeMode ?? "auto",
      wanted: this.current === "live" && this.store.infos.some((i) => sourceOf(i.id) === "claude"),
    });
    usage
      .tick()
      .then((v) => {
        if (this.stopped) return;
        this.claude = v;
        this.changed();
      })
      .catch(() => {})
      .finally(() => (this.usageBusy = false));
  }

  private startPricing(): void {
    const { dir, claudeJson, intervalMs } = this.deps.pricing ?? {};
    const set = (p: Pricing) => {
      if (this.stopped) return;
      this.pricing = p;
      this.changed();
    };
    loadPricing(dir, claudeJson).then(set, () => {});
    this.stopPricing = watchPricing(set, dir, intervalMs, claudeJson);
  }

  stop(): void {
    this.stopped = true;
    this.stopPricing?.();
    this.stopPricing = null;
    if (this.usageTimer) clearInterval(this.usageTimer);
    this.usageTimer = null;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.tickTimer = this.changeTimer = null;
    this.sys?.stop();
    this.live?.stop();
    this.demo?.stop();
  }

  /** Change de source : tout repart de zéro, puis la démo démarre ou le live rejoue son historique. */
  setMode(m: "live" | "demo"): void {
    if (m === this.current) return;
    this.current = m;
    this.store.mode = m;
    this.store.reset();
    this.alerts.reset();
    this.ring = [];
    if (m === "demo") {
      this.live?.stop();
      this.demo?.start();
    } else {
      this.demo?.stop();
      this.live?.start();
      this.live?.resend?.();
    }
    this.changed();
  }

  snapshot(): FeedSnapshot {
    const ring = this.ring;
    return {
      mode: this.current,
      store: this.store,
      alerts: this.alerts.list(),
      waiting: this.alerts.waiting(),
      notices: [...this.notices.list],
      unacked: this.notices.pending.length,
      pricing: this.pricing,
      claudeMode: this.claude?.mode ?? "unknown",
      claude: this.claude,
      source: {
        home: this.home,
        retentionMin: this.opts.retentionMin,
        claudeRoot: this.claudeDir,
      },
      eventSeq: this.eventSeq,
      events(sessionId?: string, limit?: number) {
        const list = sessionId
          ? ring.filter((l) => l.sessionId === sessionId)
          : ring.slice();
        return limit != null ? list.slice(-limit) : list;
      },
    };
  }

  /** Appelé au plus une fois par fenêtre de `throttleMs`, après un changement. */
  onChange(cb: () => void): () => void {
    this.changeCbs.add(cb);
    return () => this.changeCbs.delete(cb);
  }

  /** Une alerte critique (permission, question) doit retentir. */
  onBell(cb: () => void): () => void {
    this.bellCbs.add(cb);
    return () => this.bellCbs.delete(cb);
  }

  ack(): void {
    this.alerts.ack();
    this.notices.ackAll();
  }

  private createLive(sink: WatcherSink): Source {
    if (this.deps.createLive) return this.deps.createLive(sink, this.claudeDir);
    const o = this.opts;
    const m = new SessionManager(
      sink,
      this.home,
      liveEstimator(o.aiEstimate),
      o.vscode ? vscodeUserDirs() : [],
      this.claudeDir,
    );
    m.setConfig({
      maxSessions: o.maxSessions,
      retentionMin: o.retentionMin,
      aiEstimate: o.aiEstimate,
      autoDiscover: true,
      pinned: [],
      hidden: [],
    });
    return m;
  }

  private createDemo(sink: WatcherSink): Source {
    return this.deps.createDemo
      ? this.deps.createDemo(sink)
      : new DemoEngine(sink);
  }

  /** Sink étiqueté : les émissions de la source inactive sont ignorées. */
  private sink(tag: "live" | "demo"): WatcherSink {
    return {
      events: (list) => {
        if (this.current === tag) this.ingest(list);
      },
      sessions: (list) => {
        if (this.current !== tag) return;
        const before = new Set(this.store.infos.map((i) => i.id));
        this.store.setInfos(list);
        const kept = new Set(list.map((i) => i.id));
        let removed = false;
        for (const id of before) {
          if (kept.has(id)) continue;
          this.ring = this.ring.filter((line) => line.sessionId !== id);
          removed = true;
        }
        if (removed) {
          this.store.machine.resetRuns();
          for (const line of this.ring)
            if (line.event) this.store.machine.onEvent(line.event);
        }
        this.alerts.onSessions(list);
        this.changed();
      },
      progress: (p) => {
        if (this.current !== tag) return;
        const s = this.store.sessions.get(p.sessionId);
        if (s) s.progress = p;
        this.alerts.onProgress(p);
        this.changed();
      },
      estimates: (list) => {
        if (this.current !== tag) return;
        this.store.setEstimates(list);
        this.alerts.onEstimates(list);
        this.changed();
      },
    };
  }

  private ingest(list: NeuralEvent[]) {
    const ordered = [...list].sort((a, b) => a.ts - b.ts);
    for (const e of ordered) {
      this.store.get(e.sessionId).apply(e);
      this.store.machine.onEvent(e);
      this.alerts.onEvent(e);
      const text = describeEvent(e);
      if (text) {
        this.ring.push({ ts: e.ts, sessionId: e.sessionId, text, event: e });
        this.eventSeq++;
      }
    }
    this.ring.sort((a, b) => a.ts - b.ts);
    if (this.ring.length > EVENT_RING)
      this.ring.splice(0, this.ring.length - EVENT_RING);
    this.changed();
  }

  private changed() {
    if (this.changeTimer) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      for (const cb of this.changeCbs) cb();
    }, this.throttleMs);
  }
}
