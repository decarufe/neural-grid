import { promises as fs, statSync } from 'node:fs'
import { join } from 'node:path'
import { applyPatch, parsePatch, type PatchOp } from '../src/settings-patch'
import { defaultSettings, sanitizeSettings, type Settings } from '../src/settings'
import { neuralHome } from './pricing'

/**
 * Fichier de configuration partagé entre le dashboard (processus principal) et la TUI : `<neuralHome>/config.json`.
 * Lecteurs tolérants (champ absent ou invalide : valeur par défaut) ; écrivains qui ne touchent que les clés
 * modifiées, fusionnées sur le fichier relu sous verrou, et qui conservent les clés inconnues.
 */

export const CONFIG_FILE = 'config.json'

export type ConfigStatus = 'ok' | 'missing' | 'invalid'
export interface ConfigRead {
  status: ConfigStatus
  settings: Settings
}

const LOCK_POLL_MS = 25
const LOCK_STALE_MS = 5000
const LOCK_GIVE_UP_MS = 3000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

interface RawConfig {
  status: ConfigStatus
  raw: unknown
  /** Erreur d'accès au fichier (EBUSY, EPERM…) : le contenu est inconnu, ce qui n'est pas la même chose qu'incompris. */
  readError?: unknown
}

/**
 * Contenu brut du fichier : absent → `missing` ; JSON illisible, non-objet ou version inconnue → `invalid` ; erreur
 * d'accès autre qu'ENOENT → `invalid` avec `readError` (les écrivains ne doivent alors pas toucher au fichier).
 */
async function readRaw(dir: string): Promise<RawConfig> {
  let text: string
  try {
    text = await fs.readFile(join(dir, CONFIG_FILE), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing', raw: undefined }
    return { status: 'invalid', raw: undefined, readError: e }
  }
  try {
    const raw: unknown = JSON.parse(text)
    if (isObj(raw) && raw.version === 1) return { status: 'ok', raw }
  } catch {
    // JSON illisible : traité comme invalide
  }
  return { status: 'invalid', raw: undefined }
}

/** Lit la configuration sans jamais écrire ni lever d'erreur : défauts si le fichier est absent ou incompris. */
export async function readConfig(dir = neuralHome()): Promise<ConfigRead> {
  const { status, raw } = await readRaw(dir)
  return { status, settings: status === 'ok' ? sanitizeSettings(raw) : defaultSettings() }
}

/**
 * Exécute `fn` sous le verrou `config.json.lock` (créé avec `wx`, nouvel essai toutes les 25 ms). Un verrou de plus de
 * 5 s est abandonné et supprimé ; après 3 s d'attente on s'exécute sans verrou (jamais de blocage). Le verrou n'est
 * retiré que s'il a été pris par nous.
 */
async function withLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  await fs.mkdir(dir, { recursive: true })
  const lock = join(dir, `${CONFIG_FILE}.lock`)
  const start = Date.now()
  let held = false
  while (!held) {
    try {
      const handle = await fs.open(lock, 'wx')
      await handle.close()
      held = true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') break
      try {
        if (Date.now() - (await fs.stat(lock)).mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lock, { force: true })
          continue
        }
      } catch {
        continue // verrou disparu entre-temps : on réessaie tout de suite
      }
      if (Date.now() - start > LOCK_GIVE_UP_MS) break
      await sleep(LOCK_POLL_MS)
    }
  }
  try {
    return await fn()
  } finally {
    if (held) await fs.rm(lock, { force: true })
  }
}

/** Écriture atomique : fichier temporaire puis `rename` (temporaire supprimé en cas d'échec). */
async function writeAtomic(dir: string, data: unknown): Promise<void> {
  const file = join(dir, CONFIG_FILE)
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    await fs.rename(tmp, file)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

/**
 * Applique `ops` sur le fichier relu sous verrou. Si le fichier existe mais n'est pas compris (illisible, version
 * inconnue), ses octets sont d'abord copiés en `config.json.bak` et l'on repart d'un objet vide. Si le fichier n'a pas
 * pu être lu (erreur d'accès passagère), l'écriture échoue sans rien toucher : on ne remplace pas ce qu'on n'a pas vu.
 */
export async function writeConfigNow(ops: readonly PatchOp[], dir = neuralHome()): Promise<Settings> {
  return withLock(dir, async () => {
    const { status, raw, readError } = await readRaw(dir)
    if (readError !== undefined) throw readError
    if (status === 'invalid') await fs.copyFile(join(dir, CONFIG_FILE), join(dir, `${CONFIG_FILE}.bak`))
    const next = applyPatch(status === 'ok' ? raw : {}, ops)
    await writeAtomic(dir, next)
    return sanitizeSettings(next)
  })
}

const queues = new Map<string, Promise<unknown>>()

/** `writeConfigNow` sérialisé par dossier : les écritures d'un même processus passent l'une après l'autre. */
export function writeConfig(ops: readonly PatchOp[], dir = neuralHome()): Promise<Settings> {
  const run = (queues.get(dir) ?? Promise.resolve()).catch(() => {}).then(() => writeConfigNow(ops, dir))
  queues.set(dir, run)
  const clear = () => {
    if (queues.get(dir) === run) queues.delete(dir)
  }
  run.then(clear, clear)
  return run
}

/**
 * Modifications reçues par IPC : validées, puis écrites. Sans opération valide, rien n'est écrit (ni `.bak`) et l'état
 * courant du fichier est renvoyé.
 */
export async function patchConfig(rawOps: unknown, dir = neuralHome()): Promise<Settings> {
  const ops = parsePatch(rawOps)
  return ops.length ? writeConfig(ops, dir) : (await readConfig(dir)).settings
}

/**
 * Migration depuis l'ancien stockage : si `config.json` est absent et `legacy` est un objet, écrit les réglages
 * nettoyés et renvoie `true` ; sinon `false`, sans rien écrire.
 */
export async function migrateConfig(legacy: unknown, dir = neuralHome()): Promise<boolean> {
  if (!isObj(legacy)) return false
  return withLock(dir, async () => {
    if ((await readRaw(dir)).status !== 'missing') return false
    await writeAtomic(dir, { ...sanitizeSettings(legacy), version: 1 })
    return true
  })
}

const mtime = (file: string): number => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Relit la configuration quand la date de modification de `config.json` change. Appelle `cb` pour `ok` et `missing` ;
 * ignore `invalid` (une erreur de saisie en cours d'exécution ne remet pas les réglages aux défauts).
 */
export function watchConfig(cb: (r: ConfigRead) => void, dir = neuralHome(), intervalMs = 1000): () => void {
  const file = join(dir, CONFIG_FILE)
  let last = mtime(file)
  let busy = false
  const timer = setInterval(() => {
    const m = mtime(file)
    if (m === last || busy) return
    last = m
    busy = true
    readConfig(dir)
      .then((r) => {
        if (r.status !== 'invalid') cb(r)
      })
      .catch(() => {})
      .finally(() => {
        busy = false
      })
  }, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
