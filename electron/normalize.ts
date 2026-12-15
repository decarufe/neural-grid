import type { NeuralEvent, RunKind } from '../shared/types'
import { classifyTool, truncate, withPaths } from './classify'

type Raw = { type?: string; data?: any; timestamp?: string; agentId?: string }

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

export function projectName(cwd: string): string {
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts[parts.length - 1] || cwd || 'session'
}

/** Décision d'une permission Copilot (`approved…`, `denied…`, `cancelled`), ou undefined si inconnue. */
function permissionDecision(kind: unknown): 'approved' | 'denied' | 'cancelled' | undefined {
  if (typeof kind !== 'string') return undefined
  if (kind.startsWith('approved')) return 'approved'
  if (kind.startsWith('denied')) return 'denied'
  return kind === 'cancelled' ? 'cancelled' : undefined
}

export interface NormalizeContext {
  sessionId: string
  mcpServers: string[]
  /** Dossier de travail de la session, pour résoudre les chemins relatifs des outils */
  cwd: string
  /** toolCallId → infos du start, pour enrichir l'événement de fin */
  pending: Map<string, { tool: string; category: any; group: string; label: string; commands?: string[]; files?: string[]; path?: string; line?: number; run?: RunKind; model?: string; skill?: string }>
}

export function createContext(sessionId: string, mcpServers: string[], cwd = ''): NormalizeContext {
  return { sessionId, mcpServers, cwd, pending: new Map() }
}

/**
 * Convertit un événement brut d'events.jsonl en NeuralEvent.
 * Seules des métadonnées sont conservées : jamais de contenu de message ni de résultat d'outil.
 */
export function normalize(raw: Raw, ctx: NormalizeContext): NeuralEvent | null {
  if (!raw || typeof raw.type !== 'string') return null
  const d = raw.data ?? {}
  const ts = raw.timestamp ? Date.parse(raw.timestamp) || Date.now() : Date.now()
  const sessionId = ctx.sessionId
  const agentId = typeof raw.agentId === 'string' ? raw.agentId : undefined

  switch (raw.type) {
    case 'session.start':
    case 'session.resume': {
      const cwd = String(d.context?.cwd ?? d.cwd ?? '')
      if (cwd) ctx.cwd = cwd
      return { kind: 'session', sessionId, ts, cwd, project: projectName(cwd), version: String(d.copilotVersion ?? '') }
    }
    case 'session.model_change':
      if (!d.newModel) return null
      return { kind: 'model', sessionId, ts, model: String(d.newModel), effort: d.reasoningEffort ? String(d.reasoningEffort) : undefined }
    case 'session.shutdown':
      // Rien de `data` n'est lu : seul le type d'événement marque la fin.
      return { kind: 'end', sessionId, ts, reason: 'shutdown' }
    case 'permission.requested':
    case 'permission.completed': {
      const requestId = String(d.requestId ?? '')
      if (!requestId) return null
      if (raw.type === 'permission.requested') return { kind: 'wait', sessionId, ts, phase: 'start', reason: 'permission', requestId }
      // Seuls le type de décision (`result.kind`) et sa source (`decisionSource`) sont lus.
      const decision = permissionDecision(d.result?.kind)
      return {
        kind: 'wait', sessionId, ts, phase: 'end', reason: 'permission', requestId,
        ...(decision ? { decision } : {}),
        ...(d.decisionSource === 'human_response' ? { byUser: true as const } : {})
      }
    }
    case 'session.task_complete':
      return { kind: 'done', sessionId, ts, success: d.success !== false }
    case 'session.mode_changed': {
      const m = d.newMode
      if (m !== 'interactive' && m !== 'plan' && m !== 'autopilot') return null
      return { kind: 'mode', sessionId, ts, mode: m }
    }
    case 'user.message':
      return { kind: 'user', sessionId, ts }
    case 'assistant.turn_start':
      return { kind: 'turn', sessionId, ts, phase: 'start', agentId }
    case 'assistant.turn_end':
      return { kind: 'turn', sessionId, ts, phase: 'end', agentId }
    case 'session.usage_record': {
      const u = d.usage ?? {}
      return {
        kind: 'usage',
        sessionId,
        ts,
        model: String(u.model ?? u.responseModel ?? 'unknown'),
        input: num(u.inputTokens),
        output: num(u.outputTokens),
        cacheRead: num(u.cacheReadTokens),
        cacheWrite: num(u.cacheWriteTokens),
        reasoning: num(u.reasoningTokens),
        nanoAiu: num(u.copilotUsage?.totalNanoAiu),
        premium: num(u.cost),
        durationMs: num(u.duration),
        maxPrompt: num(u.maxPromptTokens),
        agentId
      }
    }
    case 'session.usage_checkpoint': {
      const snap = d.accountingSnapshot ?? {}
      const cc = snap.codeChanges ?? {}
      return {
        kind: 'checkpoint',
        sessionId,
        ts,
        totalNanoAiu: num(d.totalNanoAiu ?? snap.totalNanoAiu),
        premiumRequests: num(d.totalPremiumRequests ?? snap.totalPremiumRequestCost),
        linesAdded: num(cc.linesAdded),
        linesRemoved: num(cc.linesRemoved),
        filesModified: num(cc.filesModifiedCount)
      }
    }
    case 'tool.execution_start': {
      const c = withPaths(classifyTool(String(d.toolName ?? ''), d.arguments, ctx.mcpServers), ctx.cwd)
      const callId = String(d.toolCallId ?? '')
      const info = { tool: String(d.toolName ?? ''), ...c, model: d.model ? String(d.model) : undefined }
      if (callId) ctx.pending.set(callId, info)
      return { kind: 'tool', sessionId, ts, phase: 'start', callId, agentId, ...info }
    }
    case 'tool.execution_complete': {
      const callId = String(d.toolCallId ?? '')
      const info = ctx.pending.get(callId)
      if (!info) return null
      ctx.pending.delete(callId)
      return { kind: 'tool', sessionId, ts, phase: 'end', callId, agentId, success: d.success !== false, ...info }
    }
    case 'skill.invoked':
    case 'skill.invoked_ref': {
      // Seuls le nom, le déclencheur et la source sont lus : jamais `content`, `description` ni `path`.
      const name = typeof d.name === 'string' ? truncate(d.name, 60) : ''
      if (!name) return null
      const source = typeof d.source === 'string' && d.source ? truncate(d.source, 24) : undefined
      return {
        kind: 'skill',
        sessionId,
        ts,
        name,
        trigger: d.trigger === 'user-invoked' ? 'user' : 'agent',
        ...(source ? { source } : {}),
        ...(agentId ? { agentId } : {})
      }
    }
    case 'subagent.started':
      return {
        kind: 'subagent',
        sessionId,
        ts,
        phase: 'start',
        agentId: String(raw.agentId ?? d.toolCallId ?? ''),
        name: String(d.agentDisplayName ?? d.agentName ?? 'agent'),
        model: d.model ? String(d.model) : undefined
      }
    case 'subagent.completed':
    case 'subagent.failed':
      return {
        kind: 'subagent',
        sessionId,
        ts,
        phase: 'end',
        agentId: String(raw.agentId ?? d.toolCallId ?? ''),
        name: String(d.agentDisplayName ?? d.agentName ?? 'agent')
      }
    default:
      return null
  }
}
