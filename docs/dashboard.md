# Dashboard Electron

Visualiseur temps réel de l'activité **GitHub Copilot CLI**, rendu comme un réseau de neurones électronique (Electron + Three.js).

Chaque session Copilot active devient un « cerveau » relié au nœud central `COPILOT//GRID`. On y voit, en direct :
- les **crédits AI** (AIU) consommés, le rythme de consommation et une projection jusqu'à la fin estimée ;
- les **modèles** utilisés, les **skills**, les **serveurs MCP** et leurs outils, les **sous-agents** ;
- la saturation de la **fenêtre de contexte** ;
- la **liste de todos de l'agent** (panneau `AGENT TODO` : tâches terminées, en cours, en attente ou bloquées) ;
- les **commandes** exécutées et les **fichiers** édités (lignes +/-) ;
- la **progression** de la tâche (cases de `plan.md`, ou à défaut une heuristique par phases) avec ETA et coût projeté ;
- l'**estimation globale** des sessions longues (autopilot ou objectif / goal) : heure de début, fin estimée et % de progression, par session et au global. Le plan (`plan.md`) ou une heuristique donnent une première estimation ; toutes les 10 minutes, pour les sessions actives, le modèle la réévalue (voir [Estimation par le modèle](donnees.md#estimation-par-le-modèle)) ;
- l'**ordinateur local** : un nœud `MACHINE` au-dessus du centre (taille = CPU, cube filaire = mémoire, couleur = charge) entouré de quatre satellites — **compilation**, **tests unitaires**, **tests UI**, **tests système** — dont la taille et l'étiquette donnent le temps d'exécution (dernier, moyen, échecs, en cours).

## Lancer le dashboard

Depuis un clone du dépôt (voir [Développement](developpement.md) pour les prérequis) :

```bash
pnpm install
pnpm dev         # application avec rechargement à chaud
pnpm demo        # simulation de 3 sessions parallèles
pnpm dist        # produit dist/NeuralGrid.exe (portable, autonome)
```

Seules les sessions actives pendant la **durée de rétention** (1 h par défaut, de 15 min à 7 jours) sont affichées, et au plus les **5 plus récentes** d'entre elles (les deux valeurs sont réglables) ; une session inactive depuis plus de 10 minutes est affichée estompée (« dormante »). L'application ne bascule en simulation que s'il n'existe aucune session sur le disque ; elle revient au live dès qu'une session apparaît (touche `D` pour forcer la démo).

## Touches

| Touche | Action |
|---|---|
| `1`–`9` / `Tab` | focaliser une session (clic sur un cerveau ou un onglet aussi) |
| `Échap` | vue globale |
| `D` | basculer démo / live |
| `S` | ouvrir les réglages (bouton ⚙) |
| `M` | couper / rétablir le son (bouton ♪) |
| `N` | ouvrir / fermer la liste des notifications (bouton 🔔) |
| `R` | actualiser et choisir les sessions suivies (bouton ⟳) |
| `Entrée` / `Espace` / `Échap` | acquitter l'alerte rouge quand elle est affichée |
| `+` / `-` | vitesse de la simulation |
| `F11` | plein écran |

## Commandes et arrêt dans le dashboard

Dans le panneau de progression de la session ciblée, les commandes de la liste `EN EXÉCUTION` et de `COMMANDES TERMINÉES` sont cliquables. Un clic ouvre le panneau **Commande** : texte complet de la commande, dossier, heure de début, durée (une fois la commande terminée), état et dernières lignes de la sortie, avec les mêmes textes que la TUI (voir [Commandes de la session](tui.md#commandes-de-la-session) dans la référence de la TUI). Une commande en cours affiche `sortie disponible à la fin de la commande` et le panneau est relu une seule fois quand elle se termine. Dans une session dormante, une commande sans fin vue est rangée dans `COMMANDES TERMINÉES` (`?`) et son panneau dit `fin non vue`, avec la durée arrêtée à la dernière activité et `sortie non relevée (session inactive)`. La lecture se fait à la demande, comme dans la TUI, et `commands.details` la désactive ; le contenu n'entre dans la page que comme texte. `Fermer` a le focus.

Quand l'arrêt est permis (`commands.stop` actif, session Copilot CLI ou Claude Code en live ; jamais en démo ni pour VS Code), le panneau Commande propose `Arrêter cette commande…` et, pour une commande lancée par un sous-agent, `Arrêter les commandes du sous-agent…`. Le Node Inspector d'une session porte aussi un bouton `Arrêter l'agent…`, même quand la session n'a lancé aucune commande. Chacun ouvre le panneau **Arrêt** : `relevé des processus…`, puis une case par processus candidat (cochée d'office pour les candidats sûrs) avec le PID, le nom, `lancé il y a <durée>`, `+<n> descendants` et la ligne de commande entière (défilante). Viennent ensuite les mises en garde (shell, agent, sous-agent) et le lien `voir tous les processus de l'agent`. Rien n'est arrêté sans un clic sur le bouton explicite `Arrêter le processus <pid>` (ou `Arrêter <n> processus`), désactivé tant qu'aucune case n'est cochée. `Annuler` a le focus à l'ouverture ; `Échap` ou un clic sur le fond annulent aussi. Le compte rendu reprend les textes de la TUI, avec un bouton `Fermer`. Tant qu'un panneau Commande ou Arrêt est ouvert, seule `Échap` agit sur l'application (elle le ferme) ; `Tab`, `Espace` et `Entrée` restent au panneau. Les vérifications sont les mêmes que dans la TUI (voir [Ce qui est vérifié](tui.md#ce-qui-est-vérifié)).

## Liens vers les fichiers

Dans le flux d'événements et le Node Inspector (activité récente d'un outil, titre d'un fichier édité), un nom de fichier souligné au survol s'ouvre dans VS Code au clic, à la ligne quand l'outil la donne. Le dashboard n'envoie qu'un chemin : le processus principal refuse un chemin non absolu et construit lui-même le lien `vscode://file/…` ; aucune autre adresse n'est jamais ouverte. Seul VS Code est pris en charge.

## Alertes, sons et réglages

**Alerte rouge.** Quand une session attend une réponse — une **permission** à accorder (`permission.requested`) ou une **question** de l'agent (outil `ask_user`) — l'application affiche un écran « red alert » : vignette rouge pulsante, bandeau de danger, minuteur par session, bouton **VOIR**. L'onglet et le cerveau de la session clignotent en rouge, et la fenêtre clignote dans la barre des tâches si elle n'a pas le focus. Le son se répète tant que l'alerte n'est pas acquittée (`Entrée`) ; la session reste marquée jusqu'à ce qu'elle reçoive sa réponse. Une permission accordée automatiquement en quelques secondes ne déclenche rien (délai réglable).

**Notifications persistantes.** Les messages des événements non critiques (tâche terminée, nouvelle session, échec…) restent affichés en bas de l'écran jusqu'à ce que vous les **acquittiez** (`OK`, ou un clic sur le texte qui amène aussi sur la session ; `TOUT ACQUITTER` pour les acquitter d'un coup). Le bouton 🔔 (ou `N`) ouvre la **liste** de toutes les notifications de la session, y compris les alertes critiques, avec un badge pour celles qui restent à acquitter ; `EFFACER` vide la liste. La liste est conservée en mémoire seulement (jusqu'à 200 entrées) et disparaît à la fermeture de l'application. Avec « Notifications brèves » désactivées, les événements vont dans la liste sans popup.

**Sons par gravité.** Chaque événement a une gravité, donc un son par défaut plus ou moins intrusif ; tous sont synthétisés (aucun fichier audio) :

| Gravité | Événements | Son par défaut |
|---|---|---|
| CRITIQUE | permission requise, question posée | klaxon / sirène, fort, répété |
| ALERTE | session en attente de votre message, contexte saturé (> 85 %) | carillon, bip |
| AVIS | échec d'un outil ou d'une tâche | descente discrète (au plus 1 fois / 10 s) |
| INFO | tâche terminée, objectif atteint, nouvelle session | montée, carillon, clic très discret |

**Réglages (⚙ ou `S`).** Volume global et mode muet ; pour chaque événement : activé, son (12 au choix), volume et bouton d'écoute ; options de l'alerte rouge (délai, répétition, clignotement de la fenêtre, notifications) avec boutons de test ; panneaux affichés et contenu (statistiques d'Operations, lignes des tableaux, colonnes de Task Vector…) ; types de nœuds affichés et portée des étiquettes ; historique de sessions ; couleurs (accents, catégories d'outils, sessions), halo et rotation. Tout est enregistré automatiquement dans le profil de l'application ; « Réinitialiser » rétablit les valeurs par défaut.

**Unité et tarifs.** Les trois boutons `TOKENS | AIU | $` de l'en-tête du panneau AI CREDITS choisissent l'unité (AIU par défaut, mémorisée dans les réglages) : le total, `BURN /MIN`, `PROJETÉ`, la colonne des onglets de session et la part de chaque modèle dans MODEL MATRIX la suivent ; `PREMIUM REQ` et la courbe (historique des crédits) restent en AIU. Comme dans la TUI, toute valeur estimée ou convertie porte `≈`, une session dont un prix manque affiche `—` (jamais 0), et un total partiel est suivi de `incomplet · n sessions sans tarif` (survol : noms des sessions exclues). Sans prix d'un AIU, le panneau affiche « Réglez le prix d'un AIU pour convertir » au lieu de `—` ; la ligne de consommation de la TUI ajoute `prix d'un AIU absent (pricing.json) · [u]`. L'onglet **Tarifs** des réglages modifie le prix d'un AIU, le prix d'une requête premium et le tableau des tarifs des modèles Claude ($ par million de tokens) ; ils sont enregistrés dans `pricing.json` (`$NEURAL_GRID_HOME`, sinon `~/.neural-grid`), partagé avec la TUI. Un tarif Claude modifié ici l'emporte sur celui que Claude Code garde en cache dans `~/.claude.json`.

## Panneau SKILLS

Les onglets `OUTILS | SKILLS` de l'en-tête de SYNAPTIC LOAD basculent entre la table des outils et celle des skills (l'onglet choisi est mémorisé dans les réglages). Une ligne par skill, triée par usage :

```text
SKILL                  E   I   L   TOKENS    ≈$     EXÉCUTION           TOKENS/MIN D'EXÉC.
test-driven-dev        2   5   1   1.2M     3.10   tests ×9  14m 20s   84k
```

`E`, `I`, `L` : invocations explicites, implicites et lectures du `SKILL.md`. `TOKENS` : tokens d'entrée et de sortie attribués au skill, précédés de `≈` quand une part est estimée. `≈$` : coût en dollars, toujours estimé ; si la part d'une session ne se convertit pas (modèle sans tarif, prix d'un AIU absent), le total est partiel : il est marqué `*` et le survol indique `incomplet · n sessions sans tarif` ; le coût vaut `—` si aucune part ne se convertit. `EXÉCUTION` : nombre et durée cumulée des compilations, des tests et des scripts de plus de 30 s lancés sous ce skill (`compil.`, `tests`, `scripts`, ou `exéc.` quand les familles sont mêlées), `—` sans exécution. `TOKENS/MIN D'EXÉC.` : tokens ÷ minutes d'exécution. La ligne `(aucun skill)`, atténuée et toujours en dernier, regroupe ce qui n'est attribué à aucun skill, pour que les totaux restent cohérents. Survol d'une ligne : source du skill (`plugin`, `project`…), nombre de sessions où il apparaît, « part estimée (≈) » ou « exacte ». Attribution : **exacte** pour Claude Code (chaque réponse porte le skill actif, et une compilation ou un test va au skill de la réponse qui l'a lancé) ; **estimée** (`≈`) pour Copilot CLI, par fenêtre : un skill invoqué reçoit les tokens et exécutions qui suivent, jusqu'au prochain message de l'utilisateur, au skill suivant ou à la fin de la tâche. Copilot Chat de VS Code n'émet pas d'invocation de skill : ses tokens vont dans `(aucun skill)`. Détails : [skills-monitoring.md](skills-monitoring.md).

## Choisir les sessions suivies

Le bouton ⟳ (ou `R`) ouvre la liste de **toutes les sessions présentes sur le disque** (les 300 plus récentes), avec projet, titre, ancienneté, taille et état de suivi : `AUTO` (suivie automatiquement), `ÉPINGLÉE`, `MASQUÉE` ou non suivie. Une case à cocher suit ou masque chaque session ; boutons pour suivre ou masquer toutes les sessions filtrées, et pour réinitialiser le choix. **Actualiser** relit le contenu disponible (nouvelles sessions, plans, objectifs) ; la liste se met aussi à jour seule tant qu'elle est ouverte.

- Une session **épinglée** est toujours suivie, même ancienne ; une session **masquée** ne l'est jamais et ne compte pas dans le nombre maximal de sessions affichées.
- Désactivez le **suivi automatique** pour ne suivre que les sessions épinglées.
- Le titre et le dossier de travail viennent de `workspace.yaml` (du transcript pour Claude Code) et ne servent qu'à l'affichage local.

**Nouvelle session.** Quand une session démarre, l'application affiche une notification « Nouvelle session · nom » (cliquable : elle amène sur la session), joue un son discret et, si la fenêtre n'a pas le focus, envoie une notification du bureau (réglable, comme celle des alertes critiques).
