# Gantt : fenêtre fixe réglable et repères verticaux — design court

Date : 2026-12-03. Petit changement, TUI seulement. Approuvé par l'auteur.

## Intention

Le Gantt « temps par activité » doit toujours couvrir la même durée, au lieu de se resserrer sur les activités affichées : c'est ce que fait aujourd'hui la disposition « une ligne par activité ». La durée et un quadrillage vertical se règlent dans la page de configuration.

## Ce qui change

- **Nouveau réglage `display.ganttWindowMin`**, « Fenêtre du Gantt » (groupe AFFICHAGE, après « Disposition du Gantt ») :
  - valeurs 1, 5, 10, 15, 30 ou 60 min ;
  - **5 par défaut** ;
  - une valeur inconnue revient à 5.
- **Nouveau réglage `display.ganttMarks`**, « Repères du Gantt » :
  - de 0 à 10, **4 par défaut** ; 0 s'affiche « aucun » ;
  - une valeur hors bornes est ramenée dans les bornes, une valeur non numérique revient à 4.
- **La fenêtre est fixe** dans les deux dispositions et dans la bande d'une ligne : `[now - fenêtre, now]`.
  - Seuls les intervalles qui finissent dans la fenêtre sont gardés (`timeSpans`).
  - Une barre commencée avant la fenêtre est coupée au bord gauche, mais son libellé garde sa durée complète.
- **L'axe et les textes affichent la durée choisie** :
  - à gauche, `-5m` ;
  - le titre devient ` TEMPS PAR ACTIVITÉ · 5 MIN `, dans les deux dispositions ;
  - le message devient `aucune activité sur 5 min`.
- **Les repères :**
  - ils partagent la largeur des barres en `repères + 1` parts égales, à la colonne `round(k × w / (repères + 1))` pour k de 1 à `repères` ;
  - ce sont des `┊` en `C.label`, dessinés uniquement dans les cases vides des lignes de barres (y compris les lignes sans activité), jamais sur une barre ni sur un libellé ;
  - sur la ligne d'axe, les mêmes colonnes deviennent `┴`, seulement là où l'axe a un `─` : le titre et les bornes ne sont jamais recouverts.
- **Ce qui ne change pas :**
  - le graphique des tokens garde ses 10 minutes ;
  - la hauteur reste le réglage existant `display.chartRows` ;
  - le dashboard Electron ignore ces réglages.

## Approches

Il y avait une seule approche raisonnable :
- un nombre de repères fonctionne pour toutes les fenêtres, alors qu'un intervalle en minutes n'a pas de sens sur une fenêtre d'une minute ;
- une fenêtre qui suit les activités affichées est justement ce que l'auteur veut supprimer.

## Laissé au constructeur

- La forme du passage des réglages jusqu'au rendu. Par défaut, `ganttGraph` garde 10 min et 0 repère, pour que les appels existants ne changent pas.
- Le libellé exact du README.
