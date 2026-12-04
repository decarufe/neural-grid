# neural-tui

Suivez dans le terminal vos sessions d'agents **GitHub Copilot CLI**, **Copilot Chat de VS Code** et **Claude Code** : état de chaque session, attentes de permission ou de réponse, progression, consommation (crédits, tokens, $), commandes en cours, journal combiné, et un Gantt du temps passé (envoi/réception, réflexion, commandes, outils).

## Installation

Il faut Node.js 20 ou plus récent.

```bash
pnpm add -g neural-tui        # installer
neural-tui                    # sessions réelles
neural-tui --demo             # simulation
neural-tui --help             # options
pnpm update -g neural-tui     # mettre à jour
```

Pour essayer sans installer : `pnpm dlx neural-tui --demo`.

Si `neural-tui` est introuvable après l'installation, lancez `pnpm setup` une fois, puis rouvrez le terminal.

## Fichiers utilisés

La commande lit les journaux locaux des agents (`~/.copilot`, `~/.claude`, stockage de VS Code). Elle garde ses réglages dans `~/.neural-grid/config.json` (`$NEURAL_GRID_HOME` pour changer de dossier). Seules les métadonnées sont utilisées : rien du contenu des conversations n'est gardé ni envoyé. La seule exception est l'estimation par le modèle, désactivée par défaut (`--ai-estimate`).

## En savoir plus

Touches, réglages et détails : [référence de la TUI](https://github.com/decarufe/neural-grid/blob/main/docs/tui.md).

Licence MIT.
