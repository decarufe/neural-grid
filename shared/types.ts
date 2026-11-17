// Types partagés entre le processus principal (Electron) et le renderer.

export type Category = 'command' | 'edit' | 'read' | 'skill' | 'mcp' | 'subagent' | 'web' | 'system'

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
      /** Fichiers touchés (éditions) */
      files?: string[]
      agentId?: string
      /** Modèle qui a émis l'appel */
      model?: string
      success?: boolean
    })
  | (Base & { kind: 'subagent'; phase: 'start' | 'end'; agentId: string; name: string; model?: string })

export interface SessionInfo {
  id: string
  cwd: string
  project: string
  lastActivity: number
  active: boolean
  dormant: boolean
  demo: boolean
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

export interface NeuralApi {
  onEvents(cb: (events: NeuralEvent[]) => void): () => void
  onSessions(cb: (sessions: SessionInfo[]) => void): () => void
  onProgress(cb: (p: ProgressInfo) => void): () => void
  onMode(cb: (mode: 'live' | 'demo') => void): () => void
  setMode(mode: 'auto' | 'demo'): void
  setDemoSpeed(speed: number): void
  ready(): void
  toggleFullscreen(): void
  minimize(): void
  close(): void
}
