# Journal : une commande par ligne, sur toute la largeur — design court

Date : 2026-12-15. Petit changement, TUI seulement. Approuvé par l'auteur.

## Intention

Voir dans le journal ce que les agents exécutent vraiment : quand un appel envoie plusieurs commandes sur une ligne, l'entrée en montre une par ligne, et une commande n'est coupée que si elle dépasse la largeur du terminal. Jusqu'ici, chaque commande était ramenée à 80 caractères dès la lecture.

## Ce qui change

- **Découpage** sur `&&`, `||`, `;` et les retours à la ligne :
  - jamais dans des guillemets, un bloc `( )` / `{ }`, ni une boucle ou une condition (`for … done`, `if … fi`) ;
  - un pipeline `a | b` reste sur une ligne ;
  - `&&` et `||` s'affichent devant la commande qu'ils introduisent.
- **Heredoc et here-string** : leur corps est une donnée, pas une commande ; il est remplacé par `…` et n'est pas gardé.
- **Limites** : 10 lignes par entrée puis `… +N lignes` ; 4 000 caractères gardés par appel.
- **Échecs** : `FAIL` reste sur une ligne, commandes entières.
- **Portée** : journal combiné, journal récent du Résumé, onglet Journal. Le dashboard, le Gantt et les listes gardent le libellé court.
- **Défilement** de la vue globale : par entrée. `PgPréc` / `PgSuiv` avancent du nombre d'entrées visibles, et l'entrée la plus ancienne reste atteignable. La position devient `entrées a–b / n`.
- **Entrée coupée par le bas de l'écran** : sa dernière ligne visible se termine par `… +N lignes`.

## Approches

- **Retenue : un champ `commands` sur l'événement**, à côté du libellé court.
- Découper à l'affichage : impossible, le texte est déjà coupé.
- Allonger le libellé : toucherait aussi le graphe, le Gantt et les listes.

## Confidentialité

Le texte des commandes, borné, reste en mémoire dans le processus de la TUI : ni écrit sur disque, ni envoyé. Le processus principal du dashboard ne le transmet pas à l'interface.
