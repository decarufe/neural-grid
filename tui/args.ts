// Options de la ligne de commande de la TUI.
import { parseArgs } from 'node:util'
import type { Settings } from '../src/settings'

/** Réglage du fichier de configuration qu'une option de la ligne de commande rend prioritaire. */
export type OverridePath = 'sessions.maxSessions' | 'sessions.retentionMin' | 'claude.enabled' | 'claude.mode' | 'claude.online'

/** Valeur prioritaire pour cette exécution ; `flag` est l'option telle que tapée (affichée dans la TUI). Jamais écrite. */
export interface Override {
  path: OverridePath
  value: number | boolean | string
  flag: string
}

export interface TuiOptions {
  demo: boolean
  /** options de réglage, dans l'ordre : --max, --retention, --claude/--no-claude, --claude-mode, --claude-online/--no-claude-online */
  overrides: Override[]
  vscode: boolean
  aiEstimate: boolean
  bell: boolean
  home?: string
}

export type ParseResult = { ok: true; options: TuiOptions } | { ok: false; help: boolean; version?: true; message: string }

export const USAGE = `Usage : neural-tui [options]

Affiche les sessions d'agents GitHub Copilot et Claude Code en cours dans le terminal.

Options :
  --demo              démarre en simulation
  --max <n>           nombre maximal de sessions suivies (1 à 50) ; prioritaire sur config.json pour cette exécution
  --retention <min>   durée de rétention en minutes (15 à 10080) ; prioritaire sur config.json pour cette exécution
  --no-vscode         ignore les sessions Copilot Chat de VS Code
  --no-claude         ignore les sessions Claude Code ; prioritaire sur config.json pour cette exécution
  --claude-mode <m>   facturation Claude : auto, api ou abonnement ; prioritaire sur config.json pour cette exécution
  --no-claude-online  jauge Claude lue dans le cache local seulement (aucun appel réseau) ;
                      prioritaire sur config.json pour cette exécution
  --ai-estimate       active l'estimation de fin par le modèle (appels payants)
  --no-bell           pas de cloche du terminal pour les alertes critiques
  --home <dossier>    dossier de Copilot CLI (prioritaire sur COPILOT_HOME)
  -v, --version       affiche la version
  -h, --help          affiche cette aide`

/** Réglages de la TUI : les options de la ligne de commande les remplacent pour l'exécution, sans toucher au fichier. */
export function applyOverrides(s: Settings, list: readonly Override[]): Settings {
  const out = structuredClone(s)
  for (const { path, value } of list) {
    const [section, key] = path.split('.') as [keyof Settings, string]
    ;(out[section] as unknown as Record<string, unknown>)[key] = value
  }
  return out
}

const CLAUDE_MODES = new Map<string, 'auto' | 'api' | 'subscription'>([['auto', 'auto'], ['api', 'api'], ['abonnement', 'subscription']])

function intIn(name: string, raw: string, lo: number, hi: number): number | string {
  const n = Number(raw)
  if (!/^\d+$/.test(raw.trim()) || !Number.isInteger(n) || n < lo || n > hi) return `${name} attend un nombre entier de ${lo} à ${hi} (reçu : « ${raw} »).`
  return n
}

/** La dernière des deux formes présente dans la ligne de commande, telle que tapée. */
function typedFlag(argv: string[], on: string, off: string): string {
  return [...argv].reverse().find((a) => a === on || a === off) ?? on
}

export function parseTuiArgs(argv: string[]): ParseResult {
  let values
  try {
    ;({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      allowNegative: true,
      options: {
        demo: { type: 'boolean', default: false },
        max: { type: 'string' },
        retention: { type: 'string' },
        vscode: { type: 'boolean', default: true },
        claude: { type: 'boolean' },
        'claude-mode': { type: 'string' },
        'claude-online': { type: 'boolean' },
        'ai-estimate': { type: 'boolean', default: false },
        bell: { type: 'boolean', default: true },
        home: { type: 'string' },
        version: { type: 'boolean', short: 'v', default: false },
        help: { type: 'boolean', short: 'h', default: false }
      }
    }))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const opt = /'(-{1,2}[^']+)'/.exec(msg)?.[1] ?? /(--?[\w-]+)/.exec(msg)?.[1]
    return { ok: false, help: false, message: opt ? `Option inconnue ou invalide : ${opt}.` : `Arguments invalides : ${msg}` }
  }
  if (values.help) return { ok: false, help: true, message: '' }
  if (values.version) return { ok: false, help: false, version: true, message: '' }
  const overrides: Override[] = []
  if (values.max !== undefined) {
    const max = intIn('--max', values.max, 1, 50)
    if (typeof max === 'string') return { ok: false, help: false, message: max }
    overrides.push({ path: 'sessions.maxSessions', value: max, flag: '--max' })
  }
  if (values.retention !== undefined) {
    const retention = intIn('--retention', values.retention, 15, 10080)
    if (typeof retention === 'string') return { ok: false, help: false, message: retention }
    overrides.push({ path: 'sessions.retentionMin', value: retention, flag: '--retention' })
  }
  if (values.claude !== undefined) overrides.push({ path: 'claude.enabled', value: values.claude, flag: typedFlag(argv, '--claude', '--no-claude') })
  if (values['claude-mode'] !== undefined) {
    const mode = CLAUDE_MODES.get(values['claude-mode'])
    if (!mode) return { ok: false, help: false, message: `--claude-mode attend auto, api ou abonnement (reçu : « ${values['claude-mode']} »).` }
    overrides.push({ path: 'claude.mode', value: mode, flag: '--claude-mode' })
  }
  if (values['claude-online'] !== undefined) overrides.push({ path: 'claude.online', value: values['claude-online'], flag: typedFlag(argv, '--claude-online', '--no-claude-online') })
  const options: TuiOptions = {
    demo: !!values.demo,
    overrides,
    vscode: values.vscode !== false,
    aiEstimate: !!values['ai-estimate'],
    bell: values.bell !== false
  }
  if (values.home) options.home = values.home
  return { ok: true, options }
}
