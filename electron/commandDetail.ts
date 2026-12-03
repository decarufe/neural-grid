import { promises as fsp } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import type { CommandDetail, CommandRef, CommandUnavailable, CommandView, LineRef } from '../shared/types'

/*
 * Exception encadrée à « métadonnées seulement » : le texte complet d'une commande et sa sortie sont lus ici, à la
 * demande, pour l'affichage seulement. Rien de ce qui est lu n'est gardé, écrit, journalisé ni envoyé ailleurs qu'à
 * l'appelant ; une erreur est journalisée par son seul code.
 */

/** Plafond d'une ligne lue (au-delà : « trop volumineux »). */
export const LINE_CAP = 8 * 1024 * 1024
/** Recherche de secours : au plus les 64 derniers Mio du fichier. */
export const FALLBACK_WINDOW = 64 * 1024 * 1024
/** Longueur maximale d'une ligne affichée. */
export const LINE_CUT = 1000
/** Lignes du texte de la commande gardées. */
export const COMMAND_MAX_LINES = 200

const CHUNK = 1024 * 1024

/** Journalise une erreur de lecture par son seul code (jamais de chemin ni de contenu). */
function logError(err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code
  console.warn('[neural] lecture de commande impossible :', typeof code === 'string' ? code : 'erreur')
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Lecture positionnelle d'une ligne ; `length > LINE_CAP` → `'trop volumineux'` sans ouvrir ; erreur → `null`. */
export async function readLineAt(ref: LineRef): Promise<string | 'trop volumineux' | null> {
  if (ref.length > LINE_CAP) return 'trop volumineux'
  if (!(ref.offset >= 0) || !(ref.length >= 0)) return null
  let fh: FileHandle | undefined
  try {
    fh = await fsp.open(ref.file, 'r')
    const buf = Buffer.alloc(ref.length)
    let got = 0
    while (got < buf.length) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, ref.offset + got)
      if (!bytesRead) break // fichier tronqué depuis l'indexation
      got += bytesRead
    }
    return buf.subarray(0, got).toString('utf8')
  } catch (err) {
    logError(err)
    return null
  } finally {
    await fh?.close().catch(() => {})
  }
}

/**
 * Parcourt le fichier à rebours, par blocs, sur au plus `window` octets, et rend la dernière ligne qui contient
 * `needle`, se lit en JSON et vérifie `accept`. Les lignes de plus de `LINE_CAP` octets sont ignorées.
 */
export async function findLineBackward(
  file: string,
  needle: string,
  accept: (obj: unknown) => boolean,
  window = FALLBACK_WINDOW
): Promise<unknown | null> {
  const pin = Buffer.from(needle, 'utf8')
  const check = (line: Buffer): { obj: unknown } | undefined => {
    if (line.length > LINE_CAP || !line.includes(pin)) return undefined
    const obj = parse(line.toString('utf8'))
    return obj !== undefined && accept(obj) ? { obj } : undefined
  }
  let fh: FileHandle | undefined
  try {
    fh = await fsp.open(file, 'r')
    const size = (await fh.stat()).size
    const lower = Math.max(0, size - window)
    let pos = size
    /** début d'une ligne dont la fin a déjà été vue (le reste est plus haut dans le fichier) */
    let tail = Buffer.alloc(0)
    /** la ligne en cours dépasse `LINE_CAP` : ses octets sont sautés jusqu'au saut de ligne qui la précède */
    let skip = false
    while (pos > lower) {
      const n = Math.min(CHUNK, pos - lower)
      pos -= n
      const chunk = Buffer.alloc(n)
      let got = 0
      while (got < n) {
        const { bytesRead } = await fh.read(chunk, got, n - got, pos + got)
        if (!bytesRead) break
        got += bytesRead
      }
      const buf = skip ? chunk.subarray(0, got) : Buffer.concat([chunk.subarray(0, got), tail])
      let end = buf.length
      let nl = end > 0 ? buf.lastIndexOf(0x0a, end - 1) : -1
      if (skip) {
        if (nl < 0) continue // toujours dans la ligne géante
        skip = false
        end = nl
        nl = end > 0 ? buf.lastIndexOf(0x0a, end - 1) : -1
      }
      while (nl >= 0) {
        const hit = check(buf.subarray(nl + 1, end))
        if (hit) return hit.obj
        end = nl
        nl = end > 0 ? buf.lastIndexOf(0x0a, end - 1) : -1
      }
      tail = buf.subarray(0, end)
      if (tail.length > LINE_CAP) {
        tail = Buffer.alloc(0)
        skip = true
      }
    }
    // Première ligne du fichier, seulement si la fenêtre l'atteint (sinon elle est coupée)
    if (lower === 0 && !skip && tail.length) return check(tail)?.obj ?? null
    return null
  } catch (err) {
    logError(err)
    return null
  } finally {
    await fh?.close().catch(() => {})
  }
}

/**
 * Retire de la sortie tout ce qui peut agir sur un terminal : fins de ligne normalisées, séquences CSI, OSC (jusqu'à
 * BEL ou ST), DCS/SOS/PM/APC et autres échappements, tabulation → 4 espaces, autres caractères de contrôle C0/C1.
 */
export function cleanText(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\x1b[\]PX^_]|[\u009d\u0090\u0098\u009e\u009f])[^\x07\x1b\u009c\n]*(?:\x07|\x1b\\|\u009c)?/g, '')
    .replace(/(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[ -/]*[0-~]/g, '')
    .replace(/\t/g, '    ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
}

function cutLine(l: string, cut: number): string {
  if (l.length <= cut) return l
  let k = cut - 1
  const c = l.charCodeAt(k - 1)
  if (c >= 0xd800 && c <= 0xdbff) k-- // ne coupe pas une paire de substitution
  return l.slice(0, k) + '…'
}

function splitLines(text: string): string[] {
  if (text === '') return []
  const all = text.split('\n')
  if (all.length > 1 && all[all.length - 1] === '') all.pop()
  return all
}

/** Les `n` dernières lignes, chacune coupée à `cut` caractères, et le nombre de lignes masquées au début. */
export function lastLines(text: string, n: number, cut = LINE_CUT): { lines: string[]; hiddenBefore: number } {
  const all = splitLines(text)
  const keep = Math.min(all.length, Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
  return { lines: all.slice(all.length - keep).map((l) => cutLine(l, cut)), hiddenBefore: all.length - keep }
}

// ——— Extraction : champs exacts de la spec 5.2, et rien d'autre ———

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Claude Code : bloc `type` de la ligne `role` dont `key === callId`. */
function claudeBlock(line: unknown, role: string, type: string, key: string, callId: string): Obj | undefined {
  const o = obj(line)
  if (!o || o.type !== role) return undefined
  const content = obj(o.message)?.content
  if (!Array.isArray(content)) return undefined
  for (const b of content) {
    const block = obj(b)
    if (block && block.type === type && block[key] === callId) return block
  }
  return undefined
}

/** Copilot CLI : `data` de la ligne `type` dont `data.toolCallId === callId`. */
function copilotData(line: unknown, type: string, callId: string): Obj | undefined {
  const o = obj(line)
  const d = obj(o?.data)
  return o && o.type === type && d && d.toolCallId === callId ? d : undefined
}

/** VS Code : objet de profondeur ≤ 12 dont `toolCallId === callId`. */
function vsInvocation(line: unknown, callId: string, depth = 0): Obj | undefined {
  if (depth > 12 || !line || typeof line !== 'object') return undefined
  if (!Array.isArray(line) && (line as Obj).toolCallId === callId) return line as Obj
  for (const v of Array.isArray(line) ? line : Object.values(line)) {
    const hit = vsInvocation(v, callId, depth + 1)
    if (hit) return hit
  }
  return undefined
}

function isStart(source: CommandRef['source'], callId: string, line: unknown): boolean {
  if (source === 'claude') return !!claudeBlock(line, 'assistant', 'tool_use', 'id', callId)
  if (source === 'copilot') return !!copilotData(line, 'tool.execution_start', callId)
  return !!vsInvocation(line, callId)
}

function isEnd(source: CommandRef['source'], callId: string, line: unknown): boolean {
  if (source === 'claude') return !!claudeBlock(line, 'user', 'tool_result', 'tool_use_id', callId)
  if (source === 'copilot') return !!copilotData(line, 'tool.execution_complete', callId)
  // Fin forcée sans emplacement : l'invocation retrouvée doit être terminée, sinon il n'y a pas de résultat à montrer
  return vsInvocation(line, callId)?.isComplete === true
}

/** Ligne reconnue comme appartenant à l'appel (début, fin, ou invocation VS Code même non terminée). */
function isKnown(source: CommandRef['source'], callId: string, line: unknown): boolean {
  return source === 'vscode' ? !!vsInvocation(line, callId) : isStart(source, callId, line) || isEnd(source, callId, line)
}

/** Texte, ou blocs `text` d'une liste ; une image devient `[image]`. */
function resultContent(c: unknown): string | undefined {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return undefined
  const parts: string[] = []
  for (const item of c) {
    const b = obj(item)
    if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text)
    else if (b?.type === 'image') parts.push('[image]')
  }
  return parts.join('\n')
}

/** Stdout puis stderr, séparés par une ligne vide quand les deux existent. */
function joinStreams(stdout: string | undefined, stderr: string | undefined): string | undefined {
  if (stdout === undefined && stderr === undefined) return undefined
  const a = (stdout ?? '').replace(/\r?\n$/, '')
  const b = stderr ?? ''
  return a && b ? a + '\n\n' + b : a || b
}

function copilotOutput(d: Obj | undefined): string | undefined {
  const r = obj(d?.result)
  return str(r?.detailedContent) ?? str(r?.content)
}

export interface Extracted {
  command?: string
  output?: string
  exitCode?: number
  failed?: boolean
  interrupted?: boolean
}

/** Extrait le texte de la commande et sa sortie des lignes de début, de fin et (Copilot asynchrone) du shell. */
export function extract(
  source: CommandRef['source'],
  callId: string,
  startObj: unknown,
  endObj: unknown,
  shellObj?: unknown,
  shellReadId?: string
): Extracted {
  const x: Extracted = {}
  const set = <K extends keyof Extracted>(k: K, v: Extracted[K] | undefined) => {
    if (v !== undefined) x[k] = v
  }
  if (source === 'claude') {
    set('command', str(obj(claudeBlock(startObj, 'assistant', 'tool_use', 'id', callId)?.input)?.command))
    const block = claudeBlock(endObj, 'user', 'tool_result', 'tool_use_id', callId)
    if (block) {
      const tur = obj(obj(endObj)?.toolUseResult)
      const streams = joinStreams(str(tur?.stdout), str(tur?.stderr))
      set('output', streams ?? resultContent(block.content))
      if (block.is_error === true) x.failed = true
      if (tur?.interrupted === true) x.interrupted = true
    }
  } else if (source === 'copilot') {
    set('command', str(obj(copilotData(startObj, 'tool.execution_start', callId)?.arguments)?.command))
    const d = copilotData(endObj, 'tool.execution_complete', callId)
    if (d) {
      set('output', copilotOutput(d))
      if (d.success === false) x.failed = true
      set('exitCode', num(obj(d.shellExecution)?.exitCode))
    }
    // Shell asynchrone : la ligne du dernier `read_*` porte l'identifiant de cette lecture, pas celui de la commande
    const shell = shellReadId ? copilotData(shellObj, 'tool.execution_complete', shellReadId) : undefined
    if (shell) set('output', copilotOutput(shell))
  } else {
    const startData = obj(vsInvocation(startObj, callId)?.toolSpecificData)
    set('command', str(obj(startData?.commandLine)?.original))
    const inv = vsInvocation(endObj, callId)
    if (inv) {
      const tsd = obj(inv.toolSpecificData)
      const text = str(obj(tsd?.terminalCommandOutput)?.text)
      const items = obj(inv.resultDetails)?.output
      const fromDetails = Array.isArray(items)
        ? items
            .map((i) => (typeof i === 'string' ? i : obj(i)?.isText === true ? str(obj(i)?.value) : undefined))
            .filter((s): s is string => s !== undefined)
            .join('\n')
        : undefined
      set('output', text ?? fromDetails)
      set('exitCode', num(obj(tsd?.terminalCommandState)?.exitCode))
    }
  }
  return x
}

// ——— Lecture d'une commande ———

type Loaded = unknown | null | 'trop volumineux' | 'format inconnu'

/**
 * Lit la ligne notée ; si elle ne contient pas l'identifiant, ne se lit pas en JSON ou n'a pas le rôle attendu,
 * recherche de secours à rebours. Une ligne qui porte l'identifiant mais qui n'est pas reconnue (`known`), sans
 * secours trouvé, rend `'format inconnu'`.
 */
async function load(
  ref: LineRef | undefined,
  file: string,
  needle: string,
  accept: (o: unknown) => boolean,
  known: (o: unknown) => boolean = accept
): Promise<Loaded> {
  let odd = false
  if (ref) {
    const text = await readLineAt(ref)
    if (text === 'trop volumineux') return text
    if (text !== null && text.includes(needle)) {
      const o = parse(text)
      if (o !== undefined) {
        if (accept(o)) return o
        odd = !known(o)
      }
    }
  }
  const found = await findLineBackward(file, needle, accept)
  if (found !== null) return found
  return odd ? 'format inconnu' : null
}

const isReason = (v: Loaded): v is 'trop volumineux' | 'format inconnu' => v === 'trop volumineux' || v === 'format inconnu'
const unavailable = (r: CommandUnavailable): CommandDetail => ({ unavailable: r })

/** Lit à la demande le texte complet et la sortie d'une commande, nettoyés et bornés. */
export async function readCommandDetail(
  ref: CommandRef,
  ctx: { cwd: string; now: number; maxLines: number; enabled: boolean }
): Promise<CommandDetail> {
  if (!ctx.enabled) return unavailable('désactivé')
  const id = ref.callId
  const needle = JSON.stringify(id)
  const file = ref.start?.file ?? ref.end?.file
  if (!file) return unavailable('introuvable')

  const known = (o: unknown) => isKnown(ref.source, id, o)
  const startObj = await load(ref.start, file, needle, (o) => isStart(ref.source, id, o), known)
  if (isReason(startObj)) return unavailable(startObj)
  if (startObj === null) return unavailable('introuvable')

  const done = ref.end !== undefined || ref.endTs !== undefined
  let endObj: unknown
  let shellObj: unknown
  if (done) {
    endObj = await load(ref.end, ref.end?.file ?? file, needle, (o) => isEnd(ref.source, id, o), known)
    if (isReason(endObj)) return unavailable(endObj)
    if (endObj === null) return unavailable('introuvable')
    const readId = ref.shellReadId
    if (ref.shellOutput && readId) {
      // Même validation que les autres lignes, par l'identifiant de la lecture ; à défaut, sortie de la ligne de fin
      const shell = await load(ref.shellOutput, ref.shellOutput.file, JSON.stringify(readId), (o) =>
        !!copilotData(o, 'tool.execution_complete', readId)
      )
      if (shell === 'trop volumineux') return unavailable(shell)
      if (shell !== null && shell !== 'format inconnu') shellObj = shell
    }
  }

  const x = extract(ref.source, id, startObj, endObj, shellObj, ref.shellReadId)
  if (x.command === undefined) return unavailable('introuvable')
  // Fin reconnue mais aucun champ de fin lu : ne pas afficher « ok » avec une sortie vide
  if (done && x.output === undefined && x.exitCode === undefined && !x.failed && !x.interrupted)
    return unavailable('format inconnu')

  const cmd = splitLines(cleanText(x.command))
  const kept = cmd.slice(0, COMMAND_MAX_LINES)
  const state: CommandView['state'] = !done
    ? 'running'
    : x.interrupted
      ? 'interrupted'
      : x.failed || (x.exitCode !== undefined && x.exitCode !== 0)
        ? 'failed'
        : 'ok'
  const out = done ? lastLines(cleanText(x.output ?? ''), ctx.maxLines) : { lines: [], hiddenBefore: 0 }
  return {
    command: kept.map((l) => cutLine(l, LINE_CUT)).join('\n'),
    commandHidden: cmd.length - kept.length,
    cwd: ctx.cwd,
    since: ref.since,
    durationMs: Math.max(0, (ref.endTs ?? ctx.now) - ref.since),
    state,
    ...(x.exitCode !== undefined ? { exitCode: x.exitCode } : {}),
    ...(ref.agentId ? { agentId: ref.agentId } : {}),
    lines: out.lines,
    hiddenBefore: out.hiddenBefore,
  }
}
