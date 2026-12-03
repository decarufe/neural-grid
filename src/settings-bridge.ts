import type { NeuralApi } from '../shared/types'
import { clearLegacySettings, readLegacySettings, safeStorage, SettingsStore } from './settings'

// Pont entre le renderer et le fichier de configuration : tout passe par le processus principal (IPC).

let current: SettingsStore | null = null

/** Charge les réglages (l'ancien stockage local est transmis pour la migration) et branche écritures et échos. */
export async function bootSettings(api: NeuralApi | undefined, storage: Pick<Storage, 'getItem' | 'removeItem'> | null = safeStorage()): Promise<SettingsStore> {
  const legacy = readLegacySettings(storage)
  if (!api) return (current = new SettingsStore(legacy))
  let initial: unknown = legacy
  try {
    initial = await api.getSettings(legacy)
    // Le processus principal a migré l'ancien réglage (ou le fichier existe déjà) : la clé ne doit plus resservir,
    // sinon la migration se rejouerait si `config.json` était supprimé.
    if (legacy !== null) clearLegacySettings(storage)
  } catch {
    /* processus principal injoignable : on garde l'ancien réglage */
  }
  const store = new SettingsStore(initial, (ops) => api.patchSettings(ops))
  api.onSettings((s) => store.replace(s))
  return (current = store)
}

/** Réglages du renderer : disponibles une fois `bootSettings` terminé. */
export function rendererSettings(): SettingsStore {
  if (!current) throw new Error('réglages non chargés')
  return current
}
