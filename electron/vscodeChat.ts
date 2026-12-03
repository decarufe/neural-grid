import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NeuralEvent } from '../shared/types'
import { classifyTool } from './classify'
import { projectName } from './normalize'
import { todosFromList } from './todos'

/**
 * Sessions Copilot Chat de VS Code. Chaque session est un journal de mutations JSONL :
 * `{kind:0, v}` = instantané complet, `{kind:1, k, v}` = affectation au chemin `k`, `{kind:2, k, v}` = ajout à une liste.
 * Format interne à VS Code : tout ce qui n'est pas reconnu est ignoré.
 */

export const VSC_PREFIX = 'vsc:'

/** Dossiers `User` des installations VS Code (stable et Insiders). Désactivé par NEURAL_VSCODE_CHAT=0. */
export function vscodeUserDirs(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string[] {
  if (env.NEURAL_VSCODE_CHAT === '0') return []
  const base =
    platform === 'win32'
      ? env.APPDATA || join(homedir(), 'AppData', 'Roaming')
      : platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return ['Code', 'Code - Insiders'].map((p) => join(base, p, 'User'))
}

export interface VsChatFile {
  /** identifiant préfixé (`vsc:<uuid>`) */
  id: string
  file: string
  /** dossier `workspaceStorage/<hash>` (absent pour les fenêtres sans dossier) */
  wsDir?: string
  mtime: number
  size: number
}

async function jsonlIn(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((n) => n.endsWith('.jsonl')).map((n) => join(dir, n))
  } catch {
    return []
  }
}

/** Liste tous les journaux de chat présents sur le disque. */
export async function listVsChatFiles(userDirs: string[]): Promise<VsChatFile[]> {
  const entries: { file: string; wsDir?: string }[] = []
  for (const user of userDirs) {
    const ws = join(user, 'workspaceStorage')
    let hashes: string[] = []
    try {
      hashes = await fs.readdir(ws)
    } catch {
      /* pas d'installation */
    }
    for (const h of hashes) for (const file of await jsonlIn(join(ws, h, 'chatSessions'))) entries.push({ file, wsDir: join(ws, h) })
    for (const file of await jsonlIn(join(user, 'globalStorage', 'emptyWindowChatSessions'))) entries.push({ file })
  }
  const out = await Promise.all(
    entries.map(async ({ file, wsDir }): Promise<VsChatFile | null> => {
      try {
        const st = await fs.stat(file)
        return { id: VSC_PREFIX + basename(file, '.jsonl'), file, wsDir, mtime: st.mtimeMs, size: st.size }
      } catch {
        return null
      }
    })
  )
  return out.filter((x): x is VsChatFile => x !== null)
}

/** Dossier ouvert dans la fenêtre VS Code (workspace.json), en chemin local. */
export async function readVsWorkspace(wsDir?: string): Promise<string> {
  if (!wsDir) return ''
  try {
    const j = JSON.parse(await fs.readFile(join(wsDir, 'workspace.json'), 'utf8'))
    const uri = String(j.folder ?? j.workspace ?? j.configuration ?? '')
    if (!uri) return ''
    if (uri.startsWith('file:')) return fileURLToPath(uri)
    return decodeURIComponent(uri.replace(/^[a-z-]+:\/\/[^/]*/i, ''))
  } catch {
    return ''
  }
}

const MAX_TITLE_SCAN = 8 * 1024 * 1024

/** Titre de la session (`customTitle`), si le journal n'est pas trop gros. */
export async function readVsTitle(file: string): Promise<string> {
  try {
    if ((await fs.stat(file)).size > MAX_TITLE_SCAN) return ''
    const text = await fs.readFile(file, 'utf8')
    let title = ''
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes('customTitle')) continue
      try {
        const o = JSON.parse(line)
        if (o.kind === 0 && typeof o.v?.customTitle === 'string') title = o.v.customTitle
        else if (o.kind === 1 && o.k?.length === 1 && o.k[0] === 'customTitle' && typeof o.v === 'string') title = o.v
      } catch {
        /* ligne partielle */
      }
    }
    return title.length > 90 ? title.slice(0, 89) + '…' : title
  } catch {
    return ''
  }
}

/** Nom d'outil VS Code → nom équivalent du CLI, pour réutiliser `classifyTool`. */
export function vsToolName(toolId: string, source?: { type?: string; label?: string; serverLabel?: string }): string {
  const id = toolId || 'unknown'
  if (source?.type === 'mcp') {
    const server = String(source.serverLabel ?? source.label ?? 'mcp').replace(/\s+/g, '-').replace(/_/g, '-')
    return `mcp__${server}__${id.replace(/^mcp_/, '')}`
  }
  const n = id.replace(/^copilot_/, '')
  if (/^(run_?in_?terminal|runInTerminal|get_?terminal_?output|runTask|run_task|runTests|run_tests|send_?to_?terminal|kill_?terminal)$/i.test(n)) return 'run_in_terminal'
  if (/^(replaceString|multiReplaceString|applyPatch|insertEdit|editFile|editNotebook|createFile|createDirectory|createNewJupyterNotebook|vscode_renameSymbol)/i.test(n))
    return 'edit'
  if (/^(readFile|findTextInFiles|findFiles|listDirectory|searchCodebase|searchWorkspaceSymbols|listCodeUsages|getErrors|getChangedFiles|readNotebook|getNotebookSummary|think|tool_search|viewImage)/i.test(n))
    return 'view'
  if (/^(fetchWebPage|fetch|webSearch|openSimpleBrowser|githubRepo|run_playwright_code|read_page|screenshot_page|click_element|open_browser_page|navigate_page|type_in_page)/i.test(n)) return 'web_fetch'
  if (/^(runSubagent|runSubAgent|search_subagent|execution_subagent|subagent)/i.test(n)) return 'task'
  return n
}

/** Outils VS Code dont la cible est un fichier précis (les recherches et listages n'en ont pas). */
const VS_FILE_TOOL = /^(readFile|readNotebook|viewImage|replaceString|multiReplaceString|applyPatch|insertEdit|editFile|editNotebook|createFile)/

/** Premier URI `file:` des `uris` d'un message d'invocation. */
function firstFileUri(msg: any): string | undefined {
  const uris = msg && typeof msg === 'object' ? msg.uris : undefined
  if (!uris || typeof uris !== 'object') return undefined
  return Object.keys(uris).find((k) => k.startsWith('file:'))
}

/**
 * Chemin et ligne du fichier principal d'une invocation d'outil VS Code (métadonnées seulement).
 * Le chemin vient du premier URI `file:` de `invocationMessage.uris`, sinon de `pastTenseMessage.uris` ; la ligne, du fragment (`#12-40`).
 */
export function vsToolPath(p: unknown): { path?: string; line?: number } {
  const part = p && typeof p === 'object' ? (p as any) : {}
  if (!VS_FILE_TOOL.test(String(part.toolId ?? '').replace(/^copilot_/, ''))) return {}
  const raw = firstFileUri(part.invocationMessage) ?? firstFileUri(part.pastTenseMessage)
  if (!raw) return {}
  try {
    const url = new URL(raw)
    let path = decodeURIComponent(url.pathname)
    if (url.hostname) path = `//${url.hostname}${path}`
    else path = path.replace(/^\/(?=[A-Za-z]:)/, '')
    const line = Number(/^#(\d+)/.exec(url.hash)?.[1])
    return { path, ...(Number.isInteger(line) && line >= 1 ? { line } : {}) }
  } catch {
    return {}
  }
}

type ToolInfo = ReturnType<typeof classifyTool> & { tool: string; model?: string }
type Req = { model: string; tools: Map<string, { done: boolean; info: ToolInfo }>; ended: boolean; prompt: number; completion: number; credits: number; ts: number }

/** Convertit les mutations d'un journal de chat VS Code en NeuralEvent (métadonnées uniquement). */
export class VsChatParser {
  private reqs: Req[] = []
  private started = false
  private todoSeen = new Map<string, string>()

  constructor(
    private sessionId: string,
    private cwd: string,
    private mcpServers: () => string[] = () => []
  ) {}

  setCwd(cwd: string) {
    this.cwd = cwd
  }

  parse(line: string): NeuralEvent[] {
    let o: any
    try {
      o = JSON.parse(line)
    } catch {
      return []
    }
    const out: NeuralEvent[] = []
    if (!o || typeof o !== 'object') return out
    const k: unknown[] = Array.isArray(o.k) ? o.k : []
    if (o.kind === 0) {
      const v = o.v ?? {}
      this.reqs = []
      this.todoSeen.clear()
      this.session(out, num(v.creationDate) || Date.now())
      if (Array.isArray(v.requests)) for (const r of v.requests) this.addRequest(out, r)
    } else if (o.kind === 2 && k.length === 1 && k[0] === 'requests') {
      for (const r of arr(o.v)) this.addRequest(out, r)
    } else if (k[0] === 'requests' && typeof k[1] === 'number') {
      const r = this.reqs[k[1]]
      if (!r) return out
      const field = k[2]
      if (k.length === 3 && field === 'response') this.response(out, r, arr(o.v))
      else if (k.length === 3 && o.kind === 1) this.update(out, r, String(field), o.v)
    }
    return out
  }

  private session(out: NeuralEvent[], ts: number) {
    if (this.started) return
    this.started = true
    out.push({ kind: 'session', sessionId: this.sessionId, ts, cwd: this.cwd, project: projectName(this.cwd), version: 'vscode' })
  }

  private addRequest(out: NeuralEvent[], raw: any) {
    if (!raw || typeof raw !== 'object') return
    const ts = num(raw.timestamp) || Date.now()
    this.session(out, ts)
    const r: Req = { model: String(raw.modelId ?? ''), tools: new Map(), ended: false, prompt: 0, completion: 0, credits: 0, ts }
    this.reqs.push(r)
    const sessionId = this.sessionId
    if (!raw.isSystemInitiated) out.push({ kind: 'user', sessionId, ts })
    if (r.model) out.push({ kind: 'model', sessionId, ts, model: r.model })
    out.push({ kind: 'turn', sessionId, ts, phase: 'start' })
    if (Array.isArray(raw.response)) this.response(out, r, raw.response)
    for (const f of ['promptTokens', 'completionTokens', 'copilotCredits', 'modelState', 'result'])
      if (raw[f] !== undefined) this.update(out, r, f, raw[f])
  }

  private response(out: NeuralEvent[], r: Req, parts: any[]) {
    for (const p of parts) {
      if (!p || (p.kind !== 'toolInvocationSerialized' && p.kind !== 'toolInvocation')) continue
      const callId = String(p.toolCallId ?? '')
      if (!callId) continue
      const todoList = p.toolSpecificData?.kind === 'todoList' ? p.toolSpecificData.todoList : undefined
      if (Array.isArray(todoList)) {
        const items = todosFromList(todoList)
        const json = JSON.stringify(items)
        if (this.todoSeen.get(callId) !== json) {
          this.todoSeen.set(callId, json)
          out.push({ kind: 'todos', sessionId: this.sessionId, ts: num(p.startedAt) || r.ts, items })
        }
      }
      const tool = vsToolName(String(p.toolId ?? ''), p.source)
      // Ligne de commande du terminal : même libellé tronqué et même détection compilation / tests que les autres sources
      const original = p.toolSpecificData?.commandLine?.original
      const args = typeof original === 'string' ? { command: original } : undefined
      const info = { tool, ...classifyTool(tool, args, this.mcpServers()), ...vsToolPath(p), model: r.model || undefined }
      const sessionId = this.sessionId
      if (!r.tools.has(callId)) {
        r.tools.set(callId, { done: false, info })
        out.push({ kind: 'tool', sessionId, ts: num(p.startedAt) || r.ts, phase: 'start', callId, ...info })
      }
      const t = r.tools.get(callId)!
      if (p.isComplete && !t.done) {
        t.done = true
        // Le message au passé (`pastTenseMessage`) n'arrive parfois qu'à la fin : il peut apporter le chemin.
        if (!t.info.path) t.info = { ...t.info, ...vsToolPath(p) }
        const success = !(p.isConfirmed && p.isConfirmed.type === 0) && p.resultDetails?.isError !== true
        out.push({ kind: 'tool', sessionId, ts: num(p.completedAt) || Date.now(), phase: 'end', callId, success, ...t.info })
      }
    }
  }

  private update(out: NeuralEvent[], r: Req, field: string, v: any) {
    if (field === 'promptTokens') r.prompt = num(v)
    else if (field === 'completionTokens') r.completion = num(v)
    else if (field === 'copilotCredits') r.credits = num(v)
    else if (field === 'modelState' && v && num(v.value) > 0) this.end(out, r, num(v.completedAt) || Date.now())
    else if (field === 'result' && v && typeof v === 'object') this.end(out, r, r.ts + num(v.timings?.totalElapsed))
  }

  private end(out: NeuralEvent[], r: Req, ts: number) {
    if (r.ended) return
    r.ended = true
    const sessionId = this.sessionId
    // Outils restés ouverts (annulation) : on les ferme pour ne pas laisser de nœuds actifs
    for (const [callId, t] of r.tools)
      if (!t.done) {
        t.done = true
        out.push({ kind: 'tool', sessionId, ts, phase: 'end', callId, success: false, ...t.info })
      }
    out.push({
      kind: 'usage',
      sessionId,
      ts,
      model: r.model || 'unknown',
      input: r.prompt,
      output: r.completion,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      nanoAiu: 0,
      premium: r.credits,
      durationMs: Math.max(0, ts - r.ts),
      maxPrompt: 0
    })
    out.push({ kind: 'turn', sessionId, ts, phase: 'end' })
  }
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function arr(v: unknown): any[] {
  return Array.isArray(v) ? v : []
}
