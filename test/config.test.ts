import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultSettings } from '../src/settings'
import { promises as fsp } from 'node:fs'
import { migrateConfig, patchConfig, readConfig, watchConfig, writeConfig, writeConfigNow } from '../electron/config'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ng-config-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('config.json partagé', () => {
  it('absent : défauts, aucun fichier créé', async () => {
    expect(await readConfig(dir)).toEqual({ status: 'missing', settings: defaultSettings() })
    expect(existsSync(join(dir, 'config.json'))).toBe(false)
  })

  it('valide : valeurs du fichier, clés manquantes par défaut', async () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, sessions: { retentionMin: 120 } }))
    const r = await readConfig(dir)
    expect(r.status).toBe('ok')
    expect(r.settings.sessions.retentionMin).toBe(120)
    expect(r.settings.volume).toBe(0.7)
  })

  it('illisible ou version inconnue : défauts, fichier intact à la lecture', async () => {
    for (const text of ['{pas du json', JSON.stringify({ version: 2, volume: 0.1 }), '[1]']) {
      writeFileSync(join(dir, 'config.json'), text)
      expect(await readConfig(dir)).toEqual({ status: 'invalid', settings: defaultSettings() })
      expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe(text)
    }
  })

  it('premier changement sur un fichier incompris : copie en .bak puis remplacement', async () => {
    const text = JSON.stringify({ version: 2, x: 1 })
    writeFileSync(join(dir, 'config.json'), text)
    await writeConfig([{ op: 'set', path: 'volume', value: 0.3 }], dir)
    expect(readFileSync(join(dir, 'config.json.bak'), 'utf8')).toBe(text)
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toEqual({ version: 1, volume: 0.3 })
  })

  it('écrit seulement les clés modifiées et garde les clés inconnues ; ni .tmp ni verrou restant', async () => {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, future: { a: 1 }, muted: true }))
    const s = await writeConfig([{ op: 'set', path: 'volume', value: 0.3 }], dir)
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toEqual({ version: 1, future: { a: 1 }, muted: true, volume: 0.3 })
    expect(s.muted).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['config.json'])
  })

  it('deux écritures concurrentes sans file commune : les deux clés restent (verrou)', async () => {
    await Promise.all([
      writeConfigNow([{ op: 'set', path: 'volume', value: 0.2 }], dir),
      writeConfigNow([{ op: 'set', path: 'muted', value: true }], dir),
      writeConfigNow([{ op: 'add', path: 'sessions.pinned', id: 'a' }], dir)
    ])
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toMatchObject({ volume: 0.2, muted: true, sessions: { pinned: ['a'] } })
  })

  it('un verrou abandonné (plus de 5 s) ne bloque pas', async () => {
    writeFileSync(join(dir, 'config.json.lock'), '999')
    const old = new Date(Date.now() - 60_000)
    utimesSync(join(dir, 'config.json.lock'), old, old)
    const t0 = Date.now()
    await writeConfig([{ op: 'set', path: 'volume', value: 0.4 }], dir)
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('migration : seulement si le fichier est absent et l’ancien réglage un objet', async () => {
    expect(await migrateConfig(null, dir)).toBe(false)
    expect(await migrateConfig({ volume: 0.2 }, dir)).toBe(true)
    expect((await readConfig(dir)).settings.volume).toBe(0.2)
    expect(await migrateConfig({ volume: 0.9 }, dir)).toBe(false)
    expect((await readConfig(dir)).settings.volume).toBe(0.2)
  })

  it('surveillance : nouvelle valeur relue, fichier invalide ignoré, arrêt', async () => {
    const seen: number[] = []
    const stop = watchConfig((r) => seen.push(r.settings.volume), dir, 20)
    await writeConfig([{ op: 'set', path: 'volume', value: 0.5 }], dir)
    await vi.waitFor(() => expect(seen.at(-1)).toBe(0.5))
    const n = seen.length
    writeFileSync(join(dir, 'config.json'), '{cassé')
    await sleep(120)
    expect(seen.length).toBe(n)
    stop()
  })

  it('erreur de lecture passagère : l’écriture échoue, rien n’est touché, pas de .bak', async () => {
    const text = JSON.stringify({ version: 1, volume: 0.4, inconnue: true })
    writeFileSync(join(dir, 'config.json'), text)
    const spy = vi.spyOn(fsp, 'readFile').mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    try {
      await expect(writeConfigNow([{ op: 'set', path: 'volume', value: 0.3 }], dir)).rejects.toThrow('busy')
      expect((await readConfig(dir)).status).not.toBe('ok') // l'affichage reste tolérant
    } finally {
      spy.mockRestore()
    }
    expect(existsSync(join(dir, 'config.json.bak'))).toBe(false)
    expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe(text)
    expect(readdirSync(dir).sort()).toEqual(['config.json'])
  })

  it('patchConfig : aucune opération valide → rien écrit, même avec un fichier invalide', async () => {
    writeFileSync(join(dir, 'config.json'), '{pas du json')
    const r = await patchConfig([{ op: 'set', path: '__proto__.x', value: 1 }, 'junk', { op: 'set', path: 'sessions', value: 1 }], dir)
    expect(r).toEqual(defaultSettings())
    expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe('{pas du json')
    expect(existsSync(join(dir, 'config.json.bak'))).toBe(false)
    expect(await patchConfig('x', dir)).toEqual(defaultSettings())
    const ok = await patchConfig([{ op: 'set', path: 'volume', value: 0.2 }], dir)
    expect(ok.volume).toBe(0.2)
    expect(existsSync(join(dir, 'config.json.bak'))).toBe(true)
  })
})
