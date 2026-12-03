// Options de la ligne de commande de la TUI.
import { parseArgs } from 'node:util'

export interface TuiOptions {
  demo: boolean
  maxSessions: number
  retentionMin: number
  vscode: boolean
  claude: boolean
  aiEstimate: boolean
  bell: boolean
  home?: string
}

export type ParseResult = { ok: true; options: TuiOptions } | { ok: false; help: boolean; message: string }

export const USAGE = `Usage : pnpm tui [options]

Affiche les sessions d'agents GitHub Copilot et Claude Code en cours dans le terminal.

Options :
  --demo              démarre en simulation
  --max <n>           nombre maximal de sessions suivies (1 à 50, défaut 10)
  --retention <min>   durée de rétention en minutes (15 à 10080, défaut 60)
  --no-vscode         ignore les sessions Copilot Chat de VS Code
  --no-claude         ignore les sessions Claude Code
  --ai-estimate       active l'estimation de fin par le modèle (appels payants)
  --no-bell           pas de cloche du terminal pour les alertes critiques
  --home <dossier>    dossier de Copilot CLI (prioritaire sur COPILOT_HOME)
  -h, --help          affiche cette aide`

function intIn(name: string, raw: string | undefined, def: number, lo: number, hi: number): number | string {
  if (raw === undefined) return def
  const n = Number(raw)
  if (!/^\d+$/.test(raw.trim()) || !Number.isInteger(n) || n < lo || n > hi) return `${name} attend un nombre entier de ${lo} à ${hi} (reçu : « ${raw} »).`
  return n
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
        claude: { type: 'boolean', default: true },
        'ai-estimate': { type: 'boolean', default: false },
        bell: { type: 'boolean', default: true },
        home: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false }
      }
    }))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const opt = /'(-{1,2}[^']+)'/.exec(msg)?.[1] ?? /(--?[\w-]+)/.exec(msg)?.[1]
    return { ok: false, help: false, message: opt ? `Option inconnue ou invalide : ${opt}.` : `Arguments invalides : ${msg}` }
  }
  if (values.help) return { ok: false, help: true, message: '' }
  const max = intIn('--max', values.max, 10, 1, 50)
  if (typeof max === 'string') return { ok: false, help: false, message: max }
  const retention = intIn('--retention', values.retention, 60, 15, 10080)
  if (typeof retention === 'string') return { ok: false, help: false, message: retention }
  const options: TuiOptions = {
    demo: !!values.demo,
    maxSessions: max,
    retentionMin: retention,
    vscode: values.vscode !== false,
    claude: values.claude !== false,
    aiEstimate: !!values['ai-estimate'],
    bell: values.bell !== false
  }
  if (values.home) options.home = values.home
  return { ok: true, options }
}
