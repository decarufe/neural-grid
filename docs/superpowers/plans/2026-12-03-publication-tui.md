# Publication de la TUI sur le registre npm public : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** tout le monde peut installer la TUI avec `pnpm add -g neural-tui` depuis npmjs.org. L'auteur publie une version en poussant un tag `tui-vX.Y.Z`. Le projet est sous licence MIT.

**Architecture :**
- `pnpm build:tui` regroupe la TUI avec esbuild dans un seul fichier, `dist-tui/neural-tui.mjs`. `ink` et `react` restent des dépendances externes.
- Le même script écrit dans `dist-tui/` le manifeste de publication (produit par une fonction pure et testée), le README du paquet et la LICENSE.
- Une action GitHub déclenchée par un tag :
  - vérifie, compile et installe l'archive dans un dossier vide pour la tester ;
  - publie par OIDC, avec provenance, si la version n'existe pas encore ;
  - crée la release.

**Tech Stack :** TypeScript, esbuild, tsx, Vitest 3, GitHub Actions (`windows-latest`), pnpm 12.

**Spec :** [docs/superpowers/specs/2026-12-03-publication-tui-design.md](../specs/2026-12-03-publication-tui-design.md)

## Global Constraints

- **pnpm seulement**, jamais `npm` ni `npx` (`pnpm dlx` au besoin), y compris dans le workflow et la documentation. La publication se fait avec `pnpm publish`.
- Paquet `neural-tui`, commande `neural-tui`, registre `https://registry.npmjs.org/`, licence `MIT`, auteur `Eric De Carufel`, dépôt `git+https://github.com/decarufe/neural-grid.git`.
- `engines.node` : `>=20`. Les seules `dependencies` publiées sont `ink` et `react`, avec les plages du `package.json` racine.
- Tag de release : `tui-vX.Y.Z`. La version publiée vient du tag. La `version` racine (`1.0.0`, celle d'Electron) n'est jamais modifiée.
- Sortie du build dans `dist-tui/`, ignorée par Git. Ne pas toucher à `out/` ni à `dist/`.
- `pnpm tui`, `dev`, `build`, `dist`, `test` et `typecheck` gardent leur comportement. Pas de champ `packageManager` à la racine.
- Aucun jeton npm dans le dépôt ni dans les secrets GitHub : la CI publie par OIDC (`id-token: write`).
- Le paquet ne contient que `neural-tui.mjs`, `README.md`, `LICENSE` et `package.json`.
- Interface, commentaires et documentation en français accentué. Conventional Commits en français. Chaque message de commit se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Style des fichiers `tui/` et `scripts/` : guillemets simples, sans point-virgule.
- TDD : `pnpm test` et `pnpm typecheck` sont verts à la fin de chaque tâche.

## Review Focus

1. **Une importation nue autre que `ink` et `react` atteint le bundle** (par exemple `three` ou `electron` via un import transitif) : le paquet installé planterait au lancement. Le build échoue avec la liste des importations fautives. Testé dans la tâche 2 (`disallowedExternals`), puis vérifié dans la CI par une installation de l'archive dans un dossier vide (tâche 3).
2. **`pnpm build:tui --version 1.0.0` : pnpm pourrait intercepter `--version`**, et le paquet partirait en `-dev`. Le build refuse une version `-dev` en CI, et le test de fumée compare `neural-tui --version` au tag (tâches 2 et 3).
3. **Tag mal formé** (`tui-v1.0`, `tui-vfoo`) : le build échoue avant toute publication. Testé dans la tâche 2 (`releaseManifest`).
4. **`neural-tui --version` ou `--help` lancé sans terminal interactif** (CI, tube) : la commande répond et quitte avec le code 0. Testé dans la tâche 1, puis par le test de fumée de la tâche 3.
5. **Tag poussé pour une version déjà publiée** (première version publiée à la main, ou relance après l'échec de la release) : l'action saute la publication sans échouer et crée la release si elle manque. Vérifié en conditions réelles avec `tui-v1.0.0` dans la tâche 5.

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
  - `ParseResult` : l'échec devient `{ ok: false; help: boolean; version?: true; message: string }`.

- [ ] **Step 1 : tests qui échouent** (`test/tui/args.test.ts`) :
  - `it('--version et -v demandent la version')` :
    - `expect(parseTuiArgs(['--version'])).toEqual({ ok: false, help: false, version: true, message: '' })` ;
    - même résultat pour `['-v']`.
  - Dans le test `'--help'` existant, remplacer `expect(USAGE).toContain('pnpm tui')` par :
    - `expect(USAGE.startsWith('Usage : neural-tui [options]')).toBe(true)` ;
    - `expect(USAGE).toContain('-v, --version')`.
  - `it('VERSION vaut dev hors build')` : `expect(VERSION).toBe('dev')`.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/tui/args.test.ts`. Attendu : FAIL.
- [ ] **Step 3 : implémenter.**
  - Ajouter l'option `version: { type: 'boolean', short: 'v', default: false }`. Après le test de `help`, la renvoyer : `{ ok: false, help: false, version: true, message: '' }`.
  - Dans `USAGE`, la première ligne devient `Usage : neural-tui [options]`. Ajouter `  -v, --version       affiche la version` juste avant `-h, --help`.
  - Dans `main.tsx`, si `parsed.version`, écrire `VERSION + '\n'` sur stdout et `process.exit(0)`. Ce traitement se place avec celui de `help`, avant le contrôle `isTTY`.
- [ ] **Step 4 : vérifier.** Commandes : `pnpm test` et `pnpm typecheck`. Attendu : PASS. Aussi `pnpm tui --version | cat`, qui doit afficher `dev` et quitter avec le code 0.
- [ ] **Step 5 : committer.** Message : `feat(tui): option --version et aide au nom de la commande neural-tui`.

### Task 2 : licence MIT et build de publication `pnpm build:tui`

**Files :**
- Create :
  - `LICENSE` ;
  - `scripts/package.json` (`{ "type": "module" }`, comme `tui/package.json`) ;
  - `scripts/tui-release.ts` (fonctions pures) ;
  - `scripts/build-tui.ts` ;
  - `scripts/tui-readme.md`.
- Modify :
  - `package.json` : `"license": "MIT"`, script `build:tui`, `devDependency` `esbuild` ;
  - `tsconfig.json` : `include` gagne `"scripts"` ;
  - `.gitignore` : `dist-tui`.
- Test : `test/tui-release.test.ts`

**Interfaces :**
- Consumes : `__NEURAL_TUI_VERSION__` (tâche 1).
- Produces (`scripts/tui-release.ts`) :
  - `export const PACKAGE_NAME = 'neural-tui'` et `export const BIN_NAME = 'neural-tui'`.
  - `export function resolveVersion(argv: string[], rootVersion: string): string` : la valeur qui suit `--version`, sinon `` `${rootVersion}-dev` ``.
  - `export function releaseManifest(root: { description?: string; dependencies?: Record<string, string> }, version: string): Record<string, unknown>`. Elle lève une `Error` si `version` n'est pas du semver (`/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/`), ou s'il manque `ink` ou `react`.
  - `export function disallowedExternals(paths: string[]): string[]` : renvoie les importations externes interdites, sans doublon, dans l'ordre d'apparition. Sont autorisés `ink`, `react`, tout ce qui commence par `ink/` ou `react/`, par `node:`, et les noms de `builtinModules` (`node:module`).
- `pnpm build:tui [--version X.Y.Z]` produit `dist-tui/neural-tui.mjs`, `dist-tui/package.json`, `dist-tui/README.md` et `dist-tui/LICENSE`.

- [ ] **Step 1 : tests qui échouent** (`test/tui-release.test.ts`) :
  - `'releaseManifest : champs de publication, dépendances reprises de la racine'`. Avec `root = { description: 'd', dependencies: { ink: '^6.8.0', react: '^19.3.1', autre: '1' } }` et la version `'1.2.3'`, le résultat doit valoir, vérifié avec `toEqual` :
    ```ts
    {
      name: 'neural-tui', version: '1.2.3', description: 'd', license: 'MIT', author: 'Eric De Carufel',
      keywords: ['copilot', 'claude-code', 'tui', 'agents', 'monitoring'],
      type: 'module', bin: { 'neural-tui': 'neural-tui.mjs' }, files: ['neural-tui.mjs', 'README.md', 'LICENSE'],
      engines: { node: '>=20' }, dependencies: { ink: '^6.8.0', react: '^19.3.1' },
      repository: { type: 'git', url: 'git+https://github.com/decarufe/neural-grid.git' },
      homepage: 'https://github.com/decarufe/neural-grid#readme',
      bugs: { url: 'https://github.com/decarufe/neural-grid/issues' },
      publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' }
    }
    ```
  - `'releaseManifest refuse une version non semver ou une racine sans ink/react'` :
    - `toThrow` pour `'1.0'`, `'foo'`, `'v1.0.0'`, et pour une racine sans `react` ;
    - `'1.0.0-dev'` et `'1.0.0-rc.1'` sont acceptées.
  - `'resolveVersion : --version prioritaire, sinon racine + -dev'` :
    - `resolveVersion(['--version', '2.0.0'], '1.0.0') === '2.0.0'` ;
    - `resolveVersion([], '1.0.0') === '1.0.0-dev'`.
  - `'disallowedExternals garde seulement ce qui casserait le paquet installé'` : `disallowedExternals(['ink', 'react', 'react/jsx-runtime', 'node:fs', 'fs', 'three', 'electron', 'three'])` vaut `['three', 'electron']`.
- [ ] **Step 2 : vérifier l'échec.** Commande : `pnpm exec vitest run test/tui-release.test.ts`. Attendu : FAIL, module introuvable.
- [ ] **Step 3 : implémenter `scripts/tui-release.ts`.** Puis `pnpm add -D esbuild` (déjà autorisé dans `pnpm-workspace.yaml`).
- [ ] **Step 4 : écrire `LICENSE`, `scripts/tui-readme.md` et `scripts/build-tui.ts`.**
  - **`LICENSE` :** texte MIT standard, avec `Copyright (c) 2026 Eric De Carufel`.
  - **`scripts/tui-readme.md` :** c'est la page npm du paquet, en français. Il contient :
    - une phrase sur ce que fait l'outil (suivre dans le terminal les sessions GitHub Copilot CLI, Copilot Chat de VS Code et Claude Code) ;
    - les prérequis (Node ≥ 20) ;
    - `pnpm add -g neural-tui`, `pnpm dlx neural-tui --demo`, `neural-tui --help` et `pnpm update -g neural-tui` ;
    - les fichiers lus et écrits (`~/.neural-grid/config.json`) ;
    - le lien vers le dépôt et la licence MIT.
  - **`scripts/build-tui.ts`**, lancé par `"build:tui": "tsx scripts/build-tui.ts"` :
    - vider `dist-tui/` ;
    - appeler esbuild avec `entryPoints: ['tui/main.tsx']`, `bundle: true`, `platform: 'node'`, `format: 'esm'`, `target: 'node20'`, `packages: 'external'`, `outfile: 'dist-tui/neural-tui.mjs'`, `banner: { js: '#!/usr/bin/env node' }`, `define: { __NEURAL_TUI_VERSION__: JSON.stringify(version) }`, `metafile: true`, `jsx: 'automatic'` ;
    - rassembler les importations `external` de `metafile.inputs`. Si `disallowedExternals` en renvoie, quitter avec le code 1 et la liste ;
    - si la variable `CI` est définie et que la version finit par `-dev`, quitter avec le code 1 et le message `version -dev refusée en CI : passer --version` ;
    - écrire `releaseManifest(rootPkg, version)` dans `dist-tui/package.json` (JSON indenté), puis copier `scripts/tui-readme.md` vers `dist-tui/README.md` et `LICENSE` vers `dist-tui/LICENSE`.
- [ ] **Step 5 : vérifier localement.**
  - `pnpm test` et `pnpm typecheck` passent.
  - `pnpm build:tui --version 0.0.1-test` : si pnpm intercepte `--version`, utiliser `pnpm build:tui -- --version …`, et cette forme dans la tâche 3. Ensuite, `node dist-tui/neural-tui.mjs --version` doit afficher `0.0.1-test`.
  - Installation de l'archive dans un dossier vide du scratchpad :
    - `pnpm pack --pack-destination <tmp>`, lancé dans `dist-tui`. La liste des fichiers ne doit contenir que `LICENSE`, `README.md`, `neural-tui.mjs` et `package.json` ;
    - dans `<tmp>/app` : `pnpm init`, puis `pnpm add <tmp>/neural-tui-0.0.1-test.tgz` ;
    - `pnpm exec neural-tui --version` doit afficher `0.0.1-test`, et `pnpm exec neural-tui --help` doit quitter avec le code 0.
- [ ] **Step 6 : committer.** Message : `feat(tui): licence MIT et build de publication autonome (esbuild) du paquet neural-tui`.

### Task 3 : workflow de release `.github/workflows/release-tui.yml`

**Files :**
- Create : `.github/workflows/release-tui.yml`

**Interfaces :**
- Consumes :
  - `pnpm build:tui --version <v>`, ou la forme `-- --version` retenue à la tâche 2 ;
  - `dist-tui/` ;
  - `neural-tui --version`.

- [ ] **Step 1 : écrire le workflow.**
  - **Déclencheur :** `on: push: tags: ['tui-v*']`.
  - **Job :** un seul job `release` sur `runs-on: windows-latest`, avec `permissions: { contents: write, id-token: write }` et `defaults: run: shell: bash`.
  - **Étapes, dans l'ordre :**
    1. `actions/checkout@v4` ;
    2. `pnpm/action-setup@v4` avec `version: 12` ;
    3. `actions/setup-node@v4` avec `node-version: lts/*`, `cache: pnpm` et `registry-url: https://registry.npmjs.org` ;
    4. `pnpm install --frozen-lockfile`, avec `env: ELECTRON_SKIP_BINARY_DOWNLOAD: '1'` ;
    5. `pnpm typecheck` ;
    6. `pnpm test` ;
    7. `VERSION="${GITHUB_REF_NAME#tui-v}"`, écrit dans `$GITHUB_ENV` ;
    8. `pnpm build:tui --version "$VERSION"` ;
    9. test de fumée dans `$RUNNER_TEMP/app` :
       - `pnpm pack` de `dist-tui` ;
       - `pnpm init` puis `pnpm add <archive>` ;
       - `test "$(pnpm exec neural-tui --version)" = "$VERSION"` ;
       - `pnpm exec neural-tui --help > /dev/null` ;
    10. publication conditionnelle :
        - si `pnpm view "neural-tui@$VERSION" version` renvoie déjà `$VERSION`, afficher `déjà publiée, publication sautée` ;
        - sinon, `pnpm publish dist-tui --no-git-checks --provenance`, sans `NODE_AUTH_TOKEN` (OIDC) ;
    11. release conditionnelle :
        - si `gh release view "$GITHUB_REF_NAME"` réussit, la sauter ;
        - sinon, `gh release create "$GITHUB_REF_NAME" --generate-notes --title "neural-tui $VERSION"` ;
        - avec `env: GH_TOKEN: ${{ github.token }}`.
  - **Commentaires en tête du fichier, en français :**
    - le déclencheur ;
    - pourquoi Windows ;
    - l'OIDC (il faut configurer Trusted Publisher sur npmjs.com) ;
    - la relance sans risque.
- [ ] **Step 2 : vérifier la syntaxe.** Commande : `pnpm dlx @action-validator/cli .github/workflows/release-tui.yml`. Attendu : aucune erreur. Si l'outil est indisponible, relire le fichier et le noter dans le rapport.
- [ ] **Step 3 : committer.** Message : `ci: publication de la TUI sur npm (OIDC, provenance) à chaque tag tui-v*`.

### Task 4 : README, installation et publication

**Files :**
- Modify : `README.md`. Insérer deux sections après la section `## Application terminal (TUI)`, avant `## Auto-test visuel`.

- [ ] **Step 1 : écrire `## Installer la TUI`.**
  - Prérequis : Node ≥ 20 et pnpm. Lancer `pnpm setup` une fois pour les commandes globales, puis rouvrir le terminal.
  - Commandes :
    - `pnpm add -g neural-tui` ;
    - `neural-tui`, `neural-tui --demo` et `neural-tui --help` ;
    - `pnpm dlx neural-tui --demo` pour essayer sans installer ;
    - `pnpm update -g neural-tui` et `pnpm remove -g neural-tui`.
  - La commande lit et écrit les mêmes fichiers que `pnpm tui` (`~/.neural-grid`).
  - Si `neural-tui` est introuvable : `pnpm setup`, puis rouvrir le terminal.
- [ ] **Step 2 : écrire `## Publier une version de la TUI`.**
  - **Versions courantes :**
    - pousser `main`, puis `git tag tui-vX.Y.Z` et `git push origin tui-vX.Y.Z` ;
    - l'action « release-tui » vérifie, publie par OIDC et crée la release. Elle se suit avec `gh run watch` ;
    - relancer l'action est sans risque, parce qu'une version déjà publiée est sautée ;
    - une version publiée ne se republie pas : en cas de problème, passer à la version suivante.
  - **Première publication, une fois :**
    - compte npmjs.com avec 2FA, puis `pnpm login` ;
    - `pnpm build:tui --version 1.0.0` puis `pnpm publish dist-tui` ;
    - sur npmjs.com, dans `neural-tui`, aller dans Settings → Trusted Publisher → GitHub Actions et renseigner `decarufe` / `neural-grid` / `release-tui.yml` ;
    - pousser le tag `tui-v1.0.0`.
  - `pnpm build:tui` sert à essayer le build localement.
- [ ] **Step 3 : dans la section TUI existante, ajouter une phrase** après le bloc `pnpm tui` : « Installée depuis npm (voir *Installer la TUI*), la même application se lance avec `neural-tui`. »
- [ ] **Step 4 : ajouter une courte section `## Licence`** à la fin du README : « MIT, voir [LICENSE](LICENSE). »
- [ ] **Step 5 : committer.** Message : `docs: installer et publier la TUI depuis npm, licence MIT`.

### Task 5 : première release `1.0.0` (avec l'auteur)

Cette tâche n'est pas confiée à un sous-agent. Les étapes qui demandent le compte npm de l'auteur sont faites par lui. Celles qui sortent du poste (push, tag) attendent son accord explicite.

- [ ] **Step 1 : demander l'accord et pousser `main`.** Les tâches 1 à 4 se retrouvent sur GitHub.
- [ ] **Step 2 : première publication, par l'auteur.**
  - compte npmjs.com et `pnpm login` ;
  - `pnpm build:tui --version 1.0.0` puis `pnpm publish dist-tui`.
  - Si npm refuse le nom, passer à `@decarufe/neural-tui` : changer `PACKAGE_NAME`, les tests, le README et le workflow, puis recommencer.
- [ ] **Step 3 : vérifier la publication.**
  - `pnpm view neural-tui version` doit afficher `1.0.0` ;
  - `pnpm dlx neural-tui --version`, dans un dossier vide, doit afficher `1.0.0`.
- [ ] **Step 4 : relier le paquet au workflow, par l'auteur.** Configurer Trusted Publisher sur npmjs.com.
- [ ] **Step 5 : pousser le tag, avec l'accord de l'auteur.**
  - `git tag tui-v1.0.0` puis `git push origin tui-v1.0.0`, et suivre avec `gh run watch` ;
  - l'action doit être verte, avec la publication sautée et la release créée ;
  - `gh release view tui-v1.0.0` doit fonctionner.
- [ ] **Step 6 : vérifier l'OIDC à la prochaine version.** Le premier vrai test de l'OIDC est la prochaine version poussée par tag. Si elle échoue sur l'authentification, corriger la configuration Trusted Publisher ou le workflow. Ne jamais stocker de jeton npm sans l'accord de l'auteur.

## Vérification de bout en bout

1. `pnpm test` et `pnpm typecheck` sont verts. `pnpm tui --version` affiche `dev`.
2. Après `pnpm build:tui --version 0.0.1-test` et l'installation de l'archive dans un dossier vide, `neural-tui --version` affiche `0.0.1-test`. L'archive ne contient que les quatre fichiers.
3. Après la première release :
   - `pnpm dlx neural-tui --version` affiche `1.0.0` ;
   - l'action du tag `tui-v1.0.0` est verte ;
   - la release GitHub existe.
