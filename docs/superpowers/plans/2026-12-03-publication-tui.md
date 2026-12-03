# Publication de la TUI sur GitHub Packages : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** les collègues installent la TUI avec `pnpm add -g @decarufe/neural-tui` depuis le registre privé de GitHub Packages, et l'auteur publie une version en poussant un tag `tui-vX.Y.Z`.

**Architecture :**
- `pnpm build:tui` regroupe la TUI avec esbuild dans un seul fichier, `dist-tui/neural-tui.mjs`. `ink` et `react` restent des dépendances externes.
- Le même script écrit dans `dist-tui/` le manifeste de publication, produit par une fonction pure et testée.
- Une action GitHub déclenchée par un tag vérifie le code, compile, installe l'archive dans un dossier vide pour la tester, publie, puis crée la release.

**Tech Stack :** TypeScript, esbuild, tsx, Vitest 3, GitHub Actions (`windows-latest`), pnpm 12.

**Spec :** [docs/superpowers/specs/2026-12-03-publication-tui-design.md](../specs/2026-12-03-publication-tui-design.md)

## Global Constraints

- **pnpm seulement**, jamais `npm` ni `npx` (`pnpm dlx` au besoin), y compris dans le workflow et la documentation.
- Nom du paquet : `@decarufe/neural-tui`. Commande : `neural-tui`. Registre : `https://npm.pkg.github.com`. Dépôt : `git+https://github.com/decarufe/neural-grid.git`.
- `engines.node` : `>=20`. Les seules `dependencies` publiées sont `ink` et `react`, avec les plages du `package.json` racine.
- Tag de release : `tui-vX.Y.Z`. La version publiée vient du tag. La `version` racine (`1.0.0`, celle d'Electron) n'est jamais modifiée.
- Sortie du build dans `dist-tui/`, ignorée par Git. Ne pas toucher à `out/` ni à `dist/`.
- `pnpm tui`, `dev`, `build`, `dist`, `test` et `typecheck` gardent leur comportement. Pas de champ `packageManager` à la racine.
- Aucun secret dans le dépôt ni dans le paquet. La CI n'utilise que `secrets.GITHUB_TOKEN`.
- Rien ne sort sur le registre npm public. Le paquet doit être privé.
- Interface, commentaires et documentation en français accentué. Conventional Commits en français. Chaque message de commit se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Style des fichiers `tui/` et `scripts/` : guillemets simples, sans point-virgule.
- TDD : `pnpm test` et `pnpm typecheck` sont verts à la fin de chaque tâche.

## Review Focus

1. **Une importation nue autre que `ink` et `react` atteint le bundle** (par exemple `three` ou `electron` via un import transitif) : le paquet installé planterait au lancement. Le build échoue avec la liste des importations fautives. Testé dans la tâche 2 (`disallowedExternals`), puis vérifié dans la CI par une installation de l'archive dans un dossier vide (tâche 3).
2. **`pnpm build:tui --version 1.0.0` : pnpm pourrait intercepter `--version`** au lieu de le transmettre au script, et le paquet serait publié en `-dev`. Le build refuse alors de publier une version en `-dev` depuis la CI. Le test de fumée vérifie que `neural-tui --version` affiche exactement la version du tag (tâches 2 et 3).
3. **Tag mal formé** (`tui-v1.0`, `tui-vfoo`) : le build échoue avant toute publication. Testé dans la tâche 2 (`releaseManifest` refuse une version qui n'est pas du semver).
4. **`neural-tui --version` ou `--help` lancé sans terminal interactif** (CI, tube) : la commande répond et quitte avec le code 0 au lieu de « nécessite un terminal interactif ». Testé dans la tâche 1 (ordre de traitement dans `main.tsx`), puis par le test de fumée de la tâche 3.
5. **Le paquet publié est visible publiquement** : vérification explicite avec `gh api`, avant toute annonce, dans la tâche 5.

---

### Task 1 : option `--version` et aide `neural-tui`

**Files :**
- Create : `tui/version.ts`
- Modify : `tui/args.ts` (`ParseResult`, options de `parseArgs`, `USAGE`)
- Modify : `tui/main.tsx` (traitement de `version` avant le contrôle du terminal)
- Test : `test/tui/args.test.ts`

**Interfaces :**
- Produces :
  - `tui/version.ts` : `export const VERSION: string`. Sa valeur est `__NEURAL_TUI_VERSION__` s'il est défini (injecté par esbuild en tâche 2), sinon `'dev'`. Déclaration : `declare const __NEURAL_TUI_VERSION__: string | undefined`, lue avec `typeof … === 'string'`.
  - `ParseResult` gagne une variante d'échec avec `version: true`. Concrètement : `{ ok: false; help: boolean; version?: true; message: string }`.

- [ ] **Step 1 : tests qui échouent** (`test/tui/args.test.ts`) :
  - `it('--version et -v demandent la version')` :
    - `expect(parseTuiArgs(['--version'])).toEqual({ ok: false, help: false, version: true, message: '' })` ;
    - même résultat pour `['-v']`.
  - Dans le test `'--help'` existant, remplacer `expect(USAGE).toContain('pnpm tui')` par :
    - `expect(USAGE.startsWith('Usage : neural-tui [options]')).toBe(true)` ;
    - `expect(USAGE).toContain('-v, --version')`.
  - `it('VERSION vaut dev hors build')` : `expect(VERSION).toBe('dev')`, avec un import depuis `../../tui/version`.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/tui/args.test.ts`. Attendu : FAIL.
- [ ] **Step 3 : implémenter.**
  - Ajouter l'option `version: { type: 'boolean', short: 'v', default: false }`. Après le test de `help`, la renvoyer : `{ ok: false, help: false, version: true, message: '' }`.
  - Dans `USAGE`, la première ligne devient `Usage : neural-tui [options]`. Ajouter la ligne `  -v, --version       affiche la version`, juste avant `-h, --help`.
  - Dans `main.tsx`, si `parsed.version`, écrire `VERSION + '\n'` sur stdout et `process.exit(0)`. Ce traitement se place avec celui de `help`, donc avant le contrôle `isTTY`.
- [ ] **Step 4 : vérifier.** Commandes : `pnpm exec vitest run test/tui/args.test.ts`, puis `pnpm test` et `pnpm typecheck`. Attendu : PASS. Aussi `pnpm tui --version | cat`, qui doit afficher `dev` et quitter avec le code 0 même sans terminal.
- [ ] **Step 5 : committer.** Message : `feat(tui): option --version et aide au nom de la commande neural-tui`.

### Task 2 : build de publication `pnpm build:tui`

**Files :**
- Create : `scripts/tui-release.ts` (fonctions pures)
- Create : `scripts/build-tui.ts` (le script)
- Create : `scripts/tui-readme.md` (le README du paquet), `scripts/package.json`
- Modify : `package.json` (script `build:tui`, `devDependency` `esbuild`)
- Modify : `tsconfig.json` (`include` gagne `"scripts"`)
- Modify : `.gitignore` (`dist-tui`)
- Test : `test/tui-release.test.ts`

**Interfaces :**
- Consumes : `VERSION` et `__NEURAL_TUI_VERSION__` (tâche 1).
- Produces (`scripts/tui-release.ts`) :
  - `export const PACKAGE_NAME = '@decarufe/neural-tui'` et `export const BIN_NAME = 'neural-tui'`.
  - `export function resolveVersion(argv: string[], rootVersion: string): string` : la valeur qui suit `--version` quand elle est présente, sinon `` `${rootVersion}-dev` ``.
  - `export function releaseManifest(root: { description?: string; dependencies?: Record<string, string> }, version: string): Record<string, unknown>`. Elle lève une `Error` si `version` n'est pas du semver (`/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/`), ou si `root.dependencies` n'a pas `ink` ou pas `react`.
  - `export function disallowedExternals(paths: string[]): string[]` : renvoie les importations externes interdites, sans doublon. Sont autorisés `ink`, `react`, tout ce qui commence par `react/` ou `ink/`, tout ce qui commence par `node:`, et les noms de `builtinModules` (`node:module`).
- `pnpm build:tui [--version X.Y.Z]` produit :
  - `dist-tui/neural-tui.mjs` ;
  - `dist-tui/package.json` ;
  - `dist-tui/README.md`.

- [ ] **Step 1 : tests qui échouent** (`test/tui-release.test.ts`) :
  - `'releaseManifest : champs de publication, dépendances reprises de la racine'`. Avec `root = { description: 'd', dependencies: { ink: '^6.8.0', react: '^19.3.1', autre: '1' } }`, le résultat vaut :
    ```ts
    {
      name: '@decarufe/neural-tui', version: '1.2.3', description: 'd', type: 'module',
      bin: { 'neural-tui': 'neural-tui.mjs' }, files: ['neural-tui.mjs', 'README.md'],
      engines: { node: '>=20' }, dependencies: { ink: '^6.8.0', react: '^19.3.1' },
      repository: { type: 'git', url: 'git+https://github.com/decarufe/neural-grid.git' },
      publishConfig: { registry: 'https://npm.pkg.github.com' }
    }
    ```
    Vérification avec `toEqual`. Le manifeste n'a donc ni `scripts`, ni `devDependencies`, ni `private`.
  - `'releaseManifest refuse une version non semver ou une racine sans ink/react'` : `toThrow` pour `'1.0'`, `'foo'`, `'v1.0.0'`, et pour une racine sans `react`. `'1.0.0-dev'` et `'1.0.0-rc.1'` sont acceptées.
  - `'resolveVersion : --version prioritaire, sinon racine + -dev'` :
    - `resolveVersion(['--version', '2.0.0'], '1.0.0') === '2.0.0'` ;
    - `resolveVersion([], '1.0.0') === '1.0.0-dev'`.
  - `'disallowedExternals garde seulement ce qui casserait le paquet installé'` : `disallowedExternals(['ink', 'react', 'react/jsx-runtime', 'node:fs', 'fs', 'three', 'electron', 'three'])` vaut `['three', 'electron']`.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/tui-release.test.ts`. Attendu : FAIL, module introuvable.
- [ ] **Step 3 : implémenter `scripts/tui-release.ts`.** Puis `pnpm add -D esbuild` (déjà autorisé dans `pnpm-workspace.yaml`).
- [ ] **Step 4 : implémenter `scripts/build-tui.ts`**, lancé par `"build:tui": "tsx scripts/build-tui.ts"`. Ajouter `scripts/package.json` (`{ "type": "module" }`, comme `tui/package.json`) pour que le `await` de premier niveau fonctionne.
  - Vider `dist-tui/`.
  - Appeler esbuild avec ces options : `entryPoints: ['tui/main.tsx']`, `bundle: true`, `platform: 'node'`, `format: 'esm'`, `target: 'node20'`, `packages: 'external'`, `outfile: 'dist-tui/neural-tui.mjs'`, `banner: { js: '#!/usr/bin/env node' }`, `define: { __NEURAL_TUI_VERSION__: JSON.stringify(version) }`, `metafile: true`, `jsx: 'automatic'`.
  - Rassembler les chemins des importations marquées `external` dans `metafile.inputs`. Si `disallowedExternals` en renvoie, quitter avec le code 1 et la liste.
  - Si la variable `CI` est définie et que la version finit par `-dev`, quitter avec le code 1, avec le message `version -dev refusée en CI : passer --version`.
  - Écrire `releaseManifest(rootPkg, version)` dans `dist-tui/package.json`, puis copier `scripts/tui-readme.md` vers `dist-tui/README.md`.
  - `scripts/tui-readme.md` est court, en français : installation, `neural-tui --demo`, `neural-tui --help`, et un renvoi au README du dépôt pour la configuration du registre.
- [ ] **Step 5 : vérifier localement.**
  - `pnpm test` et `pnpm typecheck` passent.
  - `pnpm build:tui --version 0.0.1-test` : si pnpm intercepte `--version`, passer `pnpm build:tui -- --version …` et utiliser cette forme dans la tâche 3. Ensuite, `node dist-tui/neural-tui.mjs --version` doit afficher `0.0.1-test`.
  - Installation de l'archive dans un dossier vide du scratchpad :
    - `cd dist-tui`, puis `pnpm pack --pack-destination <tmp>` ;
    - dans `<tmp>/app` : `pnpm init`, puis `pnpm add <tmp>/decarufe-neural-tui-0.0.1-test.tgz`, puis `pnpm exec neural-tui --version`, qui doit afficher `0.0.1-test` ;
    - `pnpm exec neural-tui --help` doit quitter avec le code 0.
- [ ] **Step 6 : committer.** Message : `feat(tui): build de publication autonome (esbuild) et manifeste @decarufe/neural-tui`.

### Task 3 : workflow de release `.github/workflows/release-tui.yml`

**Files :**
- Create : `.github/workflows/release-tui.yml`

**Interfaces :**
- Consumes :
  - `pnpm build:tui --version <v>`, ou la forme `-- --version` retenue à la tâche 2 ;
  - `dist-tui/` (tâche 2) ;
  - `neural-tui --version` (tâche 1).

- [ ] **Step 1 : écrire le workflow.**
  - **Déclencheur :** `on: push: tags: ['tui-v*']`.
  - **Job :** un seul job `release` sur `runs-on: windows-latest`, avec `permissions: { contents: write, packages: write }` et `defaults: run: shell: bash`.
  - **Étapes, dans l'ordre :**
    1. `actions/checkout@v4` ;
    2. `pnpm/action-setup@v4` avec `version: 12` ;
    3. `actions/setup-node@v4` avec `node-version: lts/*`, `cache: pnpm`, `registry-url: https://npm.pkg.github.com` et `scope: '@decarufe'` ;
    4. `pnpm install --frozen-lockfile`, avec `env: ELECTRON_SKIP_BINARY_DOWNLOAD: '1'` ;
    5. `pnpm typecheck` ;
    6. `pnpm test` ;
    7. `v="${GITHUB_REF_NAME#tui-v}"`, écrit dans `$GITHUB_ENV` sous le nom `VERSION` ;
    8. `pnpm build:tui --version "$VERSION"` ;
    9. test de fumée dans `$RUNNER_TEMP/app` :
       - `pnpm pack` de `dist-tui` ;
       - `pnpm init` puis `pnpm add <archive>` ;
       - `test "$(pnpm exec neural-tui --version)" = "$VERSION"` ;
       - `pnpm exec neural-tui --help > /dev/null` ;
    10. `pnpm publish dist-tui --no-git-checks`, avec `env: NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` ;
    11. `gh release create "$GITHUB_REF_NAME" --generate-notes --title "neural-tui $VERSION"`, avec `env: GH_TOKEN: ${{ github.token }}`.
  - **Commentaires en tête du fichier, en français :**
    - le déclencheur ;
    - pourquoi Windows ;
    - publier avant la release, et ne jamais republier une version.
- [ ] **Step 2 : vérifier la syntaxe.** Commande : `pnpm dlx @action-validator/cli .github/workflows/release-tui.yml`. Attendu : aucune erreur. Si l'outil est indisponible, relire le fichier par rapport à la syntaxe GitHub Actions et le noter dans le rapport.
- [ ] **Step 3 : committer.** Message : `ci: publication de la TUI sur GitHub Packages à chaque tag tui-v*`.

### Task 4 : README, installation pour les collègues et publication

**Files :**
- Modify : `README.md`. Insérer deux sections juste après `## Application terminal (TUI)` et ses sous-parties, donc avant `## Auto-test visuel`.

- [ ] **Step 1 : écrire `## Installer la TUI (collègues)`.**
  - **Prérequis :**
    - Node ≥ 20 et pnpm ;
    - `pnpm setup`, une fois, pour les commandes globales, puis rouvrir le terminal ;
    - être collaborateur du dépôt `decarufe/neural-grid`.
  - **Configuration unique avec `gh` :**
    - `gh auth login` si besoin, puis `gh auth refresh -s read:packages` ;
    - `pnpm config set @decarufe:registry https://npm.pkg.github.com` ;
    - le jeton :
      - bash : `pnpm config set //npm.pkg.github.com/:_authToken "$(gh auth token)"` ;
      - PowerShell : `pnpm config set //npm.pkg.github.com/:_authToken (gh auth token)`.
  - **Sans `gh` :** créer un jeton classique avec le droit `read:packages` (Settings → Developer settings → Personal access tokens → Tokens (classic)) et le mettre à la place de `gh auth token`.
  - **Usage :**
    - `pnpm add -g @decarufe/neural-tui` ;
    - `neural-tui`, `neural-tui --demo`, `neural-tui --help` ;
    - `pnpm update -g @decarufe/neural-tui` ;
    - `pnpm remove -g @decarufe/neural-tui`.
  - **Problèmes fréquents :**
    - `401` / `403` : jeton absent, expiré ou sans `read:packages`, ou pas collaborateur ;
    - `404` : le scope `@decarufe` ne pointe pas vers `npm.pkg.github.com` (`pnpm config get @decarufe:registry`) ;
    - `neural-tui` introuvable : `pnpm setup`, puis rouvrir le terminal.
  - Indiquer que la commande ne lit et n'écrit que les mêmes fichiers que `pnpm tui` (`~/.neural-grid`, etc.).
- [ ] **Step 2 : écrire `## Publier une version de la TUI`.**
  - Pousser `main`, puis `git tag tui-vX.Y.Z` et `git push origin tui-vX.Y.Z`.
  - L'action « release-tui » vérifie, publie et crée la release. Elle se suit avec `gh run watch`.
  - Une version publiée ne se republie pas : en cas d'échec après la publication, créer la release à la main avec `gh release create tui-vX.Y.Z --generate-notes`, sinon passer à la version suivante.
  - Ajouter un collègue : Settings → Collaborators du dépôt. L'accès au paquet suit l'accès au dépôt.
  - `pnpm build:tui` est la commande pour essayer le build localement.
- [ ] **Step 3 : dans la section TUI existante, ajouter une phrase** après le bloc `pnpm tui` : « Installée avec pnpm (voir *Installer la TUI*), la même application se lance avec `neural-tui`. »
- [ ] **Step 4 : committer.** Message : `docs: installer et publier la TUI avec GitHub Packages`.

### Task 5 : première release `1.0.0` (contrôleur, avec l'accord de l'auteur)

Cette tâche n'est pas confiée à un sous-agent. Chaque étape qui sort du poste (push, tag, configuration pnpm globale) attend l'accord explicite de l'auteur.

- [ ] **Step 1 : obtenir l'accord.** Demander à l'auteur la permission de pousser `main` et le tag `tui-v1.0.0`.
- [ ] **Step 2 : lancer et suivre.** `git push origin main`, puis `git tag tui-v1.0.0` et `git push origin tui-v1.0.0`, puis `gh run watch`. En cas d'échec avant la publication : corriger sur `main`, supprimer le tag local et distant, recommencer.
- [ ] **Step 3 : vérifier que le paquet est privé.** Commande : `gh api /user/packages/npm/neural-tui --jq '.visibility, .repository.full_name'`. Attendu : `private` et `decarufe/neural-grid`. Sinon, prévenir l'auteur tout de suite et proposer de passer le paquet en privé ou de le supprimer.
- [ ] **Step 4 : installer comme un collègue.** Avec l'accord de l'auteur, puisque ça modifie sa configuration pnpm globale :
  - suivre la section README de la tâche 4 sur ce poste (pnpm 12) ;
  - `pnpm add -g @decarufe/neural-tui`, puis `neural-tui --version`, qui doit afficher `1.0.0` ;
  - demander à l'auteur de lancer `neural-tui --demo` dans un vrai terminal ;
  - corriger le README si une commande diffère sous pnpm 12. Indiquer la variante si pnpm 10 diffère.
- [ ] **Step 5 : vérifier la release GitHub.** `gh release view tui-v1.0.0` doit exister.

## Vérification de bout en bout

1. `pnpm test` et `pnpm typecheck` sont verts. `pnpm tui --version` affiche `dev`.
2. `pnpm build:tui --version 0.0.1-test`, puis l'installation de l'archive dans un dossier vide : `neural-tui --version` affiche `0.0.1-test`.
3. Après le tag `tui-v1.0.0` :
   - l'action est verte ;
   - le paquet est privé et rattaché au dépôt ;
   - `pnpm add -g @decarufe/neural-tui` puis `neural-tui --version` donnent `1.0.0` ;
   - la release GitHub existe.
