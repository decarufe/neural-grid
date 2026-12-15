# Référence de la TUI

Tout ce que fait `neural-tui` : réglages, options, touches, vues et données. Pour installer la TUI et faire vos premiers pas, voir le [README](../README.md).

Une vue texte des sessions d’agents (les mêmes que le dashboard), pour les suivre sans ouvrir de fenêtre : une ligne par session (état, attente de réponse, progression, ETA, crédits, contexte, travaux en cours), puis le détail d'une session au besoin.

```bash
neural-tui          # sessions réelles
neural-tui --demo   # simulation
```

Depuis un clone du dépôt, la même application se lance avec `pnpm tui` (et `pnpm tui --demo`).

## Réglages

La TUI lit ses réglages dans `~/.neural-grid/config.json` (`$NEURAL_GRID_HOME` pour changer de dossier), le fichier que partage le dashboard : nombre de sessions, rétention, sessions Claude Code, mode Claude, jauge en ligne, unité de consommation, taille du journal (`display.logKeep`). Une modification faite dans le dashboard (ou dans le fichier) est appliquée à chaud, en moins de 2 s ; la touche `u` écrit l'unité dans le fichier, donc le dashboard la suit. Chaque client n'écrit que les clés qu'il modifie. Un fichier illisible ou de version inconnue donne les valeurs par défaut en mémoire et reste intact jusqu'au premier réglage modifié (il est alors copié en `config.json.bak`). Sans option, le nombre maximal de sessions vient du fichier (5 par défaut).

## Page de configuration

Touche `c`. `↑` `↓` choisissent un réglage, `Entrée` ou `Espace` le change (retour à la première valeur après la dernière), `←` `→` l'ajustent sans retour, `Échap` ou `c` ferment la page. Les réglages, par groupe : *Sessions* (suivi automatique, nombre maximal de 1 à 30, rétention par paliers, sessions Claude Code), *Claude* (mode `auto` / `API` / `abonnement`, relevé en ligne de la jauge), *Affichage* (unité de consommation, hauteur du graphique `auto` ou 2 à 16 lignes, disposition du Gantt, fenêtre du Gantt de 1 à 60 min (5 par défaut), repères du Gantt de 0 à 10 (4 par défaut), liens vers les fichiers), *Journal* (lignes conservées, de 100 à 2000 par centaines). Chaque changement est écrit tout de suite dans `config.json` et suivi par le dashboard. Un réglage rendu prioritaire par une option de la ligne de commande est marqué `forcé par <option>` et n'est pas modifiable.

## Liens vers les fichiers

Dans un terminal compatible OSC 8 (Windows Terminal, VS Code, iTerm2…), le nom du fichier d'un appel d'outil est un lien : lignes du journal (vue globale, détail), liste *FICHIERS ÉDITÉS* et éléments *EN EXÉCUTION* ; Ctrl+clic l'ouvre dans VS Code (`vscode://file/<chemin absolu>[:<ligne>]`, VS Code seulement). Le texte affiché et l'alignement des colonnes ne changent pas. Pour un terminal qui affiche mal ces séquences, désactivez le réglage *Liens vers les fichiers* (page `c`, `display.links`).

## Options de la ligne de commande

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
| `-v`, `--version` | — | affiche la version |
| `-h`, `--help` | — | affiche l'aide |

## Touches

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
| `f` | filtre du journal : affiche ou masque chaque type d'événement dans la vue globale, le Résumé et l'onglet Journal (voir [Filtre du journal](#filtre-du-journal)) |
| `x` | depuis le détail d'une session : commandes de la session, puis texte complet et sortie de la commande choisie (voir [Commandes de la session](#commandes-de-la-session)) |
| `s` | depuis la liste ou la vue d'une commande : arrêter une commande, un sous-agent ou l'agent ; depuis le détail ou la liste vide d'une session sans commande : arrêter l'agent entier (confirmation `o` seule ; voir [Arrêter une commande](#arrêter-une-commande)) |
| `a` | acquitter les alertes et les notifications |
| `d` | basculer entre le live et la démo |
| `g` | graphique de la vue globale et du Résumé : tokens par minute ⇄ temps par activité (Gantt, voir [Temps par activité](#temps-par-activité-gantt)). Le choix est gardé en ouvrant et en quittant le détail |
| `u` | unité de consommation : tokens → AIU → $ (écrite dans `config.json` : le dashboard la suit) |
| `c` | page de configuration : édite `config.json` (voir [Réglages](#réglages)) |
| `q` (ou `Ctrl+C`) | quitter |

## Commandes de la session

Touche `x`, depuis le détail (dans le dashboard, voir [Commandes et arrêt dans le dashboard](dashboard.md#commandes-et-arrêt-dans-le-dashboard)). La liste montre les commandes de la session : `EN COURS` (`❯`) puis `TERMINÉES` (`✓` réussie, `✗` échec), avec leur durée et le nom du sous-agent qui les a lancées ; une session dormante garde ses commandes sans fin vue dans `TERMINÉES`, marquées `?`. `↑` `↓` (ou `k` `j`) choisissent, `Entrée` ouvre la vue de la commande, `Échap` revient (vue de la commande, puis liste, puis détail). La vue montre le texte complet de la commande (replié sur la largeur), le dossier, l'heure de début, la durée, l'état (`en cours`, `terminée (code 0)`, `échec (code n)`, `interrompue`) et les dernières lignes de sa sortie (`… n lignes masquées au début` quand la sortie est plus longue que `commands.maxLines`, 200 par défaut) ; `↑` `↓`, `PgPréc`, `PgSuiv` et `Début` la font défiler, et son titre rappelle `[s] arrêter` quand l'arrêt est permis. Une commande en cours affiche `sortie disponible à la fin de la commande` et est relue une fois à sa fin. **Lecture à la demande seulement** : le texte complet et la sortie sont lus dans le transcript local à l'ouverture d'une commande, pour l'affichage, nettoyés des séquences de terminal et bornés ; ils ne sont ni gardés, ni écrits sur disque, ni journalisés, et sont oubliés à la fermeture (`relevé…` s'affiche pendant la lecture). Le réglage `commands.details` (page de configuration, groupe COMMANDES : « Vue des commandes ») désactive toute lecture (`sortie indisponible : désactivée dans la configuration`) ; `commands.maxLines` (« Lignes de sortie ») borne la sortie.

## Arrêter une commande

Touche `s`, depuis la liste ou la vue d'une commande ; pour une session sans aucune commande, depuis son détail ou sa liste vide, qui affiche alors `[s] arrêter l'agent`. Disponible pour les sessions Copilot CLI et Claude Code en live quand `commands.stop` est actif (page de configuration, groupe COMMANDES : « Arrêt de processus ») ; les sessions VS Code et la démo n'ont que la lecture, et la liste n'y propose pas `[s] arrêter`. Quatre étapes. `Échap` ferme l'arrêt, sauf à l'étape de confirmation, où il revient aux candidats comme toute autre touche que `o`, et sauf pendant l'arrêt lui-même :

1. **Cible** (`↑` `↓`, `Entrée`) : `cette commande` ; `les commandes du sous-agent <nom>` quand la commande vient d'un sous-agent ; `l'agent entier` (la session sera fermée et le tour en cours est perdu). Pour une session sans commande, `l'agent entier` est la seule cible, comme le bouton `Arrêter l'agent…` du dashboard. `Entrée` lance le relevé des processus (`relevé des processus…`).
2. **Candidats** : une ligne par processus, `[x]` ou `[ ]`, avec le PID, le nom, la ligne de commande (celle du candidat sous le curseur est repliée en entier, bornée par la hauteur du terminal, et le défilement garde son bloc visible ; les autres sont coupées à la largeur), `lancé il y a <durée>` et `+<n> descendants`. Les candidats sûrs sont cochés au départ ; `Espace` coche ou décoche, `t` relève tous les processus de l'agent, `Entrée` passe à la confirmation (rien n'avance si aucun n'est coché). Un shell est signalé (`arrête toutes les commandes de ce shell`), tout comme l'agent lui-même. Quand l'arrêt est impossible, la raison est affichée (`arrêt impossible : <raison>`) ; sans correspondance : `aucun processus correspondant`.
3. **Confirmation** : pour chaque processus coché, `Arrêter <pid> <nom> « <ligne de commande> » — lancé il y a <durée> — et <n> descendants ?`, puis `o / N`. **Seule la touche `o` confirme** ; toute autre touche, `Entrée` comprise, revient aux candidats sans rien arrêter. La ligne de commande est montrée entière, repliée, quand la hauteur le permet. La question, `o / N` et les mises en garde sont toujours en tête ; quand la place manque, la hauteur restante est partagée entre le plus grand nombre de processus possible (`… et K autres processus`) et seule la ligne de commande est coupée (`…`), jamais la durée ni les descendants. Dans un terminal trop bas pour montrer la question, les mises en garde et au moins un processus, `o` ne confirme pas (`agrandissez le terminal`). Pour un sous-agent, il est précisé que le sous-agent continue et que ses commandes arrêtées lui reviennent en échec.
4. **Compte rendu** : `<n> processus arrêtés`, la liste des échecs (`<pid> : accès refusé`) ou `le processus a changé depuis la confirmation : rien n'a été arrêté`.

## Ce qui est vérifié

Ces vérifications valent pour la TUI comme pour le dashboard. Le relevé des processus se fait à la demande seulement (ouverture de l'arrêt, puis une fois juste avant l'arrêt), jamais en continu. Seuls l'agent vérifié (identité et heure de lancement) et ses descendants sont visés ; les PID 0, 1 et 4, le processus de neural-grid, ses ancêtres et ses descendants sont toujours exclus (si neural-grid dépend de l'agent, l'arrêt est refusé : `arrêt impossible : neural-grid dépend de cet agent`). Chaque candidat porte un jeton à usage unique, valable 60 s : la confirmation renvoie des jetons, jamais des PID, et le processus est revérifié juste avant l'arrêt ; s'il a changé (PID réutilisé, autre ligne de commande), rien n'est arrêté. Jamais de signal à un groupe de processus, jamais `taskkill /T`. La ligne de commande affichée est nettoyée des séquences de terminal, des caractères de contrôle et des contrôles bidirectionnels Unicode (elle s'affiche dans l'ordre réel), et n'est ni gardée ni journalisée.

## Vue globale et détail

**Vue globale** : consommation (crédits AIU par défaut, ou tokens, ou $ avec la touche `u`), premium, rythme et projection ; jauge d'abonnement Claude (voir [Mode Claude et jauge d'abonnement](donnees.md#mode-claude-et-jauge-dabonnement)) ; consommation de tokens (entrée, sortie, part du cache, raisonnement, tokens des 10 dernières minutes et pic par minute) ; graphique des tokens par minute sur les 10 dernières minutes (une barre par 10 s) ; alertes de permission ou de question ; une ligne par session, avec sa propre courbe de tokens sur 10 minutes (colonne `TOKENS 10M`, à partir de 80 colonnes) ; skills utilisés ; estimation globale autopilot ; CPU et RAM ; durées de compilation et de tests ; journal combiné de toutes les sessions, l'entrée la plus récente en haut, chaque entrée préfixée par le nom de sa session (voir [Commandes dans le journal](#commandes-dans-le-journal)). `Tab` donne le focus au journal (titre `▶ JOURNAL`, `Échap` ou `Tab` le rend aux sessions et revient au plus récent) : `↑` `↓`, `PgPréc` et `PgSuiv` y remontent, entrée par entrée ou page par page, les dernières entrées conservées (`display.logKeep`, 500 par défaut), avec la position `entrées a–b / n` sur la ligne de titre ; pendant le défilement, les lignes affichées ne bougent pas quand de nouvelles arrivent, signalées par `+N nouvelles`, et `Début` y revient. `Entrée` et `1`–`9` restent actifs. Quand le terminal est bas, l'en-tête, les alertes et quelques sessions restent visibles ; le graphique se réduit à une ligne, puis le journal prend la place restante ; focalisé, le journal garde son titre et 5 lignes avant les lignes de tokens, skills, estimation et durées et avant le graphique. **Détail** : progression, ETA et coût projeté, graphique des tokens de la session sur 10 minutes, travaux en exécution, skills de la session, todos, plan et journal récent (10 dernières lignes) (Résumé) ; outils, modèles, tokens, contexte, opérations et fichiers édités (Outils) ; journal complet des événements (Journal).

## Commandes dans le journal

Quand un agent envoie plusieurs commandes en un appel, l'entrée du journal en montre une par ligne :

```
14:02:11  neural-grid     ❯ COMMAND cd /c/git/neural-grid
                                    && pnpm typecheck
                                    && pnpm test | tail -20
```

La coupure se fait sur `&&`, `||`, `;` et les retours à la ligne, jamais dans des guillemets, un bloc `( )` ou `{ }`, ni une boucle ou une condition bash ; un pipeline (`a | b`) reste sur une ligne. Chaque commande occupe toute la largeur du terminal et ne finit par `…` que si elle la dépasse. Le corps d'un heredoc ou d'une here-string est remplacé par `…`. Une entrée montre 10 lignes au plus, puis `… +N lignes` ; la touche `x`, dans le détail d'une session, donne le texte complet. Un échec (`FAIL …`) reste sur une ligne.

## Filtre du journal

Touche `f`, depuis la vue globale ou le détail. La surcouche liste dix types d'événements, chacun avec une case `[x]` (affiché) ou `[ ]` (masqué) ; `↑` `↓` (ou `k` `j`) choisissent, `Entrée` ou `Espace` affichent ou masquent le type choisi, `t` réaffiche tout, `Échap` ou `f` ferment. Le filtre vaut pour tous les journaux de la TUI : journal combiné de la vue globale, journal récent du Résumé et onglet Journal.

| Type | Lignes du journal |
|---|---|
| ❯ Commandes | `COMMAND …` et leurs échecs |
| ◆ Modèle et tokens | `MODEL ⇒ …`, appels au modèle (`<modèle> · in … · out … · cache …`, avec les AIU quand ils sont connus), `CHECKPOINT` |
| ◉ Fichiers lus | `READ …` |
| ✎ Fichiers édités | `EDIT …` |
| ⬡ Outils | les autres outils : MCP, web, outils système |
| ✦ Skills | `SKILL <nom> · explicite`, `· implicite`, `· lu (SKILL.md)` et l'outil Skill |
| ▶ Interventions de l'utilisateur | `USER PROMPT RECEIVED`, questions de l'agent (`ask_user`, `AskUserQuestion`), permission décidée par vous (`PERMISSION · accordée`, `· refusée`, `· annulée`) ; une permission accordée automatiquement n'apparaît pas |
| ◎ Nouvelles sessions | `SESSION LINK …` |
| ■ Fins de session | `SESSION END · fermée` (Copilot CLI, `session.shutdown`), `SESSION END · inactive` (aucune activité depuis 10 minutes : Claude Code et VS Code n'écrivent pas de fin ; un Copilot CLI encore ouvert n'en reçoit pas), `TASK COMPLETE` / `TASK FAILED` |
| ◈ Sous-agents | `AGENT SPAWN` et `AGENT JOIN` |

Le choix est écrit dans `config.json` (`display.logShow`) et gardé d'une exécution à l'autre. Quand un type est masqué, le titre du journal l'indique (`JOURNAL · toutes les sessions · filtre 8/10`, `JOURNAL RÉCENT … · filtre 8/10`, et `filtre : 8/10 types affichés` en tête de l'onglet Journal) ; un journal dont tout est masqué affiche `(aucun événement affiché · [f] filtre)`. Ouvrir le filtre ramène le journal combiné à la ligne la plus récente. Le filtre s'applique aux 2000 dernières lignes conservées : un filtre étroit peut donc montrer moins de lignes que `display.logKeep`. Le journal du dashboard n'est pas filtré.

## Temps par activité (Gantt)

Touche `g` : le graphique des tokens par minute laisse la place à un Gantt du temps passé, dans la vue globale comme dans le Résumé d'une session (un second `g` revient aux tokens). Quatre catégories, chacune avec sa couleur : **Envoi/réception** (`#3cc8ff`), **Réflexion** (`#ff2bd6`), **Commande** (`#ffb300`) et **Outil** (`#39ff88`). Deux dispositions, au réglage *Disposition du Gantt* (page `c`, groupe *Affichage* ; `display.ganttLayout`) : **une ligne par activité** (`une ligne par activité`, par défaut), où chaque activité récente a sa ligne, avec son libellé dans la barre ou à côté ; ou **un couloir par catégorie** (`un couloir par catégorie`), quatre couloirs, avec pour chaque segment le temps réellement écoulé (deux appels en parallèle ne s'additionnent pas) ; quand le graphique a moins de 5 lignes, les couloirs retombent sur les lignes d'activités, et avec une seule ligne le Gantt devient une bande `TEMPS` colorée par la catégorie dominante. **Fenêtre et repères.** Le Gantt couvre toujours la même durée, la *Fenêtre du Gantt* (`display.ganttWindowMin` : 1, 5, 10, 15, 30 ou 60 min, 5 par défaut), affichée à gauche de l'axe (`-5m`) et dans son titre ; l'axe ne se resserre pas sur les activités affichées, et une activité commencée avant la fenêtre est coupée au bord gauche, son libellé gardant sa durée complète. Les *Repères du Gantt* (`display.ganttMarks`, de 0 à 10, 4 par défaut) partagent la fenêtre en parts égales : des traits `┊` discrets dans les cases vides (jamais sur une barre ni un libellé) et des `┴` sur l'axe ; avec 5 min et 4 repères, un trait par minute. Le graphique des tokens garde ses 10 minutes. **D'où viennent les durées.** *Réflexion* : sessions Claude Code et démo seulement, car Copilot CLI et VS Code ne chronomètrent pas la réflexion ; elle comprend l'attente du premier jeton quand la réponse commence par un bloc de réflexion. *Envoi/réception* : pour Claude Code, du moment de la ligne précédente à la fin de chaque bloc de texte ou d'appel d'outil ; pour Copilot CLI, la durée de l'appel à l'API ; pour VS Code, la durée de la requête, moins le temps des commandes et des outils. Un intervalle de plus de 10 minutes entre deux lignes (reprise, compaction) n'est pas dessiné. *Commande* : les commandes de terminal (Bash, PowerShell…) ; *Outil* : tous les autres appels d'outil, de leur début à leur fin. L'attente d'une permission est comptée dans la commande ou l'outil concerné. Les questions posées à l'utilisateur (`ask_user`, `vscode_askQuestions`, `AskUserQuestion`) sont exclues : c'est de l'attente de votre part, pas du temps de l'agent. Rien du contenu n'est lu ni gardé : seuls des horodatages et des libellés d'outil déjà affichés ailleurs sont utilisés.

## Unité

Touche `u` : la ligne du haut et la colonne de chaque session (titrée `TOKENS`, `AIU` ou `$`) passent de l'une à l'autre. En AIU entièrement mesurés, la ligne reste `CRÉDITS 12.40 AIU` ; sinon elle devient `CONSOMMATION`. Toute valeur estimée ou convertie (prix Claude Code hors facturation à l'API, AIU convertis en $, requêtes premium converties, projection) est précédée de `≈`. Une session dont un prix manque affiche `—`, jamais 0, et le total est alors suivi de `incomplet · n sessions sans tarif`. Les tarifs viennent de `pricing.json` dans le dossier de Neural Grid (`$NEURAL_GRID_HOME`, sinon `~/.neural-grid`), relu quand le fichier change.

## Skills

La ligne `SKILLS` de la vue globale et le tableau du détail comptent chaque skill de trois façons : **E** (explicite) quand vous l'invoquez vous-même (`/nom`), **I** (implicite) quand l'agent le choisit, **L** (lu) quand l'agent lit directement son `SKILL.md` sans l'invoquer. Le tableau du détail a les mêmes colonnes que le panneau SKILLS de l'application (`SKILL  E  I  L  TOKENS  ≈$  EXÉCUTION  TOKENS/MIN D'EXÉC.`, voir [Panneau SKILLS](dashboard.md#panneau-skills)) ; le nom du skill y prend toute la largeur restante du terminal (28 caractères au moins), et `(aucun skill)` vient en dernier, atténué. Sur la ligne `SKILLS` de la vue globale, chaque skill est suivi de ses tokens (`✦ tdd 2E 5I 1.2M`), sans `(aucun skill)`. Les comptes E, I et L viennent des événements `skill.invoked` de Copilot CLI ; le journal affiche aussi une ligne `SKILL <nom> · explicite`, `· implicite` ou `· lu (SKILL.md)`. Seuls le nom, le déclencheur et la source du skill sont lus, jamais son contenu. Limite : Copilot Chat de VS Code n'émet pas `skill.invoked`, et son parseur ne lit pas les arguments des outils : ses sessions n'ont donc ni compte explicite ou implicite, ni lecture de `SKILL.md`. Les données viennent des mêmes fichiers que l'application (voir [Source des données](donnees.md#source-des-données)), lus sans être modifiés ; aucun port n'est ouvert. La TUI écrit seulement le fichier d'état partagé `claude-usage.json` (`$NEURAL_GRID_HOME`, sinon `~/.neural-grid`) et le fichier de configuration `config.json` (seulement les clés modifiées, depuis la page de configuration ou la touche `u`) ; elle peut appeler le point d'accès d'utilisation Claude, au plus une fois par minute pour toute la machine (voir [Mode Claude et jauge d'abonnement](donnees.md#mode-claude-et-jauge-dabonnement)) ; `--no-claude-online` coupe cet appel. Une alerte critique fait retentir la cloche du terminal.

## Différences avec le dashboard

Deux différences avec l'application :

- **Pas de bascule automatique en démo** : sans session, la TUI affiche un écran vide ; la démo ne démarre qu'avec `--demo` ou la touche `d`.
- **Estimation par le modèle désactivée par défaut** (`--ai-estimate` pour l'activer) : l'application ouverte en même temps paie déjà ses propres appels.

## Terminal

Terminal conseillé : Windows Terminal, ou tout terminal UTF-8 avec couleurs 24 bits. Le terminal est restauré à la sortie (écran précédent, curseur visible), y compris après `Ctrl+C` ou une erreur.
