import { promises as fs } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { homedir } from "node:os";
import type {
  AppConfig,
  AvailableSession,
  CommandDetail,
  CommandRef,
  EstimateInfo,
  NeuralEvent,
  ProgressInfo,
  SessionInfo,
} from "../shared/types";
import { sourceOf } from "../shared/types";
import { LineTailer, type TailLine } from "./tail";
import {
  CommandIndex,
  indexCopilotRaw,
  indexEvents,
} from "./commandIndex";
import { readCommandDetail } from "./commandDetail";
import type { AgentSession } from "./processControl";
import {
  createContext,
  normalize,
  projectName,
  type NormalizeContext,
} from "./normalize";
import { readSessionTodos, todosEventFromRaw } from "./todos";
import { EndTracker } from "./sessionEnd";
import { ProgressEstimator } from "./progress";
import { buildEstimate, MissionTracker, parseObjective } from "./mission";
import {
  listVsChatFiles,
  readVsTitle,
  readVsWorkspace,
  VsChatParser,
} from "./vscodeChat";
import {
  ClaudeParser,
  listClaudeAgents,
  listClaudeFiles,
  readClaudeMeta,
} from "./claudeCode";
import {
  buildPrompt,
  createCopilotRunner,
  ESTIMATE_MIN_AGE_MS,
  ModelEstimator,
  resolveCopilot,
} from "./estimator";

export const DORMANT_MS = 10 * 60_000;
/** Une session dont le CLI est encore ouvert (verrou `inuse.*.lock`) reste « active » pendant ce délai sans activité. */
export const DROP_MS = 30 * 60_000;
/** Nombre maximal de sessions suivies automatiquement (les plus récentes). */
export const MAX_SESSIONS = 5;
/** Durée de rétention : seules les sessions actives pendant ce délai sont suivies automatiquement. */
export const RETENTION_MS = 60 * 60_000;
/** Bornes de la durée de rétention acceptée par le processus principal. */
export const RETENTION_MIN_MS = 60_000;
export const RETENTION_MAX_MS = 7 * 24 * 60 * 60_000;
const POLL_MS = 300;

/** Préfixe du dossier de travail temporaire des demandes d'estimation au modèle (voir createCopilotRunner). */
export const ESTIMATE_CWD_PREFIX = "neuralgrid-est-";

/** Vrai pour le dossier de travail d'une session éphémère d'estimation, quel que soit le processus qui l'a créée. */
export function isEstimateCwd(cwd: string): boolean {
  return (
    basename(cwd).startsWith(ESTIMATE_CWD_PREFIX) &&
    resolve(dirname(cwd)) === resolve(tmpdir())
  );
}

export interface SessionCandidate {
  id: string;
  /** dernière modification de events.jsonl */
  mtime: number;
}

export type SessionState = AvailableSession["state"];

/** Choix de l'utilisateur : découverte automatique, sessions épinglées (toujours suivies) et masquées (jamais suivies). */
export interface SelectionOptions {
  autoDiscover?: boolean;
  pinned?: ReadonlySet<string>;
  hidden?: ReadonlySet<string>;
}

/**
 * État de suivi de chaque session. Masquée : jamais suivie. Épinglée : toujours suivie. Sinon, si la découverte
 * automatique est active : suivie quand sa dernière activité date de moins de `retentionMs` ET qu'elle fait partie
 * des `max` plus récentes de cette fenêtre (les sessions masquées ne comptent pas dans ce quota).
 */
export function sessionStates(
  candidates: SessionCandidate[],
  now: number,
  max = MAX_SESSIONS,
  retentionMs = RETENTION_MS,
  opts: SelectionOptions = {},
): Map<string, SessionState> {
  const hidden = opts.hidden ?? new Set<string>();
  const pinned = opts.pinned ?? new Set<string>();
  const auto = new Set<string>();
  if (opts.autoDiscover !== false) {
    candidates
      .filter((c) => !hidden.has(c.id) && now - c.mtime <= retentionMs)
      .sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
      .slice(0, Math.max(0, max))
      .forEach((c) => auto.add(c.id));
  }
  const out = new Map<string, SessionState>();
  for (const c of candidates)
    out.set(
      c.id,
      hidden.has(c.id)
        ? "hidden"
        : pinned.has(c.id)
          ? "pinned"
          : auto.has(c.id)
            ? "auto"
            : "off",
    );
  return out;
}

/**
 * Sessions à suivre (les plus récentes d'abord) : au plus `max` sessions actives depuis moins de `retentionMs`,
 * plus les sessions épinglées quel que soit leur âge, moins les masquées.
 */
export function selectSessions(
  candidates: SessionCandidate[],
  now: number,
  max = MAX_SESSIONS,
  retentionMs = RETENTION_MS,
  opts: SelectionOptions = {},
): SessionCandidate[] {
  const states = sessionStates(candidates, now, max, retentionMs, opts);
  return [...candidates]
    .sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
    .filter((c) => {
      const s = states.get(c.id);
      return s === "pinned" || s === "auto";
    });
}

const MAX_CHOICES = 500;
const idList = (v: unknown): Set<string> =>
  new Set(
    (Array.isArray(v) ? v : [])
      .filter(
        (x): x is string =>
          typeof x === "string" && x.length > 0 && x.length <= 128,
      )
      .slice(0, MAX_CHOICES),
  );
const SCAN_MS = 2000;

export function copilotHome(): string {
  return process.env.COPILOT_HOME || join(homedir(), ".copilot");
}

interface Tracked {
  info: SessionInfo;
  dir: string;
  /** journal lu (events.jsonl, ou journal de chat VS Code) */
  file: string;
  /** présent pour une session Copilot Chat de VS Code */
  vsc?: VsChatParser;
  /** présent pour une session Claude Code */
  cc?: ClaudeParser;
  /** dossier des transcripts de sous-agents d'une session Claude Code */
  subDir?: string;
  /** sous-agents Claude Code : fichier de sous-agent → lecteur */
  agents: Map<string, LineTailer>;
  /** dernière recherche de sous-agents (au plus une fois par SCAN_MS) */
  agentScan: number;
  tailer: LineTailer;
  /** emplacements des commandes (fichier, octet, longueur), sans contenu ; jamais envoyés au renderer */
  commands: CommandIndex;
  /** Copilot CLI : identifiant d'un appel de lecture `read_*` → shellId lu */
  readCalls: Map<string, string>;
  ctx: NormalizeContext;
  progress: ProgressEstimator;
  planMtime: number;
  /** suivi du mode (autopilot) et de l'objectif / goal, pour l'estimation globale */
  mission: MissionTracker;
  objectiveMtime: number;
  /** signature (date, taille) de session.db et de son journal WAL, pour ne relire la table `todos` qu'au changement */
  dbSig: string;
  /** dernière liste de todos lue dans session.db (JSON) ; null = jamais de todos dans la base */
  dbTodos: string | null;
  replayed: boolean;
  /** fin de session : vue (`session.shutdown`) ou déduite quand la session devient dormante */
  end: EndTracker;
}

export interface WatcherSink {
  events(e: NeuralEvent[]): void;
  sessions(s: SessionInfo[]): void;
  progress(p: ProgressInfo): void;
  estimates(list: EstimateInfo[]): void;
}

/** Estimateur par défaut : actif si le CLI Copilot est trouvé et si NEURAL_AI_ESTIMATE n'est pas « 0 ». */
function defaultEstimator(home: string): ModelEstimator {
  const cmd = process.env.NEURAL_AI_ESTIMATE === "0" ? null : resolveCopilot();
  return new ModelEstimator({
    enabled: cmd != null,
    run: cmd ? createCopilotRunner(cmd, home) : async () => "",
  });
}

/** Session trouvée sur le disque : Copilot CLI (`session-state/<id>`), Copilot Chat de VS Code ou Claude Code. */
interface Found extends SessionCandidate {
  size: number;
  dir: string;
  file: string;
  wsDir?: string;
  /** dossier des sous-agents (Claude Code) */
  subDir?: string;
  kind: "cli" | "vsc" | "claude";
}

/** Identifiant d'un sous-agent d'après son transcript `agent-<id>.jsonl` (même règle que listClaudeAgents). */
const agentIdOf = (file: string): string =>
  basename(file, ".jsonl").replace(/^agent-/, "");

/** Surveille toutes les sessions Copilot CLI actives et diffuse leurs événements normalisés. */
export class SessionManager {
  private tracked = new Map<string, Tracked>();
  private timers: NodeJS.Timeout[] = [];
  private mcpServers: string[] = [];
  private root: string;
  private lastSessionsJson = "";

  private estimator: ModelEstimator;
  private max = MAX_SESSIONS;
  private retentionMs = RETENTION_MS;
  private autoDiscover = true;
  private pinned = new Set<string>();
  private hidden = new Set<string>();
  /** sessions présentes sur le disque et non masquées (lors du dernier balayage), même hors de la fenêtre de rétention */
  private discoverable = 0;
  /** verdict « session d'estimation » par session, une fois son dossier de travail connu */
  private estimateIds = new Map<string, boolean>();
  /** réglage `claude.enabled` : faux → aucune session Claude Code découverte */
  private claudeEnabled = true;

  /**
   * `vscodeDirs` : dossiers `User` de VS Code dont on lit aussi les sessions Copilot Chat (voir vscodeUserDirs).
   * `claudeDir` : racine de Claude Code (voir claudeRoot) dont on lit les transcripts ; null = pas de sessions Claude Code.
   */
  constructor(
    private sink: WatcherSink,
    home = copilotHome(),
    estimator?: ModelEstimator,
    private vscodeDirs: string[] = [],
    private claudeDir: string | null = null,
  ) {
    this.estimator = estimator ?? defaultEstimator(home);
    this.root = join(home, "session-state");
    this.loadMcp(home);
  }

  private async loadMcp(home: string) {
    try {
      const j = JSON.parse(
        await fs.readFile(join(home, "mcp-config.json"), "utf8"),
      );
      this.mcpServers = Object.keys(j.mcpServers ?? j.servers ?? {});
    } catch {
      this.mcpServers = [];
    }
    for (const t of this.tracked.values()) t.ctx.mcpServers = this.mcpServers;
  }

  /** Applique les réglages de l'utilisateur (nombre maximal de sessions, durée de rétention, estimation par le modèle). */
  setConfig(c: AppConfig) {
    const max = Math.round(c.maxSessions);
    this.max = Number.isFinite(max)
      ? Math.max(1, Math.min(50, max))
      : MAX_SESSIONS;
    const ms = Math.round(c.retentionMin) * 60_000;
    this.retentionMs = Number.isFinite(ms)
      ? Math.max(RETENTION_MIN_MS, Math.min(RETENTION_MAX_MS, ms))
      : RETENTION_MS;
    this.estimator.setUserEnabled(c.aiEstimate);
    this.autoDiscover = c.autoDiscover !== false;
    this.hidden = idList(c.hidden);
    this.pinned = idList(c.pinned);
    for (const id of this.hidden) this.pinned.delete(id); // une session masquée ne peut pas être épinglée
    this.claudeEnabled = c.claude?.enabled !== false;
    void this.scan();
  }

  private selection(): SelectionOptions {
    return {
      autoDiscover: this.autoDiscover,
      pinned: this.pinned,
      hidden: this.hidden,
    };
  }

  /**
   * Relit le contenu disponible : nouvelles sessions, plans et objectifs modifiés. Les sessions déjà suivies ne sont pas
   * rejouées (leurs événements ne sont lus qu'une fois) ; la liste suivie est recalculée d'après les choix courants.
   */
  async refresh(): Promise<void> {
    for (const t of this.tracked.values()) {
      t.planMtime = 0;
      t.objectiveMtime = 0;
    }
    await this.scan();
  }

  /** Sessions présentes sur le disque (les plus récentes d'abord), avec titre et état de suivi. */
  async listAvailable(limit = 300): Promise<AvailableSession[]> {
    const found = await this.findAll();
    const states = sessionStates(
      found,
      Date.now(),
      this.max,
      this.retentionMs,
      this.selection(),
    );
    const top = found
      .sort((a, b) => b.mtime - a.mtime || a.id.localeCompare(b.id))
      .slice(0, limit);
    return Promise.all(
      top.map(async (c) => {
        const meta =
          c.kind === "vsc"
            ? {
                cwd: await readVsWorkspace(c.wsDir),
                title: await readVsTitle(c.file),
              }
            : c.kind === "claude"
              ? await readClaudeMeta(c.file)
              : await readMeta(c.dir);
        const state = states.get(c.id) ?? "off";
        return {
          id: c.id,
          project: projectName(meta.cwd) || c.id.slice(0, 8),
          title: meta.title,
          lastActivity: c.mtime,
          size: c.size,
          state,
          tracked: state === "pinned" || state === "auto",
        };
      }),
    );
  }

  /** Toutes les sessions présentes sur le disque (CLI, VS Code et Claude Code). */
  private async findAll(): Promise<Found[]> {
    let names: string[] = [];
    try {
      names = (await fs.readdir(this.root, { withFileTypes: true }))
        // Les sessions créées par nos propres demandes d'estimation ne sont pas des sessions de l'utilisateur
        .filter(
          (d) =>
            d.isDirectory() &&
            !d.name.startsWith(".") &&
            !this.estimator.ignored.has(d.name),
        )
        .map((d) => d.name);
    } catch {
      /* pas de session CLI */
    }
    const cli = await Promise.all(
      names.map(async (id): Promise<Found | null> => {
        const dir = join(this.root, id);
        const file = join(dir, "events.jsonl");
        try {
          const st = await fs.stat(file);
          // Sessions d'estimation créées par une autre instance (app Electron + TUI) : leur ensemble `ignored` nous est inconnu.
          if (await this.isEstimateSession(id, dir)) return null;
          return {
            id,
            mtime: st.mtimeMs,
            size: st.size,
            dir,
            file,
            kind: "cli",
          };
        } catch {
          return null;
        }
      }),
    );
    const vsc = this.vscodeDirs.length
      ? await listVsChatFiles(this.vscodeDirs)
      : [];
    const claude =
      this.claudeDir && this.claudeEnabled
        ? await listClaudeFiles(this.claudeDir)
        : [];
    return [
      ...cli.filter((c): c is Found => c !== null),
      ...vsc.map(
        (v): Found => ({
          id: v.id,
          mtime: v.mtime,
          size: v.size,
          dir: v.wsDir ?? "",
          file: v.file,
          wsDir: v.wsDir,
          kind: "vsc",
        }),
      ),
      ...claude.map(
        (c): Found => ({
          id: c.id,
          mtime: c.mtime,
          size: c.size,
          dir: dirname(c.file),
          file: c.file,
          subDir: c.subDir,
          kind: "claude",
        }),
      ),
    ];
  }

  /** Le dossier de travail est lu une fois connu ; tant qu'il est vide (workspace.yaml pas encore écrit), on réessaie. */
  private async isEstimateSession(id: string, dir: string): Promise<boolean> {
    const known = this.estimateIds.get(id);
    if (known !== undefined) return known;
    const cwd = await readCwd(dir);
    if (!cwd) return false;
    const v = isEstimateCwd(cwd);
    this.estimateIds.set(id, v);
    return v;
  }

  start() {
    void this.scan();
    this.timers.push(setInterval(() => void this.scan(), SCAN_MS));
    this.timers.push(setInterval(() => void this.poll(), POLL_MS));
    this.timers.push(setInterval(() => this.emitProgress(), 1000));
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  /** Renvoie l'état complet (sessions + historique rejoué) pour un renderer qui (re)charge. */
  resend() {
    this.lastSessionsJson = "";
    for (const t of this.tracked.values()) {
      t.tailer = new LineTailer(t.file);
      t.commands = new CommandIndex(sourceOf(t.info.id));
      t.readCalls = new Map();
      if (t.vsc)
        t.vsc = new VsChatParser(t.info.id, t.info.cwd, () => this.mcpServers);
      // Nouveau parseur (nouvel ensemble de `message.id`) et relecture complète des sous-agents
      if (t.cc) t.cc = new ClaudeParser(t.info.id);
      t.agents = new Map();
      t.agentScan = 0;
      t.ctx = createContext(t.info.id, this.mcpServers, t.info.cwd);
      t.progress = new ProgressEstimator(t.info.id);
      t.planMtime = 0;
      t.mission = new MissionTracker();
      t.objectiveMtime = 0;
      t.dbSig = "";
      t.dbTodos = null;
      t.replayed = false;
      t.end = new EndTracker(t.info.id);
    }
    this.publishSessions();
  }

  /** Emplacement d'une commande dans le journal de la session (métadonnée, jamais envoyée au renderer). */
  commandRef(sessionId: string, callId: string): CommandRef | undefined {
    return this.tracked.get(sessionId)?.commands.get(callId);
  }

  /**
   * Texte complet et sortie d'une commande, lus à la demande dans le transcript pour l'affichage seulement (exception
   * encadrée à « métadonnées seulement ») : rien n'est gardé ni journalisé.
   */
  async commandDetail(
    sessionId: string,
    callId: string,
    opts: { maxLines: number; enabled: boolean },
  ): Promise<CommandDetail> {
    if (!opts.enabled) return { unavailable: "désactivé" };
    const t = this.tracked.get(sessionId);
    const ref = t?.commands.get(callId);
    if (!t || !ref) return { unavailable: "introuvable" };
    return readCommandDetail(ref, { cwd: t.info.cwd, now: Date.now(), ...opts });
  }

  /** Commandes de la session dont la fin n'a pas encore été vue, de la plus ancienne à la plus récente. */
  runningCommands(sessionId: string): CommandRef[] {
    return this.tracked.get(sessionId)?.commands.running() ?? [];
  }

  /**
   * Ce que l'arrêt des processus doit savoir d'une session : source, dossier, identifiant sans préfixe et commandes en
   * cours (métadonnées seulement). Session inconnue → null. La démo n'est jamais suivie ici.
   */
  agentSession(sessionId: string): AgentSession | null {
    const t = this.tracked.get(sessionId);
    if (!t) return null;
    return {
      source: t.cc ? "claude" : t.vsc ? "vscode" : "copilot",
      dir: t.dir,
      uuid: t.cc ? sessionId.replace(/^cc:/, "") : sessionId,
      running: this.runningCommands(sessionId).map((r) => ({
        callId: r.callId,
        ...(r.agentId ? { agentId: r.agentId } : {}),
        since: r.since,
        label: r.label ?? "",
      })),
    };
  }

  /**
   * Texte complet d'une commande, pour la correspondance avec ses processus seulement : la seule ligne de début est
   * relue, et seulement si `commands.details` est activé (`enabled`). Rien n'est gardé ni journalisé.
   */
  async commandText(sessionId: string, callId: string, enabled: boolean): Promise<string | null> {
    if (!enabled) return null;
    const t = this.tracked.get(sessionId);
    const ref = t?.commands.get(callId);
    if (!t || !ref?.start) return null;
    // Sans fin ni sortie : readCommandDetail ne lit que la ligne de début
    const startOnly: CommandRef = { callId: ref.callId, source: ref.source, since: ref.since, start: ref.start };
    const r = await readCommandDetail(startOnly, { cwd: t.info.cwd, now: Date.now(), maxLines: 20, enabled: true });
    return "command" in r ? r.command : null;
  }

  hasActive(): boolean {
    for (const t of this.tracked.values()) if (t.info.active) return true;
    return false;
  }

  /** Au moins une session Claude Code (`cc:`) est suivie : la jauge d'utilisation Claude peut interroger en ligne. */
  hasClaudeSessions(): boolean {
    for (const id of this.tracked.keys()) if (sourceOf(id) === "claude") return true;
    return false;
  }

  /**
   * Mode live justifié : au moins une session suivie, ou (en découverte automatique) au moins une session non masquée
   * sur le disque, même trop ancienne pour la fenêtre de rétention. La démo ne démarre donc pas après une période
   * d'inactivité : seulement quand il n'existe aucune session.
   */
  hasSessions(): boolean {
    return (
      this.tracked.size > 0 || (this.autoDiscover && this.discoverable > 0)
    );
  }

  private async scan() {
    const all = await this.findAll();
    this.discoverable = all.filter((f) => !this.hidden.has(f.id)).length;
    const byId = new Map(all.map((f) => [f.id, f]));
    const found: SessionCandidate[] = all.map(({ id, mtime }) => ({
      id,
      mtime,
    }));
    const now = Date.now();
    const seen = new Set<string>();
    const selected = selectSessions(
      found,
      now,
      this.max,
      this.retentionMs,
      this.selection(),
    );
    await Promise.all(
      selected.map(async ({ id, mtime }) => {
        const f = byId.get(id)!;
        const dir = f.dir;
        let locked = false;
        if (f.kind === "cli")
          try {
            locked = (await fs.readdir(dir)).some((n) =>
              /^inuse\.\d+\.lock$/.test(n),
            );
          } catch {
            /* ignore */
          }
        seen.add(id);
        let t = this.tracked.get(id);
        if (!t) {
          const cwd =
            f.kind === "vsc"
              ? await readVsWorkspace(f.wsDir)
              : f.kind === "claude"
                ? (await readClaudeMeta(f.file)).cwd
                : await readCwd(dir);
          t = {
            dir,
            file: f.file,
            vsc:
              f.kind === "vsc"
                ? new VsChatParser(id, cwd, () => this.mcpServers)
                : undefined,
            cc: f.kind === "claude" ? new ClaudeParser(id) : undefined,
            subDir: f.subDir,
            agents: new Map(),
            agentScan: 0,
            info: {
              id,
              cwd,
              project: projectName(cwd),
              lastActivity: mtime,
              active: false,
              dormant: false,
              demo: false,
              source: sourceOf(id),
            },
            tailer: new LineTailer(f.file),
            commands: new CommandIndex(sourceOf(id)),
            readCalls: new Map(),
            ctx: createContext(id, this.mcpServers, cwd),
            progress: new ProgressEstimator(id),
            planMtime: 0,
            mission: new MissionTracker(),
            objectiveMtime: 0,
            dbSig: "",
            dbTodos: null,
            replayed: false,
            end: new EndTracker(id),
          };
          this.tracked.set(id, t);
        }
        t.info.lastActivity = Math.max(t.info.lastActivity, mtime);
        const recent = now - t.info.lastActivity < DORMANT_MS;
        t.info.active =
          recent || (locked && now - t.info.lastActivity < DROP_MS);
        t.info.dormant = !recent;
      }),
    );
    for (const id of [...this.tracked.keys()])
      if (!seen.has(id)) {
        this.tracked.delete(id);
        this.estimator.forget(id);
      }
    this.publishSessions();
  }

  private publishSessions() {
    const list = [...this.tracked.values()]
      .map((t) => t.info)
      .sort((a, b) => a.id.localeCompare(b.id));
    const json = JSON.stringify(list);
    if (json !== this.lastSessionsJson) {
      this.lastSessionsJson = json;
      this.sink.sessions(list);
    }
  }

  private async poll() {
    const out: NeuralEvent[] = [];
    for (const t of this.tracked.values()) {
      const from = out.length;
      const lines = await t.tailer.readLines();
      if (t.cc) {
        const agentLines = await this.pollClaude(t, lines, out);
        if ((lines.length || agentLines) && t.replayed)
          t.info.lastActivity = Date.now();
        t.replayed = true;
        this.checkEnd(t, out, from);
        continue;
      }
      for (const tl of lines) {
        const line = tl.text;
        if (t.vsc) {
          const parsed = t.vsc.parse(line);
          indexEvents(t.commands, tl, t.file, parsed);
          for (const e of parsed) {
            t.progress.onEvent(e);
            t.mission.onEvent(e);
            out.push(e);
          }
          continue;
        }
        let raw;
        try {
          raw = JSON.parse(line);
        } catch {
          continue;
        }
        const e = normalize(raw, t.ctx);
        if (e) indexEvents(t.commands, tl, t.file, [e]);
        indexCopilotRaw(
          t.commands,
          raw,
          { file: t.file, offset: tl.offset, length: tl.length },
          t.readCalls,
        );
        if (!e) continue;
        if (e.kind === "session" && e.cwd) {
          t.info.cwd = e.cwd;
          t.info.project = e.project;
        }
        t.progress.onEvent(e);
        t.mission.onEvent(e);
        const todos = todosEventFromRaw(raw, t.info.id);
        if (todos) out.push(todos);
        // Le changement de mode ne concerne que l'estimation globale : le renderer n'en a pas besoin
        if (e.kind === "mode") continue;
        out.push(e);
      }
      if (lines.length && t.replayed) t.info.lastActivity = Date.now();
      t.replayed = true;
      this.checkEnd(t, out, from);
      if (t.vsc) continue;
      await this.checkPlan(t);
      await this.checkObjective(t);
      await this.checkTodos(t, out);
    }
    if (out.length) {
      // Envoi par lots pour ne pas saturer l'IPC lors des rejeux.
      for (let i = 0; i < out.length; i += 400)
        this.sink.events(out.slice(i, i + 400));
    }
  }

  /**
   * Fin de session : les événements de la session ajoutés à `out` depuis `from` passent par son EndTracker, puis une
   * fin `idle` est ajoutée si elle vient de devenir dormante sans fin déjà vue.
   */
  private checkEnd(t: Tracked, out: NeuralEvent[], from: number) {
    for (let i = from; i < out.length; i++) t.end.onEvent(out[i]);
    const end = t.end.check(t.info);
    if (end) out.push(end);
  }

  /**
   * Session Claude Code : transcript principal, puis sous-agents (découverts au plus une fois par SCAN_MS, liés à leur
   * appel `Agent` par linkAgent) lus avec leur identifiant. Renvoie le nombre de lignes de sous-agents lues.
   */
  private async pollClaude(
    t: Tracked,
    lines: TailLine[],
    out: NeuralEvent[],
  ): Promise<number> {
    // Références prises au début : un resend() pendant ce passage ne mélange pas ancien et nouveau parseur
    const cc = t.cc!;
    const agents = t.agents;
    const commands = t.commands;
    const emit = (list: NeuralEvent[], from?: TailLine, file?: string) => {
      if (from && file) indexEvents(commands, from, file, list);
      for (const e of list) {
        t.progress.onEvent(e);
        t.mission.onEvent(e);
        out.push(e);
      }
    };
    for (const tl of lines) emit(cc.parse(tl.text), tl, t.file);
    const now = Date.now();
    const fresh = new Map<string, TailLine[]>();
    if (t.subDir && now - t.agentScan >= SCAN_MS) {
      t.agentScan = now;
      for (const { file, meta } of await listClaudeAgents(t.subDir)) {
        if (agents.has(file)) continue;
        const tailer = new LineTailer(file);
        agents.set(file, tailer);
        const first = await tailer.readLines();
        fresh.set(file, first);
        // Début du sous-agent : horodatage de sa première ligne (rejeu), sinon maintenant
        emit(
          cc.linkAgent(
            meta,
            firstTs(first.map((l) => l.text)) ?? now,
          ),
        );
      }
    }
    let count = 0;
    for (const [file, tailer] of agents) {
      const agentLines = fresh.get(file) ?? (await tailer.readLines());
      count += agentLines.length;
      const agentId = agentIdOf(file);
      for (const tl of agentLines)
        emit(cc.parse(tl.text, agentId), tl, file);
    }
    return count;
  }

  private async checkPlan(t: Tracked) {
    try {
      const p = join(t.dir, "plan.md");
      const st = await fs.stat(p);
      if (st.mtimeMs !== t.planMtime) {
        t.planMtime = st.mtimeMs;
        t.progress.setPlan(await fs.readFile(p, "utf8"));
      }
    } catch {
      /* pas de plan */
    }
  }

  private async checkObjective(t: Tracked) {
    try {
      const p = join(t.dir, "autopilot-objective.json");
      const st = await fs.stat(p);
      if (st.mtimeMs === t.objectiveMtime) return;
      const o = parseObjective(JSON.parse(await fs.readFile(p, "utf8")));
      t.objectiveMtime = st.mtimeMs;
      t.mission.setObjective(o);
    } catch {
      /* pas d'objectif, ou fichier en cours d'écriture : on réessaie au prochain passage */
    }
  }

  /**
   * Liste de todos de l'outil SQL du CLI (table `todos` de session.db). Relue seulement quand la base change ;
   * une table vide ne remplace pas la liste d'un éventuel `update_todo`.
   */
  private async checkTodos(t: Tracked, out: NeuralEvent[]) {
    const db = join(t.dir, "session.db");
    let sig = "";
    try {
      for (const f of [db, db + "-wal"]) {
        try {
          const st = await fs.stat(f);
          sig += `${st.mtimeMs}:${st.size};`;
        } catch {
          sig += "-;";
        }
      }
      if (sig === t.dbSig || sig === "-;-;") return;
      t.dbSig = sig;
      const items = await readSessionTodos(db);
      if (!items) return;
      const json = JSON.stringify(items);
      if (json === (t.dbTodos ?? "[]")) return;
      if (!items.length && t.dbTodos == null) return;
      t.dbTodos = json;
      out.push({ kind: "todos", sessionId: t.info.id, ts: Date.now(), items });
    } catch {
      /* base verrouillée ou en cours d'écriture : nouvel essai au prochain changement */
      t.dbSig = "";
    }
  }

  private emitProgress() {
    for (const t of this.tracked.values())
      this.sink.progress(t.progress.snapshot());
    this.emitEstimates();
  }

  /** Invite d'estimation d'une session (null = rien à estimer). */
  private promptFor(t: Tracked, now: number): string | null {
    const m = t.mission;
    const start = m.startTs;
    if (start == null || m.completed || now - start < ESTIMATE_MIN_AGE_MS)
      return null;
    const plan = t.progress.snapshot(now);
    const o = m.objective;
    return buildPrompt({
      objective: o?.objective ?? "",
      elapsedMs: now - start,
      turns: o?.turns ?? 0,
      tokens: o?.tokens ?? 0,
      credits: (o?.nanoAiu ?? 0) / 1e9,
      tools: m.tools,
      recentTools: m.recentTools(now),
      edits: m.edits,
      runs: m.runs,
      runFails: m.runFails,
      plan: plan.rough ? [] : plan.items,
      previous: this.estimator.get(t.info.id).est,
      now,
    });
  }

  /** Estimation globale des sessions longues (autopilot / goal) ; demande périodique au modèle pour les sessions actives. */
  private emitEstimates() {
    const now = Date.now();
    const list: EstimateInfo[] = [];
    for (const t of this.tracked.values()) {
      const m = t.mission;
      if (!t.replayed || !m.qualifies) continue;
      if (!m.completed)
        this.estimator.tick(t.info.id, t.info.active && !t.info.dormant, () =>
          this.promptFor(t, now),
        );
      const st = this.estimator.get(t.info.id);
      const e = buildEstimate({
        sessionId: t.info.id,
        tracker: m,
        plan: t.progress.snapshot(now),
        model: st.est,
        now,
        dormant: t.info.dormant,
        nextAt: st.nextAt,
        pending: st.pending,
      });
      if (e) list.push(e);
    }
    this.sink.estimates(list);
  }
}

/** Horodatage de la première ligne lisible d'un transcript (null si aucun). */
function firstTs(lines: string[]): number | null {
  for (const line of lines) {
    try {
      const ts = Date.parse(JSON.parse(line)?.timestamp);
      if (Number.isFinite(ts)) return ts;
    } catch {
      /* ligne illisible */
    }
  }
  return null;
}

/** Dossier de travail et titre d'une session, lus dans workspace.yaml (affichage local uniquement). */
async function readMeta(dir: string): Promise<{ cwd: string; title: string }> {
  try {
    const y = await fs.readFile(join(dir, "workspace.yaml"), "utf8");
    const cwd =
      /^\s*(?:cwd|git_root|gitRoot|workspace|path):\s*["']?(.+?)["']?\s*$/m.exec(
        y,
      )?.[1] ?? "";
    const title = /^name:\s*["']?(.+?)["']?\s*$/m.exec(y)?.[1] ?? "";
    return { cwd, title: title.length > 90 ? title.slice(0, 89) + "…" : title };
  } catch {
    return { cwd: "", title: "" };
  }
}

async function readCwd(dir: string): Promise<string> {
  return (await readMeta(dir)).cwd;
}
