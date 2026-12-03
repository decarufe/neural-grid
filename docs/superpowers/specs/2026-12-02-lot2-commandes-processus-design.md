# Lot 2 — commande complète, sortie des commandes et arrêt d'un processus — conception

Date : 2026-12-02 · Branche : `feat/tui` · Statut : approuvée (décisions §8 tranchées le 2026-12-02) · Suite de
`2026-12-02-lot1-affichage-configuration-design.md` (§8) ; ce lot commence après la dernière tâche du lot 1 et
s'appuie sur son fichier commun `~/.neural-grid/config.json` (`Settings`, écrit par fusion des chemins modifiés) et sur
sa page de configuration de la TUI.

## 1. Intention

Quand une commande d'agent dure, l'utilisateur ne voit aujourd'hui qu'un libellé de 80 caractères (« ❯ pnpm test … 14m
32s ») dans EN EXÉCUTION. Il ne sait pas ce que la commande fait exactement, ce qu'elle a affiché, ni comment l'arrêter
sans fermer toute la session à la main (gestionnaire des tâches, `kill`), au risque de viser le mauvais processus.

Ce lot donne deux moyens d'agir depuis la TUI et le dashboard :

- **voir** le texte complet d'une commande et sa sortie, lus à la demande dans le transcript de l'agent ;
- **arrêter** une commande bloquée, les commandes d'un sous-agent ou l'agent entier, toujours après une confirmation
  qui montre PID, ligne de commande et durée.

Ce lot assouplit la règle « métadonnées seulement » des specs précédentes pour une vue locale, explicite et déclenchée
par l'utilisateur, et contient une action irréversible : les deux sont bornés précisément (§3, §5.2, §5.6).

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. **Vue d'une commande** (TUI et dashboard) : texte complet de la commande, dossier de travail, début, durée, état
   (en cours, code de sortie, échec), agent ou sous-agent qui l'a lancée, et sortie (les N dernières lignes, N réglable,
   200 par défaut). Disponible pour les commandes en cours et terminées des sessions Copilot CLI, Claude Code et
   Copilot Chat de VS Code.
2. **Lecture à la demande** : le parseur ne retient que l'*emplacement* de la commande et de son résultat (fichier,
   position en octets, longueur) ; le contenu n'est lu qu'à l'ouverture de la vue, puis oublié à sa fermeture.
3. **Arrêt d'un processus** (sessions Copilot CLI et Claude Code seulement) :
   - une commande : les processus descendants de l'agent qui lui correspondent ;
   - les commandes d'un sous-agent : l'union des processus correspondant à ses commandes en cours ;
   - l'agent entier : le processus de l'agent et ses descendants.
4. **Confirmation obligatoire** montrant, pour chaque processus visé, PID, ligne de commande et durée ; rien n'est
   arrêté sans un « oui » explicite.
5. **Réglages** dans le fichier commun et la page de configuration de la TUI : vue des commandes activée ou non, nombre
   maximal de lignes, arrêt autorisé ou non.

**Non-objectifs**

- Pas d'arrêt pour les sessions Copilot Chat de VS Code (les sous-processus appartiennent à VS Code ; arrêter le
  mauvais fermerait l'éditeur). La vue de la commande et de sa sortie reste disponible pour elles.
- Pas d'arrêt d'un sous-agent seul : un sous-agent tourne dans le processus de l'agent (Claude Code ; Copilot CLI à
  confirmer, §7) et ne peut pas être arrêté sans l'agent. On peut arrêter ses commandes, ou l'agent entier.
- Pas de détection automatique d'une commande « bloquée », pas d'arrêt automatique ni de délai d'expiration : c'est
  l'utilisateur qui juge.
- Pas de passage par les outils internes de l'agent (`KillShell`, `stop_powershell`) : neural-grid n'écrit jamais dans
  une session.
- Pas de sessions distantes (WSL, conteneur, SSH) : un agent dont le PID ne peut pas être vérifié localement n'est pas
  arrêtable (§5.6).
- Pas de sortie pour les outils qui ne sont pas des commandes (lectures, recherches, MCP, web) ; pas de recherche dans
  la sortie, pas d'export vers un fichier.
- Sortie des commandes lancées en arrière-plan par Claude Code (`run_in_background`, lue ensuite par un autre outil) :
  hors lot ; la vue montre ce que le résultat de l'appel lui-même contient.

**Anti-objectifs (échec même si « ça marche »)**

- **Arrêter le mauvais processus** : un processus hors de l'arbre de l'agent, un PID réutilisé par un autre programme,
  le dashboard ou la TUI eux-mêmes (ou un de leurs ancêtres), ou un processus différent de celui montré dans la
  confirmation.
- Un arrêt sans confirmation, ou confirmé par défaut (`Entrée` seule, clic hors de la fenêtre, touche quelconque).
- **Le contenu d'une commande ou de sa sortie fuit** : dans un journal (console, fichier, journal de l'application,
  messages d'erreur), dans le fichier d'état (`claude-usage` et autres), dans `config.json`, dans les événements ou le
  `Store`, dans une notification ou une alerte, dans un prompt de l'estimateur, ou dans un appel réseau.
- **Une sortie énorme fige l'interface** (TUI ou dashboard) ou fait grimper la mémoire.
- Une sortie injecte des séquences de terminal dans la TUI (OSC, effacement d'écran, presse-papiers) ou du HTML dans le
  dashboard.
- La liste des processus est relevée en continu (coût CPU, lancement répété de PowerShell) au lieu d'à la demande.
- Le transcript est lu alors que la vue des commandes est désactivée dans la configuration.

## 3. Contraintes

- pnpm uniquement ; TDD ; `pnpm test` et `pnpm typecheck` verts à chaque tâche ; commits Conventional Commits en
  français terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textes d'interface en français accentué.
- **Exception encadrée à « métadonnées seulement »** (décision de l'utilisateur) : le texte complet d'une commande et
  sa sortie peuvent être lus dans le transcript local, **uniquement** quand l'utilisateur ouvre la vue d'une commande,
  et seulement pour l'affichage. Partout ailleurs la règle reste entière : les événements, le `Store`, les journaux,
  l'estimateur et les fichiers écrits par neural-grid ne contiennent que des métadonnées. Un emplacement (chemin du
  transcript, position, longueur, identifiant d'appel) est une métadonnée.
- Le renderer Electron n'accède pas au disque et **n'envoie jamais un chemin, une position ni un PID** au processus
  principal : seulement des identifiants (session, appel, sous-agent) et des jetons émis par le principal (§5.2, §5.7).
- Aucune nouvelle dépendance (pas de module natif) : la liste des processus passe par les outils du système (§5.5).
- Les tests ne lancent jamais de vrai relevé de processus ni de vrai arrêt : la liste et l'arrêt sont injectés.
- Lecteurs tolérants : format de transcript inconnu, ligne illisible, champ absent → la vue dit « sortie
  indisponible », jamais d'erreur ni de plantage.

## 4. Approches envisagées

### 4.1 Où noter l'emplacement du résultat, et qui le lit

- A. **L'emplacement voyage dans l'événement** `tool` (`ref: { file, offset, length }`) jusqu'au `Store` et au
  renderer, qui le renvoie au principal à l'ouverture. Simple, mais le renderer fournit alors un chemin et une position
  que le principal doit revalider (lecture arbitraire de fichiers si la validation rate) ; et l'emplacement se répand
  dans l'état, le rejeu, les tests d'affichage.
- **B. Index d'emplacements tenu par le lecteur des sessions (retenue).** `SessionManager` garde, par session, une
  table bornée `callId → CommandRef` alimentée par les parseurs ; les événements ne changent pas (ils portent déjà
  `callId` et `agentId`). Ouvrir une commande = demander `(sessionId, callId)` ; le principal (ou la TUI, dans son propre
  processus) retrouve l'emplacement dans sa table, lit, extrait, borne et renvoie uniquement les lignes à afficher. Le
  renderer ne voit jamais de chemin ; la TUI appelle la même fonction sans IPC.
- C. **Aucun index : recherche à l'ouverture** de `"tool_use_id":"<id>"` ou `"toolCallId":"<id>"` en remontant le
  transcript. Aucun changement du parseur, mais un transcript de plusieurs centaines de Mo coûte cher à parcourir et la
  durée de réponse devient imprévisible.

Retenue : **B, avec C en secours borné** quand l'emplacement manque ou n'est plus valide (fichier réécrit, instantané
VS Code, session rejouée partiellement) : recherche à rebours limitée aux 64 derniers Mio, puis « sortie introuvable ».

### 4.2 Comment désigner sans erreur le processus à arrêter

- A. **Correspondance de texte seule** : parmi les descendants de l'agent, ceux dont la ligne de commande contient le
  texte de la commande. Échoue avec les shells persistants (Copilot CLI écrit la commande dans l'entrée d'un `pwsh`
  lancé plus tôt : sa ligne de commande ne contient pas la commande), avec les guillemets et échappements ajoutés par
  l'agent, et ne sait pas départager deux commandes identiques.
- **B. Arbre + heure de création + correspondance, candidats classés et choisis par l'utilisateur (retenue).** Règle
  dure : seuls l'agent vérifié et ses descendants sont candidats (identité = PID + heure de création, §5.5). Filtre :
  processus créés après le début de l'appel (à 2 s près). Classement : recouvrement des mots significatifs de la
  commande et de la ligne de commande du processus. Le meilleur candidat est présélectionné seulement s'il se détache ;
  la liste est toujours montrée, et rien ne part sans confirmation.
- C. **Arbre complet sans correspondance** : l'utilisateur choisit dans tous les descendants de l'agent. Le plus sûr
  mais le moins pratique ; **gardé en recours** (« voir tous les processus de l'agent ») quand B ne trouve rien ou
  hésite.

## 5. Conception

### 5.1 Emplacements notés par les parseurs (métadonnées)

- `LineTailer` (`electron/tail.ts`) découpe désormais des octets et non du texte : chaque ligne rendue porte sa
  position et sa longueur en octets dans le fichier. *Choix de conception :* le reste de ligne incomplète est gardé en
  `Buffer` ; cela corrige au passage un caractère UTF-8 coupé entre deux lectures. L'API reste compatible
  (`read()` → lignes) ; une variante rend `{ text, offset, length }`.
- Type, dans `shared/types.ts` (jamais envoyé au renderer) :

  ```ts
  interface LineRef { file: string; offset: number; length: number }
  interface CommandRef {
    callId: string
    agentId?: string
    since: number          // début de l'appel (horodatage de l'événement)
    start?: LineRef        // ligne qui porte les arguments (texte de la commande)
    end?: LineRef          // ligne qui porte le résultat (sortie)
    shellId?: string       // shell asynchrone Copilot (§5.2)
  }
  ```

- Seuls les appels de catégorie `command` (règle `COMMAND` de `electron/classify.ts`) sont indexés. Table bornée à
  2 000 entrées par session (les plus anciennes sortent), refaite au rejeu (`resend()`).
- Par source, constaté dans les fichiers actuels (noms de clés seulement) :

  | Source | `start` | `end` |
  |---|---|---|
  | Copilot CLI (`events.jsonl`) | ligne `tool.execution_start` (`data.toolCallId`) | ligne `tool.execution_complete` du même `toolCallId` |
  | Claude Code (transcript, ou `agent-<id>.jsonl` d'un sous-agent) | ligne `assistant` dont un bloc `tool_use` a cet `id` | ligne `user` dont un bloc `tool_result` a ce `tool_use_id` |
  | VS Code (journal de mutations) | dernière ligne où l'invocation (`toolCallId`) apparaît | même ligne, une fois `isComplete` |

- Le libellé tronqué à 80 caractères (`truncate` dans `classifyTool`) ne change pas : le texte complet n'apparaît que
  dans la vue. *Choix de conception :* les commandes VS Code, aujourd'hui classées sans arguments (libellé = nom
  d'outil), reçoivent le même libellé tronqué et la même détection compilation / tests en passant
  `toolSpecificData.commandLine.original` à `classifyTool`, comme pour les deux autres sources.

### 5.2 Lecture à la demande — exactement ce qui est lu

- **Quand** : seulement quand l'utilisateur ouvre la vue d'une commande (`Entrée` dans la TUI, clic dans le
  dashboard), et une seule fois de plus si l'appel se termine pendant que la vue est ouverte (l'événement `tool end`
  déclenche une relecture). Aucune lecture périodique, aucune lecture anticipée, aucune lecture quand
  `commands.details` est désactivé.
- **Quoi** : au plus deux lignes du transcript, lues par position et longueur (`start`, `end`), plafonnées à 8 Mio
  chacune (au-delà : « sortie trop volumineuse pour être affichée »). Avant usage, la ligne est validée : JSON lisible
  et identifiant d'appel présent ; sinon recherche de secours (§4.1). Champs extraits, et rien d'autre :
  - Copilot CLI : `data.arguments.command` ; `data.result.detailedContent` (sinon `data.result.content`),
    `data.success`, `data.shellExecution.exitCode`.
  - Claude Code : `input.command` du bloc `tool_use` ; `toolUseResult.stdout`, `toolUseResult.stderr`,
    `toolUseResult.interrupted` quand `toolUseResult` est un objet, sinon le `content` du bloc `tool_result` (texte, ou
    blocs `text` d'une liste ; une image devient `[image]`) ; `is_error`.
  - VS Code : `toolSpecificData.commandLine.original` ; `toolSpecificData.terminalCommandOutput.text`,
    `toolSpecificData.terminalCommandState.exitCode`, sinon les éléments texte de `resultDetails.output`.
  - Shell asynchrone Copilot (`mode` asynchrone avec `shellId`) : la sortie montrée est celle du dernier résultat
    `read_powershell`/`read_bash` portant le même `shellId` (*choix de conception* ; nature cumulative ou incrémentale à
    vérifier, §7).
- **Mise en forme**, dans le processus qui lit (principal Electron ou TUI) : fins de ligne normalisées ; séquences
  ANSI/OSC et tous les caractères de contrôle retirés (tabulation → espaces) ; **les N dernières lignes** gardées
  (*choix de conception* : les erreurs sont en fin de sortie), avec le nombre de lignes masquées au début ; chaque ligne
  coupée à 1 000 caractères. Le texte de la commande suit les mêmes règles, plafonné à 200 lignes.
- **Résultat** rendu à l'affichage : `{ command, cwd, since, durationMs, state, exitCode?, agent?, lines, hiddenBefore }`
  ou `{ unavailable: 'désactivé' | 'introuvable' | 'trop volumineux' | 'format inconnu' | 'en cours' }`. Une commande
  en cours n'a pas encore de résultat dans le transcript : la vue montre le texte complet et « sortie disponible à la
  fin de la commande ».
- **Jamais** : écrit sur disque (ni cache, ni fichier temporaire), mis dans le `Store`, les événements, le journal,
  les notifications ou les alertes, passé à l'estimateur, envoyé sur le réseau, ni journalisé. Les erreurs de lecture
  sont journalisées sans contenu (type d'erreur seulement). Rien n'est gardé entre deux ouvertures : chaque ouverture
  relit.
- **Electron** : `ipcMain.handle('neural:command-detail', { sessionId, callId })` ; le principal résout l'emplacement
  dans sa propre table (§4.1 B) — le renderer ne peut désigner qu'un appel connu d'une session suivie. La lecture est
  asynchrone (`fs.read` positionnel) ; le seul travail synchrone est l'analyse JSON d'une ligne plafonnée.
- **TUI** : même fonction (`electron/commandDetail.ts`), appelée dans son processus via le `Feed`.

### 5.3 Vue d'une commande — TUI

- **Liste des commandes** : une touche (proposition `x`, « exécutions ») ouvre en surcouche, depuis le détail d'une
  session, la liste des commandes en cours (en tête, même ordre qu'EN EXÉCUTION) puis des 50 dernières terminées, avec
  icône, libellé tronqué, durée et sous-agent. `↑↓` sélectionne, `Entrée` ouvre la vue, `s` ouvre l'arrêt (§5.7),
  `Échap` ferme.
- **Vue** (surcouche) : en-tête (commande complète repliée sur la largeur, dossier, début, durée, état, agent ou
  sous-agent), puis la sortie défilable (`↑↓`, `PgUp`/`PgDn`, `Début`), avec « … 1 234 lignes masquées au début ».
  `Échap` ferme et **oublie le contenu** (il vit dans l'état local du composant, jamais dans le `Feed` ni le modèle de
  vue).
- Les lignes sont déjà nettoyées (§5.2) ; la TUI les coupe en plus à la largeur (règle du lot 1 : aucune ligne ne
  déborde).

### 5.4 Vue d'une commande — dashboard

- Dans le Node Inspector, chaque ligne d'EN EXÉCUTION (`runningList` de `src/hud/hud.ts`) et chaque commande terminée
  du journal devient cliquable et ouvre un panneau « Commande » : mêmes informations que la TUI, sortie dans un bloc à
  défilement.
- Le contenu est inséré par `textContent` (jamais `innerHTML` ni gabarit HTML), et retiré du DOM à la fermeture.
- Le renderer ne journalise jamais le contenu (le relais `console-message` de `electron/main.ts` renvoie les erreurs du
  renderer vers la console).

### 5.5 Processus : relevé, identité et vérifications

- **Relevé à la demande seulement**, à l'ouverture de l'arrêt, et une fois juste avant d'arrêter. Jamais en continu.
  - Windows : `powershell.exe -NoProfile -NonInteractive -Command` avec `Get-CimInstance Win32_Process` (champs
    `ProcessId`, `ParentProcessId`, `Name`, `CommandLine`, `CreationDate` converti en nombre), sortie JSON, par
    `execFile` avec délai maximal (10 s) et taille maximale de sortie. `wmic` est déprécié et absent des Windows récents.
  - macOS et Linux : `ps -A -ww -o pid=,ppid=,lstart=,etime=,command=` (heure de création absolue et durée écoulée).
- **Identité d'un processus** = PID + heure de création. Un lien parent → enfant n'est retenu que si l'enfant a été
  créé après le parent (protection contre un PID parent réutilisé, fréquent sous Windows où les liens ne sont pas mis à
  jour).
- **PID de l'agent** :
  - Claude Code : fichiers `<racine Claude>/sessions/<pid>.json` (racine = `claudeRoot()`, donc `$CLAUDE_CONFIG_DIR`
    respecté). Seuls les champs `pid`, `sessionId`, `cwd`, `startedAt`, `procStart` et `status` sont lus ; les fichiers
    `.key` du même dossier ne sont jamais ouverts. Le bon fichier est celui dont `sessionId` est l'UUID du transcript
    (`cc:<uuid>`).
  - Copilot CLI : nom du verrou `inuse.<pid>.lock` du dossier `session-state/<id>` (déjà lu par
    `electron/watcher.ts` pour l'état actif). Plusieurs verrous → plusieurs agents proposés.
  - VS Code, démo : pas d'arrêt (l'action n'est pas proposée).
- **Vérification de l'agent** : le processus existe ; son heure de création concorde avec `startedAt`/`procStart`
  (Claude Code) ou précède la date du verrou (Copilot), à une tolérance près ; son nom d'exécutable est attendu (Node,
  `claude`, `copilot`). Échec → « agent introuvable ou non vérifiable : arrêt impossible ».
- **Exclusions absolues** : PID 0, 1 et 4 ; le processus de neural-grid, ses ancêtres (la TUI peut avoir été lancée
  depuis une commande de l'agent : elle est alors elle-même descendante) et ses enfants (l'estimateur) ; tout
  processus hors de l'arbre de l'agent.

### 5.6 Correspondance d'une commande avec ses processus

- Candidats : descendants de l'agent vérifié **créés après le début de l'appel** (`since` − 2 s). Ce filtre écarte de
  lui-même les serveurs MCP et les shells persistants lancés plus tôt.
- Classement : mots significatifs de la commande (exécutables sans chemin ni extension, arguments de 3 caractères et
  plus, sans guillemets ni opérateurs) comparés à ceux de la ligne de commande ; à score égal, le processus créé le
  plus près du début de l'appel. On propose la **racine** du sous-arbre correspondant (le shell lancé pour la commande
  plutôt que son petit-enfant), avec le nombre de descendants qui partiront avec elle.
- Présélection seulement si un candidat se détache nettement ; sinon aucun n'est présélectionné et l'utilisateur
  choisit.
- Aucun candidat : *choix de conception* — on propose les shells enfants directs de l'agent (`pwsh`, `powershell`,
  `bash`, `cmd`) avec l'avertissement « arrête toutes les commandes de ce shell » (cas d'une commande PowerShell pure
  dans le shell persistant de Copilot, sans processus propre), puis « voir tous les processus de l'agent » (approche C).
- **Commandes d'un sous-agent** : l'union des correspondances de ses commandes en cours (appels `tool` portant son
  `agentId`). Le sous-agent lui-même continue : il reçoit l'échec de ses commandes. La confirmation le dit.
- **Agent entier** : *choix de conception* — l'agent et tout son arbre de descendants (sinon ses commandes en cours
  survivraient, orphelines). La confirmation prévient : « la session sera fermée ; le tour en cours est perdu ».

### 5.7 Confirmation et arrêt

- La confirmation liste chaque processus visé : PID, nom, ligne de commande (repliée, complète), durée depuis sa
  création, et le nombre de descendants. Exemple (TUI) :
  `Arrêter 18244 node.exe « node …\vitest.mjs run » — lancé il y a 14 min 32 s — et 3 descendants ? o / N`
- TUI : seule la touche `o` confirme ; toute autre touche, `Entrée` comprise, annule. Dashboard : bouton explicite
  « Arrêter le processus 18244 » et bouton « Annuler » qui a le focus ; `Échap` et clic hors du panneau annulent.
- **Jeton à usage unique** : le relevé des candidats rend, pour chaque choix, un jeton opaque émis par le principal
  (ou le module de la TUI), lié à l'identité exacte (PID, heure de création, empreinte de la ligne de commande) et
  valable 60 s. Le renderer envoie ce jeton, jamais un PID : `neural:process-candidates` puis `neural:process-stop`.
- **Revérification juste avant l'arrêt** : nouveau relevé ; chaque processus doit avoir la même identité et la même
  ligne de commande que dans la confirmation, et toujours descendre de l'agent vérifié. Sinon rien n'est arrêté :
  « le processus a changé depuis la confirmation ».
- Arrêt, sur la liste vérifiée seulement (*choix de conception*) :
  - Windows : arrêt forcé de chaque PID de la liste, racine d'abord (`process.kill`, qui termine le processus), puis
    un relevé pour attraper les enfants créés pendant l'arrêt (parent dans la liste, créés après lui). `taskkill /PID
    <pid> /T /F` a été écarté : il recalcule l'arbre lui-même au moment de l'arrêt, donc pas forcément ce qui a été
    montré.
  - macOS et Linux : `SIGTERM` à chaque PID, racine d'abord ; après 3 s, revérification et `SIGKILL` aux survivants
    de même identité. Jamais de signal à un groupe de processus (`-pgid`), qui pourrait inclure l'agent ou le terminal.
- Compte rendu : « 4 processus arrêtés » ou la liste des échecs (accès refusé, déjà terminé). L'événement `tool end`
  arrive ensuite naturellement du transcript.

### 5.8 Réglages

- `Settings.commands`, dans le fichier commun (lot 1) ; `version` reste `1` (clés nouvelles avec défauts, lecteur
  tolérant ; une version du lot 1 conserve les clés inconnues à l'écriture) :

  ```ts
  commands: {
    /** vue du texte complet et de la sortie, lus à la demande dans le transcript */
    details: boolean   // défaut true
    /** nombre maximal de lignes de sortie montrées (les dernières) */
    maxLines: number   // défaut 200, borné 20..2000, pas de 20
    /** arrêt d'un processus proposé (toujours avec confirmation) */
    stop: boolean      // défaut true
  }
  ```

- Page de configuration de la TUI : groupe **COMMANDES** (vue des commandes, lignes de sortie, arrêt de processus).
  Dashboard : mêmes réglages dans son panneau.
- `details` désactivé : aucune lecture ; la vue montre « désactivée dans la configuration ». `stop` désactivé :
  l'action n'apparaît plus.

## 6. Ce qui est laissé au constructeur

- Les touches exactes (`x`, `s`, `o`) si elles entrent en conflit, et la disposition fine des surcouches et du panneau.
- Le seuil de « candidat qui se détache » et la liste précise des mots ignorés dans la correspondance.
- La tolérance de concordance des heures de création, après mesure (§7).
- Le découpage en tâches et leur ordre (proposé : offsets du `LineTailer` → index d'emplacements → lecture et mise en
  forme → vues TUI et dashboard → relevé et vérification des processus → correspondance → confirmation et arrêt →
  réglages).

## 7. Points à vérifier pendant le plan

- Format de `procStart` (chaîne de 18 caractères) et lien avec l'heure de création du processus ; présence et forme de
  `~/.claude/sessions/<pid>.json` sous macOS et Linux ; sens du champ `pidDomain` (espace de PID distinct : WSL,
  conteneur ?) — lecture de ce champ à faire valider par l'utilisateur, la vérification par heure de création suffisant
  à refuser un agent non local.
- Contenu du verrou Copilot `inuse.<pid>.lock` (6 à 7 octets : le PID ?) et rôle du fichier `inuse.<pid>.hold` vu à
  côté.
- Sous-agents Copilot CLI : tournent-ils dans le processus de l'agent comme ceux de Claude Code ?
- Forme des lignes de commande réelles : `bash -c` de Claude Code (Git Bash sous Windows, avec instantané du shell),
  outil PowerShell de Claude Code, shell persistant de Copilot ; que retrouve-t-on du texte de la commande ?
- Résultats `read_powershell` d'un shell asynchrone Copilot : sortie cumulée ou seulement la nouvelle partie ?
- Taille réelle des lignes VS Code qui portent une invocation de terminal (réponses entières réécrites) et des
  instantanés `kind: 0`, face au plafond de 8 Mio ; durée de l'analyse JSON d'une ligne de 8 Mio dans le principal (si
  elle dépasse ~50 ms, passer la lecture dans un `worker_thread`).
- Durée de lancement de PowerShell pour `Get-CimInstance` (≈ 1 s attendue) : afficher « relevé des processus… » ;
  `CommandLine` vide pour les processus protégés ou d'un autre utilisateur.
- Claude Code tronque-t-il lui-même les sorties très longues dans `tool_result` / `toolUseResult` ? La vue le dit si
  oui.
- Ink 6 : rendu d'une surcouche défilante de 2 000 lignes sans ralentir (fenêtre visible seulement).

## 8. Décisions de l'utilisateur (2026-12-02)

1. **Agent entier** : arrêter l'agent **et** ses commandes (descendants vérifiés, racine d'abord).
2. **Défauts** : vue des commandes et arrêt **activés par défaut**, désactivables dans la page de configuration ;
   l'arrêt exige toujours une confirmation explicite.
3. **Sortie** : les N **dernières** lignes (N réglable), avec défilement.
4. **Shell persistant de Copilot** : quand aucun processus ne correspond, proposer d'arrêter le shell de l'agent, avec un
   avertissement disant que toutes ses commandes s'arrêteront ; confirmation obligatoire.
5. **`pidDomain`** : le champ est lu ; un agent dont le domaine de PID n'est pas local n'est pas arrêtable (la
   vérification par heure de création reste la garde principale).
