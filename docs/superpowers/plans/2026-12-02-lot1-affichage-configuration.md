# Lot 1 — configuration commune, pleine largeur, graphique, liens et sous-agents — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** donner à la TUI et au dashboard une configuration commune (`~/.neural-grid/config.json`) éditable des deux côtés
et rendre l'affichage plus dense et plus utile : tableaux et journal en pleine largeur, graphique des tokens plus haut,
noms de fichiers cliquables vers VS Code, liste des sous-agents.

**Architecture:** l'objet `Settings` existant devient le contenu d'un fichier partagé. Une couche pure
(`src/settings-patch.ts`) calcule les modifications feuille par feuille et les fusionne sur l'objet JSON brut du disque ;
une couche Node (`electron/config.ts`) lit, écrit (verrou, temporaire puis `rename`) et surveille le fichier. Le
processus principal Electron possède le fichier pour le renderer (IPC) ; le `Feed` de la TUI le possède pour la TUI et
applique les réglages à chaud via `SessionManager.setConfig`, les options de ligne de commande l'emportant pour
l'exécution. Les événements `tool` gagnent `path`/`line` ; la TUI en fait des liens OSC 8, le dashboard des liens que le
processus principal ouvre lui-même.

**Tech Stack:** TypeScript, Electron (electron-vite), Ink 6.8 + ink-testing-library, Vitest, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-02-lot1-affichage-configuration-design.md`

**Prérequis :** les tâches 1 à 14 de `docs/superpowers/plans/2026-12-02-claude-code-skills-tui.md` sont terminées. Ce
plan s'appuie sur leurs interfaces (voir « Interfaces héritées ») ; les ancres dans les fichiers qu'elles modifient
sont données par nom de fonction, jamais par numéro de ligne.

## Global Constraints

- pnpm uniquement (`pnpm test`, `pnpm typecheck`, `pnpm build`, `pnpm exec vitest run <fichier>`), jamais npm ni npx.
- TDD ; `pnpm test` et `pnpm typecheck` verts à la fin de chaque tâche.
- Commits Conventional Commits en français, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textes d'interface en français accentué.
- Métadonnées seulement : un chemin de fichier complet est autorisé ; le contenu des fichiers non.
- Le renderer Electron n'accède pas au disque : lecture, écriture et surveillance de `config.json` passent par le
  processus principal.
- Lecteurs tolérants : champ absent ou invalide → valeur par défaut, jamais d'erreur.
- Fichier de configuration illisible ou de version inconnue : défauts en mémoire, fichier intact jusqu'au premier
  réglage modifié par l'utilisateur, copié alors en `config.json.bak`.
- Chaque client n'écrit que les clés qu'il a modifiées, fusionnées sur le fichier relu juste avant l'écriture ; les clés
  inconnues du fichier sont conservées.
- Options de ligne de commande de la TUI : prioritaires pour l'exécution, jamais écrites dans le fichier.
- Liens : uniquement `vscode://file/<chemin absolu>[:<ligne>]`, construits par la TUI ou par le processus principal,
  jamais reçus tout faits du renderer.
- Aucune ligne de la TUI ne dépasse la largeur du terminal (au-dessus des largeurs minimales actuelles) ; la largeur
  d'un segment est celle de son texte visible.

## Review Focus

1. **Deux clients qui écrivent en même temps** (dashboard et TUI changent chacun une clé différente dans la même
   seconde) : les deux changements restent. Tests dans la tâche 2 (`writeConfigNow` concurrents, verrou) et la tâche 4
   (le `Feed` n'écrit que la clé modifiée).
2. **Fichier corrompu ou d'une version future** : aucun client ne refuse de démarrer, défauts en mémoire, fichier intact
   à la lecture, `.bak` au premier changement ; une erreur de saisie à la main pendant l'exécution ne remet pas tout aux
   défauts. Tests dans la tâche 2 et la tâche 4.
3. **Renderer qui démarre avant les réglages, ou IPC en échec** : l'interface n'est montée qu'après la réponse ; un
   échec retombe sur l'ancien stockage local ou les défauts sans bloquer ; deux changements rapides ne reviennent pas
   en arrière à cause de l'écho du fichier. Tests dans la tâche 3.
4. **Lien OSC 8 dans Ink** : Ink 6.8 conserve les séquences OSC (`sanitize-ansi.js`) et mesure le texte visible
   (`string-width` 8) — vérifié pendant la rédaction ; un segment lien tronqué garde une largeur visible exacte. Test
   dans la tâche 9.
5. **Terminal étroit avec graphique haut** (60 × 20, `display.chartRows = 16`) : la vue globale reste dans sa hauteur,
   le graphique rétrécit en premier, les sessions minimales et le journal restent. Test dans la tâche 7.

---

## Interfaces héritées (plan précédent, tâches 5 à 14)

- `Settings.claude { enabled, mode, online }`, `Settings.cost { unit }`, `CLAUDE_MODES`, `UNITS`, `Unit` (`src/cost.ts`).
- `neuralHome()`, `savePricing` (modèle d'écriture atomique), `watchPricing` (modèle de surveillance) dans
  `electron/pricing.ts`.
- Tâche 12 : `FeedOptions.claudeMode?`, `FeedOptions.claudeOnline?`, `FeedDeps.createClaudeUsage`, `usage.setOptions({ online, override, wanted })`,
  `FeedSnapshot.claude`, `TuiOptions.claudeMode` (`--claude-mode`), `TuiOptions.claudeOnline` (`--no-claude-online`),
  `claudeGaugeLine`, ligne de jauge parmi les lignes simples de `budget()`.
- Tâche 13 : `SkillStat` enrichi, `NO_SKILL`, `tokensPerExecMin`.
- Tâche 14 : `SkillRowVM`, tableau SKILLS du détail dont la colonne de nom prend toute la largeur restante (minimum 28).

## Fichiers

| Fichier | Rôle | Tâches |
| --- | --- | --- |
| `src/settings-patch.ts` (nouveau) | diff feuille par feuille, fusion sur le JSON brut, validation des modifications reçues | 1 |
| `src/settings.ts` | `display`, `SettingsStore` sans localStorage (puits de modifications, `replace`), `readLegacySettings` | 1, 3 |
| `electron/config.ts` (nouveau) | lecture, écriture verrouillée et atomique, migration, surveillance de `config.json` | 2 |
| `electron/main.ts`, `electron/preload.ts`, `shared/types.ts` | IPC réglages, ouverture de fichier, `path`/`line` | 3, 8, 9 |
| `src/settings-bridge.ts`, `src/boot.ts` (nouveaux), `index.html`, `src/main.ts` | démarrage du renderer après réception des réglages | 3, 9 |
| `tui/args.ts`, `tui/feed.ts`, `tui/main.tsx` | options prioritaires, réglages à chaud, écriture | 4 |
| `tui/ui/config-lines.ts` (nouveau), `tui/nav.ts`, `tui/keys.ts`, `tui/ui/app.tsx` | page de configuration | 4, 5 |
| `tui/ui/lines.ts`, `tui/ui/detail-lines.ts`, `tui/ui/overview-lines.ts` | pleine largeur, graphique, liens, sous-agents | 6, 7, 9, 10 |
| `tui/view-model.ts` | réglages dans les VM, liens, sous-agents | 4, 7, 9, 10 |
| `electron/classify.ts`, `electron/normalize.ts`, `electron/claudeCode.ts`, `electron/vscodeChat.ts`, `electron/watcher.ts` | chemin principal et ligne des appels d'outils | 8 |
| `shared/links.ts` (nouveau) | chemin absolu, URL `vscode://file/…` | 8, 9 |
| `tui/ui/line-view.tsx`, `shared/activity.ts` | rendu OSC 8, chemin des éléments en cours | 9 |
| `src/hud/log.ts`, `src/net/graph.ts`, `src/hud/hud.ts`, `src/style.css` | liens et sous-agents du dashboard | 9, 10 |
| `src/state.ts`, `src/derive.ts`, `src/hud/subagents.ts` (nouveau) | enregistrement et liste des sous-agents | 10 |
| `README.md` | fichier commun, options, page de configuration, liens | 4, 5, 9 |

---

### Task 1: Modifications de réglages et réglages d'affichage (spec 5.1, 5.4, 5.5)

**Files:**
- Create: `src/settings-patch.ts`
- Modify: `src/settings.ts` (`Settings`, `defaultSettings`, `sanitizeSettings`)
- Test: `test/settings-patch.test.ts`, `test/alerts.test.ts` (bloc `sanitizeSettings`)

**Interfaces:**
- Produces (`src/settings.ts`) :
  - `export type ChartRows = 'auto' | number` ; `Settings.display: { chartRows: ChartRows; links: boolean; logKeep: number }`,
    défauts `{ chartRows: 'auto', links: true, logKeep: 500 }`. `sanitizeSettings` : `chartRows` `'auto'`, ou nombre
    fini arrondi et borné à 2..16, toute autre valeur → `'auto'` ; `links` booléen sinon `true` ; `logKeep` nombre fini
    arrondi à la centaine et borné à 100..2000, sinon 500.
  - Ruling (contrôleur) : `content.logLines` garde son sens du dashboard (lignes affichées dans le panneau du journal) ;
    la TUI ne le lit pas. Ses journaux sont bornés par `display.logKeep`.
- Produces (`src/settings-patch.ts`, sans dépendance Node) :
  - `export type ListPath = 'sessions.pinned' | 'sessions.hidden'`
  - `export type PatchOp = { op: 'set'; path: string; value: unknown } | { op: 'add' | 'remove'; path: ListPath; id: string }`
  - `export function diffSettings(before: Settings, after: Settings): PatchOp[]` — parcours récursif dans l'ordre des
    clés de `after` ; une feuille est une valeur primitive ou un tableau (tableau = une seule opération `set`), sauf les
    deux `ListPath` qui donnent un `add` par identifiant apparu puis un `remove` par identifiant disparu.
  - `export function applyPatch(raw: unknown, ops: readonly PatchOp[]): Record<string, unknown>` — part d'une copie
    profonde de `raw` (objet non tableau, sinon `{}`), crée les objets intermédiaires, ajoute sans doublon / retire dans
    la liste brute (non-tableau → `[]`), force `version: 1`. Ne touche jamais un segment `__proto__`, `constructor` ou
    `prototype`.
  - `export function parsePatch(raw: unknown): PatchOp[]` — validation des modifications reçues par IPC : garde les
    `set` dont le chemin vérifie `/^[A-Za-z]\w*(\.\w+)*$/` sans segment interdit, les `add`/`remove` sur une `ListPath`
    avec un `id` chaîne de 1 à 128 caractères ; au plus 500 opérations ; le reste est ignoré.

- [ ] **Step 1: Write the failing tests**

```ts
// test/settings-patch.test.ts
describe('diffSettings', () => {
  it('une opération par feuille modifiée, dans l’ordre des clés', () => {
    const a = defaultSettings(); const b = structuredClone(a)
    b.volume = 0.25; b.sounds.idle.sound = 'ping'
    expect(diffSettings(a, b)).toEqual([
      { op: 'set', path: 'volume', value: 0.25 },
      { op: 'set', path: 'sounds.idle.sound', value: 'ping' }
    ])
    expect(diffSettings(a, structuredClone(a))).toEqual([])
  })
  it('un tableau ordinaire est une feuille ; épinglées et masquées par élément', () => {
    const a = defaultSettings(); a.sessions.hidden = ['x']
    const b = structuredClone(a)
    b.theme.palette[0] = '#111111'; b.sessions.pinned = ['a', 'b']; b.sessions.hidden = []
    expect(diffSettings(a, b)).toEqual([
      { op: 'set', path: 'theme.palette', value: b.theme.palette },
      { op: 'add', path: 'sessions.pinned', id: 'a' },
      { op: 'add', path: 'sessions.pinned', id: 'b' },
      { op: 'remove', path: 'sessions.hidden', id: 'x' }
    ])
  })
})
describe('applyPatch', () => {
  it('fusionne sur le brut du disque et garde les clés inconnues', () => {
    const raw = { version: 1, future: { x: 1 }, sessions: { pinned: ['p1'], retentionMin: 30 } }
    expect(applyPatch(raw, [{ op: 'add', path: 'sessions.pinned', id: 'p2' }, { op: 'set', path: 'sessions.maxSessions', value: 7 }]))
      .toEqual({ version: 1, future: { x: 1 }, sessions: { pinned: ['p1', 'p2'], retentionMin: 30, maxSessions: 7 } })
    expect(raw.sessions.pinned).toEqual(['p1']) // brut non modifié
  })
  it('ajout sans doublon, retrait absent sans effet, brut invalide → { version: 1 }', () => {
    expect(applyPatch({ sessions: { pinned: ['a'] } }, [{ op: 'add', path: 'sessions.pinned', id: 'a' }, { op: 'remove', path: 'sessions.hidden', id: 'z' }]))
      .toEqual({ version: 1, sessions: { pinned: ['a'], hidden: [] } })
    expect(applyPatch('texte', [])).toEqual({ version: 1 })
    expect(applyPatch([1, 2], [])).toEqual({ version: 1 })
  })
})
describe('parsePatch', () => {
  it('rejette les chemins dangereux et les opérations mal formées', () => {
    expect(parsePatch([
      { op: 'set', path: '__proto__.polluted', value: 1 },
      { op: 'set', path: 'theme.constructor', value: 1 },
      { op: 'set', path: 'volume', value: 0.5 },
      { op: 'add', path: 'volume', id: 'x' },
      { op: 'add', path: 'sessions.pinned', id: 's1' },
      { op: 'remove', path: 'sessions.hidden', id: 42 },
      'junk'
    ])).toEqual([{ op: 'set', path: 'volume', value: 0.5 }, { op: 'add', path: 'sessions.pinned', id: 's1' }])
    expect(parsePatch('x')).toEqual([])
    applyPatch({}, [{ op: 'set', path: '__proto__.polluted', value: 1 } as PatchOp])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

// test/alerts.test.ts — bloc sanitizeSettings
it('display : chartRows auto ou 2..16, liens activés par défaut, logKeep 100..2000', () => {
  expect(defaultSettings().display).toEqual({ chartRows: 'auto', links: true, logKeep: 500 })
  expect(sanitizeSettings({ display: { chartRows: 40, links: 'x', logKeep: 5000 } }).display).toEqual({ chartRows: 16, links: true, logKeep: 2000 })
  expect(sanitizeSettings({ display: { chartRows: 1.6, links: false, logKeep: 30 } }).display).toEqual({ chartRows: 2, links: false, logKeep: 100 })
  expect(sanitizeSettings({ display: { logKeep: 740 } }).display.logKeep).toBe(700)
  expect(sanitizeSettings({ display: { logKeep: 'beaucoup' } }).display.logKeep).toBe(500)
  expect(sanitizeSettings({ display: { chartRows: 'grand' } }).display.chartRows).toBe('auto')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/settings-patch.test.ts test/alerts.test.ts`
Expected: FAIL (module absent, `display` inconnu).

- [ ] **Step 3: Implement** `display` dans `src/settings.ts` et les trois fonctions de `src/settings-patch.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/settings-patch.test.ts test/alerts.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/settings-patch.ts src/settings.ts test/settings-patch.test.ts test/alerts.test.ts
git commit -m "feat(réglages): modifications feuille par feuille et réglages d'affichage" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Fichier de configuration partagé (spec 5.1)

**Files:**
- Create: `electron/config.ts`
- Test: `test/config.test.ts`

**Interfaces:**
- Consumes: `PatchOp`, `applyPatch` (tâche 1) ; `sanitizeSettings`, `defaultSettings` ; `neuralHome()`.
- Produces :
  - `export const CONFIG_FILE = 'config.json'`
  - `export type ConfigStatus = 'ok' | 'missing' | 'invalid'` ; `export interface ConfigRead { status: ConfigStatus; settings: Settings }`
  - `export async function readConfig(dir = neuralHome()): Promise<ConfigRead>` — absent → `missing` + défauts ; JSON
    illisible, non-objet ou `version !== 1` → `invalid` + défauts ; sinon `ok` + `sanitizeSettings(raw)`. N'écrit jamais.
  - `export async function writeConfigNow(ops: readonly PatchOp[], dir = neuralHome()): Promise<Settings>` — sous verrou :
    relit le brut ; s'il est `invalid`, copie d'abord les octets du fichier en `config.json.bak` et repart de `{}` ;
    `applyPatch` ; écriture `config.json.<pid>.<ms>.tmp` puis `rename` (temporaire supprimé en cas d'échec) ; renvoie
    `sanitizeSettings` du résultat.
  - `export function writeConfig(ops: readonly PatchOp[], dir = neuralHome()): Promise<Settings>` — `writeConfigNow`
    sérialisé par une file de promesses par dossier (même processus).
  - `export async function migrateConfig(legacy: unknown, dir = neuralHome()): Promise<boolean>` — sous verrou, si
    `config.json` est absent et `legacy` est un objet : écrit `{ ...sanitizeSettings(legacy), version: 1 }`, renvoie `true` ;
    sinon `false` sans rien écrire.
  - `export function watchConfig(cb: (r: ConfigRead) => void, dir = neuralHome(), intervalMs = 1000): () => void` —
    comme `watchPricing` : relit quand la date de modification change ; appelle `cb` pour `ok` et `missing`, **ignore
    `invalid`** (une erreur de saisie en cours d'exécution ne remet pas les réglages aux défauts) ; `unref` du minuteur.
- Verrou (anti-objectif « écrasé en silence ») : `config.json.lock` créé avec `fs.open(…, 'wx')`, nouvel essai toutes
  les 25 ms ; un verrou dont la date de modification a plus de 5 s est supprimé ; au-delà de 3 s d'attente, on écrit
  sans verrou (jamais de blocage) ; le verrou est retiré dans un `finally`.

- [ ] **Step 1: Write the failing tests** (dossier temporaire par test)

```ts
// test/config.test.ts
it('absent : défauts, aucun fichier créé', async () => {
  expect(await readConfig(dir)).toEqual({ status: 'missing', settings: defaultSettings() })
  expect(existsSync(join(dir, 'config.json'))).toBe(false)
})
it('valide : valeurs du fichier, clés manquantes par défaut', async () => {
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, sessions: { retentionMin: 120 } }))
  const r = await readConfig(dir)
  expect(r.status).toBe('ok'); expect(r.settings.sessions.retentionMin).toBe(120); expect(r.settings.volume).toBe(0.7)
})
it('illisible ou version inconnue : défauts, fichier intact à la lecture', async () => {
  for (const text of ['{pas du json', JSON.stringify({ version: 2, volume: 0.1 })]) {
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
  const old = new Date(Date.now() - 60_000); utimesSync(join(dir, 'config.json.lock'), old, old)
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
  writeFileSync(join(dir, 'config.json'), '{cassé'); await sleep(120)
  expect(seen.length).toBe(n)
  stop()
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/config.test.ts`
Expected: FAIL (module absent).

- [ ] **Step 3: Implement** `electron/config.ts` (lecture du brut partagée par `readConfig` et `writeConfigNow`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/config.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS ; le test concurrent passe dix fois de suite (`pnpm exec vitest run test/config.test.ts --repeat 10`
si disponible, sinon dix exécutions).

- [ ] **Step 5: Commit**

```bash
git add electron/config.ts test/config.test.ts
git commit -m "feat(config): fichier config.json partagé, écriture verrouillée et atomique, surveillance" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Réglages du dashboard via le processus principal, migration (spec 5.1)

**Files:**
- Create: `src/settings-bridge.ts`, `src/boot.ts`
- Modify: `src/settings.ts` (`SettingsStore`, stockage), `shared/types.ts` (`NeuralApi`), `electron/preload.ts`,
  `electron/main.ts`, `index.html` (script d'entrée), `src/main.ts` (création des réglages, imports CSS)
- Test: `test/settings-store.test.ts`, `test/alerts.test.ts` (test « SettingsStore : persistance… » remplacé)

**Interfaces:**
- Consumes: `diffSettings`, `parsePatch`, `PatchOp` (tâche 1) ; `readConfig`, `writeConfig`, `migrateConfig`, `watchConfig` (tâche 2).
- Produces (`src/settings.ts`) :
  - `export type SettingsSink = (ops: PatchOp[]) => Promise<unknown> | void`
  - `new SettingsStore(initial: unknown = null, sink: SettingsSink | null = null)` — `value = sanitizeSettings(initial)` ;
    plus aucune écriture dans localStorage.
  - `update(mutate)` : clone, `mutate`, `sanitizeSettings`, `ops = diffSettings(avant, après)` ; sans opération rien ne
    se passe ; sinon abonnés prévenus une fois, puis `sink(ops)`. Si `sink` renvoie une promesse : compteur
    d'écritures en cours ; à la dernière résolue, `replace(résultat)` ; rejet → compteur décrémenté, valeur locale gardée.
  - `replace(next: unknown): void` — ignoré tant qu'une écriture est en cours ; sinon `sanitizeSettings(next)`, abonnés
    prévenus seulement si le JSON change. Aucun appel au puits.
  - `reset(section?)` inchangé (passe par `update`).
  - `export function readLegacySettings(storage = safeStorage()): unknown` — JSON de la clé `neuralgrid.settings.v1`,
    `null` si absent, illisible ou sans stockage.
- Produces (`shared/types.ts`, `NeuralApi`) — types `unknown` côté partagé (le renderer valide avec `sanitizeSettings`) :
  `getSettings(legacy: unknown): Promise<unknown>` (canal `neural:get-settings`, `invoke`),
  `patchSettings(ops: unknown[]): Promise<unknown>` (`neural:patch-settings`, `invoke`),
  `onSettings(cb: (s: unknown) => void): () => void` (`neural:settings`).
- Processus principal : `get-settings` lit le fichier ; si `missing` et `migrateConfig(legacy)` renvoie vrai, relit ;
  renvoie `settings`. `patch-settings` → `writeConfig(parsePatch(ops))`. `watchConfig((r) => send('neural:settings', r.settings))`
  démarré dans `whenReady`, arrêté avec `stopPricing`.
- Produces (`src/settings-bridge.ts`) :
  - `export async function bootSettings(api: NeuralApi | undefined, storage = safeStorage()): Promise<SettingsStore>` —
    `legacy = readLegacySettings(storage)` ; sans `api` → `new SettingsStore(legacy)` ; sinon
    `initial = await api.getSettings(legacy)` (rejet → `legacy`), puits `(ops) => api.patchSettings(ops)`,
    `api.onSettings((s) => store.replace(s))`. Garde le magasin pour `rendererSettings()`.
  - `export function rendererSettings(): SettingsStore` — lève `Error('réglages non chargés')` avant `bootSettings`.
- Ruling (spec 5.1 « attend les réglages avant de monter l'interface ») : `src/boot.ts` devient le script de
  `index.html` ; il importe `./style.css` et `./alerts.css`, puis `bootSettings(window.neural).then(() => import('./main'))`.
  Pas de `await` de premier niveau (cible de build du renderer non garantie). `src/main.ts` fait
  `const settings = rendererSettings()` ; le reste du module est inchangé.

- [ ] **Step 1: Write the failing tests**

```ts
// test/settings-store.test.ts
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
it('readLegacySettings : objet, illisible, sans stockage', () => {
  const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
  expect(readLegacySettings(m)).toEqual({ volume: 0.2 })
  m.setItem('neuralgrid.settings.v1', '{pas du json'); expect(readLegacySettings(m)).toBeNull()
  expect(readLegacySettings(null)).toBeNull()
})
it('bootSettings : envoie l’ancien réglage, le fichier fait foi, modifications et échos branchés', async () => {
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
it('bootSettings : IPC en échec → ancien réglage, sans exception', async () => {
  const m = new MemoryStorage(); m.setItem('neuralgrid.settings.v1', '{"volume":0.2}')
  const api = { getSettings: async () => { throw new Error('ipc') }, patchSettings: vi.fn(), onSettings: () => () => {} }
  expect((await bootSettings(api as unknown as NeuralApi, m)).value.volume).toBe(0.2)
})
```

Le test « SettingsStore : persistance, notification, réinitialisation, stockage illisible » de `test/alerts.test.ts`
est remplacé par la vérification de `reset` sur un magasin en mémoire (`reset('sounds')` remet `sounds.idle.sound` à
`chime` et garde `volume` ; `reset()` remet tout) ; les autres `new SettingsStore(storage)` des tests passent à
`new SettingsStore()`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/settings-store.test.ts test/alerts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** le magasin, le pont, le script d'entrée, l'IPC (`main.ts`, `preload.ts`, `NeuralApi`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/settings-store.test.ts test/alerts.test.ts` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS. Vérification manuelle avec `NEURAL_GRID_HOME` vers un dossier vide : `pnpm dev`, changer le volume →
`config.json` contient `{ "version": 1, "volume": … }` seulement ; modifier `retentionMin` à la main dans le fichier →
le réglage change dans le panneau sans redémarrage ; premier lancement avec un ancien localStorage → réglages repris.

- [ ] **Step 5: Commit**

```bash
git add src/settings.ts src/settings-bridge.ts src/boot.ts src/main.ts index.html shared/types.ts electron/main.ts electron/preload.ts test/settings-store.test.ts test/alerts.test.ts
git commit -m "feat(dashboard): réglages lus et écrits dans config.json par le processus principal, migration du stockage local" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: La TUI suit le fichier commun, options prioritaires (spec 5.1)

**Files:**
- Modify: `tui/args.ts`, `tui/feed.ts`, `tui/main.tsx`, `tui/view-model.ts` (`overviewVM`, `detailVM`), `tui/ui/app.tsx`
  (touche `u`, `FeedLike`), `README.md` (section TUI)
- Test: `test/tui/args.test.ts`, `test/tui/feed.test.ts`, `test/tui/view-model.test.ts`, `test/tui/app.test.tsx`

**Interfaces:**
- Consumes: `SettingsStore` (tâche 3) ; `readConfig`, `writeConfig`, `watchConfig` (tâche 2) ; `FeedDeps.createClaudeUsage`,
  `usage.setOptions` (tâche 12 du plan précédent).
- Produces (`tui/args.ts`) :
  - `export type OverridePath = 'sessions.maxSessions' | 'sessions.retentionMin' | 'claude.enabled' | 'claude.mode' | 'claude.online'`
  - `export interface Override { path: OverridePath; value: number | boolean | string; flag: string }`
  - `TuiOptions` perd `maxSessions`, `retentionMin`, `claude`, `claudeMode`, `claudeOnline` et gagne
    `overrides: Override[]`, dans l'ordre : `--max` → `sessions.maxSessions`, `--retention` → `sessions.retentionMin`,
    `--no-claude` / `--claude` → `claude.enabled` (drapeau tel que tapé), `--claude-mode` → `claude.mode`,
    `--no-claude-online` / `--claude-online` → `claude.online`. Option absente → aucune entrée (plus de valeur par
    défaut dans `parseArgs` pour ces options ; mêmes bornes et messages d'erreur qu'aujourd'hui).
  - `export function applyOverrides(s: Settings, list: readonly Override[]): Settings` — copie, jamais de mutation.
  - `USAGE` : les cinq options disent « prioritaire sur config.json pour cette exécution » ; plus de « défaut 10 ».
- Produces (`tui/feed.ts`) :
  - `FeedOptions` perd `claude`, `maxSessions`, `retentionMin`, `claudeMode`, `claudeOnline` ; gagne
    `settings?: Settings` (valeur initiale du fichier, défaut `defaultSettings()`) et `overrides?: Override[]`.
  - `FeedDeps.config?: { dir?: string; intervalMs?: number }` ; `Source.setConfig?(c: AppConfig): void`.
  - `Feed.settings: SettingsStore` (puits `(ops) => writeConfig(ops, dir)`, partagé avec l'`AlertManager`) ;
    `Feed.updateSettings(mutate: (s: Settings) => void): void`.
  - Réglages effectifs `applyOverrides(settings.value, overrides)` recalculés à chaque changement ; `AppConfig`
    (`maxSessions`, `retentionMin`, `aiEstimate: opts.aiEstimate`, `autoDiscover`, `pinned`, `hidden`, `claude`) envoyé à
    `live.setConfig` à la création puis à chaque changement de son JSON ; options du client d'utilisation Claude
    (`online`, `override` = `claude.mode`) mises à jour de même, client inactif si `claude.enabled` est faux.
  - `createLive` reçoit toujours `claudeRoot()` : l'activation passe par `setConfig` (`claude.enabled`), à chaud.
  - `start()` lance `watchConfig((r) => this.settings.replace(r.settings), dir, intervalMs)` ; `stop()` l'arrête.
  - `FeedSnapshot` gagne `settings: Settings` (effectifs), `forced: Partial<Record<OverridePath, string>>` (chemin →
    drapeau) et `configFile: string` (chemin complet de `config.json`) ; `source.retentionMin` et `source.claudeRoot`
    (null si `claude.enabled` est faux) viennent des réglages effectifs.
- `tui/main.tsx` : `const initial = await readConfig()` avant `new Feed({ …, settings: initial.settings, overrides: o.overrides })`.
- `tui/view-model.ts` : le journal de la vue globale et celui du détail sont bornés par `snap.settings.display.logKeep`
  (remplace les constantes `MAX_LOG` et `MAX_EVENTS` ; `content.logLines` n'est pas lu par la TUI) ; `unit` vient de `snap.settings.cost.unit` (l'appelant le passe).
- `tui/ui/app.tsx` : plus d'état React pour l'unité ; `u` appelle
  `feed.updateSettings((s) => { s.cost.unit = UNITS[(UNITS.indexOf(s.cost.unit) + 1) % UNITS.length] })`.
  `FeedLike` gagne `updateSettings`.
- Ruling : `--ai-estimate`, `--no-vscode`, `--no-bell`, `--home` restent des options de la TUI seulement (hors de la
  liste de la spec) ; sans option, `maxSessions` vient du fichier (défaut 5, au lieu de 10 aujourd'hui).

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/args.test.ts
it('les options de réglage deviennent des valeurs prioritaires, absentes sans option', () => {
  expect(parseTuiArgs([])).toMatchObject({ ok: true, options: { overrides: [] } })
  expect(parseTuiArgs(['--max', '12', '--retention', '120', '--no-claude', '--claude-mode', 'abonnement', '--no-claude-online']))
    .toMatchObject({ ok: true, options: { overrides: [
      { path: 'sessions.maxSessions', value: 12, flag: '--max' },
      { path: 'sessions.retentionMin', value: 120, flag: '--retention' },
      { path: 'claude.enabled', value: false, flag: '--no-claude' },
      { path: 'claude.mode', value: 'subscription', flag: '--claude-mode' },
      { path: 'claude.online', value: false, flag: '--no-claude-online' }
    ] } })
})
it('applyOverrides ne modifie pas les réglages du fichier', () => {
  const s = defaultSettings()
  const e = applyOverrides(s, [{ path: 'sessions.retentionMin', value: 15, flag: '--retention' }])
  expect(e.sessions.retentionMin).toBe(15); expect(s.sessions.retentionMin).toBe(60)
})

// test/tui/feed.test.ts — dossier temporaire pour config.json, intervalMs 20, source live factice avec setConfig espion
it('applique à chaud les réglages du fichier', async () => {
  const { feed, live } = setup({ settings: sanitizeSettings({ sessions: { maxSessions: 7 } }) })
  feed.start()
  expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ maxSessions: 7, retentionMin: 60, autoDiscover: true, claude: expect.objectContaining({ enabled: true }) }))
  await writeConfig([{ op: 'set', path: 'sessions.retentionMin', value: 240 }], dir)
  await vi.waitFor(() => expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ retentionMin: 240 })))
  feed.stop()
})
it('une option l’emporte pour l’exécution sans être écrite', async () => {
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, sessions: { retentionMin: 240 } }))
  const { feed, live } = setup({ settings: (await readConfig(dir)).settings, overrides: [{ path: 'sessions.retentionMin', value: 15, flag: '--retention' }] })
  feed.start()
  expect(live.setConfig).toHaveBeenLastCalledWith(expect.objectContaining({ retentionMin: 15 }))
  expect(feed.snapshot().forced).toEqual({ 'sessions.retentionMin': '--retention' })
  feed.updateSettings((s) => { s.sessions.maxSessions = 9 })
  await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).sessions).toEqual({ retentionMin: 240, maxSessions: 9 }))
  feed.stop()
})
it('updateSettings écrit seulement la clé modifiée ; un fichier invalide reste intact au démarrage', async () => {
  writeFileSync(join(dir, 'config.json'), '{cassé')
  const { feed } = setup({ settings: (await readConfig(dir)).settings })
  feed.start()
  expect(feed.snapshot().settings.sessions.maxSessions).toBe(5)
  expect(readFileSync(join(dir, 'config.json'), 'utf8')).toBe('{cassé')
  feed.updateSettings((s) => { s.cost.unit = 'usd' })
  await vi.waitFor(() => expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toEqual({ version: 1, cost: { unit: 'usd' } }))
  feed.stop()
})
```

Les tests existants de `feed.test.ts` qui passaient `claude`, `maxSessions`, `retentionMin`, `claudeMode`,
`claudeOnline` passent par `settings` / `overrides` (par exemple `claude: false` → `overrides: [{ path: 'claude.enabled', value: false, flag: '--no-claude' }]`),
et tous passent `config: { dir }` (jamais le vrai `~/.neural-grid`). Le test « createLive reçoit la racine Claude Code,
ou null » devient : `createLive` reçoit toujours `claudeRoot()` et `setConfig` porte `claude.enabled`.

```ts
// test/tui/view-model.test.ts
it('le journal est borné par display.logKeep, pas par content.logLines', () => {
  const snap = snapshotWithEvents(150, { settings: sanitizeSettings({ display: { logKeep: 100 }, content: { logLines: 20 } }) })
  expect(overviewVM(snap, NOW).log).toHaveLength(100)
  expect(detailVM(snap, snap.store.list()[0].id, NOW)!.events).toHaveLength(100)
})
// test/tui/app.test.tsx — fakeFeed gagne updateSettings: vi.fn() et snapshot().settings = defaultSettings(), forced = {}
it('u écrit l’unité suivante dans les réglages', () => {
  const feed = fakeFeed(); const { stdin } = render(<App feed={feed} onQuit={() => {}} />)
  stdin.write('u')
  const s = defaultSettings(); feed.updateSettings.mock.calls[0][0](s)
  expect(s.cost.unit).toBe('usd')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement** ; README, section « Application terminal (TUI) » : réglages lus dans
`~/.neural-grid/config.json` partagé avec le dashboard, options prioritaires non enregistrées.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS. Manuel : `pnpm tui` et `pnpm dev` ouverts ensemble ; changer la rétention dans le dashboard → la TUI
l'applique en moins de 2 s ; `u` dans la TUI → l'unité du dashboard change.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui README.md
git commit -m "feat(tui): réglages lus dans config.json et appliqués à chaud, options prioritaires non enregistrées" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Page de configuration de la TUI (spec 5.2)

**Files:**
- Create: `tui/ui/config-lines.ts`
- Modify: `tui/nav.ts`, `tui/keys.ts` (`keyToCommand`, `KEY_HELP`), `tui/ui/app.tsx`, `tui/ui/overview-lines.ts`
  (`footerLine`), `README.md` (tableau des touches)
- Test: `test/tui/config-lines.test.ts`, `test/tui/nav.test.ts`, `test/tui/keys.test.ts`, `test/tui/app.test.tsx`

**Interfaces:**
- Consumes: `Feed.updateSettings`, `FeedSnapshot.settings`, `forced`, `configFile` (tâche 4) ; `Settings.display` (tâche 1).
- Produces (`tui/ui/config-lines.ts`) :
  - `export type ConfigPath = OverridePath | 'sessions.autoDiscover' | 'cost.unit' | 'display.chartRows' | 'display.links' | 'display.logKeep'`
  - `export interface ConfigItem { path: ConfigPath; group: 'SESSIONS' | 'CLAUDE' | 'AFFICHAGE' | 'JOURNAL'; label: string; kind: 'bool' | 'choice' | 'number'; text(s: Settings): string; step(s: Settings, dir: 1 | -1, wrap: boolean): void }`
  - `export const CONFIG_ITEMS: ConfigItem[]`, dans cet ordre :

    | Groupe | Libellé | Chemin | Valeurs affichées / pas |
    | --- | --- | --- | --- |
    | SESSIONS | Suivi automatique | `sessions.autoDiscover` | `oui` / `non` |
    | SESSIONS | Nombre maximal | `sessions.maxSessions` | 1..30, pas 1, borné |
    | SESSIONS | Rétention | `sessions.retentionMin` | `retentionText`, palier `RETENTION_STEPS` précédent / suivant, borné |
    | SESSIONS | Sessions Claude Code | `claude.enabled` | `oui` / `non` |
    | CLAUDE | Mode | `claude.mode` | `auto` / `API` / `abonnement` |
    | CLAUDE | Relevé en ligne de la jauge | `claude.online` | `oui` / `non` |
    | AFFICHAGE | Unité de consommation | `cost.unit` | `tokens` / `AIU` / `$` |
    | AFFICHAGE | Hauteur du graphique | `display.chartRows` | `auto`, `2 lignes` … `16 lignes` |
    | AFFICHAGE | Liens vers les fichiers | `display.links` | `activés` / `désactivés` |
    | JOURNAL | Lignes conservées | `display.logKeep` | 100..2000, pas 100, borné |

    `step` : booléen → inversion ; choix et nombres → valeur voisine, bornée sauf si `wrap` (retour au début).
  - `export function configLines(s: Settings, forced: Partial<Record<string, string>>, cursor: number, width: number, file: string): Line[]`
    — en-tête `CONFIGURATION  <file>` puis `[↑↓] choisir  [Entrée/Espace] changer  [←→] ajuster  [Échap] fermer`,
    ligne vide, puis chaque groupe (titre, ses réglages, ligne vide). Ligne de réglage :
    `(sélection ? ' ▸ ' : '   ') + fit(libellé, 32) + fit(valeur, 14)` puis, si forcé, `forcé par <drapeau>`
    (`C.waiting`) ; ligne sélectionnée sur `SELECTED_BG` ; chaque ligne coupée à `width`.
  - `export function configItemLine(cursor: number): number` — index de la ligne du réglage `cursor` dans `configLines`.
- Produces (`tui/nav.ts`) : `NavState.overlay` accepte `'config'` ; `NavState.configCursor: number` (0 à l'ouverture) ;
  action `{ type: 'cfg-move'; dir: 1 | -1 }` bornée à `0..CONFIG_ITEMS.length - 1` ; `back` ferme la surcouche.
- Produces (`tui/keys.ts`) : `c` → `{ type: 'overlay', which: 'config' }` ;
  `export function configKeyToCommand(input: string, key: Key): ConfigCommand | null` avec
  `ConfigCommand = { type: 'cfg-move'; dir: 1 | -1 } | { type: 'cfg-change'; dir: 1 | -1; wrap: boolean } | { type: 'back' } | { type: 'quit' }` :
  `↑`/`k` / `↓`/`j` → déplacement ; `Entrée`/`Espace` → `cfg-change +1 wrap` ; `←`/`→` → `cfg-change ∓1` sans retour ;
  `Échap`/`c` → `back` ; `q` → `quit`. `KEY_HELP` gagne `['c', 'configuration (réglages partagés avec le dashboard)']`.
- `tui/ui/app.tsx` : surcouche `config` → `configKeyToCommand` remplace `keyToCommand` ; `cfg-change` sur un réglage
  forcé ne fait rien, sinon `feed.updateSettings((s) => item.step(s, dir, wrap))` ; corps = `configLines(snap.settings, snap.forced, …)`,
  défilement `max(0, configItemLine(cursor) - height + 1)`. `footerLine` gagne `['c', 'config']` avant `?` ; le pied du
  détail aussi.
- Ruling (spec §6) : touche `c` (libre).

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/config-lines.test.ts
it('groupes dans l’ordre, valeurs par défaut, sélection teintée', () => {
  const lines = configLines(defaultSettings(), {}, 0, 100, 'C:/u/.neural-grid/config.json')
  const t = lines.map((l) => l.map((s) => s.text).join(''))
  expect(t[0]).toContain('CONFIGURATION  C:/u/.neural-grid/config.json')
  const groups = ['SESSIONS', 'CLAUDE', 'AFFICHAGE', 'JOURNAL'].map((g) => t.indexOf(g))
  expect(groups.every((v, i) => v > 0 && (i === 0 || v > groups[i - 1]))).toBe(true)
  expect(t[configItemLine(0)]).toMatch(/^ ▸ Suivi automatique\s+oui/)
  expect(lines[configItemLine(0)].every((s) => s.bg === SELECTED_BG)).toBe(true)
  expect(t.find((l) => l.includes('Rétention'))).toMatch(/Rétention\s+1 h/)
  expect(t.find((l) => l.includes('Hauteur du graphique'))).toMatch(/auto/)
  expect(t.find((l) => l.includes('Unité de consommation'))).toMatch(/AIU/)
  expect(t.find((l) => l.includes('Lignes conservées'))).toMatch(/Lignes conservées\s+500/)
})
it('réglage forcé par une option', () => {
  const t = configLines(defaultSettings(), { 'sessions.retentionMin': '--retention' }, 0, 100, 'f').map((l) => l.map((s) => s.text).join(''))
  expect(t.find((l) => l.includes('Rétention'))).toContain('forcé par --retention')
})
it('pas : bornes, paliers de rétention, retour au début avec Entrée', () => {
  const item = (p: string) => CONFIG_ITEMS.find((i) => i.path === p)!
  const s = defaultSettings()
  item('sessions.retentionMin').step(s, 1, false); expect(s.sessions.retentionMin).toBe(120)
  s.sessions.retentionMin = 15; item('sessions.retentionMin').step(s, -1, false); expect(s.sessions.retentionMin).toBe(15)
  item('display.chartRows').step(s, 1, false); expect(s.display.chartRows).toBe(2)
  s.display.chartRows = 16; item('display.chartRows').step(s, 1, false); expect(s.display.chartRows).toBe(16)
  item('display.chartRows').step(s, 1, true); expect(s.display.chartRows).toBe('auto')
  item('display.logKeep').step(s, 1, false); expect(s.display.logKeep).toBe(600)
  s.display.logKeep = 2000; item('display.logKeep').step(s, 1, false); expect(s.display.logKeep).toBe(2000)
  s.display.logKeep = 100; item('display.logKeep').step(s, -1, false); expect(s.display.logKeep).toBe(100)
  item('display.links').step(s, -1, false); expect(s.display.links).toBe(false)
  item('claude.mode').step(s, 1, true); expect(s.claude.mode).toBe('api')
})

// test/tui/nav.test.ts
it('surcouche de configuration : curseur borné, Échap ferme', () => {
  let s = navReduce(initialNav, { type: 'overlay', which: 'config' }, [])
  expect(s).toMatchObject({ overlay: 'config', configCursor: 0 })
  for (let i = 0; i < 20; i++) s = navReduce(s, { type: 'cfg-move', dir: 1 }, [])
  expect(s.configCursor).toBe(CONFIG_ITEMS.length - 1)
  expect(navReduce(s, { type: 'back' }, []).overlay).toBe('none')
})

// test/tui/keys.test.ts
it('touches de la page de configuration', () => {
  expect(keyToCommand('c', {} as Key)).toEqual({ type: 'overlay', which: 'config' })
  expect(configKeyToCommand('', { leftArrow: true } as Key)).toEqual({ type: 'cfg-change', dir: -1, wrap: false })
  expect(configKeyToCommand('', { return: true } as Key)).toEqual({ type: 'cfg-change', dir: 1, wrap: true })
  expect(configKeyToCommand(' ', {} as Key)).toEqual({ type: 'cfg-change', dir: 1, wrap: true })
  expect(configKeyToCommand('', { escape: true } as Key)).toEqual({ type: 'back' })
  expect(configKeyToCommand('c', {} as Key)).toEqual({ type: 'back' })
  expect(configKeyToCommand('', { upArrow: true } as Key)).toEqual({ type: 'cfg-move', dir: -1 })
})

// test/tui/app.test.tsx
it('c ouvre la configuration ; Entrée écrit ; réglage forcé ignoré ; Échap ferme', () => {
  const feed = fakeFeed({ forced: { 'sessions.retentionMin': '--retention' } })
  const { lastFrame, stdin } = render(<App feed={feed} onQuit={() => {}} />)
  stdin.write('c'); expect(lastFrame()).toContain('CONFIGURATION')
  stdin.write('\r')
  const s = defaultSettings(); feed.updateSettings.mock.calls[0][0](s); expect(s.sessions.autoDiscover).toBe(false)
  stdin.write('\u001B[B'); stdin.write('\u001B[B'); stdin.write('\r') // Rétention, forcée
  expect(feed.updateSettings).toHaveBeenCalledTimes(1)
  stdin.write('\u001B'); expect(lastFrame()).not.toContain('CONFIGURATION')
})
```

(`fakeFeed` accepte des surcharges de l'instantané ; `updateSettings` y est un `vi.fn()`.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement** ; README : touche `c` dans le tableau des touches, liste des réglages de la page.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui README.md
git commit -m "feat(tui): page de configuration (touche c) qui édite config.json" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Tableaux et journal en pleine largeur (spec 5.3)

**Files:**
- Modify: `tui/ui/lines.ts`, `tui/ui/detail-lines.ts` (`toolsLines`, `logLines`, `summaryLines` : EN EXÉCUTION et
  appel de `logLines`), `tui/ui/overview-lines.ts` (`combinedLog`), `tui/ui/app.tsx` (largeur passée)
- Test: `test/tui/detail-lines.test.ts`, `test/tui/overview-lines.test.ts`

**Interfaces:**
- Produces (`tui/ui/lines.ts`) :
  - `export function flexWidth(width: number, fixed: number, min: number): number` — `max(min, width - fixed)`.
  - `export function fitStart(s: string, n: number): string` — comme `fit` mais coupe au début (`'…' + fin`) ; pour les
    chemins.
  - `export const lineWidth = (l: Line): number` — somme des `[...s.text].length`.
  - `compact` déplacé de `overview-lines.ts` vers `lines.ts` et exporté (s'il ne l'est pas déjà après la tâche 14).
- `toolsLines(vm, now, width = 80)` : colonne OUTIL = `flexWidth(width, 42, TW.name)` (CAT 5 + APPELS 8 + ÉCHECS 8 +
  DURÉE MOY. 12 + DERNIER 9) ; ligne des sous-éléments coupée à `width - TW.cat` ; MODÈLES : colonne modèle
  `flexWidth(width, 36, 28)`, ligne coupée à `width` ; FICHIERS ÉDITÉS : chemin `fitStart(path, width - 6)`.
- `logLines(vm, width = 80)` : texte coupé à `width - 11` (heure 9 + icône 2). `combinedLog` : texte coupé à
  `width - (10 + W.logName + 4)`. EN EXÉCUTION : libellé coupé à `width - 2 - longueur de la durée`.
- Le tableau SKILLS de la tâche 14 utilise `flexWidth` (même résultat, minimum 28).
- Sous la largeur où le minimum s'applique, comportement actuel (Ink coupe la ligne) — spec 5.3.

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/detail-lines.test.ts
const LONG = 'mcp-server-with-a-very-long-name::tool_name_that_is_long_too' // 60 caractères
it('OUTILS : le nom prend la largeur restante, coupé avec … sinon, aucune ligne trop large', () => {
  const vm = detail({ tools: [tool({ group: LONG })], models: [model({ model: 'claude-opus-5-5-a-very-long-model-id-for-tests' })], files: [{ path: 'C:/very/long/path/to/some/deep/folder/file-name.ts', edits: 3 }] })
  expect(toolsLines(vm, NOW, 160).map(text).join('\n')).toContain(LONG)
  const at80 = toolsLines(vm, NOW, 80)
  expect(at80.map(text).find((l) => l.includes('mcp-server'))).toMatch(/…/)
  for (const w of [80, 120, 200]) for (const l of toolsLines(vm, NOW, w)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
  const file = toolsLines(vm, NOW, 40).map(text).find((l) => l.includes('file-name.ts'))!
  expect(file).toMatch(/^\s+3 {2}….*file-name\.ts$/)
})
it('journal : texte jusqu’au bord, coupé avec …', () => {
  const long = 'COMMAND ' + 'x'.repeat(150)
  const vm = detail({ events: [ev(long)] })
  const [l100] = logLines(vm, 100)
  expect(lineWidth(l100)).toBe(100); expect(text(l100).endsWith('…')).toBe(true)
  expect(text(logLines(vm, 200)[0])).toContain(long)
})

// test/tui/overview-lines.test.ts
it('journal combiné : aucune ligne plus large que le terminal', () => {
  const vm = overview({ log: [{ ...overview().log[0], text: { icon: '❯', tone: 'command', text: 'COMMAND ' + 'y'.repeat(200), error: false } }] })
  for (const l of overviewLines(vm, 100, 'web', 40)) if (text(l).includes('yyy')) expect(lineWidth(l)).toBe(100)
})
```

(`text`, `tool`, `model`, `ev` : petites fabriques locales ou de `test/tui/fixtures.ts`.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui/detail-lines.test.ts test/tui/overview-lines.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** les largeurs ci-dessus ; `app.tsx` passe `width` à `toolsLines` et `logLines`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui
git commit -m "feat(tui): tableaux du détail et journaux en pleine largeur" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Graphique des tokens plus haut (spec 5.4)

**Files:**
- Modify: `tui/ui/overview-lines.ts` (`tokenGraph`, `Budget`, `budget`, `overviewLines`), `tui/ui/detail-lines.ts`
  (`summaryLines`), `tui/view-model.ts` (`OverviewVM`), `tui/ui/app.tsx`, `test/tui/fixtures.ts`
- Test: `test/tui/overview-lines.test.ts`, `test/tui/detail-lines.test.ts`

**Interfaces:**
- Consumes: `Settings.display.chartRows`, `ChartRows` (tâche 1) ; `FeedSnapshot.settings` (tâche 4).
- Produces :
  - `tokenGraph(series: number[], width: number, rows: number): Line[]` — `rows` = nombre total de lignes (barres +
    axe) ; `1` → sparkline (inchangé) ; `≥ 2` → `rows - 1` lignes de barres puis l'axe titré. Graduations : maximum sur la
    première ligne (inchangé) ; si `rows - 1 ≥ 5`, graduation intermédiaire sur la ligne `r = floor((rows - 1) / 2)`,
    valeur `max × (rows - 1 - r) / (rows - 1)`, même format (`fit(compact(v), GUTTER - 2, 'right') + ' ┤'`).
  - `OverviewVM.chartRows: ChartRows` (de `snap.settings.display.chartRows` ; fixture : `'auto'`).
  - `Budget.graphRows: number`. Cible `target = chartRows === 'auto' ? 12 : chartRows`. Part de base
    `base = min(4, target)` à la place actuelle du graphique dans les priorités (`left ≥ base ? base : left ≥ 1 ? 1 : 0`) ;
    après les sessions supplémentaires, si la part de base est entière, le graphique grandit de
    `min(target - base, max(0, left - 1 - LOG_LINES))` : le journal garde toujours au moins `LOG_LINES` lignes avant
    que le graphique grandisse, et le graphique est le premier à rétrécir. Sans `height` : `min(4, target)` en `auto`,
    `target` sinon.
  - `export function detailChartRows(setting: ChartRows, termRows: number): number` — `auto` →
    `min(10, max(4, floor(termRows / 5)))`, sinon la valeur.
  - `summaryLines(vm, now, width = 80, chartRows = 4)` ; `app.tsx` passe `detailChartRows(snap.settings.display.chartRows, termRows)`.
- Les tests existants du budget qui fixent un nombre de lignes de journal à une hauteur donnée ne changent que si la
  croissance du graphique les touche (la règle « au moins `LOG_LINES` lignes de journal » est gardée).

- [ ] **Step 1: Write the failing tests**

```ts
// test/tui/overview-lines.test.ts
it('graphique de 9 lignes : maximum, graduation du milieu, axe', () => {
  const g = tokenGraph(SERIES, 80, 9)
  expect(g).toHaveLength(9)
  expect(g[0][0].text).toBe('   48k ┤')
  expect(g[4][0].text).toBe('   24k ┤')
  expect(g[1][0].text).toBe('       │')
  expect(g[8].map((s) => s.text).join('')).toContain('TOKENS/MIN · 10 DERNIÈRES MIN')
})
const graphRows = (t: string[]) => t.findIndex((l) => l.includes('TOKENS/MIN')) - t.findIndex((l) => l.includes('┤')) + 1
it('auto : 12 lignes sur un terminal haut, sans dépasser la hauteur', () => {
  const t = overviewLines(overview(), 120, 'web', 60).map((l) => l.map((s) => s.text).join(''))
  expect(graphRows(t)).toBe(12); expect(t.length).toBeLessThanOrEqual(60)
})
it('auto : terminal bas, le graphique reste à 4 lignes (le journal garde LOG_LINES)', () => {
  const t = overviewLines(overview(), 120, 'web', 20).map((l) => l.map((s) => s.text).join(''))
  expect(graphRows(t)).toBe(4)
})
it('valeur fixe : 2 lignes ; 16 lignes rétrécit sur un terminal étroit et bas', () => {
  const two = overviewLines(overview({ chartRows: 2 }), 120, 'web', 60).map((l) => l.map((s) => s.text).join(''))
  expect(graphRows(two)).toBe(2)
  const small = overviewLines(overview({ chartRows: 16 }), 60, 'web', 20)
  const t = small.map((l) => l.map((s) => s.text).join(''))
  expect(small.length).toBeLessThanOrEqual(20)
  expect(t.some((l) => l.includes('api-server')) && t.some((l) => l.includes('web-ui'))).toBe(true)
  for (const l of small.filter((l) => /[┤│]/.test(l[0]?.text ?? ''))) expect(lineWidth(l)).toBeLessThanOrEqual(60)
})

// test/tui/detail-lines.test.ts
it('hauteur du graphique du détail selon le terminal', () => {
  expect([detailChartRows('auto', 24), detailChartRows('auto', 40), detailChartRows('auto', 100), detailChartRows(6, 24)]).toEqual([4, 8, 10, 6])
  const t = summaryLines(detail(), NOW, 100, 8).map((l) => l.map((s) => s.text).join(''))
  expect(graphRows(t)).toBe(8)
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/tui/overview-lines.test.ts test/tui/detail-lines.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** ; vérifier à la main `pnpm tui --demo` sur un terminal de 60 lignes puis de 24.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/tui` puis `pnpm test` et `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui test/tui
git commit -m "feat(tui): graphique des tokens à hauteur adaptée et réglable, graduation intermédiaire" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Chemin principal et ligne des appels d'outils (spec 5.5, données)

**Files:**
- Create: `shared/links.ts`
- Modify: `shared/types.ts` (événement `tool`), `electron/classify.ts`, `electron/normalize.ts`, `electron/watcher.ts`
  (deux appels à `createContext`), `electron/claudeCode.ts` (`ClaudeParser`), `electron/vscodeChat.ts` (`VsChatParser.response`)
- Test: `test/core.test.ts`, `test/claudeCode.test.ts`, `test/vscodeChat.test.ts`

**Interfaces:**
- Produces :
  - Événement `tool` : `path?: string` (chemin absolu du fichier principal de l'appel, lecture comprise) et
    `line?: number` (entier ≥ 1).
  - `shared/links.ts` : `export function isAbsolutePath(p: string): boolean` — `^[A-Za-z]:[\\/]`, `^\\\\` (UNC) ou `^/`.
  - `electron/classify.ts` :
    - `Classified` gagne `path?: string` (tel que donné, peut être relatif) et `line?: number`.
    - `export function resolvePath(p: string, cwd: string): string | undefined` — absolu → tel quel ; commence par `~`
      → `undefined` ; relatif avec `cwd` non vide → joint avec le séparateur de `cwd` (`\` s'il en contient un, sinon
      `/`), segments `.` retirés et `..` résolus ; sans `cwd` → `undefined`.
    - `export function withPaths(c: Classified, cwd: string): Classified` — résout `path` (retiré s'il ne se résout pas)
      et chaque entrée de `files` (gardée telle quelle si elle ne se résout pas).
    - `classifyTool` : éditions → `path = files[0]` ; `str_replace_based_edit_tool` → `path`, et `line = view_range[0]`
      pour `view` ; lectures : `path` seulement pour `view`, `read`, `read_file` (`a.path ?? a.file_path`), jamais pour
      `grep`, `rg`, `glob`, `ls`, `list_dir`, `find`, recherches ; `line` = `a.offset` (Claude `Read`) sinon
      `a.view_range[0]` (Copilot `view`), entier ≥ 1 seulement. Commandes, web, MCP, skills : pas de chemin.
  - `NormalizeContext.cwd: string` ; `createContext(sessionId, mcpServers, cwd = '')` ; `session.start` / `session.resume`
    mettent à jour `ctx.cwd` ; `tool.execution_start` passe par `withPaths(…, ctx.cwd)` (l'événement de fin reprend les
    mêmes infos). `watcher.ts` passe `t.info.cwd`.
  - `ClaudeParser` retient le premier `cwd` vu (fil principal ou sous-agent) et applique `withPaths`.
  - `VsChatParser` : `export function vsToolPath(p: unknown): { path?: string; line?: number }` — seulement pour les
    `toolId` (préfixe `copilot_` retiré) qui commencent par `readFile`, `readNotebook`, `viewImage`, `replaceString`,
    `multiReplaceString`, `applyPatch`, `insertEdit`, `editFile`, `editNotebook`, `createFile` : première clé `file:` de
    `invocationMessage.uris`, sinon de `pastTenseMessage.uris` ; chemin = `decodeURIComponent(url.pathname)` sans le `/`
    initial devant une lettre de lecteur (`/c:/x` → `c:/x`), hôte non vide → `//hôte/chemin` ; requête ignorée ;
    `line` = premier nombre du fragment (`#12-40` → 12). Fusionné dans `info` ; `files` n'est pas rempli (comptes
    inchangés).
- Point de la spec §7 « quels outils exposent une ligne » : Copilot CLI `view` (`view_range`), Claude Code `Read`
  (`offset`), VS Code `readFile` (fragment de l'URI) ; aucun outil d'édition n'en donne.

- [ ] **Step 1: Write the failing tests**

```ts
// test/core.test.ts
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
it('normalize : chemin relatif d’un patch résolu sur le cwd de la session, aussi à la fin de l’appel', () => {
  const ctx = createContext('s', [])
  normalize({ type: 'session.start', data: { context: { cwd: 'C:\\repo' } } }, ctx)
  const start = normalize({ type: 'tool.execution_start', data: { toolName: 'apply_patch', toolCallId: 'c1', arguments: '*** Update File: src/a.ts' } }, ctx)
  expect(start).toMatchObject({ path: 'C:\\repo\\src\\a.ts', files: ['C:\\repo\\src\\a.ts'] })
  expect(normalize({ type: 'tool.execution_complete', data: { toolCallId: 'c1' } }, ctx)).toMatchObject({ path: 'C:\\repo\\src\\a.ts' })
})

// test/claudeCode.test.ts
it('Read relatif : chemin absolu sur le cwd et ligne de départ', () => {
  const p = new ClaudeParser('cc:1')
  p.parse(JSON.stringify({ type: 'user', cwd: '/home/u/r', message: { content: 'go' }, timestamp: ISO }))
  const out = p.parse(JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/x.ts', offset: 5 } }] }, timestamp: ISO }))
  expect(out.find((e) => e.kind === 'tool')).toMatchObject({ path: '/home/u/r/src/x.ts', line: 5 })
})

// test/vscodeChat.test.ts
it('vsToolPath : URI de lecture avec ligne, édition, recherche sans chemin', () => {
  expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file:///c%3A/r/a%20b.ts#12-40': {} } } })).toEqual({ path: 'c:/r/a b.ts', line: 12 })
  expect(vsToolPath({ toolId: 'copilot_applyPatch', pastTenseMessage: { uris: { 'file:///home/u/a.ts': {} } } })).toEqual({ path: '/home/u/a.ts' })
  expect(vsToolPath({ toolId: 'copilot_readFile', invocationMessage: { uris: { 'file:///c%3A/s/SKILL.md?vscodeLinkType%3Dskill': {} } } })).toEqual({ path: 'c:/s/SKILL.md' })
  expect(vsToolPath({ toolId: 'copilot_findTextInFiles', invocationMessage: { uris: { 'file:///c%3A/r/a.ts': {} } } })).toEqual({})
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/core.test.ts test/claudeCode.test.ts test/vscodeChat.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** ; `isAbsolutePath` est partagé par `resolvePath` (et par `vscodeUrl` à la tâche 9).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/core.test.ts test/claudeCode.test.ts test/vscodeChat.test.ts` puis `pnpm test` et `pnpm typecheck`
Expected: PASS (les comptes de fichiers et d'éditions existants restent verts).

- [ ] **Step 5: Commit**

```bash
git add shared electron test
git commit -m "feat(sources): chemin absolu et ligne du fichier principal de chaque appel d'outil" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Liens vers VS Code dans la TUI et le dashboard (spec 5.5, affichage)

**Files:**
- Modify: `shared/links.ts`, `tui/ui/lines.ts` (`Seg`), `tui/ui/line-view.tsx`, `shared/activity.ts` (`RunningItem`),
  `tui/view-model.ts` (`LogLine`, `DetailVM.files`), `tui/ui/detail-lines.ts`, `tui/ui/overview-lines.ts`
  (`combinedLog`), `tui/ui/app.tsx`, `src/hud/log.ts`, `src/net/graph.ts` (historique, feuilles de fichiers),
  `src/main.ts`, `src/style.css`, `shared/types.ts` (`NeuralApi.openFile`), `electron/preload.ts`, `electron/main.ts`,
  `README.md`
- Test: `test/links.test.ts`, `test/tui/app.test.tsx`, `test/tui/detail-lines.test.ts`, `test/tui/view-model.test.ts`,
  `test/log.test.ts` (nouveau)

**Interfaces:**
- Consumes: `path`, `line` sur `tool` (tâche 8) ; `Settings.display.links` (tâche 1) ; `FeedSnapshot.settings` (tâche 4).
- Produces :
  - `export function vscodeUrl(path: unknown, line?: unknown): string | null` (`shared/links.ts`) — `null` si `path`
    n'est pas une chaîne absolue (`isAbsolutePath`) ; `\` → `/` ; chaque segment encodé par `encodeURIComponent` sauf
    une lettre de lecteur `X:` ; UNC → `vscode://file//serveur/partage/…` ; POSIX → sans le `/` initial ;
    `:<ligne>` seulement si `line` est un entier ≥ 1.
  - `Seg.link?: string` (URL déjà construite) ; `export function osc8(url: string, text: string): string` →
    `` `\x1b]8;;${url}\x07${text}\x1b]8;;\x07` `` dans `line-view.tsx` ; `LineView` gagne `links?: boolean` (défaut
    `true`) : avec lien et `links`, le texte rendu est `osc8(s.link, s.text)`, sinon `s.text`. Les fonctions de lignes
    ne mesurent que `s.text` : la séquence n'entre jamais dans les largeurs.
  - `RunningItem.path?`, `RunningItem.line?` repris du `tool start`.
  - `export function eventLink(e?: NeuralEvent): string | undefined` (`tui/view-model.ts`) — `vscodeUrl(e.path, e.line)`
    pour un `tool` qui a un chemin. `LogLine.link?: string` ; `DetailVM.files[i].link?: string`.
  - Segments liés : texte des lignes de journal (vue globale, détail, journal complet), chemin de FICHIERS ÉDITÉS,
    libellé des éléments EN EXÉCUTION. `app.tsx` : `links={snap.settings.display.links}`.
  - Dashboard : `export function formatLogLine(e: NeuralEvent, store: Store): string | null` extrait d'`EventLog`
    (`src/hud/log.ts`) ; pour un `tool` avec chemin absolu, `.msg` porte `class="msg file"`, `data-path` et
    `data-line` (échappés). Historique du Node Inspector : entrées `link?: { path: string; line?: number }` pour les
    appels avec chemin, rendues avec `data-path`/`data-line` ; nœud feuille d'un fichier édité : `GNode.path` (chemin
    complet) et titre avec `data-path`. Un écouteur délégué dans `src/main.ts` appelle
    `api?.openFile(el.dataset.path, el.dataset.line ? Number(el.dataset.line) : undefined)` ; CSS :
    `[data-path] { cursor: pointer }`, souligné au survol.
  - `NeuralApi.openFile(path: string, line?: number): void` (canal `neural:open-file`) ; le processus principal fait
    `const url = vscodeUrl(p, l); if (url) void shell.openExternal(url)` — rien d'autre n'est jamais ouvert.
- Point de la spec §7 « Ink mesure-t-il OSC 8 ? » : oui en Ink 6.8 (séquences OSC conservées par `sanitize-ansi.js`,
  largeur par `string-width` 8 qui les retire, troncature qui referme le lien) — vérifié pendant la rédaction avec
  ink-testing-library ; le test de la Step 1 le fige.

- [ ] **Step 1: Write the failing tests**

```ts
// test/links.test.ts
it('vscodeUrl : Windows, POSIX, UNC, encodage, ligne', () => {
  expect(vscodeUrl('C:\\r\\a b\\é#.ts', 12)).toBe('vscode://file/C:/r/a%20b/%C3%A9%23.ts:12')
  expect(vscodeUrl('/home/u/x.ts')).toBe('vscode://file/home/u/x.ts')
  expect(vscodeUrl('\\\\srv\\share\\x.ts')).toBe('vscode://file//srv/share/x.ts')
  expect(vscodeUrl('c:/r/a.ts', 0)).toBe('vscode://file/c:/r/a.ts')
  expect(vscodeUrl('C:\\a.ts', '3')).toBe('vscode://file/C:/a.ts')
  expect(vscodeUrl('C:\\a.ts', 2.5)).toBe('vscode://file/C:/a.ts')
})
it('vscodeUrl rejette ce qui n’est pas un chemin absolu', () => {
  for (const p of ['src/a.ts', 42, null, 'vscode://file/x', 'https://evil.example/x', 'file:///c:/x']) expect(vscodeUrl(p)).toBeNull()
})

// test/tui/app.test.tsx
const strip = (s: string) => stripVTControlCharacters(s)
it('LineView : lien OSC 8 autour du texte visible, rien sans liens', () => {
  const seg = { text: 'a.ts', link: 'vscode://file/C:/a.ts' }
  expect(render(<LineView lines={[[seg]]} />).lastFrame()).toContain('\u001b]8;;vscode://file/C:/a.ts\u0007a.ts\u001b]8;;\u0007')
  expect(render(<LineView lines={[[seg]]} links={false} />).lastFrame()).toBe('a.ts')
})
it('LineView : un lien tronqué garde la largeur visible du terminal', () => {
  const line = [{ text: 'AB ' }, { text: 'y.ts-very-long-name-here', link: 'vscode://file/C:/x/y.ts' }, { text: ' tail-xxxxxxxxxxxx' }]
  const f = render(<Box width={20}><LineView lines={[line]} /></Box>).lastFrame()!
  expect([...strip(f)].length).toBe(20)
})

// test/tui/detail-lines.test.ts
it('FICHIERS, journal et éléments en cours portent le lien ; sans chemin, pas de lien', () => {
  const vm = detail({ files: [{ path: 'C:\\r\\src\\a.ts', edits: 2, link: 'vscode://file/C:/r/src/a.ts' }], events: [toolEvent({ path: 'C:\\r\\a.ts', line: 12 }), toolEvent({})] })
  expect(toolsLines(vm, NOW, 100).flat().find((s) => s.text.includes('a.ts'))?.link).toBe('vscode://file/C:/r/src/a.ts')
  const log = logLines(vm, 100)
  expect(log.flat().filter((s) => s.link).map((s) => s.link)).toEqual(['vscode://file/C:/r/a.ts:12'])
})

// test/tui/view-model.test.ts
it('journal de la vue globale : lien vers le fichier de l’appel', () => {
  expect(overviewVM(snapWithToolEvent({ path: '/r/a.ts', line: 3 }), NOW).log.at(-1)?.link).toBe('vscode://file/r/a.ts:3')
})

// test/log.test.ts
it('formatLogLine : attributs de lien échappés, rien sans chemin', () => {
  const store = new Store()
  expect(formatLogLine(toolEvent({ path: 'C:\\r\\"a".ts', line: 3 }), store)).toContain('data-path="C:\\r\\&quot;a&quot;.ts" data-line="3"')
  expect(formatLogLine(toolEvent({}), store)).not.toContain('data-path')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/links.test.ts test/log.test.ts test/tui`
Expected: FAIL.

- [ ] **Step 3: Implement** ; README : liens cliquables (TUI : terminal compatible OSC 8, réglage « Liens vers les
fichiers » pour les autres ; dashboard : clic sur un nom de fichier) ; VS Code seulement.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/links.test.ts test/log.test.ts test/tui` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS. Manuel : dans Windows Terminal, `pnpm tui`, Ctrl+clic sur un fichier du journal → VS Code ouvre le
fichier à la ligne ; dans le dashboard, clic sur une ligne d'édition du flux → même résultat ; colonnes alignées.

- [ ] **Step 5: Commit**

```bash
git add shared tui src electron test README.md
git commit -m "feat(liens): noms de fichiers ouverts dans VS Code depuis la TUI (OSC 8) et le dashboard" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Sous-agents en cours et terminés (spec 5.6)

**Files:**
- Create: `src/hud/subagents.ts`
- Modify: `src/state.ts` (`SessionState.agents`, `apply`), `src/derive.ts`, `src/net/graph.ts` (usages de `agents` et
  `agentCalls`, `describe` du nœud `core`), `src/hud/hud.ts` (usage de `agents`), `tui/view-model.ts` (`DetailVM`),
  `tui/ui/detail-lines.ts` (`summaryLines`), `src/style.css`
- Test: `test/derive.test.ts`, `test/tui/detail-lines.test.ts`, `test/subagents.test.ts`

**Interfaces:**
- Consumes: `RunningItem.path` (tâche 9) ; `compact`, `flexWidth`, `lineWidth` (tâche 6).
- Produces (`src/state.ts`) :
  - `export interface SubagentRec { id: string; name: string; model: string; start: number; end: number | null; tokens: number; calls: number; last: number }`
  - `SessionState.agents: Map<string, SubagentRec>` (remplace `Map<string, string>`) ; `agentCalls` supprimé
    (remplacé par `rec.calls`). Règles : `subagent start` → enregistrement créé ou complété (nom, modèle si fourni,
    `start = min(start, ts)`, `end = null`) ; `subagent end` → `end = ts` ; `tool start` avec `agentId` → `calls++` ;
    `usage` avec `agentId` → `tokens += input + output`, `model` repris s'il est vide ; un `agentId` inconnu sur `tool`
    ou `usage` crée l'enregistrement (`name: 'agent'`, `start: ts`) ; `last = max(last, ts)` ; au plus 200
    enregistrements (le plus ancien terminé retiré).
  - Usages mis à jour : `hud.ts` (`s.agents.get(id)?.name ?? 'agent'`), `graph.ts` (nom, `agentCalls` → `rec.calls`).
- Produces (`src/derive.ts`) :
  - `export const SUBAGENT_ROWS = 8`
  - `export interface SubagentRow { id: string; name: string; model: string; running: boolean; durationMs: number; calls: number; tokens: number; current: RunningItem | null }`
  - `export function subagentList(s: SessionState, now: number, max = SUBAGENT_ROWS): { rows: SubagentRow[]; hiddenDone: number }`
    — `running = end === null && !s.info?.dormant` ; durée `(end ?? now) - start` ; `current` = l'élément en cours le plus
    récent de `s.activity.list(now)` avec cet `agentId` et `kind !== 'subagent'`. Ordre : actifs par début décroissant,
    puis terminés par fin décroissante. Tous les actifs sont montrés ; les terminés remplissent jusqu'à
    `max(0, max - actifs)` ; `hiddenDone` = terminés non montrés.
- Produces (TUI) : `DetailVM.subagents: { rows: SubagentRow[]; hiddenDone: number }` ; dans `summaryLines`, section
  `SOUS-AGENTS` juste après `EN EXÉCUTION` (`(aucun)` si vide). Ligne :
  `◈ ` + nom (`fit`, 20) + modèle (`fit`, 18, seulement si `width ≥ 100`) + état (`fit`, 17 : `en cours <durée>` ou
  `terminé <durée>`) + `fit('<n> appels', 11, 'right')` + `fit('<compact> tokens', 14, 'right')` + trois espaces + élément en
  cours (`RUN_ICON[kind] + ' ' + label`, coupé à la place restante, lié si `path`, omis sous 10 caractères). Actif : état
  en `C.working`, nom en gras ; terminé : tous les segments `dim` en `C.label`. Puis `+<n> terminés` (`C.label`) si
  `hiddenDone`. Sous 63 colonnes, le nom rétrécit (`flexWidth(width, 43, 8)`). Le compteur « sous-agents » de
  OPÉRATIONS reste.
- Produces (dashboard) : `export function subagentsHtml(list: { rows: SubagentRow[]; hiddenDone: number }, now: number): string`
  (`src/hud/subagents.ts`) — `<h3>SOUS-AGENTS · n</h3>` puis une ligne par sous-agent avec les mêmes colonnes (classe
  `run` ou `done`), élément en cours avec `data-path` s'il a un chemin, `+n terminés` ; tout texte échappé ; chaîne vide
  sans sous-agent. Ajouté à la fin du `describe` du nœud `core` (Node Inspector).
- Ruling (spec §6) : N = 8 ; un actif n'est jamais masqué ; l'élément en cours s'affiche comme dans EN EXÉCUTION (icône
  et libellé, sans le nom brut de l'outil).

- [ ] **Step 1: Write the failing tests**

```ts
// test/derive.test.ts
describe('sous-agents', () => {
  it('enregistrement : nom, modèle, appels, tokens, début et fin', () => {
    const s = new SessionState('cc:1', 0)
    s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T, phase: 'start', agentId: 'a1', name: 'explore', model: 'claude-haiku-4-5' })
    s.apply(toolStart('c1', { agentId: 'a1' }, T + 1000)); s.apply(toolStart('c2', { agentId: 'a1' }, T + 2000))
    s.apply(usage({ input: 1000, output: 200, agentId: 'a1' }, T + 3000))
    s.apply(usage({ input: 50, output: 5 }, T + 3000))
    s.apply({ kind: 'subagent', sessionId: 'cc:1', ts: T + 134_000, phase: 'end', agentId: 'a1', name: 'explore' })
    expect(s.agents.get('a1')).toMatchObject({ name: 'explore', model: 'claude-haiku-4-5', calls: 2, tokens: 1200, start: T, end: T + 134_000 })
  })
  it('agentId vu avant son démarrage : créé puis complété, début le plus ancien', () => {
    const s = new SessionState('abc', 0)
    s.apply(toolStart('c1', { agentId: 'zz' }, T))
    expect(s.agents.get('zz')).toMatchObject({ name: 'agent', start: T, calls: 1 })
    s.apply({ kind: 'subagent', sessionId: 'abc', ts: T + 5000, phase: 'start', agentId: 'zz', name: 'review' })
    expect(s.agents.get('zz')).toMatchObject({ name: 'review', start: T })
  })
  it('liste : actifs d’abord, terminés les plus récents, reste résumé, élément en cours', () => {
    const s = sessionWith({ running: 3, done: 10, now: NOW }) // un appel de commande ouvert dans le plus récent actif
    const { rows, hiddenDone } = subagentList(s, NOW)
    expect(rows).toHaveLength(8); expect(hiddenDone).toBe(5)
    expect(rows.slice(0, 3).every((r) => r.running)).toBe(true)
    expect(rows[0].durationMs).toBeLessThanOrEqual(rows[1].durationMs) // actifs : début le plus récent d'abord
    expect(rows[0].current).toMatchObject({ kind: 'command', label: 'pnpm test' })
  })
})

// test/tui/detail-lines.test.ts
it('section SOUS-AGENTS après EN EXÉCUTION : actif, terminé atténué, reste résumé', () => {
  const vm = detail({ subagents: { rows: [
    { id: 'a1', name: 'explore', model: 'claude-haiku-4-5', running: true, durationMs: 134_000, calls: 38, tokens: 1_200_000, current: { id: 'c1', kind: 'command', category: 'command', label: 'pnpm test', since: NOW - 5000, agentId: 'a1' } },
    { id: 'a2', name: 'review', model: 'claude-opus-5-5', running: false, durationMs: 302_000, calls: 12, tokens: 300_000, current: null }
  ], hiddenDone: 5 } })
  const lines = summaryLines(vm, NOW, 120)
  const t = lines.map((l) => l.map((s) => s.text).join(''))
  const i = t.indexOf('SOUS-AGENTS')
  expect(i).toBeGreaterThan(t.indexOf('EN EXÉCUTION'))
  expect(t[i + 1]).toMatch(/^◈ explore\s+claude-haiku-4-5\s+en cours 2m 14s\s+38 appels\s+1\.2M tokens\s+❯ pnpm test$/)
  expect(t[i + 2]).toMatch(/^◈ review\s+claude-opus-5-5\s+terminé 5m 02s\s+12 appels\s+300k tokens/)
  expect(lines[i + 2].every((s) => s.dim)).toBe(true)
  expect(t[i + 3]).toBe('+5 terminés')
  for (const w of [60, 80, 120]) for (const l of summaryLines(vm, NOW, w).slice(i, i + 3)) expect(lineWidth(l)).toBeLessThanOrEqual(w)
})

// test/subagents.test.ts
it('subagentsHtml : colonnes, échappement, vide sans sous-agent', () => {
  const html = subagentsHtml({ rows: [{ id: 'a1', name: '<b>x</b>', model: 'm', running: true, durationMs: 134_000, calls: 38, tokens: 1_200_000, current: null }], hiddenDone: 2 }, NOW)
  expect(html).toContain('SOUS-AGENTS · 1'); expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
  expect(html).toContain('en cours 2m 14s'); expect(html).toContain('38 appels'); expect(html).toContain('1.2M tokens'); expect(html).toContain('+2 terminés')
  expect(subagentsHtml({ rows: [], hiddenDone: 0 }, NOW)).toBe('')
})
```

(`toolStart`, `usage`, `sessionWith` : fabriques locales au fichier de test.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm exec vitest run test/derive.test.ts test/subagents.test.ts test/tui/detail-lines.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** ; vérification visuelle : `pnpm build`, `pnpm demo`, Node Inspector d'une session avec
sous-agents (capture) ; `pnpm tui --demo`, détail d'une session.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm exec vitest run test/derive.test.ts test/subagents.test.ts test/tui` puis `pnpm test`, `pnpm typecheck` et `pnpm build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src tui test
git commit -m "feat(sous-agents): liste des sous-agents en cours et terminés dans le détail TUI et le Node Inspector" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
