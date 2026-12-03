// Suivi des travaux en cours d'une session (commandes, outils, sous-agents), partagé entre le processus principal et le renderer.
import type { Category, NeuralEvent } from './types'

/** Outils par lesquels l'agent pose une question et attend la réponse de l'utilisateur : ce n'est pas du travail. */
export const QUESTION_TOOLS = /^(ask_user|vscode_askQuestions)$/i

/** Au-delà, un appel d'outil sans fin connue (session plantée, abandon) n'est plus considéré « en cours ». */
export const TOOL_STALE_MS = 60 * 60_000
/** Idem pour un sous-agent, qui peut légitimement travailler longtemps. */
export const AGENT_STALE_MS = 3 * 3_600_000
/** Un outil n'est affiché qu'après ce délai : les lectures et éditions éclair ne font pas scintiller l'affichage. */
export const SHOW_AFTER_MS = 2_000

export type RunningKind = 'subagent' | 'command' | 'tool'

/** Icône d'un travail en cours, partagée par la TUI et le dashboard. */
export const RUN_ICON: Record<RunningKind, string> = { subagent: '◈', command: '❯', tool: '⚙' }

export interface RunningItem {
  /** callId de l'outil ou agentId du sous-agent */
  id: string
  kind: RunningKind
  /** catégorie de l'outil (sous-agent : 'subagent') */
  category: Category
  /** libellé lisible : nom du sous-agent, commande tronquée, outil… */
  label: string
  since: number
  /** sous-agent qui a lancé l'outil, s'il y en a un */
  agentId?: string
  /** chemin absolu du fichier principal de l'appel, repris du `tool start` */
  path?: string
  /** ligne de départ dans ce fichier, si l'outil en donne une */
  line?: number
}

export interface RunningCounts {
  subagents: number
  commands: number
  tools: number
}

/**
 * Travaux en cours d'une session : appels d'outils commencés et non terminés, sous-agents lancés et non terminés.
 * Une session qui a du travail en cours n'est pas « en attente » même si son tour principal est fini
 * (commande en arrière-plan, sous-agent qui tourne encore).
 */
export class ActivityTracker {
  private tools = new Map<string, RunningItem>()
  private agents = new Map<string, RunningItem>()

  onEvent(e: NeuralEvent): void {
    if (e.kind === 'tool') {
      if (QUESTION_TOOLS.test(e.tool)) return
      if (e.phase === 'start') {
        if (!e.callId) return
        const kind: RunningKind = e.category === 'command' ? 'command' : e.category === 'subagent' ? 'subagent' : 'tool'
        this.tools.set(e.callId, { id: e.callId, kind, category: e.category, label: e.label || e.tool, since: e.ts, agentId: e.agentId, path: e.path, line: e.line })
        if (this.tools.size > 200) this.tools.delete(this.tools.keys().next().value!)
      } else this.tools.delete(e.callId)
    } else if (e.kind === 'subagent') {
      if (!e.agentId) return
      if (e.phase === 'start') {
        this.agents.set(e.agentId, { id: e.agentId, kind: 'subagent', category: 'subagent', label: e.name, since: e.ts })
        if (this.agents.size > 100) this.agents.delete(this.agents.keys().next().value!)
      } else {
        this.agents.delete(e.agentId)
        // L'appel `task` qui portait ce sous-agent est forcément terminé lui aussi
        this.tools.delete(e.agentId)
        // … ainsi que les outils restés ouverts dans ce sous-agent
        for (const [k, t] of this.tools) if (t.agentId === e.agentId) this.tools.delete(k)
      }
    }
  }

  /** Vrai si un outil ou un sous-agent est en cours (hors entrées périmées). */
  busy(now = Date.now()): boolean {
    for (const a of this.agents.values()) if (now - a.since < AGENT_STALE_MS) return true
    for (const t of this.tools.values()) if (now - t.since < TOOL_STALE_MS) return true
    return false
  }

  /**
   * Travaux à afficher, du plus ancien au plus récent : sous-agents (toujours), puis outils actifs depuis plus de
   * `SHOW_AFTER_MS`. L'appel `task` qui porte un sous-agent connu n'est pas répété.
   */
  list(now = Date.now()): RunningItem[] {
    const out: RunningItem[] = []
    for (const a of this.agents.values()) if (now - a.since < AGENT_STALE_MS) out.push(a)
    for (const t of this.tools.values()) {
      if (this.agents.has(t.id) || now - t.since >= TOOL_STALE_MS) continue
      if (t.kind !== 'subagent' && now - t.since < SHOW_AFTER_MS) continue
      out.push(t)
    }
    return out.sort((a, b) => a.since - b.since)
  }

  /** Nombre de travaux affichables, par nature. */
  counts(now = Date.now()): RunningCounts {
    const c: RunningCounts = { subagents: 0, commands: 0, tools: 0 }
    for (const i of this.list(now)) {
      if (i.kind === 'subagent') c.subagents++
      else if (i.kind === 'command') c.commands++
      else c.tools++
    }
    return c
  }

  /** Identifiants des sous-agents actifs (pour animer leurs neurones). */
  activeAgents(now = Date.now()): string[] {
    return [...this.agents.values()].filter((a) => now - a.since < AGENT_STALE_MS).map((a) => a.id)
  }

  clear(): void {
    this.tools.clear()
    this.agents.clear()
  }
}
