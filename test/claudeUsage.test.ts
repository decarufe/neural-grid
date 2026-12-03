import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ClaudeUsageClient, USAGE_URL, claudeConfig, detectClaudeMode, parseUtilization, readCachedUsage, usageOptions, type UsageDeps
} from '../electron/claudeUsage'
import type { ClaudeUsageView } from '../shared/types'
import { claudeGaugeHtml } from '../src/hud/hud'

// Dépendances injectées, système de fichiers en mémoire : aucun vrai fichier de Claude, aucun appel réseau.
const NOW = Date.parse('2026-12-02T12:00:00Z')
const TOKEN = 'sk-ant-oat-TEST-SECRET'
const RESET = '2026-12-02T16:40:00Z'
const CACHE = {
  fetchedAtMs: NOW - 300_000,
  utilization: { five_hour: { utilization: 12, resets_at: RESET }, seven_day: { utilization: 31, resets_at: null } }
}
const okBody = () => JSON.stringify({ five_hour: { utilization: 58, resets_at: RESET }, seven_day: { utilization: 31, resets_at: null } })
const norm = (p: string) => p.replace(/\\/g, '/')

function setup(over: { creds?: object; claudeJson?: object; settings?: object; fetchImpl?: typeof fetch } = {}) {
  const files = new Map<string, string>([
    ['/c/.credentials.json', JSON.stringify(over.creds ?? { claudeAiOauth: { accessToken: TOKEN, refreshToken: 'R-SECRET', expiresAt: NOW + 3_600_000 } })],
    ['/home/.claude.json', JSON.stringify(over.claudeJson ?? { oauthAccount: { billingType: 'stripe_subscription' }, cachedUsageUtilization: CACHE })]
  ])
  if (over.settings) files.set('/c/settings.json', JSON.stringify(over.settings))
  let t = NOW
  let mtime = 1
  const calls: { url: string; init: RequestInit }[] = []
  const deps: Partial<UsageDeps> = {
    now: () => t,
    readFile: async (p) => {
      const v = files.get(norm(p))
      if (v == null) throw new Error('ENOENT')
      return v
    },
    stat: async (p) => {
      if (!files.has(norm(p))) throw new Error('ENOENT')
      return { mtimeMs: norm(p) === '/c/.credentials.json' ? mtime : 1 }
    },
    writeFile: async (p, s) => void files.set(norm(p), s),
    rename: async (a, b) => {
      files.set(norm(b), files.get(norm(a))!)
      files.delete(norm(a))
    },
    fetch: (async (u: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(u), init: init! })
      return over.fetchImpl ? over.fetchImpl(u, init) : new Response(okBody(), { status: 200 })
    }) as typeof fetch
  }
  const make = (opts: Partial<{ online: boolean; override: 'auto' | 'api' | 'subscription'; wanted: boolean }> = {}) => {
    const c = new ClaudeUsageClient({ claudeDir: '/c', claudeJson: '/home/.claude.json', stateDir: '/ng', env: {}, deps })
    c.setOptions({ online: true, override: 'auto', wanted: true, ...opts })
    return c
  }
  const state = () => JSON.parse(files.get('/ng/claude-usage.json') ?? '{}')
  const allFiles = () => [...files.entries()].filter(([k]) => k !== '/c/.credentials.json').map(([, v]) => v).join('\n')
  return { files, calls, make, state, allFiles, advance: (ms: number) => (t += ms), touchCreds: () => (mtime += 1) }
}

const status = (n: number, headers: Record<string, string> = {}) => (async () => new Response('', { status: n, headers })) as typeof fetch

describe('ClaudeUsageClient', () => {
  it('relevé en ligne : jauge à jour, en-têtes attendus, jeton jamais écrit', async () => {
    const { calls, make, state, allFiles } = setup()
    const c = make()
    const v = await c.tick()
    expect(v).toMatchObject({
      mode: 'subscription', source: 'online', fetchedAt: NOW,
      five: { pct: 58, resetsAt: Date.parse(RESET) }, seven: { pct: 31, resetsAt: null }
    })
    expect(v.error).toBeUndefined()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(USAGE_URL)
    expect(USAGE_URL).toBe('https://api.anthropic.com/api/oauth/usage')
    const h = new Headers(calls[0].init.headers)
    expect(h.get('anthropic-beta')).toBe('oauth-2025-04-20')
    expect(h.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(h.get('content-type')).toBe('application/json')
    expect(state()).toMatchObject({ fetchedAt: NOW, view: { five: { pct: 58 } } })
    expect(allFiles()).not.toContain(TOKEN)
    expect(allFiles()).not.toContain('R-SECRET')
    expect(JSON.stringify(v)).not.toContain(TOKEN)
    expect(JSON.stringify(c)).not.toContain(TOKEN)
  })

  it('deux clients sur le même fichier d’état : un seul appel par minute', async () => {
    const { calls, make, advance } = setup()
    const a = make(), b = make()
    await a.tick()
    await b.tick()
    expect(calls).toHaveLength(1)
    expect((await b.tick()).source).toBe('online')
    advance(30_000)
    await a.tick()
    expect(calls).toHaveLength(1)
    advance(31_000)
    expect((await b.tick()).source).toBe('online')
    expect(calls).toHaveLength(2)
    await a.tick()
    expect(calls).toHaveLength(2)
  })

  it('deux clients qui relèvent en même temps : la réservation n’en laisse passer qu’un', async () => {
    const { calls, make } = setup()
    const [va, vb] = await Promise.all([make().tick(), make().tick()])
    expect(calls).toHaveLength(1)
    expect([va.source, vb.source]).toContain('online')
  })

  it('429 : attente partagée par les deux clients, doublée à la récidive, puis reprise', async () => {
    let code = 429
    const { calls, make, advance, state } = setup({
      fetchImpl: (async () => (code === 200 ? new Response(okBody(), { status: 200 }) : new Response('', { status: code, headers: { 'retry-after': '120' } }))) as typeof fetch
    })
    const a = make(), b = make()
    expect((await a.tick()).error).toBe('HTTP 429')
    expect(state()).toMatchObject({ backoffMs: 120_000, backoffUntil: NOW + 120_000 })
    advance(61_000)
    const vb = await b.tick()
    expect(vb).toMatchObject({ source: 'cache', error: 'HTTP 429', five: { pct: 12 } })
    expect(calls).toHaveLength(1)
    advance(60_000) // 121 s : l'attente est écoulée, nouveau 429 → attente doublée
    expect((await b.tick()).error).toBe('HTTP 429')
    expect(calls).toHaveLength(2)
    expect(state().backoffMs).toBe(240_000)
    advance(200_000)
    await a.tick()
    expect(calls).toHaveLength(2)
    code = 200
    advance(41_000)
    const v = await a.tick()
    expect(calls).toHaveLength(3)
    expect(v).toMatchObject({ source: 'online', five: { pct: 58 } })
    expect(v.error).toBeUndefined()
    expect(state().backoffMs).toBe(0)
  })

  it('429 : au moins 60 s sans Retry-After, au plus 30 min', async () => {
    let headers: Record<string, string> = {}
    const { make, advance, state } = setup({ fetchImpl: (async () => new Response('', { status: 429, headers })) as typeof fetch })
    await make().tick()
    expect(state().backoffMs).toBe(60_000)
    headers = { 'retry-after': '99999' }
    advance(61_000)
    await make().tick()
    expect(state().backoffMs).toBe(30 * 60_000)
  })

  it('redirection refusée : redirect « error », le jeton ne suit aucune redirection, erreur « réseau »', async () => {
    const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
      // comportement de fetch : une redirection avec redirect « error » lève un TypeError
      if (init?.redirect === 'error') throw new TypeError('fetch failed: unexpected redirect')
      return new Response('', { status: 302, headers: { location: 'https://ailleurs.example/' } })
    }) as typeof fetch
    const { calls, make } = setup({ fetchImpl })
    const v = await make().tick()
    expect(calls[0].init.redirect).toBe('error')
    expect(v).toMatchObject({ error: 'réseau', source: 'cache' })
    expect(JSON.stringify(v)).not.toContain(TOKEN)
  })

  it('jeton expiré : aucun appel, repli sur le cache, aucun renouvellement', async () => {
    const fetchSpy = vi.fn()
    const { make, state } = setup({
      creds: { claudeAiOauth: { accessToken: TOKEN, refreshToken: 'R', expiresAt: NOW - 1 } },
      fetchImpl: fetchSpy as unknown as typeof fetch
    })
    const v = await make().tick()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(v).toMatchObject({ source: 'cache', error: 'jeton expiré', five: { pct: 12 }, fetchedAt: NOW - 300_000 })
    expect(state().authFailedMtime).toBe(1)
  })

  it('jeton absent du fichier : aucun appel, repli silencieux sur le cache (aucune erreur)', async () => {
    const { calls, make } = setup({ creds: { other: 1 } })
    const v = await make().tick()
    expect(v).toMatchObject({ source: 'cache', five: { pct: 12 } })
    expect(v.error).toBeUndefined()
    expect(calls).toHaveLength(0)
  })

  it('fichier de jeton absent (trousseau macOS) : aucun appel, cache sans erreur, réessai quand le fichier apparaît', async () => {
    const { files, calls, make, advance } = setup()
    files.delete('/c/.credentials.json')
    const c = make()
    const v = await c.tick()
    expect(v).toMatchObject({ source: 'cache', five: { pct: 12 }, fetchedAt: NOW - 300_000 })
    expect(v.error).toBeUndefined()
    advance(61_000)
    expect((await c.tick()).error).toBeUndefined()
    expect(calls).toHaveLength(0)
    // un relevé déjà en échec ne laisse pas un ancien message à côté de la jauge
    files.set('/c/.credentials.json', JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } }))
    advance(61_000)
    expect(await c.tick()).toMatchObject({ source: 'online', five: { pct: 58 } })
    expect(calls).toHaveLength(1)
  })

  it('401 : plus d’appel tant que .credentials.json ne change pas', async () => {
    const { calls, make, advance, touchCreds } = setup({ fetchImpl: status(401) })
    const c = make()
    expect((await c.tick()).error).toBe('jeton refusé')
    advance(61_000)
    expect(await c.tick()).toMatchObject({ source: 'cache', error: 'jeton refusé' })
    advance(10 * 60_000)
    await make().tick()
    expect(calls).toHaveLength(1)
    touchCreds()
    await c.tick()
    expect(calls).toHaveLength(2)
  })

  it('403 : traité comme un jeton refusé', async () => {
    const { make } = setup({ fetchImpl: status(403) })
    expect((await make().tick()).error).toBe('jeton refusé')
  })

  it('autre statut : « HTTP <n> », puis une minute d’attente', async () => {
    const { calls, make, advance } = setup({ fetchImpl: status(500) })
    expect(await make().tick()).toMatchObject({ error: 'HTTP 500', source: 'cache' })
    advance(30_000)
    await make().tick()
    expect(calls).toHaveLength(1)
  })

  it('erreur réseau : message nettoyé, sans le jeton', async () => {
    const { make } = setup({ fetchImpl: (async () => { throw new Error(`fetch failed Bearer ${TOKEN}`) }) as typeof fetch })
    const v = await make().tick()
    expect(v.error).toBe('réseau')
    expect(v.source).toBe('cache')
    expect(JSON.stringify(v)).not.toContain(TOKEN)
  })

  it.each([
    ['401', status(401)],
    ['429', status(429, { 'retry-after': '120' })],
    ['500', status(500)],
    ['réseau', (async () => { throw new Error(`boom ${TOKEN}`) }) as typeof fetch],
    ['corps qui contient le jeton', (async () => new Response(`echo ${TOKEN}`, { status: 400 })) as typeof fetch]
  ])('erreur %s : le jeton n’apparaît ni dans la vue ni dans le fichier d’état', async (_n, fetchImpl) => {
    const { make, allFiles, advance } = setup({ fetchImpl })
    const c = make()
    const views = [await c.tick()]
    advance(61_000)
    views.push(await c.tick())
    for (const v of views) expect(JSON.stringify(v)).not.toContain(TOKEN)
    expect(allFiles()).not.toContain(TOKEN)
    expect(JSON.stringify(c)).not.toContain(TOKEN)
  })

  it('mode API ou option en ligne désactivée : aucun appel', async () => {
    const off = setup()
    for (const opts of [{ online: false }, { wanted: false }, { override: 'api' as const }]) {
      const v = await off.make(opts).tick()
      expect(v).toMatchObject({ source: 'cache', five: { pct: 12 } })
      expect(v.error).toBeUndefined()
    }
    expect((await off.make({ override: 'api' }).tick()).mode).toBe('api')
    expect(off.calls).toHaveLength(0)

    const helper = setup({ settings: { apiKeyHelper: 'get-key' } })
    expect((await helper.make().tick()).mode).toBe('api')
    expect(helper.calls).toHaveLength(0)
  })

  it('le relevé partagé n’est préféré au cache que s’il est plus récent', async () => {
    const { files, make, calls } = setup()
    files.set('/ng/claude-usage.json', JSON.stringify({
      fetchedAt: NOW - 400_000, claimedAt: NOW - 30_000,
      view: { five: { pct: 99, resetsAt: null }, seven: null, extra: null }
    }))
    expect(await make().tick()).toMatchObject({ source: 'cache', five: { pct: 12 } })
    files.set('/ng/claude-usage.json', JSON.stringify({
      fetchedAt: NOW - 30_000, view: { five: { pct: 99, resetsAt: null }, seven: null, extra: null }
    }))
    expect(await make().tick()).toMatchObject({ source: 'online', five: { pct: 99 }, fetchedAt: NOW - 30_000 })
    expect(calls).toHaveLength(0)
  })

  it('fichier d’état avec une devise invalide : usage supplémentaire masqué, jauge gardée', async () => {
    const { files, make } = setup()
    files.set('/ng/claude-usage.json', JSON.stringify({
      fetchedAt: NOW - 30_000,
      view: { five: { pct: 40, resetsAt: null }, seven: null, extra: { used: 3, limit: null, currency: '\u001b]52;c;ZXZpbA==\u0007' } }
    }))
    const v = await make().tick()
    expect(v).toMatchObject({ source: 'online', five: { pct: 40 }, extra: null })
    files.set('/ng/claude-usage.json', JSON.stringify({
      fetchedAt: NOW - 30_000,
      view: { five: { pct: 40, resetsAt: null }, seven: null, extra: { used: 3, limit: null, currency: 'EUR' } }
    }))
    expect((await make().tick()).extra).toEqual({ used: 3, limit: null, currency: 'EUR' })
  })

  it('format inattendu : jauge masquée (five et seven nuls), pas d’erreur levée', async () => {
    for (const body of [JSON.stringify({ foo: 1 }), 'pas du JSON']) {
      const { make } = setup({
        claudeJson: { oauthAccount: { billingType: 'stripe_subscription' } },
        fetchImpl: (async () => new Response(body, { status: 200 })) as typeof fetch
      })
      const v = await make().tick()
      expect(v).toMatchObject({ mode: 'subscription', five: null, seven: null, extra: null, source: null, fetchedAt: null })
      expect(v.error).toBeUndefined()
    }
    const withCache = setup({ fetchImpl: (async () => new Response('{}', { status: 200 })) as typeof fetch })
    expect(await withCache.make().tick()).toMatchObject({ source: 'cache', five: { pct: 12 } })
  })

  it('fichiers illisibles : aucune exception, mode inconnu, rien à afficher', async () => {
    const { files, make } = setup({ fetchImpl: status(401) })
    files.clear()
    const v = await make().tick()
    expect(v).toMatchObject({ mode: 'unknown', five: null, seven: null, source: null })
    expect(v.error).toBeUndefined()
  })
})

describe('parseUtilization', () => {
  it('borne les pourcentages et convertit resets_at en ms', () => {
    expect(parseUtilization({ five_hour: { utilization: 150, resets_at: RESET }, seven_day: { utilization: -3, resets_at: 'n/a' } })).toEqual({
      five: { pct: 100, resetsAt: Date.parse(RESET) }, seven: { pct: 0, resetsAt: null }, extra: null
    })
  })
  it('usage supplémentaire lu en centimes', () => {
    const r = parseUtilization({
      seven_day: { utilization: 5 },
      extra_usage: { is_enabled: true, used_credits: 1234, monthly_limit: 5000, currency: 'EUR' }
    })
    expect(r).toEqual({ five: null, seven: { pct: 5, resetsAt: null }, extra: { used: 12.34, limit: 50, currency: 'EUR' } })
    expect(parseUtilization({ five_hour: { utilization: 1 }, extra_usage: { is_enabled: true, used_credits: 0, monthly_limit: null } })?.extra)
      .toEqual({ used: 0, limit: null, currency: 'USD' })
    expect(parseUtilization({ five_hour: { utilization: 1 }, extra_usage: { is_enabled: false, used_credits: 10 } })?.extra).toBeNull()
  })
  it('devise hors code ISO à trois lettres : ligne d’usage supplémentaire masquée (aucune séquence de contrôle)', () => {
    for (const currency of ['\u001b]52;c;ZXZpbA==\u0007', 'usd', 'EURO', 'E U', 'US\u009b']) {
      const r = parseUtilization({ five_hour: { utilization: 1 }, extra_usage: { is_enabled: true, used_credits: 10, currency } })
      expect(r?.five).toEqual({ pct: 1, resetsAt: null })
      expect(r?.extra).toBeNull()
    }
  })
  it('null sans utilization numérique', () => {
    expect(parseUtilization({ five_hour: { utilization: '12' }, seven_day: {} })).toBeNull()
    expect(parseUtilization(null)).toBeNull()
    expect(parseUtilization([1])).toBeNull()
  })
})

describe('readCachedUsage', () => {
  it('lit cachedUsageUtilization', () => {
    expect(readCachedUsage({ cachedUsageUtilization: CACHE })).toEqual({
      fetchedAt: NOW - 300_000,
      view: { five: { pct: 12, resetsAt: Date.parse(RESET) }, seven: { pct: 31, resetsAt: null }, extra: null }
    })
  })
  it('null si absent ou inattendu', () => {
    expect(readCachedUsage({})).toBeNull()
    expect(readCachedUsage({ cachedUsageUtilization: { utilization: CACHE.utilization } })).toBeNull()
    expect(readCachedUsage({ cachedUsageUtilization: { fetchedAtMs: 1, utilization: {} } })).toBeNull()
    expect(readCachedUsage('x')).toBeNull()
  })
})

describe('configuration Claude du processus principal', () => {
  it('claudeConfig : valeurs inconnues → défauts (suivi actif, mode auto, en ligne)', () => {
    expect(claudeConfig(undefined)).toEqual({ enabled: true, mode: 'auto', online: true })
    expect(claudeConfig({ enabled: false, mode: 'subscription', online: false })).toEqual({ enabled: false, mode: 'subscription', online: false })
    expect(claudeConfig({ mode: 'x' })).toEqual({ enabled: true, mode: 'auto', online: true })
  })

  it('usageOptions : aucun relevé avant la première configuration ni avec le suivi Claude coupé', () => {
    expect(usageOptions(null, true)).toBeNull()
    expect(usageOptions({ enabled: false, mode: 'auto', online: true }, true)).toBeNull()
    expect(usageOptions({ enabled: true, mode: 'api', online: false }, true)).toEqual({ online: false, override: 'api', wanted: true })
    expect(usageOptions({ enabled: true, mode: 'auto', online: true }, false)).toEqual({ online: true, override: 'auto', wanted: false })
  })

  it('main.ts part sans configuration et passe par usageOptions', () => {
    const src = readFileSync(join(__dirname, '..', 'electron', 'main.ts'), 'utf8')
    expect(src).not.toMatch(/claudeConfig\(undefined\)/)
    expect(src).toMatch(/usageOptions\(claudeCfg,/)
  })
})

describe('detectClaudeMode', () => {
  it.each([
    [{ ANTHROPIC_API_KEY: 'x' }, {}, {}, 'auto', 'api'],
    [{ ANTHROPIC_API_KEY: '' }, {}, {}, 'auto', 'unknown'],
    [{}, {}, { apiKeyHelper: 'cmd' }, 'auto', 'api'],
    [{}, { oauthAccount: { billingType: 'stripe_subscription' } }, {}, 'auto', 'subscription'],
    [{}, {}, {}, 'auto', 'unknown'],
    [{}, null, undefined, 'auto', 'unknown'],
    [{ ANTHROPIC_API_KEY: 'x' }, {}, {}, 'subscription', 'subscription'],
    [{}, { oauthAccount: { billingType: 'stripe_subscription' } }, {}, 'api', 'api']
  ])('%o %o %o %s → %s', (env, claudeJson, claudeSettings, override, mode) =>
    expect(detectClaudeMode({ env, claudeJson, claudeSettings, override: override as 'auto' })).toBe(mode))
})

describe('garde-fous du source', () => {
  const src = readFileSync(join(__dirname, '..', 'electron', 'claudeUsage.ts'), 'utf8')
  it('aucun renouvellement de jeton ni journalisation', () => {
    expect(src).not.toMatch(/refresh/i)
    expect(src).not.toMatch(/console\./)
  })
})

describe('jauge du dashboard (panneau AI CREDITS)', () => {
  const L = new Date(2026, 11, 2, 14, 32, 5).getTime()
  const V: ClaudeUsageView = {
    mode: 'subscription',
    five: { pct: 58, resetsAt: new Date(2026, 11, 2, 16, 40).getTime() },
    seven: { pct: 31, resetsAt: null },
    extra: null,
    fetchedAt: L - 20_000,
    source: 'online'
  }
  const txt = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  it('deux barres, remise et âge du relevé', () => {
    const html = claudeGaugeHtml(V, L)
    expect(txt(html)).toBe('CLAUDE abonnement relevé il y a 20 s 5 h 58 % remise 16:40 7 j 31 %')
    expect(html.match(/class="cg-win/g)).toHaveLength(2)
    expect(html).toContain('width:58%')
    expect(html).not.toContain('hot')
  })

  it('classe hot au-delà de 80 %, seulement sur la fenêtre concernée', () => {
    const html = claudeGaugeHtml({ ...V, seven: { pct: 81, resetsAt: null } }, L)
    expect(html.match(/cg-win hot/g)).toHaveLength(1)
    expect(html).toMatch(/cg-win hot"><label>7 j/)
    expect(claudeGaugeHtml({ ...V, five: { pct: 80, resetsAt: null } }, L)).not.toContain('hot')
  })

  it('vue sans fenêtre masquée, même avec une erreur (jamais connecté à Claude) ; mode API sans jauge', () => {
    expect(claudeGaugeHtml(null, L)).toBe('')
    expect(claudeGaugeHtml({ mode: 'unknown', five: null, seven: null, extra: null, fetchedAt: null, source: null, error: 'jeton expiré' }, L)).toBe('')
    const api = claudeGaugeHtml({ ...V, mode: 'api' }, L)
    expect(txt(api)).toBe('CLAUDE API coût réel au tarif API')
    expect(api).not.toContain('cg-win')
  })

  it('erreur nettoyée et échappée après l’âge ; usage supplémentaire', () => {
    const html = claudeGaugeHtml({ ...V, error: '<HTTP 429>', extra: { used: 12.4, limit: 50, currency: 'USD' } }, L)
    expect(html).toContain('&lt;HTTP 429&gt;')
    expect(txt(html)).toContain('relevé il y a 20 s · &lt;HTTP 429&gt;')
    expect(txt(html)).toMatch(/suppl\. 12\.40 \/ 50\.00 USD$/)
  })
})

describe('le jeton ne sort jamais du client', () => {
  const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf8')
  it.each([['electron', 'main.ts'], ['electron', 'preload.ts'], ['tui', 'feed.ts'], ['src', 'main.ts'], ['src', 'hud', 'hud.ts']])('%s/%s ne lit ni ne transmet le jeton', (...p) => {
    expect(read(...p)).not.toMatch(/credentials|accessToken|claudeAiOauth/)
  })
})
