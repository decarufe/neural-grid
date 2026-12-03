import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
// Objet mutable (et non l'espace de noms ESM, scellé) : l'espion voit les appels du module
import { promises as fsp } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandRef } from '../shared/types'
import { isCandidatesResult, isCommandDetail, isStopReport, unavailableText } from '../shared/command-text'
import {
  cleanText,
  COMMAND_MAX_LINES,
  extract,
  FALLBACK_WINDOW,
  findLineBackward,
  LINE_CAP,
  LINE_CUT,
  lastLines,
  readCommandDetail,
  readLineAt,
} from '../electron/commandDetail'
import { SessionManager } from '../electron/watcher'
import { ModelEstimator } from '../electron/estimator'

// Lignes fabriquées à la main dans un dossier temporaire : aucun vrai transcript n'est lu.
let dir = ''
let n = 0
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ng-detail-'))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const SINCE = 1_000_000
const CTX = { cwd: '/w', now: SINCE + 60_000, maxLines: 200, enabled: true }

/** Écrit la ligne de début et (si donnée) la ligne de fin ; positions calculées en octets. */
function writeLines(d: string, source: CommandRef['source'], callId: string, start: unknown, end: unknown): CommandRef {
  const file = join(d, `t${n++}.jsonl`)
  const a = JSON.stringify(start)
  const b = end === null ? '' : JSON.stringify(end)
  writeFileSync(file, a + '\n' + (b ? b + '\n' : ''))
  const la = Buffer.byteLength(a)
  return {
    callId,
    source,
    since: SINCE,
    start: { file, offset: 0, length: la },
    ...(b ? { end: { file, offset: la + 1, length: Buffer.byteLength(b) }, endTs: SINCE + 2500 } : {}),
  }
}

const claudeStart = (id: string, command: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text: 'je lance' }, { type: 'tool_use', id, name: 'Bash', input: { command } }] },
})
const START_T1 = claudeStart('t1', 'pnpm test')
// Même longueur que START_T1 : à la position périmée de la fin se trouve alors START_T1 (bon identifiant, mauvais rôle)
const START_T9 = claudeStart('t9', 'pnpm lint')
const END_T1 = {
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
  toolUseResult: { stdout: 'tout va bien', stderr: '', interrupted: false },
}

describe('mise en forme', () => {
  it('constantes de la fiche', () => {
    expect(LINE_CAP).toBe(8 * 1024 * 1024)
    expect(FALLBACK_WINDOW).toBe(64 * 1024 * 1024)
    expect(LINE_CUT).toBe(1000)
    expect(COMMAND_MAX_LINES).toBe(200)
  })

  it('cleanText : CSI, OSC 52, effacement d’écran, contrôles, CRLF, tabulation', () => {
    expect(cleanText('a\x1b[31mrouge\x1b[0m\r\nb\tc\x1b]52;c;ZXZpbA==\x07d\x1b[2Je\x00\x07f\u009b')).toBe('arouge\nb    cdef')
  })

  it('cleanText : OSC terminé par ST, CSI 8 bits, autres échappements, CR seul ; le HTML reste du texte', () => {
    expect(cleanText('x\x1b]8;;http://h\x1b\\lien\x1b]8;;\x1b\\y')).toBe('xlieny')
    expect(cleanText('a\u009b1;31mb\x1b(Bc\x1bcd\x7fe')).toBe('abcde')
    expect(cleanText('l1\rl2')).toBe('l1\nl2')
    expect(cleanText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>')
    // Contrôles bidi (Trojan Source) et séparateurs Unicode de ligne/paragraphe retirés
    expect(cleanText('a\u202eb\u202ac\u202bd\u202ce\u202df\u2066g\u2067h\u2068i\u2069j\u2028k\u2029l')).toBe('abcdefghijkl')
  })

  it('lastLines : les N dernières, lignes masquées, coupe à 1000 caractères', () => {
    const text = Array.from({ length: 100_000 }, (_, i) => 'l' + i).join('\n') + '\n'
    expect(lastLines(text, 3)).toEqual({ lines: ['l99997', 'l99998', 'l99999'], hiddenBefore: 99_997 })
    expect(lastLines('x'.repeat(1500), 5).lines[0]).toHaveLength(1000)
    expect(lastLines('x'.repeat(1500), 5).lines[0].endsWith('…')).toBe(true)
    expect(lastLines('', 5)).toEqual({ lines: [], hiddenBefore: 0 })
    expect(lastLines('a\n\nb', 5)).toEqual({ lines: ['a', '', 'b'], hiddenBefore: 0 })
  })
})

describe('textes communs', () => {
  it('unavailableText', () => {
    expect(unavailableText('désactivé')).toBe('désactivée dans la configuration')
    expect(unavailableText('introuvable')).toBe('introuvable dans le transcript')
    expect(unavailableText('trop volumineux')).toBe('trop volumineuse pour être affichée')
    expect(unavailableText('format inconnu')).toBe('format inconnu')
  })

  it('isCommandDetail : formes valides et invalides', () => {
    const view = { command: 'c', commandHidden: 0, cwd: '/w', since: 1, durationMs: 2, state: 'ok', lines: ['a'], hiddenBefore: 0 }
    expect(isCommandDetail(view)).toBe(true)
    expect(isCommandDetail({ ...view, exitCode: 1, agentId: 'a1' })).toBe(true)
    expect(isCommandDetail({ unavailable: 'introuvable' })).toBe(true)
    expect(isCommandDetail({ unavailable: 'autre' })).toBe(false)
    expect(isCommandDetail({ ...view, state: 'bizarre' })).toBe(false)
    expect(isCommandDetail({ ...view, lines: [1] })).toBe(false)
    expect(isCommandDetail({ ...view, exitCode: '1' })).toBe(false)
    expect(isCommandDetail(null)).toBe(false)
    expect(isCommandDetail('x')).toBe(false)
  })
})

describe("validation des réponses d'arrêt", () => {
  const cand = { token: 'a'.repeat(32), pid: 18244, name: 'node.exe', cmd: 'node x.js', ageMs: 5000, descendants: 3, preselected: true }
  it('isCandidatesResult : formes valides', () => {
    expect(isCandidatesResult({ ok: true, candidates: [cand] })).toBe(true)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, warning: 'shell' }, { ...cand, warning: 'agent' }], empty: true })).toBe(true)
    expect(isCandidatesResult({ ok: true, candidates: [] })).toBe(true)
    expect(isCandidatesResult({ ok: false, reason: 'neural-grid dépend de cet agent' })).toBe(true)
    expect(isCandidatesResult({ ok: false, reason: 'non pris en charge' })).toBe(true)
  })
  it('isCandidatesResult : formes invalides', () => {
    expect(isCandidatesResult(null)).toBe(false)
    expect(isCandidatesResult('x')).toBe(false)
    expect(isCandidatesResult({ ok: true })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: 'x' })).toBe(false)
    expect(isCandidatesResult({ ok: false })).toBe(false)
    expect(isCandidatesResult({ ok: false, reason: 3 })).toBe(false)
    expect(isCandidatesResult({ ok: 'oui', candidates: [] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, pid: '1' }] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, token: 1 }] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, preselected: 1 }] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, warning: 'autre' }] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [{ ...cand, ageMs: NaN }] })).toBe(false)
    expect(isCandidatesResult({ ok: true, candidates: [null] })).toBe(false)
  })
  it('isStopReport : formes valides et invalides', () => {
    expect(isStopReport({ stopped: 2, changed: false, failures: [{ pid: 4, reason: 'accès refusé' }] })).toBe(true)
    expect(isStopReport({ stopped: 0, changed: true, failures: [] })).toBe(true)
    expect(isStopReport(null)).toBe(false)
    expect(isStopReport({ stopped: '2', changed: false, failures: [] })).toBe(false)
    expect(isStopReport({ stopped: 2, changed: 'non', failures: [] })).toBe(false)
    expect(isStopReport({ stopped: 2, changed: false })).toBe(false)
    expect(isStopReport({ stopped: 2, changed: false, failures: [{ pid: 'x', reason: 'accès refusé' }] })).toBe(false)
    expect(isStopReport({ stopped: 2, changed: false, failures: [{ pid: 1, reason: 3 }] })).toBe(false)
  })
})

describe('lecture à la demande', () => {
  it('Claude : commande, stdout puis stderr, code d’échec', async () => {
    const start = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] } }
    const end = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'ignored' }] }, toolUseResult: { stdout: 'ok 1\nok 2', stderr: 'FAIL x', interrupted: false } }
    const ref = writeLines(dir, 'claude', 't1', start, end)
    expect(await readCommandDetail(ref, CTX)).toEqual({
      command: 'pnpm test', commandHidden: 0, cwd: '/w', since: SINCE, durationMs: 2500, state: 'failed',
      lines: ['ok 1', 'ok 2', '', 'FAIL x'], hiddenBefore: 0,
    })
  })

  it('Claude : contenu du tool_result (texte et image) quand toolUseResult n’est pas un objet ; interrompue ; sous-agent', async () => {
    const end = {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'partiel' }, { type: 'image', source: {} }] }] },
      toolUseResult: 'Error: interrupted',
    }
    const ref = { ...writeLines(dir, 'claude', 't1', START_T1, end), agentId: 'ag7' }
    expect(await readCommandDetail(ref, CTX)).toMatchObject({ state: 'ok', lines: ['partiel', '[image]'], agentId: 'ag7' })
    const end2 = { ...END_T1, toolUseResult: { stdout: 'a', stderr: '', interrupted: true } }
    expect(await readCommandDetail(writeLines(dir, 'claude', 't1', START_T1, end2), CTX)).toMatchObject({ state: 'interrupted', lines: ['a'] })
  })

  it('Copilot : detailedContent, sinon content ; succès', async () => {
    const ref = writeLines(dir, 'copilot', 'c1',
      { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'dotnet build' } } },
      { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'court', detailedContent: 'Build succeeded.\n0 Warning(s)' } } })
    expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'dotnet build', state: 'ok', lines: ['Build succeeded.', '0 Warning(s)'] })
    const ref2 = writeLines(dir, 'copilot', 'c2',
      { type: 'tool.execution_start', data: { toolCallId: 'c2', arguments: { command: 'x' } } },
      { type: 'tool.execution_complete', data: { toolCallId: 'c2', success: true, result: { content: 'court' }, shellExecution: { exitCode: 3 } } })
    expect(await readCommandDetail(ref2, CTX)).toMatchObject({ state: 'failed', exitCode: 3, lines: ['court'] })
  })

  it('Copilot : shell asynchrone, sortie = dernier résultat read_* du shell', async () => {
    const ref = writeLines(dir, 'copilot', 'c1',
      { type: 'tool.execution_start', data: { toolCallId: 'c1', arguments: { command: 'pnpm dev', mode: 'async', shellId: 'sh1' } } },
      { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'shell lancé' } } })
    const shellFile = join(dir, 'shell.jsonl')
    const read = JSON.stringify({ type: 'tool.execution_complete', data: { toolCallId: 'rd-1', success: true, result: { content: 'prêt sur :5173' } } })
    writeFileSync(shellFile, read + '\n')
    const withShell = { ...ref, shellId: 'sh1', shellOutput: { file: shellFile, offset: 0, length: Buffer.byteLength(read) }, shellReadId: 'rd-1' }
    expect(await readCommandDetail(withShell, CTX)).toMatchObject({ command: 'pnpm dev', lines: ['prêt sur :5173'] })
  })

  it('Copilot : position du shell périmée sur la complétion d’un autre appel, jamais sa sortie', async () => {
    const ref = writeLines(dir, 'copilot', 'c1',
      { type: 'tool.execution_start', data: { toolCallId: 'c1', arguments: { command: 'pnpm dev', mode: 'async', shellId: 'sh1' } } },
      { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'shell lancé' } } })
    const shellFile = join(dir, 'shell.jsonl')
    const other = JSON.stringify({ type: 'tool.execution_complete', data: { toolCallId: 'zz-9', success: true, result: { content: 'sortie de zz' } } })
    const read = JSON.stringify({ type: 'tool.execution_complete', data: { toolCallId: 'rd-1', success: true, result: { content: 'prêt sur :5173' } } })
    const stale = { ...ref, shellId: 'sh1', shellOutput: { file: shellFile, offset: 0, length: Buffer.byteLength(other) }, shellReadId: 'rd-1' }
    // Réécrit : la position tombe sur la complétion d'un autre appel, la bonne lecture est plus loin
    writeFileSync(shellFile, [other, read].join('\n') + '\n')
    expect(await readCommandDetail(stale, CTX)).toMatchObject({ lines: ['prêt sur :5173'] })
    // Bonne lecture disparue : retour à la sortie de la ligne de fin de la commande
    writeFileSync(shellFile, other + '\n')
    expect(await readCommandDetail(stale, CTX)).toMatchObject({ lines: ['shell lancé'] })
    // Sans identifiant de lecture, la ligne du shell n'est jamais prise
    expect(await readCommandDetail({ ...stale, shellReadId: undefined }, CTX)).toMatchObject({ lines: ['shell lancé'] })
  })

  it('fin reconnue sans aucun champ de fin : format inconnu (Copilot sans result)', async () => {
    const ref = writeLines(dir, 'copilot', 'c3',
      { type: 'tool.execution_start', data: { toolCallId: 'c3', arguments: { command: 'x' } } },
      { type: 'tool.execution_complete', data: { toolCallId: 'c3', success: true } })
    expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'format inconnu' })
  })

  it('VS Code : fin forcée sans emplacement, invocation non terminée dans le journal → introuvable', async () => {
    const inv = { kind: 'toolInvocationSerialized', toolCallId: 'v3', isComplete: false, toolSpecificData: { commandLine: { original: 'pnpm watch' } } }
    const line = { kind: 2, v: [{ response: [inv] }] }
    const ref = { ...writeLines(dir, 'vscode', 'v3', line, null), end: undefined, endTs: SINCE + 4000 }
    expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'introuvable' })
  })

  it('VS Code : invocation retrouvée par son toolCallId, sortie et code de sortie', async () => {
    const inv = { toolCallId: 'v1', isComplete: true, toolSpecificData: { commandLine: { original: 'npm run x' }, terminalCommandOutput: { text: 'boom' }, terminalCommandState: { exitCode: 2 } } }
    const line = { kind: 2, v: [{ response: [{ kind: 'toolInvocationSerialized', ...inv }] }] }
    const ref = writeLines(dir, 'vscode', 'v1', line, line)
    expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'npm run x', state: 'failed', exitCode: 2, lines: ['boom'] })
  })

  it('VS Code : sinon les éléments texte de resultDetails.output', async () => {
    const inv = { kind: 'toolInvocationSerialized', toolCallId: 'v2', isComplete: true, toolSpecificData: { commandLine: { original: 'ls' } }, resultDetails: { output: [{ type: 'embed', isText: true, value: 'a.txt' }, { type: 'embed', isText: false, value: 'AAAA' }] } }
    const line = { kind: 1, k: ['requests', 0, 'response'], v: [inv] }
    expect(await readCommandDetail(writeLines(dir, 'vscode', 'v2', line, line), CTX)).toMatchObject({ command: 'ls', state: 'ok', lines: ['a.txt'] })
  })

  it('en cours : texte complet, aucune sortie', async () => {
    const ref = { ...writeLines(dir, 'claude', 't1', START_T1, null), end: undefined, endTs: undefined }
    expect(await readCommandDetail(ref, { ...CTX, now: ref.since + 5000 })).toMatchObject({ command: 'pnpm test', state: 'running', lines: [], durationMs: 5000 })
  })

  it('texte de la commande nettoyé et plafonné à 200 lignes', async () => {
    const long = Array.from({ length: 250 }, (_, i) => `echo ${i}\x1b[2K`).join('\r\n')
    const ref = writeLines(dir, 'claude', 't1', claudeStart('t1', long), END_T1)
    const d = await readCommandDetail(ref, CTX)
    expect(d).toMatchObject({ commandHidden: 50 })
    const command = (d as { command: string }).command
    expect(command.split('\n')).toHaveLength(200)
    expect(command.split('\n')[199]).toBe('echo 199')
  })

  it('sortie : les maxLines dernières et le nombre masqué ; aucune ligne de plus de 1000 caractères', async () => {
    const out = Array.from({ length: 100_000 }, (_, i) => (i === 99_999 ? 'y'.repeat(5000) : 'l' + i)).join('\n')
    const ref = writeLines(dir, 'claude', 't1', START_T1, { ...END_T1, toolUseResult: { stdout: out, stderr: '' } })
    const d = (await readCommandDetail(ref, { ...CTX, maxLines: 20 })) as { lines: string[]; hiddenBefore: number }
    expect(d.lines).toHaveLength(20)
    expect(d.hiddenBefore).toBe(99_980)
    expect(d.lines[0]).toBe('l99980')
    expect(Math.max(...d.lines.map((l) => l.length))).toBe(1000)
  })

  it('position périmée (fichier réécrit) : recherche de secours, jamais un autre appel', async () => {
    const ref = writeLines(dir, 'claude', 't1', START_T1, END_T1)
    writeFileSync(ref.start!.file, [JSON.stringify(START_T9), JSON.stringify(START_T1), JSON.stringify(END_T1)].join('\n') + '\n')
    expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'pnpm test', lines: ['tout va bien'] })
    writeFileSync(ref.start!.file, JSON.stringify(START_T9) + '\n')
    expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'introuvable' })
  })

  it('fichier tronqué ou disparu : introuvable', async () => {
    const ref = writeLines(dir, 'claude', 't1', START_T1, END_T1)
    writeFileSync(ref.start!.file, '')
    expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'introuvable' })
    rmSync(ref.start!.file)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'introuvable' })
  })

  it('ligne trop grande, désactivé sans lecture, format inconnu', async () => {
    const big = { ...writeLines(dir, 'claude', 't1', START_T1, END_T1) }
    big.end = { ...big.end!, length: LINE_CAP + 1 }
    expect(await readCommandDetail(big, CTX)).toEqual({ unavailable: 'trop volumineux' })
    const spy = vi.spyOn(fsp, 'open')
    expect(await readCommandDetail(big, { ...CTX, enabled: false })).toEqual({ unavailable: 'désactivé' })
    expect(spy).not.toHaveBeenCalled()
    // Contre-épreuve : l'espion voit bien les ouvertures du module quand la lecture est active
    await readCommandDetail(big, CTX)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    const odd = writeLines(dir, 'claude', 't1', { t1: 'x' }, { t1: 'y' })
    expect(await readCommandDetail(odd, CTX)).toEqual({ unavailable: 'format inconnu' })
  })

  it('aucune journalisation du contenu ; une erreur est journalisée par son seul code', async () => {
    const logs: unknown[][] = []
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a))
    const ref = writeLines(dir, 'claude', 't1', START_T1, END_T1)
    await readCommandDetail(ref, CTX)
    expect(logs).toEqual([])
    rmSync(ref.start!.file)
    await readCommandDetail(ref, CTX)
    expect(logs.length).toBeGreaterThan(0)
    for (const a of logs) {
      const s = a.map(String).join(' ')
      expect(s).toContain('ENOENT')
      expect(s).not.toContain(dir)
      expect(s).not.toContain('pnpm test')
    }
  })
})

describe('lecteurs bas niveau', () => {
  it('readLineAt : lecture positionnelle, plafond, erreur → null', async () => {
    const file = join(dir, 'f.jsonl')
    writeFileSync(file, 'abc\néàü\n')
    expect(await readLineAt({ file, offset: 4, length: Buffer.byteLength('éàü') })).toBe('éàü')
    expect(await readLineAt({ file, offset: 0, length: LINE_CAP + 1 })).toBe('trop volumineux')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await readLineAt({ file: join(dir, 'absent'), offset: 0, length: 3 })).toBeNull()
  })

  it('findLineBackward : dernière ligne acceptée, à travers les blocs, ligne géante ignorée, fenêtre bornée', async () => {
    const file = join(dir, 'g.jsonl')
    const pad = Array.from({ length: 40_000 }, (_, i) => JSON.stringify({ i, pad: 'p'.repeat(60) })).join('\n')
    const huge = JSON.stringify({ id: 'k', huge: 'h'.repeat(LINE_CAP + 10) })
    writeFileSync(file, [JSON.stringify({ id: 'k', n: 1 }), JSON.stringify({ id: 'k', n: 2 }), pad, huge, JSON.stringify({ id: 'k', n: 3, bad: true }), 'pas du json "k"'].join('\n') + '\n')
    const accept = (o: unknown) => !(o as { bad?: boolean }).bad
    expect(await findLineBackward(file, '"k"', accept)).toEqual({ id: 'k', n: 2 })
    expect(await findLineBackward(file, '"k"', accept, 1024 * 1024)).toBeNull()
    expect(await findLineBackward(file, '"absent"', () => true)).toBeNull()
  })

  it('extract : aucun champ attendu → objet vide', () => {
    expect(extract('claude', 't1', { t1: 'x' }, { t1: 'y' })).toEqual({})
    expect(extract('copilot', 'c1', null, undefined)).toEqual({})
  })
})

describe('SessionManager.commandDetail', () => {
  it('lit la commande par son identifiant ; appel inconnu → introuvable', async () => {
    const home = mkdtempSync(join(tmpdir(), 'ng-detail-mgr-'))
    const id = 's-detail'
    const sdir = join(home, 'session-state', id)
    mkdirSync(sdir, { recursive: true })
    const line = (type: string, data: unknown) => JSON.stringify({ type, timestamp: new Date().toISOString(), data })
    writeFileSync(join(sdir, 'events.jsonl'), [
      line('session.start', { context: { cwd: 'D:/git/x' } }),
      line('tool.execution_start', { toolCallId: 'call-1', toolName: 'powershell', arguments: { command: 'pnpm test' } }),
      line('tool.execution_complete', { toolCallId: 'call-1', success: true, result: { content: 'vert' } }),
    ].join('\n') + '\n')
    const mgr = new SessionManager(
      { events: () => {}, sessions: () => {}, progress: () => {}, estimates: () => {} },
      home,
      new ModelEstimator({ enabled: false, run: async () => '' }),
    )
    await mgr['scan']()
    await mgr['poll']()
    expect(await mgr.commandDetail(id, 'call-1', { maxLines: 200, enabled: true })).toMatchObject({ command: 'pnpm test', cwd: 'D:/git/x', state: 'ok', lines: ['vert'] })
    expect(await mgr.commandDetail(id, 'absent', { maxLines: 200, enabled: true })).toEqual({ unavailable: 'introuvable' })
    expect(await mgr.commandDetail('inconnue', 'call-1', { maxLines: 200, enabled: true })).toEqual({ unavailable: 'introuvable' })
    expect(await mgr.commandDetail(id, 'call-1', { maxLines: 200, enabled: false })).toEqual({ unavailable: 'désactivé' })
    rmSync(home, { recursive: true, force: true })
  })
})
