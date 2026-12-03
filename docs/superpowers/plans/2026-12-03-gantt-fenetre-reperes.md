# Gantt : fenêtre fixe réglable et repères verticaux : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** le Gantt couvre toujours une fenêtre fixe (`display.ganttWindowMin`, 5 min par défaut) et affiche des repères verticaux (`display.ganttMarks`, 4 par défaut), réglables dans la page `c`.

**Architecture :** deux réglages ajoutés à `Settings.display`. Ils sont transmis par les view-models à `timeSpans`, qui reçoit la fenêtre, et à `ganttGraph`, qui reçoit en sixième paramètre optionnel la fenêtre et le nombre de repères.

**Tech Stack :** TypeScript, Ink 6, Vitest 3, pnpm.

**Spec :** [docs/superpowers/specs/2026-12-03-gantt-fenetre-reperes-design.md](../specs/2026-12-03-gantt-fenetre-reperes-design.md)

## Global Constraints

- **pnpm seulement.** Commandes : `pnpm test`, `pnpm typecheck` et `pnpm exec vitest run <fichier>`.
- Aucune ligne de la TUI plus large que le terminal (`lineWidth(line) <= width`). `ganttGraph` renvoie exactement `rows` lignes.
- Fenêtres permises : `[1, 5, 10, 15, 30, 60]` min, défaut `5`. Repères de `0` à `10`, défaut `4`.
- Repère `┊` en `C.label` dans les cases vides. Sur l'axe, `┴` uniquement à la place d'un `─`.
- Titre ` TEMPS PAR ACTIVITÉ · N MIN `, borne gauche `-Nm`, message `aucune activité sur N min`.
- Le graphique des tokens et `WINDOW_MS` ne changent pas.
- Style : `src/state.ts` et `tui/ui/overview-lines.ts` avec guillemets doubles et points-virgules ; ailleurs guillemets simples, sans point-virgule.
- Interface et commentaires en français accentué. Conventional Commits en français, chaque message se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Repère sur une colonne occupée par une barre ou un libellé** : la barre ou le libellé restent intacts (tâche 2).
2. **Repère qui tomberait sur le titre ou sur `-5m` de l'axe** : le titre et la borne restent intacts (tâche 2).
3. **Terminal étroit (largeur 30) avec 10 repères et une fenêtre de 60 min** : exactement `rows` lignes, aucune plus large que `width` (tâche 2).
4. **Span commencé avant la fenêtre** : la barre part de la colonne 0 et le libellé affiche la durée complète (tâche 2).
5. **`config.json` qui contient `ganttWindowMin: 7` ou `ganttMarks: 99`** : ramenés à `5` et `10` (tâche 1).

---

### Task 1 : réglages et page de configuration

**Files :**
- Modify : `src/settings.ts` (type `GanttWindow`, `GANTT_WINDOWS`, champs, défauts, assainissement)
- Modify : `tui/ui/config-lines.ts` (`ConfigPath`, deux éléments après `display.ganttLayout`)
- Test : `test/alerts.test.ts`, `test/tui/config-lines.test.ts`

**Interfaces :**
- Produces :
  - `export const GANTT_WINDOWS = [1, 5, 10, 15, 30, 60] as const` et `export type GanttWindow = (typeof GANTT_WINDOWS)[number]` ;
  - `Settings.display.ganttWindowMin: GanttWindow`, défaut `5` ;
  - `Settings.display.ganttMarks: number`, défaut `4`.

- [ ] **Step 1 : tests qui échouent.**
  - `defaultSettings().display` vaut `{ chartRows: 'auto', links: true, logKeep: 500, ganttLayout: 'activities', ganttWindowMin: 5, ganttMarks: 4 }`.
  - Assainissement de `ganttWindowMin` : `30` → `30` ; `7` → `5` ; `'10'` → `5`.
  - Assainissement de `ganttMarks` : `0` → `0` ; `99` → `10` ; `-3` → `0` ; `2.6` → `3` ; `'x'` → `4`.
  - config-lines :
    - chemins `'display.ganttWindowMin'` et `'display.ganttMarks'` juste après `'display.ganttLayout'` ;
    - libellés `Fenêtre du Gantt` (texte `5 min`) et `Repères du Gantt` (texte `4`, et `aucun` à 0) ;
    - `step` sans retour : de 60 reste 60, de 10 reste 10 ;
    - `step` avec retour : de 60 revient à 1, de 10 revient à 0.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/alerts.test.ts test/tui/config-lines.test.ts`. Attendu : FAIL.
- [ ] **Step 3 : implémenter**, avec la JSDoc en français.
- [ ] **Step 4 : vérifier.** Commandes : `pnpm test` et `pnpm typecheck`. Attendu : PASS.
- [ ] **Step 5 : committer.** Message : `feat(config): fenêtre et repères du Gantt`.

### Task 2 : fenêtre fixe et repères dans le rendu

**Files :**
- Modify : `src/derive.ts` (`timeSpans` : paramètre `windowMs`)
- Modify : `tui/ui/gantt.ts`
- Modify : `tui/view-model.ts`, `tui/ui/overview-lines.ts`, `tui/ui/detail-lines.ts`, `test/tui/fixtures.ts`
- Test : `test/tui/gantt.test.ts`, `test/spans.test.ts`, `test/tui/view-model.test.ts`

**Interfaces :**
- Consumes : `display.ganttWindowMin` et `display.ganttMarks` (tâche 1).
- Produces :
  - `timeSpans(sessions, now, withSession = false, windowMs = WINDOW_MS)` ;
  - `export interface GanttOptions { windowMs?: number; marks?: number }` ;
  - `ganttGraph(spans, now, width, rows, layout, opts: GanttOptions = {})`, avec par défaut `windowMs = WINDOW_MS` et `marks = 0` ;
  - `OverviewVM` et `DetailVM` gagnent `ganttWindowMs: number` et `ganttMarks: number`. Leurs `spans` sont calculés avec cette fenêtre.

- [ ] **Step 1 : tests qui échouent.**
  - spans : `'timeSpans : windowMs borne la fenêtre'`. Un span qui finit à `now - 6 min` est gardé par défaut et écarté avec `windowMs = 300_000`.
  - gantt :
    - `'activities : fenêtre fixe, l'axe ne se resserre plus'` : `ganttGraph([sp('command', 6_000, 0, 'pnpm test')], NOW, 80, 2, 'activities', { windowMs: 300_000 })` :
      - la ligne d'axe commence par `' '.repeat(8) + '-5m'` et contient `TEMPS PAR ACTIVITÉ · 5 MIN` ;
      - la barre occupe les dernières colonnes (`x0 >= 70`) et le libellé déborde à gauche, aligné à droite.
    - `'span commencé avant la fenêtre : coupé à gauche, durée complète'` : `sp('think', 400_000, 200_000)` avec 5 min. La première case de barre est la colonne 0, et le libellé contient `Réflexion 3m 20s`.
    - `'sans activité : « aucune activité sur 1 min »'`, avec `windowMs: 60_000`.
    - `'lanes : axe -15m et titre · 15 MIN'`.
    - `'repères : ┊ dans les cases vides seulement, ┴ sur l'axe'` : `rows = 4`, largeur 80 (donc `w = 72`), `marks: 3`, `windowMs: 300_000`, aucun span :
      - les colonnes 18, 36 et 54 des lignes de barres valent `┊`, avec `color === C.label` ;
      - sur l'axe, les colonnes `8 + 18` et `8 + 54` valent `┴`. La colonne `8 + 36` est dans le titre, qui reste intact.
    - `'un repère ne recouvre jamais une barre ni un libellé'` : une commande qui couvre toute la fenêtre, avec `marks: 4`. La ligne de barres ne contient aucun `┊`.
    - Ajouter `{ windowMs: 3_600_000, marks: 10 }` à la boucle de `'renvoie exactement rows lignes, jamais plus larges que width'`.
    - Mettre à jour les attentes existantes qui supposaient le resserrement (`-10s`) ou `10 DERNIÈRES MIN`. Leur sens est conservé.
  - view-model : `ganttWindowMs === 300_000` et `ganttMarks === 4` avec les réglages par défaut. Les spans de la vue globale ignorent un span vieux de 6 min.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/tui/gantt.test.ts test/spans.test.ts test/tui/view-model.test.ts`. Attendu : FAIL.
- [ ] **Step 3 : implémenter.**
  - **`activities` :**
    - `t0 = now - windowMs`, et on retire `MIN_SPAN_MS` ;
    - les lignes vides deviennent des lignes de cases (gouttière + cases vides), pour porter les repères.
  - **`band` et `lanes`** utilisent `windowMs`.
  - **Repères :** une fonction `markCols(w, marks): Set<number>` ; une fonction qui pose `┊` dans les cellules `style === null` ; l'axe remplace par `┴` les `─` aux colonnes `gutter + x`.
  - **Libellés :** `-${windowMs / 60_000}m`, ` TEMPS PAR ACTIVITÉ · ${n} MIN ` et `aucune activité sur ${n} min`.
  - **View-models :** `overviewVM` et `detailVM` lisent `snap.settings.display` et appellent `timeSpans(…, windowMs)`. `overviewLines` et `summaryLines` passent `{ windowMs: vm.ganttWindowMs, marks: vm.ganttMarks }`.
- [ ] **Step 4 : vérifier.** Commandes : `pnpm test` et `pnpm typecheck`. Attendu : PASS.
- [ ] **Step 5 : committer.** Message : `feat(tui): le Gantt garde une fenêtre fixe réglable et affiche des repères verticaux`.

### Task 3 : README

**Files :**
- Modify : `README.md` (liste des réglages *Affichage* et paragraphe « Temps par activité (Gantt) »)

- [ ] **Step 1 : mettre à jour le README.**
  - Ajouter à la liste *Affichage* « fenêtre du Gantt (1 à 60 min, 5 par défaut) » et « repères du Gantt (0 à 10, 4 par défaut) ».
  - Dans le paragraphe Gantt, remplacer toute mention des « 10 dernières minutes » ou du resserrement de l'axe. Décrire la fenêtre fixe et les repères `┊`.
- [ ] **Step 2 : committer.** Message : `docs: fenêtre et repères du Gantt dans le README`.

## Vérification de bout en bout

1. `pnpm test` et `pnpm typecheck` sont verts.
2. Rendu sur données réelles avec le script de contrôle du scratchpad : aucune ligne ne déborde à 100 et 60 colonnes, avec 1 et 60 min, 0 et 10 repères.
