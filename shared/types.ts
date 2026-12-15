// Types partagés entre le processus principal (Electron) et le renderer.
import type { Pricing } from './pricing'

export type Category = 'command' | 'edit' | 'read' | 'skill' | 'mcp' | 'subagent' | 'web' | 'system'

/** Mode de travail d'une session Copilot. `autopilot` = exécution autonome vers un objectif (goal). */
export type SessionMode = 'interactive' | 'plan' | 'autopilot'

/** État d'une tâche de la liste de todos de l'agent. */
export type TodoStatus = 'pending' | 'in_progress' | 'done' | 'blocked'

/** Une tâche de la liste de todos de l'agent (outil `update_todo`, table SQL `todos` ou `manage_todo_list` de VS Code). */
export interface TodoItem {
  id: string
  /** titre, tronqué à 120 caractères */
  title: string
  status: TodoStatus
}

/** Nature d'une commande chronométrée : compilation ou famille de tests. */
export type RunKind = 'build' | 'unit' | 'ui' | 'system'

/** Catégorie de temps du Gantt : envoi/réception, réflexion, commande, autre outil. */
export type TimeKind = 'io' | 'think' | 'command' | 'tool'

interface Base {
  sessionId: string
  ts: number
}

export type NeuralEvent =
  | (Base & { kind: 'session'; cwd: string; project: string; version: string })
  | (Base & { kind: 'model'; model: string; effort?: string })
  | (Base & { kind: 'user' })
  | (Base & { kind: 'turn'; phase: 'start' | 'end'; agentId?: string })
  | (Base & {
      kind: 'usage'
      model: string
      input: number
      output: number
      cacheRead: number
      cacheWrite: number
      reasoning: number
      nanoAiu: number
      premium: number
      durationMs: number
      maxPrompt: number
      agentId?: string
      /** Part de `cacheWrite` écrite avec une durée de vie de 1 h (Claude Code) */
      cacheWrite1h?: number
      /**
       * Skill auquel Claude Code attribue la réponse (`attributionSkill`). Présent (même `''`) = attribution exacte ;
       * `''` = hors de tout skill ; absent = pas d'attribution exacte (Copilot).
       */
      bySkill?: string
    })
  | (Base & {
      kind: 'checkpoint'
      totalNanoAiu: number
      premiumRequests: number
      linesAdded: number
      linesRemoved: number
      filesModified: number
    })
  | (Base & {
      kind: 'tool'
      phase: 'start' | 'end'
      callId: string
      tool: string
      category: Category
      /** Nœud cible : nom de serveur MCP, nom de skill, nom d'outil… */
      group: string
      /** Libellé lisible (commande tronquée, chemin de fichier…) */
      label: string
      /**
       * Commandes envoyées au shell, une par entrée (`&&` et `||` devant celle qu'ils introduisent), bornées ; absent quand
       * `label` les dit déjà en entier. Pour le journal de la TUI seulement : jamais écrit, ni transmis au dashboard.
       */
      commands?: string[]
      /** Fichiers touchés (éditions) */
      files?: string[]
      /** Chemin absolu du fichier principal de l'appel (lecture comprise) ; jamais son contenu */
      path?: string
      /** Ligne de départ (entier ≥ 1) quand l'outil en donne une */
      line?: number
      /** Compilation / tests détectés dans la commande (jamais le contenu de la commande) */
      run?: RunKind
      agentId?: string
      /** Modèle qui a émis l'appel */
      model?: string
      success?: boolean
      /** Nom du skill dont l'agent lit directement le `SKILL.md` (lecture, pas invocation) */
      skill?: string
      /** Skill auquel Claude Code attribue l'appel (`attributionSkill`) ; mêmes règles que sur `usage` */
      bySkill?: string
    })
  | (Base & { kind: 'mode'; mode: SessionMode })
  /** La session attend une décision de l'utilisateur (permission à accorder) ; les questions passent par l'outil ask_user. */
  | (Base & {
      kind: 'wait'
      phase: 'start' | 'end'
      reason: 'permission'
      requestId: string
      /** fin seulement : décision prise (approuvée, refusée, annulée), si connue */
      decision?: 'approved' | 'denied' | 'cancelled'
      /** fin seulement : présent quand c'est l'utilisateur qui a décidé (pas une règle automatique) */
      byUser?: true
    })
  /**
   * Fin de session : `shutdown` = fermeture écrite par l'agent (Copilot CLI `session.shutdown`, démo) ; `idle` = aucune
   * activité depuis `DORMANT_MS` (déduite, Claude Code et VS Code n'écrivent pas de fin).
   */
  | (Base & { kind: 'end'; reason: 'shutdown' | 'idle' })
  /** Fin de tâche déclarée par l'agent. */
  | (Base & { kind: 'done'; success: boolean })
  /** Instantané complet de la liste de todos de l'agent : le dernier remplace le précédent. */
  | (Base & { kind: 'todos'; items: TodoItem[] })
  | (Base & { kind: 'subagent'; phase: 'start' | 'end'; agentId: string; name: string; model?: string })
  /** Skill chargé par Copilot : `user` = invoqué explicitement (`/nom`), `agent` = choisi par l'agent (implicite). */
  | (Base & { kind: 'skill'; name: string; trigger: 'user' | 'agent'; source?: string; agentId?: string })
  /** Intervalle de temps passé en envoi/réception ou en réflexion : `ts` est la fin, `start` le début. Métadonnées seulement. */
  | (Base & { kind: 'span'; activity: 'io' | 'think'; start: number; agentId?: string })

/**
 * Emplacement d'une ligne d'un journal local (chemin, position et longueur en octets) : métadonnée seulement.
 * Reste dans le processus qui lit : jamais dans un événement, le `Store`, l'IPC ni le renderer.
 */
export interface LineRef {
  file: string
  offset: number
  length: number
}

/** Où retrouver une commande dans le journal : aucun contenu, jamais envoyé au renderer. */
export interface CommandRef {
  callId: string
  source: 'copilot' | 'claude' | 'vscode'
  agentId?: string
  /** libellé tronqué de l'événement `tool` */
  label?: string
  since: number
  endTs?: number
  start?: LineRef
  end?: LineRef
  /** Copilot CLI : shell asynchrone de la commande */
  shellId?: string
  /** Copilot CLI : dernier résultat `read_*` de ce shell */
  shellOutput?: LineRef
  /** Copilot CLI : identifiant de l'appel `read_*` dont `shellOutput` est la complétion (validation à la lecture) */
  shellReadId?: string
}

/** Raison pour laquelle la sortie d'une commande ne peut pas être montrée. */
export type CommandUnavailable = 'désactivé' | 'introuvable' | 'trop volumineux' | 'format inconnu'

/**
 * Vue d'une commande, lue à la demande dans le transcript, déjà nettoyée et bornée. Affichage seulement : jamais mise
 * dans le `Store`, les événements, les journaux ni sur disque.
 */
export interface CommandView {
  /** texte complet (au plus 200 lignes) */
  command: string
  /** lignes de la commande au-delà des 200 premières */
  commandHidden: number
  cwd: string
  since: number
  durationMs: number
  state: 'running' | 'ok' | 'failed' | 'interrupted'
  exitCode?: number
  agentId?: string
  /** dernières lignes de la sortie, chacune d'au plus 1 000 caractères */
  lines: string[]
  /** lignes de sortie masquées au début */
  hiddenBefore: number
}

export type CommandDetail = CommandView | { unavailable: CommandUnavailable }

/** Ce que l'utilisateur veut arrêter : identifiants seulement (jamais un PID). */
export type StopTarget = { kind: 'command'; callId: string } | { kind: 'subagent'; agentId: string } | { kind: 'agent' }

/**
 * Un processus proposé à l'arrêt. `token` : jeton opaque à usage unique émis par le principal (ou le module de la TUI),
 * valable 60 s ; c'est lui, jamais le PID, qui revient pour arrêter. `descendants` : nombre de processus qui partiront
 * avec lui (hors exclusions).
 */
export interface CandidateView {
  token: string
  pid: number
  name: string
  cmd: string
  ageMs: number
  descendants: number
  preselected: boolean
  warning?: 'shell' | 'agent'
}

export type CandidatesResult =
  | { ok: true; candidates: CandidateView[]; empty?: boolean }
  | {
      ok: false
      reason:
        | 'désactivé'
        | 'non pris en charge'
        | 'agent introuvable ou non vérifiable'
        | 'commande terminée'
        | 'neural-grid dépend de cet agent'
    }

/** Compte rendu d'un arrêt ; `changed` : rien n'a été arrêté car un processus a changé depuis la confirmation. */
export interface StopReport {
  stopped: number
  changed: boolean
  failures: { pid: number; reason: 'accès refusé' | 'déjà terminé' }[]
}

/** Échantillon de charge de l'ordinateur local (1 Hz), calculé dans le processus principal. */
export interface SysMetrics {
  ts: number
  /** utilisation CPU globale, 0..1 */
  cpu: number
  /** mémoire utilisée / totale, en octets */
  memUsed: number
  memTotal: number
  cores: number
  /** modèle de processeur (affichage seulement) */
  model: string
}

/** Origine d'une session : Copilot CLI, conversation VS Code, ou transcript Claude Code. */
export type SessionSource = 'copilot' | 'vscode' | 'claude'

/** Préfixe des identifiants de session Claude Code. */
export const CLAUDE_PREFIX = 'cc:'
const VSCODE_PREFIX = 'vsc:'

/** Source d'une session, déduite du préfixe de son identifiant. */
export function sourceOf(id: string): SessionSource {
  if (id.startsWith(CLAUDE_PREFIX)) return 'claude'
  if (id.startsWith(VSCODE_PREFIX)) return 'vscode'
  return 'copilot'
}

/** Badge de 2 caractères affiché devant le nom d'une session, selon sa source. */
export const SOURCE_BADGE: Record<SessionSource, string> = { copilot: 'CP', vscode: 'VS', claude: 'CC' }

export interface SessionInfo {
  id: string
  cwd: string
  project: string
  lastActivity: number
  active: boolean
  dormant: boolean
  demo: boolean
  source: SessionSource
}

export interface PlanItem {
  text: string
  done: boolean
}

export interface ProgressInfo {
  sessionId: string
  items: PlanItem[]
  done: number
  total: number
  /** 0..1 */
  ratio: number
  etaMs: number | null
  rough: boolean
  state: 'working' | 'waiting' | 'done'
  phase?: string
}

/** Estimation globale d'une session longue (autopilot ou objectif / goal). */
export interface EstimateInfo {
  sessionId: string
  startTs: number
  /** fin estimée (fin réelle si l'objectif est atteint) ; null tant qu'aucune estimation n'est possible */
  endTs: number | null
  /** 0..1 */
  ratio: number
  state: 'working' | 'waiting' | 'done'
  /** d'où vient l'estimation : modèle (mise à jour périodique), plan.md ou heuristique */
  source: 'model' | 'plan' | 'heuristic'
  /** horodatage de la dernière estimation du modèle */
  modelAt: number | null
  /** prochaine demande au modèle prévue (null = aucune) */
  nextAt: number | null
  /** une demande au modèle est en cours */
  pending: boolean
}

/** Réglages que le processus principal doit connaître (le reste de la configuration vit dans le renderer). */
export interface AppConfig {
  /** nombre maximal de sessions suivies automatiquement (les plus récentes de la fenêtre de rétention) */
  maxSessions: number
  /** durée de rétention en minutes : seules les sessions actives pendant ce délai sont suivies automatiquement */
  retentionMin: number
  /** autorise les demandes d'estimation au modèle */
  aiEstimate: boolean
  /** suit automatiquement les sessions récentes / actives (sinon : seulement les sessions épinglées) */
  autoDiscover: boolean
  /** sessions toujours suivies, même anciennes */
  pinned: string[]
  /** sessions jamais suivies */
  hidden: string[]
  /** sessions Claude Code : suivi (`enabled`), mode de facturation et appel en ligne de la jauge d'utilisation */
  claude?: { enabled: boolean; mode: 'auto' | 'api' | 'subscription'; online: boolean }
  /** jauge Claude visible dans le dashboard (panneau AI CREDITS affiché) : le relevé en ligne est utile même sans session */
  claudeGauge?: boolean
}

/** Une fenêtre d'utilisation de l'abonnement Claude : pourcentage consommé (0–100) et date de remise à zéro (ms). */
export interface UsageWindow { pct: number; resetsAt: number | null }

/** Utilisation de l'abonnement Claude (fenêtres de 5 h et 7 jours), en ligne ou lue dans le cache de Claude Code. */
export interface ClaudeUsageView {
  mode: 'api' | 'subscription' | 'unknown'
  five: UsageWindow | null
  seven: UsageWindow | null
  /** usage supplémentaire payant, en unités monétaires de `currency` */
  extra: { used: number; limit: number | null; currency: string } | null
  fetchedAt: number | null
  source: 'online' | 'cache' | null
  /** message court et nettoyé (« HTTP 429 », « jeton expiré », « réseau ») */
  error?: string
}

/** Une session présente sur le disque, avec son état de suivi (liste de choix des sessions). */
export interface AvailableSession {
  id: string
  /** dossier de travail (nom court) */
  project: string
  /** titre de la session s'il existe */
  title: string
  lastActivity: number
  /** taille du journal d'événements, en octets */
  size: number
  /** pinned : épinglée · auto : suivie automatiquement · hidden : masquée · off : non suivie */
  state: 'pinned' | 'auto' | 'hidden' | 'off'
  tracked: boolean
}

export interface NeuralApi {
  onEvents(cb: (events: NeuralEvent[]) => void): () => void
  onSessions(cb: (sessions: SessionInfo[]) => void): () => void
  onProgress(cb: (p: ProgressInfo) => void): () => void
  onEstimates(cb: (list: EstimateInfo[]) => void): () => void
  onMode(cb: (mode: 'live' | 'demo') => void): () => void
  onSys(cb: (m: SysMetrics) => void): () => void
  /** tarifs partagés (`pricing.json`), envoyés au démarrage du renderer et à chaque changement du fichier */
  onPricing(cb: (p: Pricing) => void): () => void
  /** utilisation de l'abonnement Claude (canal `neural:claude-usage`) : vue nettoyée, jamais le jeton */
  onClaudeUsage(cb: (v: ClaudeUsageView) => void): () => void
  /** réglages de `config.json` (lus par le processus principal) ; `legacy` : ancien stockage local, migré si le fichier n'existe pas */
  getSettings(legacy: unknown): Promise<unknown>
  /** enregistre des modifications feuille par feuille ; renvoie les réglages relus du fichier */
  patchSettings(ops: unknown[]): Promise<unknown>
  /** réglages envoyés à chaque changement du fichier (autre client, édition manuelle) */
  onSettings(cb: (settings: unknown) => void): () => void
  setMode(mode: 'auto' | 'demo'): void
  setDemoSpeed(speed: number): void
  setConfig(cfg: AppConfig): void
  /**
   * Enregistre les tarifs dans `pricing.json`. `userModels` : modèles Claude dont l'utilisateur a modifié le tarif ;
   * ils gardent ce tarif face au cache de Claude Code (`additionalModelCostsCache`).
   */
  setPricing(p: Pricing, userModels?: string[]): void
  /** liste des sessions présentes sur le disque, avec leur état de suivi */
  listSessions(): Promise<AvailableSession[]>
  /** relit le contenu disponible (nouvelles sessions, plan, objectifs) puis renvoie la liste */
  refreshSessions(): Promise<AvailableSession[]>
  /** notification du bureau (ignorée si la fenêtre a le focus) */
  notify(title: string, body: string): void
  /** fait clignoter la fenêtre dans la barre des tâches tant qu'une alerte n'est pas acquittée */
  attention(on: boolean): void
  /**
   * Ouvre un fichier dans VS Code (canal `neural:open-file`) : le renderer n'envoie qu'un chemin et une ligne ; le
   * processus principal rejette un chemin non absolu et construit lui-même le lien `vscode://file/…`.
   */
  openFile(path: string, line?: number): void
  /**
   * Texte complet et sortie d'une commande (canal `neural:command-detail`), lus à la demande par le processus principal
   * pour l'affichage seulement. Le renderer n'envoie que deux identifiants ; les options (`commands.details`,
   * `commands.maxLines`) viennent du fichier de configuration. Réponse à valider (`isCommandDetail`) avant affichage.
   */
  commandDetail(sessionId: string, callId: string): Promise<unknown>
  /**
   * Processus candidats à l'arrêt (canal `neural:process-candidates`), relevés à la demande par le principal. Le
   * renderer n'envoie que des identifiants ; chaque candidat porte un jeton à usage unique. `commands.stop` est lu dans
   * le fichier de configuration. Réponse à valider avant affichage (`CandidatesResult`).
   */
  processCandidates(sessionId: string, target: StopTarget, all?: boolean): Promise<unknown>
  /**
   * Arrête les processus confirmés (canal `neural:process-stop`) : seulement des jetons reçus de `processCandidates`
   * (au plus 50) ; le principal refait un relevé et n'arrête rien si un processus a changé. Réponse : `StopReport`.
   */
  stopProcesses(tokens: string[]): Promise<unknown>
  ready(): void
  toggleFullscreen(): void
  minimize(): void
  close(): void
}
