# Sessions Claude Code, coûts comparables, panneau skills et confort de la TUI — conception

Date : 2026-12-02 · Branche : `feat/tui` · Statut : à approuver

## 1. Intention

NeuralGrid suit aujourd'hui les sessions GitHub Copilot (CLI et Copilot Chat de VS Code). L'utilisateur travaille aussi
avec Claude Code et veut **voir toutes ses sessions au même endroit, comparer ce qu'elles consomment sur une base
commune** (tokens, crédits AIU, dollars) et savoir **où il en est de son abonnement Claude**. Il veut aussi savoir
**quels skills servent, comment ils sont déclenchés et ce qu'ils coûtent** en tokens face au temps passé à exécuter des
scripts et des tests longs. Enfin, deux irritants de la TUI : on ne peut pas remonter dans le journal combiné, et la
ligne de session sélectionnée est trop contrastée.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. TUI : ligne de session sélectionnée moins contrastée.
2. TUI : amener le focus sur le journal combiné de la vue globale et le faire défiler.
3. Sessions Claude Code dans la même liste que les sessions Copilot, dans le dashboard Electron et dans la TUI, avec
   les mêmes vues (détail, outils, journal, skills) et un badge de source.
4. Consommation comparable : un sélecteur d'unité **tokens / AIU / $** ; les valeurs converties sont marquées `≈`.
5. Claude Code en mode **API** (coût réel) ou **abonnement** (équivalent API + jauge de consommation 5 h / 7 jours).
6. Panneau **skills** dans le dashboard Electron : explicite / implicite / lu, tokens attribués, temps d'exécution
   (scripts, compilations, tests) par skill.

**Non-objectifs**

- Pas d'estimation de fin par le modèle ni de progression `plan.md` pour Claude Code (rien d'équivalent sur disque) :
  ces zones restent vides plutôt qu'inventées.
- Pas de facturation exacte : le $ est calculé à partir des tokens et de tarifs réglables.
- Pas d'autres agents (Cursor, Codex…) dans ce lot.

**Anti-objectifs (échec même si « ça marche »)**

- Le jeton de connexion Claude quitte le processus principal, apparaît dans un journal, un message d'erreur ou l'interface.
- L'application renouvelle le jeton OAuth (elle pourrait déconnecter Claude Code).
- Une valeur estimée ou convertie s'affiche comme une valeur mesurée.
- Le contenu des messages, du raisonnement, des arguments ou des résultats d'outils est conservé (même règle que pour
  Copilot : métadonnées seulement).
- Le dashboard ou la TUI cassent quand un format interne de Claude Code change : la fonction concernée se masque.

## 3. Contraintes

- Conventions du dépôt : TDD, `pnpm test` et `pnpm typecheck` verts à chaque étape, pnpm uniquement, commits
  Conventional Commits en français, textes d'interface en français accentué.
- Données de Claude Code : **formats internes non documentés**. Tout lecteur est tolérant (champ absent → ignoré) et
  couvert par des tests sur des extraits anonymisés.
- L'architecture actuelle reste : sources → `NeuralEvent` normalisés → `Store` / `SessionState` → dérivations pures
  (`src/derive.ts`) → rendus (Electron `src/hud`, TUI `tui/ui`). Le processus principal Electron et le `Feed` de la TUI
  partagent les mêmes sources (`electron/watcher.ts`).

## 4. Approches retenues (choisies avec l'utilisateur)

### 4.1 Jauge d'abonnement Claude

| Approche | Compromis | Retenue |
| --- | --- | --- |
| 1. Lire le cache local `~/.claude.json` → `cachedUsageUtilization` | aucun réseau ni identifiant ; non documenté ; rafraîchi seulement quand Claude Code tourne | **repli** |
| 2. Interroger le point d'accès d'utilisation d'Anthropic avec le jeton OAuth de `~/.claude/.credentials.json` | toujours à jour ; manipule les identifiants et appelle le réseau ; point d'accès non public | **choisie** |
| 3. Estimer depuis les transcripts | local ; plafonds inconnus donc % faux | écartée |

### 4.2 Attribution des tokens et des exécutions aux skills

| Approche | Compromis | Retenue |
| --- | --- | --- |
| 1. Mixte : exacte pour Claude Code (`attributionSkill` sur chaque réponse), fenêtre estimée pour Copilot | précision maximale où elle existe ; deux mécanismes | **choisie** |
| 2. Claude Code seulement | tout exact ; Copilot sans tokens par skill | écartée |
| 3. Même fenêtre pour les deux | homogène ; jette la précision de Claude Code | écartée |

## 5. Ce qui a été décidé

### 5.1 TUI — ligne sélectionnée (objectif 1)

Remplacer la vidéo inverse (`inverse: true` sur tous les segments, `tui/ui/overview-lines.ts` `rowLine`) par un
**fond teinté sombre** (ex. `#16303d`) sur la ligne, en gardant les couleurs du texte, le gras et la marque ` ▸ `.
`Seg` gagne un champ `bg?: string`, rendu par `LineView` (`backgroundColor` d'Ink). *Choix du concepteur.*

### 5.2 TUI — focus et défilement du journal combiné (objectif 2)

- Sur la vue globale, **`Tab` bascule le focus** entre la liste des sessions et le journal combiné (aujourd'hui `Tab`
  n'agit que dans le détail). Le titre du journal se met en évidence quand il a le focus (`▶ JOURNAL · toutes les
  sessions  ↑↓ PgPréc PgSuiv · Tab sessions`).
- Journal focalisé : `↑` `↓` font défiler d'une ligne, `PgPréc` / `PgSuiv` d'une page, `Début` revient à la ligne la
  plus récente ; la zone du journal garde sa hauteur budgétée ; un indicateur `lignes 12–30 / 60` s'affiche.
- Le journal ne remonte pas tout seul pendant qu'on lit : quand on a défilé, les nouvelles lignes n'écrasent pas la
  position (indicateur `+N nouvelles`). `Échap` ou `Tab` rendent le focus aux sessions et recalent sur le plus récent.
- L'historique disponible passe de 60 à **500 lignes** pour la vue globale (le `Feed` en garde 2000).
- `nav.ts` gagne l'état de focus et le défilement du journal ; l'aide (`?`) et le pied listent la touche. *Choix du
  concepteur* (touche `Tab`).

### 5.3 Source Claude Code (objectif 3)

**Découverte.** Racine `$CLAUDE_CONFIG_DIR` sinon `~/.claude` ; une session = `projects/<cwd encodé>/<sessionId>.jsonl`.
Même règles que Copilot : rétention, nombre maximal, épinglées / masquées, sessions actives d'abord (date de
modification). Les sous-agents écrits dans des fichiers séparés, s'il y en a, sont rattachés à leur session parente.
Une option `--no-claude` (TUI) et un réglage (Electron) désactivent la source.

**Normalisation** vers les `NeuralEvent` existants (aucun nouveau type d'affichage) :

| Ligne du transcript | Événement |
| --- | --- |
| première ligne avec `cwd` / `version` | `session` (projet = dernier segment du `cwd`) |
| `ai-title` | titre de la session (liste des sessions) |
| `assistant` : `message.model`, `message.usage` | `model` (au changement) et `usage` |
| `assistant` : bloc `tool_use` | `tool` start (classé par `classifyTool`, voir plus bas) |
| `user` : bloc `tool_result` (`is_error`) | `tool` end |
| `user` non méta, hors `tool_result` | `user` |
| `isSidechain: true` | `agentId` du sous-agent (et `subagent` start/end au premier/dernier message) |
| outil `TodoWrite` | `todos` (titres tronqués, statuts) |
| outil `Skill` (appelé par le modèle) | `skill` implicite |
| commande `/nom` d'un skill tapée par l'utilisateur | `skill` explicite |
| `Read` d'un `<nom>/SKILL.md` | lecture (champ `skill` existant) |

- **Tokens** : ramenés à la convention Copilot déjà utilisée par le `Store` — `input = input_tokens +
  cache_creation_input_tokens + cache_read_input_tokens`, `cacheRead = cache_read_input_tokens`, `cacheWrite =
  cache_creation_input_tokens`, `output = output_tokens`. **Une réponse du modèle est écrite sur plusieurs lignes (une par
  bloc de contenu) avec la même `usage` : dédupliquer par `message.id`** sinon les tokens sont comptés plusieurs fois.
- **Noms d'outils Claude Code** (`Bash`, `PowerShell`, `Read`, `Edit`, `Write`, `Grep`, `Glob`, `Agent`/`Task`, `Skill`,
  `WebFetch`, `WebSearch`, `TodoWrite`, `mcp__serveur__outil`) ajoutés au classifieur, insensibles à la casse ; la
  détection compilation / tests (`classifyRun`) s'applique aux commandes shell.
- **Attribution** : chaque réponse porte `attributionSkill` ; il est propagé sur l'événement `usage` (nouveau champ
  optionnel `skill?`) et sur les `tool` start qui en découlent.
- **Confidentialité** : jamais le texte des messages, le raisonnement, les arguments d'outils (hors ce que le
  classifieur garde déjà : chemin court, commande tronquée), les résultats, les instantanés de fichiers, ni les
  enregistrements `api-request*`.

**Affichage mixte.** `SessionInfo` gagne `source: 'copilot' | 'vscode' | 'claude'`. Badge court dans les onglets
Electron, le Node Inspector et les lignes de la TUI : `CP`, `VS`, `CC`. Les zones sans donnée pour Claude Code
(progression `plan.md`, estimation par le modèle, crédits natifs) affichent `—`.

**Attente d'une réponse** : si les transcripts permettent de repérer une demande de permission en attente, la relier aux
alertes existantes ; sinon, pas d'alerte pour Claude Code dans ce lot (à confirmer pendant le plan, voir §6).

### 5.4 Coûts comparables (objectif 4)

- Trois unités, une valeur mesurée par source, les autres converties et marquées `≈` :

  | | Copilot CLI | Copilot Chat (VS Code) | Claude Code |
  | --- | --- | --- | --- |
  | tokens | mesuré | mesuré | mesuré |
  | AIU | mesuré (`nanoAiu`) | `≈` $ ÷ prix d'un AIU | `≈` $ ÷ prix d'un AIU |
  | $ | `≈` AIU × prix d'un AIU | `≈` requêtes premium × prix d'une requête premium | tokens × tarif du modèle (mesuré en mode API, `≈` équivalent API en abonnement) |

  Copilot Chat de VS Code n'enregistre pas d'AIU (`electron/vscodeChat.ts` envoie `nanoAiu: 0` et range
  `copilotCredits` dans `premium`) : **décidé avec l'utilisateur**, ses requêtes premium sont converties en $ avec un
  prix réglable d'une requête premium, puis en AIU via le prix d'un AIU, toujours marqué `≈`. Le chiffre PREMIUM REQ
  existant reste affiché tel quel, hors sélecteur d'unité.

- **Sélecteur d'unité** : Electron, sur le panneau AI CREDITS (et la colonne des onglets) ; TUI, touche `u` qui fait
  défiler tokens → AIU → $. Les totaux globaux, le rythme par minute, la projection et la colonne par session suivent
  l'unité choisie.
- **Tarifs réglables**, lus par Electron **et** par la TUI depuis le même endroit : prix d'un AIU ; prix d'une requête
  premium ; tarif par modèle Claude
  (entrée, sortie, écriture du cache 5 min / 1 h, lecture du cache). Valeurs par défaut sourcées (tarifs publics
  d'Anthropic au moment du développement, en consultant la référence de l'API Claude plutôt que la mémoire) ; si
  `~/.claude.json` → `additionalModelCostsCache` couvre un modèle, il a priorité sur la valeur par défaut. Un modèle
  sans tarif connu affiche `—` en $ / AIU, jamais 0.
- Sans prix d'un AIU connu, la conversion AIU ↔ $ est désactivée (`—`) et l'interface invite à le régler.
- **Totaux partiels** (*choix du concepteur*) : quand certaines sessions ne se convertissent pas dans l'unité choisie, les
  totaux globaux, le rythme, la projection et les parts par modèle additionnent seulement celles qui se convertissent,
  marqués `≈` et accompagnés de `incomplet · n sessions sans tarif` (survol : lesquelles). Jamais un total partiel sans
  marque. Les dérivations de `src/derive.ts` renvoient donc une valeur, un indicateur « estimé » et la liste des sessions
  exclues, plutôt qu'un seul nombre.

### 5.5 Mode API / abonnement et jauge (objectif 5)

- **Détection** : `ANTHROPIC_API_KEY` (ou un `apiKeyHelper` dans les réglages Claude) → mode API ; sinon
  `~/.claude.json` → `oauthAccount.billingType` indique l'abonnement. Réglage manuel « auto / API / abonnement » qui
  l'emporte.
- **Jauge** (mode abonnement), vue globale Electron et TUI :

  ```
  CLAUDE  abonnement   5 h ▕██████░░░░▏ 58 %  remise 16:40   7 j ▕███░░░░░░░▏ 31 %   relevé il y a 20 s
  ```

  plus, s'il est actif, l'usage supplémentaire payant (dépensé / plafond). Couleur d'alerte au-delà de 80 %.
- **Source en ligne (approche 2)**, garde-fous obligatoires :
  - appel fait **uniquement dans le processus principal** (Electron) ou dans le `Feed` (TUI, processus unique) ;
  - jeton lu à chaque appel dans `~/.claude/.credentials.json`, **jamais** renvoyé au renderer, stocké ailleurs, ni
    journalisé ; erreurs nettoyées avant affichage ;
  - **aucun renouvellement** du jeton : jeton expiré ou refusé → arrêt des appels jusqu'à ce que le fichier change, repli
    sur le cache local ;
  - au plus **un appel par minute pour toute la machine** (*choix du concepteur*) : Electron et la TUI tournent souvent en
    même temps ; le dernier relevé, son heure et l'éventuelle attente après un 429 sont écrits dans un petit fichier
    d'état partagé (à côté du fichier de tarifs, sans le jeton), et un processus n'appelle que si ce relevé a plus de
    60 s ; seulement si une session Claude Code est suivie ou si la jauge est visible ; arrêt immédiat et attente
    progressive sur limite de débit (429), partagée par les deux processus ;
  - réglage « Interroger l'utilisation Claude en ligne » (activé par défaut) ; désactivé → cache local seulement.
- **Repli (approche 1)** : `~/.claude.json` → `cachedUsageUtilization` (`five_hour`, `seven_day`, `extra_usage`,
  `fetchedAtMs`), âge du relevé affiché. Format inattendu → jauge masquée, pas d'erreur.

### 5.6 Panneau skills Electron (objectif 6)

- Emplacement : **un onglet `SKILLS` dans le panneau SYNAPTIC LOAD** (onglets `OUTILS | SKILLS`), l'écran étant plein.
  *Choix du concepteur.*
- Une ligne par skill, triée par usage :

  ```
  SKILL                  E   I   L   TOKENS    ≈$     EXÉCUTION           TOKENS/MIN D'EXÉC.
  test-driven-dev        2   5   1   1.2M     3.10   tests ×9  14m 20s   84k
  ```

  Survol : source (`plugin`, `project`…), sessions concernées, part estimée (`≈`) vs exacte.
- **Attribution (approche 1)** :
  - Claude Code : tokens de chaque réponse → son `attributionSkill` (exact) ; exécutions (commandes avec `run` détecté)
    → skill de la réponse qui les a lancées.
  - Copilot : fenêtre ouverte par un `skill` (explicite ou implicite) et fermée par le prochain message de
    l'utilisateur, le skill suivant ou la fin de session ; tokens et exécutions de la fenêtre → ce skill, marqués `≈`.
  - Tokens hors de tout skill : ligne `(aucun skill)` pour que les totaux restent cohérents.
- « EXÉCUTION » = nombre et durée cumulée des commandes de compilation et de tests (familles `RunKind`) et des scripts
  longs (commande shell de plus de 30 s) ; « TOKENS/MIN D'EXÉC. » = tokens ÷ minutes d'exécution, `—` sans exécution.
- La TUI reçoit les mêmes colonnes dans le tableau SKILLS du détail et un résumé (tokens par skill) sur la ligne SKILLS
  de la vue globale.

### 5.7 Ordre de livraison

1. Ligne sélectionnée (5.1) · 2. Journal focalisable (5.2) · 3. Source Claude Code (5.3) · 4. Coûts comparables (5.4) ·
5. Mode et jauge (5.5) · 6. Panneau skills (5.6). Chaque étape est livrable et testée seule.

## 6. Laissé au constructeur

- Adresse et format exacts du point d'accès d'utilisation d'Anthropic (non public) : à vérifier avant d'écrire le
  client ; s'il est introuvable ou instable, livrer le repli seul et le signaler.
- Emplacement du fichier de tarifs partagé entre Electron et la TUI (le renderer Electron stocke ses réglages dans
  `localStorage`, que la TUI ne lit pas).
- Format exact d'une commande `/skill` tapée par l'utilisateur dans le transcript, et repérage d'une permission en
  attente (5.3) ; si la permission n'est pas repérable, pas d'alerte pour Claude Code.
- Valeurs par défaut des tarifs, du prix d'un AIU et du prix d'une requête premium, avec leur source citée dans le code
  ou la doc.
- Teinte exacte du fond de sélection, ordre des colonnes, libellés courts.
- Documentation : README (Source des données, TUI, Réglages) et `docs/skills-monitoring.md` (source Claude Code).
