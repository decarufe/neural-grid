import type {
  Category,
  EstimateInfo,
  NeuralEvent,
  ProgressInfo,
  RunKind,
  SessionInfo,
  SysMetrics,
  TimeKind,
  TodoItem,
} from "../shared/types";
import { ActivityTracker, QUESTION_TOOLS } from "../shared/activity";
import { isCommandCall } from "../shared/command-kind";

export const PALETTE = [
  "#00f0ff",
  "#ff2bd6",
  "#ffb300",
  "#39ff88",
  "#8a7dff",
  "#ff5a3c",
  "#3cc8ff",
  "#e6ff3c",
];
export const CAT_COLOR: Record<Category, string> = {
  command: "#ffb300",
  edit: "#39ff88",
  read: "#3cc8ff",
  skill: "#ff2bd6",
  mcp: "#8a7dff",
  subagent: "#ff5a3c",
  web: "#00f0ff",
  system: "#9fb3c8",
};

export const BUCKET_MS = 10_000;
export const WINDOW_MS = 10 * 60_000;

export interface ToolStat {
  key: string;
  category: Category;
  group: string;
  count: number;
  fails: number;
  /** appels terminés (pour la durée moyenne) */
  done: number;
  totalMs: number;
  last: number;
  running: number;
  /** sous-outils / commandes / fichiers → nombre d'appels */
  subs: Map<string, number>;
}

export function subKey(e: {
  category: Category;
  label: string;
  files?: string[];
}): string[] {
  if (e.category === "edit" && e.files?.length)
    return e.files.map((f) =>
      f.replace(/\\/g, "/").split("/").slice(-2).join("/"),
    );
  const l = e.label.length > 48 ? e.label.slice(0, 47) + "…" : e.label;
  return [l];
}

export interface TokenBucket {
  t: number;
  input: number;
  output: number;
  cache: number;
  reasoning: number;
}

/** Tokens d'un modèle par tarif : `input` est l'entrée hors cache. */
export interface TokenBreakdown {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** Cumul des coûts d'une session : AIU (nano) et requêtes premium déclarés, tokens ventilés par modèle. */
export interface CostAcc {
  nano: number;
  premium: number;
  byModel: Map<string, TokenBreakdown>;
}

export function addUsage(
  acc: CostAcc,
  e: Extract<NeuralEvent, { kind: "usage" }>,
): void {
  acc.nano += e.nanoAiu;
  acc.premium += e.premium;
  const b = acc.byModel.get(e.model) ?? {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  };
  const w1h = Math.min(e.cacheWrite, e.cacheWrite1h ?? 0);
  b.input += Math.max(0, e.input - e.cacheRead - e.cacheWrite);
  b.output += e.output;
  b.cacheRead += e.cacheRead;
  b.cacheWrite5m += Math.max(0, e.cacheWrite - w1h);
  b.cacheWrite1h += w1h;
  acc.byModel.set(e.model, b);
}

/** Ligne des tokens et exécutions attribués à aucun skill (les totaux restent cohérents). */
export const NO_SKILL = "(aucun skill)";
/** Une commande shell plus longue compte comme exécution même sans compilation ni test détecté. */
export const LONG_SCRIPT_MS = 30_000;
/** Famille d'une exécution attribuée à un skill : compilation, tests (unitaires, UI, système) ou script long. */
export type ExecFamily = "build" | "test" | "script";

/**
 * Usage d'un skill dans une session : explicite (`/nom`), implicite (choisi par l'agent), lecture directe du SKILL.md ;
 * tokens et exécutions qui lui sont attribués.
 */
export interface SkillStat {
  name: string;
  user: number;
  agent: number;
  read: number;
  last: number;
  source?: string;
  /** tokens d'entrée + sortie attribués */
  tokens: number;
  cost: CostAcc;
  /** compilations, tests et scripts longs lancés sous ce skill */
  execCount: number;
  execMs: number;
  /** familles des exécutions comptées (libellé « tests », « compil. », « scripts » ou « exéc. » si mêlées) */
  execFamilies: Set<ExecFamily>;
  /** vrai dès qu'une part vient d'une fenêtre Copilot (attribution non exacte) */
  estimated: boolean;
  sessions: Set<string>;
}

/** Un sous-agent de la session : en cours (`end === null`) ou terminé. */
export interface SubagentRec {
  id: string;
  name: string;
  model: string;
  start: number;
  end: number | null;
  /** tokens d'entrée + sortie de ses réponses */
  tokens: number;
  /** appels d'outils lancés */
  calls: number;
  /** horodatage du dernier événement qui le concerne */
  last: number;
}

/** Au-delà, le plus ancien sous-agent terminé est oublié. */
export const MAX_SUBAGENTS = 200;

/** Une commande de la session (métadonnées seulement : libellé tronqué de l'événement, jamais le texte complet). */
export interface CommandRec {
  callId: string;
  label: string;
  since: number;
  /** null tant que la commande est en cours */
  end: number | null;
  success: boolean | null;
  agentId?: string;
}

/** Commandes terminées gardées par session (les plus anciennes terminées sortent) ; les en cours sont toutes gardées. */
export const COMMAND_DONE_MAX = 50;

/** Un intervalle de temps de la session (métadonnées seulement) ; `end` est null tant qu'il est ouvert. */
export interface TimeSpan {
  kind: TimeKind;
  start: number;
  end: number | null;
  label: string;
  agentId?: string;
  /** appel d'outil ou de commande qui l'a ouvert */
  callId?: string;
}

/** Intervalles terminés gardés par session (celui dont la fin est la plus ancienne sort) ; les ouverts sont tous gardés. */
export const SPAN_MAX = 1000;

export class SessionState {
  project = "";
  cwd = "";
  model = "";
  effort = "";
  version = "";
  colorIdx: number;
  info: SessionInfo | null = null;
  nanoUsage = 0;
  nanoCheckpoint = 0;
  premium = 0;
  premiumCheckpoint = 0;
  tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  contextUsed = 0;
  contextMax = 0;
  calls = 0;
  turns = 0;
  commands = 0;
  edits = 0;
  linesAdded = 0;
  linesRemoved = 0;
  filesModified = 0;
  files = new Map<string, number>();
  tools = new Map<string, ToolStat>();
  skills = new Map<string, SkillStat>();
  models = new Map<string, { nano: number; calls: number; tokens: number }>();
  cost: CostAcc = { nano: 0, premium: 0, byModel: new Map() };
  /** Courbe cumulée des crédits (t, nano) */
  credit: { t: number; v: number }[] = [];
  buckets: TokenBucket[] = [];
  progress: ProgressInfo | null = null;
  /** liste de todos de l'agent (dernier instantané reçu) */
  todos: TodoItem[] = [];
  lastTs = 0;
  firstTs = 0;
  agents = new Map<string, SubagentRec>();
  /** historique des commandes : en cours + au plus COMMAND_DONE_MAX terminées */
  commandLog: CommandRec[] = [];
  /** journal des intervalles de temps, dans l'ordre d'arrivée (pas trié par heure) */
  spans: TimeSpan[] = [];
  userMessages = 0;
  pendingCalls = new Map<
    string,
    {
      ts: number;
      key: string;
      /** commande : skill attribué, attribution estimée, compilation / test détecté */
      skill?: string;
      estimated?: boolean;
      run?: RunKind;
    }
  >();
  /** Fenêtre Copilot : skill chargé en dernier, jusqu'au prochain message de l'utilisateur ou la fin de tâche. */
  private window: string | null = null;
  /** commandes, outils et sous-agents en cours */
  readonly activity = new ActivityTracker();

  constructor(
    public id: string,
    colorIdx: number,
  ) {
    this.colorIdx = colorIdx;
  }

  get color() {
    return PALETTE[this.colorIdx % PALETTE.length];
  }
  get nano() {
    return Math.max(this.nanoUsage, this.nanoCheckpoint);
  }
  get credits() {
    return this.nano / 1e9;
  }
  get premiumTotal() {
    // usage.cost n'est pas un compteur fiable : le checkpoint fait foi lorsqu'il existe.
    return this.premiumCheckpoint > 0 ? this.premiumCheckpoint : this.premium;
  }
  get name() {
    return this.project || this.id.slice(0, 8);
  }

  private skillStat(name: string): SkillStat {
    let st = this.skills.get(name);
    if (!st) {
      st = {
        name,
        user: 0,
        agent: 0,
        read: 0,
        last: 0,
        tokens: 0,
        cost: { nano: 0, premium: 0, byModel: new Map() },
        execCount: 0,
        execMs: 0,
        execFamilies: new Set(),
        estimated: false,
        sessions: new Set([this.id]),
      };
      this.skills.set(name, st);
    }
    return st;
  }

  private skill(name: string, ts: number): SkillStat {
    const st = this.skillStat(name);
    st.last = Math.max(st.last, ts);
    return st;
  }

  /** Skill attribué : exact si Claude Code le fournit (`''` = hors skill), sinon la fenêtre Copilot (estimé). */
  private attribution(bySkill: string | undefined): {
    skill: string;
    estimated: boolean;
  } {
    if (bySkill !== undefined)
      return { skill: bySkill || NO_SKILL, estimated: false };
    return { skill: this.window ?? NO_SKILL, estimated: this.window !== null };
  }

  /** Ferme la commande ouverte `callId` ; au-delà de `COMMAND_DONE_MAX` terminées, la plus ancienne fin sort. */
  private endCommand(callId: string, ts: number, success: boolean) {
    const rec = this.commandLog.find((c) => c.callId === callId && c.end === null);
    if (!rec) return;
    rec.end = ts;
    rec.success = success;
    let done = 0;
    let oldest = -1;
    for (let i = 0; i < this.commandLog.length; i++) {
      const c = this.commandLog[i];
      if (c.end === null) continue;
      done++;
      if (oldest < 0 || c.end < this.commandLog[oldest].end!) oldest = i;
    }
    if (done > COMMAND_DONE_MAX) this.commandLog.splice(oldest, 1);
  }

  /** Au-delà de `SPAN_MAX` intervalles terminés, celui dont la fin est la plus ancienne sort (même s'il vient d'être inséré) ; les ouverts restent. */
  private trimSpans() {
    if (this.spans.length <= SPAN_MAX) return;
    let done = 0;
    let oldest = -1;
    for (let i = 0; i < this.spans.length; i++) {
      const c = this.spans[i];
      if (c.end === null) continue;
      done++;
      if (oldest < 0 || c.end < this.spans[oldest].end!) oldest = i;
    }
    if (done > SPAN_MAX) this.spans.splice(oldest, 1);
  }

  private pushSpan(sp: TimeSpan) {
    this.spans.push(sp);
    this.trimSpans();
  }

  /** Ferme l'intervalle ouvert `callId`. */
  private endSpan(callId: string, ts: number) {
    const sp = this.spans.find((c) => c.callId === callId && c.end === null);
    if (!sp) return;
    sp.end = ts;
    this.trimSpans();
  }

  /** Ajoute un intervalle `io` / `think` ; il prolonge le dernier de même type du même fil s'il commence exactement à sa fin. */
  private addTimeSpan(kind: "io" | "think", start: number, end: number, agentId: string | undefined) {
    for (let i = this.spans.length - 1; i >= 0; i--) {
      const c = this.spans[i];
      if (c.kind !== kind || c.agentId !== agentId) continue;
      if (c.end === start) {
        c.end = end;
        return;
      }
      break;
    }
    const sp: TimeSpan = { kind, start, end, label: "" };
    if (agentId) sp.agentId = agentId;
    this.pushSpan(sp);
  }

  /** Enregistrement d'un sous-agent, créé (nom `agent`) s'il est vu avant son démarrage ; `last` suit l'événement. */
  private agentRec(id: string, ts: number): SubagentRec {
    let r = this.agents.get(id);
    if (!r) {
      r = { id, name: "agent", model: "", start: ts, end: null, tokens: 0, calls: 0, last: ts };
      this.agents.set(id, r);
      if (this.agents.size > MAX_SUBAGENTS) this.dropOldestAgent(id);
    }
    r.last = Math.max(r.last, ts);
    return r;
  }

  /** Oublie le sous-agent terminé le plus ancien (à défaut, le plus ancien tout court), jamais `keep`. */
  private dropOldestAgent(keep: string) {
    let victim: SubagentRec | undefined;
    for (const r of this.agents.values()) {
      if (r.id === keep) continue;
      if (!victim) victim = r;
      else if (r.end !== null && victim.end === null) victim = r;
      else if ((r.end !== null) === (victim.end !== null) && (r.end ?? r.start) < (victim.end ?? victim.start)) victim = r;
    }
    if (victim) this.agents.delete(victim.id);
  }

  private bucket(ts: number): TokenBucket {
    const t = Math.floor(ts / BUCKET_MS) * BUCKET_MS;
    let b = this.buckets[this.buckets.length - 1];
    if (!b || b.t < t) {
      b = { t, input: 0, output: 0, cache: 0, reasoning: 0 };
      this.buckets.push(b);
      const cut = t - WINDOW_MS * 3;
      while (this.buckets.length && this.buckets[0].t < cut)
        this.buckets.shift();
    } else if (b.t > t) {
      // Événement en retard (rejeu des sous-agents après le fil principal) : rangé dans le seau de son heure, créé à
      // sa place s'il manque ; plus ancien que la fenêtre conservée → hors des seaux (les totaux le comptent déjà).
      if (t < b.t - WINDOW_MS * 3) return { t, input: 0, output: 0, cache: 0, reasoning: 0 };
      let i = this.buckets.length - 1;
      while (i >= 0 && this.buckets[i].t > t) i--;
      if (i >= 0 && this.buckets[i].t === t) return this.buckets[i];
      const fresh = { t, input: 0, output: 0, cache: 0, reasoning: 0 };
      this.buckets.splice(i + 1, 0, fresh);
      return fresh;
    }
    return b;
  }

  apply(e: NeuralEvent) {
    if (!this.firstTs) this.firstTs = e.ts;
    this.lastTs = Math.max(this.lastTs, e.ts);
    this.activity.onEvent(e);
    switch (e.kind) {
      case "session":
        if (e.cwd) this.cwd = e.cwd;
        if (e.project) this.project = e.project;
        this.version = e.version;
        break;
      case "model":
        this.model = e.model;
        this.effort = e.effort ?? "";
        break;
      case "user":
        this.userMessages++;
        this.window = null;
        break;
      case "done":
        this.window = null;
        break;
      case "span":
        this.addTimeSpan(e.activity, e.start, e.ts, e.agentId);
        break;
      case "turn":
        if (e.phase === "start") this.turns++;
        break;
      case "usage": {
        this.nanoUsage += e.nanoAiu;
        this.premium += e.premium;
        this.tokens.input += e.input;
        this.tokens.output += e.output;
        this.tokens.cacheRead += e.cacheRead;
        this.tokens.cacheWrite += e.cacheWrite;
        this.tokens.reasoning += e.reasoning;
        if (!e.agentId) {
          this.contextUsed = e.input;
          if (e.maxPrompt) this.contextMax = e.maxPrompt;
        } else {
          const r = this.agentRec(e.agentId, e.ts);
          r.tokens += e.input + e.output;
          if (!r.model) r.model = e.model;
        }
        if (!this.model) this.model = e.model;
        const m = this.models.get(e.model) ?? { nano: 0, calls: 0, tokens: 0 };
        m.nano += e.nanoAiu;
        m.calls++;
        m.tokens += e.input + e.output;
        this.models.set(e.model, m);
        addUsage(this.cost, e);
        const a = this.attribution(e.bySkill);
        const k = this.skillStat(a.skill);
        k.tokens += e.input + e.output;
        addUsage(k.cost, e);
        if (a.estimated) k.estimated = true;
        const b = this.bucket(e.ts);
        b.input += Math.max(0, e.input - e.cacheRead);
        b.cache += e.cacheRead;
        b.output += e.output;
        b.reasoning += e.reasoning;
        this.pushCredit(e.ts);
        if (e.durationMs > 0) this.addTimeSpan("io", e.ts - e.durationMs, e.ts, e.agentId);
        break;
      }
      case "checkpoint":
        this.nanoCheckpoint = Math.max(this.nanoCheckpoint, e.totalNanoAiu);
        this.premiumCheckpoint = Math.max(
          this.premiumCheckpoint,
          e.premiumRequests,
        );
        if (e.linesAdded || e.linesRemoved) {
          this.linesAdded = e.linesAdded;
          this.linesRemoved = e.linesRemoved;
        }
        if (e.filesModified) this.filesModified = e.filesModified;
        this.pushCredit(e.ts);
        break;
      case "tool": {
        if (e.phase === "start") {
          this.calls++;
          if (e.skill) this.skill(e.skill, e.ts).read++;
          if (e.category === "command") this.commands++;
          if (e.category === "edit") {
            this.edits++;
            for (const f of e.files ?? [])
              this.files.set(f, (this.files.get(f) ?? 0) + 1);
          }
        }
        const key = `${e.category}:${e.group}`;
        const st = this.tools.get(key) ?? {
          key,
          category: e.category,
          group: e.group,
          count: 0,
          fails: 0,
          done: 0,
          totalMs: 0,
          last: 0,
          running: 0,
          subs: new Map(),
        };
        if (e.phase === "start") {
          st.count++;
          st.running++;
          if (e.category === "command") {
            const a = this.attribution(e.bySkill);
            this.pendingCalls.set(e.callId, {
              ts: e.ts,
              key,
              skill: a.skill,
              estimated: a.estimated,
              run: e.run,
            });
          } else this.pendingCalls.set(e.callId, { ts: e.ts, key });
          for (const k of subKey(e)) {
            st.subs.set(k, (st.subs.get(k) ?? 0) + 1);
            if (st.subs.size > 60) st.subs.delete(st.subs.keys().next().value!);
          }
          if (e.agentId) this.agentRec(e.agentId, e.ts).calls++;
          // Un début rejoué (même callId, pas encore fermé) ne crée pas un doublon que la fin ne fermerait jamais
          if (isCommandCall(e) && !this.commandLog.some((c) => c.callId === e.callId && c.end === null)) {
            const rec: CommandRec = { callId: e.callId, label: e.label, since: e.ts, end: null, success: null };
            if (e.agentId) rec.agentId = e.agentId;
            this.commandLog.push(rec);
          }
          // Les outils de question sont de l'attente de l'utilisateur, pas du temps du système
          const question = QUESTION_TOOLS.test(e.tool) || e.tool === "AskUserQuestion";
          if (!question && !this.spans.some((c) => c.callId === e.callId && c.end === null)) {
            const sp: TimeSpan = isCommandCall(e)
              ? { kind: "command", start: e.ts, end: null, label: e.label, callId: e.callId }
              : { kind: "tool", start: e.ts, end: null, label: `${e.tool} ${e.label}`.trim(), callId: e.callId };
            if (e.agentId) sp.agentId = e.agentId;
            this.pushSpan(sp);
          }
        } else {
          this.endSpan(e.callId, e.ts);
          if (isCommandCall(e)) this.endCommand(e.callId, e.ts, e.success ?? true);
          const r = e.agentId ? this.agents.get(e.agentId) : undefined;
          if (r) r.last = Math.max(r.last, e.ts);
          if (e.success === false) st.fails++;
          const p = this.pendingCalls.get(e.callId);
          if (p) {
            this.pendingCalls.delete(e.callId);
            st.running = Math.max(0, st.running - 1);
            st.done++;
            const d = Math.max(0, e.ts - p.ts);
            st.totalMs += d;
            if (p.skill !== undefined && (p.run || d > LONG_SCRIPT_MS)) {
              const k = this.skillStat(p.skill);
              k.execCount++;
              k.execMs += d;
              k.execFamilies.add(p.run === "build" ? "build" : p.run ? "test" : "script");
              if (p.estimated) k.estimated = true;
            }
          }
        }
        st.last = e.ts;
        this.tools.set(key, st);
        break;
      }
      case "skill": {
        const st = this.skill(e.name, e.ts);
        if (e.trigger === "user") st.user++;
        else st.agent++;
        if (e.source && !st.source) st.source = e.source;
        this.window = e.name;
        break;
      }
      case "todos":
        this.todos = e.items;
        break;
      case "subagent": {
        if (!e.agentId) break;
        const r = this.agentRec(e.agentId, e.ts);
        r.name = e.name || r.name;
        if (e.phase === "start") {
          if (e.model) r.model = e.model;
          r.start = Math.min(r.start, e.ts);
          r.end = null;
        } else r.end = e.ts;
        break;
      }
    }
  }

  private pushCredit(ts: number) {
    const v = this.nano;
    const last = this.credit[this.credit.length - 1];
    if (last && ts - last.t < 1000) last.v = v;
    else this.credit.push({ t: ts, v });
    if (this.credit.length > 4000)
      this.credit.splice(0, this.credit.length - 4000);
  }

  /** Taux de crédits récent (nano / ms) sur les 5 dernières minutes. */
  rate(now: number): number {
    const pts = this.credit;
    if (pts.length < 2) return 0;
    const from = now - 5 * 60_000;
    let a = pts.find((p) => p.t >= from) ?? pts[0];
    const b = pts[pts.length - 1];
    if (b.t - a.t < 10_000) a = pts[0];
    const dt = Math.max(1, Math.max(b.t, now - 1) - a.t);
    return (b.v - a.v) / dt;
  }

  fileCount() {
    return Math.max(this.filesModified, this.files.size);
  }
}

// ---------- ordinateur local : charge CPU/RAM + durées de compilation et de tests ----------

export const MACHINE_COLOR = "#5ef0c8";
export const RUN_KINDS: RunKind[] = ["build", "unit", "ui", "system"];
export const RUN_META: Record<RunKind, { title: string; color: string }> = {
  build: { title: "COMPILATION", color: "#ffb300" },
  unit: { title: "TESTS UNITAIRES", color: "#3cc8ff" },
  ui: { title: "TESTS UI", color: "#ff2bd6" },
  system: { title: "TESTS SYSTÈME", color: "#8a7dff" },
};
/** Au-delà, un appel sans fin connue (session plantée, rejeu tronqué) n'est plus considéré « en cours ». */
export const RUN_STALE_MS = 30 * 60_000;
const MAX_SAMPLES = 900;
const MAX_RECENT = 30;

export interface RunStat {
  kind: RunKind;
  /** lancements */
  count: number;
  fails: number;
  /** exécutions terminées dont la durée est connue */
  done: number;
  totalMs: number;
  lastMs: number;
  maxMs: number;
  /** horodatage du dernier lancement */
  last: number;
  /** dernières durées (ms), de la plus ancienne à la plus récente (ordre de fin) */
  recent: number[];
  /** mêmes durées avec leur horodatage de fin : un rejeu session par session arrive dans le désordre */
  recentAt: { ts: number; ms: number }[];
}

function newRunStat(kind: RunKind): RunStat {
  return {
    kind,
    count: 0,
    fails: 0,
    done: 0,
    totalMs: 0,
    lastMs: 0,
    maxMs: 0,
    last: 0,
    recent: [],
    recentAt: [],
  };
}

export class Machine {
  samples: SysMetrics[] = [];
  runs: Record<RunKind, RunStat> = {
    build: newRunStat("build"),
    unit: newRunStat("unit"),
    ui: newRunStat("ui"),
    system: newRunStat("system"),
  };
  private pending = new Map<string, { ts: number; kind: RunKind }>();
  private seenStarts = new Set<string>();
  private seenEnds = new Set<string>();

  /** Remet à zéro les exécutions (changement de source d'événements) ; la charge CPU/RAM, elle, ne dépend pas de la source. */
  resetRuns() {
    for (const k of RUN_KINDS) this.runs[k] = newRunStat(k);
    this.pending.clear();
    this.seenStarts.clear();
    this.seenEnds.clear();
  }

  reset() {
    this.samples = [];
    this.resetRuns();
  }

  get latest(): SysMetrics | null {
    return this.samples[this.samples.length - 1] ?? null;
  }

  onSys(m: SysMetrics) {
    this.samples.push(m);
    if (this.samples.length > MAX_SAMPLES)
      this.samples.splice(0, this.samples.length - MAX_SAMPLES);
  }

  /** Moyenne et pic de CPU sur les `windowMs` derniers millisecondes. */
  cpuStats(windowMs: number): { avg: number; peak: number } {
    const last = this.latest;
    if (!last) return { avg: 0, peak: 0 };
    let sum = 0;
    let n = 0;
    let peak = 0;
    for (
      let i = this.samples.length - 1;
      i >= 0 && last.ts - this.samples[i].ts <= windowMs;
      i--
    ) {
      const c = this.samples[i].cpu;
      sum += c;
      n++;
      if (c > peak) peak = c;
    }
    return { avg: n ? sum / n : 0, peak };
  }

  /** Exécutions en cours (hors appels périmés). */
  running(kind: RunKind, now = Date.now()): number {
    let n = 0;
    for (const p of this.pending.values())
      if (p.kind === kind && now - p.ts < RUN_STALE_MS) n++;
    return n;
  }

  onEvent(e: NeuralEvent) {
    if (e.kind !== "tool" || !e.run) return;
    const st = this.runs[e.run];
    if (e.phase === "start") {
      if (this.seenStarts.has(e.callId)) return;
      this.seenStarts.add(e.callId);
      st.count++;
      st.last = Math.max(st.last, e.ts);
      this.pending.set(e.callId, { ts: e.ts, kind: e.run });
      if (this.pending.size > 200)
        this.pending.delete(this.pending.keys().next().value!);
      return;
    }
    if (this.seenEnds.has(e.callId)) return;
    this.seenEnds.add(e.callId);
    const p = this.pending.get(e.callId);
    if (!p) return;
    this.pending.delete(e.callId);
    const ms = Math.max(0, e.ts - p.ts);
    st.done++;
    st.totalMs += ms;
    st.maxMs = Math.max(st.maxMs, ms);
    if (e.success === false) st.fails++;
    // Insertion par horodatage de fin : « dernière durée » reste la plus récente même si le rejeu arrive dans le désordre
    let i = st.recentAt.length;
    while (i > 0 && st.recentAt[i - 1].ts > e.ts) i--;
    st.recentAt.splice(i, 0, { ts: e.ts, ms });
    if (st.recentAt.length > MAX_RECENT) st.recentAt.shift();
    st.recent = st.recentAt.map((x) => x.ms);
    st.lastMs = st.recent[st.recent.length - 1];
  }
}

export class Store {
  sessions = new Map<string, SessionState>();
  infos: SessionInfo[] = [];
  mode: "live" | "demo" = "live";
  readonly machine = new Machine();
  /** estimation globale des sessions longues (autopilot / goal), par session */
  estimates = new Map<string, EstimateInfo>();
  private nextColor = 0;

  setEstimates(list: EstimateInfo[]) {
    this.estimates = new Map(list.map((e) => [e.sessionId, e]));
  }

  reset() {
    this.estimates.clear();
    this.sessions.clear();
    this.infos = [];
    this.nextColor = 0;
    this.machine.resetRuns();
  }

  get(id: string): SessionState {
    let s = this.sessions.get(id);
    if (!s) {
      s = new SessionState(id, this.nextColor++);
      this.sessions.set(id, s);
    }
    return s;
  }

  setInfos(list: SessionInfo[]) {
    this.infos = list;
    const ids = new Set(list.map((i) => i.id));
    for (const i of list) {
      const s = this.get(i.id);
      s.info = i;
      if (!s.project && i.project) s.project = i.project;
      if (!s.cwd && i.cwd) s.cwd = i.cwd;
    }
    for (const id of [...this.sessions.keys()])
      if (!ids.has(id)) this.sessions.delete(id);
  }

  list(): SessionState[] {
    return [...this.sessions.values()].filter((s) => s.info);
  }
}
