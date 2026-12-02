import type {
  EstimateInfo,
  NeuralEvent,
  ProgressInfo,
  SessionInfo,
} from "../shared/types";
import type { Store } from "./state";
import {
  EVENT_BY_ID,
  type EventId,
  type SettingsStore,
  type Severity,
} from "./settings";
import { QUESTION_TOOLS } from "../shared/activity";

export { QUESTION_TOOLS };

/** Un événement plus vieux que ça est de l'historique rejoué : il ne déclenche ni son ni notification. */
const LIVE_MS = 20_000;
/** Une attente ouverte depuis plus longtemps est considérée comme abandonnée. */
const STALE_WAIT_MS = 6 * 3_600_000;
const QUESTION_GRACE_MS = 500;
const CONTEXT_HIGH = 0.85;
const CONTEXT_OK = 0.75;
const FAILURE_THROTTLE_MS = 10_000;
const TEST_ALERT_MS = 9_000;

export type WaitReason = "permission" | "question";

/** Alerte « une session attend une réponse », telle que l'interface l'affiche. */
export interface AlertView {
  key: string;
  sessionId: string;
  reason: WaitReason;
  /** depuis quand la session attend */
  since: number;
  /** l'utilisateur a acquitté : plus de son répété ni de plein écran, mais la session reste marquée */
  acked: boolean;
}

export interface AlertSink {
  /** la liste des alertes a changé */
  changed(alerts: AlertView[]): void;
  /** notification brève ; cliquable (focalise la session) si `sessionId` est fourni */
  toast(text: string, severity: Severity, sessionId?: string): void;
  /** inscrit un événement dans la liste des notifications, sans popup (alertes critiques, notifications brèves désactivées) */
  record?(text: string, severity: Severity, sessionId?: string): void;
  /** notification du bureau, pour les événements qui comptent quand la fenêtre n'a pas le focus */
  notify?(title: string, body: string): void;
  /** demande à la fenêtre de clignoter dans la barre des tâches (true) ou d'arrêter (false) */
  attention(on: boolean): void;
}

export interface SoundPlayer {
  playEvent(id: EventId): void;
}

interface Wait {
  sessionId: string;
  reason: WaitReason;
  ts: number;
  /** alerte de test : n'exige pas de session réelle et expire seule */
  expires?: number;
}
interface Active extends AlertView {
  lastSound: number;
}

/**
 * Surveille ce qui mérite l'attention de l'utilisateur et déclenche sons, notifications et alertes :
 * attente d'une permission ou d'une réponse (critique, répétée jusqu'à acquittement), session en attente, contexte
 * saturé, échec, tâche terminée, objectif atteint, nouvelle session.
 */
export class AlertManager {
  private waits = new Map<string, Wait>();
  private active = new Map<string, Active>();
  private known = new Set<string>();
  private knownReady = false;
  private progressState = new Map<string, ProgressInfo["state"]>();
  private estimateDone = new Set<string>();
  private estimateReady = false;
  private ctxHigh = new Set<string>();
  private lastFailure = 0;
  private lastSignature = "";
  private lastAttention = false;

  constructor(
    private store: Store,
    private settings: SettingsStore,
    private sound: SoundPlayer,
    private sink: AlertSink,
    private clock: () => number = Date.now,
  ) {}

  /** Repart de zéro (changement de source : live ↔ démo). */
  reset() {
    this.waits.clear();
    this.active.clear();
    this.known.clear();
    this.knownReady = false;
    this.progressState.clear();
    this.estimateDone.clear();
    this.estimateReady = false;
    this.ctxHigh.clear();
    this.emit();
  }

  private name(id: string): string {
    return this.store.sessions.get(id)?.name ?? id.slice(0, 8);
  }

  private live(ts: number): boolean {
    return this.clock() - ts < LIVE_MS;
  }

  private dormant(id: string): boolean {
    return !!this.store.sessions.get(id)?.info?.dormant;
  }

  private hasWait(sessionId: string): boolean {
    for (const w of this.waits.values())
      if (w.sessionId === sessionId) return true;
    return false;
  }

  // ---------- flux d'événements ----------

  onEvent(e: NeuralEvent) {
    switch (e.kind) {
      case "wait":
        if (e.phase === "start")
          this.waits.set(e.requestId, {
            sessionId: e.sessionId,
            reason: e.reason,
            ts: e.ts,
          });
        else this.waits.delete(e.requestId);
        break;
      case "tool":
        if (QUESTION_TOOLS.test(e.tool)) {
          if (e.phase === "start")
            this.waits.set("q:" + e.callId, {
              sessionId: e.sessionId,
              reason: "question",
              ts: e.ts,
            });
          else this.waits.delete("q:" + e.callId);
        } else if (
          e.phase === "end" &&
          e.success === false &&
          this.live(e.ts)
        ) {
          const now = this.clock();
          if (now - this.lastFailure >= FAILURE_THROTTLE_MS) {
            this.lastFailure = now;
            this.fire("failure", e.sessionId);
          }
        }
        break;
      case "user":
        // L'utilisateur vient de parler : les questions en attente de cette session sont résolues
        for (const [k, w] of this.waits)
          if (w.sessionId === e.sessionId && w.reason === "question")
            this.waits.delete(k);
        break;
      case "done":
        if (this.live(e.ts))
          this.fire(e.success ? "complete" : "failure", e.sessionId);
        break;
    }
  }

  /** Une commande, un outil ou un sous-agent tourne encore : la session travaille, elle n'attend pas. */
  private busy(id: string): boolean {
    return !!this.store.sessions.get(id)?.activity.busy(this.clock());
  }

  /**
   * Progression : une session qui passe de « en cours » à « en attente » attend le prochain message — sauf si elle
   * exécute encore une commande ou attend un sous-agent (l'état reste alors « en cours » jusqu'à la vraie fin).
   */
  onProgress(p: ProgressInfo) {
    const prev = this.progressState.get(p.sessionId);
    const state =
      p.state === "waiting" && this.busy(p.sessionId) ? "working" : p.state;
    this.progressState.set(p.sessionId, state);
    if (
      prev === "working" &&
      state === "waiting" &&
      !this.hasWait(p.sessionId) &&
      !this.dormant(p.sessionId)
    )
      this.fire("idle", p.sessionId);
  }

  onSessions(list: SessionInfo[]) {
    const ids = new Set(list.map((s) => s.id));
    for (const [key, wait] of this.waits)
      if (!ids.has(wait.sessionId)) this.waits.delete(key);
    for (const [key, active] of this.active)
      if (!ids.has(active.sessionId)) this.active.delete(key);
    for (const id of [...this.progressState.keys()])
      if (!ids.has(id)) this.progressState.delete(id);
    for (const id of [...this.estimateDone])
      if (!ids.has(id)) this.estimateDone.delete(id);
    for (const id of [...this.ctxHigh])
      if (!ids.has(id)) this.ctxHigh.delete(id);
    for (const s of list) {
      if (this.known.has(s.id)) continue;
      this.known.add(s.id);
      if (this.knownReady && !s.dormant) this.fire("session", s.id);
    }
    for (const id of [...this.known]) if (!ids.has(id)) this.known.delete(id);
    this.knownReady = true;
    this.emit();
  }

  onEstimates(list: EstimateInfo[]) {
    const now = new Set<string>();
    for (const e of list) {
      if (e.state !== "done") {
        this.estimateDone.delete(e.sessionId);
        continue;
      }
      now.add(e.sessionId);
      if (!this.estimateDone.has(e.sessionId)) {
        this.estimateDone.add(e.sessionId);
        if (this.estimateReady) this.fire("mission", e.sessionId);
      }
    }
    this.estimateReady = true;
  }

  // ---------- alertes ----------

  /** À appeler régulièrement (≈ 2 fois par seconde). */
  tick() {
    const now = this.clock();
    const grace = this.settings.value.alert.graceSec * 1000;
    for (const [key, w] of this.waits) {
      if (w.expires && now > w.expires) {
        this.waits.delete(key);
        continue;
      }
      const stale = now - w.ts > STALE_WAIT_MS;
      const known = !!this.store.sessions.get(w.sessionId)?.info;
      if (stale || (!w.expires && (!known || this.dormant(w.sessionId))))
        continue;
      const need = w.reason === "permission" ? grace : QUESTION_GRACE_MS;
      if (now - w.ts < need) continue;
      const a = this.active.get(key);
      if (!a) {
        this.active.set(key, {
          key,
          sessionId: w.sessionId,
          reason: w.reason,
          since: w.ts,
          acked: false,
          lastSound: now,
        });
        this.fire(w.reason, w.sessionId);
        this.sink.record?.(
          `${this.name(w.sessionId)} · ${w.reason === "permission" ? "attend une permission" : "pose une question"}`,
          "critical",
          w.sessionId,
        );
        if (this.settings.value.alert.desktop) {
          this.sink.notify?.(
            "Réponse attendue",
            `${this.name(w.sessionId)} ${w.reason === "permission" ? "attend une permission" : "pose une question"}`,
          );
        }
      } else if (
        !a.acked &&
        EVENT_BY_ID[w.reason].repeat &&
        now - a.lastSound >= this.settings.value.alert.repeatSec * 1000
      ) {
        a.lastSound = now;
        this.sound.playEvent(w.reason);
      }
    }
    // Une attente résolue (ou une session devenue dormante) ferme son alerte
    for (const key of [...this.active.keys()]) {
      const w = this.waits.get(key);
      if (!w || (!w.expires && this.dormant(w.sessionId)))
        this.active.delete(key);
    }
    this.checkContext(now);
    this.emit();
  }

  private checkContext(_now: number) {
    for (const s of this.store.list()) {
      if (s.info?.dormant || !s.contextMax) continue;
      const r = s.contextUsed / s.contextMax;
      if (r >= CONTEXT_HIGH && !this.ctxHigh.has(s.id)) {
        this.ctxHigh.add(s.id);
        this.fire("context", s.id);
      } else if (r < CONTEXT_OK) this.ctxHigh.delete(s.id);
    }
  }

  /** Acquitte les alertes en cours : le son répété s'arrête ; les sessions restent marquées tant qu'elles attendent. */
  ack() {
    for (const a of this.active.values()) a.acked = true;
    this.emit();
  }

  /** Alerte de test (réglages) : simule une attente de 9 secondes. */
  test(reason: WaitReason = "permission") {
    const now = this.clock();
    const first = this.store.list()[0]?.id ?? "__test__";
    this.waits.set("test:" + reason, {
      sessionId: first,
      reason,
      ts: now - this.settings.value.alert.graceSec * 1000,
      expires: now + TEST_ALERT_MS,
    });
    this.tick();
  }

  /** Sessions en attente (acquittées ou non), pour marquer leurs onglets et leurs neurones. */
  waiting(): Map<string, WaitReason> {
    const m = new Map<string, WaitReason>();
    for (const a of this.active.values())
      if (!m.has(a.sessionId) || a.reason === "permission")
        m.set(a.sessionId, a.reason);
    return m;
  }

  list(): AlertView[] {
    return [...this.active.values()]
      .map(({ lastSound: _l, ...v }) => v)
      .sort((a, b) => a.since - b.since);
  }

  private fire(id: EventId, sessionId: string) {
    const cfg = this.settings.value.sounds[id];
    if (!cfg?.enabled) return;
    this.sound.playEvent(id);
    const def = EVENT_BY_ID[id];
    if (id === "session" && this.settings.value.alert.desktop)
      this.sink.notify?.("Nouvelle session Copilot", this.name(sessionId));
    if (def.severity !== "critical") {
      const text =
        id === "session"
          ? `Nouvelle session · ${this.name(sessionId)}`
          : `${this.name(sessionId)} · ${def.label}`;
      if (this.settings.value.alert.toasts)
        this.sink.toast(text, def.severity, sessionId);
      else this.sink.record?.(text, def.severity, sessionId);
    }
  }

  private emit() {
    const list = this.list();
    const sig = JSON.stringify(list);
    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.sink.changed(list);
    }
    const attention =
      list.some((a) => !a.acked) && this.settings.value.alert.flashWindow;
    if (attention !== this.lastAttention) {
      this.lastAttention = attention;
      this.sink.attention(attention);
    }
  }
}
