# Publication de la TUI sur GitHub Packages : design

Date : 2026-12-03

## Intention

L'auteur veut que ses collègues installent la TUI neural-grid d'une seule commande pnpm et la lancent sans cloner le dépôt. Le dépôt `decarufe/neural-grid` doit rester **privé**. Le paquet l'est donc aussi : seules les personnes qui ont accès au dépôt peuvent l'installer.

Résultat attendu pour un collègue, après une configuration unique :

```
pnpm add -g @decarufe/neural-tui
neural-tui            # ou neural-tui --demo
pnpm update -g @decarufe/neural-tui
```

## Objectifs

- La commande `neural-tui` est installable globalement avec `pnpm add -g @decarufe/neural-tui` depuis le registre npm de GitHub Packages (`https://npm.pkg.github.com`).
- Une release se publie en poussant un tag `tui-vX.Y.Z`. Une action GitHub compile, vérifie, publie le paquet, puis crée la release GitHub.
- Le README explique pas à pas la configuration unique d'un collègue et la façon de publier une version.

## Non-objectifs

- Le dashboard Electron n'est pas distribué de cette façon.
- Pas de publication sur le registre npm public.
- Pas d'installation sans Node : il faut Node ≥ 20, exigé par Ink 6.
- Pas de mise à jour automatique dans la TUI, ni d'avis « nouvelle version disponible ».

## Anti-objectifs (échec même si « ça marche »)

- Le code devient public : dépôt rendu public, paquet publié sur npmjs.org, ou visibilité du paquet passée à public.
- `pnpm tui`, `pnpm dev`, `pnpm build`, `pnpm dist`, `pnpm test` ou `pnpm typecheck` changent de comportement pour le développement.
- L'installation télécharge Electron, three ou toute autre dépendance de développement.
- Un secret part dans le paquet ou dans le dépôt. Le seul jeton utilisé par l'action est le `GITHUB_TOKEN` fourni par GitHub.

## Contraintes

- **pnpm seulement**, jamais npm ni npx (`pnpm dlx` au besoin). Cela vaut aussi dans le workflow GitHub Actions, avec `pnpm/action-setup`, et dans la documentation donnée aux collègues.
- Le dépôt appartient au compte personnel `decarufe`. Le scope du paquet est donc forcément `@decarufe`, comme l'exige GitHub Packages. Chaque collègue doit être collaborateur du dépôt.
- Le registre npm de GitHub Packages exige un jeton pour lire, même pour installer.
- La TUI est en TypeScript avec de l'ESM, utilise un `await` de premier niveau dans `tui/main.tsx`, et `jsx: react-jsx`. Elle n'importe jamais Electron : seuls `electron/main.ts` et `preload.ts` le font. Elle ne lit aucun fichier placé à côté de son code, seulement des fichiers du dossier personnel.
- Les dépendances d'exécution sont `ink` et `react`. Tout le reste est du code du dépôt (`tui/`, `src/`, `shared/`, `electron/*.ts` sans Electron) et des modules `node:`.
- Les dossiers `out/` (electron-vite) et `dist/` (electron-builder) sont déjà pris.
- Conventions du dépôt : texte de l'interface en français, Conventional Commits en français, TDD avec Vitest.

## Approches considérées

| Approche | Pour | Contre |
|---|---|---|
| **A. GitHub Packages (choisie)** | Une commande pour installer, une pour mettre à jour. Versions propres. Publication automatique sur tag. | Chaque collègue met une fois un jeton `read:packages` dans `~/.npmrc`. |
| B. Installation depuis Git (`github:decarufe/neural-grid#tag`) | Aucun jeton : les identifiants Git suffisent. | Il faut maintenir une branche compilée. pnpm est capricieux avec les dépôts privés. `update -g` fonctionne mal. |
| C. Archive `.tgz` jointe à une release | Simple, aucun registre. | Installation en deux étapes, mise à jour entièrement manuelle. |

L'auteur a choisi **A**.

## Le design

### 1. Construction : `pnpm build:tui`

- esbuild, ajouté en `devDependency` directe, regroupe `tui/main.tsx` en un seul fichier ESM : `dist-tui/neural-tui.mjs`. Paramètres :
  - `platform: node`, `format: esm`, `target: node20` ;
  - bannière `#!/usr/bin/env node` ;
  - JSX automatique.
- `ink` et `react` restent **externes**. Ce sont les `dependencies` du paquet publié, installées par pnpm chez le collègue, et le paquet n'embarque pas une copie de React.
- Les modules `node:` sont externes.
- Tout le reste est inclus dans le fichier.
- La version du paquet est injectée dans le fichier par un `define`.
- Le script écrit aussi `dist-tui/package.json`, le manifeste de publication. Son contenu vient d'une fonction pure et testée (`releaseManifest`) :
  - `name: "@decarufe/neural-tui"`, avec la version reçue ;
  - `description` reprise de la racine ;
  - `type: "module"` et `bin: { "neural-tui": "neural-tui.mjs" }` ;
  - `files: ["neural-tui.mjs", "README.md"]` et `engines: { node: ">=20" }` ;
  - `dependencies` : `ink` et `react`, avec les plages du `package.json` racine ;
  - `repository: { type: "git", url: "git+https://github.com/decarufe/neural-grid.git" }`. GitHub s'en sert pour rattacher le paquet au dépôt, et le paquet hérite ainsi de sa visibilité privée ;
  - `publishConfig: { registry: "https://npm.pkg.github.com" }`.
  - Pas de `scripts`, pas de `devDependencies`.
- Un `README.md` court est copié dans `dist-tui/` : il dit quoi lancer et renvoie au README du dépôt.
- `dist-tui/` est ajouté au `.gitignore`.
- **Origine de la version :** l'argument `--version X.Y.Z` du script de build quand il est donné (c'est le cas dans la CI, à partir du tag). Sinon, la `version` du `package.json` racine suivie de `-dev`. Une version qui n'est pas du semver fait échouer le build.

### 2. La commande installée

- `USAGE` devient `Usage : neural-tui [options]`.
- Une nouvelle option `-v, --version` affiche la version injectée. Elle affiche `dev` sous `pnpm tui` sans build.
- Le reste du comportement est identique à `pnpm tui`.

### 3. Publication : `.github/workflows/release-tui.yml`

- **Déclencheur :** push d'un tag `tui-v*`.
- **Permissions :** `contents: write` (pour la release), `packages: write`.
- **Étapes :**
  1. checkout ;
  2. `pnpm/action-setup` ;
  3. `actions/setup-node` (Node 22, `registry-url: https://npm.pkg.github.com`, `scope: @decarufe`) ;
  4. `pnpm install --frozen-lockfile`, avec `ELECTRON_SKIP_BINARY_DOWNLOAD=1` pour ne pas télécharger le binaire Electron ;
  5. `pnpm typecheck` et `pnpm test` ;
  6. extraction de la version depuis le tag (`tui-v1.0.0` donne `1.0.0`) ;
  7. `pnpm build:tui --version <v>` ;
  8. test de fumée : `node dist-tui/neural-tui.mjs --version` doit afficher exactement `<v>`, et `--help` doit réussir ;
  9. `pnpm publish dist-tui --no-git-checks`, avec `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` ;
  10. `gh release create <tag> --generate-notes --title "neural-tui <v>"`.
- Un échec à n'importe quelle étape arrête tout : rien n'est publié.

### 4. Documentation (README)

Section **« Installer la TUI (collègues) »** :
- **Prérequis :**
  - Node ≥ 20 et pnpm ;
  - `pnpm setup`, une seule fois, pour que les commandes globales soient dans le PATH ;
  - être collaborateur du dépôt.
- **Configuration unique avec le CLI `gh` :**
  - `gh auth refresh -s read:packages`, puis
  - `pnpm config set @decarufe:registry https://npm.pkg.github.com`, puis
  - `pnpm config set //npm.pkg.github.com/:_authToken <jeton>`, où le jeton vient de `gh auth token`.
  - Les variantes PowerShell et bash sont données.
- **Sans `gh` :** créer un jeton classique avec le droit `read:packages` et le mettre à la place.
- **Commandes :** installer, lancer, mettre à jour, désinstaller.
- **Problèmes fréquents :**
  - `401` / `403` : jeton manquant ou pas collaborateur ;
  - `404` : scope mal configuré ;
  - commande introuvable : PATH, refaire `pnpm setup`.

Section **« Publier une version de la TUI »** (pour l'auteur) :
- `git tag tui-vX.Y.Z` puis `git push origin tui-vX.Y.Z` ;
- où suivre l'action ;
- comment vérifier le paquet ;
- ajouter un collègue comme collaborateur.

### 5. Première release

La première version est `1.0.0`. Le tag `tui-v1.0.0` n'est poussé qu'avec l'accord explicite de l'auteur, parce qu'une version publiée ne se réutilise pas.

## Tests

- **`releaseManifest`** (Vitest) :
  - les champs attendus ;
  - les plages de `ink` et `react` reprises de la racine ;
  - aucun `scripts` ni `devDependencies` ;
  - une version non semver est refusée.
- **`parseTuiArgs`** : `--version` et `-v` donnent un résultat « afficher la version », et `USAGE` commence par `Usage : neural-tui`.
- **Contrôle local de bout en bout, avant le premier tag :**
  - `pnpm build:tui` ;
  - `pnpm pack` dans `dist-tui/` ;
  - `pnpm add -g ./decarufe-neural-tui-*.tgz` ;
  - `neural-tui --version` puis `neural-tui --demo` dans un vrai terminal ;
  - `pnpm remove -g @decarufe/neural-tui`.

## Décisions prises par Claude (après relecture)

L'auteur ne les a pas validées. Chacune est corrigeable :

- **Système de la CI : `windows-latest`.** La suite de tests contient beaucoup de cas propres à Windows, et l'auteur développe sous Windows. Sous Linux, rien ne garantit que `pnpm test` passe. Les étapes du workflow utilisent `shell: bash`, disponible sur les runners Windows. Le coût : les minutes Windows comptent double sur un dépôt privé, ce qui reste modeste pour quelques releases par mois.
- **Version de pnpm dans la CI : fixée dans le workflow seulement** (`pnpm/action-setup` avec `version: 12`, la version majeure locale). On n'ajoute pas de champ `packageManager` à la racine, pour ne rien changer au développement.
- **Le tag est la seule source de vérité pour la version publiée.** La `version` du `package.json` racine reste celle de l'application Electron et n'est pas comparée au tag.
- **Ordre des étapes en fin de workflow : publication, puis release GitHub.** Si la publication échoue, il n'y a pas de release. Si la release échoue après une publication réussie, le job échoue visiblement, mais le paquet reste publié. Le README explique comment créer la release à la main avec `gh release create`. On ne republie jamais.
- **Vérifier que le paquet est privé fait partie de la première release.** Juste après la publication de `1.0.0`, Claude vérifie la visibilité du paquet avec `gh api` (`/user/packages/npm/neural-tui`), avant d'annoncer quoi que ce soit aux collègues. Si le paquet est public, on le passe en privé ou on le supprime tout de suite.
- **La configuration pnpm des collègues est vérifiée en conditions réelles.** Le README utilise des commandes `pnpm config set` (scope et jeton) plutôt que l'édition directe d'un fichier. On vérifie avec `pnpm config get`. Le constructeur valide ces commandes avec pnpm 12, la version locale qui a un format de registres nommés, et indique la variante pnpm 10 si elle diffère. Si `minimumReleaseAge` gêne l'installation depuis GitHub Packages, le README donne le contournement. L'auteur n'a pas ce réglage.

## Laissé au constructeur

- Le nom et l'emplacement exacts du script de build (par exemple `scripts/build-tui.ts`, lancé par `tsx`) et de la fonction `releaseManifest`.
- La forme de l'injection de version : constante globale déclarée pour TypeScript, avec un repli `dev` quand elle n'est pas définie.
- Le libellé exact des textes du README, en français.
