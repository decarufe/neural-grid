# Lot 3 — Gantt « temps par activité » dans la TUI : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Avant la tâche 1 :** copier ce plan dans `docs/superpowers/plans/2026-12-03-lot3-gantt-temps.md` et le committer avec la tâche 1.

**Goal :** la touche `g` fait basculer le graphique des tokens/min de la TUI vers un Gantt qui montre où le temps passe : envoi/réception, réflexion, commandes, outils. Chaque barre a sa couleur et son texte.

**Architecture :**
- Le parseur Claude Code émet un nouvel événement `span` pour la réflexion et pour l'envoi/réception. Il le calcule à partir des horodatages des lignes, sans aucun contenu.
- `SessionState` tient un journal borné d'intervalles (`spans`). Il l'alimente avec ces événements, avec `usage.durationMs` (Copilot et VS Code) et avec les débuts et fins d'outils.
- `timeSpans()` (dans `src/derive.ts`) prépare les intervalles des 10 dernières minutes. `ganttGraph()`, une fonction pure, les dessine selon l'une des deux dispositions, choisie par le réglage `display.ganttLayout`.
- La touche `g` est un état de navigation de la session TUI. Il n'est pas sauvegardé.

**Tech Stack :** TypeScript strict, Ink 6 + React 19, Vitest 3, pnpm.

**Spec :** pas de document de design séparé. Ce plan part de la demande du 2026-12-03 et des choix de l'utilisateur :
- TUI seulement, le dashboard est exclu ;
- les deux dispositions (une ligne par activité, un couloir par catégorie), au choix dans la configuration ;
- touche `g`.

## Contexte

Aujourd'hui, le graphique de la vue globale et de l'onglet Résumé montre seulement le débit de tokens. Il ne dit pas si l'agent attend le modèle, réfléchit, exécute une commande ou utilise un outil.

Un transcript Claude Code réel le permet : chaque bloc d'un message (`thinking`, `text`, `tool_use`) est écrit sur sa propre ligne JSONL, avec l'horodatage de sa fin. On l'a vérifié sur `~/.claude/projects/c--git-decarufe-neural-grid/*.jsonl`. Voici l'exemple :

```
22:16:28.326 user [text]
22:16:32.824 assistant MAQcUB [thinking]
22:16:33.226 assistant MAQcUB [text]
22:16:34.745 assistant MAQcUB [tool_use]
22:16:41.555 user [tool_result]
```

Le problème : rien n'est gardé par intervalle. Le Store garde des totaux. L'anneau du Feed ignore les fins d'outils réussies. Le parseur Claude ignore les blocs `thinking` et `text`.

## Règles de découpage du temps (décidées ici)

Les quatre catégories sont `TimeKind = 'io' | 'think' | 'command' | 'tool'` :

| TimeKind | Nom affiché | Couleur |
|---|---|---|
| `io` | Envoi/réception | `#3cc8ff` |
| `think` | Réflexion | `#ff2bd6` |
| `command` | Commande | `#ffb300` |
| `tool` | Outil | `#39ff88` |

Le texte posé sur une barre colorée est en `#0a0f14`.

**Claude Code.** Chaque fil a son propre repère, la fin de sa dernière ligne lue. Le fil principal a la clé `''`, un sous-agent a son `agentId`.
- Une ligne `assistant` couvre l'intervalle `[repère, ts]` :
  - s'il contient un bloc `thinking` ou `redacted_thinking`, l'intervalle est `think` ;
  - sinon, s'il contient un bloc `text` ou `tool_use`, il est `io`.
- Toute ligne `user` ou `assistant` déplace le repère à `max(repère, ts)`.
- Aucun span n'est émis sans repère, ni si l'intervalle est ≤ 0 ou dépasse `MAX_GAP_MS = 600_000` (reprise, compaction).
- La réflexion inclut donc l'attente du premier jeton quand la réponse commence par une réflexion. Le README le dira.

**Copilot CLI et VS Code.** Un `usage` avec `durationMs > 0` donne `io` sur `[ts - durationMs, ts]`. Il n'y a pas de réflexion chronométrée.

**Outils.** L'intervalle va de `tool start` à `tool end`, apparié par `callId`.
- `isCommandCall(e)` (`shared/command-kind.ts`) → `command`, avec le libellé `e.label`.
- Tout autre outil → `tool`, avec le libellé `` `${e.tool} ${e.label}`.trim() ``.
- Les outils de question (`QUESTION_TOOLS`, `shared/activity.ts`) sont exclus : c'est de l'attente de l'utilisateur, pas du temps du système.

**Fusion.** Un span `io` ou `think` qui commence exactement à la fin du dernier span de même type, sur le même fil, prolonge ce span au lieu d'en créer un nouveau.

## Global Constraints

- **pnpm seulement**, jamais `npm` ni `npx`. Les commandes sont `pnpm test`, `pnpm typecheck` et `pnpm exec vitest run <fichier>`.
- TDD : `pnpm test` et `pnpm typecheck` doivent être verts à la fin de chaque tâche.
- Métadonnées seulement : jamais de texte de réflexion, de message ni de résultat dans un événement ou dans le Store. Le test `test/claudeCode.test.ts:184-190` doit rester vert.
- Aucune ligne de la TUI plus large que le terminal : `lineWidth(line) <= width`.
- Le texte de l'interface est en français accentué. Les commentaires et la JSDoc sont en français.
- Commits Conventional Commits en français, avec une portée (`feat(état)`, `feat(claude)`, `feat(démo)`, `feat(config)`, `feat(tui)`, `docs`). Chaque message se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Style local : sans point-virgule, guillemets simples, sauf dans `src/state.ts` et `tui/ui/overview-lines.ts` (Prettier, guillemets doubles et points-virgules). Il faut suivre le style du fichier modifié.
- Le dashboard Electron n'affiche rien de nouveau. Il partage `SessionState`, et les spans y sont inertes.

## Review Focus

1. **Session dormante avec un outil jamais fermé** : la barre se ferme à la dernière activité de la session, elle ne s'étire pas jusqu'à maintenant. Test dans la tâche 1.
2. **Repère très ancien dans un transcript** (reprise le lendemain) : pas de réflexion de 10 h ; au-delà de `MAX_GAP_MS`, aucun span. Test dans la tâche 2.
3. **Terminal étroit et libellé plus long que la largeur** (largeur 30, commande de 200 caractères) : aucune ligne ne dépasse, le libellé est tronqué avec `…`. Test dans la tâche 4.
4. **Appels d'outils parallèles et sous-agents qui se chevauchent** : les deux barres restent visibles en mode activités, leur union s'affiche en mode couloirs, et `AskUserQuestion` n'apparaît pas. Tests dans les tâches 1 et 4.
5. **Rejeu de l'historique où les événements des sous-agents arrivent en retard** : `spans` n'est pas trié par heure, et le plafond retire le span le plus ancien par fin, pas par ordre d'insertion. `timeSpans` trie avant d'afficher. Test dans la tâche 1.

---

### Task 1 : modèle de données — événement `span`, journal `SessionState.spans`, `timeSpans()`

**Files :**
- Modify : `shared/types.ts` (type `TimeKind`, variante `span` de `NeuralEvent`)
- Modify : `src/state.ts` (`TimeSpan`, `SPAN_MAX`, `spans`, cases `span` / `usage` / `tool` de `apply`)
- Modify : `src/derive.ts` (`GanttSpan`, `timeSpans`)
- Create : `test/spans.test.ts`

**Interfaces :**
- Produces :
  - `shared/types.ts` :
    - `export type TimeKind = 'io' | 'think' | 'command' | 'tool'`
    - variante `(Base & { kind: 'span'; activity: 'io' | 'think'; start: number; agentId?: string })`, où `ts` est la fin.
  - `src/state.ts` :
    - `export interface TimeSpan { kind: TimeKind; start: number; end: number | null; label: string; agentId?: string; callId?: string }`
    - `export const SPAN_MAX = 1000`
    - `SessionState.spans: TimeSpan[]`
  - `src/derive.ts` :
    - `export interface GanttSpan { kind: TimeKind; start: number; end: number; open: boolean; label: string; agent: boolean; session?: string }`
    - `export function timeSpans(sessions: SessionState[], now: number, withSession = false): GanttSpan[]`

- [ ] **Step 1 : écrire les tests qui échouent** dans `test/spans.test.ts`. Utiliser `new SessionState('s1', 0)` et `T = 1_000_000`.
  - `'span think puis deux io contigus : le second io prolonge le premier'` :
    - événements : `think [T, T+4000]`, `io [T+4000, T+4400]`, `io [T+4400, T+6000]` ;
    - attendu : `expect(s.spans).toEqual([{ kind: 'think', start: T, end: T+4000, label: '' }, { kind: 'io', start: T+4000, end: T+6000, label: '' }])`.
  - `'deux io contigus sur des fils différents ne fusionnent pas'` : le second porte `agentId: 'a1'`, `s.spans.length === 2`, et le second a `agentId: 'a1'`.
  - `'usage : durationMs > 0 → io [ts - durationMs, ts] ; durationMs 0 → aucun span'`.
  - `'outils : Bash → command, Read → tool, read_powershell → tool, AskUserQuestion ignoré ; la fin ferme par callId'` :
    - après les starts, les spans `command` et `tool` ont `end: null` ;
    - après les ends, `end` vaut le `ts` de fin ;
    - libellés attendus : `'pnpm test'` et `'Read src/a.ts'` ;
    - aucun span pour `AskUserQuestion`.
  - `'un start rejoué (même callId ouvert) ne crée pas de doublon'`.
  - `'au-delà de SPAN_MAX : le span terminé à la fin la plus ancienne sort, même inséré en dernier ; les spans ouverts restent'` :
    - insérer `SPAN_MAX` spans `io` terminés, avec des fins croissantes à partir de `T+10_000` ;
    - puis un outil ouvert ;
    - puis un span `io` en retard qui finit à `T+1` ;
    - attendu : longueur `SPAN_MAX + 1`, le span qui finit à `T+1` est absent, l'outil ouvert est présent.
  - `timeSpans` :
    - `'garde les spans qui finissent dans les 10 dernières min, triés par début'` (`WINDOW_MS` de `src/state.ts`) ;
    - `'un span ouvert finit à now (open: true) ; session dormante : à info.lastActivity (open: false)'` : poser `s.info = { ...info, dormant: true, lastActivity: X }` ;
    - `'withSession → session = nom de la session ; agentId → agent: true'`.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/spans.test.ts`. Résultat attendu : FAIL, `spans` et `timeSpans` n'existent pas.

- [ ] **Step 3 : implémenter.**
  - Ajouter le type et la variante dans `shared/types.ts`.
  - Dans `src/state.ts`, ajouter le champ et les constantes.
  - Toujours dans `src/state.ts`, ajouter trois méthodes privées, sur le modèle de `endCommand` :
    - `pushSpan(sp)` : quand il y a plus de `SPAN_MAX` spans, retire le span terminé dont `end` est le plus petit ;
    - `endSpan(callId, ts)` ;
    - la fusion `io` / `think`.
  - Dans `apply` :
    - case `span` ;
    - case `usage` : `io` quand `e.durationMs > 0` ;
    - case `tool` : à côté du `commandLog` existant, start → `pushSpan` sauf si `QUESTION_TOOLS` contient l'outil ou si le même `callId` est déjà ouvert ; end → `endSpan`.
  - Dans `src/derive.ts`, écrire `timeSpans`. La fin d'un span ouvert vaut `s.info?.dormant ? (s.info.lastActivity ?? s.lastTs) : now`. Filtrer `end >= now - WINDOW_MS`, puis trier par `start` puis par `end`.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm exec vitest run test/spans.test.ts`, puis `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS.

- [ ] **Step 5 : committer.** Message : `feat(état): journal borné des intervalles de temps par session (réseau, réflexion, commandes, outils)`. Inclure la copie du plan dans `docs/superpowers/plans/`.

### Task 2 : parseur Claude Code — spans `think` / `io` à partir des horodatages des blocs

**Files :**
- Modify : `electron/claudeCode.ts` (`ClaudeParser` : champ `marks`, constante `MAX_GAP_MS`, appel dans `parse`)
- Test : `test/claudeCode.test.ts`

**Interfaces :**
- Consumes : la variante `span` de `NeuralEvent` (tâche 1).
- Produces : des événements `{ kind: 'span', sessionId, ts, activity, start, agentId? }` émis par `ClaudeParser.parse`.

- [ ] **Step 1 : écrire les tests qui échouent.** Construire les lignes JSONL avec les helpers du fichier de test, s'il en a, sinon avec `JSON.stringify`.
  - `'un tour : réflexion, texte et tool_use donnent think puis io ; après le tool_result, io jusqu'au bloc suivant'` :
    - lignes : user texte à `T` ; assistant `m1` `thinking` à `T+4000`, `text` à `T+4400`, `tool_use` Bash à `T+6000` ; user `tool_result` à `T+12000` ; assistant `m2` `text` à `T+15000` ;
    - spans attendus, dans l'ordre : `think [T, T+4000]`, `io [T+4000, T+4400]`, `io [T+4400, T+6000]`, `io [T+12000, T+15000]`.
  - `'un intervalle de plus de 10 min (repère ancien) ne donne aucun span'` : le user est à `T`, le thinking à `T + 600_001`.
  - `'une ligne assistant sans repère (début de lecture en cours de fichier) ne donne aucun span'`.
  - `'chaque sous-agent a son propre repère'` : lignes avec `agentId 'a1'` entrecoupées de lignes du fil principal ; chaque span porte le bon `agentId`.
  - `'un span ne porte aucun contenu'` : `Object.keys(e)` d'un span vaut exactement `['kind','sessionId','ts','activity','start']`, plus `agentId` le cas échéant.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/claudeCode.test.ts`. Résultat attendu : FAIL, aucun span émis.

- [ ] **Step 3 : implémenter dans `ClaudeParser`.**
  - Ajouter `private marks = new Map<string, number>()` et la constante de module `MAX_GAP_MS = 600_000`.
  - Dans `parse`, après le calcul de `ts` et `agent` :
    - pour une ligne `assistant`, déterminer l'activité à partir des types de blocs de `msg.content`, selon les règles plus haut ;
    - émettre le span s'il y a un repère et si `0 < ts - repère <= MAX_GAP_MS` ;
    - puis, pour toute ligne `user` ou `assistant`, `marks.set(agent ?? '', Math.max(repère ?? 0, ts))`.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm exec vitest run test/claudeCode.test.ts`, puis `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS, y compris `claudeCode.test.ts:184-190`.

- [ ] **Step 5 : committer.** Message : `feat(claude): intervalles de réflexion et d'envoi/réception déduits des horodatages des blocs (sans contenu)`.

### Task 3 : démo — de la réflexion chronométrée

**Files :**
- Modify : `electron/demo.ts:262-274`
- Test : `test/demo.test.ts`

**Interfaces :**
- Consumes : la variante `span` (tâche 1).

- [ ] **Step 1 : écrire le test qui échoue.**
  - Nom : `'la démo émet des spans think dont le début précède la fin, et l'usage qui suit couvre le reste'`.
  - Utiliser le helper `run(seed, 20_000)` du fichier.
  - Assertions :
    - il existe au moins un `span` `think` ;
    - pour chacun, `start < ts` ;
    - l'événement `usage` suivant de la même session a `ts - durationMs === span.ts`.

- [ ] **Step 2 : le lancer et vérifier qu'il échoue.** Commande : `pnpm exec vitest run test/demo.test.ts`. Résultat attendu : FAIL.

- [ ] **Step 3 : implémenter.**
  - Tirer `D = Math.round(rnd(1500, 9000))`.
  - Avec une probabilité de 0,6 :
    - émettre `{ kind: 'span', activity: 'think', start: this.t - D, ts: this.t - io, agentId }` juste avant l'`usage`, avec `io = Math.round(D * 0.4)` ;
    - donner `durationMs: io` à l'`usage`.
  - Sinon, `durationMs: D`.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS.

- [ ] **Step 5 : committer.** Message : `feat(démo): la démo simule des temps de réflexion`.

### Task 4 : rendu pur `ganttGraph` (les deux dispositions)

**Files :**
- Create : `tui/ui/gantt.ts`
- Modify : `src/settings.ts` (type `GanttLayout` seulement)
- Create : `test/tui/gantt.test.ts`

**Interfaces :**
- Consumes :
  - `GanttSpan` et `TimeKind` (tâche 1) ;
  - `Line`, `Seg`, `C`, `fit`, `lineWidth` (`tui/ui/lines.ts`) ;
  - `fmtDur` (`shared/format.ts`) ;
  - `WINDOW_MS` (`src/state.ts`).
- Produces (`tui/ui/gantt.ts`) :
  - `export type ChartView = 'tokens' | 'gantt'`
  - `export type GanttLayout = 'activities' | 'lanes'`, défini dans `src/settings.ts` dès cette tâche (type seul, à côté de `ChartRows`) et importé par `gantt.ts`. Le code de `src/` n'importe jamais depuis `tui/`.
  - `export const TIME_COLOR: Record<TimeKind, string>` et `export const TIME_NAME: Record<TimeKind, string>`, avec les valeurs du tableau du haut.
  - `export function ganttGraph(spans: GanttSpan[], now: number, width: number, rows: number, layout: GanttLayout): Line[]`. Elle renvoie exactement `rows` lignes, comme `tokenGraph`.

**Géométrie (décidée ici) :**
- `rows === 1` : bande d'une seule ligne.
  - Gouttière : `fit('TEMPS', 8)`.
  - Puis `width - 8` colonnes sur 10 min. Chaque colonne est un `█` de la couleur de la catégorie qui occupe le plus de temps dans la colonne. En cas d'égalité : `command` > `tool` > `think` > `io`.
  - Une colonne vide est une espace.
- **activities** (`rows ≥ 2`) :
  - `barRows = rows - 1`.
  - Les `barRows` spans les plus récents par début, le plus récent en bas.
  - Fenêtre `t1 = now`, `t0 = max(now - WINDOW_MS, min(début des spans affichés))`, élargie pour que `t1 - t0 ≥ 10_000`.
  - Gouttière de 8 colonnes : `fit('-' + fmtDur(now - start), 6, 'right') + ' ┤'`. Une ligne sans span reçoit 7 espaces suivies de `│`.
  - Barre : `x0 = floor((max(start, t0) - t0) / (t1 - t0) * w)` et `x1 = max(x0 + 1, ceil((end - t0) / (t1 - t0) * w))`, bornés à `w`.
  - Libellé : `préfixe + texte + ' ' + fmtDur(end - start) + (open ? ' ▸' : '')`.
    - Le texte vaut `label` s'il n'est pas vide, sinon `TIME_NAME[kind]`.
    - Le préfixe vaut `session + ' · '` si `session` existe, puis `'↳ '` si `agent`.
  - Placement : le libellé commence à `min(x0, w - L)`, borné à ≥ 0. Il est tronqué par `fit` à `w`.
  - Style d'une cellule :
    - caractère du libellé dans la barre → `{ bg: couleur, color: '#0a0f14' }` ;
    - `█` dans la barre → `{ color: couleur }` ;
    - caractère du libellé hors de la barre → `{ color: couleur }`.
    - Les cellules voisines de même style sont fusionnées en un seul `Seg`.
  - Aucun span : la première ligne de barres affiche `aucune activité sur 10 min` en `C.label`.
  - Axe : `' '.repeat(8) + '-' + fmtDur(t1 - t0) + titre centré ' TEMPS PAR ACTIVITÉ ' + '0'`, construit comme celui de `tokenGraph`.
- **lanes** :
  - Si `rows - 1 < 4`, renvoyer le rendu `activities`.
  - Sinon, quatre couloirs dans l'ordre `io`, `think`, `command`, `tool`. Chacun reçoit `floor(barRows / 4)` lignes ; le reste va aux premiers couloirs.
  - Gouttière de 12 colonnes : sur la ligne du milieu du couloir, `fit(nom, 10) + ' │'`, avec les noms `Envoi/réc.`, `Réflexion`, `Commandes`, `Outils`. Ailleurs, 11 espaces puis `│`.
  - Fenêtre fixe `[now - WINDOW_MS, now]`.
  - Colonnes occupées : l'union des `[x0, x1)` des spans du couloir. Les suites maximales de colonnes occupées forment les « segments ».
  - Texte d'un segment, posé sur la ligne du milieu, avec le style « libellé dans la barre », seulement si le segment fait au moins 4 colonnes, tronqué par `fit` à sa largeur :
    - `io` / `think` : `fmtDur(somme des durées dans le segment)` ;
    - `command` / `tool` : `label` du span le plus long du segment.
  - Axe : `' '.repeat(12) + '-10m' + ' TEMPS PAR ACTIVITÉ · 10 DERNIÈRES MIN ' + '0'`, centré de la même manière.

- [ ] **Step 1 : écrire les tests qui échouent** dans `test/tui/gantt.test.ts`. Reprendre `NOW` et `text()` de `test/tui/fixtures.ts`. Le helper local `sp(kind, startAgo, endAgo, label = '', extra = {})` construit un `GanttSpan`.
  - `'renvoie exactement rows lignes, jamais plus larges que width'` :
    - pour `rows` de 1 à 12, `width` 80 et 30, les deux dispositions ;
    - `spans` contenant une commande dont le libellé fait 200 caractères ;
    - assertions : `length === rows` et `lineWidth <= width`.
  - `'activities : libellés dans les barres, couleur de fond de la catégorie'` :
    - entrées : `sp('think', 10_000, 6_000)` et `sp('command', 6_000, 0, 'pnpm test')`, `rows = 3`, `width = 80` ;
    - la ligne 0 contient `Réflexion 4s`, la ligne 1 contient `pnpm test 6s` ;
    - le `Seg` qui contient `pnpm` a `bg === TIME_COLOR.command` ;
    - la ligne 2 contient `TEMPS PAR ACTIVITÉ` et `-10s`.
  - `'activities : un libellé plus long que sa barre déborde en couleur sans fond'` : les caractères hors de la barre ont `color === TIME_COLOR.tool` et pas de `bg`.
  - `'activities : une activité au bord droit garde son libellé entier, aligné à droite'` : `text(ligne).trimEnd().endsWith('Read a.ts 0s')`.
  - `'activities : un span ouvert finit par ▸ ; agent → ↳ ; session → préfixe « nom · »'`.
  - `'activities : sans activité, « aucune activité sur 10 min »'`.
  - `'lanes : quatre couloirs nommés dans l'ordre, axe -10m'` : avec `rows = 5`, les gouttières des lignes 0 à 3 commencent par `Envoi/réc.`, `Réflexion`, `Commandes`, `Outils`.
  - `'lanes : une commande de 2 min affiche son libellé sur fond ambre ; deux outils parallèles forment un seul segment'`.
  - `'lanes avec moins de 4 lignes de barres = rendu activities'` : `toEqual` entre les deux appels, avec `rows = 4`.
  - `'rows = 1 : bande « TEMPS » colorée par la catégorie dominante'`.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/tui/gantt.test.ts`. Résultat attendu : FAIL, module introuvable.

- [ ] **Step 3 : implémenter `tui/ui/gantt.ts`** selon la géométrie ci-dessus.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm exec vitest run test/tui/gantt.test.ts`, puis `pnpm typecheck`. Résultat attendu : PASS.

- [ ] **Step 5 : committer.** Message : `feat(tui): rendu Gantt du temps par activité, en lignes d'activités ou en couloirs`.

### Task 5 : réglage `display.ganttLayout` et sa ligne dans la configuration

**Files :**
- Modify : `src/settings.ts:184-191, 246, 363-366`
- Modify : `tui/ui/config-lines.ts` (`ConfigPath`, `CONFIG_ITEMS` après `display.chartRows`)
- Test : `test/alerts.test.ts:52-58`, `test/tui/config-lines.test.ts:57, 73-93`

**Interfaces :**
- Consumes : `GanttLayout` (tâche 4).
- Produces :
  - `Settings.display.ganttLayout: GanttLayout`, défaut `'activities'` ;
  - `ConfigPath` inclut `'display.ganttLayout'`.

- [ ] **Step 1 : écrire et mettre à jour les tests qui échouent.**
  - `test/alerts.test.ts` :
    - `expect(defaultSettings().display).toEqual({ chartRows: 'auto', links: true, logKeep: 500, ganttLayout: 'activities' })` ;
    - `sanitizeSettings({ display: { ganttLayout: 'lanes' } }).display.ganttLayout === 'lanes'` ;
    - `'diagonale'` → `'activities'`.
  - `test/tui/config-lines.test.ts` :
    - la liste des chemins contient `'display.ganttLayout'` juste après `'display.chartRows'` ;
    - texte par défaut `'une ligne par activité'` ;
    - `step(s, 1, false)` donne `'lanes'`, affiché `'un couloir par catégorie'` ;
    - `step(s, 1, false)` à `'lanes'` reste `'lanes'` ;
    - `step(s, 1, true)` revient à `'activities'`.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/alerts.test.ts test/tui/config-lines.test.ts`. Résultat attendu : FAIL.

- [ ] **Step 3 : implémenter.**
  - Ajouter le champ, avec sa JSDoc française, son défaut et son assainissement : `dp.ganttLayout === 'lanes' ? 'lanes' : 'activities'`.
  - Ajouter l'élément de configuration : groupe `AFFICHAGE`, libellé `Disposition du Gantt`, `kind: 'choice'`, `neighbor(['activities', 'lanes'], …)`.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS.

- [ ] **Step 5 : committer.** Message : `feat(config): disposition du Gantt (une ligne par activité ou un couloir par catégorie)`.

### Task 6 : view-models et choix du graphique dans la vue globale et le Résumé

**Files :**
- Modify : `tui/view-model.ts` (`OverviewVM`, `DetailVM`, `overviewVM`, `detailVM`)
- Modify : `tui/ui/overview-lines.ts:599-658` (paramètre `chart`, ligne 649)
- Modify : `tui/ui/detail-lines.ts:127-139` (paramètre `chart`)
- Modify : `test/tui/fixtures.ts` (défauts `spans: []`, `ganttLayout: 'activities'`)
- Test : `test/tui/view-model.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/detail-lines.test.ts`

**Interfaces :**
- Consumes : `timeSpans` (tâche 1), `ganttGraph` et `ChartView` (tâche 4), `display.ganttLayout` (tâche 5).
- Produces :
  - `OverviewVM.spans: GanttSpan[]`, qui vaut `timeSpans(sessions, now, rows.length > 1)` ;
  - `OverviewVM.ganttLayout: GanttLayout` ;
  - `DetailVM.spans: GanttSpan[]`, qui vaut `timeSpans([s], now)` ;
  - `DetailVM.ganttLayout: GanttLayout` ;
  - `overviewLines(vm, width, selectedId, height?, log?, chart: ChartView = 'tokens')` ;
  - `summaryLines(vm, now, width = 80, chartRows = 4, chart: ChartView = 'tokens')`.

- [ ] **Step 1 : écrire les tests qui échouent.**
  - view-model :
    - `'spans et ganttLayout viennent des sessions et de display.ganttLayout'` ;
    - avec deux sessions, les spans de la vue globale portent `session`, ceux du détail non.
  - overview-lines : `'chart = gantt : le Gantt remplace le graphique des tokens, à hauteur égale'`.
    - Avec `height = 40` : le texte contient `TEMPS PAR ACTIVITÉ` et pas `TOKENS/MIN`.
    - `overviewLines(..., 'gantt').length === overviewLines(..., 'tokens').length`.
    - La ligne `TOKENS` (totaux) reste affichée.
  - detail-lines : `'summaryLines avec chart = gantt affiche le Gantt sur chartRows lignes'`.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/tui/view-model.test.ts test/tui/overview-lines.test.ts test/tui/detail-lines.test.ts`. Résultat attendu : FAIL.

- [ ] **Step 3 : implémenter.** À la ligne 649 et dans `summaryLines`, appeler `chart === 'gantt' ? ganttGraph(spans, now, width, rows, layout) : tokenGraph(...)`. Le budget de hauteur ne change pas.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS.

- [ ] **Step 5 : committer.** Message : `feat(tui): la vue globale et le Résumé savent afficher le Gantt à la place des tokens`.

### Task 7 : touche `g`, état de navigation, pieds, aide et README

**Files :**
- Modify : `tui/keys.ts` (`case 'g'`, `KEY_HELP`)
- Modify : `tui/nav.ts` (`NavState.chart`, action `{ type: 'chart' }`, `initialNav`, `navReduce`)
- Modify : `tui/ui/app.tsx:43-46, 261-270, 281, 284` (pied du détail, passage de `view.chart`)
- Modify : `tui/ui/overview-lines.ts:501-516` (`FOOTER_DROP`, `footerLine`)
- Modify : `README.md` (tableau des touches lignes 156-173, configuration, paragraphe sur le graphique vers la ligne 184)
- Test : `test/tui/keys.test.ts`, `test/tui/nav.test.ts`, `test/tui/overview-lines.test.ts`, `test/tui/app.test.tsx`

**Interfaces :**
- Consumes : `ChartView` (tâche 4), et `overviewLines` / `summaryLines` avec le paramètre `chart` (tâche 6).
- Produces :
  - `NavState.chart: ChartView`, initial `'tokens'` ;
  - `NavAction` inclut `{ type: 'chart' }` ;
  - `keyToCommand('g', …)` renvoie `{ type: 'chart' }`.

- [ ] **Step 1 : écrire les tests qui échouent.**
  - keys :
    - `keyToCommand('g', K())` vaut `{ type: 'chart' }` ;
    - `KEY_HELP` contient `['g', 'graphique : tokens/min ⇄ temps par activité (Gantt)']`.
  - nav : `'chart bascule tokens ⇄ gantt, ignoré sous une surcouche, gardé en ouvrant et en quittant le détail'`.
  - overview-lines :
    - `footerLine` contient `[g] graphique` ;
    - à largeur réduite, `g` est la première touche retirée (`FOOTER_DROP` commence par `"g"`).
  - app :
    - `stdin.write('g')`, `tick()` : `lastFrame()` contient `TEMPS PAR ACTIVITÉ` ;
    - un second `g` fait revenir `TOKENS/MIN`.

- [ ] **Step 2 : les lancer et vérifier qu'ils échouent.** Commande : `pnpm exec vitest run test/tui/keys.test.ts test/tui/nav.test.ts test/tui/overview-lines.test.ts test/tui/app.test.tsx`. Résultat attendu : FAIL.

- [ ] **Step 3 : implémenter.**
  - Dans `navReduce`, `chart` renvoie `state` si `overlay !== 'none'`, sinon `{ ...state, chart: state.chart === 'tokens' ? 'gantt' : 'tokens' }`.
  - `app.tsx` passe `view.chart` à `overviewLines` et à `summaryLines`.
  - Ajouter `['g', 'graphique']` aux deux pieds, en première position des listes de retrait.
  - README :
    - ajouter la ligne `` | `g` | … | `` au tableau des touches ;
    - décrire `Disposition du Gantt` dans la configuration ;
    - ajouter le paragraphe **« Temps par activité (Gantt) »** : les quatre catégories et leurs couleurs, les deux dispositions, et la provenance des données (réflexion seulement pour Claude Code et la démo, attente du premier jeton comprise ; envoi/réception = durée d'appel pour Copilot et VS Code). Préciser aussi que les questions à l'utilisateur sont exclues.

- [ ] **Step 4 : vérifier que tout passe.** Commandes : `pnpm test` et `pnpm typecheck`. Résultat attendu : PASS.
  - Contrôle visuel : `pnpm tui`, puis `d` (démo), `g`, `c` → `Disposition du Gantt` → `g` encore.
  - Il faut voir les quatre couleurs, des libellés lisibles dans les barres, et aucune ligne qui déborde à 60 colonnes.

- [ ] **Step 5 : committer.** Message : `feat(tui): g bascule entre les tokens/min et le temps par activité ; aide, pieds et README`.

## Vérification de bout en bout

1. `pnpm test` et `pnpm typecheck` sont verts.
2. `pnpm tui`, puis `d` pour la démo, puis `g` : le Gantt remplace le graphique, dans la vue globale comme dans le Résumé d'une session (Entrée).
3. `c` → `Disposition du Gantt` → `→` : on passe aux couloirs. Avec un terminal de moins de 20 lignes, les couloirs retombent sur le rendu en lignes d'activités.
4. Sur une vraie session Claude Code (live), on voit des barres Réflexion et Envoi/réception entre les commandes. Sur une session Copilot, il n'y a pas de Réflexion.
5. On redimensionne le terminal à 60 colonnes : rien ne déborde.

## Exécution recommandée

**Subagent-driven** (superpowers:subagent-driven-development). Il y a sept tâches réparties sur trois couches (parseur, état, TUI). Elles s'enchaînent par des interfaces précises (`TimeSpan`, `GanttSpan`, `ganttGraph`, `ChartView`), et une revue après chaque tâche attrape une divergence de nom ou de type avant qu'elle se propage. L'autre option, **Native**, est moins chère, mais n'a pas de revue avant la fin.
