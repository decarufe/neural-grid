# Filtre du journal (touche f) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dans la TUI, la touche `f` ouvre un filtre qui affiche ou masque dix types d'événements dans tous les journaux (vue globale, Résumé, onglet Journal). Les événements qui manquaient (fin de session, décision de permission par l'utilisateur, tâche terminée) sont ajoutés au journal.

**Architecture:** Chaque événement affichable reçoit un type de journal (`LogKind`) grâce à une fonction pure, `logKind`, dans `src/log-filter.ts`. Le choix des types visibles est un réglage partagé, `display.logShow`, enregistré dans `config.json`. Le `Feed` applique ce réglage dans `snapshot().events()` et calcule `eventSeq` sur les seules lignes visibles. La surcouche `f` suit le modèle de la page de configuration : touches propres, curseur dans `NavState`, lignes dans `tui/ui/filter-lines.ts`. Côté sources, un nouvel événement `end` vient de Copilot `session.shutdown`, de la démo, ou d'une session devenue dormante (`EndTracker` dans le watcher). L'événement `wait` de fin porte maintenant la décision et indique si c'est l'utilisateur qui l'a prise.

**Tech Stack:** TypeScript, React 19 + Ink 6 (TUI), Vitest, pnpm (jamais npm).

**Spec:** pas de document de design. La demande de l'utilisateur fait foi :

> Ajoute un filtre (f) au journal d'exécution. Le filtre doit permettre d'activer/désactiver la vue de : Commandes · Modèle utilisé (avec ses tokens) · Fichiers lus · Fichiers édités · Utilisation de « tools » · Utilisation de Skills · Intervention utilisateur · Nouvelle session · Fin de session · Début/fin de sous-agent. Il est possible que le journal actuel ne contienne pas tout ça. Il faudra ajouter ce qui manque.

## Global Constraints

- `pnpm` seulement (`pnpm test`, `pnpm typecheck`), jamais `npm`/`npx`.
- Travail directement sur `main`, sans worktree.
- Métadonnées seulement. De `session.shutdown`, on ne lit rien (seul le type d'événement compte). De `permission.completed`, on lit seulement `data.result.kind` et `data.decisionSource`.
- Textes du journal : préfixe anglais en majuscules, puis détail en français après ` · `, comme les lignes `SKILL x · implicite` qui existent déjà.
- `config.json` est partagé avec le dashboard. Le nouveau réglage doit passer `sanitizeSettings`. Le dashboard l'ignore (son journal n'est pas filtré), mais il affiche les nouvelles lignes, puisque `describeEvent` est partagé.
- Les dix types, dans cet ordre (ordre de la demande), avec leurs libellés et icônes :

| `LogKind` | Libellé | Icône |
|---|---|---|
| `command` | Commandes | `❯` |
| `model` | Modèle et tokens | `◆` |
| `read` | Fichiers lus | `◉` |
| `edit` | Fichiers édités | `✎` |
| `tool` | Outils | `⬡` |
| `skill` | Skills | `✦` |
| `user` | Interventions de l’utilisateur | `▶` |
| `start` | Nouvelles sessions | `◎` |
| `end` | Fins de session | `■` |
| `agent` | Sous-agents (début et fin) | `◈` |

## Review Focus

1. **Tout masqué** : le titre du journal reste visible, et le journal affiche `(aucun événement affiché · [f] filtre)` dans la vue globale, `Aucun événement affiché (filtre).` dans le détail. Testé en Task 4.
2. **Filtre changé pendant un défilement du journal** : ouvrir `f` ramène le journal à la ligne la plus récente (`logScroll: 0`, `logSeq: 0`). Sinon, `+N nouvelles` compterait des lignes qui viennent seulement d'être démasquées. Testé en Task 4 (nav).
3. **`config.json` abîmé** : un `display.logShow` qui est une chaîne, un tableau, qui a des clés manquantes ou des valeurs non booléennes donne `true` pour chaque type concerné. Testé en Task 3.
4. **Une seule fin par session dormante** : une session déjà dormante au démarrage reçoit exactement une ligne `SESSION END · inactive`, pas une par passage de poll. Après `resend()`, toujours une seule. Testé en Task 1 (EndTracker et SessionManager).
5. **Permissions accordées automatiquement** (Copilot `host_policy`, `assisted_approval`, plusieurs milliers par machine) : elles n'apparaissent pas dans le journal. Seule une décision prise par l'utilisateur (`human_response`) en produit une ligne. Testé en Task 2.

---

### Task 1: Événements manquants : fin de session et décision de permission

**Files:**
- Modify: `shared/types.ts` (union `NeuralEvent`)
- Modify: `electron/normalize.ts`
- Create: `electron/sessionEnd.ts`
- Modify: `electron/watcher.ts` (interface `Tracked`, création, `resend()`, `poll()`)
- Modify: `electron/demo.ts`
- Modify: `docs/donnees.md:30`
- Test: `test/session-end.test.ts` (nouveau), `test/sessions.test.ts`, `test/demo.test.ts`

**Interfaces:**
- Produces :
  - `NeuralEvent` reçoit `| (Base & { kind: 'end'; reason: 'shutdown' | 'idle' })`, avec la doc : « Fin de session : `shutdown` = fermeture écrite par l'agent (Copilot CLI `session.shutdown`, démo) ; `idle` = aucune activité depuis `DORMANT_MS` (déduite, Claude Code et VS Code n'écrivent pas de fin). »
  - Le membre `wait` reçoit `decision?: 'approved' | 'denied' | 'cancelled'` et `byUser?: true` (présents seulement sur `phase: 'end'`).
  - `class EndTracker { constructor(sessionId: string); onEvent(e: NeuralEvent): void; check(info: Pick<SessionInfo, 'dormant' | 'lastActivity'>): NeuralEvent | null }` dans `electron/sessionEnd.ts`.

- [ ] **Step 1 : Écrire les tests qui échouent** dans `test/session-end.test.ts`

```ts
const ctx = createContext('s', [])
it('session.shutdown → end shutdown, sans rien lire de data', () => {
  expect(normalize({ type: 'session.shutdown', timestamp: '2026-12-08T10:00:00Z', data: { shutdownType: 'routine', totalNanoAiu: 5 } }, ctx))
    .toEqual({ kind: 'end', sessionId: 's', ts: Date.parse('2026-12-08T10:00:00Z'), reason: 'shutdown' })
})
it('permission.completed : décision et source', () => {
  const done = (data: object) => normalize({ type: 'permission.completed', data: { requestId: 'r1', ...data } }, ctx)
  expect(done({ decisionSource: 'human_response', result: { kind: 'approved-for-location', locationKey: 'x' } })).toMatchObject({ kind: 'wait', phase: 'end', decision: 'approved', byUser: true })
  expect(done({ result: { kind: 'denied-no-approval-rule-and-could-not-request-from-user' } })).toEqual(expect.objectContaining({ decision: 'denied' }))
  expect(done({ result: { kind: 'denied-no-approval-rule-and-could-not-request-from-user' } })).not.toHaveProperty('byUser')
  expect(done({ decisionSource: 'host_policy', result: { kind: 'approved' } })).not.toHaveProperty('byUser')
  expect(done({ result: { kind: 'cancelled', reason: 'x' } })).toMatchObject({ decision: 'cancelled' })
  expect(done({ result: { kind: 'autre' } })).not.toHaveProperty('decision')
})
describe('EndTracker', () => {
  const info = (dormant: boolean, lastActivity = 1000) => ({ dormant, lastActivity })
  it('dormante : une seule fin idle, à la dernière activité', () => {
    const t = new EndTracker('s')
    expect(t.check(info(true))).toEqual({ kind: 'end', sessionId: 's', ts: 1000, reason: 'idle' })
    expect(t.check(info(true))).toBeNull()
  })
  it('active : rien', () => expect(new EndTracker('s').check(info(false))).toBeNull())
  it('après un shutdown, pas de fin idle', () => {
    const t = new EndTracker('s')
    t.onEvent({ kind: 'end', sessionId: 's', ts: 900, reason: 'shutdown' })
    expect(t.check(info(true))).toBeNull()
  })
  it('réveillée après une fin idle, puis de nouveau dormante : nouvelle fin', () => {
    const t = new EndTracker('s')
    t.check(info(true))
    expect(t.check(info(false, 2000))).toBeNull()
    expect(t.check(info(true, 3000))).toMatchObject({ reason: 'idle', ts: 3000 })
  })
  it('shutdown puis reprise (événement session) puis inactivité : fin idle', () => {
    const t = new EndTracker('s')
    t.onEvent({ kind: 'end', sessionId: 's', ts: 900, reason: 'shutdown' })
    t.onEvent({ kind: 'session', sessionId: 's', ts: 950, cwd: 'c', project: 'p', version: '' })
    expect(t.check(info(true))).toMatchObject({ reason: 'idle' })
  })
})
```

- [ ] **Step 2 : Lancer les tests et vérifier qu'ils échouent**

Run: `pnpm vitest run test/session-end.test.ts`
Expected: FAIL (module `../electron/sessionEnd` introuvable, `session.shutdown` renvoie `null`).

- [ ] **Step 3 : Implémenter**
  - Dans `shared/types.ts`, ajouter le membre `end` et les deux champs de `wait` (voir Interfaces).
  - Dans `electron/normalize.ts`, ajouter `case 'session.shutdown'`, qui renvoie `{ kind: 'end', sessionId, ts, reason: 'shutdown' }`. Pour `permission.completed` seulement : la décision vient de `d.result?.kind`, une chaîne. Préfixe `approved` → `'approved'`, préfixe `denied` → `'denied'`, valeur exacte `cancelled` → `'cancelled'`, sinon pas de champ. Ajouter `byUser: true` seulement si `d.decisionSource === 'human_response'`.
  - Dans `electron/sessionEnd.ts`, `EndTracker` garde deux états : `closed` (fin déjà émise ou shutdown vu) et `idle` (la fermeture vient de l'inactivité). Un événement `session` rouvre. Un événement `end` ferme. `check` : dormante et pas fermée → fermer en `idle` et renvoyer `{ kind: 'end', sessionId, ts: info.lastActivity, reason: 'idle' }` ; pas dormante et fermée en `idle` → rouvrir.
  - Dans `electron/watcher.ts`, ajouter `end: EndTracker` à `Tracked`. Le créer avec la session et le recréer dans `resend()`. Passer chaque événement de la session poussé dans `out` à `t.end.onEvent`, sur les trois chemins de `poll()` : Claude (`emit` de `pollClaude`), VS Code et Copilot. Après le traitement des lignes de la session, sur chacun de ces chemins, avant les `continue` : `const end = t.end.check(t.info); if (end) out.push(end)`.
  - Dans `electron/demo.ts`, quand la boucle de cycle de vie passe `s.info.dormant = true`, émettre `{ kind: 'end', sessionId: s.info.id, ts: this.t, reason: 'shutdown' }` par le sink. La fin d'une attente (`wait` `phase: 'end'`) porte `decision: 'approved', byUser: true`.
  - Dans `docs/donnees.md:30`, compléter la phrase : de `permission.completed`, seuls le type de décision (`result.kind`) et sa source (`decisionSource`) sont lus ; `session.shutdown` marque la fin d'une session Copilot CLI, sans que rien de son contenu soit lu ; Claude Code et VS Code n'écrivent pas de fin, donc une session sans activité depuis 10 minutes reçoit `SESSION END · inactive`.

- [ ] **Step 4 : Tests d'intégration du watcher et de la démo**

Dans `test/sessions.test.ts`, à côté de « suit une session Claude Code récente… », reprendre le même `fixture()` et le même `cfg()`. Reculer de 20 minutes la date du transcript principal avec `utimesSync`. Elle reste dans la rétention de 60 min mais devient dormante.

```ts
it('session Claude Code dormante : une seule fin idle, même après resend', async () => {
  // fixture, utimesSync(transcript, il y a 20 min), SessionManager comme ci-dessus
  await m['scan'](); await m['poll'](); await m['poll']()
  const ends = events.filter((e) => e.kind === 'end')
  expect(ends).toEqual([expect.objectContaining({ sessionId: 'cc:s1', reason: 'idle', ts: sessions[0].lastActivity })])
  events.length = 0
  m.resend(); await m['poll'](); await m['poll']()
  expect(events.filter((e) => e.kind === 'end')).toHaveLength(1)
})
```

Dans `test/demo.test.ts`, avec la fonction `run(seed, ms)` du fichier, sur une durée qui termine au moins une session (`run(7, 1_200_000)`, la graine se choisit si besoin) : chaque session qui a émis `done` a ensuite exactement un `end` de raison `'shutdown'`, et chaque `wait` `phase: 'end'` porte `decision: 'approved'` et `byUser: true`.

- [ ] **Step 5 : Lancer les tests et vérifier qu'ils passent**

Run: `pnpm vitest run test/session-end.test.ts test/sessions.test.ts test/demo.test.ts test/alerts.test.ts && pnpm typecheck`
Expected: PASS, et aucune erreur de type.

- [ ] **Step 6 : Commit**

```bash
git add shared/types.ts electron/normalize.ts electron/sessionEnd.ts electron/watcher.ts electron/demo.ts docs/donnees.md test/session-end.test.ts test/sessions.test.ts test/demo.test.ts
git commit -m "feat(événements): fin de session (session.shutdown ou inactivité) et décision de permission prise par l'utilisateur"
```

---

### Task 2: Texte des nouvelles lignes et classement des événements par type

**Files:**
- Modify: `src/event-text.ts` (`describeEvent`)
- Create: `src/log-filter.ts`
- Test: `test/format.test.ts`, `test/log-filter.test.ts` (nouveau)

**Interfaces:**
- Consumes : événements `end`, et `wait` avec `decision` et `byUser` (Task 1).
- Produces (`src/log-filter.ts`) :
  - `export const LOG_KINDS = ['command', 'model', 'read', 'edit', 'tool', 'skill', 'user', 'start', 'end', 'agent'] as const`
  - `export type LogKind = (typeof LOG_KINDS)[number]`
  - `export type LogShow = Record<LogKind, boolean>`
  - `export const LOG_KIND_LABEL: Record<LogKind, string>` et `export const LOG_KIND_ICON: Record<LogKind, string>` (table des Global Constraints)
  - `export function logKind(e: NeuralEvent): LogKind | null`
  - `export function allShown(): LogShow` (tout à `true`, nouvel objet à chaque appel)
  - `export function shownCount(show: LogShow): number`

- [ ] **Step 1 : Écrire les tests qui échouent**

Dans `test/format.test.ts`, ajouter au test `describeEvent` existant :

```ts
expect(describeEvent({ ...b, kind: 'end', reason: 'shutdown' })).toEqual({ icon: '■', tone: 'link', text: 'SESSION END · fermée', error: false })
expect(describeEvent({ ...b, kind: 'end', reason: 'idle' })?.text).toBe('SESSION END · inactive')
expect(describeEvent({ ...b, kind: 'done', success: true })).toEqual({ icon: '✔', tone: 'link', text: 'TASK COMPLETE', error: false })
expect(describeEvent({ ...b, kind: 'done', success: false })).toEqual({ icon: '✗', tone: 'link', text: 'TASK FAILED', error: true })
const wait = { ...b, kind: 'wait' as const, reason: 'permission' as const, requestId: 'r' }
expect(describeEvent({ ...wait, phase: 'end', decision: 'approved', byUser: true })).toEqual({ icon: '▶', tone: 'user', text: 'PERMISSION · accordée', error: false })
expect(describeEvent({ ...wait, phase: 'end', decision: 'denied', byUser: true })?.text).toBe('PERMISSION · refusée')
expect(describeEvent({ ...wait, phase: 'end', decision: 'cancelled', byUser: true })?.text).toBe('PERMISSION · annulée')
expect(describeEvent({ ...wait, phase: 'end', byUser: true })?.text).toBe('PERMISSION · répondue')
// accordée automatiquement (host_policy) ou demande : pas de ligne
expect(describeEvent({ ...wait, phase: 'end', decision: 'approved' })).toBeNull()
expect(describeEvent({ ...wait, phase: 'start' })).toBeNull()
const usage = { ...b, kind: 'usage' as const, model: 'claude-opus-5-5', input: 12_000, output: 800, cacheRead: 0, cacheWrite: 0, reasoning: 0, nanoAiu: 0, premium: 0, durationMs: 0, maxPrompt: 0 }
expect(describeEvent(usage)?.text).toBe('claude-opus-5-5 · in 12.0k · out 800')
expect(describeEvent({ ...usage, cacheRead: 9000, nanoAiu: 2_500_000_000 })?.text).toBe('claude-opus-5-5 · in 12.0k · out 800 · cache 9.0k · 2.50 AIU')
```

Dans `test/log-filter.test.ts` :

```ts
const b = { sessionId: 's', ts: 0 }
const tool = (category: Category, extra: object = {}) => ({ ...b, kind: 'tool' as const, phase: 'start' as const, callId: 'c', tool: 't', category, group: 'g', label: 'l', ...extra })
it('logKind : un type pour chaque ligne du journal', () => {
  expect(logKind(tool('command'))).toBe('command')
  expect(logKind(tool('read'))).toBe('read')
  expect(logKind(tool('edit'))).toBe('edit')
  expect(logKind(tool('skill'))).toBe('skill')
  expect(logKind(tool('read', { skill: 'tdd' }))).toBe('skill')          // lecture d'un SKILL.md
  expect(logKind(tool('subagent'))).toBe('agent')
  for (const c of ['mcp', 'web', 'system'] as const) expect(logKind(tool(c))).toBe('tool')
  expect(logKind(tool('system', { tool: 'ask_user' }))).toBe('user')
  expect(logKind(tool('system', { tool: 'AskUserQuestion' }))).toBe('user')
  expect(logKind(tool('system', { tool: 'vscode_askQuestions' }))).toBe('user')
  expect(logKind({ ...tool('command'), phase: 'end', success: false })).toBe('command') // FAIL
  expect(logKind({ ...b, kind: 'skill', name: 'x', trigger: 'user' })).toBe('skill')
  expect(logKind({ ...b, kind: 'model', model: 'm' })).toBe('model')
  expect(logKind({ ...b, kind: 'checkpoint', totalNanoAiu: 0, premiumRequests: 0, linesAdded: 0, linesRemoved: 0, filesModified: 0 })).toBe('model')
  expect(logKind({ ...b, kind: 'user' })).toBe('user')
  expect(logKind({ ...b, kind: 'wait', phase: 'end', reason: 'permission', requestId: 'r', byUser: true })).toBe('user')
  expect(logKind({ ...b, kind: 'session', cwd: '', project: 'p', version: '' })).toBe('start')
  expect(logKind({ ...b, kind: 'end', reason: 'idle' })).toBe('end')
  expect(logKind({ ...b, kind: 'done', success: true })).toBe('end')
  expect(logKind({ ...b, kind: 'subagent', phase: 'start', agentId: 'a', name: 'n' })).toBe('agent')
  expect(logKind({ ...b, kind: 'turn', phase: 'start' })).toBeNull()
})
it('toute ligne que describeEvent affiche a un type', () => {
  // usage, plus un échantillon de chaque kind ci-dessus : describeEvent(e) !== null ⇒ logKind(e) !== null
})
it('allShown, shownCount, libellés et icônes', () => {
  expect(LOG_KINDS).toHaveLength(10)
  expect(shownCount(allShown())).toBe(10)
  expect(shownCount({ ...allShown(), read: false, end: false })).toBe(8)
  expect(LOG_KIND_LABEL.user).toBe('Interventions de l’utilisateur')
  expect(LOG_KIND_ICON.end).toBe('■')
})
```

- [ ] **Step 2 : Lancer les tests et vérifier qu'ils échouent**

Run: `pnpm vitest run test/format.test.ts test/log-filter.test.ts`
Expected: FAIL (`describeEvent` renvoie `null` pour `end`, `done` et `wait` ; `src/log-filter` introuvable).

- [ ] **Step 3 : Implémenter**
  - `describeEvent` (`src/event-text.ts`) : ajouter les cas `end`, `done` et `wait` avec les textes exacts des tests (tons `'link'` et `'user'`, qui existent déjà). Pour `wait`, une ligne seulement si `phase === 'end' && byUser`. Pour `usage`, `${model} · in ${fmt(input)} · out ${fmt(output)}`, puis ` · cache ${fmt(cacheRead)}` si `cacheRead > 0`, puis ` · ${(nanoAiu / 1e9).toFixed(2)} AIU` si `nanoAiu > 0`.
  - `logKind` (`src/log-filter.ts`) : l'ordre des tests est la règle. Pour un `tool`, `skill` défini → `'skill'` ; outil de question (`QUESTION_TOOLS` de `shared/activity.ts`, ou `tool === 'AskUserQuestion'`) → `'user'` ; puis catégorie `command`/`read`/`edit`/`skill` → même nom, `subagent` → `'agent'`, toute autre → `'tool'`. `model`, `usage` et `checkpoint` → `'model'`. `user` et `wait` → `'user'`. `session` → `'start'`. `end` et `done` → `'end'`. `subagent` → `'agent'`. Le reste → `null`. Ce module n'importe que des types de `shared/` et `shared/activity.ts`.

- [ ] **Step 4 : Lancer les tests et vérifier qu'ils passent**

Run: `pnpm test && pnpm typecheck`
Expected: PASS. Si un test de la TUI ou du dashboard figeait l'ancien texte `usage` (`· 0.00 AIU`), l'adapter au nouveau texte, pas l'inverse.

- [ ] **Step 5 : Commit**

```bash
git add src/event-text.ts src/log-filter.ts test/format.test.ts test/log-filter.test.ts
git commit -m "feat(journal): lignes de fin de session, de tâche et de permission ; type de journal de chaque événement"
```

---

### Task 3: Réglage `display.logShow` et filtrage par le Feed

**Files:**
- Modify: `src/settings.ts` (type `Settings.display`, `defaultSettings`, `sanitizeSettings`)
- Modify: `tui/feed.ts` (`EventLine`, `ingest`, `snapshot`)
- Test: `test/sessions.test.ts` (à côté des tests `sanitizeSettings`), `test/tui/feed.test.ts`

**Interfaces:**
- Consumes : `LogKind`, `LogShow`, `LOG_KINDS`, `logKind`, `allShown` (Task 2).
- Produces :
  - `Settings.display.logShow: LogShow`, `allShown()` par défaut, doc : « types d'événements affichés dans les journaux de la TUI (touche f) ».
  - `EventLine.kind: LogKind | null`.
  - `FeedSnapshot.events(sessionId?, limit?)` ne renvoie que les lignes visibles (`kind === null` ou `logShow[kind]`). `limit` s'applique après le filtre.
  - `FeedSnapshot.eventSeq` compte les lignes visibles ajoutées depuis le démarrage. Il reste monotone tant que le filtre ne change pas.

- [ ] **Step 1 : Écrire les tests qui échouent**

Dans `test/sessions.test.ts` :

```ts
it('sanitizeSettings : display.logShow par défaut tout affiché ; valeurs invalides → true', () => {
  expect(defaultSettings().display.logShow).toEqual(allShown())
  expect(sanitizeSettings({ display: { logShow: { read: false, edit: 'non', end: 0 } } }).display.logShow).toEqual({ ...allShown(), read: false })
  expect(sanitizeSettings({ display: { logShow: 'tout' } }).display.logShow).toEqual(allShown())
  expect(sanitizeSettings({ display: { logShow: [false] } }).display.logShow).toEqual(allShown())
})
```

Dans `test/tui/feed.test.ts`, avec le `FakeSource` et la capture du sink déjà présents dans le fichier :

```ts
it('le filtre du journal masque les types désactivés ; eventSeq ne compte que les lignes visibles', () => {
  // Feed démarré, réglages : display.logShow.command = false
  // sink.events([commande start 'pnpm test' ts 1, user ts 2])
  const s = feed.snapshot()
  expect(s.events().map((l) => l.text.text)).toEqual(['USER PROMPT RECEIVED'])
  expect(s.eventSeq).toBe(1)
  feed.updateSettings((st) => { st.display.logShow.command = true })
  expect(feed.snapshot().events().map((l) => l.text.text)).toEqual(['COMMAND pnpm test', 'USER PROMPT RECEIVED'])
  expect(feed.snapshot().eventSeq).toBe(2)
})
it('limit s’applique après le filtre', () => {
  // command masqué ; sink.events([3 commandes, 1 lecture 'a.ts'])
  expect(feed.snapshot().events(undefined, 1).map((l) => l.kind)).toEqual(['read'])
})
```

- [ ] **Step 2 : Lancer les tests et vérifier qu'ils échouent**

Run: `pnpm vitest run test/sessions.test.ts test/tui/feed.test.ts`
Expected: FAIL (`logShow` indéfini).

- [ ] **Step 3 : Implémenter**
  - Dans `src/settings.ts`, ajouter le champ, sa valeur par défaut, et dans `sanitizeSettings` : `const ls = obj(dp.logShow)`, puis pour chaque `k` de `LOG_KINDS`, `s.display.logShow[k] = bool(ls[k], true)` (un tableau ou une chaîne n'a aucune de ces clés, donc tout reste à `true`).
  - Dans `tui/feed.ts`, `ingest` calcule `kind = logKind(e)` pour chaque ligne et la range dans `EventLine`. Ajouter un compteur par type (`Record<LogKind | 'other', number>`) incrémenté à chaque ligne. `snapshot()` filtre `ring` avec `this.effective.display.logShow` avant le `slice(-limit)`. `eventSeq` vaut `other` plus la somme des compteurs des types visibles. Garder le champ `eventSeq` privé actuel s'il sert ailleurs ; sinon le remplacer.

- [ ] **Step 4 : Lancer les tests et vérifier qu'ils passent**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5 : Commit**

```bash
git add src/settings.ts tui/feed.ts test/sessions.test.ts test/tui/feed.test.ts
git commit -m "feat(config): types d'événements affichés dans le journal (display.logShow), appliqués par le Feed"
```

---

### Task 4: Surcouche `f` du filtre, indicateurs et documentation

**Files:**
- Create: `tui/ui/filter-lines.ts`
- Modify: `tui/keys.ts`, `tui/nav.ts`, `tui/ui/app.tsx`, `tui/view-model.ts`, `tui/ui/overview-lines.ts`, `tui/ui/detail-lines.ts`
- Modify: `docs/tui.md`, `README.md` (tableau « Touches essentielles »)
- Test: `test/tui/keys.test.ts`, `test/tui/nav.test.ts`, `test/tui/filter-lines.test.ts` (nouveau), `test/tui/overview-lines.test.ts`, `test/tui/detail-lines.test.ts`, `test/tui/app.test.tsx`

**Interfaces:**
- Consumes : `LOG_KINDS`, `LOG_KIND_LABEL`, `LOG_KIND_ICON`, `LogShow`, `shownCount` (Task 2) ; `settings.display.logShow` et le filtrage de `snapshot.events()` (Task 3).
- Produces :
  - `keyToCommand('f')` → `{ type: 'overlay', which: 'filter' }`.
  - `type FilterCommand = { type: 'flt-move'; dir: 1 | -1 } | { type: 'flt-toggle' } | { type: 'flt-all' } | { type: 'back' } | { type: 'quit' }` et `filterKeyToCommand(input: string, key: Key): FilterCommand | null`. `↑`/`k` et `↓`/`j` → `flt-move` ; `Entrée`/`Espace` → `flt-toggle` ; `t` → `flt-all` ; `Échap`, `f`, `←`, `h`, `Retour arrière` → `back` ; `q` → `quit`.
  - `NavState.overlay` accepte `'filter'`. `NavState.filterCursor: number` vaut 0 au départ. `NavAction` : `which` accepte `'filter'`, plus `{ type: 'flt-move'; dir: 1 | -1 }`.
  - `filterLines(show: LogShow, cursor: number, width: number): Line[]` dans `tui/ui/filter-lines.ts`.
  - `OverviewVM.logFilter` et `DetailVM.logFilter` : `{ shown: number; total: number } | null` (`null` quand tout est affiché).
  - `logLines(vm: DetailVM, width?: number, header = true): Line[]`.

- [ ] **Step 1 : Écrire les tests qui échouent**

```ts
// test/tui/keys.test.ts
expect(keyToCommand('f', noKey)).toEqual({ type: 'overlay', which: 'filter' })
expect(filterKeyToCommand(' ', noKey)).toEqual({ type: 'flt-toggle' })
expect(filterKeyToCommand('', { ...noKey, return: true })).toEqual({ type: 'flt-toggle' })
expect(filterKeyToCommand('t', noKey)).toEqual({ type: 'flt-all' })
expect(filterKeyToCommand('f', noKey)).toEqual({ type: 'back' })
expect(filterKeyToCommand('', { ...noKey, escape: true })).toEqual({ type: 'back' })
expect(filterKeyToCommand('j', noKey)).toEqual({ type: 'flt-move', dir: 1 })
expect(KEY_HELP.some(([k]) => k === 'f')).toBe(true)

// test/tui/nav.test.ts
it('f ouvre le filtre, curseur borné ; ouvrir le filtre ramène le journal au plus récent', () => {
  let s: NavState = { ...initialNav, focus: 'log', logScroll: 7, logSeq: 40 }
  s = navReduce(s, { type: 'overlay', which: 'filter' }, rows)
  expect(s).toMatchObject({ overlay: 'filter', filterCursor: 0, logScroll: 0, logSeq: 0 })
  s = navReduce(s, { type: 'flt-move', dir: -1 }, rows)
  expect(s.filterCursor).toBe(0)
  for (let i = 0; i < 20; i++) s = navReduce(s, { type: 'flt-move', dir: 1 }, rows)
  expect(s.filterCursor).toBe(9)
  expect(navReduce(s, { type: 'back' }, rows).overlay).toBe('none')
})

// test/tui/filter-lines.test.ts
it('une ligne par type, cochée ou non, curseur ▶, compte en bas', () => {
  const t = filterLines({ ...allShown(), read: false }, 2, 80).map(text)
  expect(t[0]).toContain('FILTRE DU JOURNAL')
  expect(t.find((l) => l.includes('Commandes'))).toMatch(/\[x\] ❯ Commandes/)
  expect(t.find((l) => l.includes('Fichiers lus'))).toMatch(/^▶ \[ \] ◉ Fichiers lus/)
  expect(t.at(-1)).toContain('9/10 types affichés')
  expect(t.every((l) => [...l].length <= 80)).toBe(true)
})

// test/tui/overview-lines.test.ts : vm avec logFilter { shown: 7, total: 10 }
//   titre du journal contient 'JOURNAL · toutes les sessions · filtre 7/10' ; log vide → '(aucun événement affiché · [f] filtre)'
//   sans filtre (logFilter null) : titre inchangé, '(aucun événement)'
//   footerLine(0) contient '[f] filtre' ; footerLine(0, false, 40) ne contient plus '[f]' et garde '[?] aide' et '[q] quitter'
// test/tui/detail-lines.test.ts :
//   logLines avec logFilter { shown: 7, total: 10 } : première ligne 'filtre : 7/10 types affichés  [f] modifier'
//   logLines(vm, 80, false) : pas de ligne d'en-tête ; events vide et filtre actif → 'Aucun événement affiché (filtre).'
//   summaryLines : le titre 'JOURNAL RÉCENT' porte 'Tab → Journal complet · filtre 7/10'
//   detailFooter(0) contient '[f] filtre'
// test/tui/app.test.tsx (même montage que « Tab focalise le journal de la vue globale… ») :
it('f puis Entrée masque les commandes : le journal combiné ne les montre plus, le réglage est écrit', async () => {
  // feed factice avec une ligne COMMAND et une ligne USER ; stdin.write('f') ; stdin.write('\r') (curseur sur Commandes)
  // → updateSettings appelé ; display.logShow.command === false
  // Échap ; lastFrame() ne contient plus 'COMMAND' et contient 'filtre 9/10'
})
```

- [ ] **Step 2 : Lancer les tests et vérifier qu'ils échouent**

Run: `pnpm vitest run test/tui`
Expected: FAIL (`filterKeyToCommand`, `filterLines` et `logFilter` inexistants).

- [ ] **Step 3 : Implémenter**
  - **Touches** (`keys.ts`) : `case 'f'` dans `keyToCommand` ; `filterKeyToCommand` (voir Interfaces) ; dans `KEY_HELP`, après `x`, `['f', 'filtre du journal : types d’événements affichés']`.
  - **Navigation** (`nav.ts`) : `filterCursor` dans `NavState` et dans `initialNav`. L'action `overlay` remet aussi `filterCursor` à 0. Avec `which: 'filter'` à l'ouverture, elle remet aussi `logScroll: 0, logSeq: 0`. `flt-move` n'agit que si `overlay === 'filter'` et borne le curseur à `[0, LOG_KINDS.length - 1]`.
  - **Lignes de la surcouche** (`filter-lines.ts`) :
    - en-tête : `FILTRE DU JOURNAL` (couleur `C.title`, gras), puis `  [Entrée] afficher/masquer  [t] tout afficher  [Échap] fermer` (`C.label`) ;
    - une ligne vide, puis une ligne par type : `${curseur ? '▶' : ' '} [${montré ? 'x' : ' '}] ${LOG_KIND_ICON[k]} ${LOG_KIND_LABEL[k]}`, en `C.text` si le type est affiché, en `C.label` atténué sinon ;
    - une ligne vide, puis `${n}/10 types affichés · réglage display.logShow de config.json` ;
    - chaque ligne est coupée à `width` avec `clipLine`.
  - **App** (`app.tsx`) : une branche `view.overlay === 'filter'` avant `config` lit `filterKeyToCommand`. `flt-toggle` → `feed.updateSettings((s) => { const k = LOG_KINDS[view.filterCursor]; s.display.logShow[k] = !s.display.logShow[k] })`. `flt-all` → tous les types à `true`. Le reste passe à `dispatch`. Corps de la surcouche : `filterLines(snap.settings.display.logShow, view.filterCursor, width)`.
  - **View-model** (`view-model.ts`) : `logFilter` vaut `null` si `shownCount(show) === LOG_KINDS.length`, sinon `{ shown, total: LOG_KINDS.length }`, dans `overviewVM` comme dans `detailVM`.
  - **Vue globale** (`overview-lines.ts`) :
    - `logTitle` et `combinedLog` reçoivent `vm.logFilter`. Le titre devient `LOG_TITLE + ' · filtre 7/10'`.
    - Candidats de raccourcissement du titre focalisé : `[full + hint, full, '▶ JOURNAL' + suffixe, '▶ JOURNAL']`.
    - Journal vide et filtré : `(aucun événement affiché · [f] filtre)`.
    - `footerLine` : `["f", "filtre"]` après `Tab`, et `"f"` en tête de `FOOTER_DROP`.
  - **Détail** (`detail-lines.ts`) :
    - `logLines` : en-tête `filtre : 7/10 types affichés  [f] modifier` (`C.label`) si `header && vm.logFilter`. Vide et filtré : `Aucun événement affiché (filtre).`
    - `summaryLines` appelle `logLines(vm, width, false)` et ajoute ` · filtre 7/10` au rappel de `JOURNAL RÉCENT`.
    - `detailFooter` (dans `app.tsx`) : `['f', 'filtre']` après `x`, et `'f'` en tête de `DETAIL_FOOTER_DROP`.
  - **Documentation** :
    - `docs/tui.md`, tableau des touches : ligne `` `f` `` → « filtre du journal : affiche ou masque chaque type d'événement dans la vue globale, le Résumé et l'onglet Journal (voir [Filtre du journal](#filtre-du-journal)) ».
    - Nouvelle section `## Filtre du journal`, après « Vue globale et détail » : les dix types (table des Global Constraints) avec la ligne de journal que chacun couvre (par exemple, Fins de session : `SESSION END · fermée` (Copilot CLI) ou `· inactive` (10 min sans activité), `TASK COMPLETE`/`TASK FAILED`) ; les touches de la surcouche ; le fait que le choix est écrit dans `config.json` (`display.logShow`) et gardé d'une exécution à l'autre ; l'indicateur `filtre n/10` ; l'ouverture qui ramène le journal au plus récent ; le dashboard qui n'est pas filtré. Limite : le filtre s'applique aux 2000 dernières lignes conservées, donc un filtre étroit peut montrer moins de `display.logKeep` lignes.
    - `README.md`, « Touches essentielles » : ligne `` `f` `` → « filtrer le journal par type d'événement ».

- [ ] **Step 4 : Lancer les tests et vérifier qu'ils passent**

Run: `pnpm test && pnpm typecheck`
Expected: PASS. Les tests qui figeaient un pied de page complet sont mis à jour pour le nouveau `[f] filtre`.

- [ ] **Step 5 : Vérification manuelle**

Run: `pnpm tui --demo`. Ouvrir `f`, masquer *Commandes* et *Modèle et tokens* avec `Entrée`, fermer avec `Échap` ou `f`. Le journal combiné ne montre plus de lignes `COMMAND` ni `MODEL`/`usage`, et le titre indique `filtre 8/10`. Ouvrir une session (`1`), onglet Journal : même filtre, avec l'en-tête. `t` dans la surcouche réaffiche tout. Après une minute de démo environ, une session terminée affiche `TASK COMPLETE` puis `SESSION END · fermée`. `~/.neural-grid/config.json` contient `display.logShow`.

- [ ] **Step 6 : Commit**

```bash
git add tui/keys.ts tui/nav.ts tui/ui/app.tsx tui/view-model.ts tui/ui/overview-lines.ts tui/ui/detail-lines.ts tui/ui/filter-lines.ts docs/tui.md README.md test/tui
git commit -m "feat(tui): f ouvre le filtre du journal (dix types d'événements), indicateur filtre n/10 dans les journaux"
```
