import { describe, expect, it, vi } from 'vitest'
import type { NeuralApi } from '../shared/types'
import { defaultSettings, readLegacySettings, SettingsStore } from '../src/settings'
import type { PatchOp } from '../src/settings-patch'
import { bootSettings, rendererSettings } from '../src/settings-bridge'

class MemoryStorage {
  data = new Map<string, string>()
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

describe('SettingsStore', () => {
  it('update envoie seulement les feuilles modifiées et prévient une fois', () => {
    const sent: PatchOp[][] = []
    const st = new SettingsStore({ volume: 0.5 }, (ops) => { sent.push(ops) })
    let calls = 0; st.onChange(() => calls++)
    st.update((s) => { s.muted = true })
    st.update(() => {})
    expect(st.value.volume).toBe(0.5)
    expect(sent).toEqual([[{ op: 'set', path: 'muted', value: true }]])
    expect(calls).toBe(1)
  })
  it('l’écho du fichier pendant une écriture ne fait pas revenir en arrière', async () => {
    let resolve!: (s: unknown) => void
    const st = new SettingsStore(null, () => new Promise((r) => (resolve = r)))
    st.update((s) => { s.volume = 0.25 })
    st.replace({ ...defaultSettings(), volume: 0.9 })
    expect(st.value.volume).toBe(0.25)
    resolve({ ...defaultSettings(), volume: 0.25, muted: true })
    await Promise.resolve(); await Promise.resolve()
    expect(st.value).toMatchObject({ volume: 0.25, muted: true })
  })
  it('replace : même valeur sans notification, nouvelle valeur notifiée, jamais envoyée au puits', () => {
    const sink = vi.fn(); const st = new SettingsStore(null, sink); let calls = 0; st.onChange(() => calls++)
    st.replace(defaultSettings()); expect(calls).toBe(0)
    st.replace({ volume: 0.1 }); expect(calls).toBe(1); expect(st.value.volume).toBe(0.1)
    expect(sink).not.toHaveBeenCalled()
  })
  it('écriture rejetée : la valeur locale est gardée et replace redevient possible', async () => {
    const st = new SettingsStore(null, () => Promise.reject(new Error('disque')))
    st.update((s) => { s.volume = 0.25 })
    await new Promise((r) => setTimeout(r, 0))
    expect(st.value.volume).toBe(0.25)
    st.replace({ volume: 0.7 })
    expect(st.value.volume).toBe(0.7)
  })
})

describe('readLegacySettings', () => {
  it('objet, illisible, sans stockage', () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
    expect(readLegacySettings(m)).toEqual({ volume: 0.2 })
    m.setItem('neuralgrid.settings.v1', '{pas du json'); expect(readLegacySettings(m)).toBeNull()
    expect(readLegacySettings(new MemoryStorage())).toBeNull()
    expect(readLegacySettings(null)).toBeNull()
  })
})

describe('bootSettings', () => {
  it('envoie l’ancien réglage, le fichier fait foi, modifications et échos branchés', async () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
    let push!: (s: unknown) => void
    const api = { getSettings: vi.fn(async () => ({ version: 1, volume: 0.6 })), patchSettings: vi.fn(async () => ({ version: 1, volume: 0.6, muted: true })), onSettings: (cb: (s: unknown) => void) => ((push = cb), () => {}) }
    const st = await bootSettings(api as unknown as NeuralApi, m)
    expect(api.getSettings).toHaveBeenCalledWith({ volume: 0.2 })
    expect(st.value.volume).toBe(0.6)
    st.update((s) => { s.muted = true })
    expect(api.patchSettings).toHaveBeenCalledWith([{ op: 'set', path: 'muted', value: true }])
    await vi.waitFor(() => expect(st.value.muted).toBe(true))
    push({ version: 1, volume: 0.1 }); expect(st.value.volume).toBe(0.1)
    expect(rendererSettings()).toBe(st)
  })
  it('IPC en échec → ancien réglage, sans exception', async () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
    const api = { getSettings: async () => { throw new Error('ipc') }, patchSettings: vi.fn(), onSettings: () => () => {} }
    expect((await bootSettings(api as unknown as NeuralApi, m)).value.volume).toBe(0.2)
  })
  it('sans api : ancien réglage seul', async () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.3}')
    expect((await bootSettings(undefined, m)).value.volume).toBe(0.3)
  })
  it('migration réussie : ancienne clé effacée, un lancement suivant n’envoie plus rien', async () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
    const api = { getSettings: vi.fn(async () => ({ version: 1, volume: 0.2 })), patchSettings: vi.fn(), onSettings: () => () => {} }
    await bootSettings(api as unknown as NeuralApi, m)
    expect(m.getItem('neuralgrid.settings.v1')).toBeNull()
    await bootSettings(api as unknown as NeuralApi, m)
    expect(api.getSettings).toHaveBeenLastCalledWith(null)
  })
  it('IPC en échec ou sans api : ancienne clé conservée', async () => {
    const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
    await bootSettings({ getSettings: async () => { throw new Error('ipc') }, patchSettings: vi.fn(), onSettings: () => () => {} } as unknown as NeuralApi, m)
    await bootSettings(undefined, m)
    expect(m.getItem('neuralgrid.settings.v1')).not.toBeNull()
  })
})
