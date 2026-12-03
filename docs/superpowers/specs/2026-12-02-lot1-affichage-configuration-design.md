# Lot 1 — configuration commune, pleine largeur, graphique, liens et sous-agents — conception

Date : 2026-12-02 · Branche : `feat/tui` · Statut : approuvée (2026-12-02) · Suite de
`2026-12-02-claude-code-skills-tui-design.md` (plan en cours d'exécution ; ce lot commence après sa dernière tâche).

## 1. Intention

En utilisant la TUI et le dashboard au quotidien, l'utilisateur bute sur des limites d'affichage et de réglage :

- les tableaux et le journal n'occupent pas toute la largeur de l'écran, les noms (skills, outils, modèles) sont coupés ;
- le graphique des tokens est trop bas pour lire le détail de la consommation ;
- un nom de fichier n'est que du texte : il faut le retrouver à la main pour l'ouvrir ;
- on voit combien de sous-agents ont tourné, pas lesquels tournent ni ce qu'ils font ;
- la TUI ne se règle que par options de ligne de commande, le dashboard par son propre panneau : rien n'est partagé.

Ce lot rend l'affichage plus dense et plus utile et donne aux deux clients une configuration commune. Il ne touche ni
au contenu des commandes ni à l'arrêt de processus : ces deux points forment le lot 2 (§8).

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. **Configuration commune** : un fichier `~/.neural-grid/config.json` lu et modifié par Electron et par la TUI ; un
   changement fait dans l'un apparaît dans l'autre sans redémarrage.
2. **Page de configuration dans la TUI**, qui édite ce fichier.
3. **Pleine largeur** : dans la TUI, les tableaux du détail (outils, skills, modèles, fichiers) et le journal (vue
   globale, détail, journal complet) donnent toute la largeur restante à leur colonne de nom ou de texte.
4. **Graphique des tokens plus haut** dans la TUI, hauteur adaptée à la place disponible et réglable.
5. **Liens vers les fichiers** : un nom de fichier affiché s'ouvre dans VS Code (à la ligne quand elle est connue), par
   un clic dans la TUI (lien de terminal) et dans le dashboard.
6. **Sous-agents** : une section du détail de session (TUI et Node Inspector du dashboard) liste les sous-agents en
   cours et terminés avec leur détail.

**Non-objectifs**

- Texte complet des commandes, sortie des commandes, arrêt d'un processus : lot 2.
- Pas de lien vers autre chose qu'un fichier local (pas d'URL web, pas de dossier).
- Le thème, les sons et le graphe 3D restent réglés dans le dashboard seulement ; la page TUI ne les montre pas, mais
  ils vivent aussi dans le fichier commun.
- Les tarifs restent dans `~/.neural-grid/pricing.json` (déjà construit, plan en cours) ; la configuration commune ne
  les absorbe pas.

**Anti-objectifs (échec même si « ça marche »)**

- Un réglage modifié dans un client est écrasé en silence par l'autre (écritures concurrentes).
- Une mise à jour d'Electron fait perdre les réglages déjà faits dans le dashboard.
- Un fichier de configuration illisible ou d'une version inconnue empêche l'un des clients de démarrer.
- Une ligne de la TUI dépasse la largeur du terminal, ou un lien casse l'alignement des colonnes.

## 3. Contraintes

- pnpm uniquement ; TDD ; `pnpm test` et `pnpm typecheck` verts à chaque tâche ; commits Conventional Commits en
  français terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textes d'interface en français accentué.
- Métadonnées seulement : un chemin de fichier complet est une métadonnée autorisée ; le contenu des fichiers non.
- Le renderer Electron n'accède pas au disque : lecture, écriture et surveillance du fichier passent par le processus
  principal (comme `pricing.json`).
- Lecteurs tolérants : champ absent ou invalide → valeur par défaut, jamais d'erreur.

## 4. Approches envisagées

**Organisation des huit demandes** (choisie par l'utilisateur : B).

- A. Un seul lot après le plan en cours — simple, mais les parties sensibles relues au même rythme que l'affichage.
- **B. Deux lots** : affichage et configuration (ce document), puis actions et contenu (lot 2). Retenue : le lot 1 sert
  vite et ne présente pas de risque ; le lot 2 assouplit la règle « métadonnées seulement » et contient une action
  irréversible, il mérite sa propre spec et sa propre relecture.
- C. Fondre l'affichage dans les tâches restantes du plan en cours — plus rapide, mais modifie des fiches en cours
  d'exécution.

Exception décidée avec l'utilisateur : le nom de skill élargi dans le détail de session est intégré à la tâche 14 du
plan en cours, qui refait déjà ce tableau.

**Configuration commune** (décision de l'utilisateur : un fichier commun pour la TUI et Electron).

- **Retenue : un fichier unique `config.json` contenant l'objet `Settings` complet** (le type existant de
  `src/settings.ts`, enrichi), validé par le `sanitizeSettings` existant. La TUI lit tout et n'édite que ce qui la
  concerne. Une seule source de vérité, un seul validateur.
- Écartée : un fichier par client avec une partie commune — deux validateurs, des réglages en double.

## 5. Conception

### 5.1 Fichier commun

- Emplacement : `~/.neural-grid/config.json` (`neuralHome()` du plan en cours, `$NEURAL_GRID_HOME` pour les tests).
- Contenu : `Settings` sérialisé (avec `version`). Lecture : `sanitizeSettings(JSON)` ; fichier absent → défauts.
  Version inconnue ou JSON illisible → défauts en mémoire, **le fichier n'est pas réécrit** tant que l'utilisateur ne
  change pas un réglage (on ne détruit pas un fichier qu'on ne comprend pas).
- Écriture atomique (fichier temporaire puis `rename`), comme `savePricing`.
- Concurrence : chaque client écrit **seulement les clés qu'il a modifiées**, fusionnées sur la dernière version lue du
  disque juste avant l'écriture (lire → fusionner → écrire). Deux clients qui changent des réglages différents ne
  s'écrasent pas ; deux changements de la même clé : le dernier gagne. *Choix de conception :*
  - les clés modifiées sont obtenues en comparant l'objet avant et après la modification, feuille par feuille (chemins
    comme `sessions.retentionMin`) ; l'API `SettingsStore.update(mutate)` reste inchangée ;
  - les listes `sessions.pinned` et `sessions.hidden` se fusionnent par élément (ajouts et retraits appliqués à la
    liste du disque), pour qu'un épinglage fait dans l'autre client entre-temps ne soit pas perdu ;
  - l'écriture part de l'objet JSON brut du disque : les clés inconnues (écrites par une version plus récente) sont
    conservées.
- Version : la couche de lecture du fichier (pas `sanitizeSettings`) vérifie `version === 1`. JSON illisible ou version
  inconnue → défauts en mémoire, fichier intact ; *choix de conception :* au premier réglage modifié par
  l'utilisateur, le fichier incompris est d'abord copié en `config.json.bak`, puis remplacé.
- Surveillance : relecture à chaque changement de date de modification, toutes les ~1 s dans les deux clients, comme
  `watchPricing` ; le client applique la nouvelle valeur sans redémarrer.
- Electron : le processus principal possède le fichier (lecture, écriture, surveillance) ; le renderer reçoit les
  réglages par IPC. *Choix de conception :* le renderer **attend les réglages avant de monter l'interface** (pas de
  flash des valeurs par défaut) ; les modifications sont envoyées au principal sous forme de chemins modifiés.
- Migration Electron : au premier lancement, si `config.json` est absent et que le stockage local du dashboard contient
  des réglages, le renderer (seul à y avoir accès) les envoie au principal qui les écrit, puis le fichier fait foi. Le
  stockage local n'est plus écrit ensuite.
- TUI : le `Feed` applique à chaud `maxSessions`, `retentionMin`, `autoDiscover`, `claude.enabled`, `pinned` et
  `hidden` (via `SessionManager.setConfig`, comme Electron). Aujourd'hui codés en dur ou figés à la construction, ils
  viennent désormais du fichier ; l'unité de consommation (`cost.unit`) aussi, et la touche `u` l'écrit.
- Options de ligne de commande de la TUI (`--no-claude`, `--retention`, etc.) : elles **l'emportent pour la durée de
  l'exécution** et ne sont jamais écrites dans le fichier. La page de configuration signale un réglage forcé par une
  option (« forcé par --no-claude »).

### 5.2 Page de configuration de la TUI

- Ouverte par une touche (proposition : `c`), en surcouche comme l'aide ; `Échap` la ferme.
- Liste de réglages groupés, navigation `↑↓`, `Entrée` ou `Espace` pour basculer un booléen ou parcourir une liste de
  valeurs, `←→` pour un nombre ; chaque changement est écrit aussitôt (§5.1).
- Groupes et réglages montrés :
  - **Sessions** : suivi automatique, nombre maximal, rétention, sessions Claude Code (`claude.enabled`).
  - **Claude** : mode (auto / API / abonnement), relevé en ligne de la jauge.
  - **Affichage** : unité de consommation (tokens / AIU / $), hauteur du graphique (§5.4), liens vers les fichiers
    (activés ou non, §5.5).
  - **Journal** : nombre de lignes conservées.
- Les sessions épinglées et masquées se gèrent dans le sélecteur de sessions du dashboard ; la TUI les respecte (même
  fichier) mais *choix de conception :* n'a pas de sélecteur pour les modifier dans ce lot.

### 5.3 Pleine largeur (TUI)

- Tableaux du détail : les colonnes numériques gardent leur largeur ; la colonne de nom (outil, skill, modèle, chemin
  de fichier) prend `largeur − somme des autres colonnes`, avec un minimum (la largeur actuelle) sous lequel on revient
  au comportement actuel.
- Journal (vue globale, détail, journal complet) : le texte de la ligne occupe toute la largeur restante après l'heure
  et la session ; aucun texte n'est coupé avant la largeur du terminal.
- Les noms trop longs sont coupés avec `…` à la largeur disponible, jamais au-delà (aucune ligne ne déborde).

### 5.4 Graphique des tokens (TUI)

- Réglage `display.chartRows` : `auto` (défaut) ou un nombre de 2 à 16.
- `auto` : vue globale, le graphique prend la hauteur laissée libre par les sessions et le journal, entre 4 et 12
  lignes ; détail de session, entre 4 et 10 lignes selon la hauteur du terminal. Le budget de hauteur existant reste
  la règle : le graphique est le premier élément qui rétrécit quand la place manque.
- Avec plus de lignes, l'axe porte une graduation intermédiaire (la valeur du milieu) en plus du maximum.

### 5.5 Liens vers les fichiers

- Lien : `vscode://file/<chemin absolu>[:<ligne>]`. VS Code est l'éditeur de l'utilisateur ; d'autres éditeurs sont
  hors lot.
- Données : les événements `tool` gagnent un champ `path?: string` (chemin absolu du fichier principal de l'appel,
  lecture comprise) et `line?: number` quand l'outil la donne. Les sources (Copilot CLI, VS Code, Claude Code) le
  remplissent quand l'argument existe ; un chemin relatif est résolu sur le `cwd` de la session. *Choix de
  conception :* un seul chemin principal par appel (le premier fichier pour un outil multi-fichiers ; la liste `files`
  existante garde les autres, et chaque entrée de la liste FICHIERS est un lien) ; pas de chemin pour `grep`/`glob`
  sans fichier unique ni pour les commandes shell (leur texte relève du lot 2) ; aucun contrôle d'existence sur disque.
- TUI : le segment qui affiche un nom de fichier (liste FICHIERS du détail, libellés d'outils du journal, éléments en
  cours) devient un lien de terminal (séquence OSC 8). La largeur mesurée du segment est celle du texte visible.
  Réglage `display.links` : activé par défaut ; désactivé, le texte reste identique sans séquence de lien (terminaux qui
  ne la gèrent pas).
- Dashboard : les mêmes noms de fichiers (Node Inspector, journal) sont cliquables. *Choix de conception :* le renderer
  envoie un **chemin** (et une ligne éventuelle) ; le processus principal rejette un chemin non absolu, construit
  lui-même le lien `vscode://file/…` et l'ouvre (`shell.openExternal`). Aucun autre schéma n'est jamais ouvert.

### 5.6 Sous-agents

- État : `SessionState` garde, par `agentId`, un enregistrement : nom, modèle (si connu), début, fin (si terminé),
  tokens (entrée + sortie attribués à cet `agentId`), nombre d'appels d'outils, outil ou commande en cours, dernière
  activité. Copilot et Claude Code portent déjà `agentId` sur `tool`, `usage` et `subagent`.
- TUI, détail de session : section **SOUS-AGENTS** après « EN COURS » :
  `◈ nom   modèle   en cours 2m 14s   38 appels   1.2M tokens   ⚙ Bash pnpm test`
  pour un sous-agent actif (couleur active), puis les terminés atténués avec leur durée totale. Plus récents d'abord ;
  au plus N lignes (le reste résumé en `+n terminés`).
- Dashboard, Node Inspector : même liste, avec les mêmes colonnes.
- Le compteur « sous-agents » existant reste.

## 6. Ce qui est laissé au constructeur

- La touche exacte de la page de configuration si `c` est déjà prise, et la disposition fine de la page.
- La graduation de l'axe du graphique, la valeur N de la liste des sous-agents.
- Le découpage en tâches et leur ordre (la configuration commune en premier : les autres réglages s'y appuient).

## 7. Points à vérifier pendant le plan

- Ink 6 mesure-t-il correctement la largeur d'un texte contenant une séquence OSC 8 ? Sinon, la séquence est ajoutée
  au rendu sans entrer dans le calcul de largeur.
- Quels outils exposent une ligne (`line`) dans chaque source.

## 8. Lot 2 (suite, spec séparée)

Décidé avec l'utilisateur, à concevoir après ce lot :

- **Commande complète et sortie** : lecture à la demande dans le transcript (le parseur ne note que l'emplacement du
  résultat), configurable (activée ou non, nombre maximal de lignes, 200 par défaut), dans la TUI et le dashboard.
- **Arrêt d'un processus** : une commande bloquée (processus descendant de l'agent dont la ligne de commande
  correspond), les commandes d'un sous-agent, ou l'agent entier (PID connu par `~/.claude/sessions/<pid>.json` pour
  Claude Code et par le verrou `inuse.<pid>.lock` pour Copilot CLI ; sessions VS Code exclues). Toujours une
  confirmation montrant PID, ligne de commande et durée.
