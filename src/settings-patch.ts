import type { Settings } from './settings'

// Modifications de réglages feuille par feuille : chaque client n'envoie que ce qu'il a changé,
// le processus principal les fusionne sur le fichier relu juste avant l'écriture.
// Aucune dépendance Node : ce module est aussi importé par le renderer.

export type ListPath = 'sessions.pinned' | 'sessions.hidden'
export type PatchOp =
  | { op: 'set'; path: string; value: unknown }
  | { op: 'add' | 'remove'; path: ListPath; id: string }

const LIST_PATHS: readonly string[] = ['sessions.pinned', 'sessions.hidden']
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
const PATH = /^[A-Za-z]\w*(\.\w+)*$/
const MAX_OPS = 500

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** Chemin d'une liste, préfixe d'un tel chemin (`sessions`) ou chemin qui la traverse (`sessions.pinned.0`). */
const touchesList = (path: string) => LIST_PATHS.some((l) => path === l || l.startsWith(`${path}.`) || path.startsWith(`${l}.`))
const isForbidden = (path: string) => path.split('.').some((seg) => FORBIDDEN.has(seg))

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]))
  }
  return false
}

/** Modifications à appliquer pour passer de `before` à `after`, une par feuille (un tableau ordinaire est une feuille). */
export function diffSettings(before: Settings, after: Settings): PatchOp[] {
  const ops: PatchOp[] = []
  const walk = (b: unknown, a: Record<string, unknown>, prefix: string) => {
    const bo = isRecord(b) ? b : {}
    for (const key of Object.keys(a)) {
      const path = prefix ? `${prefix}.${key}` : key
      const av = a[key]
      const bv = bo[key]
      if (LIST_PATHS.includes(path)) {
        const was = Array.isArray(bv) ? (bv as string[]) : []
        const now = Array.isArray(av) ? (av as string[]) : []
        for (const id of now) if (!was.includes(id)) ops.push({ op: 'add', path: path as ListPath, id })
        for (const id of was) if (!now.includes(id)) ops.push({ op: 'remove', path: path as ListPath, id })
      } else if (isRecord(av)) {
        walk(bv, av, path)
      } else if (!same(av, bv)) {
        ops.push({ op: 'set', path, value: av })
      }
    }
  }
  walk(before, after as unknown as Record<string, unknown>, '')
  return ops
}

/** Applique des modifications sur un contenu brut (copie profonde) : les clés inconnues sont conservées. */
export function applyPatch(raw: unknown, ops: readonly PatchOp[]): Record<string, unknown> {
  const out: Record<string, unknown> = isRecord(raw) ? structuredClone(raw) : {}
  for (const op of ops) {
    if (isForbidden(op.path)) continue
    const segs = op.path.split('.')
    const last = segs.pop() as string
    let cur = out
    for (const seg of segs) {
      const next = Object.hasOwn(cur, seg) ? cur[seg] : undefined
      if (isRecord(next)) cur = next
      else cur = (cur[seg] = {}) as Record<string, unknown>
    }
    if (op.op === 'set') {
      cur[last] = op.value
      continue
    }
    const current = Object.hasOwn(cur, last) ? cur[last] : undefined
    const list = Array.isArray(current) ? (current as unknown[]) : []
    if (op.op === 'add') cur[last] = list.includes(op.id) ? list : [...list, op.id]
    else cur[last] = list.filter((x) => x !== op.id)
  }
  out.version = 1
  return out
}

/** Valide des modifications reçues par IPC : ne garde que les opérations bien formées (500 au plus). */
export function parsePatch(raw: unknown): PatchOp[] {
  if (!Array.isArray(raw)) return []
  const ops: PatchOp[] = []
  for (const o of raw) {
    if (ops.length >= MAX_OPS) break
    if (!isRecord(o) || typeof o.path !== 'string') continue
    if (o.op === 'set') {
      // les listes ne se modifient que par add/remove : ni la liste, ni un ancêtre, ni un élément ne s'écrase par set
      if (PATH.test(o.path) && !isForbidden(o.path) && !touchesList(o.path)) ops.push({ op: 'set', path: o.path, value: o.value })
    } else if (o.op === 'add' || o.op === 'remove') {
      if (LIST_PATHS.includes(o.path) && typeof o.id === 'string' && o.id.length >= 1 && o.id.length <= 128) {
        ops.push({ op: o.op, path: o.path as ListPath, id: o.id })
      }
    }
  }
  return ops
}
