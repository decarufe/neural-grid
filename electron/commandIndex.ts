import type { CommandRef, LineRef, NeuralEvent } from '../shared/types'
import { isCommandCall } from '../shared/command-kind'
import type { TailLine } from './tail'

/** Nombre maximal de commandes gardées par session : au-delà, la plus ancienne sort. */
export const COMMAND_INDEX_MAX = 2000

/**
 * Emplacements des commandes d'une session (fichier, octet, longueur des lignes), sans aucun contenu.
 * Sert à relire à la demande le texte complet et la sortie d'une commande ; ne quitte jamais le processus principal.
 */
export class CommandIndex {
  /** Ordre d'insertion = ordre d'arrivée : la première entrée est la plus ancienne. */
  private readonly entries = new Map<string, CommandRef>()
  /** shellId → dernier résultat `read_*` de ce shell, avec l'identifiant de cette lecture */
  private readonly shellOutputs = new Map<string, { ref: LineRef; readId: string }>()
  /** appels dont le début a été vu (avec ou sans emplacement) */
  private readonly started = new Set<string>()

  constructor(
    private readonly source: CommandRef['source'],
    private readonly max = COMMAND_INDEX_MAX
  ) {}

  /** `ref` absent : la ligne ne porte pas l'appel, seule la date est notée. */
  start(callId: string, ref: LineRef | undefined, since: number, agentId?: string, label?: string): void {
    const e = this.entry(callId, since)
    e.since = since
    if (ref) e.start = ref
    this.started.add(callId)
    if (agentId) e.agentId = agentId
    if (label) e.label = label
  }

  /** Crée l'entrée si le début n'a pas été vu (journal rejoué à partir du milieu). */
  end(callId: string, ref: LineRef | undefined, ts: number): void {
    const e = this.entry(callId, ts)
    // Entrée créée par `setShell` (since 0) sans début vu : la fin est la seule date connue
    if (!this.started.has(callId) && e.since <= 0) e.since = ts
    if (ref) e.end = ref
    e.endTs = ts
  }

  setShell(callId: string, shellId: string): void {
    // L'entrée est créée au besoin : la ligne brute peut précéder l'événement normalisé
    this.entry(callId, 0).shellId = shellId
  }

  shellRead(shellId: string, ref: LineRef, readCallId: string): void {
    this.shellOutputs.set(shellId, { ref, readId: readCallId })
  }

  get(callId: string): CommandRef | undefined {
    const e = this.entries.get(callId)
    if (!e) return undefined
    const out = this.shellOutputs.get(e.shellId ?? '')
    return { ...e, ...(out ? { shellOutput: out.ref, shellReadId: out.readId } : {}) }
  }

  /** Commandes dont le début est connu et pas la fin, de la plus ancienne à la plus récente. */
  running(): CommandRef[] {
    return [...this.entries.keys()]
      .map((id) => this.get(id)!)
      .filter((e) => this.started.has(e.callId) && e.endTs === undefined)
      .sort((a, b) => a.since - b.since)
  }

  private entry(callId: string, since: number): CommandRef {
    let e = this.entries.get(callId)
    if (!e) {
      e = { callId, source: this.source, since }
      this.entries.set(callId, e)
      if (this.entries.size > this.max) {
        const oldest = this.entries.keys().next().value as string
        this.entries.delete(oldest)
        this.started.delete(oldest)
      }
    }
    return e
  }
}

/**
 * Note la position de la ligne pour chaque commande (`isCommandCall`) qu'elle a produite. Une ligne qui ne contient pas
 * l'identifiant de l'appel (fin forcée d'un outil resté ouvert sous VS Code) ne donne que la date, sans emplacement.
 */
export function indexEvents(idx: CommandIndex, line: TailLine, file: string, events: readonly NeuralEvent[]): void {
  const ref: LineRef = { file, offset: line.offset, length: line.length }
  for (const e of events) {
    if (e.kind !== 'tool' || !e.callId || !isCommandCall(e)) continue
    const at = line.text.includes(e.callId) ? ref : undefined
    if (e.phase === 'start') idx.start(e.callId, at, e.ts, e.agentId, e.label)
    else idx.end(e.callId, at, e.ts)
  }
}

/**
 * Copilot CLI : lie une commande asynchrone à son shell (`arguments.shellId`, `mode: 'async'`) et note la ligne du
 * dernier résultat des lectures `read_*` de ce shell. `readCalls` : toolCallId d'une lecture → shellId.
 */
export function indexCopilotRaw(idx: CommandIndex, raw: unknown, ref: LineRef, readCalls: Map<string, string>): void {
  if (!raw || typeof raw !== 'object') return
  const o = raw as { type?: unknown; data?: unknown }
  const d = o.data && typeof o.data === 'object' ? (o.data as Record<string, unknown>) : undefined
  if (!d) return
  const callId = typeof d.toolCallId === 'string' ? d.toolCallId : ''
  if (!callId) return
  if (o.type === 'tool.execution_start') {
    const a = d.arguments && typeof d.arguments === 'object' ? (d.arguments as Record<string, unknown>) : {}
    if (typeof a.shellId !== 'string' || !a.shellId) return
    if (typeof d.toolName === 'string' && d.toolName.startsWith('read_')) readCalls.set(callId, a.shellId)
    else if (a.mode === 'async') idx.setShell(callId, a.shellId)
  } else if (o.type === 'tool.execution_complete') {
    const shellId = readCalls.get(callId)
    if (shellId === undefined) return
    readCalls.delete(callId)
    idx.shellRead(shellId, ref, callId)
  }
}
