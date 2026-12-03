import { promises as fs, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { normalizePricing, type ModelRate, type Pricing } from '../shared/pricing'

/**
 * Fichier de tarifs partagé entre le processus principal Electron et la TUI : `<neuralHome>/pricing.json`.
 * Les tarifs de `additionalModelCostsCache` (`~/.claude.json`, en $ par million de tokens) ont priorité sur les défauts,
 * sauf pour les modèles listés dans `userModels` (fixés par l'utilisateur).
 */

/** Dossier de données de Neural Grid : `$NEURAL_GRID_HOME`, sinon `~/.neural-grid`. */
export function neuralHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.NEURAL_GRID_HOME || join(homedir(), '.neural-grid')
}

const FILE = 'pricing.json'

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return undefined
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Tarif d'une entrée `additionalModelCostsCache` ; `null` si un des cinq champs manque ou est invalide. */
function rateFromCache(v: unknown): ModelRate | null {
  if (!isObj(v)) return null
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  const { inputTokens: input, outputTokens: output, promptCacheWriteTokens: w5, promptCacheWrite1hTokens: w1, promptCacheReadTokens: read } = v
  if (!ok(input) || !ok(output) || !ok(w5) || !ok(w1) || !ok(read)) return null
  return { input, output, cacheWrite5m: w5, cacheWrite1h: w1, cacheRead: read }
}

export async function loadPricing(dir = neuralHome(), claudeJson = join(homedir(), '.claude.json')): Promise<Pricing> {
  const file = await readJson(join(dir, FILE))
  const pricing = normalizePricing(file)
  const userModels = new Set(
    isObj(file) && Array.isArray(file.userModels) ? file.userModels.filter((m): m is string => typeof m === 'string') : []
  )
  const cache = await readJson(claudeJson)
  const costs = isObj(cache) && isObj(cache.additionalModelCostsCache) ? cache.additionalModelCostsCache : {}
  for (const [model, v] of Object.entries(costs)) {
    if (userModels.has(model)) continue
    const rate = rateFromCache(v)
    if (rate) pricing.claude[model] = rate
  }
  return pricing
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : [])

/**
 * Écriture atomique : fichier temporaire puis `rename`. Conserve la liste `userModels` du fichier existant (absent ou
 * illisible : aucune liste précédente) et y ajoute `userModels` (union sans doublon) : ces modèles gardent leurs
 * tarifs face à `additionalModelCostsCache`.
 * Seuls les tarifs des modèles fixés et de ceux déjà présents dans le fichier sont écrits, avec `aiuUsd` et `premiumUsd` :
 * les autres viennent de `DEFAULT_PRICING` à la lecture (`normalizePricing`), donc une version future qui change un
 * tarif par défaut s'applique sans être masquée par une copie figée dans `pricing.json`.
 */
export async function savePricing(p: Pricing, dir = neuralHome(), userModels: string[] = []): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  const file = join(dir, FILE)
  const previous = await readJson(file)
  const pinned = [...new Set([...stringList(isObj(previous) ? previous.userModels : undefined), ...stringList(userModels)])]
  const present = isObj(previous) && isObj(previous.claude) ? Object.keys(previous.claude) : []
  const claude: Pricing['claude'] = {}
  for (const model of new Set([...pinned, ...present])) if (Object.hasOwn(p.claude, model)) claude[model] = p.claude[model]
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify({ aiuUsd: p.aiuUsd, premiumUsd: p.premiumUsd, claude, userModels: pinned }, null, 2), 'utf8')
    await fs.rename(tmp, file)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

const mtime = (file: string): number => {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Relit les tarifs quand la date de modification de `pricing.json` change (vérifié toutes les 5 s par défaut).
 * `intervalMs` et `claudeJson` sont injectables pour les tests.
 */
export function watchPricing(
  cb: (p: Pricing) => void,
  dir = neuralHome(),
  intervalMs = 5000,
  claudeJson = join(homedir(), '.claude.json')
): () => void {
  const file = join(dir, FILE)
  let last = mtime(file)
  let busy = false
  const timer = setInterval(() => {
    const m = mtime(file)
    if (m === last || busy) return
    last = m
    busy = true
    loadPricing(dir, claudeJson)
      .then(cb)
      .catch(() => {})
      .finally(() => {
        busy = false
      })
  }, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
