import { describe, expect, it } from 'vitest'
import { disallowedExternals, releaseManifest, resolveVersion, TUI_DESCRIPTION } from '../scripts/tui-release'

const root = { description: 'd', dependencies: { ink: '^6.8.0', react: '^19.3.1', autre: '1' } }

describe('publication de la TUI', () => {
  it('releaseManifest : champs de publication, dépendances reprises de la racine', () => {
    expect(releaseManifest(root, '1.2.3')).toEqual({
      name: 'neural-tui', version: '1.2.3', description: TUI_DESCRIPTION, license: 'MIT', author: 'Eric De Carufel',
      keywords: ['copilot', 'claude-code', 'tui', 'agents', 'monitoring'],
      type: 'module', bin: { 'neural-tui': 'neural-tui.mjs' }, files: ['neural-tui.mjs', 'neural-tui-app.mjs', 'README.md', 'LICENSE'],
      engines: { node: '>=20' }, dependencies: { ink: '^6.8.0', react: '^19.3.1' },
      repository: { type: 'git', url: 'git+https://github.com/decarufe/neural-grid.git' },
      homepage: 'https://github.com/decarufe/neural-grid#readme',
      bugs: { url: 'https://github.com/decarufe/neural-grid/issues' },
      publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' }
    })
  })

  it('releaseManifest refuse une version non semver ou une racine sans ink/react', () => {
    for (const v of ['1.0', 'foo', 'v1.0.0', '1.0.0+b1']) expect(() => releaseManifest(root, v)).toThrow()
    expect(() => releaseManifest({ dependencies: { ink: '^6.8.0' } }, '1.0.0')).toThrow()
    expect(releaseManifest(root, '1.0.0-dev').version).toBe('1.0.0-dev')
    expect(releaseManifest(root, '1.0.0-rc.1').version).toBe('1.0.0-rc.1')
  })

  it('une préversion est publiée sous l’étiquette next, jamais comme latest', () => {
    expect(releaseManifest(root, '1.1.0-rc.1').publishConfig).toEqual({ access: 'public', registry: 'https://registry.npmjs.org/', tag: 'next' })
    expect(releaseManifest(root, '1.1.0').publishConfig).toEqual({ access: 'public', registry: 'https://registry.npmjs.org/' })
  })

  it('la description npm décrit la TUI', () => {
    expect(TUI_DESCRIPTION).toContain('terminal')
    expect(TUI_DESCRIPTION).toContain('Claude Code')
  })

  it('resolveVersion : --version prioritaire, sinon racine + -dev', () => {
    expect(resolveVersion(['--version', '2.0.0'], '1.0.0')).toBe('2.0.0')
    expect(resolveVersion([], '1.0.0')).toBe('1.0.0-dev')
  })

  it('disallowedExternals garde seulement ce qui casserait le paquet installé', () => {
    expect(disallowedExternals(['ink', 'react', 'react/jsx-runtime', 'node:fs', 'fs', 'three', 'electron', 'three'])).toEqual(['three', 'electron'])
  })
})
