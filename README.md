# NEURAL//GRID

Visualiseur temps réel de l'activité **GitHub Copilot CLI**, rendu comme un réseau de neurones électronique (Electron + Three.js).

Chaque session Copilot active devient un « cerveau » relié au nœud central `COPILOT//GRID`. On y voit, en direct :
- les **crédits AI** (AIU) consommés, le rythme de consommation et une projection jusqu'à la fin estimée ;
- les **modèles** utilisés, les **skills**, les **serveurs MCP** et leurs outils, les **sous-agents** ;
- la saturation de la **fenêtre de contexte** ;
- les **commandes** exécutées et les **fichiers** édités (lignes +/-) ;
- la **progression** de la tâche (cases de `plan.md`, ou à défaut une heuristique par phases) avec ETA et coût projeté.

## Utilisation

```bash
npm install
npm run dev      # application avec rechargement à chaud
npm run demo     # simulation de 3 sessions parallèles
npm test         # tests unitaires
npm run dist     # produit dist/NeuralGrid.exe (portable, autonome)
```

S'il n'y a aucune session Copilot active, l'application bascule automatiquement en simulation. Elle revient au live dès qu'une session démarre.

| Touche | Action |
|---|---|
| `1`–`9` / `Tab` | focaliser une session (clic sur un cerveau ou un onglet aussi) |
| `Échap` | vue globale |
| `D` | basculer démo / live |
| `+` / `-` | vitesse de la simulation |
| `F11` | plein écran |

## Source des données

Les journaux `~/.copilot/session-state/<id>/events.jsonl` (lus en continu, en ajout seulement), `plan.md`, `workspace.yaml` et `~/.copilot/mcp-config.json`. `COPILOT_HOME` permet de pointer ailleurs.

Seules des métadonnées sont affichées : noms d'outils, chemins, commandes tronquées, compteurs. Le contenu des messages et les résultats des outils ne quittent jamais le processus principal. Aucun port réseau n'est ouvert.

## Auto-test visuel

```bash
NEURAL_DEMO=1 NEURAL_SCREENSHOT=capture.png NEURAL_SCREENSHOT_DELAY=20000 [NEURAL_SCREENSHOT_KEY=1] electron .
```
