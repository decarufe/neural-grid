import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { CLAUDE_PREFIX, type NeuralEvent } from '../shared/types'
import { classifyTool, truncate, withPaths, type Classified } from './classify'
import { projectName } from './normalize'
import { todosFromList } from './todos'

/**
 * Transcripts Claude Code : `<racine>/projects/<dossier projet>/<uuid>.jsonl`, sous-agents dans
 * `<uuid>/subagents/agent-<id>.jsonl` (+ `.meta.json`). Format interne à Claude Code : tout ce qui n'est pas reconnu
 * est ignoré, et seules des métadonnées sont lues (jamais le texte, le raisonnement, les arguments ni les résultats).
 */

/** Dossier de configuration de Claude Code : `$CLAUDE_CONFIG_DIR`, sinon `~/.claude`. */
export function claudeRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
}

export interface ClaudeFile {
  /** identifiant préfixé (`cc:<uuid>`) */
  id: string
  uuid: string
  file: string
  mtime: number
  size: number
  /** dossier des transcripts de sous-agents (`<dossier projet>/<uuid>/subagents`), qui peut ne pas exister */
  subDir: string
}

async function dirs(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => join(dir, d.name))
  } catch {
    return []
  }
}

/** Liste les transcripts de session (`projects/*\/*.jsonl`). */
export async function listClaudeFiles(root: string): Promise<ClaudeFile[]> {
  const entries: string[] = []
  for (const proj of await dirs(join(root, 'projects'))) {
    try {
      for (const d of await fs.readdir(proj, { withFileTypes: true }))
        if (d.isFile() && d.name.endsWith('.jsonl')) entries.push(join(proj, d.name))
    } catch {
      /* dossier disparu */
    }
  }
  const out = await Promise.all(
    entries.map(async (file): Promise<ClaudeFile | null> => {
      try {
        const st = await fs.stat(file)
        const uuid = basename(file, '.jsonl')
        return { id: CLAUDE_PREFIX + uuid, uuid, file, mtime: st.mtimeMs, size: st.size, subDir: join(file, '..', uuid, 'subagents') }
      } catch {
        return null
      }
    })
  )
  return out.filter((x): x is ClaudeFile => x !== null)
}

const META_HEAD = 256 * 1024
const META_TAIL = 64 * 1024

/** Dossier de travail (premier `cwd`) et titre (dernier `aiTitle`), lus en tête (256 Kio) et en fin (64 Kio) de fichier. */
export async function readClaudeMeta(file: string): Promise<{ cwd: string; title: string }> {
  let cwd = ''
  let title = ''
  try {
    const h = await fs.open(file, 'r')
    try {
      const size = (await h.stat()).size
      const chunks = [await readAt(h, 0, Math.min(size, META_HEAD))]
      if (size > META_HEAD) {
        const from = Math.max(META_HEAD, size - META_TAIL)
        chunks.push(await readAt(h, from, size - from))
      }
      for (const text of chunks)
        for (const line of text.split(/\r?\n/)) {
          const wantsCwd = !cwd && line.includes('"cwd"')
          const wantsTitle = line.includes('"ai-title"')
          if (!wantsCwd && !wantsTitle) continue
          const o = parseObject(line)
          if (!o) continue // ligne coupée aux bords des blocs lus
          if (wantsCwd && typeof o.cwd === 'string' && o.cwd) cwd = o.cwd
          if (o.type === 'ai-title' && typeof o.aiTitle === 'string') title = o.aiTitle
        }
    } finally {
      await h.close()
    }
  } catch {
    /* fichier absent ou illisible */
  }
  return { cwd, title: title.length > 90 ? title.slice(0, 89) + '…' : title }
}

async function readAt(h: fs.FileHandle, position: number, length: number): Promise<string> {
  const buf = Buffer.alloc(length)
  const { bytesRead } = await h.read(buf, 0, length, position)
  return buf.subarray(0, bytesRead).toString('utf8')
}

export interface ClaudeAgentMeta {
  agentId: string
  name: string
  /** appel `Agent` / `Task` du parent qui a lancé ce sous-agent */
  toolUseId?: string
  model?: string
}

const AGENT_FILE = /^agent-(.+)\.jsonl$/

/** Transcripts de sous-agents d'une session (`agent-<id>.jsonl`), avec les métadonnées de `agent-<id>.meta.json`. */
export async function listClaudeAgents(subDir: string): Promise<{ file: string; meta: ClaudeAgentMeta }[]> {
  let names: string[] = []
  try {
    names = await fs.readdir(subDir)
  } catch {
    return []
  }
  const out: { file: string; meta: ClaudeAgentMeta }[] = []
  for (const n of names) {
    const m = AGENT_FILE.exec(n)
    if (!m) continue
    const agentId = m[1]
    let raw: Record<string, unknown> = {}
    try {
      raw = parseObject(await fs.readFile(join(subDir, `agent-${agentId}.meta.json`), 'utf8')) ?? {}
    } catch {
      /* pas de métadonnées */
    }
    const toolUseId = str(raw.toolUseId)
    const model = str(raw.model)
    out.push({
      file: join(subDir, n),
      meta: {
        agentId,
        name: truncate(str(raw.agentType) ?? str(raw.description) ?? 'agent', 40),
        ...(toolUseId ? { toolUseId } : {}),
        ...(model ? { model } : {})
      }
    })
  }
  return out
}

type ToolInfo = Classified & { tool: string; model?: string; bySkill: string }

/** Au-delà de cet écart entre deux lignes d'un même fil (reprise, compaction), aucun intervalle n'est compté. */
const MAX_GAP_MS = 600_000

const COMMAND_NAME = /<command-name>\/?([^<]+)<\/command-name>/

/** Convertit les lignes d'un transcript Claude Code (session et sous-agents) en NeuralEvent (métadonnées uniquement). */
export class ClaudeParser {
  private started = false
  /** Premier dossier de travail vu (fil principal ou sous-agent) : base des chemins relatifs des outils */
  private cwd = ''
  private model = ''
  /** `message.id` dont les tokens ont déjà été comptés (une réponse s'étale sur plusieurs lignes) */
  private seen = new Set<string>()
  /** callId → infos du start, pour compléter le `tool end` */
  private calls = new Map<string, ToolInfo>()
  /** commande `/X` en attente d'une réponse attribuée au skill `X` */
  private pendingCommand: string | null = null
  /** callId de l'appel `Agent` → agentId */
  private agentByTool = new Map<string, string>()
  /** callId dont le résultat a été vu */
  private endedTools = new Set<string>()
  private agents = new Map<string, { name: string; ended: boolean }>()
  /** fil (`''` pour le fil principal, sinon `agentId`) → fin de sa dernière ligne lue */
  private marks = new Map<string, number>()

  constructor(private sessionId: string) {}

  /** `agentId` : identifiant du sous-agent quand la ligne vient de son transcript. Ligne illisible → aucun événement. */
  parse(line: string, agentId?: string): NeuralEvent[] {
    const o = parseObject(line)
    if (!o || (o.type !== 'user' && o.type !== 'assistant')) return []
    const out: NeuralEvent[] = []
    if (!this.cwd && typeof o.cwd === 'string') this.cwd = o.cwd
    const ts = (typeof o.timestamp === 'string' && Date.parse(o.timestamp)) || Date.now()
    const agent = agentId ?? (o.isSidechain === true ? str(o.agentId) : undefined)
    const msg = o.message && typeof o.message === 'object' ? (o.message as Record<string, unknown>) : {}

    // La session et le modèle courant sont ceux du fil principal (un sous-agent peut avoir son dossier et son modèle).
    if (!agent && !this.started && typeof o.cwd === 'string' && o.cwd) {
      this.started = true
      out.push({ kind: 'session', sessionId: this.sessionId, ts, cwd: o.cwd, project: projectName(o.cwd), version: str(o.version) ?? '' })
    }
    if (o.type === 'user') this.user(out, o, msg, ts, agent)
    else this.assistant(out, o, msg, ts, agent)
    this.span(out, o.type === 'assistant' ? msg.content : undefined, ts, agent)
    return out
  }

  /**
   * Chaque bloc d'une réponse est écrit sur sa propre ligne, à l'heure où il se termine : l'intervalle `[repère, ts]`
   * d'une ligne `assistant` est de la réflexion (bloc `thinking`) ou de l'envoi/réception (`text`, `tool_use`).
   * Aucun contenu n'est lu au-delà du type des blocs.
   */
  private span(out: NeuralEvent[], content: unknown, ts: number, agent?: string) {
    const key = agent ?? ''
    const mark = this.marks.get(key)
    if (mark !== undefined && ts > mark && ts - mark <= MAX_GAP_MS) {
      const types = Array.isArray(content) ? content.filter(isObject).map((b) => b.type) : []
      const activity = types.includes('thinking') || types.includes('redacted_thinking') ? 'think' : types.includes('text') || types.includes('tool_use') ? 'io' : undefined
      if (activity) out.push({ kind: 'span', sessionId: this.sessionId, ts, activity, start: mark, ...(agent ? { agentId: agent } : {}) })
    }
    this.marks.set(key, Math.max(mark ?? 0, ts))
  }

  /** Sous-agent découvert sur le disque : `subagent start` au premier appel, `subagent end` si son appel est déjà terminé. */
  linkAgent(meta: ClaudeAgentMeta, ts: number): NeuralEvent[] {
    if (this.agents.has(meta.agentId)) return []
    this.agents.set(meta.agentId, { name: meta.name, ended: false })
    const out: NeuralEvent[] = [
      { kind: 'subagent', sessionId: this.sessionId, ts, phase: 'start', agentId: meta.agentId, name: meta.name, ...(meta.model ? { model: meta.model } : {}) }
    ]
    if (meta.toolUseId) {
      this.agentByTool.set(meta.toolUseId, meta.agentId)
      if (this.endedTools.has(meta.toolUseId)) this.endAgent(out, meta.agentId, ts)
    }
    return out
  }

  private user(out: NeuralEvent[], o: Record<string, unknown>, msg: Record<string, unknown>, ts: number, agent?: string) {
    const content = msg.content
    const blocks = Array.isArray(content) ? content.filter(isObject) : []
    const results = blocks.filter((b) => b.type === 'tool_result')
    if (results.length) {
      for (const b of results) this.toolEnd(out, b, ts, agent)
      return
    }
    // Expansion de skill / rappels (isMeta), résumé de compaction et consigne d'un sous-agent : pas un message de l'utilisateur.
    if (o.isMeta === true || o.isCompactSummary === true || agent) return
    const text = typeof content === 'string' ? content : blocks.find((b) => b.type === 'text' && typeof b.text === 'string')?.text
    if (typeof text !== 'string') return
    out.push({ kind: 'user', sessionId: this.sessionId, ts })
    const m = COMMAND_NAME.exec(text)
    this.pendingCommand = m ? m[1].trim() || null : null
  }

  private assistant(out: NeuralEvent[], o: Record<string, unknown>, msg: Record<string, unknown>, ts: number, agent?: string) {
    const sessionId = this.sessionId
    const model = str(msg.model) ?? ''
    const attribution = str(o.attributionSkill)
    const bySkill = attribution ?? ''
    const withAgent = agent ? { agentId: agent } : {}

    if (this.pendingCommand && attribution === this.pendingCommand) {
      out.push({ kind: 'skill', sessionId, ts, name: truncate(this.pendingCommand, 60), trigger: 'user' })
      this.pendingCommand = null
    }
    if (!agent && model && model !== '<synthetic>' && model !== this.model) {
      this.model = model
      const effort = str(o.effort)
      out.push({ kind: 'model', sessionId, ts, model, ...(effort ? { effort } : {}) })
    }
    const id = str(msg.id)
    const u = isObject(msg.usage) ? msg.usage : undefined
    if (id && u && !this.seen.has(id)) {
      this.seen.add(id)
      const cacheWrite = num(u.cache_creation_input_tokens)
      const cacheRead = num(u.cache_read_input_tokens)
      out.push({
        kind: 'usage',
        sessionId,
        ts,
        model: model || 'unknown',
        input: num(u.input_tokens) + cacheWrite + cacheRead,
        output: num(u.output_tokens),
        cacheRead,
        cacheWrite,
        cacheWrite1h: isObject(u.cache_creation) ? num(u.cache_creation.ephemeral_1h_input_tokens) : 0,
        reasoning: 0,
        nanoAiu: 0,
        premium: 0,
        durationMs: 0,
        maxPrompt: 0,
        bySkill,
        ...withAgent
      })
    }

    const blocks = Array.isArray(msg.content) ? msg.content.filter(isObject) : []
    for (const b of blocks) {
      if (b.type !== 'tool_use') continue
      const callId = str(b.id)
      const name = str(b.name)
      if (!callId || !name) continue
      const info: ToolInfo = { tool: name, ...withPaths(classifyTool(name, b.input), this.cwd), model: model || undefined, bySkill }
      this.calls.set(callId, info)
      out.push({ kind: 'tool', sessionId, ts, phase: 'start', callId, ...info, ...withAgent })
      const input = isObject(b.input) ? b.input : {}
      if (name === 'Skill') {
        const skill = str(input.skill)
        if (skill) out.push({ kind: 'skill', sessionId, ts, name: truncate(skill, 60), trigger: 'agent', ...withAgent })
      } else if (name === 'TodoWrite' && !agent) {
        // la liste d'un sous-agent ne remplace pas celle de la session
        out.push({ kind: 'todos', sessionId, ts, items: todosFromList(input.todos) })
      }
    }
  }

  private toolEnd(out: NeuralEvent[], b: Record<string, unknown>, ts: number, agent?: string) {
    const callId = str(b.tool_use_id)
    if (!callId) return
    this.endedTools.add(callId)
    const info = this.calls.get(callId)
    if (info) {
      this.calls.delete(callId)
      out.push({ kind: 'tool', sessionId: this.sessionId, ts, phase: 'end', callId, success: b.is_error !== true, ...info, ...(agent ? { agentId: agent } : {}) })
    }
    const agentId = this.agentByTool.get(callId)
    if (agentId) this.endAgent(out, agentId, ts)
  }

  private endAgent(out: NeuralEvent[], agentId: string, ts: number) {
    const a = this.agents.get(agentId)
    if (!a || a.ended) return
    a.ended = true
    out.push({ kind: 'subagent', sessionId: this.sessionId, ts, phase: 'end', agentId, name: a.name })
  }
}

function parseObject(line: string): Record<string, unknown> | null {
  try {
    const o: unknown = JSON.parse(line)
    return isObject(o) ? o : null
  } catch {
    return null
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}
