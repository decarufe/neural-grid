# Lot 2 — commande complète, sortie des commandes et arrêt d'un processus — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** depuis la TUI et le dashboard, voir le texte complet d'une commande d'agent et sa sortie (lus à la demande
dans le transcript local), et arrêter une commande, les commandes d'un sous-agent ou l'agent entier après une
confirmation explicite.

**Architecture:** le lecteur de sessions (`SessionManager`, qui tourne dans le processus principal Electron et dans le
processus de la TUI) note, pour chaque appel de catégorie `command`, l'*emplacement* (fichier, octet, longueur) de la
ligne qui porte ses arguments et de celle qui porte son résultat (`CommandIndex`). Ouvrir une commande = demander
`(sessionId, callId)` ; le même processus relit au plus deux lignes, extrait les champs connus, nettoie et borne, et ne
renvoie que les lignes à afficher. L'arrêt passe par un relevé des processus à la demande (PowerShell / `ps`), un agent
vérifié par PID + heure de création, une correspondance commande → processus, des jetons à usage unique et une
revérification juste avant l'arrêt.

**Tech Stack:** TypeScript, Electron (electron-vite), Ink 6.8 + ink-testing-library, Vitest, pnpm. Aucune nouvelle
dépendance.

**Spec:** `docs/superpowers/specs/2026-12-02-lot2-commandes-processus-design.md` (approuvée ; décisions §8).

**Prérequis :** le plan du lot 1 (`docs/superpowers/plans/2026-12-02-lot1-affichage-configuration.md`) est terminé.
Ce plan s'appuie sur ses interfaces (« Interfaces héritées ») ; les ancres sont des noms de fonctions.

## Global Constraints

- pnpm uniquement (`pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm exec vitest run <fichier>`), jamais npm ni npx.
- TDD ; `pnpm test` et `pnpm typecheck` verts à la fin de chaque tâche.
- Commits Conventional Commits en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textes d'interface en français accentué.
- **Exception encadrée à « métadonnées seulement »** : le texte complet d'une commande et sa sortie ne sont lus dans le
  transcript local **que** quand l'utilisateur ouvre la vue d'une commande (ou lance l'arrêt d'une commande, pour la
  correspondance), et seulement pour l'affichage. Jamais écrits sur disque, ni mis dans le `Store`, les événements, les
  journaux (console comprise), les notifications, les alertes, l'estimateur, `config.json`, un fichier d'état ou un
  appel réseau. Les erreurs de lecture sont journalisées sans contenu (type d'erreur seulement).
- Un emplacement (chemin, position, longueur, identifiant d'appel) est une métadonnée, mais il **ne va jamais au
  renderer** : le renderer n'envoie au principal que des identifiants (session, appel, sous-agent) et des jetons émis
  par le principal ; jamais un chemin, une position ni un PID.
- `commands.details` désactivé → aucune lecture de transcript. `commands.stop` désactivé → aucune action d'arrêt.
- Relevé des processus **à la demande seulement** (ouverture de l'arrêt, puis une fois juste avant l'arrêt), jamais en
  continu. Les tests ne lancent jamais de vrai relevé ni de vrai arrêt : liste, exécution et `kill` sont injectés.
- Arrêt : seuls l'agent vérifié et ses descendants sont visés ; PID 0, 1, 4, le processus de neural-grid, ses ancêtres
  et ses descendants sont toujours exclus ; rien n'est arrêté sans confirmation explicite (TUI : touche `o` seule ;
  dashboard : bouton explicite, « Annuler » a le focus) ; jamais de signal à un groupe de processus ; jamais
  `taskkill /T`.
- Sortie affichée : séquences ANSI/OSC et caractères de contrôle retirés ; TUI : aucune ligne plus large que le
  terminal ; dashboard : contenu inséré par `textContent` uniquement.
- Lecteurs tolérants : format inconnu, ligne illisible, champ absent → « sortie indisponible », jamais d'exception.
- Sessions VS Code et démo : vue des commandes oui, arrêt non (l'action n'est pas proposée).

## Review Focus

1. **Transcript réécrit, tronqué ou rejoué depuis l'indexation** (position périmée) : la ligne lue ne contient pas
   l'identifiant d'appel → recherche de secours à rebours dans les 64 derniers Mio, sinon « introuvable » ; jamais le
   contenu d'un autre appel. Test dans la tâche 5.
2. **Sortie énorme** (ligne de plus de 8 Mio, ou 100 000 lignes) : « trop volumineux » ou les N dernières lignes avec
   le nombre de lignes masquées ; aucune ligne de plus de 1 000 caractères. Tests dans la tâche 5.
3. **PID réutilisé ou processus changé entre la confirmation et l'arrêt** : rien n'est arrêté, « le processus a changé
   depuis la confirmation ». Test dans la tâche 10.
4. **TUI lancée depuis une commande de l'agent** (neural-grid descendant de l'agent) : ni elle ni ses ancêtres ne sont
   jamais candidats, même pour « agent entier ». Tests dans les tâches 8 et 10.
5. **Sortie contenant des séquences de terminal ou du HTML** (`\x1b]52;…`, `\x1b[2J`, `<img onerror>`) : retirées dans
   la TUI, inertes dans le dashboard. Tests dans les tâches 5 et 7.

---

## Interfaces héritées (lot 1 et avant)

- `Settings` / `sanitizeSettings` / `defaultSettings` (`src/settings.ts`) ; fichier commun `config.json` ; `CONFIG_ITEMS`,
  `ConfigItem`, `ConfigPath`, `configLines` (`tui/ui/config-lines.ts`, tâche 5 du lot 1) ; panneau de réglages du
  dashboard `src/ui/settings-panel.ts` (sections par onglet).
- `Feed.settings`, `FeedSnapshot.settings` (effectifs), `Source` (`tui/feed.ts`) ; `SessionManager` créé par le `Feed`
  (`createLive`) et par `electron/main.ts`.
- `SessionState.agents: Map<string, SubagentRec>` (nom, modèle…) et `subagentList` (tâche 10 du lot 1) ;
  `RunningItem { id, kind, category, label, since, agentId?, path?, line? }` (`shared/activity.ts`).
- `tui/ui/lines.ts` : `Seg`, `Line`, `fit`, `fitStart`, `flexWidth`, `lineWidth`, `clipLine`, `compact` ;
  `stripControls` (`tui/ui/line-view.tsx`) ; `LineView`.
- `NeuralApi` (`shared/types.ts`), `electron/preload.ts`, IPC `ipcMain.handle` dans `electron/main.ts` (modèle :
  `neural:get-settings`, `neural:open-file`) ; écouteur délégué de clics dans `src/main.ts`.
- `claudeRoot()` (`electron/claudeCode.ts`), `copilotHome()` (`electron/watcher.ts`), `sourceOf(id)` (`shared/types.ts`).

## Fichiers

| Fichier | Rôle | Tâches |
| --- | --- | --- |
| `electron/tail.ts` | lignes avec position et longueur en octets | 1 |
| `src/settings.ts`, `tui/ui/config-lines.ts`, `src/ui/settings-panel.ts` | réglages `commands` | 2 |
| `src/state.ts`, `src/derive.ts` | historique borné des commandes (métadonnées), liste à afficher | 3 |
| `electron/commandIndex.ts` (nouveau), `electron/watcher.ts`, `electron/vscodeChat.ts`, `shared/types.ts` | emplacements des commandes | 4 |
| `electron/commandDetail.ts` (nouveau) | lecture, validation, secours, extraction, mise en forme | 5 |
| `tui/feed.ts`, `tui/nav.ts`, `tui/keys.ts`, `tui/ui/app.tsx`, `tui/ui/command-lines.ts` (nouveau) | vue des commandes TUI | 6 |
| `electron/main.ts`, `electron/preload.ts`, `src/hud/hud.ts`, `src/hud/command-panel.ts` (nouveau), `src/main.ts`, `src/style.css` | vue des commandes dashboard | 7 |
| `electron/processes.ts`, `electron/agentPid.ts` (nouveaux) | relevé, arbre, exclusions, agent vérifié | 8 |
| `electron/procMatch.ts` (nouveau) | correspondance commande → processus | 9 |
| `electron/procStop.ts`, `electron/processControl.ts` (nouveaux) | jetons, revérification, arrêt, orchestration | 10 |
| `tui/ui/stop-lines.ts` (nouveau), `tui/ui/app.tsx`, `tui/nav.ts`, `tui/keys.ts`, `tui/feed.ts` | arrêt TUI | 11 |
| `src/hud/stop-panel.ts` (nouveau), `electron/main.ts`, `electron/preload.ts`, `src/hud/command-panel.ts` | arrêt dashboard | 12 |
| `README.md` | vue des commandes (6), arrêt (11) | 6, 11 |

---

### Task 1: Lignes du `LineTailer` avec position en octets (spec 5.1)

**Files:**
- Modify: `electron/tail.ts`
- Test: `test/core.test.ts` (bloc `LineTailer`)

**Interfaces:**
- Produces (`electron/tail.ts`) :
  - `export interface TailLine { text: string; offset: number; length: number }` — `offset` = position en octets du
    premier octet de la ligne dans le fichier, `length` = nombre d'octets de la ligne **sans** le `\n` (ni le `\r`
    final).
  - `LineTailer.readLines(): Promise<TailLine[]>` — nouvelles lignes complètes non vides ; découpe sur l'octet `0x0A`
    d'un `Buffer` ; le reste incomplet est gardé en `Buffer` (un caractère UTF-8 coupé entre deux lectures est
    recollé) ; troncature du fichier → repart de 0 comme aujourd'hui.
  - `LineTailer.read(): Promise<string[]>` inchangé pour les appelants (`(await readLines()).map((l) => l.text)`).
  - `feed(chunk: string)` est retiré s'il n'est utilisé que par les tests ; sinon conservé.

- [ ] **Step 1: Write the failing tests**

```ts
// test/core.test.ts — bloc LineTailer (dossier temporaire)
it('readLines : position et longueur en octets, CRLF et lignes vides', async () => {
  writeFileSync(f, 'é1\r\n\n{"a":2}\n')
  const t = new LineTailer(f)
  expect(await t.readLines()).toEqual([
    { text: 'é1', offset: 0, length: 3 },
    { text: '{"a":2}', offset: 6, length: 7 }
  ])
})
it('readLines : ligne incomplète gardée, caractère UTF-8 coupé recollé, positions absolues', async () => {
  const bytes = Buffer.from('x\nhé', 'utf8') // h=0x68, é=0xC3 0xA9
  writeFileSync(f, bytes.subarray(0, bytes.length - 1))
  const t = new LineTailer(f)
  expect(await t.readLines()).toEqual([{ text: 'x', offset: 0, length: 1 }])
  appendFileSync(f, Buffer.concat([bytes.subarray(bytes.length - 1), Buffer.from('!\n')]))
  expect(await t.readLines()).toEqual([{ text: 'hé!', offset: 2, length: 4 }])
  expect(readFileSync(f).subarray(2, 6).toString('utf8')).toBe('hé!')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/core.test.ts -t LineTailer`
Expected: FAIL (`readLines` absent).

- [ ] **Step 3: Implement** `readLines` dans `electron/tail.ts` ; `read()` délègue.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/core.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS (les tests existants du `LineTailer` et du watcher restent verts).

- [ ] **Step 5: Commit**

```bash
git add electron/tail.ts test/core.test.ts
git commit -m "feat(sources): lignes lues avec leur position en octets, caractère UTF-8 coupé recollé" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Réglages `commands` (spec 5.8)

**Files:**
- Modify: `src/settings.ts` (`Settings`, `defaultSettings`, `sanitizeSettings`), `tui/ui/config-lines.ts`
  (`ConfigPath`, `ConfigItem.group`, `CONFIG_ITEMS`), `src/ui/settings-panel.ts` (onglet `display`)
- Test: `test/alerts.test.ts` (bloc `sanitizeSettings`), `test/tui/config-lines.test.ts`

**Interfaces:**
- Produces : `Settings.commands: { details: boolean; maxLines: number; stop: boolean }`, défauts
  `{ details: true, maxLines: 200, stop: true }` ; `maxLines` nombre fini arrondi au multiple de 20 le plus proche et
  borné à 20..2000, sinon 200 ; booléens sinon `true`.
- `ConfigPath` gagne `'commands.details' | 'commands.maxLines' | 'commands.stop'` ; groupe `'COMMANDES'`, après
  `JOURNAL`, dans cet ordre :

  | Libellé | Chemin | Valeurs / pas |
  | --- | --- | --- |
  | Vue des commandes | `commands.details` | `activée` / `désactivée` |
  | Lignes de sortie | `commands.maxLines` | 20..2000, pas 20, borné (retour au début avec Entrée) |
  | Arrêt de processus | `commands.stop` | `autorisé` / `désactivé` |

- Dashboard : groupe « COMMANDES » dans l'onglet AFFICHAGE du panneau, mêmes trois réglages (case à cocher, curseur ou
  champ numérique de pas 20, case à cocher), suivant les contrôles existants du panneau.

- [ ] **Step 1: Write the failing tests**

```ts
// test/alerts.test.ts — bloc sanitizeSettings
it('commands : défauts, bornes et pas de 20', () => {
  expect(defaultSettings().commands).toEqual({ details: true, maxLines: 200, stop: true })
  expect(sanitizeSettings({ commands: { details: false, maxLines: 5000, stop: 'x' } }).commands).toEqual({ details: false, maxLines: 2000, stop: true })
  expect(sanitizeSettings({ commands: { maxLines: 3 } }).commands.maxLines).toBe(20)
  expect(sanitizeSettings({ commands: { maxLines: 131 } }).commands.maxLines).toBe(140)
  expect(sanitizeSettings({ commands: { maxLines: 'beaucoup' } }).commands.maxLines).toBe(200)
})

// test/tui/config-lines.test.ts
it('groupe COMMANDES après JOURNAL, valeurs et pas', () => {
  const t = configLines(defaultSettings(), {}, 0, 100, 'f').map((l) => l.map((s) => s.text).join(''))
  expect(t.indexOf('COMMANDES')).toBeGreaterThan(t.indexOf('JOURNAL'))
  expect(t.find((l) => l.includes('Vue des commandes'))).toMatch(/activée/)
  expect(t.find((l) => l.includes('Lignes de sortie'))).toMatch(/Lignes de sortie\s+200/)
  expect(t.find((l) => l.includes('Arrêt de processus'))).toMatch(/autorisé/)
  const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
  const s = defaultSettings()
  item('commands.maxLines').step(s, 1, false); expect(s.commands.maxLines).toBe(220)
  s.commands.maxLines = 2000; item('commands.maxLines').step(s, 1, true); expect(s.commands.maxLines).toBe(20)
  item('commands.stop').step(s, 1, true); expect(s.commands.stop).toBe(false)
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/alerts.test.ts test/tui/config-lines.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** les réglages, le groupe de la page de configuration et le groupe du panneau.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/alerts.test.ts test/tui` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/ui/settings-panel.ts tui/ui/config-lines.ts test/alerts.test.ts test/tui/config-lines.test.ts
git commit -m "feat(réglages): vue des commandes, lignes de sortie et arrêt de processus" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Historique des commandes dans l'état de session (spec 5.3, liste)

**Files:**
- Modify: `src/state.ts` (`SessionState`, `apply`, cas `tool`), `src/derive.ts`
- Test: `test/derive.test.ts`

**Interfaces:**
- Produces (`src/state.ts`) :
  - `export interface CommandRec { callId: string; label: string; since: number; end: number | null; success: boolean | null; agentId?: string }`
  - `SessionState.commandLog: CommandRec[]` — `tool start` de catégorie `command` → ajout (`end: null`) ; `tool end`
    du même `callId` → `end = ts`, `success = e.success ?? true`. Bornes : toutes les commandes en cours sont gardées ;
    au plus `COMMAND_DONE_MAX = 50` terminées (les plus anciennes terminées sortent). Métadonnées seulement (le libellé
    est celui, tronqué, de l'événement).
- Produces (`src/derive.ts`) :
  - `export function commandList(s: SessionState): { running: CommandRec[]; done: CommandRec[] }` — `running` par début
    décroissant (même ordre qu'EN EXÉCUTION) ; `done` par fin décroissante.

- [ ] **Step 1: Write the failing tests**

```ts
// test/derive.test.ts
describe('historique des commandes', () => {
  it('début, fin, échec, sous-agent ; seules les commandes', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'c1', { ts: NOW - 9000, label: 'pnpm test' }))
    s.apply(toolStart('a', 'c2', { ts: NOW - 8000, label: 'pnpm build', agentId: 'ag1' }))
    s.apply(toolStart('a', 'r1', { ts: NOW - 7000, category: 'read', group: 'read', label: 'a.ts' }))
    s.apply({ sessionId: 'a', ts: NOW - 1000, kind: 'tool', phase: 'end', callId: 'c1', tool: 'bash', category: 'command', group: 'bash', label: 'pnpm test', success: false })
    const { running, done } = commandList(s)
    expect(running.map((c) => c.callId)).toEqual(['c2'])
    expect(running[0]).toMatchObject({ agentId: 'ag1', end: null, success: null })
    expect(done).toEqual([{ callId: 'c1', label: 'pnpm test', since: NOW - 9000, end: NOW - 1000, success: false }])
  })
  it('au plus 50 terminées, les plus récentes ; les en cours toujours gardées', () => {
    const s = store(info('a')).get('a')
    s.apply(toolStart('a', 'run', { ts: NOW - 999_000 }))
    for (let i = 0; i < 60; i++) {
      s.apply(toolStart('a', 'c' + i, { ts: NOW - 100_000 + i }))
      s.apply({ sessionId: 'a', ts: NOW - 50_000 + i, kind: 'tool', phase: 'end', callId: 'c' + i, tool: 'bash', category: 'command', group: 'bash', label: 'x', success: true })
    }
    const { running, done } = commandList(s)
    expect(running.map((c) => c.callId)).toEqual(['run'])
    expect(done).toHaveLength(50)
    expect(done[0].callId).toBe('c59'); expect(done[49].callId).toBe('c10')
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/derive.test.ts -t "historique des commandes"`
Expected: FAIL.

- [ ] **Step 3: Implement** `commandLog` dans `apply` (cas `tool`) et `commandList`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/derive.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/state.ts src/derive.ts test/derive.test.ts
git commit -m "feat(état): historique borné des commandes de chaque session" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Index des emplacements des commandes (spec 5.1)

**Files:**
- Create: `electron/commandIndex.ts`
- Modify: `shared/types.ts` (`LineRef`, `CommandRef`), `electron/watcher.ts` (`Tracked`, `poll`, `pollClaude`,
  `resend`, nouvelle méthode publique), `electron/vscodeChat.ts` (classement des commandes de terminal)
- Test: `test/commandIndex.test.ts` (nouveau), `test/sessions.test.ts` ou `test/core.test.ts` (intégration watcher),
  `test/vscodeChat.test.ts`

**Interfaces:**
- Consumes : `LineTailer.readLines`, `TailLine` (tâche 1).
- Produces (`shared/types.ts`, jamais envoyés au renderer) :
  - `export interface LineRef { file: string; offset: number; length: number }`
  - `export interface CommandRef { callId: string; source: 'copilot' | 'claude' | 'vscode'; agentId?: string; label?: string; since: number; endTs?: number; start?: LineRef; end?: LineRef; shellId?: string; shellOutput?: LineRef }`
- Produces (`electron/commandIndex.ts`) :
  - `export const COMMAND_INDEX_MAX = 2000`
  - `export class CommandIndex` : `constructor(source: CommandRef['source'], max = COMMAND_INDEX_MAX)` ;
    `start(callId: string, ref: LineRef, since: number, agentId?: string, label?: string): void` (`label` = libellé
    tronqué de l'événement, métadonnée) ;
    `end(callId: string, ref: LineRef, ts: number): void` (crée l'entrée si le début n'a pas été vu) ;
    `setShell(callId: string, shellId: string): void` ; `shellRead(shellId: string, ref: LineRef): void` (dernier
    résultat `read_*` de ce shell) ; `get(callId: string): CommandRef | undefined` (avec `shellOutput` résolu depuis le
    `shellId`) ; `running(): CommandRef[]` (débuts sans fin, par `since` croissant). Au-delà de `max` entrées, la plus
    ancienne sort.
  - `export function indexEvents(idx: CommandIndex, line: TailLine, file: string, events: readonly NeuralEvent[]): void`
    — pour chaque événement `tool` de catégorie `command` : `start` → `idx.start(callId, ref, ts, agentId, label)`, `end` →
    `idx.end(callId, ref, ts)` (`ref = { file, offset: line.offset, length: line.length }`).
  - `export function indexCopilotRaw(idx: CommandIndex, raw: unknown, ref: LineRef, readCalls: Map<string, string>): void`
    — `tool.execution_start` : `arguments.shellId` chaîne et `arguments.mode === 'async'` → `idx.setShell(toolCallId,
    shellId)` ; nom d'outil commençant par `read_` avec `arguments.shellId` → `readCalls.set(toolCallId, shellId)` ;
    `tool.execution_complete` d'un `toolCallId` présent dans `readCalls` → `idx.shellRead(shellId, ref)`.
- `SessionManager` :
  - `Tracked.commands: CommandIndex` (+ `readCalls: Map<string, string>` pour Copilot) ; recréés par `resend()` ;
    alimentés dans `poll` (Copilot CLI : après `normalize`, `indexEvents` puis `indexCopilotRaw` ; VS Code : après
    `vsc.parse`) et `pollClaude` (transcript principal et fichiers de sous-agents, chacun avec son propre `file`) en
    lisant par `readLines()`.
  - `commandRef(sessionId: string, callId: string): CommandRef | undefined` (public) ;
    `runningCommands(sessionId: string): CommandRef[]` (public).
- `electron/vscodeChat.ts` (*choix de conception* spec 5.1) : une invocation dont `toolSpecificData.commandLine.original`
  est une chaîne est classée par `classifyTool(<outil>, { command: original })`, donc même libellé tronqué et même
  détection compilation / tests que les deux autres sources.

- [ ] **Step 1: Write the failing tests**

```ts
// test/commandIndex.test.ts
const ref = (offset: number, length = 10): LineRef => ({ file: 'f', offset, length })
it('début puis fin, sous-agent, en cours', () => {
  const idx = new CommandIndex('claude')
  idx.start('c1', ref(0), 1000, 'ag1'); idx.start('c2', ref(20), 2000)
  idx.end('c1', ref(40), 5000)
  expect(idx.get('c1')).toEqual({ callId: 'c1', source: 'claude', agentId: 'ag1', since: 1000, endTs: 5000, start: ref(0), end: ref(40) })
  expect(idx.running().map((r) => r.callId)).toEqual(['c2'])
})
it('borne : la plus ancienne sort', () => {
  const idx = new CommandIndex('copilot', 3)
  for (let i = 0; i < 4; i++) idx.start('c' + i, ref(i * 10), i)
  expect(idx.get('c0')).toBeUndefined(); expect(idx.get('c3')).toBeDefined()
})
it('shell asynchrone Copilot : sortie = dernier read_powershell du même shellId', () => {
  const idx = new CommandIndex('copilot'); const reads = new Map<string, string>()
  indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'x', mode: 'async', shellId: 's1' } } }, ref(0), reads)
  idx.start('c1', ref(0), 1)
  indexCopilotRaw(idx, { type: 'tool.execution_start', data: { toolCallId: 'r1', toolName: 'read_powershell', arguments: { shellId: 's1', delay: 5 } } }, ref(30), reads)
  indexCopilotRaw(idx, { type: 'tool.execution_complete', data: { toolCallId: 'r1' } }, ref(60), reads)
  indexCopilotRaw(idx, { type: 'tool.execution_complete', data: { toolCallId: 'zz' } }, ref(90), reads)
  expect(idx.get('c1')).toMatchObject({ shellId: 's1', shellOutput: ref(60) })
})
it('indexEvents : seules les commandes, position de la ligne', () => {
  const idx = new CommandIndex('copilot')
  indexEvents(idx, { text: '…', offset: 120, length: 33 }, 'C:/s/events.jsonl', [
    { kind: 'tool', sessionId: 's', ts: 7, phase: 'start', callId: 'c1', tool: 'powershell', category: 'command', group: 'pnpm', label: 'pnpm test' },
    { kind: 'tool', sessionId: 's', ts: 7, phase: 'start', callId: 'v1', tool: 'view', category: 'read', group: 'view', label: 'a.ts' }
  ] as NeuralEvent[])
  expect(idx.get('c1')?.start).toEqual({ file: 'C:/s/events.jsonl', offset: 120, length: 33 })
  expect(idx.get('v1')).toBeUndefined()
})
```

Intégration (`test/sessions.test.ts`, dossier temporaire avec un `events.jsonl` Copilot de deux lignes
`tool.execution_start` / `tool.execution_complete` d'une commande `powershell`) :

```ts
it('le SessionManager note l’emplacement des deux lignes de la commande, refait au resend', async () => {
  // … démarrage du manager sur le dossier temporaire, un poll
  const r = mgr.commandRef(id, 'call-1')!
  expect(readFileSync(r.start!.file).subarray(r.start!.offset, r.start!.offset + r.start!.length).toString()).toContain('"tool.execution_start"')
  expect(readFileSync(r.end!.file).subarray(r.end!.offset, r.end!.offset + r.end!.length).toString()).toContain('"tool.execution_complete"')
  mgr.resend(); expect(mgr.commandRef(id, 'call-1')).toBeUndefined()
})
```

```ts
// test/vscodeChat.test.ts
it('commande de terminal VS Code : libellé tronqué de la ligne de commande et détection des tests', () => {
  // une invocation run_in_terminal avec toolSpecificData.commandLine.original = 'pnpm test --run'
  expect(toolStartOf(out)).toMatchObject({ category: 'command', label: 'pnpm test --run' })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/commandIndex.test.ts test/sessions.test.ts test/vscodeChat.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** l'index, son alimentation dans le watcher (`readLines`), `commandRef`, `runningCommands`,
le classement VS Code.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/commandIndex.test.ts test/sessions.test.ts test/vscodeChat.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/types.ts electron/commandIndex.ts electron/watcher.ts electron/vscodeChat.ts test/commandIndex.test.ts test/sessions.test.ts test/vscodeChat.test.ts
git commit -m "feat(sources): emplacement des lignes de chaque commande, sans contenu" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Lecture à la demande et mise en forme (spec 5.2)

**Files:**
- Create: `electron/commandDetail.ts`, `shared/command-text.ts`
- Modify: `shared/types.ts` (`CommandView`, `CommandDetail`), `electron/watcher.ts` (`SessionManager.commandDetail`)
- Test: `test/commandDetail.test.ts` (nouveau)

**Interfaces:**
- Consumes : `CommandRef`, `LineRef`, `SessionManager.commandRef` (tâche 4).
- Produces (`shared/types.ts`, envoyés à l'affichage) :
  - `export type CommandUnavailable = 'désactivé' | 'introuvable' | 'trop volumineux' | 'format inconnu'`
  - `export interface CommandView { command: string; commandHidden: number; cwd: string; since: number; durationMs: number; state: 'running' | 'ok' | 'failed' | 'interrupted'; exitCode?: number; agentId?: string; lines: string[]; hiddenBefore: number }`
  - `export type CommandDetail = CommandView | { unavailable: CommandUnavailable }`
- Produces (`shared/command-text.ts`, textes communs à la TUI et au dashboard) :
  - `export function unavailableText(r: CommandUnavailable): string` — `'désactivé'` → `désactivée dans la
    configuration`, `'introuvable'` → `introuvable dans le transcript`, `'trop volumineux'` → `trop volumineuse pour
    être affichée`, `'format inconnu'` → `format inconnu` ; la vue affiche `sortie indisponible : <texte>`.
  - `export function isCommandDetail(v: unknown): v is CommandDetail` — validation de forme (côté renderer).
- Produces (`electron/commandDetail.ts`) :
  - `export const LINE_CAP = 8 * 1024 * 1024`, `export const FALLBACK_WINDOW = 64 * 1024 * 1024`,
    `export const LINE_CUT = 1000`, `export const COMMAND_MAX_LINES = 200`
  - `export async function readLineAt(ref: LineRef): Promise<string | 'trop volumineux' | null>` — lecture positionnelle
    (`fs.open` + `read`) ; `length > LINE_CAP` → `'trop volumineux'` ; erreur → `null`.
  - `export async function findLineBackward(file: string, needle: string, accept: (obj: unknown) => boolean, window = FALLBACK_WINDOW): Promise<unknown | null>`
    — parcourt le fichier à rebours par blocs sur au plus `window` octets, garde la dernière ligne qui contient
    `needle`, se lit en JSON et vérifie `accept` ; lignes de plus de `LINE_CAP` ignorées.
  - `export function cleanText(s: string): string` — `\r\n`/`\r` → `\n` ; séquences CSI (`\x1b[…`), OSC (`\x1b]…` jusqu'à
    BEL ou `\x1b\\`) et autres `\x1b…` retirées ; tabulation → 4 espaces ; tout autre caractère de contrôle C0/C1 (sauf
    `\n`) retiré.
  - `export function lastLines(text: string, n: number, cut = LINE_CUT): { lines: string[]; hiddenBefore: number }` —
    les `n` dernières lignes (une dernière ligne vide due au `\n` final est ignorée), chacune coupée à `cut` caractères
    avec `…`.
  - `export function extract(source: CommandRef['source'], callId: string, startObj: unknown, endObj: unknown, shellObj?: unknown): { command?: string; output?: string; exitCode?: number; failed?: boolean; interrupted?: boolean }`
    — champs exacts de la spec 5.2 (Copilot : `data.arguments.command`, `data.result.detailedContent` sinon
    `data.result.content`, `data.success`, `data.shellExecution.exitCode` ; shell asynchrone : sortie du `shellObj` ;
    Claude : `input.command` du bloc `tool_use` d'`id === callId`, `toolUseResult.stdout`/`stderr`/`interrupted` quand
    `toolUseResult` est un objet, sinon le `content` du bloc `tool_result` de `tool_use_id === callId` (texte, ou blocs
    `text` d'une liste, une image → `[image]`), `is_error` ; VS Code : objet de profondeur ≤ 12 dont
    `toolCallId === callId`, puis `toolSpecificData.commandLine.original`, `toolSpecificData.terminalCommandOutput.text`,
    `toolSpecificData.terminalCommandState.exitCode`, sinon textes de `resultDetails.output`). Stdout puis stderr
    séparés par une ligne vide quand les deux existent. Aucun autre champ n'est lu.
  - `export async function readCommandDetail(ref: CommandRef, ctx: { cwd: string; now: number; maxLines: number; enabled: boolean }): Promise<CommandDetail>`
    — `enabled` faux → `{ unavailable: 'désactivé' }` **sans aucune lecture** ; lit `start` (et `end`, `shellOutput`
    s'ils existent) ; une ligne qui ne contient pas `"<callId>"` ou ne se lit pas en JSON → `findLineBackward` avec le
    même identifiant ; `'trop volumineux'` propagé ; sans texte de commande → `'introuvable'` ; objet JSON de forme
    inconnue (aucun champ attendu) → `'format inconnu'`. `state` : pas de fin → `'running'` (`lines: []`) ;
    `interrupted` → `'interrupted'` ; `failed` ou `exitCode ≠ 0` → `'failed'` ; sinon `'ok'`. `durationMs = (endTs ?? now) - since`.
    Texte de commande : `cleanText` puis au plus `COMMAND_MAX_LINES` premières lignes (`commandHidden` = reste) ;
    sortie : `cleanText` puis `lastLines(…, maxLines)`. Aucune journalisation du contenu ; une erreur est journalisée par
    son seul `code`.
- `SessionManager.commandDetail(sessionId: string, callId: string, opts: { maxLines: number; enabled: boolean }): Promise<CommandDetail>`
  — `commandRef` absent → `{ unavailable: 'introuvable' }` ; sinon `readCommandDetail(ref, { cwd: info.cwd, now: Date.now(), … })`.

- [ ] **Step 1: Write the failing tests** (fichiers dans un dossier temporaire ; lignes écrites à la main, positions
calculées avec `Buffer.byteLength`)

```ts
// test/commandDetail.test.ts
it('cleanText : CSI, OSC 52, effacement d’écran, contrôles, CRLF, tabulation', () => {
  expect(cleanText('a\x1b[31mrouge\x1b[0m\r\nb\tc\x1b]52;c;ZXZpbA==\x07d\x1b[2Je\x00\x07f\u009b')).toBe('arouge\nb    cdef')
})
it('lastLines : les N dernières, lignes masquées, coupe à 1000 caractères', () => {
  const text = Array.from({ length: 100_000 }, (_, i) => 'l' + i).join('\n') + '\n'
  expect(lastLines(text, 3)).toEqual({ lines: ['l99997', 'l99998', 'l99999'], hiddenBefore: 99_997 })
  expect(lastLines('x'.repeat(1500), 5).lines[0]).toHaveLength(1000)
})
it('Claude : commande, stdout puis stderr, code d’échec', async () => {
  const start = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] } }
  const end = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'ignored' }] }, toolUseResult: { stdout: 'ok 1\nok 2', stderr: 'FAIL x', interrupted: false } }
  const ref = writeLines(dir, 'claude', 't1', start, end) // CommandRef avec start/end/endTs
  expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'pnpm test', state: 'failed', lines: ['ok 1', 'ok 2', '', 'FAIL x'], hiddenBefore: 0 })
})
it('Copilot : detailedContent, sinon content ; succès', async () => {
  const ref = writeLines(dir, 'copilot', 'c1',
    { type: 'tool.execution_start', data: { toolCallId: 'c1', toolName: 'powershell', arguments: { command: 'dotnet build' } } },
    { type: 'tool.execution_complete', data: { toolCallId: 'c1', success: true, result: { content: 'court', detailedContent: 'Build succeeded.\n0 Warning(s)' } } })
  expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'dotnet build', state: 'ok', lines: ['Build succeeded.', '0 Warning(s)'] })
})
it('VS Code : invocation retrouvée par son toolCallId, sortie et code de sortie', async () => {
  const inv = { toolCallId: 'v1', isComplete: true, toolSpecificData: { commandLine: { original: 'npm run x' }, terminalCommandOutput: { text: 'boom' }, terminalCommandState: { exitCode: 2 } } }
  const line = { kind: 2, v: [{ response: [{ kind: 'toolInvocationSerialized', ...inv }] }] }
  const ref = writeLines(dir, 'vscode', 'v1', line, line)
  expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'npm run x', state: 'failed', exitCode: 2, lines: ['boom'] })
})
it('en cours : texte complet, aucune sortie', async () => {
  const ref = { ...writeLines(dir, 'claude', 't1', START_T1, null), end: undefined, endTs: undefined }
  expect(await readCommandDetail(ref, { ...CTX, now: ref.since + 5000 })).toMatchObject({ state: 'running', lines: [], durationMs: 5000 })
})
it('position périmée (fichier réécrit) : recherche de secours, jamais un autre appel', async () => {
  const ref = writeLines(dir, 'claude', 't1', START_T1, END_T1)
  writeFileSync(ref.start!.file, [JSON.stringify(START_T9), JSON.stringify(START_T1), JSON.stringify(END_T1)].join('\n') + '\n')
  expect(await readCommandDetail(ref, CTX)).toMatchObject({ command: 'pnpm test' })
  writeFileSync(ref.start!.file, JSON.stringify(START_T9) + '\n')
  expect(await readCommandDetail(ref, CTX)).toEqual({ unavailable: 'introuvable' })
})
it('ligne trop grande, désactivé sans lecture, format inconnu', async () => {
  const big = { ...writeLines(dir, 'claude', 't1', START_T1, END_T1) }; big.end = { ...big.end!, length: LINE_CAP + 1 }
  expect(await readCommandDetail(big, CTX)).toEqual({ unavailable: 'trop volumineux' })
  const spy = vi.spyOn(fsp, 'open')
  expect(await readCommandDetail(big, { ...CTX, enabled: false })).toEqual({ unavailable: 'désactivé' })
  expect(spy).not.toHaveBeenCalled(); spy.mockRestore()
  const odd = writeLines(dir, 'claude', 't1', { t1: 'x' }, { t1: 'y' })
  expect(await readCommandDetail(odd, CTX)).toEqual({ unavailable: 'format inconnu' })
})
```

(`writeLines`, `START_T1`, `END_T1`, `START_T9`, `CTX = { cwd: '/w', now: …, maxLines: 200, enabled: true }` : aides
locales au fichier de test.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/commandDetail.test.ts`
Expected: FAIL (module absent).

- [ ] **Step 3: Implement** `electron/commandDetail.ts` et `SessionManager.commandDetail`. Mesurer à la main la durée
de `JSON.parse` d'une ligne de 8 Mio (script jetable, non commité) et noter le résultat dans le rapport ; au-delà de
50 ms, le signaler (spec §7) sans changer l'architecture.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/commandDetail.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/types.ts shared/command-text.ts electron/commandDetail.ts electron/watcher.ts test/commandDetail.test.ts
git commit -m "feat(commandes): lecture à la demande du texte complet et de la sortie, nettoyés et bornés" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Vue des commandes dans la TUI (spec 5.3)

**Files:**
- Create: `tui/ui/command-lines.ts`
- Modify: `tui/feed.ts` (`Source`, `Feed`), `tui/nav.ts`, `tui/keys.ts`, `tui/ui/app.tsx`, `README.md` (touches, vue)
- Test: `test/tui/command-lines.test.ts` (nouveau), `test/tui/nav.test.ts`, `test/tui/keys.test.ts`,
  `test/tui/app.test.tsx`, `test/tui/feed.test.ts`

**Interfaces:**
- Consumes : `commandList`, `CommandRec` (tâche 3) ; `SessionManager.commandDetail`, `CommandDetail` (tâche 5) ;
  `Settings.commands` (tâche 2).
- Produces :
  - `Source.commandDetail?(sessionId: string, callId: string, opts: { maxLines: number; enabled: boolean }): Promise<CommandDetail>` ;
    `Feed.commandDetail(sessionId: string, callId: string): Promise<CommandDetail>` — options depuis les réglages
    effectifs ; source sans la méthode (démo) → `{ unavailable: 'introuvable' }`. `FeedLike` gagne `commandDetail`.
  - `tui/ui/command-lines.ts` :
    - `export function commandListLines(list: { running: CommandRec[]; done: CommandRec[] }, agents: (id: string) => string | undefined, cursor: number, now: number, width: number, canStop: boolean): Line[]`
      — en-tête `COMMANDES  [↑↓] choisir  [Entrée] voir  [s] arrêter  [Échap] fermer` (`[s] arrêter` seulement
      si `canStop`), puis `EN COURS` et `TERMINÉES` ; ligne :
      `(sélection ? ' ▸ ' : '   ') + icône (❯ en cours, ✓ réussie, ✗ échec) + ' ' + libellé + durée + nom du sous-agent`,
      ligne sélectionnée sur `SELECTED_BG`, chaque ligne coupée à `width`.
    - `export function commandViewLines(detail: CommandDetail, agentName: string | undefined, now: number, width: number): Line[]`
      — en-tête : texte complet de la commande replié sur la largeur (`commandHidden` → `… n lignes de commande
      masquées`), `dossier <cwd>`, `début <hh:mm:ss> · durée <fmtDur> · <état>` (`en cours`, `terminée (code 0)`,
      `échec (code n)`, `interrompue`), `sous-agent <nom>` si présent ; ligne vide ; `… <n> lignes masquées au début`
      si `hiddenBefore` ; puis la sortie ; `running` → `sortie disponible à la fin de la commande` ; indisponible →
      `sortie indisponible : ${unavailableText(r)}` (tâche 5). Aucune ligne plus large
      que `width` (lignes de sortie coupées à `width` avec `…`, jamais repliées).
  - `tui/nav.ts` : `overlay` accepte `'commands'` et `'command'` ; `NavState.cmdCursor: number`,
    `NavState.cmdId: string | null` ; actions `{ type: 'commands' }` (ouvre la liste, seulement depuis le détail),
    `{ type: 'cmd-move'; dir: 1 | -1 }` (borné par le nombre de lignes passé en contexte), `{ type: 'cmd-open'; callId: string }`
    (→ `'command'`), `back` : `'command'` → `'commands'`, `'commands'` → `'none'`.
  - `tui/keys.ts` : `x` → `{ type: 'commands' }` ; dans les surcouches `commands`/`command`, `↑↓`/`k j` déplacent (ou font
    défiler la vue : `↑↓`, `PgUp`/`PgDn`, `Début`), `Entrée` ouvre, `Échap` ferme ; `s` est réservé à la tâche 11.
    `KEY_HELP` gagne `['x', 'commandes de la session (texte complet et sortie)']` ; pied du détail : `['x', 'commandes']`
    (retiré avant `c` quand la largeur manque).
  - `tui/ui/app.tsx` : la vue tient le `CommandDetail` dans un état local du composant (`useState`), demandé à
    l'ouverture, **oublié à la fermeture** (remis à `null`) ; une seule relecture si la commande ouverte passe de « en
    cours » à « terminée » pendant que la vue est ouverte ; `relevé…` affiché pendant la lecture. Le contenu ne va
    jamais dans le `Feed`, le modèle de vue ni le journal.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/command-lines.test.ts
it('liste : en cours puis terminées, sélection, sous-agent, largeur', () => {
  const list = { running: [{ callId: 'c2', label: 'pnpm build', since: NOW - 65_000, end: null, success: null, agentId: 'ag1' }], done: [{ callId: 'c1', label: 'pnpm test', since: NOW - 300_000, end: NOW - 120_000, success: false }] }
  const lines = commandListLines(list, (id) => (id === 'ag1' ? 'explore' : undefined), 0, NOW, 100, true)
  const t = lines.map((l) => l.map((s) => s.text).join(''))
  expect(t[0]).toContain('[s] arrêter')
  expect(t.indexOf('EN COURS')).toBeLessThan(t.indexOf('TERMINÉES'))
  expect(t.find((l) => l.includes('pnpm build'))).toMatch(/^ ▸ ❯ pnpm build.*1m 05s.*explore/)
  expect(t.find((l) => l.includes('pnpm test'))).toMatch(/✗ pnpm test.*3m 00s/)
  expect(commandListLines(list, () => undefined, 0, NOW, 100, false)[0].map((s) => s.text).join('')).not.toContain('[s]')
  for (const w of [40, 80]) for (const l of commandListLines(list, () => undefined, 1, NOW, w, true)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
})
it('vue : en-tête, lignes masquées, sortie coupée à la largeur, états', () => {
  const d: CommandDetail = { command: 'pnpm test --run ' + 'x'.repeat(150), commandHidden: 0, cwd: 'C:/w', since: NOW - 90_000, durationMs: 90_000, state: 'failed', exitCode: 1, lines: ['FAIL a', 'y'.repeat(300)], hiddenBefore: 1234 }
  const t = commandViewLines(d, 'explore', NOW, 80).map((l) => l.map((s) => s.text).join(''))
  expect(t.join('\n')).toContain('x'.repeat(10)); expect(t.some((l) => l.includes('dossier C:/w'))).toBe(true)
  expect(t.some((l) => /durée 1m 30s · échec \(code 1\)/.test(l))).toBe(true)
  expect(t).toContain('… 1234 lignes masquées au début')
  for (const l of commandViewLines(d, undefined, NOW, 80)) expect(lineWidth(l)).toBeLessThanOrEqual(80)
  expect(commandViewLines({ ...d, state: 'running', lines: [], hiddenBefore: 0 }, undefined, NOW, 80).map((l) => l.map((s) => s.text).join(''))).toContain('sortie disponible à la fin de la commande')
  expect(commandViewLines({ unavailable: 'désactivé' }, undefined, NOW, 80).map((l) => l.map((s) => s.text).join(''))).toContain('sortie indisponible : désactivée dans la configuration')
})

// test/tui/app.test.tsx — fakeFeed gagne commandDetail: vi.fn(async () => DETAIL) ; snapshot avec une session et une commande
it('x ouvre la liste, Entrée la vue (lecture), Échap oublie le contenu', async () => {
  const feed = fakeFeed(withCommand())
  const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
  stdin.write('\r'); await tick() // détail de la session
  stdin.write('x'); await tick(); expect(lastFrame()).toContain('COMMANDES')
  stdin.write('\r'); await tick(); await tick()
  expect(feed.commandDetail).toHaveBeenCalledWith('s1', 'c1'); expect(lastFrame()).toContain('FAIL a')
  stdin.write('\u001B'); await tick(); expect(lastFrame()).not.toContain('FAIL a'); expect(lastFrame()).toContain('COMMANDES')
  stdin.write('\r'); await tick(); await tick(); expect(feed.commandDetail).toHaveBeenCalledTimes(2) // relu à chaque ouverture
})

// test/tui/feed.test.ts
it('commandDetail passe les réglages effectifs à la source', async () => {
  const { feed, live } = setup({ settings: sanitizeSettings({ commands: { maxLines: 40, details: false } }) })
  live.commandDetail = vi.fn(async () => ({ unavailable: 'désactivé' as const }))
  await feed.commandDetail('s1', 'c1')
  expect(live.commandDetail).toHaveBeenCalledWith('s1', 'c1', { maxLines: 40, enabled: false })
})
```

Ajouter aussi les cas `x` dans `keys.test.ts` et la navigation `commands` → `command` → `commands` → `none` dans
`nav.test.ts`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement** ; README (section TUI) : touche `x`, ce que montre la vue, lecture à la demande seulement,
réglages `commands`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui/feed.ts tui/nav.ts tui/keys.ts tui/ui/app.tsx tui/ui/command-lines.ts test/tui/command-lines.test.ts test/tui/nav.test.ts test/tui/keys.test.ts test/tui/app.test.tsx test/tui/feed.test.ts README.md
git commit -m "feat(tui): liste des commandes et vue du texte complet et de la sortie (touche x)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Vue d'une commande dans le dashboard (spec 5.4)

**Files:**
- Create: `src/hud/command-panel.ts`
- Modify: `shared/types.ts` (`NeuralApi.commandDetail`), `electron/preload.ts`, `electron/main.ts`, `src/hud/hud.ts`
  (`runningList`, commandes terminées), `src/main.ts` (écouteur), `src/style.css`
- Test: `test/command-panel.test.ts` (nouveau, environnement `jsdom` ou `happy-dom` déjà utilisé par les tests DOM du
  dépôt ; à défaut, un document minimal construit à la main)

**Interfaces:**
- Consumes : `SessionManager.commandDetail`, `CommandDetail` (tâche 5) ; `commandList` (tâche 3) ; réglages du
  renderer (`commands.details`, `commands.maxLines`).
- Produces :
  - `NeuralApi.commandDetail(sessionId: string, callId: string): Promise<unknown>` (canal `neural:command-detail`,
    `invoke`). Le principal valide que `sessionId` et `callId` sont des chaînes de 1 à 200 caractères, lit les options
    dans ses réglages (`config.json` via `readConfig`, pas depuis le renderer) et renvoie
    `manager.commandDetail(sessionId, callId, opts)`. Le renderer valide la forme reçue (`isCommandDetail`) avant
    affichage.
  - `src/hud/hud.ts` : chaque ligne d'EN EXÉCUTION de kind `command` et chaque ligne d'une nouvelle liste « COMMANDES
    TERMINÉES » (les 10 dernières de `commandList`) porte `data-cmd="<callId échappé>"` et `data-session` ; classe
    `cmd-link` (curseur main).
  - `export function renderCommandPanel(host: HTMLElement, detail: CommandDetail, meta: { label: string; agentName?: string; now: number }): void`
    (`src/hud/command-panel.ts`) — remplace le contenu de `host` par des éléments créés avec `document.createElement`
    et remplis par `textContent` **uniquement** : titre « Commande », commande complète (`<pre>`), dossier, début,
    durée, état, sous-agent, « … n lignes masquées au début », sortie (`<pre>` à défilement, hauteur bornée) ou message
    d'indisponibilité (mêmes textes que la TUI) ; bouton « Fermer ».
  - `export function closeCommandPanel(host: HTMLElement): void` — retire tout le contenu du DOM.
  - `src/main.ts` : clic délégué sur `[data-cmd]` → panneau ouvert avec « relevé… », puis `api.commandDetail(…)` ;
    `Échap` et « Fermer » appellent `closeCommandPanel`. Aucun `console.*` avec le contenu.

- [ ] **Step 1: Write the failing tests**

```ts
// test/command-panel.test.ts
it('le contenu est inséré comme texte, jamais comme HTML', () => {
  const host = document.createElement('div')
  renderCommandPanel(host, { command: '<img src=x onerror=alert(1)>', commandHidden: 0, cwd: 'C:/w', since: 0, durationMs: 5000, state: 'ok', lines: ['<b>gras</b>', 'fin'], hiddenBefore: 3 }, { label: 'x', now: 5000 })
  expect(host.querySelector('img')).toBeNull(); expect(host.querySelector('b')).toBeNull()
  expect(host.textContent).toContain('<img src=x onerror=alert(1)>')
  expect(host.textContent).toContain('… 3 lignes masquées au début')
  closeCommandPanel(host); expect(host.childNodes.length).toBe(0)
})
it('indisponible : message', () => {
  const host = document.createElement('div')
  renderCommandPanel(host, { unavailable: 'trop volumineux' }, { label: 'x', now: 0 })
  expect(host.textContent).toContain('sortie indisponible : trop volumineuse pour être affichée')
})
```

Et dans le test du hud existant (ou un nouveau test de `runningList`) : une commande en cours rend
`data-cmd="c&quot;1"` pour un `callId` `c"1`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/command-panel.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** le panneau, l'IPC (principal, preload, `NeuralApi`), les lignes cliquables du hud,
l'écouteur, le style.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/command-panel.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add shared/types.ts electron/preload.ts electron/main.ts src/hud/hud.ts src/hud/command-panel.ts src/main.ts src/style.css test/command-panel.test.ts
git commit -m "feat(dashboard): panneau Commande avec le texte complet et la sortie, lus à la demande" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Relevé des processus et agent vérifié (spec 5.5)

**Files:**
- Create: `electron/processes.ts`, `electron/agentPid.ts`
- Test: `test/processes.test.ts` (nouveau)

**Interfaces:**
- Produces (`electron/processes.ts`) :
  - `export interface Proc { pid: number; ppid: number; name: string; cmd: string; created: number }` (`created` en ms
    epoch).
  - `export type ExecFn = (file: string, args: string[], opts: { timeout: number; maxBuffer: number }) => Promise<string>`
  - `export const PS_TIMEOUT_MS = 10_000`, `export const PS_MAX_BUFFER = 16 * 1024 * 1024`
  - `export async function listProcesses(deps: { platform?: NodeJS.Platform; exec: ExecFn }): Promise<Proc[]>` —
    Windows : `exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_PS_SCRIPT], …)` où
    `WIN_PS_SCRIPT` sélectionne `ProcessId`, `ParentProcessId`, `Name`, `CommandLine` et
    `@{n='Created';e={[DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds()}}` de `Get-CimInstance
    Win32_Process` puis `ConvertTo-Json -Compress` ; ailleurs : `exec('ps', ['-A', '-ww', '-o', 'pid=,ppid=,lstart=,command='], …)`.
    Erreur ou sortie illisible → `[]`.
  - `export function parseWin32(json: string): Proc[]` — objet seul ou tableau ; `CommandLine` nul → `''` ; entrées sans
    `ProcessId` entier ignorées.
  - `export function parsePs(text: string): Proc[]` — `pid ppid <lstart sur 5 champs> command…` ; `created =
    Date.parse(lstart)` ; `name` = nom de base du premier mot de la commande.
  - `export function childrenOf(procs: readonly Proc[], pid: number): Proc[]` — enfants dont `ppid === pid` **et**
    `created >= parent.created - 1000` (lien retenu seulement si l'enfant est plus récent que le parent).
  - `export function descendants(procs: readonly Proc[], pid: number): Proc[]` — parcours en largeur, racine exclue,
    ordre : niveau par niveau.
  - `export function ancestors(procs: readonly Proc[], pid: number): Proc[]` — même règle d'âge, s'arrête sur un cycle.
  - `export function protectedPids(procs: readonly Proc[], self: number): Set<number>` — `0`, `1`, `4`, `self`, ses
    ancêtres et ses descendants.
- Produces (`electron/agentPid.ts`) :
  - `export interface AgentClaim { pid: number; exact?: number; notAfter?: number; domain?: string }`
  - `export function filetimeToMs(s: unknown): number | null` — chaîne de chiffres de FILETIME (centaines de ns depuis
    1601) → ms epoch (`Math.floor(Number(BigInt(s) / 10000n)) - 11644473600000`) ; autre → `null`.
  - `export async function claudeAgentClaims(claudeDir: string, uuid: string, platform = process.platform): Promise<AgentClaim[]>`
    — fichiers `<claudeDir>/sessions/*.json` **seulement** (jamais un autre suffixe : les `.key` ne sont jamais
    ouverts) ; champs lus : `pid`, `sessionId`, `startedAt`, `procStart`, `pidDomain` ; garde ceux dont
    `sessionId === uuid` ; `exact = filetimeToMs(procStart)` sous Windows, `notAfter = startedAt`, `domain = pidDomain`.
  - `export async function copilotAgentClaims(sessionDir: string): Promise<AgentClaim[]>` — noms `inuse.<pid>.lock` du
    dossier ; `notAfter` = date de modification du verrou.
  - `export const AGENT_NAME = /^(node|bun|claude|copilot[\w-]*)(\.exe)?$/i`
  - `export function verifyAgent(procs: readonly Proc[], claim: AgentClaim, local: string): { ok: true; proc: Proc } | { ok: false }`
    — `local` = `` `${process.platform}:${os.hostname()}` `` (fourni par l'appelant) ; refus si : processus absent ;
    nom hors `AGENT_NAME` ; `domain` présent et différent de `local` ; `exact` présent et `|created - exact| > 2000` ;
    sinon `notAfter` présent et `created > notAfter + 2000` ou `notAfter - created > 7 jours`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/processes.test.ts
const P = (pid: number, ppid: number, created: number, name = 'x.exe', cmd = name): Proc => ({ pid, ppid, name, cmd, created })
it('parseWin32 et parsePs', () => {
  expect(parseWin32('{"ProcessId":5,"ParentProcessId":1,"Name":"a.exe","CommandLine":null,"Created":1000}')).toEqual([P(5, 1, 1000, 'a.exe', '')])
  expect(parseWin32('pas du json')).toEqual([])
  const ps = parsePs('  412     1 Wed Dec  3 04:29:50 2026 /usr/bin/node /x/vitest.mjs run\n')
  expect(ps[0]).toMatchObject({ pid: 412, ppid: 1, name: 'node', cmd: '/usr/bin/node /x/vitest.mjs run' })
  expect(ps[0].created).toBe(Date.parse('Wed Dec 3 04:29:50 2026'))
})
it('arbre : un parent plus jeune que l’enfant n’est pas un parent (PID réutilisé)', () => {
  const procs = [P(10, 1, 1000), P(11, 10, 2000), P(12, 11, 3000), P(13, 10, 500)]
  expect(descendants(procs, 10).map((p) => p.pid)).toEqual([11, 12])
  expect(ancestors(procs, 12).map((p) => p.pid)).toEqual([11, 10])
})
it('protectedPids : neural-grid, ses ancêtres (TUI lancée depuis l’agent) et ses enfants', () => {
  const procs = [P(100, 1, 0, 'claude.exe'), P(200, 100, 10, 'bash.exe'), P(300, 200, 20, 'node.exe'), P(400, 300, 30, 'copilot.exe'), P(500, 100, 40)]
  expect([...protectedPids(procs, 300)].sort((a, b) => a - b)).toEqual([0, 1, 4, 100, 200, 300, 400])
})
it('listProcesses : commande exécutée, délai et taille bornés ; échec → []', async () => {
  const exec = vi.fn(async () => '[]')
  await listProcesses({ platform: 'win32', exec })
  expect(exec).toHaveBeenCalledWith('powershell.exe', expect.arrayContaining(['-NoProfile', '-NonInteractive']), { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 })
  expect(await listProcesses({ platform: 'linux', exec: async () => { throw new Error('x') } })).toEqual([])
})
it('filetimeToMs et claims Claude : seulement les .json, jamais les .key', async () => {
  expect(filetimeToMs('134407233239263341')).toBe(1796249723926)
  writeFileSync(join(dir, 'sessions', '121724.json'), JSON.stringify({ pid: 121724, sessionId: 'u1', startedAt: 1796249726784, procStart: '134407233239263341', pidDomain: 'win32:h' }))
  writeFileSync(join(dir, 'sessions', '121724.key'), 'secret')
  const spy = vi.spyOn(fsp, 'readFile')
  expect(await claudeAgentClaims(dir, 'u1', 'win32')).toEqual([{ pid: 121724, exact: 1796249723926, notAfter: 1796249726784, domain: 'win32:h' }])
  expect(spy.mock.calls.some((c) => String(c[0]).endsWith('.key'))).toBe(false)
})
it('verifyAgent : heure exacte, domaine, nom', () => {
  const procs = [P(121724, 9, 1796249723926, 'claude.exe')]
  expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926, domain: 'win32:h' }, 'win32:h')).toMatchObject({ ok: true })
  expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926 + 5000 }, 'win32:h').ok).toBe(false)
  expect(verifyAgent(procs, { pid: 121724, exact: 1796249723926, domain: 'linux:wsl' }, 'win32:h').ok).toBe(false)
  expect(verifyAgent([P(121724, 9, 1796249723926, 'notepad.exe')], { pid: 121724, exact: 1796249723926 }, 'win32:h').ok).toBe(false)
  expect(verifyAgent(procs, { pid: 999 }, 'win32:h').ok).toBe(false)
})
it('copilotAgentClaims : PID du nom du verrou, date du verrou', async () => {
  writeFileSync(join(dir, 'inuse.87900.lock'), '87900\n'); writeFileSync(join(dir, 'inuse.87900.hold'), '')
  const [c] = await copilotAgentClaims(dir)
  expect(c.pid).toBe(87900); expect(typeof c.notAfter).toBe('number')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/processes.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** les deux modules (aucun relevé réel dans les tests ; `ExecFn` par défaut = `execFile`
promisifié, utilisé seulement en production).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/processes.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/processes.ts electron/agentPid.ts test/processes.test.ts
git commit -m "feat(processus): relevé à la demande, arbre par âge, exclusions et agent vérifié" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Correspondance d'une commande avec ses processus (spec 5.6)

**Files:**
- Create: `electron/procMatch.ts`
- Test: `test/procMatch.test.ts` (nouveau)

**Interfaces:**
- Consumes : `Proc`, `descendants`, `childrenOf`, `protectedPids` (tâche 8).
- Produces :
  - `export function significantWords(text: string): Set<string>` — découpe sur blancs, guillemets et opérateurs
    (`"'\`|&;<>()`) ; chaque mot : nom de base (après le dernier `/` ou `\`), extension `.exe .cmd .bat .ps1 .sh`
    retirée, minuscules ; gardé s'il a au moins 3 caractères et n'est pas dans `IGNORED = {'bash', 'sh', 'cmd', 'pwsh',
    'powershell', 'noprofile', 'command', 'nologo', 'noninteractive'}` (tirets initiaux retirés avant la comparaison).
  - `export interface Candidate { proc: Proc; descendants: number; score: number; shell?: boolean }`
  - `export interface MatchResult { candidates: Candidate[]; preselect: boolean }`
  - `export function matchCommand(procs: readonly Proc[], agentPid: number, since: number, command: string, self: number): MatchResult`
    — pool = descendants de l'agent créés à `since - 2000` ou après, hors `protectedPids(procs, self)` ; score = taille
    de l'intersection des mots ; pour chaque processus de score > 0, on remonte tant que le parent est dans le pool :
    la racine représente le groupe (score = max du groupe) ; `descendants` = nombre de descendants de la racine ; tri
    par score décroissant puis `|created - since|` croissant ; `preselect` vrai si un seul candidat, ou si le premier
    a au moins 2 points de plus que le second. Aucun candidat → enfants directs de l'agent dont le nom est un shell
    (`/^(pwsh|powershell|bash|sh|zsh|cmd)(\.exe)?$/i`), hors exclusions, `shell: true`, score 0, `preselect: false`.
  - `export function allDescendants(procs: readonly Proc[], agentPid: number, self: number): Candidate[]` — recours
    « voir tous les processus de l'agent » : chaque descendant hors exclusions, score 0.

- [ ] **Step 1: Write the failing tests**

```ts
// test/procMatch.test.ts
const P = (pid: number, ppid: number, created: number, name: string, cmd: string): Proc => ({ pid, ppid, name, cmd, created })
const AGENT = P(100, 1, 0, 'claude.exe', 'claude')
it('mots significatifs', () => {
  expect([...significantWords('cd "C:\\w\\app" && pnpm exec vitest.cmd run -t x | tee out.log')].sort()).toEqual(['app', 'exec', 'out.log', 'pnpm', 'run', 'tee', 'vitest'])
})
it('racine du sous-arbre correspondant, présélection quand elle se détache', () => {
  const procs = [AGENT, P(150, 100, 500, 'pwsh.exe', 'pwsh -NoProfile'), P(200, 100, 10_000, 'bash.exe', 'bash -c "pnpm exec vitest run"'),
    P(201, 200, 10_100, 'node.exe', 'node C:/w/node_modules/vitest/vitest.mjs run'), P(202, 201, 10_200, 'node.exe', 'node worker.js')]
  const r = matchCommand(procs, 100, 9_000, 'pnpm exec vitest run', 999)
  expect(r.candidates.map((c) => [c.proc.pid, c.descendants])).toEqual([[200, 2]])
  expect(r.preselect).toBe(true)
})
it('processus créé avant le début de l’appel : jamais candidat ; repli sur le shell de l’agent', () => {
  const procs = [AGENT, P(150, 100, 500, 'pwsh.exe', 'pwsh -NoProfile'), P(160, 150, 600, 'node.exe', 'node vitest run')]
  const r = matchCommand(procs, 100, 9_000, 'pnpm exec vitest run', 999)
  expect(r.candidates.map((c) => [c.proc.pid, c.shell])).toEqual([[150, true]]); expect(r.preselect).toBe(false)
})
it('deux candidats proches : aucun présélectionné ; neural-grid exclu', () => {
  const procs = [AGENT, P(200, 100, 10_000, 'node.exe', 'node a.js build'), P(300, 100, 10_050, 'node.exe', 'node b.js build'), P(400, 100, 10_060, 'node.exe', 'node tui build')]
  const r = matchCommand(procs, 100, 9_000, 'node x.js build', 400)
  expect(r.candidates.map((c) => c.proc.pid)).toEqual([200, 300]); expect(r.preselect).toBe(false)
})
it('recours : tous les descendants hors exclusions', () => {
  const procs = [AGENT, P(200, 100, 10, 'a.exe', 'a'), P(300, 200, 20, 'b.exe', 'b')]
  expect(allDescendants(procs, 100, 300).map((c) => c.proc.pid)).toEqual([200])
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/procMatch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** `electron/procMatch.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/procMatch.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/procMatch.ts test/procMatch.test.ts
git commit -m "feat(processus): correspondance d'une commande avec ses processus, candidats classés" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Jetons, revérification, arrêt et orchestration (spec 5.6, 5.7)

**Files:**
- Create: `electron/procStop.ts`, `electron/processControl.ts`
- Modify: `electron/watcher.ts` (`SessionManager.agentSession`), `tui/feed.ts` (`Feed.processCandidates`,
  `Feed.stopProcesses`, `Source`), `electron/main.ts` + `electron/preload.ts` + `shared/types.ts` (IPC
  `neural:process-candidates`, `neural:process-stop`)
- Test: `test/procStop.test.ts` (nouveau), `test/processControl.test.ts` (nouveau)

**Interfaces:**
- Consumes : tâches 4 (`runningCommands`, `commandRef`), 5 (lecture du texte de la commande), 8, 9.
- Produces (`electron/procStop.ts`) :
  - `export interface Planned { root: Proc; descendants: Proc[]; agent: Proc }`
  - `export const TOKEN_TTL_MS = 60_000`
  - `export class TokenBook` : `constructor(clock: () => number = Date.now)` ; `issue(p: Planned): string` (32 caractères
    hexadécimaux aléatoires, `crypto.randomBytes(16)`) ; `take(token: unknown): Planned | null` — usage unique (retiré
    à la première lecture), `null` si inconnu ou plus vieux que `TOKEN_TTL_MS`.
  - `export function sameProc(a: Proc, b: Proc | undefined): boolean` — même `pid`, même `created`, même `cmd`.
  - `export interface StopDeps { list(): Promise<Proc[]>; kill(pid: number, signal?: NodeJS.Signals): void; platform: NodeJS.Platform; sleep(ms: number): Promise<void>; self: number }`
  - `export interface StopReport { stopped: number; changed: boolean; failures: { pid: number; reason: 'accès refusé' | 'déjà terminé' }[] }`
  - `export async function stopPlanned(items: readonly Planned[], deps: StopDeps): Promise<StopReport>` — nouveau relevé ;
    si l'agent ou une racine n'est plus `sameProc`, si une racine ne descend plus de l'agent, est protégée, ou si un
    descendant prévu encore présent a changé d'identité → **rien n'est arrêté**, `changed: true`. Sinon, ordre : racine
    puis ses descendants (ordre de `descendants`) ; Windows : `kill(pid)` chacun, puis un relevé : les processus créés
    pendant l'arrêt dont le parent est dans la liste (et plus récents que lui) sont arrêtés à leur tour (une passe) ;
    autres systèmes : `kill(pid, 'SIGTERM')` chacun, `sleep(3000)`, relevé, `kill(pid, 'SIGKILL')` aux survivants
    `sameProc`. Erreur `EPERM` → `'accès refusé'` ; `ESRCH` → `'déjà terminé'` ; `stopped` = arrêts sans erreur.
- Produces (`electron/processControl.ts`) :
  - `export type StopTarget = { kind: 'command'; callId: string } | { kind: 'subagent'; agentId: string } | { kind: 'agent' }`
  - `export interface CandidateView { token: string; pid: number; name: string; cmd: string; ageMs: number; descendants: number; preselected: boolean; warning?: 'shell' | 'agent' }`
  - `export type CandidatesResult = { ok: true; candidates: CandidateView[]; empty?: boolean } | { ok: false; reason: 'désactivé' | 'non pris en charge' | 'agent introuvable ou non vérifiable' | 'commande terminée' }`
  - `export interface AgentSession { source: 'copilot' | 'claude' | 'vscode' | 'demo'; dir: string; uuid: string; running: { callId: string; agentId?: string; since: number; label: string }[] }`
  - `export interface ProcessDeps extends StopDeps { session(sessionId: string): AgentSession | null; commandText(sessionId: string, callId: string): Promise<string | null>; claudeDir: string | null; local: string; clock(): number; stopEnabled(): boolean }`
  - `export class ProcessControl` : `constructor(deps: ProcessDeps)` ;
    `candidates(sessionId: string, target: StopTarget, all = false): Promise<CandidatesResult>` — `stopEnabled()` faux
    → `'désactivé'` ; source `vscode`/`demo` → `'non pris en charge'` ; claims (Claude : `claudeAgentClaims(claudeDir,
    uuid)` ; Copilot : `copilotAgentClaims(dir)`) puis **un** relevé, `verifyAgent` (le premier qui passe) ; aucun →
    `'agent introuvable ou non vérifiable'` ; `command` : la commande doit être dans `running` sinon `'commande
    terminée'` ; texte = `commandText(…)` (ou, s'il est `null`, le libellé), `matchCommand` ; `subagent` : union des
    correspondances des commandes en cours de cet `agentId` (doublons de PID fusionnés ; présélection conservée) ;
    `agent` : un seul candidat, l'agent, `descendants` = tous ses descendants hors exclusions, `warning: 'agent'`,
    présélectionné ; `all` : `allDescendants`. Chaque candidat reçoit un jeton de son `TokenBook` (plan : racine,
    descendants hors exclusions, agent). `empty: true` quand la liste est vide.
    `stop(tokens: unknown[]): Promise<StopReport>` — `take` de chaque jeton (invalide ou expiré → ignoré ; aucun valide
    → `{ stopped: 0, changed: true, failures: [] }`), puis `stopPlanned`.
- `SessionManager.agentSession(sessionId: string): AgentSession | null` — source d'après `Tracked` (`cc` → claude,
  `vsc` → vscode, sinon copilot ; démo jamais suivie ici), `dir`, `uuid` (sans le préfixe `cc:`), `running` d'après
  `runningCommands` (`label` de `CommandRef`, sinon `''`).
- `commandText` (production) : lecture de la seule ligne `start` de la commande via `readCommandDetail` … **uniquement
  si `commands.details` est activé** ; sinon `null` (la correspondance utilise alors le libellé tronqué, métadonnée).
- `Feed` : `processCandidates(sessionId, target, all?)` et `stopProcesses(tokens)` délèguent à un `ProcessControl` créé
  avec la source live (démo → `{ ok: false, reason: 'non pris en charge' }`) ; `FeedDeps.processDeps?: Partial<ProcessDeps>`
  pour les tests. Electron : `neural:process-candidates` (`{ sessionId, target, all }` validés : chaînes ≤ 200, `kind`
  connu) et `neural:process-stop` (`{ tokens }` : tableau de chaînes de 32 caractères hexadécimaux, au plus 50) ;
  `NeuralApi.processCandidates(sessionId, target, all?)`, `NeuralApi.stopProcesses(tokens)`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/procStop.test.ts
const P = (pid: number, ppid: number, created: number, cmd = 'c' + pid): Proc => ({ pid, ppid, name: 'n.exe', cmd, created })
const AGENT = P(100, 1, 0, 'claude')
const deps = (procs: Proc[][], platform: NodeJS.Platform = 'win32') => {
  const calls: [number, string?][] = []
  return { calls, d: { list: vi.fn(async () => procs.shift() ?? []), kill: vi.fn((pid: number, sig?: string) => { calls.push([pid, sig]) }), platform, sleep: vi.fn(async () => {}), self: 999 } }
}
it('jeton : usage unique, expire après 60 s', () => {
  let now = 0; const book = new TokenBook(() => now)
  const t = book.issue({ root: P(200, 100, 10), descendants: [], agent: AGENT })
  expect(t).toMatch(/^[0-9a-f]{32}$/)
  expect(book.take(t)).not.toBeNull(); expect(book.take(t)).toBeNull()
  const t2 = book.issue({ root: P(200, 100, 10), descendants: [], agent: AGENT }); now = 60_001
  expect(book.take(t2)).toBeNull(); expect(book.take(42)).toBeNull()
})
it('Windows : racine d’abord puis descendants, puis l’enfant né pendant l’arrêt', async () => {
  const root = P(200, 100, 10), kid = P(201, 200, 20)
  const { d, calls } = deps([[AGENT, root, kid], [AGENT, P(202, 201, 30)]])
  expect(await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)).toEqual({ stopped: 3, changed: false, failures: [] })
  expect(calls.map((c) => c[0])).toEqual([200, 201, 202])
})
it('PID réutilisé ou ligne de commande changée depuis la confirmation : rien n’est arrêté', async () => {
  const root = P(200, 100, 10)
  for (const fresh of [[AGENT, P(200, 100, 11)], [AGENT, P(200, 100, 10, 'autre')], [P(100, 1, 5, 'claude'), root], [AGENT]]) {
    const { d, calls } = deps([fresh])
    expect(await stopPlanned([{ root, descendants: [], agent: AGENT }], d)).toMatchObject({ stopped: 0, changed: true })
    expect(calls).toEqual([])
  }
})
it('Unix : SIGTERM, 3 s, SIGKILL aux survivants de même identité ; erreurs rapportées', async () => {
  const root = P(200, 100, 10), kid = P(201, 200, 20)
  const { d, calls } = deps([[AGENT, root, kid], [AGENT, kid]], 'linux')
  d.kill = vi.fn((pid: number, sig?: string) => { calls.push([pid, sig]); if (pid === 201 && sig === 'SIGKILL') throw Object.assign(new Error(), { code: 'EPERM' }) })
  const r = await stopPlanned([{ root, descendants: [kid], agent: AGENT }], d)
  expect(calls).toEqual([[200, 'SIGTERM'], [201, 'SIGTERM'], [201, 'SIGKILL']])
  expect(d.sleep).toHaveBeenCalledWith(3000)
  expect(r.failures).toEqual([{ pid: 201, reason: 'accès refusé' }])
})
it('neural-grid devenu descendant de la racine : jamais arrêté', async () => {
  const root = P(200, 100, 10), self = P(999, 200, 20)
  const { d, calls } = deps([[AGENT, root, self]])
  await stopPlanned([{ root, descendants: [self], agent: AGENT }], d)
  expect(calls.map((c) => c[0])).not.toContain(999)
})

// test/processControl.test.ts — session Claude factice, claims via un dossier temporaire sessions/<pid>.json
it('VS Code, démo, réglage désactivé : aucun relevé', async () => {
  const list = vi.fn(async () => [])
  expect(await control({ source: 'vscode', list }).candidates('s', { kind: 'agent' })).toEqual({ ok: false, reason: 'non pris en charge' })
  expect(await control({ stopEnabled: () => false, list }).candidates('s', { kind: 'agent' })).toEqual({ ok: false, reason: 'désactivé' })
  expect(list).not.toHaveBeenCalled()
})
it('agent non vérifiable (heure de création différente) : refus', async () => {
  expect(await control({ procs: [P(121724, 9, 5, 'claude')] }).candidates('cc:u1', { kind: 'agent' })).toEqual({ ok: false, reason: 'agent introuvable ou non vérifiable' })
})
it('commande : candidats avec jeton, puis arrêt par jeton seulement ; commande terminée refusée', async () => {
  const c = control({ procs: TREE, running: [{ callId: 'c1', since: 9_000, label: 'pnpm exec vitest run' }] })
  const r = await c.candidates('cc:u1', { kind: 'command', callId: 'c1' })
  expect(r).toMatchObject({ ok: true, candidates: [{ pid: 200, descendants: 2, preselected: true }] })
  const tok = (r as Extract<typeof r, { ok: true }>).candidates[0].token
  expect((await c.stop([tok])).stopped).toBe(3)
  expect(await c.stop([tok])).toEqual({ stopped: 0, changed: true, failures: [] })
  expect(await c.candidates('cc:u1', { kind: 'command', callId: 'zz' })).toEqual({ ok: false, reason: 'commande terminée' })
})
it('agent entier : l’agent et tous ses descendants, avertissement', async () => {
  const r = await control({ procs: TREE }).candidates('cc:u1', { kind: 'agent' })
  expect(r).toMatchObject({ ok: true, candidates: [{ pid: 121724, warning: 'agent', descendants: 3, preselected: true }] })
})
```

(`control`, `TREE` : fabriques locales — agent `claude.exe` PID 121724 vérifié par `procStart`, un `bash` créé après
le début de l'appel avec deux descendants, et le processus de test lui-même comme `self`.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/procStop.test.ts test/processControl.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** ; IPC et `Feed` branchés (les tests du `Feed` existants restent verts ; aucun relevé réel
dans les tests).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/procStop.test.ts test/processControl.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add electron/procStop.ts electron/processControl.ts electron/watcher.ts electron/main.ts electron/preload.ts shared/types.ts tui/feed.ts test/procStop.test.ts test/processControl.test.ts
git commit -m "feat(processus): jetons à usage unique, revérification et arrêt de la liste confirmée" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Arrêt depuis la TUI (spec 5.7)

**Files:**
- Create: `tui/ui/stop-lines.ts`
- Modify: `tui/nav.ts`, `tui/keys.ts`, `tui/ui/app.tsx`, `README.md` (arrêt)
- Test: `test/tui/stop-lines.test.ts` (nouveau), `test/tui/app.test.tsx`, `test/tui/keys.test.ts`

**Interfaces:**
- Consumes : `Feed.processCandidates`, `Feed.stopProcesses`, `CandidateView`, `CandidatesResult`, `StopReport`,
  `StopTarget` (tâche 10) ; liste et vue des commandes (tâche 6) ; `Settings.commands.stop`.
- Produces :
  - Depuis la liste ou la vue d'une commande, `s` (seulement si `commands.stop` est vrai et la source est Copilot CLI ou
    Claude Code) ouvre la surcouche `stop` à l'étape **cible** : `cette commande` ; `les commandes du sous-agent <nom>`
    (si la commande a un `agentId`) ; `l'agent entier (la session sera fermée ; le tour en cours est perdu)`.
    `↑↓` choisit, `Entrée` lance le relevé (`relevé des processus…`).
  - Étape **candidats** : une ligne par candidat `[x]`/`[ ]` + PID + nom + ligne de commande (coupée à la largeur) +
    `lancé il y a <durée>` + `+<n> descendants` ; `warning: 'shell'` → ligne « arrête toutes les commandes de ce
    shell » ; `warning: 'agent'` → « la session sera fermée ; le tour en cours est perdu » ; cochés au départ =
    `preselected` ; `Espace` coche / décoche ; `t` → « voir tous les processus de l'agent » (nouveau relevé avec
    `all`) ; `Entrée` → étape **confirmation** s'il y a au moins un coché ; résultat `ok: false` → raison affichée
    (`arrêt impossible : <raison>`) ; `empty` → `aucun processus correspondant` + rappel de `t`.
  - Étape **confirmation** : pour chaque coché, `Arrêter <pid> <nom> « <ligne de commande repliée> » — lancé il y a
    <durée> — et <n> descendants ?`, puis `o / N` ; cible `subagent` → ligne `le sous-agent continue : ses commandes
    arrêtées lui reviennent en échec` ; cible `agent` → `la session sera fermée ; le tour en cours est perdu`
    (spec 5.6). **Seule** la touche `o` confirme ; toute autre touche (Entrée
    comprise) revient aux candidats sans rien arrêter.
  - Étape **compte rendu** : `<n> processus arrêtés`, ou `le processus a changé depuis la confirmation : rien n'a été
    arrêté`, ou la liste des échecs (`<pid> : accès refusé`). `Échap` ferme.
  - `tui/ui/stop-lines.ts` : `export type StopStep = { step: 'target'; options: StopTargetOption[]; cursor: number } | { step: 'loading' } | { step: 'candidates'; result: CandidatesResult; checked: Set<number>; cursor: number } | { step: 'confirm'; chosen: CandidateView[]; target: StopTarget['kind'] } | { step: 'report'; report: StopReport }`
    et `export function stopLines(s: StopStep, now: number, width: number): Line[]` (pur, testé) ; l'état vit dans
    `app.tsx` (jamais dans le `Feed`).
  - `tui/keys.ts` : `export function stopKeyToCommand(input: string, key: Key, step: StopStep['step']): StopCommand | null`
    avec la règle de confirmation ci-dessus ; `KEY_HELP` gagne `['s', 'arrêter une commande, un sous-agent ou l’agent (confirmation o)']`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/stop-lines.test.ts
const C = (over: Partial<CandidateView> = {}): CandidateView => ({ token: 't'.repeat(32), pid: 18244, name: 'node.exe', cmd: 'node C:\\w\\vitest.mjs run', ageMs: 872_000, descendants: 3, preselected: true, ...over })
it('confirmation : PID, nom, ligne de commande, durée, descendants, o / N', () => {
  const t = stopLines({ step: 'confirm', chosen: [C()] }, NOW, 120).map((l) => l.map((s) => s.text).join(''))
  expect(t.join('\n')).toContain('Arrêter 18244 node.exe « node C:\\w\\vitest.mjs run » — lancé il y a 14m 32s — et 3 descendants ?')
  expect(t.join('\n')).toContain('o / N')
})
it('candidats : cases, avertissements, raisons, aucune ligne trop large', () => {
  const r: CandidatesResult = { ok: true, candidates: [C(), C({ pid: 150, name: 'pwsh.exe', warning: 'shell', preselected: false })] }
  const t = stopLines({ step: 'candidates', result: r, checked: new Set([18244]), cursor: 0 }, NOW, 80).map((l) => l.map((s) => s.text).join(''))
  expect(t.some((l) => l.includes('[x] 18244'))).toBe(true); expect(t.some((l) => l.includes('[ ] 150'))).toBe(true)
  expect(t.join('\n')).toContain('arrête toutes les commandes de ce shell')
  for (const l of stopLines({ step: 'candidates', result: r, checked: new Set(), cursor: 1 }, NOW, 60)) expect(lineWidth(l)).toBeLessThanOrEqual(60)
  expect(stopLines({ step: 'candidates', result: { ok: false, reason: 'agent introuvable ou non vérifiable' }, checked: new Set(), cursor: 0 }, NOW, 80).map((l) => l.map((s) => s.text).join('')).join('\n')).toContain('arrêt impossible : agent introuvable ou non vérifiable')
})
it('compte rendu', () => {
  const txt = (r: StopReport) => stopLines({ step: 'report', report: r }, NOW, 80).map((l) => l.map((s) => s.text).join('')).join('\n')
  expect(txt({ stopped: 4, changed: false, failures: [] })).toContain('4 processus arrêtés')
  expect(txt({ stopped: 0, changed: true, failures: [] })).toContain("le processus a changé depuis la confirmation : rien n'a été arrêté")
  expect(txt({ stopped: 1, changed: false, failures: [{ pid: 7, reason: 'accès refusé' }] })).toContain('7 : accès refusé')
})

// test/tui/keys.test.ts
it('confirmation : seule la touche o confirme', () => {
  expect(stopKeyToCommand('o', {} as Key, 'confirm')).toEqual({ type: 'stop-confirm' })
  for (const [i, k] of [['', { return: true }], ['O', {}], ['y', {}], [' ', {}]] as const) expect(stopKeyToCommand(i, k as Key, 'confirm')).toEqual({ type: 'stop-cancel' })
})

// test/tui/app.test.tsx — fakeFeed : processCandidates → un candidat présélectionné ; stopProcesses espion
it('arrêt : cible, candidats, Entrée n’arrête rien, o arrête par jeton', async () => {
  const feed = fakeFeed(withCommand({ source: 'claude' }))
  const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
  stdin.write('\r'); await tick(); stdin.write('x'); await tick(); stdin.write('s'); await tick()
  expect(lastFrame()).toContain('cette commande')
  stdin.write('\r'); await tick(); await tick()
  expect(feed.processCandidates).toHaveBeenCalledWith('cc:u1', { kind: 'command', callId: 'c1' }, false)
  stdin.write('\r'); await tick(); expect(lastFrame()).toContain('o / N')
  stdin.write('\r'); await tick(); expect(feed.stopProcesses).not.toHaveBeenCalled()
  stdin.write('\r'); await tick(); stdin.write('o'); await tick(); await tick()
  expect(feed.stopProcesses).toHaveBeenCalledWith(['t'.repeat(32)]); expect(lastFrame()).toContain('processus arrêtés')
})
it('arrêt désactivé ou session VS Code : s ne fait rien', async () => { /* commands.stop false → aucune surcouche stop */ })
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement** ; README : arrêt depuis la TUI (cibles, confirmation `o`, ce qui est vérifié, sessions
non prises en charge, réglage `commands.stop`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui/ui/stop-lines.ts tui/nav.ts tui/keys.ts tui/ui/app.tsx test/tui/stop-lines.test.ts test/tui/app.test.tsx test/tui/keys.test.ts README.md
git commit -m "feat(tui): arrêt d'une commande, des commandes d'un sous-agent ou de l'agent, confirmé par o" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Arrêt depuis le dashboard (spec 5.7)

**Files:**
- Create: `src/hud/stop-panel.ts`
- Modify: `src/hud/command-panel.ts` (bouton « Arrêter… »), `src/hud/hud.ts` (bouton « Arrêter l'agent… » dans
  l'en-tête de la session du Node Inspector, sessions Copilot CLI / Claude Code seulement), `src/main.ts`,
  `src/style.css`
- Test: `test/stop-panel.test.ts` (nouveau, même environnement DOM que la tâche 7)

**Interfaces:**
- Consumes : `NeuralApi.processCandidates`, `NeuralApi.stopProcesses` (tâche 10) ; panneau Commande (tâche 7) ;
  réglage `commands.stop` du renderer.
- Produces :
  - `export function renderStopPanel(host: HTMLElement, result: CandidatesResult, now: number, handlers: { onStop(tokens: string[]): void; onCancel(): void; onAll(): void }): void`
    — tout en `textContent` ; une case par candidat (cochée si `preselected`), PID, nom, ligne de commande complète,
    « lancé il y a … », « + n descendants », avertissements (mêmes textes que la TUI) ; bouton « Annuler » qui **reçoit
    le focus** et bouton explicite « Arrêter le processus <pid> » (un coché) ou « Arrêter <n> processus » (plusieurs),
    désactivé sans case cochée ; lien « voir tous les processus de l'agent » → `onAll` ; `Échap` et clic hors du
    panneau → `onCancel`. `ok: false` → `arrêt impossible : <raison>`.
  - `export function renderStopReport(host: HTMLElement, report: StopReport): void` — mêmes textes que la TUI.
  - Choix de la cible dans le panneau Commande : « Arrêter cette commande… », « Arrêter les commandes du sous-agent… »
    (si `agentId`) ; dans l'en-tête de session : « Arrêter l'agent… ». Ces boutons n'existent pas quand
    `commands.stop` est faux ou que la session n'est ni Copilot CLI ni Claude Code. Cible sous-agent : le panneau
    affiche « le sous-agent continue : ses commandes arrêtées lui reviennent en échec » (spec 5.6). Le renderer
    n'envoie que `sessionId`, `callId` / `agentId` et les jetons reçus.

- [ ] **Step 1: Write the failing tests**

```ts
// test/stop-panel.test.ts
it('texte inerte, Annuler a le focus, bouton explicite avec le PID', () => {
  const host = document.createElement('div'); document.body.append(host)
  const onStop = vi.fn(), onCancel = vi.fn()
  renderStopPanel(host, { ok: true, candidates: [{ token: 'a'.repeat(32), pid: 18244, name: 'node.exe', cmd: '<script>x</script>', ageMs: 872_000, descendants: 3, preselected: true }] }, 0, { onStop, onCancel, onAll: vi.fn() })
  expect(host.querySelector('script')).toBeNull(); expect(host.textContent).toContain('<script>x</script>')
  expect((document.activeElement as HTMLElement).textContent).toBe('Annuler')
  const btn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Arrêter le processus 18244')!
  btn.click(); expect(onStop).toHaveBeenCalledWith(['a'.repeat(32)])
  host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); expect(onCancel).toHaveBeenCalled()
})
it('aucune case cochée : bouton désactivé ; refus affiché', () => {
  const host = document.createElement('div')
  renderStopPanel(host, { ok: true, candidates: [{ token: 'b'.repeat(32), pid: 150, name: 'pwsh.exe', cmd: 'pwsh', ageMs: 1000, descendants: 0, preselected: false, warning: 'shell' }] }, 0, { onStop: vi.fn(), onCancel: vi.fn(), onAll: vi.fn() })
  expect([...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Arrêter'))!.disabled).toBe(true)
  expect(host.textContent).toContain('arrête toutes les commandes de ce shell')
  renderStopPanel(host, { ok: false, reason: 'non pris en charge' }, 0, { onStop: vi.fn(), onCancel: vi.fn(), onAll: vi.fn() })
  expect(host.textContent).toContain('arrêt impossible : non pris en charge')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/stop-panel.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** le panneau, les boutons d'entrée, le branchement IPC dans `src/main.ts`, le style.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/stop-panel.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/hud/stop-panel.ts src/hud/command-panel.ts src/hud/hud.ts src/main.ts src/style.css test/stop-panel.test.ts
git commit -m "feat(dashboard): arrêt confirmé d'une commande, d'un sous-agent ou de l'agent" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
