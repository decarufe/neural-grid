import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync, appendFileSync, readFileSync, promises } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { classifyRun, classifyTool, patchFiles, resolvePath, withPaths } from '../electron/classify'
import { cpuUsage } from '../electron/sysmon'
import { selectSessions } from '../electron/watcher'
import { Machine } from '../src/state'
import type { NeuralEvent } from '../shared/types'
import { createContext, normalize } from '../electron/normalize'
import { LineTailer } from '../electron/tail'
import { parsePlan, ProgressEstimator } from '../electron/progress'
import { TOOL_STALE_MS } from '../shared/activity'
import { defaultSettings, parsePrice, sanitizeSettings } from '../src/settings'

const MCP = ['Context7', 'playwright', 'azure-devops']

describe('classifyTool', () => {
  it('commandes shell', () => {
    const c = classifyTool('powershell', { command: 'npm test -- --watch=false', description: 'x' })
    expect(c.category).toBe('command')
    expect(c.label).toBe('npm test -- --watch=false')
  })
  it('commands : commandes découpées, absentes quand le libellé dit déjà tout', () => {
    expect(classifyTool('bash', { command: 'pnpm test' }).commands).toBeUndefined()
    expect(classifyTool('bash', {}).commands).toBeUndefined()
    const c = classifyTool('Bash', { command: 'cd app && pnpm test' })
    expect(c).toMatchObject({ label: 'cd app && pnpm test', commands: ['cd app', '&& pnpm test'] })
    const long = 'echo ' + 'x'.repeat(200)
    expect(classifyTool('bash', { command: long })).toMatchObject({ commands: [long] })
    expect(classifyTool('bash', { command: long }).label).toHaveLength(80)
    expect(classifyTool('powershell', { command: 'cd "C:\\a\\"; ls' }).commands).toEqual(['cd "C:\\a\\"', 'ls'])
    expect(classifyTool('read_powershell', { command: 'a; b' }).commands).toBeUndefined()
  })
  it('éditions avec chemin', () => {
    const c = classifyTool('edit', { path: 'D:\\git\\app\\src\\index.ts', old_str: 'a', new_str: 'b' })
    expect(c.category).toBe('edit')
    expect(c.files).toEqual(['D:\\git\\app\\src\\index.ts'])
    expect(c.label).toBe('src/index.ts')
  })
  it('apply_patch en texte brut', () => {
    const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Add File: src/b.ts\n+z\n*** End Patch'
    const c = classifyTool('apply_patch', patch)
    expect(c.category).toBe('edit')
    expect(c.files).toEqual(['src/a.ts', 'src/b.ts'])
  })
  it('skill', () => {
    expect(classifyTool('skill', { skill: 'dataviz' })).toMatchObject({ category: 'skill', group: 'dataviz' })
  })
  it('MCP déclaré (insensible à la casse)', () => {
    expect(classifyTool('context7-query-docs', {}, MCP)).toMatchObject({ category: 'mcp', group: 'context7', label: 'query-docs' })
    expect(classifyTool('azure-devops-wit_get_work_item', {}, MCP)).toMatchObject({ category: 'mcp', group: 'azure-devops' })
  })
  it('MCP non déclaré par heuristique', () => {
    expect(classifyTool('github-mcp-server-search_code', {}, MCP)).toMatchObject({ category: 'mcp', group: 'github-mcp-server', label: 'search_code' })
    expect(classifyTool('mcp__neon__run_sql', {})).toMatchObject({ category: 'mcp', group: 'neon', label: 'run_sql' })
  })
  it('lecture, web, sous-agents', () => {
    expect(classifyTool('grep', { pattern: 'foo' }).category).toBe('read')
    expect(classifyTool('web_fetch', { url: 'https://example.com/a' })).toMatchObject({ category: 'web', label: 'example.com' })
    expect(classifyTool('task', { name: 'explorer', prompt: 'secret' })).toMatchObject({ category: 'subagent', label: 'explorer' })
  })
  it('patchFiles format diff unifié', () => {
    expect(patchFiles('--- a/x.ts\n+++ b/x.ts\n@@')).toEqual(['x.ts'])
  })
})

describe('lectures de SKILL.md', () => {
  it('view sur un SKILL.md → skill = dossier parent', () => {
    expect(classifyTool('view', { path: 'C:\\x\\.agents\\skills\\tdd\\SKILL.md' })).toMatchObject({ category: 'read', skill: 'tdd' })
    expect(classifyTool('str_replace_based_edit_tool', { command: 'view', path: '/home/u/skills/brainstorming/skill.md' })).toMatchObject({
      category: 'read',
      skill: 'brainstorming'
    })
  })
  it('un view ordinaire n’a pas de skill', () => {
    expect(classifyTool('view', { path: 'C:\\x\\src\\index.ts' }).skill).toBeUndefined()
    expect(classifyTool('str_replace_based_edit_tool', { command: 'create', path: '/s/tdd/SKILL.md' }).skill).toBeUndefined()
  })
})

describe('normalize : skills', () => {
  it('skill.invoked user-invoked → explicite, sans contenu ni description', () => {
    const e = normalize(
      {
        type: 'skill.invoked',
        timestamp: '2026-11-17T02:55:45Z',
        data: { name: 'brainstorming', trigger: 'user-invoked', source: 'plugin', content: 'CONTENU-SECRET', description: 'DESC-SECRET', path: '/p/SKILL.md' }
      },
      createContext('s1', [])
    )
    expect(e).toEqual({ kind: 'skill', sessionId: 's1', ts: Date.parse('2026-11-17T02:55:45Z'), name: 'brainstorming', trigger: 'user', source: 'plugin' })
    expect(JSON.stringify(e)).not.toContain('SECRET')
  })
  it('skill.invoked_ref agent-invoked d’un sous-agent → implicite avec agentId', () => {
    const e = normalize(
      { type: 'skill.invoked_ref', agentId: 'a7', data: { name: 'x'.repeat(80), trigger: 'agent-invoked', source: 'personal-agents-très-long-nom' } },
      createContext('s1', [])
    )
    expect(e).toMatchObject({ kind: 'skill', trigger: 'agent', agentId: 'a7' })
    if (e?.kind !== 'skill') throw new Error('kind')
    expect(e.name.length).toBeLessThanOrEqual(60)
    expect(e.source!.length).toBeLessThanOrEqual(24)
  })
  it('skill.invoked sans nom est ignoré', () => {
    expect(normalize({ type: 'skill.invoked', data: { trigger: 'user-invoked' } }, createContext('s', []))).toBeNull()
  })
})

describe('normalize', () => {
  it('usage_record → crédits et contexte', () => {
    const ctx = createContext('s1', MCP)
    const e = normalize(
      {
        type: 'session.usage_record',
        timestamp: '2026-11-17T02:55:45Z',
        data: {
          usage: {
            model: 'claude-sonnet-5.5', inputTokens: 66303, outputTokens: 120, cacheReadTokens: 60000,
            maxPromptTokens: 272000, cost: 1, copilotUsage: { totalNanoAiu: 850276000 }
          }
        }
      },
      ctx
    )
    expect(e).toMatchObject({ kind: 'usage', nanoAiu: 850276000, input: 66303, maxPrompt: 272000, premium: 1 })
  })
  it('associe start et complete, sans fuite de contenu', () => {
    const ctx = createContext('s1', MCP)
    const start = normalize(
      { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'edit', arguments: { path: 'a.ts', old_str: 'SECRET', new_str: 'SECRET2' } } },
      ctx
    )
    const end = normalize({ type: 'tool.execution_complete', data: { toolCallId: 'c1', success: false, result: { content: 'SECRET3' } } }, ctx)
    expect(start).toMatchObject({ kind: 'tool', phase: 'start', category: 'edit', files: ['a.ts'] })
    expect(end).toMatchObject({ kind: 'tool', phase: 'end', success: false, category: 'edit' })
    expect(JSON.stringify([start, end])).not.toContain('SECRET')
  })
  it('user.message ne transporte pas le texte', () => {
    const e = normalize({ type: 'user.message', data: { content: 'mot de passe', transformedContent: 'x' } }, createContext('s', []))
    expect(JSON.stringify(e)).not.toContain('passe')
  })
  it('checkpoint', () => {
    const e = normalize(
      {
        type: 'session.usage_checkpoint',
        data: {
          totalNanoAiu: 181160813000, totalPremiumRequests: 3,
          accountingSnapshot: { codeChanges: { linesAdded: 585, linesRemoved: 2, filesModifiedCount: 2, filesModified: ['x'] } }
        }
      },
      createContext('s', [])
    )
    expect(e).toMatchObject({ kind: 'checkpoint', totalNanoAiu: 181160813000, premiumRequests: 3, linesAdded: 585, filesModified: 2 })
  })
  it('ignore les types inconnus', () => {
    expect(normalize({ type: 'model.messages_snapshot', data: {} }, createContext('s', []))).toBeNull()
  })
})

describe('LineTailer', () => {
  it('gère les lignes partielles et la troncature', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ng-'))
    const f = join(dir, 'events.jsonl')
    writeFileSync(f, '{"a":1}\n{"b":')
    const t = new LineTailer(f)
    expect(await t.read()).toEqual(['{"a":1}'])
    appendFileSync(f, '2}\n')
    expect(await t.read()).toEqual(['{"b":2}'])
    expect(await t.read()).toEqual([])
    writeFileSync(f, '{"c":3}\n')
    expect(await t.read()).toEqual(['{"c":3}'])
  })
  it('fichier absent → aucune ligne', async () => {
    expect(await new LineTailer(join(tmpdir(), 'nope-' + Date.now())).read()).toEqual([])
  })
  it('readLines : position et longueur en octets, CRLF et lignes vides', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ng-')), 'events.jsonl')
    writeFileSync(f, 'é1\r\n\n{"a":2}\n')
    const t = new LineTailer(f)
    expect(await t.readLines()).toEqual([
      { text: 'é1', offset: 0, length: 3 },
      { text: '{"a":2}', offset: 6, length: 7 }
    ])
  })
  it('readLines : ligne incomplète gardée, caractère UTF-8 coupé recollé, positions absolues', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ng-')), 'events.jsonl')
    const bytes = Buffer.from('x\nhé', 'utf8') // h=0x68, é=0xC3 0xA9
    writeFileSync(f, bytes.subarray(0, bytes.length - 1))
    const t = new LineTailer(f)
    expect(await t.readLines()).toEqual([{ text: 'x', offset: 0, length: 1 }])
    appendFileSync(f, Buffer.concat([bytes.subarray(bytes.length - 1), Buffer.from('!\n')]))
    expect(await t.readLines()).toEqual([{ text: 'hé!', offset: 2, length: 4 }])
    expect(readFileSync(f).subarray(2, 6).toString('utf8')).toBe('hé!')
  })
})

describe('progression', () => {
  it('parsePlan', () => {
    const items = parsePlan('# Plan\n- [x] Étape **une**\n- [ ] Étape deux\n1. [X] trois\n* [ ] quatre\ntexte')
    expect(items.map((i) => i.done)).toEqual([true, false, true, false])
    expect(items[0].text).toBe('Étape une')
  })
  it('ETA basé sur la durée des étapes', () => {
    const p = new ProgressEstimator('s')
    const t0 = 1_000_000
    p.onEvent({ kind: 'user', sessionId: 's', ts: t0 })
    p.setPlan('- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d', t0)
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 1000, phase: 'start' })
    p.setPlan('- [x] a\n- [ ] b\n- [ ] c\n- [ ] d', t0 + 60_000)
    p.setPlan('- [x] a\n- [x] b\n- [ ] c\n- [ ] d', t0 + 120_000)
    const s = p.snapshot(t0 + 120_000)
    expect(s.ratio).toBe(0.5)
    expect(s.state).toBe('working')
    expect(s.etaMs).toBeGreaterThan(100_000)
    expect(s.etaMs).toBeLessThan(140_000)
  })
  it('sans plan : heuristique par phases, puis attente', () => {
    const p = new ProgressEstimator('s')
    const t0 = 2_000_000
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0, phase: 'start' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 1000, phase: 'start', callId: '1', tool: 'edit', category: 'edit', group: 'edit', label: 'a.ts' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 2000, phase: 'start', callId: '2', tool: 'powershell', category: 'command', group: 'powershell', label: 'npm test' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 2500, phase: 'end', callId: '1', tool: 'edit', category: 'edit', group: 'edit', label: 'a.ts', success: true })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 2800, phase: 'end', callId: '2', tool: 'powershell', category: 'command', group: 'powershell', label: 'npm test', success: true })
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 3000, phase: 'end' })
    const working = p.snapshot(t0 + 4000)
    expect(working.rough).toBe(true)
    expect(working.phase).toBe('vérification')
    const idle = p.snapshot(t0 + 120_000)
    expect(idle.state).toBe('waiting')
    expect(idle.ratio).toBe(1)
  })
  it('une commande encore en cours après la fin du tour : pas d’attente tant qu’elle tourne', () => {
    const p = new ProgressEstimator('s')
    const t0 = 3_000_000
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0, phase: 'start' })
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 1000, phase: 'start', callId: 'c', tool: 'powershell', category: 'command', group: 'powershell', label: 'pnpm build' })
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 2000, phase: 'end' })
    expect(p.snapshot(t0 + 300_000).state).toBe('working')
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0 + 310_000, phase: 'end', callId: 'c', tool: 'powershell', category: 'command', group: 'powershell', label: 'pnpm build', success: true })
    expect(p.snapshot(t0 + 330_000).state).toBe('working') // délai de silence pas encore écoulé
    expect(p.snapshot(t0 + 400_000).state).toBe('waiting')
  })
  it('un sous-agent qui tourne encore : pas d’attente ; une commande abandonnée finit par être périmée', () => {
    const p = new ProgressEstimator('s')
    const t0 = 4_000_000
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0, phase: 'start' })
    p.onEvent({ kind: 'subagent', sessionId: 's', ts: t0 + 1000, phase: 'start', agentId: 'a1', name: 'explore' })
    p.onEvent({ kind: 'turn', sessionId: 's', ts: t0 + 2000, phase: 'end' })
    expect(p.snapshot(t0 + 600_000).state).toBe('working')
    p.onEvent({ kind: 'subagent', sessionId: 's', ts: t0 + 700_000, phase: 'end', agentId: 'a1', name: 'explore' })
    expect(p.snapshot(t0 + 800_000).state).toBe('waiting')

    const q = new ProgressEstimator('q')
    q.onEvent({ kind: 'tool', sessionId: 'q', ts: t0, phase: 'start', callId: 'x', tool: 'bash', category: 'command', group: 'bash', label: 'sleep' })
    expect(q.snapshot(t0 + TOOL_STALE_MS - 1).state).toBe('working')
    expect(q.snapshot(t0 + TOOL_STALE_MS + 1).state).toBe('waiting')
  })
  it('une question posée à l’utilisateur (ask_user) n’est pas du travail en cours', () => {
    const p = new ProgressEstimator('s')
    const t0 = 5_000_000
    p.onEvent({ kind: 'tool', sessionId: 's', ts: t0, phase: 'start', callId: 'q', tool: 'ask_user', category: 'system', group: 'ask_user', label: '?' })
    expect(p.snapshot(t0 + 120_000).state).toBe('waiting')
  })
})

describe('classifyRun', () => {
  it('compilation', () => {
    for (const c of ['pnpm build', 'npm run build', 'npx tsc --noEmit', 'dotnet build -c Release', 'cargo build --release', 'electron-vite build', 'make -j8', 'pnpm typecheck', 'python -m compileall src', 'go build ./...'])
      expect(classifyRun(c), c).toBe('build')
  })
  it('tests unitaires', () => {
    for (const c of ['pnpm test', 'npm test -- --watch=false', 'pnpm run test:unit', 'vitest run', 'npx jest --ci', 'pytest -q', 'python -m pytest tests/unit', 'dotnet test', 'go test ./...', 'cargo test'])
      expect(classifyRun(c), c).toBe('unit')
  })
  it('tests UI / E2E', () => {
    for (const c of ['npx playwright test', 'pnpm test:e2e', 'pnpm exec cypress run', 'npm run test:ui', 'pnpm test:visual'])
      expect(classifyRun(c), c).toBe('ui')
  })
  it('tests système / intégration', () => {
    for (const c of ['pnpm test:system', 'npm run test:integration', 'pytest tests/system -q', 'dotnet test tests/IntegrationTests.csproj', 'dotnet test SystemTests'])
      expect(classifyRun(c), c).toBe('system')
  })
  it('commande composée : la famille la plus haute l’emporte', () => {
    expect(classifyRun('pnpm build && pnpm test')).toBe('unit')
    expect(classifyRun('cd app; pnpm build; pnpm test:e2e')).toBe('ui')
    expect(classifyRun('cd D:\git\app && pnpm build')).toBe('build')
  })
  it('PowerShell : .cmd, appel &, variables d’environnement', () => {
    expect(classifyRun('& pnpm.cmd test')).toBe('unit')
    expect(classifyRun('CI=1 pnpm test')).toBe('unit')
    expect(classifyRun('Measure-Command { dotnet build }')).toBe('build')
  })
  it('ignore les commandes qui ne font que mentionner un mot-clé', () => {
    for (const c of ['git commit -m "fix build and test"', 'grep -r "pnpm test" docs', 'echo build', 'cat build.log', 'rg tsc src', 'git status', 'pnpm install', 'ls tests/system'])
      expect(classifyRun(c), c).toBeUndefined()
  })
  it('monorepos : options avec valeur avant la sous-commande', () => {
    for (const c of ['pnpm --filter web test', 'pnpm --filter=web test', 'pnpm -C app test', 'pnpm --dir app test', 'pnpm --workspace-concurrency=1 -r test', 'npm --prefix web test', 'yarn workspace web test', 'pnpm --filter ./packages/* test'])
      expect(classifyRun(c), c).toBe('unit')
    for (const c of ['pnpm --filter @scope/x build', 'pnpm -F web build', 'pnpm --reporter=append-only -r build', 'pnpm --filter e2e build'])
      expect(classifyRun(c), c).toBe('build')
  })
  it('enveloppes : cmd /c, bash -c, pwsh -Command, sous-shell', () => {
    for (const c of ['cmd /c "pnpm test"', 'bash -c "pnpm test"', 'bash -lc "cd /mnt/c/x && pnpm test"', 'pwsh -Command "pnpm test"', 'ssh dev "pnpm test"', '(cd app && pnpm test)'])
      expect(classifyRun(c), c).toBe('unit')
    expect(classifyRun('sh -c "make"')).toBe('build')
    expect(classifyRun('cmd /c "pnpm build"')).toBe('build')
  })
  it('installation, aide, version, arrêt et fichiers de configuration ne sont pas des exécutions', () => {
    for (const c of ['pnpm add -D vitest', 'npm install --save-dev jest', 'pnpm remove cypress', 'npx -y playwright install', 'playwright install chromium', 'npx cypress open', 'npx playwright show-report', 'tsc --version', 'vitest --help', 'jest --version', 'dotnet test --help', 'pip install pytest', 'dotnet add package xunit', 'dotnet new xunit', 'pkill -f vitest', 'Stop-Process -Name playwright', 'pnpm why vitest', 'npm ls jest', 'Set-Content vitest.config.ts', 'New-Item playwright.config.ts', 'eslint jest.config.js', 'prettier --write webpack.config.js', 'Test-Path cypress.config.ts'])
      expect(classifyRun(c), c).toBeUndefined()
  })
  it('here-strings et heredocs sont des données, pas des commandes', () => {
    expect(classifyRun("@'\nimport { it } from 'vitest'\n'@ | Set-Content test/x.test.ts")).toBeUndefined()
    expect(classifyRun("cat > test/x.test.ts <<'EOF'\nimport { it } from 'vitest'\nEOF")).toBeUndefined()
    expect(classifyRun('cat <<EOF\npnpm test\nEOF')).toBeUndefined()
    // une exécution placée après un long corps n'est pas perdue par la troncature
    expect(classifyRun('cat > a.ts <<EOF\n' + 'x'.repeat(2500) + '\nEOF\npnpm build')).toBe('build')
  })
  it('chemins et exclusions ne déterminent pas la famille', () => {
    for (const c of ['New-Item -Path test/e2e', 'Set-Content tests/system/a.ts', 'Test-Path tests/integration', 'eslint e2e', 'prettier --check e2e'])
      expect(classifyRun(c), c).toBeUndefined()
    for (const c of ['vitest run --exclude e2e/**', 'pytest --ignore=tests/e2e', 'jest --testPathIgnorePatterns=e2e', 'pnpm test:unit --exclude e2e', 'pnpm exec vitest run src/ui.test.ts', 'vitest run test/system.test.ts'])
      expect(classifyRun(c), c).toBe('unit')
  })
  it('dotnet test --filter par catégorie', () => {
    expect(classifyRun('dotnet test --filter Category=UI')).toBe('ui')
    expect(classifyRun('dotnet test --filter "TestCategory=UI"')).toBe('ui')
    expect(classifyRun('dotnet test --filter Category=Integration')).toBe('system')
    expect(classifyRun('dotnet test --filter "FullyQualifiedName~Integration"')).toBe('system')
    expect(classifyRun('dotnet test --filter "Category!=UI"')).toBe('unit')
  })
  it('make, gradle : cibles de test et exclusions', () => {
    expect(classifyRun('make test')).toBe('unit')
    expect(classifyRun('make check')).toBe('unit')
    expect(classifyRun('make -j8')).toBe('build')
    for (const c of ['make clean', 'make install', 'clang --version', 'ninja -t clean']) expect(classifyRun(c), c).toBeUndefined()
    expect(classifyRun('./gradlew clean build -x test')).toBe('build')
    expect(classifyRun('./gradlew test')).toBe('unit')
    expect(classifyRun('gradlew.bat assembleDebug')).toBe('build')
  })
  it('classifyTool expose la famille sans fuite de la commande', () => {
    const c = classifyTool('powershell', { command: 'pnpm test --token=SECRET' })
    expect(c.run).toBe('unit')
    const start = normalize({ type: 'tool.execution_start', data: { toolCallId: 'r1', toolName: 'powershell', arguments: { command: 'dotnet build' } } }, createContext('s', []))
    const end = normalize({ type: 'tool.execution_complete', data: { toolCallId: 'r1', success: true } }, createContext('s', []))
    expect(start).toMatchObject({ kind: 'tool', phase: 'start', run: 'build' })
    expect(end).toBeNull() // contexte différent : pas de start associé
    const ctx = createContext('s', [])
    normalize({ type: 'tool.execution_start', data: { toolCallId: 'r2', toolName: 'powershell', arguments: { command: 'dotnet build' } } }, ctx)
    expect(normalize({ type: 'tool.execution_complete', data: { toolCallId: 'r2', success: false } }, ctx)).toMatchObject({ phase: 'end', run: 'build', success: false })
  })
  it('les autres outils n’ont pas de famille', () => {
    expect(classifyTool('edit', { path: 'a.ts' }).run).toBeUndefined()
    expect(classifyTool('powershell', { command: 'git status' }).run).toBeUndefined()
  })
})

describe('cpuUsage', () => {
  it('rapport occupé / total entre deux relevés', () => {
    expect(cpuUsage({ busy: 100, total: 1000 }, { busy: 150, total: 1100 })).toBe(0.5)
  })
  it('aucune évolution ou compteur remis à zéro → 0, borné à 1', () => {
    expect(cpuUsage({ busy: 10, total: 100 }, { busy: 10, total: 100 })).toBe(0)
    expect(cpuUsage({ busy: 10, total: 100 }, { busy: 5, total: 50 })).toBe(0)
    expect(cpuUsage({ busy: 0, total: 0 }, { busy: 300, total: 200 })).toBe(1)
  })
})

describe('Machine (état de l’ordinateur local)', () => {
  const tool = (phase: 'start' | 'end', callId: string, ts: number, run: 'build' | 'unit' | 'ui' | 'system', success?: boolean): NeuralEvent => ({
    kind: 'tool', sessionId: 's', ts, phase, callId, tool: 'powershell', category: 'command', group: 'powershell', label: 'x', run, success
  })
  it('mesure la durée entre start et end, par famille', () => {
    const m = new Machine()
    m.onEvent(tool('start', 'a', 1000, 'unit'))
    expect(m.running('unit', 2000)).toBe(1)
    m.onEvent(tool('end', 'a', 5000, 'unit', true))
    m.onEvent(tool('start', 'b', 6000, 'unit'))
    m.onEvent(tool('end', 'b', 8000, 'unit', false))
    expect(m.runs.unit).toMatchObject({ count: 2, done: 2, fails: 1, totalMs: 6000, lastMs: 2000, maxMs: 4000, recent: [4000, 2000] })
    expect(m.running('unit', 9000)).toBe(0)
    expect(m.runs.build.count).toBe(0)
  })
  it('un appel sans fin devient périmé et un end orphelin est ignoré', () => {
    const m = new Machine()
    m.onEvent(tool('start', 'a', 0, 'ui'))
    expect(m.running('ui', 60_000)).toBe(1)
    expect(m.running('ui', 31 * 60_000)).toBe(0)
    m.onEvent(tool('end', 'zzz', 10, 'ui', true))
    expect(m.runs.ui.done).toBe(0)
  })
  it('échantillons CPU : fenêtre, moyenne, pic, reset', () => {
    const m = new Machine()
    const base = { memUsed: 1, memTotal: 2, cores: 4, model: 'x' }
    for (let i = 0; i < 5; i++) m.onSys({ ts: i * 1000, cpu: i / 10, ...base })
    expect(m.latest?.cpu).toBe(0.4)
    expect(m.cpuStats(2000)).toEqual({ avg: (0.4 + 0.3 + 0.2) / 3, peak: 0.4 })
    m.reset()
    expect(m.latest).toBeNull()
    expect(m.runs.unit.count).toBe(0)
  })
})

describe('selectSessions', () => {
  const now = 10_000_000_000
  const s = (id: string, ageMs: number) => ({ id, mtime: now - ageMs })
  const MIN = 60_000
  it('garde au plus les 5 plus récentes de la dernière heure, triées de la plus récente à la plus ancienne', () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => s(id, 10 * MIN + i * 1000))
    expect(selectSessions(list, now).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  it('écarte celles dont la dernière activité dépasse la rétention, même sous le maximum', () => {
    const list = [s('r0', MIN), s('r1', 59 * MIN), s('old', 61 * MIN)]
    expect(selectSessions(list, now).map((c) => c.id)).toEqual(['r0', 'r1'])
  })
  it('liste vide ou aucune session récente', () => {
    expect(selectSessions([], now)).toEqual([])
    expect(selectSessions([s('x', 9 * 60 * MIN)], now)).toEqual([])
  })
})

describe('Machine : rejeu dans le désordre et changement de source', () => {
  const ev = (phase: 'start' | 'end', callId: string, ts: number): NeuralEvent => ({
    kind: 'tool', sessionId: 's', ts, phase, callId, tool: 'powershell', category: 'command', group: 'powershell', label: 'x', run: 'build', success: true
  })
  it('« dernière durée » suit l’horodatage de fin, pas l’ordre d’arrivée', () => {
    const m = new Machine()
    // session A (récente) rejouée avant la session B (plus ancienne)
    m.onEvent(ev('start', 'a', 10_000))
    m.onEvent(ev('end', 'a', 15_000)) // 5 s
    m.onEvent(ev('start', 'b', 1_000))
    m.onEvent(ev('end', 'b', 3_000)) // 2 s, plus ancienne
    expect(m.runs.build.recent).toEqual([2000, 5000])
    expect(m.runs.build.lastMs).toBe(5000)
  })
  it('resetRuns conserve l’historique CPU/RAM, reset l’efface', () => {
    const m = new Machine()
    m.onSys({ ts: 1, cpu: 0.5, memUsed: 1, memTotal: 2, cores: 4, model: 'x' })
    m.onEvent(ev('start', 'a', 0))
    m.resetRuns()
    expect(m.latest?.cpu).toBe(0.5)
    expect(m.runs.build.count).toBe(0)
    expect(m.running('build', 10)).toBe(0)
    m.reset()
    expect(m.latest).toBeNull()
  })
})

describe('LineTailer : fichier qui disparaît', () => {
  it('le fichier supprimé entre stat et open ne fait pas échouer la lecture', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ng-tail-')), 'events.jsonl')
    writeFileSync(file, '{"a":1}\n')
    const t = new LineTailer(file)
    const spy = vi.spyOn(promises, 'open').mockRejectedValueOnce(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
    await expect(t.read()).resolves.toEqual([])
    spy.mockRestore()
    await expect(t.read()).resolves.toEqual(['{"a":1}'])
  })
})

describe('classifyTool : outils Claude Code', () => {
  it.each([
    ['Bash', { command: 'pnpm test' }, 'command', 'unit'],
    ['PowerShell', { command: 'dotnet build' }, 'command', 'build'],
    ['Read', { file_path: 'C:/p/skills/tdd/SKILL.md' }, 'read', undefined],
    ['Grep', { pattern: 'foo' }, 'read', undefined],
    ['Glob', { pattern: '**/*.ts' }, 'read', undefined],
    ['Edit', { file_path: 'C:/p/a.ts' }, 'edit', undefined],
    ['Write', { file_path: 'C:/p/b.ts' }, 'edit', undefined],
    ['WebFetch', { url: 'https://example.com/x' }, 'web', undefined],
    ['WebSearch', { query: 'vitest' }, 'web', undefined],
    ['Agent', { subagent_type: 'Explore', description: 'chercher' }, 'subagent', undefined],
    ['Task', { subagent_type: 'general-purpose' }, 'subagent', undefined],
    ['Skill', { skill: 'superpowers:brainstorming' }, 'skill', undefined],
    ['TodoWrite', { todos: [] }, 'system', undefined],
    ['mcp__github__create_issue', {}, 'mcp', undefined]
  ])('%s → %s', (name, args, category, run) => {
    const c = classifyTool(name, args)
    expect(c.category).toBe(category)
    expect(c.run).toBe(run)
  })
  it('Read d’un SKILL.md porte le nom du skill ; Edit garde le chemin', () => {
    expect(classifyTool('Read', { file_path: 'C:/p/skills/tdd/SKILL.md' }).skill).toBe('tdd')
    expect(classifyTool('Edit', { file_path: 'C:/p/a.ts' }).files).toEqual(['C:/p/a.ts'])
  })
  it('Agent est libellé par son type de sous-agent', () => {
    expect(classifyTool('Agent', { subagent_type: 'Explore' }).label).toBe('Explore')
  })
})

describe('réglages : unité et tarifs', () => {
  it('les réglages par défaut contiennent l’unité AIU et Claude activé', () => {
    expect(defaultSettings().cost).toEqual({ unit: 'aiu' })
    expect(defaultSettings().claude).toEqual({ enabled: true, mode: 'auto', online: true })
  })
  it('sanitizeSettings garde une unité connue et rejette le reste', () => {
    expect(sanitizeSettings({ cost: { unit: 'usd' } }).cost).toEqual({ unit: 'usd' })
    expect(sanitizeSettings({ cost: { unit: 'tokens' } }).cost).toEqual({ unit: 'tokens' })
    expect(sanitizeSettings({ cost: { unit: 'eur' } }).cost).toEqual({ unit: 'aiu' })
    expect(sanitizeSettings({ cost: 'usd' }).cost).toEqual({ unit: 'aiu' })
    expect(sanitizeSettings({}).cost).toEqual({ unit: 'aiu' })
  })
  it('parsePrice : vide → aucun prix, virgule décimale acceptée, négatif ou texte refusé', () => {
    expect(parsePrice('')).toBeNull()
    expect(parsePrice('   ')).toBeNull()
    expect(parsePrice('0.04')).toBe(0.04)
    expect(parsePrice(' 1,5 ')).toBe(1.5)
    expect(parsePrice('0')).toBe(0)
    expect(parsePrice('-1')).toBeUndefined()
    expect(parsePrice('abc')).toBeUndefined()
    expect(parsePrice('1.2.3')).toBeUndefined()
    expect(parsePrice('Infinity')).toBeUndefined()
  })
})

describe('chemin principal et ligne des appels d’outils', () => {
  it('resolvePath : absolus, relatifs sur le cwd, sans cwd ou ~ ignorés', () => {
    expect(resolvePath('src/a.ts', 'C:\\repo')).toBe('C:\\repo\\src\\a.ts')
    expect(resolvePath('./src/a.ts', '/home/u/repo')).toBe('/home/u/repo/src/a.ts')
    expect(resolvePath('../b.ts', '/r/x')).toBe('/r/b.ts')
    expect(resolvePath('C:/x/y.ts', '/z')).toBe('C:/x/y.ts')
    expect(resolvePath('\\\\srv\\share\\a.ts', '')).toBe('\\\\srv\\share\\a.ts')
    expect(resolvePath('a.ts', '')).toBeUndefined()
    expect(resolvePath('~/a.ts', '/r')).toBeUndefined()
  })
  it('classifyTool : chemin principal et ligne', () => {
    expect(classifyTool('view', { path: 'C:\\r\\a.ts', view_range: [12, 40] })).toMatchObject({ path: 'C:\\r\\a.ts', line: 12 })
    expect(classifyTool('Read', { file_path: '/r/a.ts', offset: 30 })).toMatchObject({ path: '/r/a.ts', line: 30 })
    expect(classifyTool('Read', { file_path: '/r/a.ts', offset: 0 }).line).toBeUndefined()
    expect(classifyTool('Edit', { file_path: '/r/a.ts' })).toMatchObject({ path: '/r/a.ts', files: ['/r/a.ts'] })
    expect(classifyTool('apply_patch', '*** Update File: a.ts\n*** Add File: b.ts').path).toBe('a.ts')
    expect(classifyTool('grep', { path: '/r/src', pattern: 'x' }).path).toBeUndefined()
    expect(classifyTool('glob', { pattern: '**/*.ts' }).path).toBeUndefined()
    expect(classifyTool('bash', { command: 'cat a.ts' }).path).toBeUndefined()
  })
  it('classifyTool : str_replace_based_edit_tool, view_range invalide, outils sans chemin', () => {
    expect(classifyTool('str_replace_based_edit_tool', { command: 'view', path: '/r/a.ts', view_range: [7, 9] })).toMatchObject({ path: '/r/a.ts', line: 7 })
    expect(classifyTool('str_replace_based_edit_tool', { command: 'str_replace', path: '/r/a.ts' })).toMatchObject({ path: '/r/a.ts', files: ['/r/a.ts'] })
    expect(classifyTool('view', { path: '/r/a.ts', view_range: [0, 3] }).line).toBeUndefined()
    expect(classifyTool('read_file', { file_path: '/r/a.ts' }).path).toBe('/r/a.ts')
    expect(classifyTool('WebFetch', { url: 'https://x.y/a.ts' }).path).toBeUndefined()
  })
  it('withPaths : résout path et files, laisse files tel quel s’il ne se résout pas', () => {
    expect(withPaths(classifyTool('apply_patch', '*** Update File: src/a.ts\n*** Add File: ~/b.ts'), '/r')).toMatchObject({ path: '/r/src/a.ts', files: ['/r/src/a.ts', '~/b.ts'] })
    expect(withPaths(classifyTool('Read', { file_path: 'a.ts' }), '').path).toBeUndefined()
  })
  it('normalize : chemin relatif d’un patch résolu sur le cwd de la session, aussi à la fin de l’appel', () => {
    const ctx = createContext('s', [])
    normalize({ type: 'session.start', data: { context: { cwd: 'C:\\repo' } } }, ctx)
    const start = normalize({ type: 'tool.execution_start', data: { toolName: 'apply_patch', toolCallId: 'c1', arguments: '*** Update File: src/a.ts' } }, ctx)
    expect(start).toMatchObject({ path: 'C:\\repo\\src\\a.ts', files: ['C:\\repo\\src\\a.ts'] })
    expect(normalize({ type: 'tool.execution_complete', data: { toolCallId: 'c1' } }, ctx)).toMatchObject({ path: 'C:\\repo\\src\\a.ts' })
  })
  it('createContext : cwd initial du suivi', () => {
    const ctx = createContext('s', [], '/home/u/r')
    const start = normalize({ type: 'tool.execution_start', data: { toolName: 'view', toolCallId: 'c1', arguments: { path: 'a.ts', view_range: [3, 9] } } }, ctx)
    expect(start).toMatchObject({ path: '/home/u/r/a.ts', line: 3 })
  })
})
