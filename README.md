# NEURAL//GRID

Suivez vos agents de code depuis le terminal. `neural-tui` montre en direct vos sessions **GitHub Copilot CLI**, **Copilot Chat de VS Code** et **Claude Code** :

- ce que fait chaque agent ;
- s'il attend votre permission ou votre réponse ;
- où il en est et combien il consomme (crédits, tokens, $) ;
- les commandes qu'il exécute ;
- où passe son temps.

Le dépôt contient aussi un [dashboard graphique](docs/dashboard.md) (Electron), qui lit les mêmes sessions.

## Installation

Il vous faut :

- **Node.js 20** ou plus récent ;
- **pnpm** ;
- un terminal UTF-8 avec couleurs 24 bits : Windows Terminal, le terminal de VS Code ou iTerm2, par exemple.

```bash
pnpm add -g neural-tui
```

Si la commande `neural-tui` est introuvable ensuite, lancez `pnpm setup` une fois, puis rouvrez le terminal.

Pour essayer sans rien installer :

```bash
pnpm dlx neural-tui --demo
```

## Premiers pas

**1. Faites un tour en démo.** La démo simule trois agents qui travaillent en parallèle, sans toucher à vos fichiers.

```bash
neural-tui --demo
```

**2. Passez à vos vraies sessions.** Lancez `neural-tui` sans option, ou appuyez sur `d` pendant la démo. La TUI trouve seule les sessions actives de la dernière heure (durée réglable) :

- Copilot CLI dans `~/.copilot` ;
- Claude Code dans `~/.claude` ;
- Copilot Chat dans le stockage de VS Code.

Rien à configurer. Si aucune session n'est trouvée, l'écran indique où la TUI a cherché.

**3. Lisez la vue globale.** De haut en bas :

- la consommation ;
- un graphique des tokens par minute ;
- les alertes ;
- une ligne par session : état, progression, fin estimée, consommation, contexte, travaux en cours ;
- le journal combiné de toutes les sessions.

**4. Ouvrez une session.** Choisissez-la avec `↑` `↓`, puis `Entrée`. Le détail a trois onglets, que `Tab` fait défiler :

- **Résumé** : progression, todos de l'agent, plan ;
- **Outils** : outils, modèles, fichiers édités ;
- **Journal** : tous les événements de la session.

`Échap` revient à la vue globale.

**5. Répondez aux alertes.** Quand un agent attend une permission ou vous pose une question, une alerte s'affiche et le terminal sonne. Allez répondre dans l'agent, puis appuyez sur `a` pour acquitter l'alerte.

**6. Voyez où passe le temps.** `g` remplace le graphique des tokens par un diagramme de Gantt : envoi/réception, réflexion, commandes et outils, chacun de sa couleur.

**7. Réglez à votre goût.** `c` ouvre la page de configuration. Vous y réglez :

- le nombre de sessions suivies et la durée de rétention ;
- l'unité de consommation ;
- la hauteur du graphique et la fenêtre du Gantt.

Les réglages sont enregistrés dans `~/.neural-grid/config.json`.

### Touches essentielles

| Touche | Action |
|---|---|
| `↑` `↓` | choisir une session, faire défiler |
| `Entrée` / `Échap` | ouvrir le détail d'une session / revenir |
| `Tab` | onglet suivant (détail), journal combiné (vue globale) |
| `a` | acquitter les alertes |
| `g` | tokens par minute ⇄ temps par activité |
| `u` | unité : tokens → AIU → $ |
| `x` | commandes de la session, avec leur sortie (depuis le détail) |
| `f` | filtrer le journal par type d'événement |
| `d` | basculer entre vos sessions et la démo |
| `c` | configuration |
| `?` | aide complète |
| `q` | quitter |

`neural-tui --help` liste toutes les options de la ligne de commande.

## Vos données

La TUI lit les journaux locaux des agents sans jamais les modifier, et n'en garde que des métadonnées : noms d'outils, chemins, commandes (4 000 caractères au plus par appel, en mémoire seulement), compteurs. Le texte de vos conversations n'est ni gardé ni envoyé. La TUI n'ouvre aucun port.

Seuls deux usages sortent de la machine :

- **la jauge d'abonnement Claude :** au plus un appel par minute vers Anthropic. `--no-claude-online` le coupe ;
- **l'estimation de fin par le modèle :** désactivée par défaut, elle s'active avec `--ai-estimate`.

Le détail est dans [Données et confidentialité](docs/donnees.md).

## Mettre à jour ou désinstaller

```bash
pnpm update -g neural-tui
pnpm remove -g neural-tui
```

## Aller plus loin

- [Référence de la TUI](docs/tui.md) : tous les réglages, options et touches, l'arrêt de processus et le Gantt.
- [Données et confidentialité](docs/donnees.md) : fichiers lus, mode Claude, estimation par le modèle.
- [Dashboard Electron](docs/dashboard.md) : l'application graphique.
- [Développement et publication](docs/developpement.md) : travailler depuis le dépôt et publier une version.

## Licence

MIT, voir [LICENSE](LICENSE).
