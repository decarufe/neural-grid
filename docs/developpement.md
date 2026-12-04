# Développement et publication

## Travailler depuis le dépôt

Prérequis : une version LTS récente de Node.js (la CI prend la dernière) et pnpm.

```bash
pnpm install
pnpm tui          # TUI, sessions réelles
pnpm tui --demo   # TUI, simulation
pnpm dev          # dashboard Electron avec rechargement à chaud
pnpm demo         # dashboard, simulation de 3 sessions parallèles
pnpm test         # tests unitaires (Vitest)
pnpm typecheck    # vérification des types
pnpm dist         # produit dist/NeuralGrid.exe (portable, autonome)
pnpm build:tui    # construit le paquet npm de la TUI dans dist-tui/
```

## Auto-test visuel du dashboard

```bash
NEURAL_DEMO=1 NEURAL_SCREENSHOT=capture.png NEURAL_SCREENSHOT_DELAY=20000 [NEURAL_SCREENSHOT_KEY=1] electron .
```

## Publier une version de la TUI

**Version courante.** Poussez `main`, puis un tag `tui-vX.Y.Z` :

```bash
git tag tui-v1.1.0
git push origin tui-v1.1.0
gh run watch                  # suivre l'action « release-tui »
```

L'action vérifie le typage, lance les tests, construit le paquet, l'installe dans un dossier vide pour le tester, le met en attente sur npm avec `npm stage publish` par OIDC (aucun jeton stocké, provenance attestée), puis crée la release GitHub. **La version n'est installable qu'après votre approbation** : sur npmjs.com, paquet `neural-tui`, onglet *Staged Packages*, *Approve* (2FA demandée). La relancer est sans risque : une version déjà publiée est sautée, une release existante aussi ; une version en attente s'approuve, elle ne se relance pas. `npm stage publish` est la seule commande npm du projet : pnpm n'a pas d'équivalent. Une version publiée ne se republie jamais ; en cas de problème, passez à la version suivante. `pnpm build:tui` construit le paquet localement dans `dist-tui/` pour l'essayer (`pnpm build:tui --version X.Y.Z` pour fixer la version).

**Première publication, une seule fois.** npm ne relie un dépôt GitHub qu'à un paquet qui existe déjà :

1. un compte sur [npmjs.com](https://www.npmjs.com) avec la 2FA, puis `pnpm login` ;
2. `pnpm build:tui --version 1.0.0`, puis `pnpm publish dist-tui` ;
3. npm met la version en attente (publication par étapes) et publie à sa place un paquet vide `0.0.0-stage` : sur npmjs.com, paquet `neural-tui`, onglet *Staged Packages*, approuvez la version (2FA demandée) ;
4. sur npmjs.com, paquet `neural-tui`, *Settings → Trusted Publisher → GitHub Actions* : propriétaire `decarufe`, dépôt `neural-grid`, workflow `release-tui.yml`, sans environnement (la mise en attente, `npm stage publish`, est toujours permise) ;
5. poussez le tag `tui-v1.0.0` : l'action vérifie tout, voit que 1.0.0 existe et crée seulement la release.
