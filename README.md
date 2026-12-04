# NEURAL//GRID

Visualiseur temps réel de l'activité **GitHub Copilot CLI**, rendu comme un réseau de neurones électronique (Electron + Three.js).

Chaque session Copilot active devient un « cerveau » relié au nœud central `COPILOT//GRID`. On y voit, en direct :
- les **crédits AI** (AIU) consommés, le rythme de consommation et une projection jusqu'à la fin estimée ;
- les **modèles** utilisés, les **skills**, les **serveurs MCP** et leurs outils, les **sous-agents** ;
- la saturation de la **fenêtre de contexte** ;
- la **liste de todos de l'agent** (panneau `AGENT TODO` : tâches terminées, en cours, en attente ou bloquées) ;
- les **commandes** exécutées et les **fichiers** édités (lignes +/-) ;
- la **progression** de la tâche (cases de `plan.md`, ou à défaut une heuristique par phases) avec ETA et coût projeté ;
- l'**estimation globale** des sessions longues (autopilot ou objectif / goal) : heure de début, fin estimée et % de progression, par session et au global. Le plan (`plan.md`) ou une heuristique donnent une première estimation ; toutes les 10 minutes, pour les sessions actives, le modèle la réévalue (voir « Estimation par le modèle ») ;
- l'**ordinateur local** : un nœud `MACHINE` au-dessus du centre (taille = CPU, cube filaire = mémoire, couleur = charge) entouré de quatre satellites — **compilation**, **tests unitaires**, **tests UI**, **tests système** — dont la taille et l'étiquette donnent le temps d'exécution (dernier, moyen, échecs, en cours).

## Utilisation

```bash
pnpm install
pnpm dev         # application avec rechargement à chaud
pnpm demo        # simulation de 3 sessions parallèles
pnpm test        # tests unitaires
pnpm dist        # produit dist/NeuralGrid.exe (portable, autonome)
```

Seules les sessions actives pendant la **durée de rétention** (1 h par défaut, de 15 min à 7 jours) sont affichées, et au plus les **5 plus récentes** d'entre elles (les deux valeurs sont réglables) ; une session inactive depuis plus de 10 minutes est affichée estompée (« dormante »). L'application ne bascule en simulation que s'il n'existe aucune session sur le disque ; elle revient au live dès qu'une session apparaît (touche `D` pour forcer la démo).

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

**Commandes et arrêt dans le dashboard.** Dans le panneau de progression de la session ciblée, les commandes de la liste `EN EXÉCUTION` et de `COMMANDES TERMINÉES` sont cliquables. Un clic ouvre le panneau **Commande** : texte complet de la commande, dossier, heure de début, durée (une fois la commande terminée), état et dernières lignes de la sortie, avec les mêmes textes que la TUI (voir « Commandes de la session » dans « Application terminal (TUI) »). Une commande en cours affiche `sortie disponible à la fin de la commande` et le panneau est relu une seule fois quand elle se termine. Dans une session dormante, une commande sans fin vue est rangée dans `COMMANDES TERMINÉES` (`?`) et son panneau dit `fin non vue`, avec la durée arrêtée à la dernière activité et `sortie non relevée (session inactive)`. La lecture se fait à la demande, comme dans la TUI, et `commands.details` la désactive ; le contenu n'entre dans la page que comme texte. `Fermer` a le focus.

Quand l'arrêt est permis (`commands.stop` actif, session Copilot CLI ou Claude Code en live ; jamais en démo ni pour VS Code), le panneau Commande propose `Arrêter cette commande…` et, pour une commande lancée par un sous-agent, `Arrêter les commandes du sous-agent…`. Le Node Inspector d'une session porte aussi un bouton `Arrêter l'agent…`, même quand la session n'a lancé aucune commande. Chacun ouvre le panneau **Arrêt** : `relevé des processus…`, puis une case par processus candidat (cochée d'office pour les candidats sûrs) avec le PID, le nom, `lancé il y a <durée>`, `+<n> descendants` et la ligne de commande entière (défilante). Viennent ensuite les mises en garde (shell, agent, sous-agent) et le lien `voir tous les processus de l'agent`. Rien n'est arrêté sans un clic sur le bouton explicite `Arrêter le processus <pid>` (ou `Arrêter <n> processus`), désactivé tant qu'aucune case n'est cochée. `Annuler` a le focus à l'ouverture ; `Échap` ou un clic sur le fond annulent aussi. Le compte rendu reprend les textes de la TUI, avec un bouton `Fermer`. Tant qu'un panneau Commande ou Arrêt est ouvert, seule `Échap` agit sur l'application (elle le ferme) ; `Tab`, `Espace` et `Entrée` restent au panneau. Les vérifications sont les mêmes que dans la TUI (voir « Ce qui est vérifié »).

**Liens vers les fichiers.** Dans le flux d'événements et le Node Inspector (activité récente d'un outil, titre d'un fichier édité), un nom de fichier souligné au survol s'ouvre dans VS Code au clic, à la ligne quand l'outil la donne. Le dashboard n'envoie qu'un chemin : le processus principal refuse un chemin non absolu et construit lui-même le lien `vscode://file/…` ; aucune autre adresse n'est jamais ouverte. Seul VS Code est pris en charge.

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

**Panneau SKILLS.** Les onglets `OUTILS | SKILLS` de l'en-tête de SYNAPTIC LOAD basculent entre la table des outils et celle des skills (l'onglet choisi est mémorisé dans les réglages). Une ligne par skill, triée par usage :

```text
SKILL                  E   I   L   TOKENS    ≈$     EXÉCUTION           TOKENS/MIN D'EXÉC.
test-driven-dev        2   5   1   1.2M     3.10   tests ×9  14m 20s   84k
```

`E`, `I`, `L` : invocations explicites, implicites et lectures du `SKILL.md`. `TOKENS` : tokens d'entrée et de sortie attribués au skill, précédés de `≈` quand une part est estimée. `≈$` : coût en dollars, toujours estimé ; si la part d'une session ne se convertit pas (modèle sans tarif, prix d'un AIU absent), le total est partiel : il est marqué `*` et le survol indique `incomplet · n sessions sans tarif` ; le coût vaut `—` si aucune part ne se convertit. `EXÉCUTION` : nombre et durée cumulée des compilations, des tests et des scripts de plus de 30 s lancés sous ce skill (`compil.`, `tests`, `scripts`, ou `exéc.` quand les familles sont mêlées), `—` sans exécution. `TOKENS/MIN D'EXÉC.` : tokens ÷ minutes d'exécution. La ligne `(aucun skill)`, atténuée et toujours en dernier, regroupe ce qui n'est attribué à aucun skill, pour que les totaux restent cohérents. Survol d'une ligne : source du skill (`plugin`, `project`…), nombre de sessions où il apparaît, « part estimée (≈) » ou « exacte ». Attribution : **exacte** pour Claude Code (chaque réponse porte le skill actif, et une compilation ou un test va au skill de la réponse qui l'a lancé) ; **estimée** (`≈`) pour Copilot CLI, par fenêtre : un skill invoqué reçoit les tokens et exécutions qui suivent, jusqu'au prochain message de l'utilisateur, au skill suivant ou à la fin de la tâche. Copilot Chat de VS Code n'émet pas d'invocation de skill : ses tokens vont dans `(aucun skill)`. Détails : [docs/skills-monitoring.md](docs/skills-monitoring.md).

## Choisir les sessions suivies

Le bouton ⟳ (ou `R`) ouvre la liste de **toutes les sessions présentes sur le disque** (les 300 plus récentes), avec projet, titre, ancienneté, taille et état de suivi : `AUTO` (suivie automatiquement), `ÉPINGLÉE`, `MASQUÉE` ou non suivie. Une case à cocher suit ou masque chaque session ; boutons pour suivre ou masquer toutes les sessions filtrées, et pour réinitialiser le choix. **Actualiser** relit le contenu disponible (nouvelles sessions, plans, objectifs) ; la liste se met aussi à jour seule tant qu'elle est ouverte.

- Une session **épinglée** est toujours suivie, même ancienne ; une session **masquée** ne l'est jamais et ne compte pas dans le nombre maximal de sessions affichées.
- Désactivez le **suivi automatique** pour ne suivre que les sessions épinglées.
- Le titre et le dossier de travail viennent de `workspace.yaml` (du transcript pour Claude Code) et ne servent qu'à l'affichage local.

**Nouvelle session.** Quand une session démarre, l'application affiche une notification « Nouvelle session · nom » (cliquable : elle amène sur la session), joue un son discret et, si la fenêtre n'a pas le focus, envoie une notification du bureau (réglable, comme celle des alertes critiques).

## Source des données

Les journaux `~/.copilot/session-state/<id>/events.jsonl` (lus en continu, en ajout seulement), `plan.md`, `workspace.yaml` et `~/.copilot/mcp-config.json`. `COPILOT_HOME` permet de pointer ailleurs.

Les sessions **Copilot Chat de VS Code** (stable et Insiders) sont aussi suivies : `<User>/workspaceStorage/<hash>/chatSessions/*.jsonl` (dossier de travail lu dans `workspace.json`) et `<User>/globalStorage/emptyWindowChatSessions/*.jsonl`. Leur identifiant est préfixé `vsc:`. Le plan et l'estimation autopilot ne s'y appliquent pas. Ce format est interne à VS Code ; les lignes non reconnues sont ignorées. `NEURAL_VSCODE_CHAT=0` désactive cette source.

Les sessions **Claude Code** sont aussi suivies : `~/.claude/projects/<dossier projet>/<uuid>.jsonl` (`$CLAUDE_CONFIG_DIR` permet de pointer ailleurs), avec leurs sous-agents (`<uuid>/subagents/agent-<id>.jsonl`). Leur identifiant est préfixé `cc:` ; le titre vient de la ligne `ai-title` du transcript. Elles suivent les mêmes règles de rétention, de maximum, d'épinglage et de masquage. Une réponse écrite sur plusieurs lignes n'est comptée qu'une fois (par `message.id`). Seules des métadonnées sont lues : jamais le texte des messages, le raisonnement, les arguments d'outils (hors chemin court et commande tronquée), les résultats ni les lignes `api-request*`. Ce format est interne à Claude Code ; les lignes non reconnues sont ignorées. Le réglage **Sessions Claude Code** (onglet Sessions) ou l'option `--no-claude` de la TUI désactive cette source.

**Mode Claude et jauge d'abonnement.** Le mode de facturation de Claude Code est détecté : `ANTHROPIC_API_KEY` (ou un `apiKeyHelper` dans `~/.claude/settings.json`) → **API** ; sinon `oauthAccount.billingType` de `~/.claude.json` → **abonnement**. Le réglage **Mode Claude** (onglet Sessions : auto / API / abonnement) ou l'option `--claude-mode auto|api|abonnement` de la TUI l'emporte. En API, le coût des sessions Claude Code est réel (`CLAUDE  API   coût réel au tarif API`) ; sinon il est un équivalent au tarif API, marqué `≈`. En abonnement, une jauge s'affiche sous la ligne de consommation de la TUI et dans le panneau AI CREDITS :

```
CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s
```

fenêtres de 5 h et de 7 jours (couleur d'alerte au-delà de 80 %), heure de remise à zéro, âge du relevé, puis l'usage supplémentaire payant s'il est actif (`suppl. 12.40 / 50.00 USD`). Une erreur (`HTTP 429`, `jeton expiré`, `réseau`) s'affiche atténuée après l'âge du relevé ; sans aucun relevé (par exemple jamais connecté à Claude), la jauge reste masquée. Le relevé vient du point d'accès d'utilisation d'Anthropic, interrogé avec le jeton OAuth de Claude Code, sous ces garde-fous :

- au plus **un appel par minute pour toute la machine** : l'application et la TUI partagent un fichier d'état (`claude-usage.json` dans `$NEURAL_GRID_HOME`, sinon `~/.neural-grid`, sans le jeton) qui porte le dernier relevé et l'attente progressive après un `429` ; l'appel n'a lieu que si une session Claude Code est suivie ou si la jauge est visible ;
- le jeton (`~/.claude/.credentials.json`) est lu à chaque appel par le processus principal (ou le processus de la TUI), jamais envoyé à l'interface, écrit ailleurs ni journalisé, et **jamais renouvelé** : jeton expiré ou refusé → plus d'appel jusqu'à ce que Claude Code le remplace ; fichier absent (macOS garde le jeton dans le trousseau) → aucun appel ni message, cache local seulement ;
- **repli sur le cache** de Claude Code (`cachedUsageUtilization` de `~/.claude.json`) quand il est plus récent, hors ligne ou en erreur ; un format inattendu masque la jauge, sans erreur ;
- le réglage **Interroger l'utilisation Claude en ligne** (onglet Sessions, activé par défaut) ou l'option `--no-claude-online` de la TUI coupe tout accès réseau : cache local seulement.

La **liste de todos** de l'agent vient de la table `todos` de `session.db` (outil SQL du CLI, lue en lecture seule via `node:sqlite`), de l'outil `update_todo` du CLI et de l'outil `manage_todo_list` de VS Code ; la dernière liste reçue fait foi. Les titres (tronqués à 120 caractères) ne s'affichent qu'en local, comme les cases de `plan.md`, et ne sont jamais envoyés au modèle d'estimation.

Les attentes de réponse viennent des événements `permission.requested` / `permission.completed` et des appels d'outil `ask_user`.

**Travail en cours ≠ attente.** Une session silencieuse depuis plus d'une minute n'est déclarée « en attente » (et l'alerte correspondante ne sonne) que si aucune commande, aucun outil ni aucun sous-agent n'est encore en cours : appel d'outil commencé et non terminé, `subagent.started` sans `subagent.completed`. Ces travaux sont affichés en direct, avec une animation : pastille `◈` sous-agents · `❯` commandes · `⚙` outils sur l'onglet et la ligne de progression de la session, liste détaillée « EN EXÉCUTION » (libellé, durée) dans le panneau de progression de la session ciblée, neurones des sous-agents qui pulsent dans le graphe. Un appel sans fin connue est considéré abandonné après 1 h (3 h pour un sous-agent).

Les temps de compilation et de tests sont déduits de la durée des appels d'outils shell (`pnpm test`, `dotnet build`, `playwright test`…) : seule la famille détectée est conservée, jamais la commande. L'utilisation CPU et mémoire est mesurée localement une fois par seconde (`os.cpus()`, `os.totalmem()`).

Seules des métadonnées sont affichées : noms d'outils, chemins, commandes tronquées, compteurs. Le contenu des messages et les résultats des outils ne quittent jamais le processus principal, à une exception : le texte de l'objectif d'une session autopilot, envoyé au modèle pour l'estimation globale (voir ci-dessous). Aucun port réseau n'est ouvert ; les seules communications sortantes sont l'estimation par le modèle décrite ci-dessous et le relevé d'utilisation de l'abonnement Claude (voir « Mode Claude et jauge d'abonnement »).

## Estimation par le modèle

Pour une session en autopilot ou avec un objectif actif, l'application demande toutes les 10 minutes au modèle d'estimer l'avancement et le temps restant. C'est la seule fonction qui envoie du contenu hors de l'application :

- **Ce qui est envoyé** : le texte de l'objectif (tronqué à 1 200 caractères), les cases du plan, et des compteurs (durée, tours, appels d'outils, éditions, tests, tokens, crédits). Jamais de contenu de fichier, de commande ni de résultat d'outil.
- **Comment** : via votre CLI Copilot local (`copilot -p`, sans shell), donc avec votre authentification et votre abonnement existants. Modèle `claude-haiku-4.5` par défaut (`NEURAL_ESTIMATE_MODEL` pour en changer), outils restreints, plafond de 30 crédits par appel.
- **Coût** : environ 0,5 AIU par demande, soit de l'ordre de 4 AIU par heure et par session suivie. Aucune demande pour une session inactive depuis plus de 10 minutes ni pour un objectif terminé.
- **Traces** : chaque appel crée une session Copilot éphémère ; elle est masquée dans l'application puis supprimée de `session-state`.
- **Désactiver** : `NEURAL_AI_ESTIMATE=0`. Sans modèle (CLI introuvable, échec, désactivé), l'estimation retombe sur le plan puis sur l'heuristique.

## Application terminal (TUI)

Une vue texte des mêmes sessions, pour suivre les agents sans ouvrir la fenêtre : une ligne par session (état, attente de réponse, progression, ETA, crédits, contexte, travaux en cours), puis le détail d'une session au besoin.

```bash
pnpm tui          # sessions réelles
pnpm tui --demo   # simulation
```

Installée depuis npm (voir *Installer la TUI*), la même application se lance avec `neural-tui`.

**Réglages.** La TUI lit ses réglages dans `~/.neural-grid/config.json` (`$NEURAL_GRID_HOME` pour changer de dossier), le fichier que partage le dashboard : nombre de sessions, rétention, sessions Claude Code, mode Claude, jauge en ligne, unité de consommation, taille du journal (`display.logKeep`). Une modification faite dans le dashboard (ou dans le fichier) est appliquée à chaud, en moins de 2 s ; la touche `u` écrit l'unité dans le fichier, donc le dashboard la suit. Chaque client n'écrit que les clés qu'il modifie. Un fichier illisible ou de version inconnue donne les valeurs par défaut en mémoire et reste intact jusqu'au premier réglage modifié (il est alors copié en `config.json.bak`). Sans option, le nombre maximal de sessions vient du fichier (5 par défaut).

**Page de configuration** (`c`) : `↑` `↓` choisissent un réglage, `Entrée` ou `Espace` le change (retour à la première valeur après la dernière), `←` `→` l'ajustent sans retour, `Échap` ou `c` ferment la page. Les réglages, par groupe : *Sessions* (suivi automatique, nombre maximal de 1 à 30, rétention par paliers, sessions Claude Code), *Claude* (mode `auto` / `API` / `abonnement`, relevé en ligne de la jauge), *Affichage* (unité de consommation, hauteur du graphique `auto` ou 2 à 16 lignes, disposition du Gantt, fenêtre du Gantt de 1 à 60 min (5 par défaut), repères du Gantt de 0 à 10 (4 par défaut), liens vers les fichiers), *Journal* (lignes conservées, de 100 à 2000 par centaines). Chaque changement est écrit tout de suite dans `config.json` et suivi par le dashboard. Un réglage rendu prioritaire par une option de la ligne de commande est marqué `forcé par <option>` et n'est pas modifiable.

**Liens vers les fichiers.** Dans un terminal compatible OSC 8 (Windows Terminal, VS Code, iTerm2…), le nom du fichier d'un appel d'outil est un lien : lignes du journal (vue globale, détail), liste *FICHIERS ÉDITÉS* et éléments *EN EXÉCUTION* ; Ctrl+clic l'ouvre dans VS Code (`vscode://file/<chemin absolu>[:<ligne>]`, VS Code seulement). Le texte affiché et l'alignement des colonnes ne changent pas. Pour un terminal qui affiche mal ces séquences, désactivez le réglage *Liens vers les fichiers* (page `c`, `display.links`).

Les options de réglage ci-dessous sont **prioritaires sur `config.json` pour cette exécution** et ne sont jamais écrites dans le fichier.

| Option | Défaut | Effet |
|---|---|---|
| `--demo` | non | démarre en simulation |
| `--max <n>` | fichier | nombre maximal de sessions suivies (1 à 50), prioritaire sur `config.json` |
| `--retention <min>` | fichier | durée de rétention en minutes (15 à 10080), prioritaire sur `config.json` |
| `--no-vscode` | — | ignore les sessions Copilot Chat de VS Code |
| `--no-claude` / `--claude` | fichier | ignore (ou suit) les sessions Claude Code (`~/.claude/projects` ou `$CLAUDE_CONFIG_DIR`), prioritaire sur `config.json` |
| `--claude-mode <m>` | fichier | facturation Claude Code : `auto` (détectée), `api` ou `abonnement`, prioritaire sur `config.json` |
| `--no-claude-online` / `--claude-online` | fichier | jauge Claude lue dans le cache local seulement (aucun appel réseau), prioritaire sur `config.json` |
| `--ai-estimate` | non | active l'estimation de fin par le modèle |
| `--no-bell` | — | pas de cloche du terminal pour les alertes critiques |
| `--home <dossier>` | — | dossier de Copilot CLI, prioritaire sur `COPILOT_HOME` |
| `-h`, `--help` | — | affiche l'aide |

| Touche | Action |
|---|---|
| `↑` `↓` (ou `k` `j`) | choisir une session ; journal focalisé, détail ou surcouche : faire défiler |
| `Entrée`, `→` ou `l` | ouvrir le détail de la session |
| `Échap`, `←`, `h` ou `Retour arrière` | fermer la surcouche, revenir à la vue globale |
| `1`–`9` | ouvrir le détail de la session n |
| `Tab` / `Maj+Tab` | vue globale : passer des sessions au journal combiné et retour ; détail : onglet suivant / précédent (Résumé, Outils, Journal) |
| `PgPréc` / `PgSuiv` | faire défiler d'une page (journal focalisé, détail, surcouche) |
| `Début` | revenir à la ligne la plus récente du journal (en haut dans le détail ou une surcouche) |
| `?` | aide |
| `n` | notifications |
| `x` | depuis le détail d'une session : commandes de la session, puis texte complet et sortie de la commande choisie (voir « Commandes de la session ») |
| `s` | depuis la liste ou la vue d'une commande : arrêter une commande, un sous-agent ou l'agent ; depuis le détail ou la liste vide d'une session sans commande : arrêter l'agent entier (confirmation `o` seule ; voir « Arrêter une commande ») |
| `a` | acquitter les alertes et les notifications |
| `d` | basculer entre le live et la démo |
| `g` | graphique de la vue globale et du Résumé : tokens par minute ⇄ temps par activité (Gantt, voir « Temps par activité »). Le choix est gardé en ouvrant et en quittant le détail |
| `u` | unité de consommation : tokens → AIU → $ (écrite dans `config.json` : le dashboard la suit) |
| `c` | page de configuration : édite `config.json` (voir « Réglages ») |
| `q` (ou `Ctrl+C`) | quitter |

**Commandes de la session** (`x`, depuis le détail ; dans le dashboard, voir « Commandes et arrêt dans le dashboard »). La liste montre les commandes de la session : `EN COURS` (`❯`) puis `TERMINÉES` (`✓` réussie, `✗` échec), avec leur durée et le nom du sous-agent qui les a lancées ; une session dormante garde ses commandes sans fin vue dans `TERMINÉES`, marquées `?`. `↑` `↓` (ou `k` `j`) choisissent, `Entrée` ouvre la vue de la commande, `Échap` revient (vue de la commande, puis liste, puis détail). La vue montre le texte complet de la commande (replié sur la largeur), le dossier, l'heure de début, la durée, l'état (`en cours`, `terminée (code 0)`, `échec (code n)`, `interrompue`) et les dernières lignes de sa sortie (`… n lignes masquées au début` quand la sortie est plus longue que `commands.maxLines`, 200 par défaut) ; `↑` `↓`, `PgPréc`, `PgSuiv` et `Début` la font défiler, et son titre rappelle `[s] arrêter` quand l'arrêt est permis. Une commande en cours affiche `sortie disponible à la fin de la commande` et est relue une fois à sa fin. **Lecture à la demande seulement** : le texte complet et la sortie sont lus dans le transcript local à l'ouverture d'une commande, pour l'affichage, nettoyés des séquences de terminal et bornés ; ils ne sont ni gardés, ni écrits sur disque, ni journalisés, et sont oubliés à la fermeture (`relevé…` s'affiche pendant la lecture). Le réglage `commands.details` (page de configuration, groupe COMMANDES : « Vue des commandes ») désactive toute lecture (`sortie indisponible : désactivée dans la configuration`) ; `commands.maxLines` (« Lignes de sortie ») borne la sortie. **Arrêter une commande** (`s`, depuis la liste ou la vue d'une commande ; pour une session sans aucune commande, depuis son détail ou sa liste vide, qui affiche alors `[s] arrêter l'agent`). Disponible pour les sessions Copilot CLI et Claude Code en live quand `commands.stop` est actif (page de configuration, groupe COMMANDES : « Arrêt de processus ») ; les sessions VS Code et la démo n'ont que la lecture, et la liste n'y propose pas `[s] arrêter`. Quatre étapes. `Échap` ferme l'arrêt, sauf à l'étape de confirmation, où il revient aux candidats comme toute autre touche que `o`, et sauf pendant l'arrêt lui-même :

1. **Cible** (`↑` `↓`, `Entrée`) : `cette commande` ; `les commandes du sous-agent <nom>` quand la commande vient d'un sous-agent ; `l'agent entier` (la session sera fermée et le tour en cours est perdu). Pour une session sans commande, `l'agent entier` est la seule cible, comme le bouton `Arrêter l'agent…` du dashboard. `Entrée` lance le relevé des processus (`relevé des processus…`).
2. **Candidats** : une ligne par processus, `[x]` ou `[ ]`, avec le PID, le nom, la ligne de commande (celle du candidat sous le curseur est repliée en entier, bornée par la hauteur du terminal, et le défilement garde son bloc visible ; les autres sont coupées à la largeur), `lancé il y a <durée>` et `+<n> descendants`. Les candidats sûrs sont cochés au départ ; `Espace` coche ou décoche, `t` relève tous les processus de l'agent, `Entrée` passe à la confirmation (rien n'avance si aucun n'est coché). Un shell est signalé (`arrête toutes les commandes de ce shell`), tout comme l'agent lui-même. Quand l'arrêt est impossible, la raison est affichée (`arrêt impossible : <raison>`) ; sans correspondance : `aucun processus correspondant`.
3. **Confirmation** : pour chaque processus coché, `Arrêter <pid> <nom> « <ligne de commande> » — lancé il y a <durée> — et <n> descendants ?`, puis `o / N`. **Seule la touche `o` confirme** ; toute autre touche, `Entrée` comprise, revient aux candidats sans rien arrêter. La ligne de commande est montrée entière, repliée, quand la hauteur le permet. La question, `o / N` et les mises en garde sont toujours en tête ; quand la place manque, la hauteur restante est partagée entre le plus grand nombre de processus possible (`… et K autres processus`) et seule la ligne de commande est coupée (`…`), jamais la durée ni les descendants. Dans un terminal trop bas pour montrer la question, les mises en garde et au moins un processus, `o` ne confirme pas (`agrandissez le terminal`). Pour un sous-agent, il est précisé que le sous-agent continue et que ses commandes arrêtées lui reviennent en échec.
4. **Compte rendu** : `<n> processus arrêtés`, la liste des échecs (`<pid> : accès refusé`) ou `le processus a changé depuis la confirmation : rien n'a été arrêté`.

**Ce qui est vérifié** (TUI et dashboard). Le relevé des processus se fait à la demande seulement (ouverture de l'arrêt, puis une fois juste avant l'arrêt), jamais en continu. Seuls l'agent vérifié (identité et heure de lancement) et ses descendants sont visés ; les PID 0, 1 et 4, le processus de neural-grid, ses ancêtres et ses descendants sont toujours exclus (si neural-grid dépend de l'agent, l'arrêt est refusé : `arrêt impossible : neural-grid dépend de cet agent`). Chaque candidat porte un jeton à usage unique, valable 60 s : la confirmation renvoie des jetons, jamais des PID, et le processus est revérifié juste avant l'arrêt ; s'il a changé (PID réutilisé, autre ligne de commande), rien n'est arrêté. Jamais de signal à un groupe de processus, jamais `taskkill /T`. La ligne de commande affichée est nettoyée des séquences de terminal, des caractères de contrôle et des contrôles bidirectionnels Unicode (elle s'affiche dans l'ordre réel), et n'est ni gardée ni journalisée.

**Vue globale** : consommation (crédits AIU par défaut, ou tokens, ou $ avec la touche `u`), premium, rythme et projection ; jauge d'abonnement Claude (voir « Mode Claude et jauge d'abonnement ») ; consommation de tokens (entrée, sortie, part du cache, raisonnement, tokens des 10 dernières minutes et pic par minute) ; graphique des tokens par minute sur les 10 dernières minutes (une barre par 10 s) ; alertes de permission ou de question ; une ligne par session, avec sa propre courbe de tokens sur 10 minutes (colonne `TOKENS 10M`, à partir de 80 colonnes) ; skills utilisés ; estimation globale autopilot ; CPU et RAM ; durées de compilation et de tests ; journal combiné de toutes les sessions, la ligne la plus récente en haut, chaque ligne préfixée par le nom de sa session. `Tab` donne le focus au journal (titre `▶ JOURNAL`, `Échap` ou `Tab` le rend aux sessions et revient au plus récent) : `↑` `↓`, `PgPréc` et `PgSuiv` y remontent les dernières lignes conservées (`display.logKeep`, 500 par défaut), avec la position `lignes a–b / n` sur la ligne de titre ; pendant le défilement, les lignes affichées ne bougent pas quand de nouvelles arrivent, signalées par `+N nouvelles`, et `Début` y revient. `Entrée` et `1`–`9` restent actifs. Quand le terminal est bas, l'en-tête, les alertes et quelques sessions restent visibles ; le graphique se réduit à une ligne, puis le journal prend la place restante ; focalisé, le journal garde son titre et 5 lignes avant les lignes de tokens, skills, estimation et durées et avant le graphique. **Détail** : progression, ETA et coût projeté, graphique des tokens de la session sur 10 minutes, travaux en exécution, skills de la session, todos, plan et journal récent (10 dernières lignes) (Résumé) ; outils, modèles, tokens, contexte, opérations et fichiers édités (Outils) ; journal complet des événements (Journal).

**Temps par activité (Gantt)** (`g`) : le graphique des tokens par minute laisse la place à un Gantt du temps passé, dans la vue globale comme dans le Résumé d'une session (un second `g` revient aux tokens). Quatre catégories, chacune avec sa couleur : **Envoi/réception** (`#3cc8ff`), **Réflexion** (`#ff2bd6`), **Commande** (`#ffb300`) et **Outil** (`#39ff88`). Deux dispositions, au réglage *Disposition du Gantt* (page `c`, groupe *Affichage* ; `display.ganttLayout`) : **une ligne par activité** (`une ligne par activité`, par défaut), où chaque activité récente a sa ligne, avec son libellé dans la barre ou à côté ; ou **un couloir par catégorie** (`un couloir par catégorie`), quatre couloirs, avec pour chaque segment le temps réellement écoulé (deux appels en parallèle ne s'additionnent pas) ; quand le graphique a moins de 5 lignes, les couloirs retombent sur les lignes d'activités, et avec une seule ligne le Gantt devient une bande `TEMPS` colorée par la catégorie dominante. **Fenêtre et repères.** Le Gantt couvre toujours la même durée, la *Fenêtre du Gantt* (`display.ganttWindowMin` : 1, 5, 10, 15, 30 ou 60 min, 5 par défaut), affichée à gauche de l'axe (`-5m`) et dans son titre ; l'axe ne se resserre pas sur les activités affichées, et une activité commencée avant la fenêtre est coupée au bord gauche, son libellé gardant sa durée complète. Les *Repères du Gantt* (`display.ganttMarks`, de 0 à 10, 4 par défaut) partagent la fenêtre en parts égales : des traits `┊` discrets dans les cases vides (jamais sur une barre ni un libellé) et des `┴` sur l'axe ; avec 5 min et 4 repères, un trait par minute. Le graphique des tokens garde ses 10 minutes. **D'où viennent les durées.** *Réflexion* : sessions Claude Code et démo seulement, car Copilot CLI et VS Code ne chronomètrent pas la réflexion ; elle comprend l'attente du premier jeton quand la réponse commence par un bloc de réflexion. *Envoi/réception* : pour Claude Code, du moment de la ligne précédente à la fin de chaque bloc de texte ou d'appel d'outil ; pour Copilot CLI, la durée de l'appel à l'API ; pour VS Code, la durée de la requête, moins le temps des commandes et des outils. Un intervalle de plus de 10 minutes entre deux lignes (reprise, compaction) n'est pas dessiné. *Commande* : les commandes de terminal (Bash, PowerShell…) ; *Outil* : tous les autres appels d'outil, de leur début à leur fin. L'attente d'une permission est comptée dans la commande ou l'outil concerné. Les questions posées à l'utilisateur (`ask_user`, `vscode_askQuestions`, `AskUserQuestion`) sont exclues : c'est de l'attente de votre part, pas du temps de l'agent. Rien du contenu n'est lu ni gardé : seuls des horodatages et des libellés d'outil déjà affichés ailleurs sont utilisés.

**Unité** (`u`) : la ligne du haut et la colonne de chaque session (titrée `TOKENS`, `AIU` ou `$`) passent de l'une à l'autre. En AIU entièrement mesurés, la ligne reste `CRÉDITS 12.40 AIU` ; sinon elle devient `CONSOMMATION`. Toute valeur estimée ou convertie (prix Claude Code hors facturation à l'API, AIU convertis en $, requêtes premium converties, projection) est précédée de `≈`. Une session dont un prix manque affiche `—`, jamais 0, et le total est alors suivi de `incomplet · n sessions sans tarif`. Les tarifs viennent de `pricing.json` dans le dossier de Neural Grid (`$NEURAL_GRID_HOME`, sinon `~/.neural-grid`), relu quand le fichier change.

**Skills** : la ligne `SKILLS` de la vue globale et le tableau du détail comptent chaque skill de trois façons : **E** (explicite) quand vous l'invoquez vous-même (`/nom`), **I** (implicite) quand l'agent le choisit, **L** (lu) quand l'agent lit directement son `SKILL.md` sans l'invoquer. Le tableau du détail a les mêmes colonnes que le panneau SKILLS de l'application (`SKILL  E  I  L  TOKENS  ≈$  EXÉCUTION  TOKENS/MIN D'EXÉC.`, voir « Panneau SKILLS ») ; le nom du skill y prend toute la largeur restante du terminal (28 caractères au moins), et `(aucun skill)` vient en dernier, atténué. Sur la ligne `SKILLS` de la vue globale, chaque skill est suivi de ses tokens (`✦ tdd 2E 5I 1.2M`), sans `(aucun skill)`. Les comptes E, I et L viennent des événements `skill.invoked` de Copilot CLI ; le journal affiche aussi une ligne `SKILL <nom> · explicite`, `· implicite` ou `· lu (SKILL.md)`. Seuls le nom, le déclencheur et la source du skill sont lus, jamais son contenu. Limite : Copilot Chat de VS Code n'émet pas `skill.invoked`, et son parseur ne lit pas les arguments des outils : ses sessions n'ont donc ni compte explicite ou implicite, ni lecture de `SKILL.md`. Les données viennent des mêmes fichiers que l'application (voir « Source des données »), lus sans être modifiés ; aucun port n'est ouvert. La TUI écrit seulement le fichier d'état partagé `claude-usage.json` (`$NEURAL_GRID_HOME`, sinon `~/.neural-grid`) et le fichier de configuration `config.json` (seulement les clés modifiées, depuis la page de configuration ou la touche `u`) ; elle peut appeler le point d'accès d'utilisation Claude, au plus une fois par minute pour toute la machine (voir « Mode Claude et jauge d'abonnement ») ; `--no-claude-online` coupe cet appel. Une alerte critique fait retentir la cloche du terminal.

Deux différences avec l'application :

- **Pas de bascule automatique en démo** : sans session, la TUI affiche un écran vide ; la démo ne démarre qu'avec `--demo` ou la touche `d`.
- **Estimation par le modèle désactivée par défaut** (`--ai-estimate` pour l'activer) : l'application ouverte en même temps paie déjà ses propres appels.

Terminal conseillé : Windows Terminal, ou tout terminal UTF-8 avec couleurs 24 bits. Le terminal est restauré à la sortie (écran précédent, curseur visible), y compris après `Ctrl+C` ou une erreur.

## Installer la TUI

La TUI est publiée sur npm sous le nom [`neural-tui`](https://www.npmjs.com/package/neural-tui) : pas besoin de cloner le dépôt. Il faut Node.js 20 ou plus récent et pnpm ; lancez `pnpm setup` une fois pour que les commandes globales soient dans le PATH, puis rouvrez le terminal.

```bash
pnpm add -g neural-tui        # installer
neural-tui                    # sessions réelles
neural-tui --demo             # simulation
neural-tui --help             # options
pnpm update -g neural-tui     # mettre à jour
pnpm remove -g neural-tui     # désinstaller
pnpm dlx neural-tui --demo    # essayer sans installer
```

La commande lit et écrit les mêmes fichiers que `pnpm tui` (réglages dans `~/.neural-grid/config.json`). Si `neural-tui` est introuvable après l'installation : `pnpm setup`, puis rouvrir le terminal.

## Publier une version de la TUI

**Version courante.** Poussez `main`, puis un tag `tui-vX.Y.Z` :

```bash
git tag tui-v1.1.0
git push origin tui-v1.1.0
gh run watch                  # suivre l'action « release-tui »
```

L'action vérifie le typage, lance les tests, construit le paquet, l'installe dans un dossier vide pour le tester, le publie sur npm par OIDC (aucun jeton stocké, provenance attestée), puis crée la release GitHub. La relancer est sans risque : une version déjà publiée est sautée, une release existante aussi. Une version publiée ne se republie jamais ; en cas de problème, passez à la version suivante. `pnpm build:tui` construit le paquet localement dans `dist-tui/` pour l'essayer (`pnpm build:tui --version X.Y.Z` pour fixer la version).

**Première publication, une seule fois.** npm ne relie un dépôt GitHub qu'à un paquet qui existe déjà :

1. un compte sur [npmjs.com](https://www.npmjs.com) avec la 2FA, puis `pnpm login` ;
2. `pnpm build:tui --version 1.0.0`, puis `pnpm publish dist-tui` ;
3. sur npmjs.com, paquet `neural-tui`, *Settings → Trusted Publisher → GitHub Actions* : propriétaire `decarufe`, dépôt `neural-grid`, workflow `release-tui.yml` ;
4. poussez le tag `tui-v1.0.0` : l'action vérifie tout, voit que 1.0.0 existe et crée seulement la release.

## Auto-test visuel

```bash
NEURAL_DEMO=1 NEURAL_SCREENSHOT=capture.png NEURAL_SCREENSHOT_DELAY=20000 [NEURAL_SCREENSHOT_KEY=1] electron .
```

## Licence

MIT, voir [LICENSE](LICENSE).
