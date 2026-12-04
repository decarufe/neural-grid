// Fonctions pures du build de publication de la TUI : version, manifeste du paquet npm, dépendances externes permises.
import { builtinModules } from 'node:module'

export const PACKAGE_NAME = 'neural-tui'
export const BIN_NAME = 'neural-tui'
/** Application chargée par le lanceur `${BIN_NAME}.mjs` une fois la variante de React choisie (voir tui/main.tsx). */
export const APP_FILE = `${BIN_NAME}-app.mjs`
/** Description de la page npm. */
export const TUI_DESCRIPTION =
  'Suivi dans le terminal des sessions d’agents GitHub Copilot CLI, Copilot Chat (VS Code) et Claude Code : états, attentes, consommation, commandes et temps par activité.'

const REPO = 'https://github.com/decarufe/neural-grid'
// sans métadonnées de build (`+…`) : le registre les ignore, et une relance republierait sans fin
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/
/** Dépendances d'exécution du paquet publié ; tout le reste est regroupé dans le fichier unique. */
const RUNTIME = ['ink', 'react'] as const

/** Version à publier : la valeur qui suit `--version`, sinon celle de la racine suffixée de `-dev`. */
export function resolveVersion(argv: string[], rootVersion: string): string {
  const i = argv.indexOf('--version')
  return i >= 0 && argv[i + 1] ? argv[i + 1] : `${rootVersion}-dev`
}

/** Manifeste `package.json` du paquet publié : aucun script, aucune dépendance de développement. */
export function releaseManifest(root: { description?: string; dependencies?: Record<string, string> }, version: string): Record<string, unknown> {
  if (!SEMVER.test(version)) throw new Error(`version invalide (semver attendu) : « ${version} »`)
  const dependencies: Record<string, string> = {}
  for (const name of RUNTIME) {
    const range = root.dependencies?.[name]
    if (!range) throw new Error(`dépendance ${name} absente du package.json racine`)
    dependencies[name] = range
  }
  return {
    name: PACKAGE_NAME,
    version,
    description: TUI_DESCRIPTION,
    license: 'MIT',
    author: 'Eric De Carufel',
    keywords: ['copilot', 'claude-code', 'tui', 'agents', 'monitoring'],
    type: 'module',
    bin: { [BIN_NAME]: `${BIN_NAME}.mjs` },
    files: [`${BIN_NAME}.mjs`, APP_FILE, 'README.md', 'LICENSE'],
    engines: { node: '>=20' },
    dependencies,
    repository: { type: 'git', url: `git+${REPO}.git` },
    homepage: `${REPO}#readme`,
    bugs: { url: `${REPO}/issues` },
    // une préversion (`-rc.1`…) part sous l'étiquette next : `pnpm add -g neural-tui` garde la dernière version stable
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/', ...(version.includes('-') ? { tag: 'next' } : {}) }
  }
}

/** Importations externes qui casseraient le paquet installé : ni `ink`/`react`, ni module intégré de Node. */
export function disallowedExternals(paths: string[]): string[] {
  const builtins = new Set(builtinModules)
  const ok = (p: string) =>
    RUNTIME.some((r) => p === r || p.startsWith(`${r}/`)) || p.startsWith('node:') || builtins.has(p)
  return [...new Set(paths.filter((p) => !ok(p)))]
}
