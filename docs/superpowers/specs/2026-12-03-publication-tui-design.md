# Publication de la TUI sur le registre npm public : design

Date : 2026-12-03. Révisé le même jour : le dépôt est passé en public, la cible devient le registre npm public, sous licence MIT.

## Intention

L'auteur veut que ses collègues installent la TUI neural-grid d'une seule commande pnpm et la lancent sans cloner le dépôt. Le dépôt `decarufe/neural-grid` est maintenant **public**. L'auteur a choisi le **registre npm public** (npmjs.org) et la **licence MIT**. N'importe qui peut donc installer la TUI, sans jeton et sans accès au dépôt :

```
pnpm add -g neural-tui        # installer
neural-tui                    # ou neural-tui --demo
pnpm update -g neural-tui     # mettre à jour
pnpm dlx neural-tui --demo    # essayer sans installer
```

## Objectifs

- Le paquet `neural-tui` est publié sur `https://registry.npmjs.org`. Il fournit la commande `neural-tui` et a la licence MIT.
- Une release se publie en poussant un tag `tui-vX.Y.Z`. Une action GitHub compile, vérifie, publie le paquet avec la publication de confiance (OIDC, avec provenance, sans secret stocké), puis crée la release GitHub.
- Le dépôt contient un fichier `LICENSE` (MIT).
- Le README explique comment installer la TUI et comment publier une version.

## Non-objectifs

- Le dashboard Electron n'est pas distribué de cette façon.
- Pas d'installation sans Node : il faut Node ≥ 20, exigé par Ink 6.
- Pas de mise à jour automatique dans la TUI, ni d'avis « nouvelle version disponible ».
- GitHub Packages n'est plus utilisé.

## Anti-objectifs (échec même si « ça marche »)

- `pnpm tui`, `pnpm dev`, `pnpm build`, `pnpm dist`, `pnpm test` ou `pnpm typecheck` changent de comportement pour le développement.
- L'installation télécharge Electron, three ou toute autre dépendance de développement.
- Un secret part dans le paquet ou dans le dépôt. Aucun jeton npm n'est stocké dans GitHub : la CI publie par OIDC.
- Le paquet contient autre chose que le fichier compilé, le README, la LICENSE et le manifeste (pas de sources, pas de tests, pas de config locale).

## Contraintes

- **pnpm seulement**, jamais npm ni npx (`pnpm dlx` au besoin), y compris dans le workflow et la documentation. La publication se fait avec `pnpm publish`.
- La publication de confiance de npm ne se configure que sur un paquet qui existe déjà. La **première version est donc publiée à la main** par l'auteur, depuis son poste et avec son compte npmjs.com. Ensuite, l'auteur relie le paquet au workflow sur npmjs.com.
- La TUI est en TypeScript avec de l'ESM, utilise un `await` de premier niveau dans `tui/main.tsx`, et `jsx: react-jsx`. Elle n'importe jamais Electron : seuls `electron/main.ts` et `preload.ts` le font. Elle ne lit aucun fichier placé à côté de son code, seulement des fichiers du dossier personnel.
- Les dépendances d'exécution sont `ink` et `react`. Tout le reste est du code du dépôt et des modules `node:`.
- Les dossiers `out/` (electron-vite) et `dist/` (electron-builder) sont déjà pris.
- Conventions du dépôt : texte de l'interface en français, Conventional Commits en français, TDD avec Vitest.

## Approches considérées

| Approche | Pour | Contre |
|---|---|---|
| **Registre npm public (choisie)** | Aucune configuration chez les collègues. `pnpm dlx` fonctionne. Publication OIDC sans secret, avec provenance. | Code et paquet publics, ce que l'auteur a accepté en rendant le dépôt public. Il faut un compte npmjs.com et une première publication à la main. |
| GitHub Packages | Rattaché au dépôt. | Exige un jeton `read:packages` même pour installer un paquet public. |
| Installation depuis Git ou archive de release | Pas de registre. | Mise à jour difficile ou manuelle. |

À l'origine, l'auteur avait choisi GitHub Packages pour garder le code privé. Une fois le dépôt rendu public, il a choisi le registre npm public.

## Le design

### 1. Construction : `pnpm build:tui`

- esbuild, ajouté en `devDependency` directe, regroupe `tui/main.tsx` en un seul fichier ESM : `dist-tui/neural-tui.mjs`. Paramètres :
  - `platform: node`, `format: esm`, `target: node20` ;
  - bannière `#!/usr/bin/env node` ;
  - JSX automatique.
- `ink` et `react` restent externes : ce sont les `dependencies` du paquet. Les modules `node:` sont externes aussi.
- Le build échoue si une autre importation externe apparaît, par exemple `electron` ou `three`.
- La version du paquet est injectée dans le fichier par un `define`.
- `dist-tui/package.json` vient d'une fonction pure et testée (`releaseManifest`) :
  - `name: "neural-tui"`, avec la version reçue et la `description` de la racine ;
  - `license: "MIT"` et `author: "Eric De Carufel"` ;
  - `keywords` : `copilot`, `claude-code`, `tui`, `agents`, `monitoring` ;
  - `type: "module"` et `bin: { "neural-tui": "neural-tui.mjs" }` ;
  - `files: ["neural-tui.mjs", "README.md", "LICENSE"]` et `engines: { node: ">=20" }` ;
  - `dependencies` : `ink` et `react`, avec les plages du `package.json` racine ;
  - `repository: { type: "git", url: "git+https://github.com/decarufe/neural-grid.git" }`. La provenance OIDC exige qu'il corresponde au dépôt qui publie ;
  - `homepage: "https://github.com/decarufe/neural-grid#readme"` et `bugs: { url: "https://github.com/decarufe/neural-grid/issues" }` ;
  - `publishConfig: { access: "public", registry: "https://registry.npmjs.org/" }`.
  - Pas de `scripts`, pas de `devDependencies`.
- Le build copie dans `dist-tui/` :
  - `scripts/tui-readme.md`, sous le nom `README.md`. C'est la page npm, donc il présente l'outil, l'installation, les options et le lien vers le dépôt ;
  - `LICENSE`.
- `dist-tui/` est ajouté au `.gitignore`.
- **Origine de la version :** `--version X.Y.Z` passé au script, sinon la version racine suivie de `-dev`. Une version qui n'est pas du semver fait échouer le build. Une version `-dev` est refusée en CI.

### 2. La commande installée

- `USAGE` devient `Usage : neural-tui [options]`.
- Une nouvelle option `-v, --version` affiche la version. Elle affiche `dev` sous `pnpm tui`.
- `--version` et `--help` répondent même sans terminal interactif.

### 3. Licence

- `LICENSE` à la racine, texte MIT standard : `Copyright (c) 2026 Eric De Carufel`.
- `"license": "MIT"` dans le `package.json` racine. C'est un champ informatif, qui ne change pas le développement.

### 4. Publication : `.github/workflows/release-tui.yml`

- **Déclencheur :** push d'un tag `tui-v*`.
- **Runner :** `windows-latest`, avec `shell: bash`.
- **Permissions :** `contents: write` (release), `id-token: write` (OIDC).
- **Étapes :**
  1. checkout ;
  2. `pnpm/action-setup` (version 12) ;
  3. `actions/setup-node` (`lts/*`, `registry-url: https://registry.npmjs.org`) ;
  4. `pnpm install --frozen-lockfile`, avec `ELECTRON_SKIP_BINARY_DOWNLOAD=1` ;
  5. `pnpm typecheck` et `pnpm test` ;
  6. version tirée du tag ;
  7. `pnpm build:tui --version <v>` ;
  8. test de fumée dans un dossier vide : `pnpm pack`, `pnpm add` de l'archive, `neural-tui --version` doit afficher exactement `<v>`, et `--help` doit réussir ;
  9. **publication seulement si la version n'existe pas déjà** sur le registre (vérifiée avec `pnpm view neural-tui@<v> version`) : `pnpm publish dist-tui --no-git-checks --provenance`, authentifiée par OIDC, sans `NODE_AUTH_TOKEN` ;
  10. `gh release create <tag> --generate-notes --title "neural-tui <v>"`, sautée si la release existe déjà.
- Ce test d'existence rend le workflow relançable. Il permet aussi de pousser le tag `tui-v1.0.0` après une première publication manuelle : l'action ne crée alors que la release.

### 5. Première release (1.0.0)

Ces étapes sont faites par l'auteur, avec l'aide de Claude, parce qu'elles demandent son compte :

1. Créer un compte sur npmjs.com, avec 2FA, s'il n'en a pas.
2. Lancer `pnpm login` sur son poste.
3. Lancer `pnpm build:tui --version 1.0.0`, puis `pnpm publish dist-tui`.
4. Sur npmjs.com, dans le paquet `neural-tui`, aller dans Settings → Trusted Publisher → GitHub Actions et renseigner :
   - propriétaire `decarufe` ;
   - dépôt `neural-grid` ;
   - workflow `release-tui.yml`.
5. Pousser `main` et le tag `tui-v1.0.0`. L'action vérifie tout, voit que `1.0.0` existe déjà et crée seulement la release.
6. Les versions suivantes passent uniquement par un tag.

Si npm refuse le nom `neural-tui`, parce qu'il est jugé trop proche d'un paquet existant, on prend `@decarufe/neural-tui`, publié en accès public. Le design reste le même, seul le nom change.

## Tests

- **`releaseManifest`** (Vitest) :
  - les champs attendus ;
  - les plages de `ink` et `react` reprises de la racine ;
  - aucun `scripts` ni `devDependencies` ;
  - une version non semver est refusée.
- **`disallowedExternals`** : seuls `ink`, `react` et les modules intégrés de Node passent.
- **`parseTuiArgs`** : `--version` et `-v` ; `USAGE` commence par `Usage : neural-tui`.
- **Contrôle local :**
  - `pnpm build:tui` ;
  - `pnpm pack` et `pnpm add` de l'archive dans un dossier vide ;
  - `neural-tui --version`.

## Décisions prises par Claude

L'auteur ne les a pas validées. Chacune est corrigeable :

- **Nom sans scope, `neural-tui`.** C'est la commande la plus courte à taper, et le nom est libre. Repli possible : `@decarufe/neural-tui`.
- **CI sous `windows-latest`.** Beaucoup de tests sont propres à Windows. C'est gratuit maintenant que le dépôt est public.
- **pnpm fixé à la version 12 dans le workflow seulement**, sans champ `packageManager` à la racine. pnpm 12 gère l'OIDC pour `pnpm publish`. Si la première publication par la CI échoue sur l'authentification, on corrige la configuration OIDC. On ne stocke pas de jeton npm sans en parler avec l'auteur.
- **Le tag est la seule source de vérité pour la version publiée.** La `version` racine reste celle d'Electron.
- **Ordre en fin de workflow : publication, puis release**, chacune sautée si elle existe déjà. Une version publiée n'est jamais republiée.
- **Le README du paquet est en français**, comme le reste du projet.

## Laissé au constructeur

- Le nom et l'emplacement exacts des scripts, par exemple `scripts/build-tui.ts` lancé par `tsx`, et `scripts/tui-release.ts` pour les fonctions pures.
- La forme de l'injection de version : constante globale déclarée pour TypeScript, avec un repli `dev`.
- Le libellé des textes du README.
