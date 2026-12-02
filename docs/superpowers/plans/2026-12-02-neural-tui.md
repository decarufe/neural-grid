# NEURAL//GRID TUI : plan d'implémentation

> **Pour les agents qui exécutent ce plan :** SOUS-SKILL REQUIS : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans, pour exécuter le plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`) pour le suivi.

**Objectif :** une application terminal (`pnpm tui`) qui montre d'un coup d'œil toutes les sessions d'agents Copilot en cours (état, attente de réponse, progression, crédits, travaux en exécution) et permet d'ouvrir le détail d'une session.

**Architecture :** la collecte et l'agrégation existent déjà sans Electron : `SessionManager` (`electron/watcher.ts`) émet vers un `WatcherSink`, et `Store` / `AlertManager` / `NotificationCenter` (`src/`) n'utilisent ni le DOM ni Electron. La TUI branche ce même pipeline dans un `Feed` sans interface. Des fonctions pures construisent ensuite des view-models, puis des lignes de texte stylées, et Ink affiche ces lignes. Les calculs aujourd'hui enfermés dans le HUD (`src/hud/hud.ts`, `src/hud/log.ts`, `src/hud/charts.ts`) sont extraits dans des modules purs, partagés par le HUD et la TUI.

**Stack technique :** TypeScript strict, Node 26, Ink 6 + React 19 (rendu terminal), `ink-testing-library` 4, `tsx` 4 (exécution), Vitest 3.

**Spec :** pas de document de conception. Ce plan part de la demande du 2026-12-02 (« extraire les informations utiles du dashboard pour une TUI : vue globale de tous les agents en exécution, puis détail au besoin ») et du README (section « Source des données »). Les choix de conception sont fixés dans la section ci-dessous.

## Décisions de conception

- **Deux niveaux de navigation.** La *vue globale* liste une ligne par session, avec les totaux. Le *détail d'une session* a trois onglets : Résumé, Outils, Journal. Deux surcouches s'ajoutent : notifications et aide.
- **Ce qu'on garde du dashboard :** crédits AIU, premium, rythme et projection ; attente de permission ou de question (alerte) ; état de la session ; progression, ETA, coût projeté ; estimation globale autopilot ; travaux en exécution (◈ sous-agents, ❯ commandes, ⚙ outils) ; todos ; plan ; outils (nombre, échecs, durée) ; modèles ; tokens et contexte ; opérations (appels, fichiers, lignes +/-) ; CPU/RAM ; durées de compilation et de tests ; journal ; notifications.
- **Ce qu'on laisse de côté :** graphe 3D, courbes canvas, sons (remplacés par la cloche du terminal pour les alertes critiques), panneau de réglages, choix des sessions épinglées ou masquées (ces choix vivent dans le `localStorage` de l'app Electron).
- **Pas de bascule automatique en démo.** Sans session, la TUI affiche un état vide. La démo ne démarre qu'avec `--demo` ou la touche `d`.
- **Estimation par le modèle désactivée par défaut** (`--ai-estimate` pour l'activer). Sinon, la TUI et l'app Electron ouvertes en même temps paieraient chacune leurs propres appels.
- **Le rendu passe par des fonctions pures** `…Lines(vm, width): Line[]`. Les composants Ink se contentent d'afficher des lignes, et la troncature en largeur est confiée à Ink (`wrap="truncate-end"`).

## Contraintes globales

- Gestionnaire de paquets : **pnpm uniquement** (`pnpm add`, `pnpm dlx`), jamais `npm` ni `npx`. Le lockfile est `pnpm-lock.yaml`. Ne pas toucher `package-lock.json`.
- `pnpm-workspace.yaml` contient des valeurs `allowBuilds` non renseignées (« set this to true or false »). Si `pnpm add` le signale pour `esbuild` (dépendance de `tsx`), mettre `esbuild: true`.
- La TUI ne lit le disque qu'en lecture seule et n'ouvre aucun port réseau, comme l'app.
- Textes de l'interface en français, avec les accents. Les identifiants de code restent en anglais.
- Couleurs : les mêmes valeurs hexadécimales que le dashboard (`PALETTE`, `CAT_COLOR` dans `src/state.ts`). Alerte `#ff2a4a`, en cours `#39ff88`, attente `#ffb300`, terminé `#00f0ff`, inactif `#9fb3c8`.
- Terminal cible : Windows Terminal ou tout terminal UTF-8 avec couleurs 24 bits.
- Messages de commit : Conventional Commits en français, comme l'historique (`feat(tui): …`).
- Chaque tâche se termine par `pnpm test` et `pnpm typecheck` au vert.

## Points d'attention en revue

1. **Terminal étroit (< 80 colonnes) :** aucune ligne ne dépasse la largeur. Les colonnes secondaires disparaissent, rien ne passe à la ligne. Test dans la tâche 5.
2. **Session qui disparaît pendant qu'on regarde son détail** (rétention dépassée, fichier supprimé) : retour à la vue globale, sans plantage. Tests dans les tâches 4 et 5.
3. **Rejeu massif au démarrage** (des milliers d'événements d'historique) : l'affichage est rafraîchi au plus toutes les 250 ms et le journal reste borné. Test dans la tâche 3.
4. **App Electron et TUI ouvertes en même temps :** aucun appel d'estimation au modèle par défaut. Test dans la tâche 7.
5. **Ctrl+C ou exception :** le terminal est restauré (sortie de l'écran alternatif, curseur visible), et une seule fois même si plusieurs chemins de sortie se déclenchent. Test dans la tâche 7.

---

### Tâche 1 : formats et texte des événements partagés

**Fichiers :**
- Créer : `shared/format.ts`, `src/event-text.ts`
- Modifier : `src/hud/charts.ts` (retirer `fmt`, `fmtPremium`, `fmtDur` et les réexporter), `src/hud/hud.ts` (retirer `hms` et le réexporter ; `Hud.hmDay` appelle `hmDay`), `src/hud/log.ts` (`format` s'appuie sur `describeEvent`)
- Tests : `test/format.test.ts`

**Interfaces :**
- Produit :
  - `shared/format.ts` : `fmt(n: number, d = 1): string`, `fmtPremium(n: number): string`, `fmtDur(ms: number | null): string`, `hms(t: number, seconds = true): string`, tous déplacés sans changement ; `hmDay(ts: number, now: number): string`, corps actuel de `Hud.hmDay`.
  - `src/event-text.ts` : `type Tone = Category | 'link' | 'model' | 'user' | 'credit' | 'agent'` ; `interface EventText { icon: string; tone: Tone; text: string; error: boolean }` ; `describeEvent(e: NeuralEvent): EventText | null`.

- [ ] **Étape 1 : écrire les tests qui échouent** dans `test/format.test.ts`

```ts
it('describeEvent : textes du journal du dashboard', () => {
  const b = { sessionId: 's', ts: 0 }
  expect(describeEvent({ ...b, kind: 'model', model: 'gpt-5', effort: 'high' })).toEqual({ icon: '◆', tone: 'model', text: 'MODEL ⇒ gpt-5 [high]', error: false })
  expect(describeEvent({ ...b, kind: 'user' })?.text).toBe('USER PROMPT RECEIVED')
  expect(describeEvent({ ...b, kind: 'subagent', phase: 'start', agentId: 'a', name: 'explore' })).toMatchObject({ icon: '◈', tone: 'agent', text: 'AGENT SPAWN explore' })
  const tool = { ...b, kind: 'tool' as const, callId: 'c', tool: 'bash', category: 'command' as const, group: 'bash', label: 'pnpm test' }
  expect(describeEvent({ ...tool, phase: 'start' })).toMatchObject({ icon: '❯', tone: 'command', text: 'COMMAND pnpm test' })
  expect(describeEvent({ ...tool, phase: 'end', success: true })).toBeNull()
  expect(describeEvent({ ...tool, phase: 'end', success: false })).toMatchObject({ text: 'FAIL bash pnpm test', error: true })
  expect(describeEvent({ ...b, kind: 'turn', phase: 'start' })).toBeNull()
  expect(describeEvent({ ...b, kind: 'todos', items: [] })).toBeNull()
})
it('hmDay préfixe le décalage de jour', () => {
  const now = new Date(2026, 11, 2, 10, 0).getTime()
  expect(hmDay(new Date(2026, 11, 2, 14, 5).getTime(), now)).toBe('14:05')
  expect(hmDay(new Date(2026, 11, 3, 1, 30).getTime(), now)).toBe('+1j 01:30')
})
```

Ajouter un test de non-régression sur `fmt(1500)` → `'1.5k'` et `fmtDur(3_725_000)` → `'1h 02m'`.

- [ ] **Étape 2 : lancer les tests pour vérifier qu'ils échouent**
Commande : `pnpm vitest run test/format.test.ts`. Attendu : ÉCHEC, modules introuvables.

- [ ] **Étape 3 : implémenter.** Déplacer les fonctions et réexporter depuis leurs anciens emplacements (`export { fmt, fmtPremium, fmtDur } from '../../shared/format'`), pour que les autres imports restent valides. `describeEvent` reprend mot pour mot les messages du `switch` de `EventLog.format`. `EventLog` convertit `tone` en couleur hexadécimale : `Category` → `CAT_COLOR`, `link` → `#00f0ff`, `model` → `#e6f7ff`, `user` → `#ffffff`, `credit` → `#ffb300`, `agent` → `#ff2bd6`. Il garde l'échappement HTML et la classe `err` quand `error` est vrai.

- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent.

- [ ] **Étape 5 : commit**
```bash
git add shared/format.ts src/event-text.ts src/hud test/format.test.ts
git commit -m "refactor(hud): extraire les formats et le texte des événements en modules purs"
```

---

### Tâche 2 : dérivations pures extraites du HUD

**Fichiers :**
- Créer : `src/derive.ts`
- Modifier : `src/hud/hud.ts` (`renderCredits`, `renderModels`, `renderTools`, `renderEstimate`, `projectedCost` appellent `src/derive.ts` ; seuls le HTML et les canvas restent dans le HUD)
- Tests : `test/derive.test.ts`

**Interfaces :**
- Consomme : `SessionState`, `Store` (`src/state.ts`), `WaitReason` (`src/alerts.ts`), `EstimateInfo`, `ProgressInfo`.
- Produit (dans `src/derive.ts`) :
```ts
export type SessionStatus = 'permission' | 'question' | 'working' | 'waiting' | 'idle' | 'done' | 'dormant'
export function sessionStatus(s: SessionState, wait: WaitReason | undefined, now: number): SessionStatus
export function projectedCost(s: SessionState, p: ProgressInfo | null): number | null
export interface CreditTotals { credits: number; premium: number; ratePerMin: number; projected: number | null }
export function creditTotals(sessions: SessionState[], now: number): CreditTotals
export interface ToolAgg { key: string; category: Category; group: string; count: number; fails: number; done: number; totalMs: number; last: number; running: number; subs: Map<string, number> }
export function aggregateTools(sessions: SessionState[]): ToolAgg[]
export interface ModelAgg { model: string; nano: number; calls: number; share: number }
export function aggregateModels(sessions: SessionState[]): ModelAgg[]
export interface GlobalEstimate { startTs: number; endTs: number | null; unknownEnd: boolean; ratio: number; rows: { sessionId: string; e: EstimateInfo }[] }
export function globalEstimate(sessions: SessionState[], estimates: Map<string, EstimateInfo>, now: number): GlobalEstimate | null
```

Règles :
- `sessionStatus` : on prend la première condition vraie. `wait` donné → `wait` ; `info.dormant` → `'dormant'` ; `progress.state === 'done'` → `'done'` ; `activity.busy(now)` ou `progress.state === 'working'` → `'working'` ; `progress.state === 'waiting'` → `'waiting'` ; sinon `'idle'`.
- `projectedCost` : `null` sans progression ; `credits` si l'état est `done` ou si `ratio >= 1` ; `credits / ratio` si `ratio > 0.02` ; `null` sinon.
- `creditTotals` : la projection suit `Hud.renderCredits`. On ajoute `rate(now) × etaMs` pour chaque session non terminée qui a un ETA. `projected` vaut `null` si aucune session n'a d'ETA. `ratePerMin` est exprimé en AIU par minute.
- `aggregateTools` : ne compte pas les `running` des sessions dormantes ; tri par `count` décroissant.
- `aggregateModels` : `share` se calcule sur `nano` si au moins un modèle a des `nano > 0`, sur `calls` sinon ; tri par `nano` puis `calls` décroissants.
- `globalEstimate` : lignes non terminées d'abord, puis par `startTs`. `ratio` est pondéré par `max(60_000, (endTs ?? now) − startTs)`. Renvoie `null` sans ligne.

- [ ] **Étape 1 : écrire les tests qui échouent.** On construit les `SessionState` avec `new Store()`, `store.get(id).apply(événements)` et `store.setInfos(...)`, comme dans `test/alerts.test.ts`. Assertions :
  - attente `'permission'` → `'permission'`, même pour une session dormante ;
  - outil commencé et non terminé, avec une progression `waiting` → `'working'` ;
  - progression `waiting` sans travail en cours → `'waiting'` ;
  - `info.dormant` → `'dormant'` ;
  - `projectedCost` : 2 AIU à 50 % → `4` ; 1 % → `null` ; `done` → les crédits ;
  - `aggregateTools` sur deux sessions qui partagent `command:bash` : les `count` s'additionnent et les `running` d'une session dormante ne comptent pas ;
  - `aggregateModels` sans nano : `share` calculé sur les appels, la somme vaut 1 ;
  - `globalEstimate` : deux estimations (0→60 min à 50 %, 0→30 min terminée) → `ratio` de `(0.5×60 + 1×30) / 90`, et `null` pour une map vide.

- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/derive.test.ts`. Attendu : ÉCHEC, module introuvable.

- [ ] **Étape 3 : implémenter `src/derive.ts`, puis remplacer les calculs correspondants du HUD par ces appels.** Le HTML produit ne doit pas changer.

- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent. Contrôle visuel du HUD inchangé : `NEURAL_DEMO=1 NEURAL_SCREENSHOT=$TEMP/hud.png NEURAL_SCREENSHOT_DELAY=20000 pnpm exec electron .` après `pnpm build`. Les panneaux Crédits, Outils, Modèles et Estimation doivent être remplis.

- [ ] **Étape 5 : commit** `refactor(hud): extraire état de session, coûts et agrégats dans src/derive.ts`

---

### Tâche 3 : `Feed`, le pipeline de données sans interface

**Fichiers :**
- Créer : `tui/feed.ts`
- Tests : `test/tui/feed.test.ts`

**Interfaces :**
- Consomme : `SessionManager`, `WatcherSink`, `copilotHome` (`electron/watcher.ts`) ; `ModelEstimator` (`electron/estimator.ts`) ; `DemoEngine` (`electron/demo.ts`) ; `SysMonitor` (`electron/sysmon.ts`) ; `vscodeUserDirs` (`electron/vscodeChat.ts`) ; `Store` ; `AlertManager`, `AlertView`, `WaitReason` ; `SettingsStore`, `EVENT_BY_ID` ; `NotificationCenter`, `Notice` ; `describeEvent`, `EventText` (tâche 1).
- Produit :
```ts
export interface FeedOptions {
  mode: 'live' | 'demo'
  home?: string            // défaut : copilotHome()
  vscode: boolean
  maxSessions: number
  retentionMin: number
  aiEstimate: boolean
  throttleMs?: number      // défaut 250
  sys?: boolean            // défaut true ; false dans les tests
}
export interface Source { start(): void; stop(): void; resend?(): void }
export interface FeedDeps { createLive?: (sink: WatcherSink) => Source; createDemo?: (sink: WatcherSink) => Source }
export interface EventLine { ts: number; sessionId: string; text: EventText }
export interface FeedSnapshot {
  mode: 'live' | 'demo'
  store: Store
  alerts: AlertView[]
  waiting: Map<string, WaitReason>
  notices: Notice[]
  unacked: number
  events(sessionId?: string, limit?: number): EventLine[]   // les plus récents à la fin
}
export const EVENT_RING = 2000
export class Feed {
  constructor(opts: FeedOptions, deps?: FeedDeps)
  start(): void
  stop(): void
  get mode(): 'live' | 'demo'
  setMode(m: 'live' | 'demo'): void
  snapshot(): FeedSnapshot
  onChange(cb: () => void): () => void   // appels regroupés : au plus 1 par throttleMs
  onBell(cb: () => void): () => void     // une alerte critique doit retentir
  ack(): void                            // alerts.ack() puis notices.ackAll()
}
```

Comportement (on reprend `electron/main.ts` et `src/main.ts`) :
- Les sinks portent l'étiquette `'live'` ou `'demo'` ; les émissions de la source inactive sont ignorées (même logique que `makeSink`).
- `events` → pour chaque événement : `store.get(id).apply(e)`, `store.machine.onEvent(e)`, `alerts.onEvent(e)`, puis ajout au journal circulaire de `EVENT_RING` lignes si `describeEvent` renvoie une valeur.
- `sessions` → `store.setInfos`, `alerts.onSessions` ; `progress` → `session.progress = p`, `alerts.onProgress` ; `estimates` → `store.setEstimates`, `alerts.onEstimates`.
- `AlertManager` se construit avec `new SettingsStore(null)` et un `SoundPlayer` dont `playEvent(id)` déclenche `onBell` quand `EVENT_BY_ID[id].severity === 'critical'`. `toast` correspond à `notices.add(text, sev, sessionId, true)`, `record` à `notices.add(text, sev, sessionId)`. `attention` et `notify` ne font rien. `alerts.tick()` tourne toutes les 500 ms.
- Source live par défaut : `new SessionManager(sink, home, aiEstimate ? undefined : new ModelEstimator({ enabled: false, run: async () => '' }), vscode ? vscodeUserDirs() : [])`, puis `setConfig({ maxSessions, retentionMin, aiEstimate, autoDiscover: true, pinned: [], hidden: [] })` avant `start()`.
- `setMode` réinitialise `store`, `alerts` et le journal, arrête l'autre source, puis démarre la démo ou appelle `resend()` sur la source live.
- `stop()` arrête toutes les minuteries et les sources.
- `snapshot()` : `notices = [...notices.list]`, `unacked = notices.pending.length`, `alerts = alerts.list()`, `waiting = alerts.waiting()`.

- [ ] **Étape 1 : écrire les tests qui échouent** (sources factices injectées par `deps`, `vi.useFakeTimers()`) :
  - `'les événements du sink alimentent le store et le journal'` : un événement `session`, puis un `tool` start `command` → `snapshot().store.list()[0].commands === 1` (après `sessions([...])`) et `events('s1')` se termine par une ligne dont `text.text` vaut `'COMMAND pnpm test'`.
  - `'rejeu massif : un seul onChange par fenêtre et journal borné'` : 10 000 événements `tool` en un seul appel `events` → après `vi.advanceTimersByTime(250)`, le callback a été appelé une fois et `events().length === EVENT_RING`.
  - `'les émissions de la source inactive sont ignorées'` : en mode `live`, le sink démo émet → le store reste vide.
  - `'setMode réinitialise le store et rejoue le live'` : `setMode('demo')` puis `setMode('live')` → store vide, `resend` appelé une fois.
  - `'une permission en attente déclenche la cloche'` : événement `wait` start `permission` horodaté maintenant, puis `advanceTimersByTime(4000)` (délai de grâce de 3 s) → `onBell` appelé et `snapshot().waiting.get('s1') === 'permission'`.
  - Intégration (minuteries réelles) : un `COPILOT_HOME` temporaire avec `session-state/s-a/events.jsonl` qui contient une ligne `session.start` (même fixture que `test/sessions.test.ts`) → `new Feed({ mode: 'live', home, vscode: false, maxSessions: 5, retentionMin: 60, aiEstimate: false, sys: false })`, `start()`, attente du premier `onChange` → `store.list().map(s => s.id)` contient `'s-a'`. Appeler `stop()` dans `finally`.

- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/tui/feed.test.ts`. Attendu : ÉCHEC, module introuvable.

- [ ] **Étape 3 : implémenter `tui/feed.ts`.**

- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent. Ajouter `"tui"` au tableau `include` de `tsconfig.json`.

- [ ] **Étape 5 : commit** `feat(tui): pipeline de données sans interface (Feed)`

---

### Tâche 4 : view-models de la vue globale et du détail

**Fichiers :**
- Créer : `tui/view-model.ts`
- Tests : `test/tui/view-model.test.ts`

**Interfaces :**
- Consomme : `FeedSnapshot`, `EventLine` (tâche 3) ; tout `src/derive.ts` (tâche 2) ; `RunningCounts`, `RunningItem` (`shared/activity.ts`) ; `RUN_KINDS`, `RUN_META` (`src/state.ts`).
- Produit :
```ts
export interface SessionRow {
  id: string; index: number; name: string; color: string
  status: SessionStatus; waitSince: number | null
  model: string; effort: string
  ratio: number; etaMs: number | null; credits: number; projected: number | null
  context: number | null            // 0..1, null si contextMax = 0
  running: RunningCounts
  activity: string
  lastActivity: number
}
export interface RunSummary { kind: RunKind; title: string; lastMs: number | null; avgMs: number | null; fails: number; running: number }
export interface OverviewVM {
  mode: 'live' | 'demo'; now: number
  totals: CreditTotals & { sessions: number; working: number; waiting: number }
  machine: { cpu: number; memUsed: number; memTotal: number } | null
  runs: RunSummary[]
  alerts: { sessionId: string; name: string; reason: WaitReason; since: number; acked: boolean }[]
  estimate: GlobalEstimate | null
  rows: SessionRow[]
  unacked: number
}
export interface DetailVM {
  row: SessionRow
  cwd: string; version: string; startedAt: number; elapsedMs: number
  progress: { ratio: number; done: number; total: number; rough: boolean; phase: string; etaMs: number | null; endTs: number | null; state: ProgressInfo['state'] } | null
  estimate: EstimateInfo | null
  running: RunningItem[]
  todos: TodoItem[]
  plan: { text: string; state: 'done' | 'cur' | 'todo' }[]
  tokens: { input: number; output: number; cacheRead: number; reasoning: number; cachePct: number }
  context: { used: number; max: number } | null
  ops: { calls: number; commands: number; files: number; linesAdded: number; linesRemoved: number; turns: number; agents: number; userMessages: number }
  tools: ToolAgg[]
  models: ModelAgg[]
  files: { path: string; edits: number }[]     // 15 au plus, par éditions décroissantes
  events: EventLine[]                           // 200 au plus
}
export function overviewVM(snap: FeedSnapshot, now: number): OverviewVM
export function detailVM(snap: FeedSnapshot, id: string, now: number): DetailVM | null
```

Règles :
- Ordre des lignes : rang selon l'état (`permission` et `question` = 0, `working` = 1, `waiting` = 2, `idle` = 3, `done` = 4, `dormant` = 5), puis `info.lastActivity` décroissant, puis `id`. `index` est la position à partir de 1.
- `activity` : titre du premier todo `in_progress`, sinon texte du premier élément de plan non coché, sinon `progress.phase`, sinon `''`.
- `waitSince` : `since` de l'`AlertView` de la session, sinon `null`.
- `totals.waiting` compte les lignes en `permission` ou `question`.
- `RunSummary.avgMs` = `totalMs / done`, `null` si `done = 0`.
- `detailVM` renvoie `null` si la session n'est plus dans le store.

- [ ] **Étape 1 : écrire les tests qui échouent.** Snapshot construit à la main : un vrai `Store` et un objet littéral `FeedSnapshot`.
  - `'tri : alerte, en cours, attente, terminée, dormante'` : cinq sessions, une par état → `rows.map(r => r.status)` vaut `['permission', 'working', 'waiting', 'done', 'dormant']` et `rows.map(r => r.index)` vaut `[1, 2, 3, 4, 5]`.
  - `'activité : todo en cours, sinon plan, sinon phase'`.
  - `'contexte null quand contextMax est inconnu'`.
  - `'detailVM : null pour une session disparue'`.
  - `'detailVM : plan avec étape courante, fichiers triés et bornés à 15'` : 20 fichiers édités → `files.length === 15`, le premier est le plus édité ; plan `[x] a`, `[ ] b`, `[ ] c` → états `['done', 'cur', 'todo']`.

- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/tui/view-model.test.ts`.
- [ ] **Étape 3 : implémenter `tui/view-model.ts`.**
- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent.
- [ ] **Étape 5 : commit** `feat(tui): view-models de la vue globale et du détail de session`

---

### Tâche 5 : navigation, rendu en lignes et vue globale Ink

**Fichiers :**
- Créer : `tui/nav.ts`, `tui/keys.ts`, `tui/ui/lines.ts`, `tui/ui/overview-lines.ts`, `tui/ui/line-view.tsx`, `tui/ui/app.tsx`
- Modifier : `package.json` (dépendances), `tsconfig.json` (`"jsx": "react-jsx"`)
- Tests : `test/tui/nav.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/app.test.tsx`

**Dépendances :** `pnpm add ink@^6 react@^19` puis `pnpm add -D ink-testing-library@^4 @types/react@^19`.

**Interfaces :**
- Consomme : `OverviewVM`, `SessionRow`, `overviewVM`, `detailVM` (tâche 4) ; `Feed`, `FeedSnapshot` (tâche 3) ; formats de `shared/format.ts`.
- Produit :
```ts
// tui/ui/lines.ts
export interface Seg { text: string; color?: string; bold?: boolean; dim?: boolean; inverse?: boolean }
export type Line = Seg[]
export function bar(ratio: number, width: number): string   // '█' plein, '░' vide, ratio borné à 0..1
export const STATUS_STYLE: Record<SessionStatus, { label: string; color: string }>
//  permission '⚠ PERMISSION' #ff2a4a · question '? QUESTION' #ff2a4a · working '● EN COURS' #39ff88
//  waiting '… ATTENTE' #ffb300 · idle '○ INACTIVE' #9fb3c8 · done '✔ TERMINÉE' #00f0ff · dormant '◌ DORMANTE' #9fb3c8
export type ColumnId = 'model' | 'ctx' | 'activity'
export function optionalColumns(width: number): ColumnId[]  // ≥ 100 : les 3 ; 80–99 : ['ctx'] ; < 80 : []

// tui/ui/overview-lines.ts
export function overviewLines(vm: OverviewVM, width: number, selectedId: string | null): Line[]

// tui/nav.ts
export type DetailTab = 'summary' | 'tools' | 'log'
export type Screen = { name: 'overview' } | { name: 'detail'; id: string; tab: DetailTab }
export interface NavState { screen: Screen; selectedId: string | null; overlay: 'none' | 'help' | 'notifications'; scroll: number }
export type NavAction =
  | { type: 'up' } | { type: 'down' } | { type: 'open' } | { type: 'back' }
  | { type: 'jump'; index: number } | { type: 'tab'; dir: 1 | -1 }
  | { type: 'overlay'; which: 'help' | 'notifications' } | { type: 'sync' }
export const initialNav: NavState
export function navReduce(state: NavState, action: NavAction, rows: SessionRow[]): NavState

// tui/keys.ts
export type Command = NavAction | { type: 'quit' } | { type: 'ack' } | { type: 'demo' }
export function keyToCommand(input: string, key: import('ink').Key): Command | null

// tui/ui/app.tsx
export interface FeedLike { snapshot(): FeedSnapshot; onChange(cb: () => void): () => void; ack(): void; setMode(m: 'live' | 'demo'): void; readonly mode: 'live' | 'demo' }
export function App(props: { feed: FeedLike; clock?: () => number; onQuit: () => void }): JSX.Element
// tui/ui/line-view.tsx
export function LineView(props: { lines: Line[] }): JSX.Element  // une <Text wrap="truncate-end"> par ligne
```

Règles de navigation :
- La sélection suit un `id`, pas un indice. `sync`, envoyé à chaque rendu, sélectionne la première ligne quand `selectedId` est absent ou ne figure plus dans `rows`. En détail, si la session a disparu, `sync` ramène à la vue globale.
- Vue globale : `up` et `down` déplacent la sélection, sans bouclage ; `open` ouvre le détail de la sélection sur l'onglet `summary`, avec `scroll = 0`.
- Détail : `up` et `down` modifient `scroll` (minimum 0) ; `tab` fait défiler `summary → tools → log`.
- `back` : ferme d'abord la surcouche ouverte ; sinon, depuis le détail, revient à la vue globale en sélectionnant cette session ; sinon ne fait rien.
- `jump(n)` ouvre le détail de `rows[n-1]` s'il existe, depuis les deux écrans.

Touches (`keyToCommand`) :

| Touche | Commande |
|---|---|
| ↑ ou `k` | up |
| ↓ ou `j` | down |
| Entrée, → ou `l` | open |
| Échap, ←, `h` ou Retour arrière | back |
| `1`–`9` | jump |
| Tab / Maj+Tab | tab +1 / −1 |
| `?` | aide |
| `n` | notifications |
| `a` | ack |
| `d` | demo |
| `q` | quit |

Maquette de la vue globale (`overviewLines`, 120 colonnes) :
```
NEURAL//GRID  LIVE  14:32:05      5 sessions · 2 en cours · 1 attend une réponse      CPU 34%  RAM 61%
CRÉDITS 12.40 AIU   PREMIUM 3.00   RYTHME 0.42/min   PROJETÉ ≈18.1
⚠ api-server attend une PERMISSION depuis 42s   [a] acquitter  [1] voir
   #  ÉTAT          SESSION          MODÈLE              PROGRESSION          ETA       AIU   CTX  ACTIVITÉ
 ▸ 1  ⚠ PERMISSION  api-server       claude-sonnet-4.5   ███████░░░░░  58%    12m 30s   4.21  62%  ◈1 ❯2 Migration du schéma
   2  ● EN COURS    web-ui           gpt-5               ███░░░░░░░░░  25%    —         2.10  31%  ❯1 Écrire les tests
ESTIMATION GLOBALE  13:05 → ≥ 15:40 (reste 1h 08m) · 47%
COMPILATION 42s (moy. 38s) · TESTS UNITAIRES 1m 12s ✖1 · TESTS UI — · TESTS SYSTÈME —
[↑↓] choisir [Entrée] détail [1-9] aller [a] acquitter [n] notifications (3) [d] démo [?] aide [q] quitter
```
- La ligne d'alerte n'apparaît que s'il y a des alertes non acquittées : une par session, en `#ff2a4a`, avec `fmtDur(now − since)`. La ligne d'estimation n'apparaît que si `estimate` existe.
- La ligne sélectionnée commence par `▸` et a `inverse: true`. Le nom de session prend la couleur `row.color`, l'état prend celle de `STATUS_STYLE`.
- Barre de progression : 12 caractères si `width ≥ 100`, 8 sinon. Les colonnes absentes de `optionalColumns(width)` sont omises.
- Badges d'activité : `◈n` sous-agents, `❯n` commandes, `⚙n` outils, seulement quand n > 0.
- Liste vide : la ligne `Aucune session Copilot active dans <home>/session-state (rétention <n> min). [d] démo` remplace le tableau.

`App` s'abonne à `feed.onChange` et à un battement d'une seconde (horloges, durées), construit le VM à chaque rendu, envoie `sync` au réducteur, puis affiche la vue globale ou le détail. Le détail est un simple titre à cette tâche ; la tâche 6 le complète. `quit` appelle `onQuit`.

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `nav.test.ts` : `'la sélection suit l’id quand le tri change'` ; `'open puis back revient sur la même session'` ; `'jump hors limites ne fait rien'` ; `'session disparue en détail : sync ramène à la vue globale'` ; `'back ferme d’abord la surcouche'` ; `'tab boucle summary → tools → log → summary'`.
  - `overview-lines.test.ts` : on aplatit les lignes en texte avec `lines.map(l => l.map(s => s.text).join(''))`.
    - `'alerte, sélection et colonnes à 120 colonnes'` : le texte contient `'⚠ PERMISSION'`, `'api-server'`, `'58%'`, `'claude-sonnet-4.5'` et `'◈1 ❯2'` ; la ligne de `api-server` commence par `' ▸'`.
    - `'à 70 colonnes, sans modèle, contexte ni activité'` : `'claude-sonnet-4.5'` et `'CTX'` sont absents.
    - `'liste vide'` : le texte contient `'Aucune session Copilot active'`.
  - `app.test.tsx` (`render` de `ink-testing-library` avec un `FeedLike` factice à deux sessions) :
    - `'Entrée ouvre le détail, Échap revient'` : `stdin.write('\u001B[B')` puis `'\r'` → le dernier cadre contient le nom de la 2ᵉ session et `'RÉSUMÉ'` ; `stdin.write('\u001B')` → la vue globale s'affiche de nouveau.
    - `'aucune ligne ne dépasse la largeur du terminal'` : chaque ligne de `lastFrame()` a au plus `stdout.columns` caractères.
    - `'a acquitte'` : `feed.ack` est appelé.

- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/tui`. Si le test `.tsx` échoue avec « React is not defined », créer `vitest.config.ts` avec `export default { esbuild: { jsx: 'automatic' } }`.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent.
- [ ] **Étape 5 : commit** `feat(tui): vue globale des sessions et navigation clavier`

---

### Tâche 6 : détail d'une session et surcouches

**Fichiers :**
- Créer : `tui/ui/detail-lines.ts`, `tui/ui/overlay-lines.ts`
- Modifier : `tui/ui/app.tsx` (détail avec défilement, surcouches)
- Tests : `test/tui/detail-lines.test.ts`, compléments dans `test/tui/app.test.tsx`

**Interfaces :**
- Consomme : `DetailVM` (tâche 4) ; `Line`, `Seg`, `bar`, `STATUS_STYLE`, `LineView`, `NavState`, `DetailTab` (tâche 5) ; `Notice` ; `CAT_COLOR`.
- Produit :
```ts
export function detailHeader(vm: DetailVM, tab: DetailTab, now: number): Line[]   // 3 lignes fixes
export function summaryLines(vm: DetailVM, now: number): Line[]
export function toolsLines(vm: DetailVM, now: number): Line[]
export function logLines(vm: DetailVM): Line[]
export function helpLines(): Line[]
export function notificationLines(notices: Notice[], now: number): Line[]
```

Contenu :
- **En-tête :** 1) `‹ 2 web-ui` en couleur de session, état, `modèle [effort]`, cwd ; 2) `DÉBUT hh:mm · ÉCOULÉ 1h 02m · AIU 2.10 · CTX 31%` ; 3) onglets `RÉSUMÉ · OUTILS · JOURNAL`, l'actif en `inverse`, plus `Tab ⇄`.
- **Résumé**, dans l'ordre :
  - bloc PROGRESSION : barre, %, `ÉTAT`, `PHASE`, `ÉTAPES d/t` (suivi de `(estimé grossier)` si `rough`), `ETA`, `FIN`, `COÛT PROJETÉ` ;
  - ESTIMATION GLOBALE, si `estimate` existe : `début → fin`, source `IA`, `PLAN` ou `ESTIMÉ`, `reste …` ou `dépassée`, `⟳` si `pending` ;
  - EN EXÉCUTION : `◈`, `❯` ou `⚙` selon `kind`, libellé, `fmtDur(now − since)` ; `(rien)` si vide ;
  - TODO : `○ ◐ ✔ ✖` selon le statut, suivi de `d/t` ;
  - PLAN : `✔` pour fait, `▸` pour l'étape courante (en gras), `·` pour à faire. Sans plan : `Aucun plan.md détecté — estimation par phases`.
- **Outils :**
  - tableau `CAT  OUTIL  APPELS  ÉCHECS  DURÉE MOY.  DERNIER`, avec l'icône de catégorie colorée par `CAT_COLOR`, `●n` si `running`, les 3 sous-clés les plus fréquentes en `dim` pour `mcp`, `skill`, `command` et `edit` ;
  - MODÈLES : nom, `share` en %, appels, AIU ;
  - TOKENS : `in`, `out`, `cache %`, `reasoning` ; `CONTEXTE used / max` ;
  - OPÉRATIONS : appels, commandes, fichiers, `+lignes / −lignes`, tours, sous-agents, messages ;
  - FICHIERS ÉDITÉS : chemin et nombre d'éditions.
- **Journal :** événements du plus récent au plus ancien, `hh:mm:ss icône texte`, couleur selon `tone`, échecs en `#ff2a4a`.
- **Défilement :** `App` affiche `lines.slice(scroll, scroll + height)` avec `height = stdout.rows − 4`, et limite `scroll` à `max(0, lines.length − height)`.
- **Surcouches :** elles remplacent le corps de l'écran courant. Notifications : `hh:mm`, gravité, texte, `✓` si acquittée, la plus récente en premier ; Échap ferme. Aide : le tableau des touches de la tâche 5.

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `'résumé : progression, travaux en cours, todos et plan'` : un VM avec 2 éléments en exécution (un sous-agent `explore` depuis 90 s, une commande `pnpm test`) → le texte contient `'◈ explore'`, `'1m 30s'`, `'❯ pnpm test'`, `'◐'` et `'▸'`.
  - `'résumé sans plan'` → le texte contient `'Aucun plan.md détecté'`.
  - `'outils : échecs en pourcentage et sous-clés'` : `bash` avec 10 appels dont 2 échecs → la ligne contient `'20%'`.
  - `'journal : le plus récent en premier, échec en rouge'`.
  - `app.test.tsx` : `'Tab passe à OUTILS, ↓ fait défiler le journal'` ; `'n ouvre les notifications, Échap les ferme'`.
- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/tui`.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : vérifier.** `pnpm test` et `pnpm typecheck` passent.
- [ ] **Étape 5 : commit** `feat(tui): détail de session (résumé, outils, journal) et surcouches`

---

### Tâche 7 : point d'entrée, options, terminal et documentation

**Fichiers :**
- Créer : `tui/args.ts`, `tui/terminal.ts`, `tui/main.tsx`
- Modifier : `package.json` (script `"tui": "tsx tui/main.tsx"`, `pnpm add -D tsx@^4`), `README.md` (section « Application terminal (TUI) »)
- Tests : `test/tui/args.test.ts`, `test/tui/terminal.test.ts`

**Interfaces :**
- Consomme : `Feed`, `FeedOptions` (tâche 3) ; `App` (tâche 5).
- Produit :
```ts
// tui/args.ts
export interface TuiOptions { demo: boolean; maxSessions: number; retentionMin: number; vscode: boolean; aiEstimate: boolean; bell: boolean; home?: string }
export type ParseResult = { ok: true; options: TuiOptions } | { ok: false; help: boolean; message: string }
export function parseTuiArgs(argv: string[]): ParseResult
export const USAGE: string
// tui/terminal.ts
export interface TerminalScreen { enter(): void; restore(): void }
export function altScreen(out: { write(s: string): unknown }): TerminalScreen
```

Options (`node:util` `parseArgs`) :

| Option | Défaut | Bornes / effet |
|---|---|---|
| `--demo` | non | démarre en simulation |
| `--max <n>` | 10 | 1–50 |
| `--retention <min>` | 60 | 15–10080 |
| `--no-vscode` | — | `vscode` vaut `true` par défaut |
| `--ai-estimate` | non | active l'estimation par le modèle |
| `--no-bell` | — | `bell` vaut `true` par défaut |
| `--home <dir>` | — | prioritaire sur `COPILOT_HOME` |
| `-h`, `--help` | — | affiche l'aide |

Une valeur numérique invalide ou hors bornes, ou une option inconnue, donne `ok: false` avec un message en français qui nomme l'option.

`altScreen` : `enter` écrit `\x1b[?1049h\x1b[?25l` ; `restore` écrit `\x1b[?25h\x1b[?1049l` **une seule fois**, les appels suivants ne font rien.

`main.tsx` :
1. Analyse les options. En cas d'erreur, affiche le message et `USAGE` sur stderr et sort avec le code 2 ; avec `--help`, affiche `USAGE` et sort avec le code 0.
2. Refuse de démarrer si `!process.stdin.isTTY` : message `neural-tui nécessite un terminal interactif.`, code 1.
3. Crée le `Feed` avec `mode: demo ? 'demo' : 'live'`. Si `bell` est actif, `onBell` écrit `\x07` sur stdout. Appelle `feed.start()`.
4. `screen.enter()`, puis `render(<App feed onQuit={exit} />, { exitOnCtrlC: true })`.
5. `exit` (et `waitUntilExit`, `process.on('exit')`, `uncaughtException`) appelle `feed.stop()` puis `screen.restore()`. En cas d'exception, affiche l'erreur après la restauration et sort avec le code 1.

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `args.test.ts` : `'défauts : live, 10 sessions, 60 min, VS Code et cloche actifs, estimation IA désactivée'` → `parseTuiArgs([])` vaut `{ ok: true, options: { demo: false, maxSessions: 10, retentionMin: 60, vscode: true, aiEstimate: false, bell: true } }` ; `'--max 0 refusé avec un message qui nomme --max'` ; `'--retention 20000 refusé'` ; `'option inconnue refusée'` ; `'--help'` → `{ ok: false, help: true }`.
  - `terminal.test.ts` : `'restore est idempotent et rétablit le curseur'` → après `enter()`, `restore()`, `restore()`, les écritures valent `['\x1b[?1049h\x1b[?25l', '\x1b[?25h\x1b[?1049l']`.
- [ ] **Étape 2 : vérifier l'échec.** `pnpm vitest run test/tui/args.test.ts test/tui/terminal.test.ts`.
- [ ] **Étape 3 : implémenter les trois fichiers, le script `tui` et la section du README.** La section donne : usage (`pnpm tui`, `pnpm tui --demo`), tableau des options, tableau des touches, données affichées (renvoi vers « Source des données »), et deux différences avec l'app : pas de bascule automatique en démo, estimation IA désactivée par défaut.
- [ ] **Étape 4 : vérifier.**
  - `pnpm test` et `pnpm typecheck` passent.
  - `pnpm tui --demo` dans Windows Terminal : trois sessions apparaissent en moins de 5 s ; ↓, Entrée, Tab, Échap, `n` et `?` fonctionnent ; `q` rend un terminal propre (curseur visible, écran précédent restauré).
  - `pnpm tui --max 0` affiche l'erreur et sort avec le code 2.
- [ ] **Étape 5 : commit** `feat(tui): point d'entrée pnpm tui, options et restauration du terminal`
