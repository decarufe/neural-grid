# Données et confidentialité

Ce que lisent la TUI et le dashboard, ce qui sort de la machine, et comment le couper.

## Source des données

Les journaux `~/.copilot/session-state/<id>/events.jsonl` (lus en continu, en ajout seulement), `plan.md`, `workspace.yaml` et `~/.copilot/mcp-config.json`. `COPILOT_HOME` permet de pointer ailleurs.

Les sessions **Copilot Chat de VS Code** (stable et Insiders) sont aussi suivies : `<User>/workspaceStorage/<hash>/chatSessions/*.jsonl` (dossier de travail lu dans `workspace.json`) et `<User>/globalStorage/emptyWindowChatSessions/*.jsonl`. Leur identifiant est préfixé `vsc:`. Le plan et l'estimation autopilot ne s'y appliquent pas. Ce format est interne à VS Code ; les lignes non reconnues sont ignorées. `NEURAL_VSCODE_CHAT=0` désactive cette source.

Les sessions **Claude Code** sont aussi suivies : `~/.claude/projects/<dossier projet>/<uuid>.jsonl` (`$CLAUDE_CONFIG_DIR` permet de pointer ailleurs), avec leurs sous-agents (`<uuid>/subagents/agent-<id>.jsonl`). Leur identifiant est préfixé `cc:` ; le titre vient de la ligne `ai-title` du transcript. Elles suivent les mêmes règles de rétention, de maximum, d'épinglage et de masquage. Une réponse écrite sur plusieurs lignes n'est comptée qu'une fois (par `message.id`). Seules des métadonnées sont lues : jamais le texte des messages, le raisonnement, les arguments d'outils (hors chemin court et commande tronquée), les résultats ni les lignes `api-request*`. Ce format est interne à Claude Code ; les lignes non reconnues sont ignorées. Le réglage **Sessions Claude Code** (onglet Sessions) ou l'option `--no-claude` de la TUI désactive cette source.

## Mode Claude et jauge d'abonnement

Le mode de facturation de Claude Code est détecté : `ANTHROPIC_API_KEY` (ou un `apiKeyHelper` dans `~/.claude/settings.json`) → **API** ; sinon `oauthAccount.billingType` de `~/.claude.json` → **abonnement**. Le réglage **Mode Claude** (onglet Sessions : auto / API / abonnement) ou l'option `--claude-mode auto|api|abonnement` de la TUI l'emporte. En API, le coût des sessions Claude Code est réel (`CLAUDE  API   coût réel au tarif API`) ; sinon il est un équivalent au tarif API, marqué `≈`. En abonnement, une jauge s'affiche sous la ligne de consommation de la TUI et dans le panneau AI CREDITS :

```
CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s
```

fenêtres de 5 h et de 7 jours (couleur d'alerte au-delà de 80 %), heure de remise à zéro, âge du relevé, puis l'usage supplémentaire payant s'il est actif (`suppl. 12.40 / 50.00 USD`). Une erreur (`HTTP 429`, `jeton expiré`, `réseau`) s'affiche atténuée après l'âge du relevé ; sans aucun relevé (par exemple jamais connecté à Claude), la jauge reste masquée. Le relevé vient du point d'accès d'utilisation d'Anthropic, interrogé avec le jeton OAuth de Claude Code, sous ces garde-fous :

- au plus **un appel par minute pour toute la machine** : l'application et la TUI partagent un fichier d'état (`claude-usage.json` dans `$NEURAL_GRID_HOME`, sinon `~/.neural-grid`, sans le jeton) qui porte le dernier relevé et l'attente progressive après un `429` ; l'appel n'a lieu que si une session Claude Code est suivie ou si la jauge est visible ;
- le jeton (`~/.claude/.credentials.json`) est lu à chaque appel par le processus principal (ou le processus de la TUI), jamais envoyé à l'interface, écrit ailleurs ni journalisé, et **jamais renouvelé** : jeton expiré ou refusé → plus d'appel jusqu'à ce que Claude Code le remplace ; fichier absent (macOS garde le jeton dans le trousseau) → aucun appel ni message, cache local seulement ;
- **repli sur le cache** de Claude Code (`cachedUsageUtilization` de `~/.claude.json`) quand il est plus récent, hors ligne ou en erreur ; un format inattendu masque la jauge, sans erreur ;
- le réglage **Interroger l'utilisation Claude en ligne** (onglet Sessions, activé par défaut) ou l'option `--no-claude-online` de la TUI coupe tout accès réseau : cache local seulement.

La **liste de todos** de l'agent vient de la table `todos` de `session.db` (outil SQL du CLI, lue en lecture seule via `node:sqlite`), de l'outil `update_todo` du CLI et de l'outil `manage_todo_list` de VS Code ; la dernière liste reçue fait foi. Les titres (tronqués à 120 caractères) ne s'affichent qu'en local, comme les cases de `plan.md`, et ne sont jamais envoyés au modèle d'estimation.

Les attentes de réponse viennent des événements `permission.requested` / `permission.completed` et des appels d'outil `ask_user`. De `permission.completed`, seuls le type de décision (`result.kind`) et sa source (`decisionSource`) sont lus : une décision prise par l'utilisateur s'affiche dans le journal (`PERMISSION · accordée`), jamais une approbation automatique. `session.shutdown` marque la fin d'une session Copilot CLI (rien de son contenu n'est lu) ; Claude Code et VS Code n'écrivent pas de fin : une session sans activité depuis 10 minutes reçoit `SESSION END · inactive`. Une session Copilot CLI encore ouverte (verrou `inuse.*.lock`) n'en reçoit pas : elle attend `session.shutdown`, ou l'expiration du verrou après 30 minutes.

**Travail en cours ≠ attente.** Une session silencieuse depuis plus d'une minute n'est déclarée « en attente » (et l'alerte correspondante ne sonne) que si aucune commande, aucun outil ni aucun sous-agent n'est encore en cours : appel d'outil commencé et non terminé, `subagent.started` sans `subagent.completed`. Ces travaux sont affichés en direct, avec une animation : pastille `◈` sous-agents · `❯` commandes · `⚙` outils sur l'onglet et la ligne de progression de la session, liste détaillée « EN EXÉCUTION » (libellé, durée) dans le panneau de progression de la session ciblée, neurones des sous-agents qui pulsent dans le graphe. Un appel sans fin connue est considéré abandonné après 1 h (3 h pour un sous-agent).

Les temps de compilation et de tests sont déduits de la durée des appels d'outils shell (`pnpm test`, `dotnet build`, `playwright test`…) : seule la famille détectée est conservée, jamais la commande. L'utilisation CPU et mémoire est mesurée localement une fois par seconde (`os.cpus()`, `os.totalmem()`).

Seules des métadonnées sont affichées : noms d'outils, chemins, commandes, compteurs. Le dashboard ne reçoit que des commandes tronquées à 80 caractères ; le journal de la TUI les montre entières (4 000 caractères au plus par appel, sans le corps des heredocs et des here-strings), gardées en mémoire seulement, jamais écrites ni envoyées. Le contenu des messages et les résultats des outils ne quittent jamais le processus principal, à une exception : le texte de l'objectif d'une session autopilot, envoyé au modèle pour l'estimation globale (voir [Estimation par le modèle](#estimation-par-le-modèle)). Aucun port réseau n'est ouvert ; les seules communications sortantes sont l'estimation par le modèle décrite ci-dessous et le relevé d'utilisation de l'abonnement Claude (voir [Mode Claude et jauge d'abonnement](#mode-claude-et-jauge-dabonnement)).

## Estimation par le modèle

Pour une session en autopilot ou avec un objectif actif, l'application demande toutes les 10 minutes au modèle d'estimer l'avancement et le temps restant. C'est la seule fonction qui envoie du contenu hors de l'application :

- **Ce qui est envoyé** : le texte de l'objectif (tronqué à 1 200 caractères), les cases du plan, et des compteurs (durée, tours, appels d'outils, éditions, tests, tokens, crédits). Jamais de contenu de fichier, de commande ni de résultat d'outil.
- **Comment** : via votre CLI Copilot local (`copilot -p`, sans shell), donc avec votre authentification et votre abonnement existants. Modèle `claude-haiku-4.5` par défaut (`NEURAL_ESTIMATE_MODEL` pour en changer), outils restreints, plafond de 30 crédits par appel.
- **Coût** : environ 0,5 AIU par demande, soit de l'ordre de 4 AIU par heure et par session suivie. Aucune demande pour une session inactive depuis plus de 10 minutes ni pour un objectif terminé.
- **Traces** : chaque appel crée une session Copilot éphémère ; elle est masquée dans l'application puis supprimée de `session-state`.
- **Désactiver** : `NEURAL_AI_ESTIMATE=0`. Sans modèle (CLI introuvable, échec, désactivé), l'estimation retombe sur le plan puis sur l'heuristique.
