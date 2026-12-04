// Build de publication de la TUI (`pnpm build:tui [--version X.Y.Z]`) : un seul fichier exécutable dans dist-tui/,
// avec son package.json, son README et la LICENSE. ink et react restent des dépendances ; tout le reste est regroupé.
import { build } from 'esbuild'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { BIN_NAME, disallowedExternals, releaseManifest, resolveVersion } from './tui-release'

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
  entryPoints: ['tui/main.tsx'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  outfile: `${OUT}/${BIN_NAME}.mjs`,
  banner: { js: '#!/usr/bin/env node' },
  define: { __NEURAL_TUI_VERSION__: JSON.stringify(version) },
  jsx: 'automatic',
  metafile: true,
  logLevel: 'warning'
})

// importations du fichier produit (celles des entrées comptent aussi les importations de types, effacées au build)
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
