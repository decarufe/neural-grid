# Sessions Claude Code, coûts comparables, jauge Claude, panneau skills et confort de la TUI — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** suivre les sessions Claude Code à côté des sessions Copilot, comparer leur consommation en tokens / AIU / $,
afficher la jauge d'abonnement Claude, attribuer tokens et temps d'exécution aux skills, et rendre la TUI plus confortable
(ligne sélectionnée adoucie, journal combiné focalisable).

**Architecture:** une nouvelle source `electron/claudeCode.ts` normalise les transcripts Claude Code en `NeuralEvent`
existants ; `SessionManager` la suit comme les sessions VS Code (préfixe d'id `cc:`). Les tarifs vivent dans un fichier
partagé `~/.neural-grid/pricing.json` lu par Electron (processus principal) et par le `Feed` de la TUI ; les conversions
d'unités sont des fonctions pures (`src/cost.ts`) qui renvoient une valeur, un indicateur « estimé » et la liste des
sessions exclues. La jauge vient de `electron/claudeUsage.ts`, qui seul touche au jeton OAuth et ne publie qu'une vue
nettoyée.

**Tech Stack:** TypeScript, Electron (electron-vite), Ink 6 + ink-testing-library, Vitest, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-02-claude-code-skills-tui-design.md`

## Global Constraints

- pnpm uniquement (`pnpm test`, `pnpm typecheck`, `pnpm exec vitest run <fichier>`), jamais npm ni npx.
- TDD ; `pnpm test` et `pnpm typecheck` verts à la fin de chaque tâche.
- Commits Conventional Commits en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textes d'interface en français accentué.
- Toute valeur estimée ou convertie porte `≈` ; jamais un total partiel sans `incomplet · n sessions sans tarif`.
- Un modèle sans tarif connu affiche `—` en $ / AIU, jamais 0.
- Métadonnées seulement : jamais le texte des messages, le raisonnement, les arguments d'outils (hors chemin court et
  commande tronquée du classifieur), les résultats, les instantanés de fichiers ni les lignes `api-request*`.
- Jeton OAuth Claude : lu à chaque appel dans `~/.claude/.credentials.json` (`claudeAiOauth.accessToken`), uniquement
  dans `electron/claudeUsage.ts` ; jamais envoyé au renderer, écrit ailleurs, journalisé ou inclus dans un message
  d'erreur ; **jamais renouvelé** (aucun usage de `refreshToken`).
- Au plus un appel en ligne par minute pour toute la machine (fichier d'état partagé), attente partagée après un 429.
- Format interne inattendu de Claude Code → la fonction concernée se masque, sans erreur.
- Lecteurs tolérants : champ absent → ignoré.

## Review Focus

1. **Transcript Claude Code en cours d'écriture** : une dernière ligne JSON coupée ne doit ni planter ni être perdue
   (`LineTailer` ne livre que des lignes complètes ; le parseur ignore une ligne illisible). Test dans la tâche 4.
2. **Réponse répétée sur plusieurs lignes et rejeu** : la même `message.id` ne compte ses tokens qu'une fois, y compris
   après `resend()` (nouveau parseur, nouvel ensemble d'ids, pas de double comptage dans un `Store` remis à zéro). Test
   dans les tâches 4 et 5.
3. **Modèle inconnu ou `<synthetic>`** : un modèle sans tarif mais à zéro token ne rend pas la session « sans tarif » ;
   un modèle sans tarif avec des tokens l'exclut et l'affiche en `—`. Test dans la tâche 8.
4. **Plusieurs processus en même temps (Electron + TUI)** : deux clients d'utilisation qui partagent le fichier d'état
   ne font qu'un appel par minute, et un 429 vu par l'un arrête l'autre. Test dans la tâche 11.
5. **Terminal étroit et beaucoup de journal** : le journal focalisé à 60 colonnes et 12 lignes reste dans sa hauteur
   budgétée, avec l'indicateur de position ; la ligne sélectionnée teintée ne déborde pas. Tests dans les tâches 1 et 2.

---

## Fichiers

| Fichier | Rôle | Tâches |
| --- | --- | --- |
| `tui/ui/lines.ts`, `tui/ui/line-view.tsx` | `Seg.bg`, rendu du fond | 1 |
| `tui/ui/overview-lines.ts` | ligne sélectionnée, journal focalisé, badge, unité, jauge, skills | 1, 2, 6, 9, 12, 14 |
| `tui/nav.ts`, `tui/keys.ts`, `tui/ui/app.tsx` | focus et défilement du journal, touche `u` | 2, 9 |
| `tui/feed.ts`, `tui/view-model.ts`, `tui/args.ts`, `tui/main.tsx` | numéro de séquence du journal, source Claude, tarifs, jauge | 2, 5, 9, 12 |
| `shared/types.ts` | `SessionSource`, champs `usage`/`tool`, `ClaudeUsageView`, API | 3, 5, 10, 12 |
| `electron/classify.ts` | noms d'outils Claude Code | 3 |
| `electron/claudeCode.ts` (nouveau) | découverte, méta, `ClaudeParser` | 4, 5 |
| `electron/watcher.ts` | suivi des sessions Claude Code et de leurs sous-agents | 5 |
| `shared/pricing.ts` (nouveau) | types et tarifs par défaut, recherche d'un tarif | 7 |
| `electron/pricing.ts` (nouveau) | fichier de tarifs partagé, `additionalModelCostsCache` | 7 |
| `src/state.ts` | ventilation des tokens par modèle, attribution aux skills | 8, 13 |
| `src/cost.ts` (nouveau) | conversions d'unités, totaux partiels | 8 |
| `src/derive.ts` | agrégat des skills enrichi | 13 |
| `electron/claudeUsage.ts` (nouveau) | mode, cache local, client en ligne avec garde-fous | 11 |
| `electron/main.ts`, `electron/preload.ts` | IPC tarifs, jauge, réglages Claude | 5, 10, 12 |
| `src/settings.ts`, `src/ui/settings-panel.ts` | réglages Claude, unité, tarifs | 5, 10, 12 |
| `src/hud/hud.ts`, `index.html`, `src/style.css` | badge, unité, jauge, onglet SKILLS | 6, 10, 12, 14 |
| `README.md`, `docs/skills-monitoring.md` | documentation | 2, 5, 10, 12, 14 |

---

### Task 1: Ligne de session sélectionnée sur fond teinté (spec 5.1)

**Files:**
- Modify: `tui/ui/lines.ts:4-11`, `tui/ui/line-view.tsx`, `tui/ui/overview-lines.ts` (`rowLine`)
- Test: `test/tui/overview-lines.test.ts`, `test/tui/app.test.tsx`

**Interfaces:**
- Produces: `Seg.bg?: string` ; `export const SELECTED_BG = '#16303d'` dans `tui/ui/lines.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/overview-lines.test.ts
it('la ligne sélectionnée a un fond teinté, sans vidéo inverse', () => {
  const lines = overviewLines(overview(), 120, 'web')
  const sel = lines.find((l) => l.some((s) => s.text.includes(' ▸ ')))!
  expect(sel.every((s) => s.bg === SELECTED_BG)).toBe(true)
  expect(sel.some((s) => s.inverse)).toBe(false)
  const other = lines.find((l) => l.some((s) => s.text.includes('api-server')) && l !== sel)!
  expect(other.some((s) => s.bg)).toBe(false)
})
```

```tsx
// test/tui/app.test.tsx — LineView rend backgroundColor
it('LineView applique le fond d’un segment', () => {
  const { lastFrame } = render(<LineView lines={[[{ text: 'abc', bg: '#16303d' }]]} />)
  expect(lastFrame()).toContain('abc')
})
```

Le second test ne prouve que l'absence de plantage (ink-testing-library ne rend pas les couleurs) ; le premier porte la
décision.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui/overview-lines.test.ts test/tui/app.test.tsx`
Expected: FAIL (`SELECTED_BG` non exporté, segments en `inverse`).

- [ ] **Step 3: Implement**

`Seg` gagne `bg?: string` ; `LineView` passe `backgroundColor={s.bg}` à chaque `<Text>` ; `rowLine` remplace
`s.inverse = true` par `s.bg = SELECTED_BG` (couleurs, gras et ` ▸ ` inchangés).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui/overview-lines.test.ts test/tui/app.test.tsx` puis `pnpm test` et `pnpm typecheck`
Expected: PASS, aucune erreur de type.

- [ ] **Step 5: Commit**

```bash
git add tui/ui/lines.ts tui/ui/line-view.tsx tui/ui/overview-lines.ts test/tui/overview-lines.test.ts test/tui/app.test.tsx
git commit -m "fix(tui): fond teinté au lieu de la vidéo inverse pour la session sélectionnée"
```

---

### Task 2: Journal combiné focalisable et défilable (spec 5.2)

**Files:**
- Modify: `tui/nav.ts`, `tui/keys.ts`, `tui/feed.ts`, `tui/view-model.ts`, `tui/ui/overview-lines.ts`, `tui/ui/app.tsx`,
  `tui/ui/overlay-lines.ts` (aide), `README.md` (section TUI, tableau des touches)
- Test: `test/tui/nav.test.ts`, `test/tui/keys.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/view-model.test.ts`,
  `test/tui/feed.test.ts`

**Interfaces:**
- Produces (`tui/nav.ts`):
  - `NavState` gagne `focus: 'sessions' | 'log'`, `logScroll: number` (lignes au-dessus de la plus récente) et
    `logSeq: number` (numéro de séquence du journal quand le défilement a commencé ; 0 si `logScroll === 0`).
  - `NavAction` gagne `{ type: 'page'; dir: 1 | -1 }` et `{ type: 'home' }` ; `navReduce(state, action, rows, ctx?)`
    où `ctx = { logSeq: number; logPage: number }` (page = hauteur visible du journal).
- Produces (`tui/feed.ts`): `FeedSnapshot.eventSeq: number` (lignes ajoutées depuis le démarrage, monotone, non borné
  par `EVENT_RING`).
- Produces (`tui/view-model.ts`): `MAX_LOG = 500` ; `OverviewVM.logSeq: number`.
- Produces (`tui/ui/overview-lines.ts`): `overviewLines(vm, width, selectedId, height?, log?: LogView)` avec
  `export interface LogView { focused: boolean; offset: number; fresh: number }` ; renvoie aussi la hauteur du journal
  via `export function logPageSize(vm, width, height): number`.

Règles :
- Vue globale, aucune surcouche : `Tab` (et `Maj+Tab`) basculent `focus`. Quitter le focus du journal (`Tab`, `Échap`)
  remet `logScroll = 0`, `logSeq = 0`.
- Focus journal : `up` → `logScroll + 1`, `down` → `logScroll - 1` (borné à 0), `page` → ± `logPage`, `home` → 0.
  Premier défilement depuis 0 : `logSeq = ctx.logSeq`.
- Position stable : décalage affiché = `logScroll + (vm.logSeq - nav.logSeq)` quand `logScroll > 0`, borné à
  `log.length - page` ; `fresh = vm.logSeq - nav.logSeq`.
- Le focus journal ne change pas la sélection des sessions ; `Entrée` et `1–9` restent actifs.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/nav.test.ts
const ctx = { logSeq: 100, logPage: 10 }
it('Tab sur la vue globale bascule le focus vers le journal puis revient', () => {
  const a = navReduce(initialNav, { type: 'tab', dir: 1 }, ROWS, ctx)
  expect(a.focus).toBe('log')
  const b = navReduce({ ...a, logScroll: 4, logSeq: 90 }, { type: 'tab', dir: 1 }, ROWS, ctx)
  expect(b).toMatchObject({ focus: 'sessions', logScroll: 0, logSeq: 0 })
})
it('journal focalisé : ↑ remonte, PgSuiv/PgPréc par page, Début revient au plus récent', () => {
  const f = { ...initialNav, focus: 'log' as const }
  const up = navReduce(f, { type: 'up' }, ROWS, ctx)
  expect(up).toMatchObject({ logScroll: 1, logSeq: 100, selectedId: f.selectedId })
  expect(navReduce(up, { type: 'page', dir: -1 }, ROWS, ctx).logScroll).toBe(11)
  expect(navReduce(up, { type: 'page', dir: 1 }, ROWS, ctx).logScroll).toBe(0)
  expect(navReduce({ ...up, logScroll: 7 }, { type: 'home' }, ROWS, ctx)).toMatchObject({ logScroll: 0, logSeq: 0 })
})
it('Échap rend le focus aux sessions et recale le journal', () => {
  const r = navReduce({ ...initialNav, focus: 'log', logScroll: 3, logSeq: 50 }, { type: 'back' }, ROWS, ctx)
  expect(r).toMatchObject({ focus: 'sessions', logScroll: 0, logSeq: 0, screen: { name: 'overview' } })
})
```

```ts
// test/tui/keys.test.ts
it('PgPréc, PgSuiv et Début', () => {
  expect(keyToCommand('', { ...NOKEY, pageUp: true })).toEqual({ type: 'page', dir: -1 })
  expect(keyToCommand('', { ...NOKEY, pageDown: true })).toEqual({ type: 'page', dir: 1 })
  expect(keyToCommand('', { ...NOKEY, home: true })).toEqual({ type: 'home' })
})
```

```ts
// test/tui/overview-lines.test.ts
const LOG60 = Array.from({ length: 60 }, (_, i) => ({ ts: NOW - (60 - i) * 1000, sessionId: 'web', name: 'web-ui', color: '#00f0ff', text: { icon: '❯', tone: 'command' as const, text: `ligne ${i}`, error: false } }))
it('journal focalisé : titre en évidence, indicateur de position et nouvelles lignes', () => {
  const vm = overview({ log: LOG60, logSeq: 60 })
  const lines = overviewLines(vm, 100, 'web', 30, { focused: true, offset: 11, fresh: 3 })
  const text = lines.map((l) => l.map((s) => s.text).join(''))
  expect(text.some((t) => t.startsWith('▶ JOURNAL · toutes les sessions') && t.includes('↑↓ PgPréc PgSuiv · Tab sessions'))).toBe(true)
  expect(text.some((t) => /lignes 12–\d+ \/ 60/.test(t) && t.includes('+3 nouvelles'))).toBe(true)
  expect(text.some((t) => t.includes('ligne 48'))).toBe(true) // 60 - 1 - 11
  expect(text.some((t) => t.includes('ligne 59'))).toBe(false)
  expect(lines).toHaveLength(30)
})
it('journal focalisé dans un terminal de 60×12 : hauteur respectée', () => {
  const lines = overviewLines(overview({ log: LOG60, logSeq: 60 }), 60, 'web', 12, { focused: true, offset: 0, fresh: 0 })
  expect(lines).toHaveLength(12)
})
```

```ts
// test/tui/view-model.test.ts
it('le journal de la vue globale garde 500 lignes et le numéro de séquence du Feed', () => {
  expect(MAX_LOG).toBe(500)
  // FAKE_SNAP(eventSeq: 742) → vm.logSeq === 742
})
```

```ts
// test/tui/feed.test.ts
it('eventSeq compte toutes les lignes ajoutées, au-delà de EVENT_RING', () => { /* pousser EVENT_RING + 5 événements → snapshot().eventSeq === EVENT_RING + 5 */ })
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL sur les nouveaux cas (`focus`, `page`, `home`, `logSeq`, `eventSeq`, titre focalisé).

- [ ] **Step 3: Implement**

- `nav.ts` : champs et actions ci-dessus ; `tab` sur la vue globale sans surcouche bascule `focus` ; `up`/`down`
  agissent sur `logScroll` quand `focus === 'log'` et qu'on est sur la vue globale sans surcouche ; `back` ferme d'abord
  la surcouche, puis le focus journal. `page`/`home` hors journal focalisé : sur le détail ou une surcouche, `page`
  décale `scroll` de ± `ctx.logPage` (même borne), `home` remet `scroll` à 0.
- `keys.ts` : `key.pageUp`/`key.pageDown`/`key.home` ; `KEY_HELP` gagne `['Tab', 'vue globale : sessions ⇄ journal']`
  et `['PgPréc / PgSuiv / Début', 'défiler par page / revenir au plus récent']`.
- `feed.ts` : compteur incrémenté à chaque ligne ajoutée au journal ; exposé par `snapshot().eventSeq`.
- `overview-lines.ts` : `combinedLog(log, limit, view?)` ; titre focalisé `▶ JOURNAL · toutes les sessions  ↑↓ PgPréc
  PgSuiv · Tab sessions` en `C.title` gras, sinon titre actuel suivi de `  Tab journal` atténué ; indicateur
  `lignes a–b / n` (`a` = offset + 1) et `  +N nouvelles` si `fresh > 0`, sur la ligne de titre. La ligne d'indicateur
  ne coûte aucune ligne de plus. `logPageSize` reprend le calcul de `logLimit` de `overviewLines`.
- `app.tsx` : passe `{ logSeq: vm.logSeq, logPage: logPageSize(vm, width, termRows - 1) }` à `navReduce` et
  `LogView` à `overviewLines` ; le pied affiche `[Tab] journal` (ou `[Tab] sessions` quand le journal a le focus).
- README : touches `Tab`, `PgPréc`, `PgSuiv`, `Début` et le comportement « +N nouvelles ».

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui README.md
git commit -m "feat(tui): focus et défilement du journal combiné de la vue globale"
```

---

### Task 3: Types partagés et classifieur pour Claude Code (spec 5.3)

**Files:**
- Modify: `shared/types.ts`, `electron/classify.ts`
- Test: `test/core.test.ts` (classifieur), `test/sessions.test.ts` (source)

**Interfaces:**
- Produces (`shared/types.ts`):
  - `export type SessionSource = 'copilot' | 'vscode' | 'claude'`
  - `export const CLAUDE_PREFIX = 'cc:'`
  - `export function sourceOf(id: string): SessionSource` — `cc:` → `claude`, `vsc:` → `vscode`, sinon `copilot`.
  - `SessionInfo.source: SessionSource`
  - événement `usage` : `cacheWrite1h?: number` (part de `cacheWrite` écrite pour 1 h) et `bySkill?: string`
  - événement `tool` : `bySkill?: string`
  - `bySkill` : skill auquel la réponse est attribuée par Claude Code (`attributionSkill`). Présent (même vide `''`) ⇒
    attribution exacte ; `''` ⇒ hors de tout skill ; absent ⇒ pas d'attribution exacte (Copilot).
- Ruling inscrit ici : la spec nomme `skill?` le champ d'attribution sur `usage` ; sur `tool`, `skill` désigne déjà la
  lecture d'un `SKILL.md`. Le plan nomme `bySkill` sur les deux événements pour éviter la collision. Coût si faux :
  un renommage.

- [ ] **Step 1: Write the failing tests**

```ts
// test/core.test.ts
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
```

```ts
// test/sessions.test.ts
it('sourceOf déduit la source du préfixe de l’id', () => {
  expect(sourceOf('cc:1234')).toBe('claude')
  expect(sourceOf('vsc:abcd')).toBe('vscode')
  expect(sourceOf('0f1e2d')).toBe('copilot')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/core.test.ts test/sessions.test.ts`
Expected: FAIL (`sourceOf` absent ; `Glob`, `Write`, `Agent`, `Task`, `TodoWrite`, `PowerShell` mal classés selon les
expressions actuelles — noter dans le ledger lesquels échouaient).

- [ ] **Step 3: Implement**

Types ci-dessus. Classifieur : élargir `COMMAND`, `READ`, `EDIT`, `WEB`, `SUBAGENT` (insensible à la casse) pour
`Bash`, `PowerShell`, `Read`, `Grep`, `Glob`, `Edit`, `Write`, `NotebookEdit`, `WebFetch`, `WebSearch`, `Agent`, `Task` ;
`TodoWrite` → `system` (ses todos passent par l'événement `todos`) ; libellé de sous-agent :
`str(a.subagent_type) ?? str(a.name) ?? …`. Chaque producteur de `SessionInfo` (watcher, démo, `vscodeChat`) remplit
`source` avec `sourceOf(id)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/core.test.ts test/sessions.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS ; les tests existants du classifieur (Copilot) restent verts.

- [ ] **Step 5: Commit**

```bash
git add shared/types.ts electron/classify.ts electron/watcher.ts electron/demo.ts electron/vscodeChat.ts test
git commit -m "feat(claude): source de session et noms d'outils Claude Code dans le classifieur"
```

---

### Task 4: Parseur des transcripts Claude Code (spec 5.3)

**Files:**
- Create: `electron/claudeCode.ts`
- Test: `test/claudeCode.test.ts`

**Interfaces:**
- Consumes: `classifyTool`, `classifyRun` (tâche 3), `projectName` (`electron/normalize.ts`), `CLAUDE_PREFIX`.
- Produces:
  - `export function claudeRoot(env = process.env): string` — `$CLAUDE_CONFIG_DIR` sinon `join(homedir(), '.claude')`.
  - `export interface ClaudeFile { id: string; uuid: string; file: string; mtime: number; size: number; subDir: string }`
    (`id = 'cc:' + uuid` ; `subDir = <dossier projet>/<uuid>/subagents`).
  - `export async function listClaudeFiles(root: string): Promise<ClaudeFile[]>` — `projects/*/*.jsonl`.
  - `export async function readClaudeMeta(file: string): Promise<{ cwd: string; title: string }>` — premier `cwd`
    rencontré, dernier `aiTitle` d'une ligne `type: 'ai-title'` ; lit au plus 256 Kio en tête et 64 Kio en fin.
  - `export interface ClaudeAgentMeta { agentId: string; name: string; toolUseId?: string; model?: string }`
  - `export async function listClaudeAgents(subDir: string): Promise<{ file: string; meta: ClaudeAgentMeta }[]>` —
    `agent-<id>.jsonl` + `agent-<id>.meta.json` (`agentType` ou `description` → `name`, tronqué à 40).
  - `export class ClaudeParser { constructor(sessionId: string); parse(line: string, agentId?: string): NeuralEvent[];
    linkAgent(meta: ClaudeAgentMeta, ts: number): NeuralEvent[] }`

Règles de normalisation (une ligne → zéro, un ou plusieurs événements, `ts = Date.parse(timestamp)`) :

| Ligne | Événements |
| --- | --- |
| première ligne avec `cwd` | `session { cwd, project: projectName(cwd), version }` (une fois) |
| `assistant`, `message.model` différent du précédent (ignorer `<synthetic>`) | `model { model, effort }` |
| `assistant`, `message.id` jamais vu, `message.usage` | `usage` : `input = input_tokens + cache_creation_input_tokens + cache_read_input_tokens`, `cacheRead`, `cacheWrite = cache_creation_input_tokens`, `cacheWrite1h = cache_creation.ephemeral_1h_input_tokens ?? 0`, `output`, `reasoning: 0`, `nanoAiu: 0`, `premium: 0`, `durationMs: 0`, `maxPrompt: 0`, `bySkill: attributionSkill ?? ''`, `agentId` |
| `assistant`, bloc `tool_use` | `tool start { callId: id, tool: name, ...classifyTool(name, input), model, bySkill, agentId }` ; `Skill` → aussi `skill { name: input.skill, trigger: 'agent' }` ; `TodoWrite` → aussi `todos` (titre `content` tronqué à 120, statut `completed→done`, `in_progress`, sinon `pending`) |
| `user`, bloc `tool_result` | `tool end { callId: tool_use_id, success: !is_error }` (outil et catégorie repris du start) ; si le `callId` est lié à un sous-agent : `subagent end` |
| `user`, contenu texte, sans `isMeta`, sans `tool_result` | `user` ; si le texte contient `<command-name>/X</command-name>` : `skill { name: X sans '/', trigger: 'user' }` |
| `isSidechain: true` sans `agentId` passé | événements avec `agentId` de la ligne |
| `api-request*`, `file-history-*`, `attachment`, `system`, autres types | rien |

`linkAgent` : renvoie `subagent start { agentId, name, model }` au premier appel pour cet agent ; mémorise
`toolUseId → agentId` pour émettre `subagent end` au `tool_result` correspondant (immédiatement si ce résultat a déjà été
vu). Ruling : une commande `/X` qui n'est pas un skill (commande intégrée, `/clear`) compte aussi comme skill explicite
seulement si une réponse suivante porte `attributionSkill === X` ; sinon elle est ignorée. Implémentation : la commande
est mise en attente et `skill { trigger: 'user' }` est émis au premier `assistant` dont `attributionSkill` vaut `X`
(abandonnée au prochain message `user`). Coût si faux : des skills explicites manqués.

Ruling (spec §6, permission en attente) : `permissionDecision` n'apparaît que sur la ligne du résultat, une fois la
décision prise ; une demande en attente n'est pas observable dans le transcript. Le parseur n'émet donc aucun événement
`wait` : pas d'alerte pour Claude Code dans ce lot. Coût si faux : une alerte manquée, comme aujourd'hui.

- [ ] **Step 1: Write the failing tests**

Extraits anonymisés, en tête de `test/claudeCode.test.ts` :

```ts
const L = {
  first: JSON.stringify({ type: 'user', sessionId: 's1', cwd: 'C:\\w\\demo', version: '2.1.334', timestamp: '2026-12-02T10:00:00.000Z', message: { role: 'user', content: 'Bonjour' }, uuid: 'u1' }),
  cmd: JSON.stringify({ type: 'user', timestamp: '2026-12-02T10:00:01.000Z', message: { role: 'user', content: '<command-name>/superpowers:brainstorming</command-name>\n<command-message>…</command-message>' } }),
  a1: (blocks: unknown[], extra: object = {}) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-02T10:00:02.000Z', attributionSkill: 'superpowers:brainstorming', effort: 'high', message: { id: 'msg_1', model: 'claude-opus-5-5', content: blocks, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: 40, ephemeral_1h_input_tokens: 60 } } }, ...extra }),
  result: (id: string, err = false) => JSON.stringify({ type: 'user', timestamp: '2026-12-02T10:00:09.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'SECRET-RESULT', ...(err ? { is_error: true } : {}) }] } }),
  title: JSON.stringify({ type: 'ai-title', aiTitle: 'Refonte du parseur', sessionId: 's1' })
}
```

```ts
describe('ClaudeParser', () => {
  it('session, puis utilisateur', () => {
    const ev = new ClaudeParser('cc:s1').parse(L.first)
    expect(ev.map((e) => e.kind)).toEqual(['session', 'user'])
    expect(ev[0]).toMatchObject({ cwd: 'C:\\w\\demo', project: 'demo', version: '2.1.334', ts: Date.parse('2026-12-02T10:00:00.000Z') })
  })
  it('une réponse sur plusieurs lignes ne compte ses tokens qu’une fois', () => {
    const p = new ClaudeParser('cc:s1')
    const a = p.parse(L.a1([{ type: 'text', text: 'x' }]))
    const b = p.parse(L.a1([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }]))
    const usages = [...a, ...b].filter((e) => e.kind === 'usage')
    expect(usages).toHaveLength(1)
    expect(usages[0]).toMatchObject({ input: 1110, cacheRead: 1000, cacheWrite: 100, cacheWrite1h: 60, output: 50, nanoAiu: 0, bySkill: 'superpowers:brainstorming' })
    expect(a.find((e) => e.kind === 'model')).toMatchObject({ model: 'claude-opus-5-5', effort: 'high' })
  })
  it('outil : start classé et attribué, end avec succès ou échec, sans le résultat', () => {
    const p = new ClaudeParser('cc:s1')
    const start = p.parse(L.a1([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }])).find((e) => e.kind === 'tool')
    expect(start).toMatchObject({ phase: 'start', callId: 't1', category: 'command', run: 'unit', bySkill: 'superpowers:brainstorming', model: 'claude-opus-5-5' })
    const end = p.parse(L.result('t1', true))
    expect(end).toEqual([expect.objectContaining({ kind: 'tool', phase: 'end', callId: 't1', success: false, category: 'command' })])
    expect(JSON.stringify(end)).not.toContain('SECRET-RESULT')
  })
  it('outil Skill → skill implicite ; commande /X suivie d’une réponse attribuée → skill explicite', () => {
    const p = new ClaudeParser('cc:s1')
    expect(p.parse(L.cmd).filter((e) => e.kind === 'skill')).toEqual([])
    const ev = p.parse(L.a1([{ type: 'tool_use', id: 't2', name: 'Skill', input: { skill: 'tdd' } }]))
    const skills = ev.filter((e) => e.kind === 'skill')
    expect(skills).toEqual([
      expect.objectContaining({ name: 'superpowers:brainstorming', trigger: 'user' }),
      expect.objectContaining({ name: 'tdd', trigger: 'agent' })
    ])
  })
  it('commande /clear sans réponse attribuée : aucun skill', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(JSON.stringify({ type: 'user', timestamp: 't', message: { role: 'user', content: '<command-name>/clear</command-name>' } }))
    expect(p.parse(L.first).filter((e) => e.kind === 'skill')).toEqual([])
  })
  it('TodoWrite → todos, titres tronqués et statuts', () => {
    const ev = new ClaudeParser('cc:s1').parse(L.a1([{ type: 'tool_use', id: 't3', name: 'TodoWrite', input: { todos: [{ content: 'a'.repeat(200), status: 'completed', activeForm: 'x' }, { content: 'b', status: 'in_progress' }] } }]))
    const t = ev.find((e) => e.kind === 'todos')!
    expect(t.items.map((i) => [i.title.length, i.status])).toEqual([[120, 'done'], [1, 'in_progress']])
  })
  it('ligne de sous-agent et lien avec l’appel Agent du parent', () => {
    const p = new ClaudeParser('cc:s1')
    p.parse(L.a1([{ type: 'tool_use', id: 'tA', name: 'Agent', input: { subagent_type: 'Explore' } }]))
    expect(p.linkAgent({ agentId: 'ag1', name: 'Explore', toolUseId: 'tA' }, 5)).toEqual([expect.objectContaining({ kind: 'subagent', phase: 'start', agentId: 'ag1', name: 'Explore' })])
    expect(p.linkAgent({ agentId: 'ag1', name: 'Explore', toolUseId: 'tA' }, 6)).toEqual([])
    const sub = p.parse(L.a1([{ type: 'text', text: 'x' }], { isSidechain: true, agentId: 'ag1', message: { id: 'msg_s', model: 'claude-haiku-5-5', content: [], usage: { input_tokens: 1, output_tokens: 1 } } }), 'ag1')
    expect(sub.find((e) => e.kind === 'usage')).toMatchObject({ agentId: 'ag1' })
    expect(p.parse(L.result('tA')).map((e) => e.kind)).toEqual(['tool', 'subagent'])
  })
  it('titre, lignes ignorées, ligne illisible', () => {
    const p = new ClaudeParser('cc:s1')
    for (const l of [L.title, '{"type":"api-request","body":"x"}', '{"type":"file-history-snapshot"}', '{"type":"assistant","mess'])
      expect(p.parse(l)).toEqual([])
  })
  it('ne conserve jamais le texte des messages', () => {
    const ev = new ClaudeParser('cc:s1').parse(JSON.stringify({ type: 'user', cwd: 'C:\\w', timestamp: 't', message: { role: 'user', content: 'MOT-DE-PASSE-123' } }))
    expect(JSON.stringify(ev)).not.toContain('MOT-DE-PASSE')
  })
})

describe('fichiers Claude Code', () => {
  it('claudeRoot suit CLAUDE_CONFIG_DIR', () => {
    expect(claudeRoot({ CLAUDE_CONFIG_DIR: 'D:\\cc' })).toBe('D:\\cc')
  })
  it('listClaudeFiles, readClaudeMeta et listClaudeAgents sur un dossier temporaire', async () => {
    // projects/C--w-demo/s1.jsonl (L.first + L.title), projects/C--w-demo/s1/subagents/agent-ag1.jsonl + agent-ag1.meta.json {"agentType":"Explore","toolUseId":"tA"}
    // → [{ id: 'cc:s1', uuid: 's1', … }] ; meta { cwd: 'C:\\w\\demo', title: 'Refonte du parseur' } ; agents [{ meta: { agentId: 'ag1', name: 'Explore', toolUseId: 'tA' } }]
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/claudeCode.test.ts`
Expected: FAIL (module absent).

- [ ] **Step 3: Implement `electron/claudeCode.ts`**

Les fonctions et la classe des Interfaces. `JSON.parse` dans un `try` ; champs lus avec des gardes de type. Le parseur
garde `seen: Set<string>` des `message.id`, `calls: Map<callId, { tool, category, group, label }>` pour compléter les
`tool end`, `pendingCommand: string | null`, `agentByTool: Map<string, string>`, `endedTools: Set<string>`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/claudeCode.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/claudeCode.ts test/claudeCode.test.ts
git commit -m "feat(claude): parseur des transcripts Claude Code vers les événements normalisés"
```

---

### Task 5: Suivi des sessions Claude Code dans `SessionManager` (spec 5.3)

**Files:**
- Modify: `electron/watcher.ts`, `shared/types.ts` (`AppConfig.claude`), `electron/main.ts`, `src/settings.ts`,
  `src/ui/settings-panel.ts`, `src/main.ts` (config envoyée), `tui/args.ts`, `tui/feed.ts`, `tui/main.tsx`,
  `README.md` (Source des données, options TUI), `docs/skills-monitoring.md` (section Claude Code)
- Test: `test/sessions.test.ts`, `test/tui/args.test.ts`, `test/tui/feed.test.ts`

**Interfaces:**
- Consumes: tâche 4 (`listClaudeFiles`, `readClaudeMeta`, `listClaudeAgents`, `ClaudeParser`, `claudeRoot`).
- Produces:
  - `new SessionManager(sink, home?, estimator?, vscodeDirs = [], claudeRoot: string | null = null)`.
  - `AppConfig.claude?: { enabled: boolean; mode: 'auto' | 'api' | 'subscription'; online: boolean }` (lu ici pour
    `enabled` ; `mode`/`online` servent à la tâche 12). `SessionManager.setConfig` : `enabled === false` → plus aucune
    session `cc:` découverte (les sessions déjà suivies tombent au balayage suivant).
  - `Settings.claude: { enabled: boolean; mode: 'auto' | 'api' | 'subscription'; online: boolean }`, défaut
    `{ enabled: true, mode: 'auto', online: true }`, ligne « Sessions Claude Code » dans le panneau de réglages.
  - `TuiOptions.claude: boolean` (option `--no-claude`), `FeedOptions.claude: boolean`.
  - `FeedSnapshot.source` gagne `claudeRoot: string | null` ; le message de liste vide cite les deux dossiers.

Règles :
- `Found` remplace `vsc: boolean` par `kind: 'cli' | 'vsc' | 'claude'`. `Tracked` gagne `cc?: ClaudeParser`,
  `subDir?: string`, `agents: Map<string, LineTailer>` (fichier de sous-agent → lecteur).
- Les sessions Claude Code entrent dans `selectSessions` comme les autres (rétention, maximum, épinglées, masquées).
- `poll()` d'une session `cc` : lit le transcript principal, puis découvre les sous-agents (`listClaudeAgents`, au plus
  une fois par `SCAN_MS`), appelle `linkAgent` pour un nouvel agent et lit chaque fichier de sous-agent avec
  `parse(line, agentId)`. `progress`/`mission` reçoivent les événements comme pour VS Code.
- `listAvailable()` : `readClaudeMeta` pour les sessions `claude` (`title` = `aiTitle`).
- `resend()` recrée `cc` et tous les lecteurs de sous-agents.
- `isEstimateSession` ne s'applique qu'aux sessions `cli`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/sessions.test.ts — dossier temporaire avec une racine Claude Code
it('suit une session Claude Code récente avec son sous-agent, sans double comptage après resend', async () => {
  // claude/projects/C--w-demo/s1.jsonl : L.first + 2 lignes assistant de même message.id + tool_use Agent tA
  // claude/projects/C--w-demo/s1/subagents/agent-ag1.jsonl (+ .meta.json toolUseId tA)
  const events: NeuralEvent[] = []; let sessions: SessionInfo[] = []
  const m = new SessionManager({ events: (e) => events.push(...e), sessions: (s) => (sessions = s), progress: () => {}, estimates: () => {} }, copilotDir, DISABLED_ESTIMATOR, [], claudeDir)
  await m['scan'](); await m['poll'](); await m['poll']()
  expect(sessions).toEqual([expect.objectContaining({ id: 'cc:s1', project: 'demo', source: 'claude' })])
  expect(events.filter((e) => e.kind === 'usage' && !e.agentId)).toHaveLength(1)
  expect(events.some((e) => e.kind === 'subagent' && e.phase === 'start' && e.agentId === 'ag1')).toBe(true)
  events.length = 0; m.resend(); await m['poll']()
  expect(events.filter((e) => e.kind === 'usage' && !e.agentId)).toHaveLength(1)
})
it('claude.enabled = false : aucune session Claude Code', async () => { /* setConfig({ ...cfg, claude: { enabled: false, mode: 'auto', online: true } }) → sessions sans cc: */ })
it('listAvailable donne le titre aiTitle d’une session Claude Code', async () => { /* → { id: 'cc:s1', title: 'Refonte du parseur', project: 'demo' } */ })
```

```ts
// test/tui/args.test.ts
it('--no-claude désactive la source Claude Code', () => {
  expect(parseTuiArgs([])).toMatchObject({ ok: true, options: { claude: true } })
  expect(parseTuiArgs(['--no-claude'])).toMatchObject({ ok: true, options: { claude: false } })
})
```

```ts
// test/tui/feed.test.ts
it('createLive reçoit la racine Claude Code, ou null avec claude: false', () => { /* espionner la fabrique par défaut via FeedDeps : options.claude false → SessionManager construit avec claudeRoot null */ })
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/sessions.test.ts test/tui/args.test.ts test/tui/feed.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Selon les règles ci-dessus. Electron : `new SessionManager(makeSink('live'), undefined, undefined, vscodeUserDirs(),
claudeRoot())`. TUI : `--no-claude` dans `USAGE` (« ignore les sessions Claude Code ») et `parseArgs` ;
`Feed` construit `SessionManager` avec `options.claude ? claudeRoot() : null`. Réglage Electron → `AppConfig.claude`.
Docs : README (Source des données : `~/.claude/projects`, `$CLAUDE_CONFIG_DIR`, option `--no-claude`, réglage) ;
`docs/skills-monitoring.md` : la table de normalisation de la tâche 4 et la règle de confidentialité.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/sessions.test.ts test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron shared src tui test README.md docs/skills-monitoring.md
git commit -m "feat(claude): suivi des sessions Claude Code et de leurs sous-agents dans Electron et la TUI"
```

---

### Task 6: Badge de source et zones sans donnée (spec 5.3, affichage mixte)

**Files:**
- Modify: `tui/view-model.ts`, `tui/ui/overview-lines.ts`, `tui/ui/detail-lines.ts`, `src/hud/hud.ts` (`renderTabs`),
  `src/net/graph.ts` (Node Inspector), `src/style.css`
- Test: `test/tui/view-model.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/detail-lines.test.ts`

**Interfaces:**
- Consumes: `sourceOf` (tâche 3).
- Produces: `export const SOURCE_BADGE: Record<SessionSource, string> = { copilot: 'CP', vscode: 'VS', claude: 'CC' }`
  dans `shared/types.ts` ; `SessionRow.source: SessionSource`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/overview-lines.test.ts
it('chaque ligne de session porte son badge de source', () => {
  const vm = overview({ rows: [row({ id: 'cc:1', name: 'demo', source: 'claude' }), row({ id: 'x', index: 2, name: 'web-ui', source: 'copilot' })] })
  const t = overviewLines(vm, 120, 'cc:1').map((l) => l.map((s) => s.text).join(''))
  expect(t.find((l) => l.includes('demo'))).toMatch(/CC demo/)
  expect(t.find((l) => l.includes('web-ui'))).toMatch(/CP web-ui/)
})
```

```ts
// test/tui/detail-lines.test.ts
it('session Claude Code sans plan : progression et ETA affichent —', () => {
  const lines = summaryLines(detail({ row: row({ source: 'claude', ratio: 0, etaMs: null }), progress: null }), NOW, 100)
  expect(lines.map((l) => l.map((s) => s.text).join('')).join('\n')).toMatch(/PROGRESSION\s+—/)
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement**

`SessionRow.source = sourceOf(s.id)` ; badge de 2 caractères + espace devant le nom (largeur prise sur `nameW`) en
`C.label` ; progression sans plan → `—` au lieu d'une barre vide pour une session `claude`. Electron : petit badge
`<b class="src">CC</b>` dans l'onglet et dans l'en-tête du Node Inspector ; zones sans donnée en `—`.
`fixtures.ts` : `row()` gagne `source: 'copilot'` par défaut.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared tui src test
git commit -m "feat(ui): badge de source CP / VS / CC dans la TUI et le dashboard"
```

---

### Task 7: Fichier de tarifs partagé (spec 5.4)

**Files:**
- Create: `shared/pricing.ts`, `electron/pricing.ts`
- Test: `test/pricing.test.ts`

**Interfaces:**
- Produces (`shared/pricing.ts`, sans dépendance Node) :
  - `export interface ModelRate { input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number }` — dollars US par million de tokens.
  - `export interface Pricing { aiuUsd: number | null; premiumUsd: number | null; claude: Record<string, ModelRate> }`
  - `export const DEFAULT_PRICING: Pricing`
  - `export function rateFor(model: string, p: Pricing): ModelRate | null` — clé exacte, puis id nettoyé (suffixe
    `[…]` et suffixe de date `-\d{8}` retirés), puis plus long préfixe de clé ; `null` sinon.
  - `export function normalizePricing(raw: unknown): Pricing` — fusionne sur `DEFAULT_PRICING`, rejette les nombres
    négatifs ou non finis (valeur par défaut gardée).
- Produces (`electron/pricing.ts`) :
  - `export function neuralHome(env = process.env): string` — `$NEURAL_GRID_HOME` sinon `join(homedir(), '.neural-grid')`.
  - `export async function loadPricing(dir = neuralHome(), claudeJson = join(homedir(), '.claude.json')): Promise<Pricing>`
    — `pricing.json` (absent → défauts) puis, pour chaque modèle de `additionalModelCostsCache`, priorité à ses
    valeurs (`inputTokens`, `outputTokens`, `promptCacheWriteTokens`, `promptCacheWrite1hTokens`,
    `promptCacheReadTokens`, déjà en $ par million de tokens) sauf si l'utilisateur a fixé ce modèle dans
    `pricing.json` (`userModels: string[]` dans le fichier).
  - `export async function savePricing(p: Pricing, dir = neuralHome()): Promise<void>` — écriture atomique (fichier
    temporaire puis `rename`).
  - `export function watchPricing(cb: (p: Pricing) => void, dir = neuralHome()): () => void` — relit toutes les 5 s si
    la date de modification change.
- Ruling (spec §6, emplacement) : `~/.neural-grid/` pour `pricing.json` et le fichier d'état de la tâche 11 ; c'est le
  seul endroit que le processus principal Electron et la TUI lisent tous deux. Coût si faux : un déplacement de fichier.

Tarifs par défaut (`$ / million de tokens`), source : référence de l'API Claude (skill `claude-api`, tableau « Current
Models », mis en cache le 2026-11-03, et `shared/model-migration.md` / `shared/prompt-caching.md` pour les écritures et
lectures du cache) ; écriture 5 min = 1,25 × entrée, 1 h = 2 × entrée sauf mention :

| Modèle | entrée | sortie | écr. 5 min | écr. 1 h | lecture |
| --- | --- | --- | --- | --- | --- |
| `claude-fable-5-2` | 8 | 40 | 10 | 16 | 0.20 |
| `claude-fable-5-1` | 10 | 50 | 12.5 | 20 | 0.25 |
| `claude-fable-5` | 10 | 50 | 12.5 | 20 | 1 |
| `claude-opus-5-5` | 4 | 20 | 5 | 8 | 0.20 |
| `claude-opus-5`, `claude-opus-4-8`, `claude-opus-4-7`, `claude-opus-4-6` | 5 | 25 | 6.25 | 10 | 0.50 |
| `claude-sonnet-5-5` | 2 | 10 | 2.5 | 4 | 0.10 |
| `claude-sonnet-5` | 2 | 10 | 2.5 | 4 | 0.20 |
| `claude-sonnet-4-6` | 3 | 15 | 3.75 | 6 | 0.30 |
| `claude-haiku-5-5` (prompt ≤ 100 k) | 0.10 | 0.50 | 0.125 | 0.20 | 0.01 |
| `claude-haiku-4-5` | 1 | 5 | 1.25 | 2 | 0.10 |

Copilot : `premiumUsd = 0.04` (prix d'une requête premium supplémentaire, documentation GitHub « Requests in GitHub
Copilot », https://docs.github.com/en/copilot/concepts/billing/copilot-requests) ; `aiuUsd = null` tant qu'aucun prix
public d'un AIU n'est trouvé. Step 3 vérifie ces deux valeurs à la source (WebFetch) avant de les écrire ; la source est
citée en commentaire au-dessus de `DEFAULT_PRICING`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/pricing.test.ts
describe('rateFor', () => {
  it('clé exacte, suffixe [1m] ou date retirés, plus long préfixe', () => {
    expect(rateFor('claude-opus-5-5', DEFAULT_PRICING)?.input).toBe(4)
    expect(rateFor('claude-opus-5-5[1m]', DEFAULT_PRICING)?.output).toBe(20)
    expect(rateFor('claude-haiku-4-5-20251001', DEFAULT_PRICING)?.cacheRead).toBe(0.1)
    expect(rateFor('claude-sonnet-5-5-preview', DEFAULT_PRICING)?.input).toBe(2)
    expect(rateFor('gpt-5', DEFAULT_PRICING)).toBeNull()
    expect(rateFor('<synthetic>', DEFAULT_PRICING)).toBeNull()
  })
})
describe('normalizePricing', () => {
  it('garde les défauts pour les valeurs absentes, négatives ou non finies', () => {
    const p = normalizePricing({ aiuUsd: -1, premiumUsd: 0.05, claude: { 'claude-opus-5-5': { input: 'x', output: 30 } } })
    expect(p.aiuUsd).toBeNull()
    expect(p.premiumUsd).toBe(0.05)
    expect(p.claude['claude-opus-5-5']).toMatchObject({ input: 4, output: 30 })
  })
})
describe('fichier de tarifs', () => {
  it('additionalModelCostsCache a priorité sur les défauts, pas sur un modèle fixé par l’utilisateur', async () => {
    // dir temporaire ; claude.json : { additionalModelCostsCache: { 'claude-opus-5-5': { inputTokens: 3, outputTokens: 15, promptCacheWriteTokens: 3.75, promptCacheWrite1hTokens: 6, promptCacheReadTokens: 0.3 }, 'claude-new-9': { inputTokens: 1, outputTokens: 2, promptCacheWriteTokens: 1.25, promptCacheWrite1hTokens: 2, promptCacheReadTokens: 0.1 } } }
    // pricing.json : { claude: { 'claude-new-9': { input: 7, output: 7, cacheWrite5m: 7, cacheWrite1h: 7, cacheRead: 7 } }, userModels: ['claude-new-9'] }
    // → opus-5-5.input 3 ; claude-new-9.input 7
  })
  it('savePricing puis loadPricing donnent la même valeur ; fichier illisible → défauts', async () => {})
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/pricing.test.ts`
Expected: FAIL (modules absents).

- [ ] **Step 3: Implement both modules**

Vérifier d'abord `premiumUsd` et un éventuel prix d'AIU sur la documentation GitHub ; consigner le résultat dans le
ledger (`Ruling:` si `aiuUsd` reste `null`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/pricing.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/pricing.ts electron/pricing.ts test/pricing.test.ts
git commit -m "feat(coûts): fichier de tarifs partagé avec tarifs Claude et Copilot sourcés"
```

---

### Task 8: Conversions d'unités et totaux partiels (spec 5.4)

**Files:**
- Modify: `src/state.ts` (ventilation par modèle)
- Create: `src/cost.ts`
- Test: `test/cost.test.ts`

**Interfaces:**
- Consumes: `Pricing`, `rateFor` (tâche 7), `sourceOf` (tâche 3), événement `usage.cacheWrite1h` (tâche 3).
- Produces (`src/state.ts`) :
  - `export interface TokenBreakdown { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number }`
    — `input` = tokens d'entrée **hors cache** (`max(0, e.input - e.cacheRead - e.cacheWrite)`).
  - `export interface CostAcc { nano: number; premium: number; byModel: Map<string, TokenBreakdown> }`
  - `export function addUsage(acc: CostAcc, e: Extract<NeuralEvent, { kind: 'usage' }>): void`
  - `SessionState.cost: CostAcc` alimenté à chaque `usage`.
- Produces (`src/cost.ts`) :
  - `export type Unit = 'tokens' | 'aiu' | 'usd'` ; `export const UNITS: Unit[] = ['tokens', 'aiu', 'usd']`
  - `export type ClaudeMode = 'api' | 'subscription' | 'unknown'`
  - `export interface Amount { value: number | null; estimated: boolean }`
  - `export interface Total { value: number; estimated: boolean; excluded: string[] }` (`excluded` = noms de session)
  - `export function accAmount(acc: CostAcc, source: SessionSource, unit: Unit, p: Pricing, mode: ClaudeMode, premium = acc.premium): Amount`
  - `export function sessionAmount(s: SessionState, unit: Unit, p: Pricing, mode: ClaudeMode): Amount` — utilise
    `s.premiumTotal` pour VS Code.
  - `export function sessionRate(s: SessionState, unit: Unit, p: Pricing, mode: ClaudeMode, now: number): Amount` — par minute.
  - `export interface CostTotals { total: Total; ratePerMin: Total; projected: Total | null; premium: number }`
  - `export function costTotals(sessions: SessionState[], unit: Unit, p: Pricing, mode: ClaudeMode, now: number): CostTotals`
  - `export function formatAmount(a: { value: number | null; estimated: boolean }, unit: Unit): string` — `—` si
    `null` ; `≈` devant si estimé ; tokens compacts (`1.2M`), AIU `0.00`, $ `$0.00`.
  - `export function unitLabel(unit: Unit): string` — `TOKENS`, `AIU`, `$`.

Table de conversion (spec 5.4), `tokens(acc) = Σ input + cacheRead + cacheWrite5m + cacheWrite1h + output` :

| unité | copilot | vscode | claude |
| --- | --- | --- | --- |
| tokens | `tokens(acc)`, mesuré | idem | idem |
| aiu | `nano / 1e9`, mesuré | `usd ÷ aiuUsd`, estimé | `usd ÷ aiuUsd`, estimé |
| usd | `nano / 1e9 × aiuUsd`, estimé | `premium × premiumUsd`, estimé | `Σ breakdown × rateFor(model)` ÷ 1e6, estimé si `mode !== 'api'` |

`null` quand le prix nécessaire est `null`, ou (Claude) qu'un modèle a des tokens et pas de tarif ; un modèle sans tarif
à zéro token est ignoré. Rythme : Copilot CLI en AIU → `s.rate(now)` (mesuré) ; tokens → tokens des seaux des 5
dernières minutes ÷ 5 (mesuré) ; autres cas → `montant ÷ tokens(acc) × rythme en tokens` (estimé), `null` si
`tokens(acc) = 0`. Projection : comme `creditTotals`, `rythme × etaMs` ajouté pour les sessions qui ont un ETA ; `null`
si aucune. Totaux : sessions converties additionnées, `excluded` = noms des sessions à `value: null`, `estimated` vrai
si une session est estimée ou exclue.

- [ ] **Step 1: Write the failing tests**

```ts
// test/cost.test.ts
const P: Pricing = { ...DEFAULT_PRICING, aiuUsd: 0.01, premiumUsd: 0.04 }
const usage = (o: Partial<Extract<NeuralEvent, { kind: 'usage' }>>) => ({ kind: 'usage', sessionId: 'x', ts: NOW, model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0, ...o }) as const

it('Claude : $ calculés depuis la ventilation, estimés en abonnement, mesurés en API', () => {
  const s = new SessionState('cc:1', 0)
  s.apply(usage({ input: 1_110_000, cacheRead: 1_000_000, cacheWrite: 100_000, cacheWrite1h: 60_000, output: 50_000 }))
  // 10k × 4 + 1M × 0.20 + 40k × 5 + 60k × 8 + 50k × 20 = 0.04 + 0.20 + 0.20 + 0.48 + 1.00 = 1.92 $
  expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(1.92, 6), estimated: false })
  expect(sessionAmount(s, 'usd', P, 'subscription').estimated).toBe(true)
  expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: expect.closeTo(192, 4), estimated: true })
  expect(sessionAmount(s, 'tokens', P, 'api')).toEqual({ value: 1_160_000, estimated: false })
})
it('Copilot CLI : AIU mesurés, $ estimés ; sans prix d’AIU → —', () => {
  const s = new SessionState('abc', 0)
  s.apply(usage({ model: 'gpt-5', nanoAiu: 2e9, input: 100, output: 10 }))
  expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: 2, estimated: false })
  expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(0.02, 9), estimated: true })
  expect(sessionAmount(s, 'usd', { ...P, aiuUsd: null }, 'api')).toEqual({ value: null, estimated: true })
})
it('VS Code : requêtes premium converties en $ puis en AIU', () => {
  const s = new SessionState('vsc:1', 0)
  s.apply(usage({ model: 'gpt-5', premium: 3 }))
  expect(sessionAmount(s, 'usd', P, 'api')).toEqual({ value: expect.closeTo(0.12, 9), estimated: true })
  expect(sessionAmount(s, 'aiu', P, 'api')).toEqual({ value: expect.closeTo(12, 9), estimated: true })
})
it('modèle sans tarif : exclu s’il a des tokens, ignoré à zéro token', () => {
  const a = new SessionState('cc:a', 0); a.apply(usage({ model: '<synthetic>' })); a.apply(usage({ input: 1_000_000 }))
  expect(sessionAmount(a, 'usd', P, 'api').value).toBeCloseTo(4)
  const b = new SessionState('cc:b', 0); b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
  expect(sessionAmount(b, 'usd', P, 'api')).toEqual({ value: null, estimated: false })
})
it('total partiel : marqué estimé, sessions exclues nommées', () => {
  const a = new SessionState('cc:a', 0); a.project = 'alpha'; a.apply(usage({ input: 1_000_000 }))
  const b = new SessionState('cc:b', 0); b.project = 'beta'; b.apply(usage({ model: 'claude-mystery-9', input: 10 }))
  const t = costTotals([a, b], 'usd', P, 'api', NOW)
  expect(t.total).toEqual({ value: expect.closeTo(4, 6), estimated: true, excluded: ['beta'] })
})
it('formatAmount', () => {
  expect(formatAmount({ value: null, estimated: true }, 'usd')).toBe('—')
  expect(formatAmount({ value: 1.234, estimated: true }, 'usd')).toBe('≈$1.23')
  expect(formatAmount({ value: 2, estimated: false }, 'aiu')).toBe('2.00')
  expect(formatAmount({ value: 1_234_567, estimated: false }, 'tokens')).toBe('1.2M')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/cost.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`state.ts` : `CostAcc`, `addUsage` (5 min = `cacheWrite - cacheWrite1h`), `SessionState.cost`. `cost.ts` : fonctions
des Interfaces, sans DOM ni Node.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/cost.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/state.ts src/cost.ts test/cost.test.ts
git commit -m "feat(coûts): conversions tokens / AIU / \$ et totaux partiels marqués"
```

---

### Task 9: Sélecteur d'unité dans la TUI (spec 5.4)

**Files:**
- Modify: `tui/feed.ts` (tarifs), `tui/view-model.ts`, `tui/keys.ts`, `tui/ui/app.tsx`, `tui/ui/overview-lines.ts`,
  `tui/ui/detail-lines.ts`, `README.md`
- Test: `test/tui/keys.test.ts`, `test/tui/view-model.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/feed.test.ts`

**Interfaces:**
- Consumes: `costTotals`, `sessionAmount`, `formatAmount`, `unitLabel`, `UNITS` (tâche 8) ; `loadPricing`,
  `watchPricing` (tâche 7).
- Produces:
  - `Command` gagne `{ type: 'unit' }` (touche `u`).
  - `FeedSnapshot.pricing: Pricing` ; `FeedSnapshot.claudeMode: ClaudeMode` (`'unknown'` jusqu'à la tâche 12).
  - `overviewVM(snap, now, unit: Unit = 'aiu')` ; `OverviewVM.unit: Unit` ; `OverviewVM.cost: CostTotals` ;
    `SessionRow.amount: Amount`. `detailVM(snap, id, now, unit = 'aiu')`.
  - L'unité est un état de `App` (non persisté), défaut `aiu`.

Affichage :
- Ligne crédits : `CONSOMMATION ≈$12.40   PREMIUM 3.00   RYTHME ≈$0.42/min   PROJETÉ ≈$18.10   [u] $` ; si
  `excluded.length` : `  incomplet · 2 sessions sans tarif` en `C.waiting`. En AIU sans estimation, le libellé reste
  `CRÉDITS 12.40 AIU`.
- Colonne de session : en-tête `AIU`, `TOKENS` ou `$` selon l'unité ; valeur `formatAmount(row.amount, unit)`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/keys.test.ts
it('u fait défiler l’unité', () => expect(keyToCommand('u', NOKEY)).toEqual({ type: 'unit' }))

// test/tui/overview-lines.test.ts
it('unité $ : valeurs marquées ≈, total incomplet signalé, colonne titrée $', () => {
  const vm = overview({ unit: 'usd', cost: { total: { value: 12.4, estimated: true, excluded: ['beta', 'gamma'] }, ratePerMin: { value: 0.42, estimated: true, excluded: [] }, projected: null, premium: 3 },
    rows: [row({ id: 'a', name: 'alpha', amount: { value: 1.5, estimated: true } }), row({ id: 'b', index: 2, name: 'beta', amount: { value: null, estimated: true } })] })
  const t = overviewLines(vm, 120, 'a').map((l) => l.map((s) => s.text).join(''))
  expect(t[1]).toMatch(/≈\$12\.40/)
  expect(t[1]).toContain('incomplet · 2 sessions sans tarif')
  expect(t.find((l) => l.includes('alpha'))).toContain('≈$1.50')
  expect(t.find((l) => l.includes('beta') && !l.includes('incomplet'))).toContain('—')
  expect(t.some((l) => /SESSION.*\$/.test(l))).toBe(true)
})
it('unité AIU sans estimation : ligne CRÉDITS inchangée', () => {
  const t = overviewLines(overview(), 120, 'web').map((l) => l.map((s) => s.text).join(''))
  expect(t[1]).toMatch(/^CRÉDITS 12\.40 AIU/)
})

// test/tui/view-model.test.ts
it('overviewVM convertit dans l’unité demandée', () => { /* snapshot avec une session cc: et une copilot → vm.rows[i].amount, vm.cost.total suivent unit */ })

// test/tui/feed.test.ts
it('le Feed charge les tarifs et les relit quand le fichier change', () => { /* NEURAL_GRID_HOME temporaire ; pricing.json modifié → snapshot().pricing.premiumUsd mis à jour */ })
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement**

`fixtures.ts` : `overview()` gagne `unit: 'aiu'`, `cost` cohérent avec `totals`, `row()` gagne
`amount: { value: credits, estimated: false }`. `creditsLine` lit `vm.cost` et `vm.unit` ; `KEY_HELP` gagne
`['u', 'unité : tokens → AIU → $']` ; pied : `[u] unité`. README : touche `u` et marque `≈`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui README.md
git commit -m "feat(tui): sélecteur d'unité tokens / AIU / \$ (touche u)"
```

---

### Task 10: Sélecteur d'unité et tarifs dans le dashboard Electron (spec 5.4)

**Files:**
- Modify: `shared/types.ts` (`NeuralApi`), `electron/preload.ts`, `electron/main.ts`, `src/main.ts`, `src/settings.ts`,
  `src/ui/settings-panel.ts`, `src/hud/hud.ts` (`renderCredits`, `renderTabs`, `renderModels`), `index.html`,
  `src/style.css`, `README.md` (Réglages)
- Test: `test/cost.test.ts` (parts par modèle), `test/core.test.ts` (réglages)

**Interfaces:**
- Consumes: tâches 7 et 8.
- Produces:
  - `NeuralApi.onPricing(cb: (p: Pricing) => void): () => void` (canal `neural:pricing`, envoyé au `ready` et à chaque
    changement du fichier) ; `NeuralApi.setPricing(p: Pricing): void` (canal `neural:set-pricing` → `savePricing` après
    `normalizePricing`).
  - `Settings.cost: { unit: Unit }`, défaut `{ unit: 'aiu' }`.
  - `export function modelAmounts(sessions: SessionState[], unit: Unit, p: Pricing, mode: ClaudeMode): { model: string; amount: Amount }[]`
    dans `src/cost.ts` (parts par modèle, triées par valeur décroissante, `null` en dernier).
- Affichage : trois boutons `TOKENS | AIU | $` dans l'en-tête du panneau AI CREDITS ; `credits-total` et l'unité suivent ;
  `BURN /MIN` et `PROJETÉ` suivent ; `incomplet · n sessions sans tarif` sous le total, `title` = noms des sessions
  exclues ; PREMIUM REQ inchangé ; la colonne des onglets suit l'unité. Réglages : section « Tarifs » (prix d'un AIU, prix
  d'une requête premium, tableau des modèles Claude éditable) ; sans prix d'un AIU, le panneau affiche
  « Réglez le prix d'un AIU pour convertir » au lieu de `—`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/cost.test.ts
it('modelAmounts : part de chaque modèle dans l’unité, modèles sans tarif en dernier', () => {
  // session cc: avec opus-5-5 (1M entrée) et claude-mystery-9 (10 tokens) → [{ model: 'claude-opus-5-5', amount: { value: 4 } }, { model: 'claude-mystery-9', amount: { value: null } }]
})
// test/core.test.ts
it('les réglages par défaut contiennent l’unité AIU et Claude activé', () => {
  expect(defaultSettings().cost).toEqual({ unit: 'aiu' })
  expect(defaultSettings().claude).toEqual({ enabled: true, mode: 'auto', online: true })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/cost.test.ts test/core.test.ts`
Expected: FAIL sur `modelAmounts` et `cost`.

- [ ] **Step 3: Implement**

IPC et rendu ci-dessus. `src/main.ts` garde le dernier `Pricing` reçu et le passe au HUD. Vérification visuelle : `pnpm
build` puis lancer l'app en démo (`pnpm demo`) et faire une capture du panneau AI CREDITS dans chaque unité.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/cost.test.ts test/core.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS, build sans erreur, captures conformes (total marqué `≈` hors unité native).

- [ ] **Step 5: Commit**

```bash
git add shared electron src index.html test README.md
git commit -m "feat(dashboard): sélecteur d'unité et réglage des tarifs partagés"
```

---

### Task 11: Mode Claude et lecture de l'utilisation, avec garde-fous (spec 5.5)

**Files:**
- Create: `electron/claudeUsage.ts`
- Modify: `shared/types.ts` (`ClaudeUsageView`)
- Test: `test/claudeUsage.test.ts`

**Interfaces:**
- Produces (`shared/types.ts`) :

```ts
export interface UsageWindow { pct: number; resetsAt: number | null }
export interface ClaudeUsageView {
  mode: 'api' | 'subscription' | 'unknown'
  five: UsageWindow | null
  seven: UsageWindow | null
  /** usage supplémentaire payant, en unités monétaires de `currency` */
  extra: { used: number; limit: number | null; currency: string } | null
  fetchedAt: number | null
  source: 'online' | 'cache' | null
  /** message court et nettoyé (« HTTP 429 », « jeton expiré », « réseau ») */
  error?: string
}
```

- Produces (`electron/claudeUsage.ts`) :
  - `export function detectClaudeMode(o: { env: NodeJS.ProcessEnv; claudeJson: unknown; claudeSettings: unknown; override: 'auto' | 'api' | 'subscription' }): ClaudeUsageView['mode']`
    — override ≠ `auto` l'emporte ; `ANTHROPIC_API_KEY` non vide ou `apiKeyHelper` dans les réglages Claude
    (`~/.claude/settings.json`) → `api` ; `oauthAccount.billingType` présent → `subscription` ; sinon `unknown`.
  - `export function parseUtilization(u: unknown): Pick<ClaudeUsageView, 'five' | 'seven' | 'extra'> | null` — lit
    `five_hour`, `seven_day` (`utilization` en pourcent 0–100, borné ; `resets_at` ISO → ms ou `null`) et
    `extra_usage` (`is_enabled` vrai → `{ used: used_credits / 100, limit: monthly_limit / 100 ?? null, currency }`) ;
    `null` si ni `five_hour` ni `seven_day` n'a un `utilization` numérique.
  - `export function readCachedUsage(claudeJson: unknown): { view: Pick<ClaudeUsageView, 'five' | 'seven' | 'extra'>; fetchedAt: number } | null`
    — `cachedUsageUtilization.utilization` + `fetchedAtMs`.
  - `export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'` ; en-têtes
    `Authorization: Bearer <accessToken>`, `anthropic-beta: oauth-2025-04-20`, `Content-Type: application/json`.
  - `export interface UsageDeps { now(): number; fetch: typeof fetch; readFile(p: string): Promise<string>; stat(p: string): Promise<{ mtimeMs: number }>; writeFile(p: string, s: string): Promise<void>; rename(a: string, b: string): Promise<void> }`
  - `export class ClaudeUsageClient { constructor(o: { claudeDir: string; claudeJson: string; stateDir: string; deps?: Partial<UsageDeps> }); setOptions(o: { online: boolean; override: 'auto' | 'api' | 'subscription'; wanted: boolean }): void; tick(): Promise<ClaudeUsageView> }`
- Ruling (spec §6, point d'accès) : adresse vérifiée dans le binaire de Claude Code 2.1.334
  (`/api/oauth/usage`, bêta `oauth-2025-04-20`) ; Step 3 revérifie la chaîne et l'hôte dans le binaire installé
  (`grep -ao` sur `claude.exe`, jamais un appel avec le jeton pendant le développement). Le format de réponse est
  supposé identique à `cachedUsageUtilization.utilization` ; si `parseUtilization` renvoie `null`, la réponse est
  traitée comme un format inattendu (repli sur le cache). Coût si faux : jauge en repli seulement.
- Ruling : `extra_usage.used_credits` et `monthly_limit` sont lus en centimes (le binaire nomme ses montants
  `spent_cents` / `cap_cents`). Coût si faux : un facteur 100 sur la ligne d'usage supplémentaire.

Comportement de `tick()` (au plus un appel réseau par invocation) :
1. Mode via `detectClaudeMode`. Lecture de `claudeJson` → vue de repli (`source: 'cache'`) si présente.
2. Pas d'appel si : `online` faux, `wanted` faux (aucune session Claude suivie et jauge cachée), mode `api`, fichier
   d'état partagé `stateDir/claude-usage.json` avec `fetchedAt` de moins de 60 s ou `backoffUntil > now`, ou
   `authFailedMtime` égal à la date de modification actuelle de `.credentials.json`. Dans ces cas : dernier relevé en
   ligne du fichier d'état s'il est plus récent que le cache, sinon le cache.
3. Sinon : réserve l'appel (écrit `claimedAt = now` et un `claimId` aléatoire, écriture atomique, relit et abandonne si
   le `claimId` lu diffère ou si un autre `claimedAt` a moins de 60 s) ; lit `claudeAiOauth.accessToken` et `expiresAt` ;
   jeton absent ou `expiresAt <= now` → `authFailedMtime` = mtime du fichier, `error: 'jeton expiré'`, pas d'appel.
4. Réponse 200 + `parseUtilization` non nul → fichier d'état `{ fetchedAt, view }` (jamais le jeton), `source: 'online'`.
   401/403 → `authFailedMtime`, `error: 'jeton refusé'`. 429 → `backoffMs = min(30 min, max(60 s, 2 × précédent,
   Retry-After))`, `backoffUntil = now + backoffMs`, `error: 'HTTP 429'`. Autre statut → `error: 'HTTP <n>'` ; exception
   → `error: 'réseau'`. Une réponse 200 remet `backoffMs` à 0. Le message d'erreur ne contient jamais d'en-tête, de
   corps ni de jeton.

- [ ] **Step 1: Write the failing tests**

```ts
// test/claudeUsage.test.ts — dépendances injectées, système de fichiers en mémoire
const TOKEN = 'sk-ant-oat-TEST-SECRET'
function setup(over: { creds?: object; claudeJson?: object; fetchImpl?: typeof fetch } = {}) {
  const files = new Map<string, string>([
    ['/c/.credentials.json', JSON.stringify(over.creds ?? { claudeAiOauth: { accessToken: TOKEN, expiresAt: NOW + 3_600_000 } })],
    ['/home/.claude.json', JSON.stringify(over.claudeJson ?? { oauthAccount: { billingType: 'stripe_subscription' }, cachedUsageUtilization: { fetchedAtMs: NOW - 300_000, utilization: { five_hour: { utilization: 12, resets_at: '2026-12-02T16:40:00Z' }, seven_day: { utilization: 31, resets_at: null } } } })]
  ])
  let t = NOW
  const calls: RequestInit[] = []
  const deps: Partial<UsageDeps> = {
    now: () => t,
    readFile: async (p) => { const v = files.get(p.replace(/\\/g, '/')); if (v == null) throw new Error('ENOENT'); return v },
    stat: async () => ({ mtimeMs: 1 }),
    writeFile: async (p, s) => void files.set(p.replace(/\\/g, '/'), s),
    rename: async (a, b) => { files.set(b.replace(/\\/g, '/'), files.get(a.replace(/\\/g, '/'))!); files.delete(a.replace(/\\/g, '/')) },
    fetch: over.fetchImpl ?? (async (_u, init) => { calls.push(init!); return new Response(JSON.stringify({ five_hour: { utilization: 58, resets_at: '2026-12-02T16:40:00Z' }, seven_day: { utilization: 31, resets_at: null } }), { status: 200 }) }) as typeof fetch
  }
  const make = () => { const c = new ClaudeUsageClient({ claudeDir: '/c', claudeJson: '/home/.claude.json', stateDir: '/ng', deps }); c.setOptions({ online: true, override: 'auto', wanted: true }); return c }
  return { files, calls, make, advance: (ms: number) => (t += ms) }
}

it('relevé en ligne : jauge à jour, jeton jamais écrit', async () => {
  const { files, calls, make } = setup()
  const v = await make().tick()
  expect(v).toMatchObject({ mode: 'subscription', source: 'online', five: { pct: 58, resetsAt: Date.parse('2026-12-02T16:40:00Z') }, seven: { pct: 31, resetsAt: null } })
  expect(new Headers(calls[0].headers).get('anthropic-beta')).toBe('oauth-2025-04-20')
  expect([...files.values()].join('')).not.toContain(TOKEN)
  expect(JSON.stringify(v)).not.toContain(TOKEN)
})
it('deux clients sur le même fichier d’état : un seul appel par minute', async () => {
  const { calls, make, advance } = setup()
  const a = make(), b = make()
  await a.tick(); await b.tick()
  expect(calls).toHaveLength(1)
  expect((await b.tick()).source).toBe('online')
  advance(61_000); await b.tick()
  expect(calls).toHaveLength(2)
})
it('429 : attente partagée par les deux clients, puis reprise', async () => {
  let status = 429
  const { make, advance } = setup({ fetchImpl: (async () => new Response('', { status, headers: { 'retry-after': '120' } })) as typeof fetch })
  const a = make(), b = make()
  expect((await a.tick()).error).toBe('HTTP 429')
  advance(61_000)
  const v = await b.tick()
  expect(v.source).toBe('cache')
  status = 200 // l'appel suivant n'aura lieu qu'après 120 s
})
it('jeton expiré : aucun appel, repli sur le cache, aucun renouvellement', async () => {
  const fetchSpy = vi.fn()
  const { make } = setup({ creds: { claudeAiOauth: { accessToken: TOKEN, refreshToken: 'R', expiresAt: NOW - 1 } }, fetchImpl: fetchSpy as unknown as typeof fetch })
  const v = await make().tick()
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(v).toMatchObject({ source: 'cache', error: 'jeton expiré', five: { pct: 12 } })
})
it('401 : plus d’appel tant que .credentials.json ne change pas', async () => {})
it('erreur réseau : message nettoyé, sans le jeton', async () => {
  const { make } = setup({ fetchImpl: (async () => { throw new Error(`fetch failed Bearer ${TOKEN}`) }) as typeof fetch })
  const v = await make().tick()
  expect(v.error).toBe('réseau')
  expect(JSON.stringify(v)).not.toContain(TOKEN)
})
it('mode API ou option en ligne désactivée : aucun appel', async () => {})
it('format inattendu : jauge masquée (five et seven nuls), pas d’erreur levée', async () => {})
describe('detectClaudeMode', () => {
  it.each([
    [{ ANTHROPIC_API_KEY: 'x' }, {}, {}, 'auto', 'api'],
    [{}, {}, { apiKeyHelper: 'cmd' }, 'auto', 'api'],
    [{}, { oauthAccount: { billingType: 'stripe_subscription' } }, {}, 'auto', 'subscription'],
    [{}, {}, {}, 'auto', 'unknown'],
    [{ ANTHROPIC_API_KEY: 'x' }, {}, {}, 'subscription', 'subscription']
  ])('%o %o %o %s → %s', (env, claudeJson, claudeSettings, override, mode) =>
    expect(detectClaudeMode({ env, claudeJson, claudeSettings, override: override as 'auto' })).toBe(mode))
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/claudeUsage.test.ts`
Expected: FAIL (module absent).

- [ ] **Step 3: Implement `electron/claudeUsage.ts`**

Revérifier d'abord l'adresse : `grep -ao '.\{0,80\}api/oauth/usage.\{0,40\}'` sur le `claude.exe` installé, et la base
`api.anthropic.com` ; consigner dans le ledger. Ne jamais lancer un appel réel avec le jeton de l'utilisateur.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/claudeUsage.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/claudeUsage.ts shared/types.ts test/claudeUsage.test.ts
git commit -m "feat(claude): mode API / abonnement et relevé d'utilisation avec garde-fous"
```

---

### Task 12: Jauge d'abonnement Claude dans la TUI et le dashboard (spec 5.5)

**Files:**
- Modify: `tui/feed.ts`, `tui/args.ts`, `tui/view-model.ts`, `tui/ui/overview-lines.ts`, `electron/main.ts`,
  `electron/preload.ts`, `shared/types.ts` (`NeuralApi.onClaudeUsage`), `src/main.ts`, `src/hud/hud.ts`, `index.html`,
  `src/style.css`, `src/ui/settings-panel.ts`, `README.md`
- Test: `test/tui/overview-lines.test.ts`, `test/tui/args.test.ts`, `test/tui/feed.test.ts`, `test/claudeUsage.test.ts`

**Interfaces:**
- Consumes: `ClaudeUsageClient`, `ClaudeUsageView` (tâche 11) ; `Settings.claude`, `AppConfig.claude` (tâche 5).
- Produces:
  - `TuiOptions.claudeMode: 'auto' | 'api' | 'subscription'` (`--claude-mode auto|api|abonnement`),
    `TuiOptions.claudeOnline: boolean` (`--no-claude-online`).
  - `FeedSnapshot.claude: ClaudeUsageView | null` ; `FeedSnapshot.claudeMode` passe de `'unknown'` au mode détecté.
    Le `Feed` appelle `tick()` toutes les 15 s, avec `wanted = au moins une session cc: suivie`.
  - `OverviewVM.claude: ClaudeUsageView | null`.
  - `NeuralApi.onClaudeUsage(cb: (v: ClaudeUsageView) => void): () => void` (canal `neural:claude-usage`) ; le
    processus principal crée le client, applique `AppConfig.claude` (`mode`, `online`) et appelle `tick()` toutes les
    15 s ; `wanted = live.hasClaudeSessions() || jauge visible` (la jauge du dashboard est toujours visible quand le
    panneau AI CREDITS l'est : `wanted = true` si `Settings.panels.credits`).
  - `export function claudeGaugeLine(v: ClaudeUsageView, now: number, width: number): Line | null` dans
    `tui/ui/overview-lines.ts`.

Format (spec 5.5), barres de 10 cellules, couleur `C.alert` au-delà de 80 % :
`CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s`, puis si
`extra` : `   suppl. 12.40 / 50.00 USD`. Mode `api` : `CLAUDE  API   coût réel au tarif API` (pas de jauge). Vue sans
fenêtre (`five` et `seven` nuls) → `null` (ligne masquée). Erreur : ` · <error>` atténué après « relevé il y a… ». La
ligne s'insère sous la ligne crédits, avec la priorité des lignes simples dans le budget de hauteur.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/overview-lines.test.ts
const V: ClaudeUsageView = { mode: 'subscription', five: { pct: 58, resetsAt: new Date(2026, 11, 2, 16, 40).getTime() }, seven: { pct: 31, resetsAt: null }, extra: null, fetchedAt: NOW - 20_000, source: 'online' }
it('jauge Claude : fenêtres 5 h et 7 j, remise et âge du relevé', () => {
  const t = claudeGaugeLine(V, NOW, 120)!.map((s) => s.text).join('')
  expect(t).toBe('CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s')
})
it('jauge au-delà de 80 % en couleur d’alerte ; vue vide masquée ; mode API sans jauge', () => {
  const hot = claudeGaugeLine({ ...V, five: { pct: 92, resetsAt: null } }, NOW, 120)!
  expect(hot.find((s) => s.text.includes('92 %'))?.color).toBe(C.alert)
  expect(claudeGaugeLine({ ...V, five: null, seven: null }, NOW, 120)).toBeNull()
  expect(claudeGaugeLine({ ...V, mode: 'api' }, NOW, 120)!.map((s) => s.text).join('')).toMatch(/^CLAUDE {2}API/)
})
it('la vue globale affiche la jauge sous la ligne crédits', () => {
  const t = overviewLines(overview({ claude: V }), 120, 'web').map((l) => l.map((s) => s.text).join(''))
  expect(t[2]).toMatch(/^CLAUDE {2}abonnement/)
})

// test/tui/args.test.ts
it('--claude-mode et --no-claude-online', () => {
  expect(parseTuiArgs(['--claude-mode', 'abonnement', '--no-claude-online'])).toMatchObject({ ok: true, options: { claudeMode: 'subscription', claudeOnline: false } })
  expect(parseTuiArgs(['--claude-mode', 'x'])).toMatchObject({ ok: false })
})

// test/tui/feed.test.ts
it('le Feed publie la vue d’utilisation Claude sans jamais exposer le jeton', () => { /* FeedDeps.createClaudeUsage injecté → snapshot().claude égal à la vue renvoyée par tick() */ })
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement**

`FeedDeps` gagne `createClaudeUsage?: () => { setOptions(...): void; tick(): Promise<ClaudeUsageView> }` (défaut :
`new ClaudeUsageClient({ claudeDir: claudeRoot(), claudeJson: join(homedir(), '.claude.json'), stateDir: neuralHome() })`).
`SessionManager.hasClaudeSessions()`. Dashboard : ligne de jauge dans le panneau AI CREDITS (deux barres, remise, âge,
classe `hot` au-delà de 80 %) ; réglages « Mode Claude : auto / API / abonnement » et « Interroger l'utilisation Claude en
ligne ». Le renderer ne reçoit que `ClaudeUsageView`. README : jauge, mode, garde-fous (un appel par minute pour la
machine, aucun renouvellement du jeton, repli sur le cache, réglage pour couper l'accès réseau).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui test/claudeUsage.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS ; capture du panneau AI CREDITS avec la jauge (démo avec une vue factice injectée).

- [ ] **Step 5: Commit**

```bash
git add tui electron shared src index.html test README.md
git commit -m "feat(claude): jauge d'abonnement 5 h / 7 j dans la TUI et le dashboard"
```

---

### Task 13: Attribution des tokens et des exécutions aux skills (spec 5.6)

**Files:**
- Modify: `src/state.ts`, `src/derive.ts`
- Test: `test/derive.test.ts`

**Interfaces:**
- Consumes: `bySkill` sur `usage` et `tool` (tâches 3–4) ; `CostAcc`, `addUsage` (tâche 8).
- Produces:
  - `export const NO_SKILL = '(aucun skill)'`
  - `SkillStat` gagne `tokens: number` (entrée + sortie), `cost: CostAcc`, `execCount: number`, `execMs: number`,
    `estimated: boolean` (vrai dès qu'une part vient d'une fenêtre Copilot), `sessions: Set<string>`.
  - `export const LONG_SCRIPT_MS = 30_000`
  - `SkillAgg` = `SkillStat` agrégé ; `aggregateSkills(sessions)` additionne aussi `tokens`, `cost` (ventilations
    fusionnées), `execCount`, `execMs`, `estimated` (ou logique), `sessions` (union) ; la ligne `NO_SKILL` est triée en
    dernier.
  - `export function tokensPerExecMin(k: SkillAgg): number | null` — `tokens ÷ (execMs / 60 000)`, `null` si
    `execMs === 0`.

Règles d'attribution dans `SessionState.apply` :
- Fenêtre Copilot : `skill` → `window = name` ; `user` → `window = null` ; `done` → `window = null` ; un nouveau `skill`
  remplace la fenêtre.
- `usage` : `bySkill !== undefined` → skill `bySkill || NO_SKILL`, exact ; sinon `window ?? NO_SKILL`, estimé si
  `window`. Ajoute `input + output` à `tokens`, `addUsage(cost, e)`, la session à `sessions`.
- `tool start` de catégorie `command` : mémorise dans `pendingCalls` le skill (même règle que `usage`, avec
  `e.bySkill`) et son caractère estimé. `tool end` correspondant : durée `d` ; si `run` défini au start ou
  `d > LONG_SCRIPT_MS` → `execCount++`, `execMs += d` sur ce skill.
- Les compteurs E / I / L existants ne changent pas ; le skill `NO_SKILL` n'a jamais de E / I / L.

- [ ] **Step 1: Write the failing tests**

```ts
// test/derive.test.ts
describe('attribution aux skills', () => {
  it('Claude : tokens exacts par bySkill, réponses hors skill dans (aucun skill)', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(usage({ input: 1000, output: 100, bySkill: 'tdd' }))
    s.apply(usage({ input: 10, output: 5, bySkill: '' }))
    const [tdd, none] = aggregateSkills([s])
    expect(tdd).toMatchObject({ name: 'tdd', tokens: 1100, estimated: false })
    expect(none).toMatchObject({ name: NO_SKILL, tokens: 15, user: 0, agent: 0, read: 0 })
  })
  it('Copilot : fenêtre ouverte par un skill, fermée par le message suivant, marquée estimée', () => {
    const s = new SessionState('abc', 0)
    s.apply(skill('brainstorming', 'user'))
    s.apply(usage({ model: 'gpt-5', input: 500, output: 50 }))
    s.apply({ kind: 'user', sessionId: 'abc', ts: NOW })
    s.apply(usage({ model: 'gpt-5', input: 7, output: 3 }))
    const byName = new Map(aggregateSkills([s]).map((k) => [k.name, k]))
    expect(byName.get('brainstorming')).toMatchObject({ tokens: 550, estimated: true, user: 1 })
    expect(byName.get(NO_SKILL)).toMatchObject({ tokens: 10 })
  })
  it('exécutions : tests et compilations, scripts de plus de 30 s ; commande courte ignorée', () => {
    const s = new SessionState('cc:1', 0)
    s.apply(tool('start', 'c1', { category: 'command', run: 'unit', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c1', { category: 'command' }, NOW + 90_000))
    s.apply(tool('start', 'c2', { category: 'command', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c2', { category: 'command' }, NOW + 45_000))
    s.apply(tool('start', 'c3', { category: 'command', bySkill: 'tdd' }, NOW))
    s.apply(tool('end', 'c3', { category: 'command' }, NOW + 2_000))
    s.apply(usage({ input: 270_000, output: 0, bySkill: 'tdd' }))
    const [k] = aggregateSkills([s])
    expect(k).toMatchObject({ execCount: 2, execMs: 135_000 })
    expect(tokensPerExecMin(k)).toBe(120_000)
  })
  it('agrégat sur deux sessions : sommes, sessions et estimation combinées', () => {})
})
```

(`usage`, `skill`, `tool` : petites fabriques locales au fichier de test.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/derive.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** les règles ci-dessus dans `src/state.ts` et l'agrégat dans `src/derive.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/derive.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS (les tests de la démo et de la TUI sur les skills restent verts).

- [ ] **Step 5: Commit**

```bash
git add src/state.ts src/derive.ts test/derive.test.ts
git commit -m "feat(skills): tokens et temps d'exécution attribués à chaque skill"
```

---

### Task 14: Tableaux des skills dans la TUI et onglet SKILLS du dashboard (spec 5.6)

**Files:**
- Modify: `tui/view-model.ts`, `tui/ui/detail-lines.ts`, `tui/ui/overview-lines.ts` (`skillsLine`), `src/hud/hud.ts`,
  `index.html` (panneau `p-tools`), `src/style.css`, `README.md`, `docs/skills-monitoring.md`
- Test: `test/tui/detail-lines.test.ts`, `test/tui/overview-lines.test.ts`

**Interfaces:**
- Consumes: `SkillAgg` enrichi, `NO_SKILL`, `tokensPerExecMin` (tâche 13) ; `accAmount`, `formatAmount` (tâche 8).
- Produces: `DetailVM.skills` et `OverviewVM.skills` deviennent `SkillRowVM[]` avec
  `export interface SkillRowVM { name: string; user: number; agent: number; read: number; tokens: number; usd: Amount; execCount: number; execMs: number; perExecMin: number | null; estimated: boolean; source?: string; sessions: number }`.
  `usd` : calculé dans `view-model` en parcourant les sessions, pour chaque `SkillStat` de chaque session
  `accAmount(stat.cost, sourceOf(session.id), 'usd', pricing, claudeMode)`, puis somme par nom de skill (`null` si une
  part est `null` et qu'aucune autre ne se convertit) ; toujours affiché `≈`.

Affichage :
- TUI détail, tableau SKILLS : `SKILL  E  I  L  TOKENS  ≈$  EXÉCUTION  TOKENS/MIN D'EXÉC.` ; `≈` devant TOKENS quand
  `estimated` ; EXÉCUTION = `tests ×9  14m 20s` (`exéc. ×n` quand les familles sont mêlées : libellé `exéc.`) ; `—` sans
  exécution ; `(aucun skill)` en dernier, atténué.
- TUI vue globale, ligne SKILLS : chaque skill suivi de ses tokens compacts (`✦ tdd 2E 5I 1.2M`) ; `(aucun skill)` exclu.
- Dashboard : onglets `OUTILS | SKILLS` dans l'en-tête de SYNAPTIC LOAD ; l'onglet SKILLS remplace la table des outils
  par la table des skills (mêmes colonnes) ; survol d'une ligne : source, nombre de sessions, « part estimée (≈) » ou
  « exacte » ; l'onglet choisi est gardé dans `Settings.content` (`toolsTab: 'tools' | 'skills'`).

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/detail-lines.test.ts
it('tableau SKILLS du détail : colonnes, ≈, exécutions et (aucun skill) en dernier', () => {
  const skills: SkillRowVM[] = [
    { name: 'test-driven-dev', user: 2, agent: 5, read: 1, tokens: 1_200_000, usd: { value: 3.1, estimated: true }, execCount: 9, execMs: 860_000, perExecMin: 84_000, estimated: false, sessions: 1 },
    { name: NO_SKILL, user: 0, agent: 0, read: 0, tokens: 40_000, usd: { value: 0.1, estimated: true }, execCount: 0, execMs: 0, perExecMin: null, estimated: false, sessions: 1 }
  ]
  const t = summaryLines(detail({ skills }), NOW, 120).map((l) => l.map((s) => s.text).join(''))
  const head = t.findIndex((l) => l.includes('SKILL') && l.includes('TOKENS/MIN'))
  expect(t[head]).toMatch(/SKILL\s+E\s+I\s+L\s+TOKENS\s+≈\$\s+EXÉCUTION\s+TOKENS\/MIN D'EXÉC\./)
  expect(t[head + 1]).toMatch(/test-driven-dev\s+2\s+5\s+1\s+1\.2M\s+3\.10\s+.*×9\s+14m 20s\s+84k/)
  expect(t[head + 2]).toMatch(/\(aucun skill\).*—\s*$/)
})

// test/tui/overview-lines.test.ts
it('ligne SKILLS de la vue globale : tokens par skill, sans (aucun skill)', () => {
  const t = overviewLines(overview({ skills: [/* tdd 1.2M, NO_SKILL */] }), 120, 'web').map((l) => l.map((s) => s.text).join(''))
  const line = t.find((l) => l.startsWith('SKILLS'))!
  expect(line).toContain('tdd 2E 5I 1.2M')
  expect(line).not.toContain('(aucun skill)')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement**

TUI et dashboard ci-dessus. Vérification visuelle : `pnpm build`, `pnpm demo`, capture de l'onglet SKILLS. Docs :
README (panneau SKILLS, colonnes, attribution exacte Claude / fenêtre `≈` Copilot) et `docs/skills-monitoring.md`
(attribution et exécutions).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS ; capture de l'onglet SKILLS conforme.

- [ ] **Step 5: Commit**

```bash
git add tui src index.html test README.md docs/skills-monitoring.md
git commit -m "feat(skills): tableau des skills avec tokens, coût et exécutions dans la TUI et le dashboard"
```
