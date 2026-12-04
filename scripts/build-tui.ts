// Build de publication de la TUI (`pnpm build:tui [--version X.Y.Z]`) dans dist-tui/ : le lanceur exécutable et
// l'application, avec le package.json, le README et la LICENSE. ink et react restent des dépendances ; tout le reste est regroupé.
// Deux fichiers et non un : esbuild remonte les importations externes (ink, react) en tête du fichier qui les contient,
// avant tout code ; le lanceur doit fixer NODE_ENV avant que React ne soit chargé (voir tui/main.tsx).
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { APP_FILE, BIN_NAME, disallowedExternals, releaseManifest, resolveVersion } from './tui-release'

const OUT = 'dist-tui'
const root = JSON.parse(await readFile('package.json', 'utf8'))
const version = resolveVersion(process.argv.slice(2), root.version)
if (process.env.CI && version.endsWith('-dev')) {
  console.error('version -dev refusée en CI : passer --version')
  process.exit(1)
}
// le manifeste valide la version avant tout écrit
const manifest = releaseManifest(root, version)

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
const result = await build({
  // l'application est une entrée nommée : l'importation dynamique du lanceur pointe vers un nom stable, publié tel quel
  entryPoints: { [BIN_NAME]: 'tui/main.tsx', [APP_FILE.replace(/\.mjs$/, '')]: 'tui/run.tsx' },
  bundle: true,
  splitting: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  outdir: OUT,
  outExtension: { '.js': '.mjs' },
  chunkNames: `${BIN_NAME}-[name]-[hash]`,
  banner: { js: '#!/usr/bin/env node' },
  define: { __NEURAL_TUI_VERSION__: JSON.stringify(version) },
  jsx: 'automatic',
  metafile: true,
  logLevel: 'warning'
})

// le paquet ne publie que le lanceur et l'application : aucun morceau partagé ne doit apparaître
const produced = Object.keys(result.metafile.outputs).map((p) => p.slice(OUT.length + 1))
const extra = produced.filter((f) => f !== `${BIN_NAME}.mjs` && f !== APP_FILE)
if (extra.length) {
  console.error(`fichiers inattendus dans ${OUT}/ (non publiés) : ${extra.join(', ')}`)
  process.exit(1)
}

// importations des fichiers produits (celles des entrées comptent aussi les importations de types, effacées au build)
const externals = Object.values(result.metafile.outputs).flatMap((out) => out.imports.filter((i) => i.external).map((i) => i.path))
const bad = disallowedExternals(externals)
if (bad.length) {
  console.error(`importations externes interdites dans le paquet : ${bad.join(', ')}`)
  process.exit(1)
}

await writeFile(`${OUT}/package.json`, JSON.stringify(manifest, null, 2) + '\n')
await copyFile('scripts/tui-readme.md', `${OUT}/README.md`)
await copyFile('LICENSE', `${OUT}/LICENSE`)
console.log(`${OUT}/ prêt : neural-tui ${version}`)
