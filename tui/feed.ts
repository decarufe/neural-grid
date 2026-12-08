// Pipeline de données sans interface : sources (sessions Copilot et Claude Code, ou démo) → Store, alertes, notifications et journal.
// Reprend le câblage de electron/main.ts (sources étiquetées) et de src/main.ts (ingestion), sans DOM ni Electron.
import { homedir } from "node:os";
import { join } from "node:path";
import {
  sourceOf,
  type AppConfig,
  type CandidatesResult,
  type ClaudeUsageView,
  type CommandDetail,
  type NeuralEvent,
  type StopReport,
  type StopTarget,
} from "../shared/types";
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
import { defaultSettings, EVENT_BY_ID, SettingsStore, type Settings } from "../src/settings";
import { NotificationCenter, type Notice } from "../src/notifications";
import { describeEvent, type EventText } from "../src/event-text";
import { LOG_KINDS, logKind, type LogKind } from "../src/log-filter";
import type { ClaudeMode } from "../src/cost";
import { DEFAULT_PRICING, type Pricing } from "../shared/pricing";
import { loadPricing, neuralHome, watchPricing } from "../electron/pricing";
import { ClaudeUsageClient } from "../electron/claudeUsage";
import { CONFIG_FILE, watchConfig, writeConfig } from "../electron/config";
import { applyOverrides, type Override, type OverridePath } from "./args";
import { ProcessControl, systemDeps, type AgentSession, type ProcessDeps } from "../electron/processControl";

export interface FeedOptions {
  mode: "live" | "demo";
  /** dossier de Copilot CLI ; défaut : copilotHome() */
  home?: string;
  vscode: boolean;
  aiEstimate: boolean;
  /** réglages lus dans config.json au démarrage ; défaut : defaultSettings() */
  settings?: Settings;
  /** options de la ligne de commande : prioritaires sur les réglages pour l'exécution, jamais écrites */
  overrides?: Override[];
  /** délai minimal entre deux notifications onChange ; défaut 250 ms */
  throttleMs?: number;
  /** mesure CPU/RAM ; défaut true */
  sys?: boolean;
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
  /** réglages effectifs (suivi des sessions, rétention, Claude Code) : appliqués à chaud */
  setConfig?(c: AppConfig): void;
  /** texte complet et sortie d'une commande, lus à la demande pour l'affichage seulement (la démo n'en a pas) */
  commandDetail?(sessionId: string, callId: string, opts: { maxLines: number; enabled: boolean }): Promise<CommandDetail>;
  /** ce que l'arrêt des processus doit savoir d'une session (métadonnées) ; null si inconnue */
  agentSession?(sessionId: string): AgentSession | null;
  /** texte d'une commande pour la correspondance avec ses processus ; lu seulement si `enabled` (`commands.details`) */
  commandText?(sessionId: string, callId: string, enabled: boolean): Promise<string | null>;
}

export interface FeedDeps {
  /** `claudeDir` : racine de Claude Code ; le réglage `claude.enabled` se règle ensuite par `setConfig` */
  createLive?: (sink: WatcherSink, claudeDir: string | null) => Source;
  createDemo?: (sink: WatcherSink) => Source;
  /** client d'utilisation Claude (défaut : ClaudeUsageClient sur claudeRoot(), ~/.claude.json et neuralHome()) */
  createClaudeUsage?: () => ClaudeUsageSource;
  /** emplacement des tarifs (défauts : neuralHome() et ~/.claude.json) ; les tests y passent un dossier temporaire */
  pricing?: { dir?: string; claudeJson?: string; intervalMs?: number };
  /** emplacement de config.json (défaut : neuralHome()) et période de surveillance ; les tests y passent un dossier temporaire */
  config?: { dir?: string; intervalMs?: number };
  /** dépendances de l'arrêt des processus (relevé, kill…) : les tests les remplacent toutes, jamais de vrai relevé ni arrêt */
  processDeps?: Partial<ProcessDeps>;
}

export interface EventLine {
  ts: number;
  sessionId: string;
  text: EventText;
  event?: NeuralEvent;
  /** type de journal (filtre de la touche f) ; null ou absent : toujours affichée */
  kind?: LogKind | null;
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
  /** réglages effectifs : ceux du fichier, remplacés par les options de la ligne de commande */
  settings: Settings;
  /** réglages imposés par une option pour cette exécution : chemin → option telle que tapée */
  forced: Partial<Record<OverridePath, string>>;
  /** chemin complet de config.json */
  configFile: string;
  /** d'où viennent les sessions (affiché quand la liste est vide) */
  source: { home: string; retentionMin: number; claudeRoot: string | null };
  /**
   * lignes visibles (selon `display.logShow`) ajoutées au journal depuis le démarrage : non borné par EVENT_RING,
   * monotone tant que le filtre ne change pas
   */
  eventSeq: number;
  /** lignes du journal visibles selon `display.logShow`, les plus récentes à la fin ; `limit` s'applique après le filtre */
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
  /** lignes ajoutées depuis le démarrage, par type de journal (`other` : sans type) */
  private seqByKind: Record<LogKind | "other", number> = {
    other: 0,
    ...(Object.fromEntries(LOG_KINDS.map((k) => [k, 0])) as Record<LogKind, number>),
  };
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
  private readonly claudeDir: string;
  /** réglages du fichier (partagés avec l'AlertManager) ; les options de la ligne de commande s'y superposent */
  readonly settings: SettingsStore;
  private effective: Settings;
  private appConfigJson = "";
  private stopSettings: (() => void) | null = null;
  private stopConfig: (() => void) | null = null;
  private usageOn = false;
  private readonly throttleMs: number;
  private processControl: ProcessControl | null = null;

  constructor(
    private opts: FeedOptions,
    private deps: FeedDeps = {},
  ) {
    this.current = opts.mode;
    this.store.mode = opts.mode;
    this.home = opts.home ?? copilotHome();
    this.claudeDir = claudeRoot();
    this.throttleMs = opts.throttleMs ?? 250;
    const dir = deps.config?.dir;
    this.settings = new SettingsStore(opts.settings ?? defaultSettings(), (ops) => writeConfig(ops, dir));
    this.effective = this.computeEffective();
    this.alerts = new AlertManager(
      this.store,
      this.settings,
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
    this.effective = this.computeEffective();
    this.appConfigJson = "";
    this.pushConfig();
    this.stopSettings = this.settings.onChange(() => this.applySettings());
    const { dir, intervalMs } = this.deps.config ?? {};
    this.stopConfig = watchConfig((r) => this.settings.replace(r.settings), dir, intervalMs);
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

  private computeEffective(): Settings {
    return applyOverrides(this.settings.value, this.opts.overrides ?? []);
  }

  /** Réglages que le processus de surveillance doit connaître, d'après les réglages effectifs. */
  private appConfig(): AppConfig {
    const e = this.effective;
    return {
      maxSessions: e.sessions.maxSessions,
      retentionMin: e.sessions.retentionMin,
      aiEstimate: this.opts.aiEstimate,
      autoDiscover: e.sessions.autoDiscover,
      pinned: e.sessions.pinned,
      hidden: e.sessions.hidden,
      claude: { enabled: e.claude.enabled, mode: e.claude.mode, online: e.claude.online },
    };
  }

  /** Envoie la configuration à la source live seulement si son contenu a changé. */
  private pushConfig(): void {
    const cfg = this.appConfig();
    const json = JSON.stringify(cfg);
    if (json === this.appConfigJson) return;
    this.appConfigJson = json;
    this.live?.setConfig?.(cfg);
  }

  /** Un réglage a changé (écriture locale ou relecture du fichier) : tout ce qui en dépend suit à chaud. */
  private applySettings(): void {
    if (this.stopped) return;
    this.effective = this.computeEffective();
    this.pushConfig();
    this.syncUsage();
    this.changed();
  }

  /** Jauge Claude : un relevé tout de suite puis toutes les 15 s, tant que `claude.enabled` est vrai. */
  private startUsage(): void {
    this.usageTimer = setInterval(() => this.tickUsage(), CLAUDE_USAGE_MS);
    this.syncUsage();
  }

  /** Active ou désactive le client d'utilisation selon `claude.enabled`, et lui transmet les options courantes. */
  private syncUsage(): void {
    if (!this.effective.claude.enabled) {
      this.usageOn = false;
      this.claude = null;
      return;
    }
    this.usage ??= this.deps.createClaudeUsage
      ? this.deps.createClaudeUsage()
      : new ClaudeUsageClient({ claudeDir: this.claudeDir, claudeJson: join(homedir(), ".claude.json"), stateDir: neuralHome() });
    if (this.usageOn) this.pushUsageOptions();
    else {
      this.usageOn = true;
      this.tickUsage();
    }
  }

  private pushUsageOptions(): void {
    this.usage?.setOptions({
      online: this.effective.claude.online,
      override: this.effective.claude.mode,
      wanted: this.current === "live" && this.store.infos.some((i) => sourceOf(i.id) === "claude"),
    });
  }

  private tickUsage(): void {
    const usage = this.usage;
    if (!usage || !this.usageOn || this.usageBusy || this.stopped) return;
    this.usageBusy = true;
    this.pushUsageOptions();
    usage
      .tick()
      .then((v) => {
        if (this.stopped || !this.usageOn) return;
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
    this.stopSettings?.();
    this.stopConfig?.();
    this.stopSettings = this.stopConfig = null;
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

  /** Modifie les réglages du fichier (jamais les valeurs imposées par les options) ; seules les clés modifiées sont écrites. */
  updateSettings(mutate: (s: Settings) => void): void {
    this.settings.update(mutate);
  }

  snapshot(): FeedSnapshot {
    const e = this.effective;
    const show = e.display.logShow;
    const ring = this.ring.filter((l) => l.kind == null || show[l.kind]);
    const seq = this.seqByKind;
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
      settings: e,
      forced: Object.fromEntries((this.opts.overrides ?? []).map((o) => [o.path, o.flag])),
      configFile: join(this.deps.config?.dir ?? neuralHome(), CONFIG_FILE),
      source: {
        home: this.home,
        retentionMin: e.sessions.retentionMin,
        claudeRoot: e.claude.enabled ? this.claudeDir : null,
      },
      eventSeq: LOG_KINDS.reduce((n, k) => n + (show[k] ? seq[k] : 0), seq.other),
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

  /**
   * Texte complet et sortie d'une commande de la session, relus à chaque appel et rendus à l'appelant seul : ils ne
   * sont ni gardés, ni mis dans le store, le journal ou une notification. Les réglages `commands` effectifs s'appliquent.
   * Source sans la méthode (démo) ou en échec → `introuvable` (l'erreur n'est pas journalisée : elle pourrait citer du contenu).
   */
  async commandDetail(sessionId: string, callId: string): Promise<CommandDetail> {
    const source = this.current === "demo" ? this.demo : this.live;
    if (!source?.commandDetail) return { unavailable: "introuvable" };
    const { maxLines, details } = this.effective.commands;
    try {
      return await source.commandDetail(sessionId, callId, { maxLines, enabled: details });
    } catch {
      return { unavailable: "introuvable" };
    }
  }

  /**
   * Processus candidats à l'arrêt, relevés à la demande (source live seulement ; la démo n'a pas de processus).
   * Chaque candidat porte un jeton à usage unique ; `commands.stop` et `commands.details` effectifs s'appliquent.
   */
  async processCandidates(sessionId: string, target: StopTarget, all = false): Promise<CandidatesResult> {
    if (this.current === "demo") return { ok: false, reason: "non pris en charge" };
    try {
      return await this.processes().candidates(sessionId, target, all);
    } catch {
      // rien n'est journalisé : l'erreur pourrait citer une ligne de commande
      return { ok: false, reason: "agent introuvable ou non vérifiable" };
    }
  }

  /** Arrête les processus des jetons confirmés ; rien en démo. */
  async stopProcesses(tokens: string[]): Promise<StopReport> {
    if (this.current === "demo") return { stopped: 0, changed: true, failures: [] };
    try {
      return await this.processes().stop(tokens);
    } catch {
      return { stopped: 0, changed: true, failures: [] };
    }
  }

  private processes(): ProcessControl {
    this.processControl ??= new ProcessControl({
      ...systemDeps(),
      session: (id) => this.live?.agentSession?.(id) ?? null,
      commandText: async (sessionId, callId) =>
        (await this.live?.commandText?.(sessionId, callId, this.effective.commands.details)) ?? null,
      claudeDir: this.claudeDir,
      stopEnabled: () => this.effective.commands.stop,
      ...this.deps.processDeps,
    });
    return this.processControl;
  }

  ack(): void {
    this.alerts.ack();
    this.notices.ackAll();
  }

  private createLive(sink: WatcherSink): Source {
    if (this.deps.createLive) return this.deps.createLive(sink, this.claudeDir);
    const o = this.opts;
    return new SessionManager(
      sink,
      this.home,
      liveEstimator(o.aiEstimate),
      o.vscode ? vscodeUserDirs() : [],
      this.claudeDir,
    );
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
        const kind = logKind(e);
        this.ring.push({ ts: e.ts, sessionId: e.sessionId, text, event: e, kind });
        this.seqByKind[kind ?? "other"]++;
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
