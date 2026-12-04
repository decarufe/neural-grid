// Sonde chargée par `--import` : à la sortie, écrit sur stderr la variante de React chargée (production, development ou none).
import { createRequire } from 'node:module'

const Module = createRequire(import.meta.url)('node:module')
process.on('exit', () => {
  // le chargeur ESM met aussi en cache, sans les exécuter, les deux branches de react/index.js (analyse des réexportations) :
  // seuls les modules réellement évalués comptent
  const builds = Object.entries(Module._cache)
    .filter(([, m]) => m.loaded)
    .map(([p]) => /react[\\/]cjs[\\/]react\.(development|production)\.js$/.exec(p)?.[1])
    .filter(Boolean)
  process.stderr.write(`REACT_BUILD=${builds[0] ?? 'none'}\n`)
})
