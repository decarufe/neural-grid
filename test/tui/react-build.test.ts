import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const probe = pathToFileURL(join(__dirname, '../helpers/react-build-probe.mjs')).href

/** Lance la TUI sans terminal interactif (elle s'arrête juste après ses importations) et rend la variante de React chargée. */
function reactBuild(nodeEnv: string | undefined): string {
  const env = { ...process.env }
  delete env.NODE_ENV
  if (nodeEnv !== undefined) env.NODE_ENV = nodeEnv
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', probe, 'tui/main.tsx'], { env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  return /REACT_BUILD=(\w+)/.exec(r.stderr)?.[1] ?? `introuvable : ${r.stderr}`
}

describe('variante de React chargée par la TUI', () => {
  // React en développement inscrit des mesures de performance à chaque rendu, jamais vidées par Node : le tas grossit sans fin
  it('production quand NODE_ENV est absent', () => {
    expect(reactBuild(undefined)).toBe('production')
  }, 30_000)

  it('NODE_ENV explicite respecté', () => {
    expect(reactBuild('development')).toBe('development')
  }, 30_000)
})
