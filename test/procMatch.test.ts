import { describe, expect, it } from 'vitest'
import { allDescendants, matchCommand, significantWords } from '../electron/procMatch'
import type { Proc } from '../electron/processes'

const P = (pid: number, ppid: number, created: number, name: string, cmd: string): Proc => ({ pid, ppid, name, cmd, created })
const AGENT = P(100, 1, 0, 'claude.exe', 'claude')

describe('significantWords', () => {
  it('mots significatifs', () => {
    expect([...significantWords('cd "C:\\w\\app" && pnpm exec vitest.cmd run -t x | tee out.log')].sort()).toEqual([
      'app',
      'exec',
      'out.log',
      'pnpm',
      'run',
      'tee',
      'vitest'
    ])
  })

  it('ignore les shells et leurs options, retire les tirets initiaux', () => {
    expect([...significantWords("pwsh.exe -NoProfile -NoLogo -Command 'Build'; bash -c `Test`")].sort()).toEqual([
      'build',
      'test'
    ])
    expect([...significantWords('node --inspect /usr/bin/Tool.SH')].sort()).toEqual(['inspect', 'node', 'tool'])
  })
})

describe('matchCommand', () => {
  it('racine du sous-arbre correspondant, présélection quand elle se détache', () => {
    const procs = [
      AGENT,
      P(150, 100, 500, 'pwsh.exe', 'pwsh -NoProfile'),
      P(200, 100, 10_000, 'bash.exe', 'bash -c "pnpm exec vitest run"'),
      P(201, 200, 10_100, 'node.exe', 'node C:/w/node_modules/vitest/vitest.mjs run'),
      P(202, 201, 10_200, 'node.exe', 'node worker.js')
    ]
    const r = matchCommand(procs, 100, 9_000, 'pnpm exec vitest run', 999)
    expect(r.candidates.map((c) => [c.proc.pid, c.descendants])).toEqual([[200, 2]])
    expect(r.candidates[0].score).toBe(4)
    expect(r.preselect).toBe(true)
  })

  it('le score du groupe est le meilleur de ses membres, la racine le représente', () => {
    const procs = [
      AGENT,
      P(200, 100, 10_000, 'bash.exe', 'bash'),
      P(201, 200, 10_100, 'node.exe', 'node vitest run build')
    ]
    const r = matchCommand(procs, 100, 9_000, 'vitest run build', 999)
    expect(r.candidates.map((c) => [c.proc.pid, c.score, c.descendants])).toEqual([[200, 3, 1]])
  })

  it('processus créé avant le début de l’appel : jamais candidat ; repli sur le shell de l’agent', () => {
    const procs = [AGENT, P(150, 100, 500, 'pwsh.exe', 'pwsh -NoProfile'), P(160, 150, 600, 'node.exe', 'node vitest run')]
    const r = matchCommand(procs, 100, 9_000, 'pnpm exec vitest run', 999)
    expect(r.candidates.map((c) => [c.proc.pid, c.shell])).toEqual([[150, true]])
    expect(r.candidates[0].score).toBe(0)
    expect(r.preselect).toBe(false)
  })

  it('le repli ne propose ni un shell protégé ni un processus qui n’est pas un shell', () => {
    const procs = [
      AGENT,
      P(150, 100, 500, 'pwsh.exe', 'pwsh'),
      P(160, 100, 600, 'node.exe', 'node'),
      P(170, 100, 700, 'bash', 'bash')
    ]
    const r = matchCommand(procs, 100, 9_000, 'zzz', 170)
    expect(r.candidates.map((c) => c.proc.pid)).toEqual([150])
  })

  it('deux candidats proches : aucun présélectionné ; neural-grid exclu', () => {
    const procs = [
      AGENT,
      P(200, 100, 10_000, 'node.exe', 'node a.js build'),
      P(300, 100, 10_050, 'node.exe', 'node b.js build'),
      P(400, 100, 10_060, 'node.exe', 'node tui build')
    ]
    const r = matchCommand(procs, 100, 9_000, 'node x.js build', 400)
    expect(r.candidates.map((c) => c.proc.pid)).toEqual([200, 300])
    expect(r.preselect).toBe(false)
  })

  it('un candidat qui devance le suivant de 2 points est présélectionné ; à égalité de score, le plus proche du début passe', () => {
    const procs = [
      AGENT,
      P(200, 100, 10_000, 'node.exe', 'node build lint test'),
      P(300, 100, 9_500, 'node.exe', 'node build')
    ]
    const r = matchCommand(procs, 100, 9_000, 'node build lint test', 999)
    expect(r.candidates.map((c) => [c.proc.pid, c.score])).toEqual([
      [200, 4],
      [300, 2]
    ])
    expect(r.preselect).toBe(true)
    const near = matchCommand(procs, 100, 9_000, 'node build lint', 999)
    expect(near.candidates.map((c) => c.proc.pid)).toEqual([200, 300])
    expect(near.preselect).toBe(false)
    const tie = matchCommand(procs, 100, 9_000, 'node build', 999)
    expect(tie.candidates.map((c) => c.proc.pid)).toEqual([300, 200])
    expect(tie.preselect).toBe(false)
  })

  it('un processus créé 2 s avant le début est encore dans le pool, 2,001 s avant non', () => {
    const procs = [AGENT, P(200, 100, 7_000, 'node.exe', 'node build'), P(300, 100, 6_999, 'node.exe', 'node build')]
    const r = matchCommand(procs, 100, 9_000, 'node build', 999)
    expect(r.candidates.map((c) => c.proc.pid)).toEqual([200])
  })

  it('un processus hors de l’agent n’est pas candidat', () => {
    const procs = [AGENT, P(500, 1, 10_000, 'node.exe', 'node build'), P(200, 100, 10_000, 'node.exe', 'node other')]
    const r = matchCommand(procs, 100, 9_000, 'node build', 999)
    expect(r.candidates.map((c) => c.proc.pid)).toEqual([200])
  })

  it('un groupe dont le parent est protégé n’est pas remonté jusqu’à lui', () => {
    // neural-grid (300) descend de l’agent via 200 : 200 est un ancêtre de neural-grid, donc protégé
    const procs = [
      AGENT,
      P(200, 100, 10_000, 'pwsh.exe', 'pwsh build'),
      P(300, 200, 10_010, 'node.exe', 'node tui'),
      P(400, 200, 10_020, 'node.exe', 'node build')
    ]
    const r = matchCommand(procs, 100, 9_000, 'node build', 300)
    expect(r.candidates.map((c) => c.proc.pid)).toEqual([400])
  })
})

describe('allDescendants', () => {
  it('recours : tous les descendants hors exclusions', () => {
    // 300 (neural-grid) est un enfant direct de l'agent : dans la fiche il était enfant de 200, ce qui faisait de 200 un
    // ancêtre protégé et contredisait le résultat attendu [200]
    const procs = [AGENT, P(200, 100, 10, 'a.exe', 'a'), P(300, 100, 20, 'b.exe', 'b'), P(310, 300, 30, 'c.exe', 'c')]
    expect(allDescendants(procs, 100, 300).map((c) => c.proc.pid)).toEqual([200])
  })

  it('recours : les ancêtres de neural-grid sont exclus', () => {
    const procs = [AGENT, P(200, 100, 10, 'a.exe', 'a'), P(300, 200, 20, 'b.exe', 'b'), P(400, 100, 30, 'c.exe', 'c')]
    expect(allDescendants(procs, 100, 300).map((c) => c.proc.pid)).toEqual([400])
  })

  it('score 0 et nombre de descendants', () => {
    const procs = [AGENT, P(200, 100, 10, 'a.exe', 'a'), P(300, 200, 20, 'b.exe', 'b')]
    expect(allDescendants(procs, 100, 999).map((c) => [c.proc.pid, c.score, c.descendants])).toEqual([
      [200, 0, 1],
      [300, 0, 0]
    ])
  })
})
