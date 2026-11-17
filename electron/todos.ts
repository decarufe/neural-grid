import { promises as fs } from 'node:fs'
import type { NeuralEvent, TodoItem, TodoStatus } from '../shared/types'

const MAX_ITEMS = 100
const MAX_TITLE = 120

/** Ramène les états des trois sources (CLI markdown, table SQL, VS Code) à quatre états. */
export function normalizeStatus(raw: unknown): TodoStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (/^(x|✓|✔|done|completed?|complete|finished|resolved)$/.test(s)) return 'done'
  if (/^(~|>|in_?progress|doing|active|started|running|current)$/.test(s)) return 'in_progress'
  if (/^(blocked|stopped|paused|failed|cancel+ed)$/.test(s)) return 'blocked'
  return 'pending'
}

function title(t: unknown): string {
  const one = String(t ?? '').replace(/\s+/g, ' ').trim()
  return one.length > MAX_TITLE ? one.slice(0, MAX_TITLE - 1) + '…' : one
}

/** Liste Markdown de l'outil `update_todo` : `- [ ] titre`, `- [x] titre`, `- [in_progress] titre`… */
export function parseTodoMarkdown(md: unknown): TodoItem[] {
  if (typeof md !== 'string') return []
  const items: TodoItem[] = []
  const re = /^\s*(?:[-*+]|\d+[.)])\s+\[([^\]\r\n]*)\]\s*(.+?)\s*$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(md)) && items.length < MAX_ITEMS) {
    const t = title(m[2])
    if (t) items.push({ id: String(items.length + 1), title: t, status: normalizeStatus(m[1]) })
  }
  return items
}

/** `toolSpecificData.todoList` de l'outil `manage_todo_list` de VS Code : `[{id, title, status}]`. */
export function todosFromList(list: unknown): TodoItem[] {
  if (!Array.isArray(list)) return []
  const items: TodoItem[] = []
  for (const x of list) {
    if (items.length >= MAX_ITEMS) break
    if (!x || typeof x !== 'object') continue
    const t = title((x as any).title ?? (x as any).content ?? (x as any).label)
    if (t) items.push({ id: String((x as any).id ?? items.length + 1), title: t, status: normalizeStatus((x as any).status) })
  }
  return items
}

/** Événement `todos` produit par un appel `update_todo` du journal CLI (null pour tout autre événement). */
export function todosEventFromRaw(raw: { type?: string; data?: any; timestamp?: string }, sessionId: string): NeuralEvent | null {
  if (raw?.type !== 'tool.execution_start' || raw.data?.toolName !== 'update_todo') return null
  const ts = raw.timestamp ? Date.parse(raw.timestamp) || Date.now() : Date.now()
  return { kind: 'todos', sessionId, ts, items: parseTodoMarkdown(raw.data?.arguments?.todos) }
}

interface Sqlite {
  DatabaseSync: new (path: string, opts?: { readOnly?: boolean }) => {
    prepare(sql: string): { all(): Record<string, unknown>[] }
    close(): void
  }
}

let sqlite: Sqlite | null | undefined

/** `node:sqlite` (expérimental) : chargé à la demande ; null si indisponible. */
function loadSqlite(): Sqlite | null {
  if (sqlite !== undefined) return sqlite
  let lib: Sqlite | null = null
  try {
    lib = (process as any).getBuiltinModule?.('node:sqlite') ?? null
  } catch {
    lib = null
  }
  sqlite = lib
  return lib
}

/** Table `todos` de `session.db` (outil SQL du CLI), ouverte en lecture seule. null = base absente, illisible ou sans table. */
export async function readSessionTodos(dbFile: string): Promise<TodoItem[] | null> {
  const lib = loadSqlite()
  if (!lib) return null
  try {
    await fs.access(dbFile)
    const db = new lib.DatabaseSync(dbFile, { readOnly: true })
    try {
      const rows = db.prepare('SELECT id, title, status FROM todos ORDER BY rowid').all()
      return todosFromList(rows)
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}
