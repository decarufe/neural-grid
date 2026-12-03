import { describe, expect, it, vi } from 'vitest'
import type { Proc } from '../electron/processes'
import { sameProc, stopPlanned, TOKEN_TTL_MS, TokenBook, type StopDeps } from '../electron/procStop'

// Aucun vrai relevé ni vrai arrêt : la liste, le kill et l'attente sont injectés.

const P = (pid: number, ppid: number, created: number, cmd = 'c' + pid): Proc => ({ pid, ppid, name: 'n.exe', cmd, created })
const AGENT = P(100, 1, 0, 'claude')
/** neural-grid lui-même : présent dans le relevé (sinon sa protection n'est pas garantie et rien n'est arrêté) */
const SELF = P(999, 1, 1, 'neural-grid')
const KILL_AT = 1000

const deps = (procs: Proc[][], platform: NodeJS.Platform = 'win32') => {
  const calls: [number, string?][] = []
  const d: StopDeps = {
    list: vi.fn(async () => procs.shift() ?? []),
    kill: vi.fn((pid: number, sig?: string) => {
      calls.push([pid, sig])
    }),
    platform,
    sleep: vi.fn(async () => {}),
    self: 999,
    /** heure des arrêts : 1 000 ms (les processus du relevé sont créés bien avant) */
    clock: () => KILL_AT,
  }
  return { calls, d }
}

describe('TokenBook', () => {
  it('jeton : usage unique, expire après 60 s', () => {
    let now = 0
    const book = new TokenBook(() => now)
    const t = book.issue({ root: P(200, 100, 10), descendants: [], agent: AGENT })
    expect(t).toMatch(/^[0-9a-f]{32}$/)
    expect(book.take(t)).not.toBeNull()
    expect(book.take(t)).toBeNull()
    const t2 = book.issue({ root: P(200, 100, 10), descendants: [], agent: AGENT })
    now = TOKEN_TTL_MS + 1
    expect(book.take(t2)).toBeNull()
    expect(book.take(42)).toBeNull()
    expect(book.take(undefined)).toBeNull()
  })

  it('jeton encore valide à 60 s pile ; deux jetons distincts', () => {
    let now = 0
    const book = new TokenBook(() => now)
    const plan = { root: P(200, 100, 10), descendants: [], agent: AGENT }
    const a = book.issue(plan)
    const b = book.issue(plan)
    expect(a).not.toBe(b)
    now = TOKEN_TTL_MS
    expect(book.take(a)).toEqual(plan)
  })
})

describe('sameProc', () => {
  it('même PID, même heure de création, même ligne de commande', () => {
    const a = P(200, 100, 10, 'x')
    expect(sameProc(a, { ...a, ppid: 5, name: 'autre' })).toBe(true)
    expect(sameProc(a, { ...a, created: 11 })).toBe(false)
    expect(sameProc(a, { ...a, cmd: 'y' })).toBe(false)
    expect(sameProc(a, { ...a, pid: 201 })).toBe(false)
    expect(sameProc(a, undefined)).toBe(false)
  })
})

describe('stopPlanned', () => {
  it('Windows : racine d’abord puis descendants, puis l’enfant né pendant l’arrêt', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    const { d, calls } = deps([[SELF, AGENT, root, kid], [AGENT, P(202, 201, 30)]])
    expect(await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)).toEqual({ stopped: 3, changed: false, failures: [] })
    expect(calls.map((c) => c[0])).toEqual([200, 201, 202])
    expect(calls.every((c) => c[1] === undefined)).toBe(true)
    expect(d.sleep).not.toHaveBeenCalled()
  })

  it('Windows : un enfant plus ancien que son parent (PID réutilisé) ou d’un parent remplacé n’est pas arrêté', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    // 300 : plus ancien que la racine ; 301 : né d'un 201 qui n'est plus le même processus
    const { d, calls } = deps([[SELF, AGENT, root, kid], [AGENT, P(300, 200, 5), P(201, 7, 40, 'autre'), P(301, 201, 50)]])
    expect(await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)).toEqual({ stopped: 2, changed: false, failures: [] })
    expect(calls.map((c) => c[0])).toEqual([200, 201])
  })

  it('Windows : PID du parent repris puis libéré, enfant du repreneur né après l’arrêt : jamais arrêté', async () => {
    const root = P(200, 100, 10)
    // 200 arrêté à KILL_AT, repris par un processus étranger qui lance 301 puis se termine avant le second relevé
    const { d, calls } = deps([[SELF, AGENT, root], [AGENT, P(301, 200, KILL_AT + 1001)]])
    expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], d)).toEqual({ stopped: 1, changed: false, failures: [] })
    expect(calls.map((c) => c[0])).toEqual([200])
    // enfant né pendant l'arrêt, jusqu'à 1 s après l'arrêt de son parent (précision des horloges) : arrêté
    const nominal = deps([[SELF, AGENT, root], [AGENT, P(302, 200, KILL_AT + 1000)]])
    expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], nominal.d)).toEqual({ stopped: 2, changed: false, failures: [] })
    expect(nominal.calls.map((c) => c[0])).toEqual([200, 302])
  })

  it('Windows : neural-grid présent dans le second relevé, ses ancêtres nés pendant l’arrêt ne sont pas arrêtés', async () => {
    const root = P(200, 100, 10)
    // 302 né de la racine pendant l'arrêt, et neural-grid (999) se déclare son enfant dans le second relevé
    const { d, calls } = deps([[SELF, AGENT, root], [AGENT, P(302, 200, 30), P(999, 302, 40, 'neural-grid')]])
    await stopPlanned([{ root, descendants: [], agent: AGENT }], d)
    expect(calls.map((c) => c[0])).toEqual([200])
  })

  it('PID réutilisé ou ligne de commande changée depuis la confirmation : rien n’est arrêté', async () => {
    const root = P(200, 100, 10)
    for (const fresh of [
      [SELF, AGENT, P(200, 100, 11)],
      [SELF, AGENT, P(200, 100, 10, 'autre')],
      [SELF, P(100, 1, 5, 'claude'), root],
      [SELF, AGENT],
    ]) {
      const { d, calls } = deps([fresh])
      expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], d)).toMatchObject({ stopped: 0, changed: true })
      expect(calls).toEqual([])
    }
  })

  it('descendant prévu encore présent mais changé, ou racine qui ne descend plus de l’agent : rien n’est arrêté', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    for (const fresh of [
      [SELF, AGENT, root, P(201, 200, 20, 'autre')],
      [SELF, AGENT, { ...root, ppid: 7 }, kid],
    ]) {
      const { d, calls } = deps([fresh])
      expect(await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)).toEqual({ stopped: 0, changed: true, failures: [] })
      expect(calls).toEqual([])
    }
  })

  it('descendant prévu déjà disparu : les autres sont arrêtés', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    const { d, calls } = deps([[SELF, AGENT, root], []])
    expect(await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)).toEqual({ stopped: 1, changed: false, failures: [] })
    expect(calls.map((c) => c[0])).toEqual([200])
  })

  it('neural-grid absent du relevé : sa protection n’est pas garantie, rien n’est arrêté', async () => {
    const root = P(200, 100, 10)
    const { d, calls } = deps([[AGENT, root]])
    expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], d)).toEqual({ stopped: 0, changed: true, failures: [] })
    expect(calls).toEqual([])
  })

  it('Unix : SIGTERM, 3 s, SIGKILL aux survivants de même identité ; erreurs rapportées', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    const { d, calls } = deps([[SELF, AGENT, root, kid], [AGENT, kid]], 'linux')
    d.kill = vi.fn((pid: number, sig?: string) => {
      calls.push([pid, sig])
      if (pid === 201 && sig === 'SIGKILL') throw Object.assign(new Error(), { code: 'EPERM' })
    })
    const r = await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)
    expect(calls).toEqual([[200, 'SIGTERM'], [201, 'SIGTERM'], [201, 'SIGKILL']])
    expect(d.sleep).toHaveBeenCalledWith(3000)
    expect(r.failures).toEqual([{ pid: 201, reason: 'accès refusé' }])
    expect(r).toMatchObject({ stopped: 1, changed: false })
  })

  it('Unix : un survivant dont l’identité a changé ne reçoit pas SIGKILL', async () => {
    const root = P(200, 100, 10)
    const { d, calls } = deps([[SELF, AGENT, root], [AGENT, P(200, 100, 99)]], 'darwin')
    expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], d)).toEqual({ stopped: 1, changed: false, failures: [] })
    expect(calls).toEqual([[200, 'SIGTERM']])
  })

  it('erreurs : ESRCH → déjà terminé, EPERM → accès refusé, comptées hors des arrêts', async () => {
    const root = P(200, 100, 10), a = P(201, 200, 20), b = P(202, 200, 21)
    const { d, calls } = deps([[SELF, AGENT, root, a, b], []])
    d.kill = vi.fn((pid: number, sig?: string) => {
      calls.push([pid, sig])
      if (pid === 201) throw Object.assign(new Error(), { code: 'ESRCH' })
      if (pid === 202) throw Object.assign(new Error(), { code: 'EPERM' })
    })
    expect(await stopPlanned([{ root, descendants: [a, b], agent: AGENT }], d)).toEqual({
      stopped: 1,
      changed: false,
      failures: [
        { pid: 201, reason: 'déjà terminé' },
        { pid: 202, reason: 'accès refusé' },
      ],
    })
  })

  it('agent entier : l’agent puis ses descendants ; un PID présent dans deux listes n’est arrêté qu’une fois', async () => {
    const root = P(200, 100, 10), kid = P(201, 200, 20)
    const { d, calls } = deps([[SELF, AGENT, root, kid], []])
    const r = await stopPlanned(
      [
        { root: AGENT, descendants: [root, kid], agent: AGENT },
        { root, descendants: [kid], agent: AGENT },
      ],
      d
    )
    expect(calls.map((c) => c[0])).toEqual([100, 200, 201])
    expect(r).toEqual({ stopped: 3, changed: false, failures: [] })
  })

  it('neural-grid devenu descendant de la racine : jamais arrêté', async () => {
    const root = P(200, 100, 10), self = P(999, 200, 20)
    const { d, calls } = deps([[AGENT, root, self]])
    expect(await stopPlanned([{ root, descendants: [self], agent: AGENT }], d)).toMatchObject({ stopped: 0, changed: true })
    expect(calls.map((c) => c[0])).not.toContain(999)
    expect(calls).toEqual([])
  })

  it('PID protégés (0, 1, 4) et PID non valides : jamais visés', async () => {
    const root = P(200, 100, 10)
    const { d, calls } = deps([[SELF, AGENT, root, P(4, 200, 20), P(-5, 200, 20)], []])
    await stopPlanned([{ root, descendants: [P(4, 200, 20), P(-5, 200, 20)], agent: AGENT }], d)
    expect(calls.map((c) => c[0])).toEqual([200])
  })
})
