# AGENTS.md — Règles obligatoires Komerce

Ce fichier est l'instruction racine du dépôt pour tout agent IA ou développeur.

En cas de désaccord, `AGENTS.md` fait foi.

---

## 0. Avant de coder — protocole carte-first obligatoire

Ne pas coder puis corriger. Coder avec l'analyse en tête.

Toute intervention commence par :

1. identifier la feature ou les fichiers probables ;
2. exécuter `npm run agent:context -- --pack <type> --feature <feature>` (ou `--files <paths>`) selon le type de changement, puis `npm run arch:impact -- <fichier|feature>` avant de modifier ;
3. annoncer un plan d'attaque court à partir de ces projections ;
4. ouvrir seulement les sources explicitement nécessaires ;
5. exécuter les gates applicables

Un agent ne doit pas démarrer depuis un ancien audit, un rapport daté, un prompt historique, un `_LIVE.md`, un `MEMO_*` ou une sortie générée.

## 0.1. Mode Komerce par défaut — précision maximale, coût minimal

Avant toute analyse ou modification substantielle, utiliser les atouts déjà présents dans le dépôt dans cet ordre :

1. `npm run agent:context -- --pack <ui|authz|migration|service|route> --feature <f>` : le contexte minimal du type de changement (autorité, invariants pertinents, gardes, routes, tables, tests), sans liste tronquée en silence ;
2. `npm run arch:impact -- <fichier|feature>` : la portée avant de coder (écrivains et lecteurs des tables, écrivains hors feature, consommateurs, routes, tests liés, artefacts à régénérer, prochain numéro de migration) ;
3. `npm run agent:context -- --brief` seulement pour s'orienter quand la feature est inconnue, `--expand` en cas d'ambiguïté ;
4. lecture ciblée d'une source brute seulement si ces projections ne suffisent pas.

Règle d'économie : **ne jamais commencer par un clone complet, un fetch complet, un scan global, une lecture exhaustive des sorties générées ou une suite de tests complète quand une preuve ciblée suffit**.

Préférer :
- fichiers/ranges précis via l'API ou le workspace déjà disponible ;
- historique shallow et SHA/base exacts ;
- tests/gates déterminés par le scope ;
- `npm run pr:preflight -- --quick` avant PR ;
- tests lourds uniquement lorsque le scope ou la preuve l'exige.

Un clone/fetch complet, un scan global ou une exécution exhaustive reste autorisé quand nécessaire, mais la raison doit être explicite dans le plan d'attaque.

Règle dette : ne jamais introduire silencieusement un nouvel `@unknown`, allowlist, exemption, baseline, bypass, duplication d'autorité ou writer parallèle. Corriger la cause ou demander une validation humaine explicite.

Réflexe à annoncer au début d'un chantier substantiel :

`Mode Komerce : carte + headers + mustCheck + scope ciblé + dette non croissante + preflight avant PR.`

## 0.2. Gouvernance persistante — contexte sticky

La gouvernance Komerce est **cumulative et persistante pendant toute l'intervention**.

Ouvrir ensuite un README, une doctrine, une feature card, un ledger, un rapport, une sortie générée ou un fichier technique **n'efface jamais** les règles déjà chargées depuis `AGENTS.md`, `CARTE_FIRST_INDEX`, la carte Feature First, les headers `@komerce-arch` et `interventionIndex.mustCheck`.

Tout document consulté doit être interprété **sous** ce contexte global, jamais comme un cadre autonome.

Règles :
- un document local complète le contexte ; il ne remplace pas la gouvernance racine ;
- une instruction locale incompatible avec `AGENTS.md`, la carte propriétaire, les headers ou une source de vérité supérieure est une divergence à signaler, pas une nouvelle règle à suivre ;
- l'agent doit conserver en tête les invariants, le périmètre, l'autorité, la dette et les gates déjà identifiés pendant toute la session ;
- changer de fichier ou de document ne remet jamais le raisonnement à zéro ;
- aucune optimisation locale ne peut contourner Debt Zero, Feature First, les ownerships ou les preuves requises.

Le rappel mental permanent est :

`Contexte sticky : gouvernance active + feature owner + headers/mustCheck + dette non croissante + scope minimal + preuve adaptée au risque.`

## 0.3. Certification métier — triple preuve, statut exact et non-régression ciblée

Pour annoncer une **fonctionnalité métier certifiée**, réunir **trois preuves cumulatives sur le même scénario et la même version réellement servie** :

1. **Technique** : tests unitaires et gates CI canoniques pertinents verts, avec cas négatifs, règles d'autorisation et idempotence. Les preuves fonctionnelles HTTP/API et PostgreSQL de recette métier sont réalisées sur le staging réel, pas sur une base jetable.
2. **Opérationnelle** : gestes réels de bout en bout dans **Chromium sur staging**, via les écrans effectivement utilisés par les bons profils (desktop 1440 px pour la campagne en cours). Pas de mock Playwright des API, ni de transitions d'état fabriquées en SQL pour simuler les clics.
3. **Vérité persistée** : après chaque geste, contrôle indépendant API et PostgreSQL du même objet et des effets attendus (statut, quantités, traçabilité, justificatifs, habilitations). L'affichage seul ne fait pas foi.

Lier les preuves par `run_id`, SHA de `/health/version`, empreinte de la cible, acteur/rôle, marché, références métier et UUID ; conserver **avant → geste UI → requête canonique → après/readback**, capture/trace expurgée, refus attendus et verdict explicite `PASS | FAIL | BLOCKED | NOT_PROVEN`. Un test non joué, skippé ou une preuve manquante **n'est jamais PASS**. L'exécution d'un E2E HTTP n'est pas une exécution Chromium ; une navigation Chromium verte n'est pas une transaction métier certifiée.

**Doctrine obligatoire — staging exclusivement (arbitrage propriétaire du 28/11/2026).** Toute recette, certification ou requalification fonctionnelle Komerce utilise uniquement le backend Railway staging et son PostgreSQL réel, avec Chromium desktop uniquement pour les gestes UI. Ne pas créer, démarrer ni relancer de base PostgreSQL jetable, locale, conteneurisée ou parallèle pour une recette métier, y compris via GitHub Actions. Ne pas remplacer une preuve staging par un scénario simulé, une API mockée ou une preuve locale. Les tests unitaires et les gates CI standard déjà imposés par le dépôt, y compris leurs dépendances techniques, restent obligatoires ; ils ne constituent pas une recette métier et n'autorisent pas de campagne jetable ad hoc. Si le SHA, l'empreinte PostgreSQL, les fixtures contrôlées ou les autorisations staging manquent, déclarer `BLOCKED` / `NOT_PROVEN` et résoudre le blocage sur staging ; ne jamais changer de cible pour obtenir du vert. Pas de reset global, de données métier inventées pour simuler un geste ou d'effets externes réels. Cette règle s'applique à GPT, Sonnet, Opus et à tout autre intervenant, y compris lors d'une reprise de chantier, et prime sur les exemples historiques de recette locale.

**Infrastructure persistante de tests — runner privé (décision propriétaire du 07/12/2026).** Le poste Windows `KOMERCE-RECETTE-01` est disponible via le dépôt privé de pilotage [komerce-recette](https://github.com/SamyrFateh/komerce-recette) et sa doctrine `AGENTS.md`. GPT, Sonnet, Opus, Work et les autres agents coordonnent leurs campagnes via le propriétaire du chantier et le registre partagé. Utiliser le checkout, le cache npm, Chromium et le PostgreSQL technique existants plutôt que reconstruire l'environnement à chaque exécution. Le PostgreSQL local n'est autorisé que pour les tests techniques isolés et les gates qui le permettent explicitement, jamais pour la recette métier ni pour remplacer une preuve staging; les suites qui exigent une base fraîche conservent cette exigence. Ne pas exécuter de PR publique ni de code non approuvé sur ce poste; utiliser uniquement des workflows privés revus, un SHA candidat explicitement validé et un environnement sans secrets inutiles. Ne jamais affaiblir les permissions, les protections DB ou les contrôles de cible pour obtenir du vert. En cas d'indisponibilité, garder les gates canoniques et déclarer la preuve manquante.

Le préflight rapide peut être déporté vers ce runner après qualification du workflow correspondant, sur le SHA/base exacts, sans modifier la règle de prévol avant publication. Le préflight intégral, le Required Verdict et les autres checks requis de la CI officielle restent obligatoires sur la PR; un résultat du runner privé ne remplace aucun check requis. Les gestes Chromium de certification restent dirigés exclusivement vers Railway staging attesté, avec contrôle indépendant API/PostgreSQL staging. Le runner est qualifié pour les smokes Git/Node/npm/Chromium et PostgreSQL local; le préflight distant, la maintenance automatique de la base modèle et l'audit exhaustif nécessitent leurs propres preuves. Ne jamais annoncer une capacité non qualifiée.

**Sécurité staging avant toute écriture** : cible isolée et fingerprint prouvés, fixtures possédées par un run, nettoyage sélectif vérifié, interdiction d'effets externes réels (paiement, fournisseur, messages, webhooks), préflight et autorisations explicites. Aucun bypass des gates, `UPDATE` manuel de statut, `INSERT` d'état final, désactivation de trigger, purge générale ou faux PASS pour débloquer la recette.

**Capitaliser sans répéter** : conserver les preuves et versions des jalons déjà acquis ; sur correction, rejouer les tests directement impactés et les dépendances signalées par `arch:impact`, en élargissant si le risque l'exige. Le grand E2E transversal final reste obligatoire et distinct des preuves unitaires par fonctionnalité. Distinguer `G1 navigation`, `G2+ gestes métier`, `G6 transversal` et **GO commercial/production**, qui exige une décision séparée.

Références opérationnelles : [plan directeur #2902](https://github.com/SamyrFateh/komerce-backend/issues/2902), [certification Hub Chromium #3611](https://github.com/SamyrFateh/komerce-backend/issues/3611) et [garde staging #3382](https://github.com/SamyrFateh/komerce-backend/issues/3382). Les issues précisent les scénarios, sans pouvoir abaisser les critères ci-dessus.

## 1. Plan d'attaque obligatoire

Avant toute modification substantielle, l'agent doit annoncer un plan d'attaque court avant de coder.

Le plan d'attaque doit contenir :

- la demande comprise ;
- la feature ou le transversal concerné ;
- l'opération : Create, Read, Update, Delete/Archive/Deprecate ;
- la carte propriétaire identifiée par `agent:context` ;
- le périmètre probable ;
- les fichiers ou familles de fichiers probablement concernés ;
- les fichiers ou zones à ne pas toucher ;
- les invariants à protéger ;
- les risques ou points à vérifier ;
- les gates et tests prévus.

Format recommandé :

```md
## Plan d'attaque

Demande comprise :
- ...

Feature / transversal :
- ...

Opération :
- ...

Carte à lire :
- features/<feature>.feature.js

Périmètre probable :
- ...

Hors périmètre :
- ...

Invariants à protéger :
- ...

Risques / points à vérifier :
- ...

Vérification prévue :
- npm run ...
```

Exceptions : lecture simple, explication sans modification, commande triviale explicitement demandée, ou correction purement typographique sans impact métier. Même dans ces cas, l'agent doit rester capable de nommer la carte ou le transversal si la demande touche au produit.

## 2. Parcours obligatoire

1. Identifier la feature ou les fichiers probables.
2. Exécuter `npm run agent:context -- --pack <type> --feature <feature>` et `npm run arch:impact -- <fichier|feature>`.
3. Qualifier l'opération : Create, Read, Update, Delete/Archive/Deprecate.
4. Utiliser le pack et l'impact pour vérifier scope, ownership, autorité, invariants, `mustCheck` et tests ; `--expand <feature|file>` seulement si une ambiguïté subsiste.
5. Ouvrir une source brute uniquement si ces projections ne suffisent pas à trancher.
6. Annoncer le plan d'attaque avant de modifier.
7. Si l'intention métier change, mettre à jour la carte dans la même PR.
8. Régénérer les sorties dérivées pertinentes.
9. Exécuter les tests ciblés pertinents et `npm run pr:preflight -- --quick` ; corriger jusqu'au vert.
10. Publier la PR après prévol rapide vert ; la CI officielle produit l'unique preflight intégral obligatoire sur le SHA exact. Aucun merge ni déploiement sans verdict applicable vert.
11. Attendre le verdict des checks requis sur la PR.
12. Dès que la PR est conforme, verte, à jour et mergeable, l'agent qui porte le chantier **doit la merger lui-même** sans demander une confirmation humaine supplémentaire.
13. Vérifier ensuite que le merge est effectif sur `main` et, lorsqu'un déploiement automatique est attendu, vérifier que le déploiement correspondant a bien démarré ou abouti.

## 3. Gates carte-first

| Gate | Commande | Rôle |
|------|----------|------|
| Registre features | `npm run feature:registry` | cohérence des features déclarées |
| Schéma cartes | `npm run gate:schema` | carte structurellement valide |
| Schéma complet | `npm run gate:schema:full` | cible stricte de maturité |
| Fichiers touchés | `npm run gate:touched-files` | tout fichier applicatif touché appartient à une carte ou transversal |
| Audit feature | `npm run gate:feature-audit` | contrats/tests/features vérifiables |
| Docs lint | `npm run gate:docs-lint` | empêche le bruit historique documentaire |
| Map globale | `npm run map:check` | reconstruction globale |

## 4. Vérification avant PR — commande unique

```bash
npm run pr:preflight -- --quick
```

**Arbitrage propriétaire du 28/11/2026 — pas de double préflight intégral.** Avant publication, exécuter les tests ciblés pertinents et le prévol rapide : gates structurels canoniques, couverture au contact, tests unitaires modifiés, contrôles statiques Boutique et intégrité des projections. Le prévol rapide ne vaut jamais certification. Le preflight intégral (`npm run pr:preflight`, sans `--quick`) reste obligatoire dans la CI officielle sur le SHA/base exacts, avec ses suites larges et tous les autres jobs requis. Ne pas lancer un second preflight intégral ad hoc sur le même candidat ; le réserver au diagnostic explicite.

Le preflight rejoue toute commande de la CI reproductible localement ; les seules exceptions (corps de PR, couverture globale, base PostgreSQL reconstruite) sont déclarées dans `CI_ONLY` de `scripts/pr-preflight.js` avec leur raison, et un test de parité échoue si la CI gagne un gate sans le preflight. Un diff qui touche une migration exige l'historique git complet (`git fetch --unshallow origin`), comme la CI.

**Arbitrage propriétaire du 07/12/2026 — recette incrémentale, preuve au contact.** Une PR de correction d'outillage de recette isolée ne doit pas réveiller les suites backend sans changement runtime. Le classificateur canonique reconnaît `recetteProofOnly` uniquement pour les familles de fichiers existants explicitement revues et des modifications de fichiers réguliers (ni création, suppression, renommage, changement de mode, ni diff mixte). Le prévol rapide garde les gates communs de structure, ownership et Debt Zero, la syntaxe et les tests exacts de la famille; les contrôles structurels étendus restent au préflight intégral CI et au job Governance. Le préflight officiel exécute aussi les tests ciblés; Required Verdict reste obligatoire. Aucune exemption générale de `scripts/recette/`, `tests/` ou des workflows privilégiés. Toute incertitude sur le scope, changement métier, DB, sécurité, dépendance, gouvernance ou workflow hors simple titre de déclenchement reconnu retourne au chemin normal. Étendre la liste exige une PR de gouvernance revue et testée. Aucun PASS métier n'est déduit de cette preuve technique.

**Checkpoints métier persistants.** Après chaque geste, conserver le SHA runtime et le fingerprint de la cible, la référence exacte du dossier, l'acteur, le résultat API, l'oracle PG indépendant et la preuve Chromium si applicable, dans le journal et l'archive de campagne. Sur reprise, lire ces preuves et revalider seulement l'identité de la cible et l'état préalable utile; ne jamais répéter une écriture, un scan, une réception, une remise, un paiement ou une clôture déjà prouvés. Reprendre au premier geste non certifié de chaque dossier; poursuivre les dossiers indépendants si un KO est isolé. Recontrôler uniquement les indicateurs impactés par les nouveaux gestes; les autres PASS restent historiques avec leur SHA et contexte. Si le runtime ou les dépendances changent, réévaluer le rayon d'impact avant de réutiliser une preuve; ne pas prétendre qu'un PASS ancien certifie un nouveau runtime. Ne pas relancer les mêmes gates techniques sur le même SHA/base et mêmes entrées sans cause démontrée. La sécurité de la cible et les autorisations restent non négociables.

`npm run pr:preflight`, `npm run gov:qualify` et le prévol `--quick` sont un seul moteur : chaque contrôle déjà prouvé sur des entrées identiques est repris, jamais rejoué. Le hook pre-push reconnaît la preuve du commit exact (`<git-dir>/komerce-proof/`) : prévol rapide ou qualification complète pour une branche de PR, qualification complète pour main/master ou un tag. Un échec postérieur retire la preuve. Le verdict CI officiel ne fait confiance à aucune preuve locale hors de `governance/control-admission.json`, lu sur la base.

Les commandes unitaires restent disponibles pour le diagnostic (`feature:registry`, `gate:schema`, `gate:touched-files`, `gate:docs-lint`, etc.), mais le chemin normal est le preflight unique.

## 4.1. Clôture autonome de PR — merge sans intervention externe

Le cycle normal d'une intervention Komerce ne s'arrête pas à « PR verte ». Il se termine à **merge confirmé**.

Règle par défaut : lorsqu'un agent a ouvert ou mis à jour une PR pour exécuter un chantier demandé, il est responsable de sa clôture. Si les checks requis sont verts, que la branche est à jour, que la PR est mergeable et qu'aucun blocage explicite ne subsiste, l'agent **merge immédiatement la PR lui-même** avec la méthode autorisée par le dépôt. Il ne demande pas « tu peux merger ? », « je merge ? » ou une validation externe supplémentaire.

L'absence d'intervention humaine supplémentaire vaut uniquement pour la **clôture Git de la PR**. Elle n'autorise jamais à franchir silencieusement une décision séparée.

L'auto-merge doit être suspendu uniquement si au moins un de ces cas est vrai :
- l'utilisateur a explicitement demandé d'attendre, de laisser la PR ouverte ou de ne pas merger ;
- un check requis est rouge, manquant ou encore en cours ;
- la PR n'est pas mergeable, n'est pas à jour, présente un conflit ou son head SHA a changé depuis la dernière vérification ;
- la PR contient une migration, suppression, reset, opération destructive ou changement d'autorité qui exige explicitement une revue humaine selon la doctrine active ;
- le merge lui-même déclencherait une activation production que l'utilisateur a explicitement séparée du merge ;
- une revue humaine est explicitement exigée par la carte, la doctrine, la sécurité ou la plateforme.

Une activation de feature flag, un reset, une migration live, un déploiement manuel, une publication métier ou toute autre action post-merge reste gouvernée par ses propres autorisations. **Merge autonome ≠ activation autonome.**

Après merge, l'agent vérifie le statut de la PR et le commit de `main`. Si le dépôt déploie automatiquement ce merge, l'agent vérifie également le déploiement lorsque cela fait partie du chantier.

## 5. Vérification complète

```bash
npm run map:check
```

`map:check` reste la reconstruction globale explicite ; il ne remplace pas le preflight avant PR.

## 6. Hiérarchie documentaire

1. Code de production
2. DB live
3. `AGENTS.md`
4. `docs/CARTE_FIRST_INDEX.md`
5. `features/*.feature.js`
6. Doctrines actives
7. Générateurs
8. Sorties générées à jour
9. Archives

## 7. Contexte agent, branche et économie de tokens

- `main` est l'unique branche d'intégration. Les branches PR éphémères sont autorisées ; ne pas rechercher ou réactiver une ancienne branche `agent/*` sauf demande humaine explicite.
- `.agent/README.md` est la seule instruction active sous `.agent/`.
- `docs/chantier/STATUS.md` est le **registre partagé actif** des tâches et des propriétaires entre GPT, Sonnet et Opus. `.agent/LEDGER.md` est un document historique, jamais une seconde file de travail. Une clôture de palier ne se rouvre pas sur un ancien state, worklog, audit ou compteur.
- Lecture minimale obligatoire pour une intervention : `AGENTS.md` → lire **la section active pertinente** de `docs/chantier/STATUS.md` pour réserver le périmètre → `npm run agent:context -- --pack <type>` → `npm run arch:impact -- <cible>` → fichiers directement utiles. `CARTE_FIRST_INDEX`, carte complète et `.agent/LEDGER.md` ne sont lus directement que si la projection signale un manque.
- Ne pas scanner par défaut les archives, rapports datés, preuves brutes, anciens prompts, sorties générées volumineuses ou historiques de tâches. Les ouvrir seulement lorsqu'un fichier actif les référence précisément ou qu'une preuve ne peut pas être régénérée.
- Préférer les recherches ciblées et les extraits courts. Ne pas recopier des fichiers entiers dans les rapports ou réponses.
- Ne pas créer de document horodaté, prompt bis, ZIP, patch ou rapport parallèle lorsqu'un document canonique existe déjà.
- Les preuves reproductibles sont des commandes et des tests. Ne pas committer leurs logs bruts ; consigner un résumé et la commande, sauf preuve externe non régénérable et compacte.
- Toute nouvelle instruction d'agent doit remplacer une instruction obsolète, jamais s'empiler avec elle.
- Sandbox jetable : dans une session Claude Code cloud, `.claude/settings.json` sauvegarde automatiquement l'arbre de travail sur `wip/<branche>` (après les éditions, au plus toutes les 2 min, et à chaque fin de tour). Une session interrompue se reprend avec `npm run agent:restore -- <branche>`. `wip/*` n'est jamais une PR : livrer passe par le prévol rapide puis la branche normale et la CI officielle.
- **Capacités avant conclusion** : un agent ne doit jamais déclarer « je ne peux pas pousser / ouvrir une PR / utiliser GitHub » sur la seule base de son sandbox ou de ses hypothèses. Avant cette conclusion, il vérifie le runtime sans lire de secret : `git rev-parse --is-inside-work-tree`, accès distant via `git ls-remote --heads origin main`, puis capacité d'écriture avec `git push --dry-run --force --porcelain origin HEAD:refs/heads/wip/capability-probe`. Le `--dry-run` ne modifie pas le remote ; `wip/*` est exempté du tampon pre-push. Si le probe réussit, l'agent est un agent d'exécution et poursuit jusqu'au push/PR selon la gouvernance. S'il échoue, il rapporte l'erreur d'authentification/capacité telle quelle, sans demander ni rechercher de token.

## 7.0. Coordination inter-agents — STATUS partagé (GPT / Sonnet / Opus)

- Avant de modifier le code : consulter `docs/chantier/STATUS.md` **sur `main`** et les PR actives ; inscrire le chantier, le propriétaire unique, la zone de fichiers, la branche, la PR et la prochaine action. Ne pas reprendre la zone d'un autre agent sans transfert explicite.
- Après ouverture de PR, blocage, merge ou abandon : **mettre à jour le même fichier** avec un lien de preuve. Un draft n'est pas `FAIT`; une PR mergée n'est pas une certification staging.
- **Obligation pour tout agent intervenant, même sur une tâche appartenant à un autre agent** : GPT, Sonnet ou Opus qui réalise une analyse, correction, test, revue, commit, PR, déblocage ou fusion doit actualiser la ligne correspondante dans `STATUS.md` avec son nom d'intervenant, l'action effectivement réalisée, la preuve vérifiable (SHA, PR, check, run) et la prochaine action. Il prévient le propriétaire dans la PR/issue concernée, y compris si l'intervention ne clôt pas la tâche. **Contribuer ne transfère pas la propriété** : le responsable unique de la ligne reste inchangé sans transfert explicite. Cette obligation de traçabilité n'autorise pas à modifier le code réservé à autrui sans coordination.
- Chaque agent écrit dans ce registre commun, sans dupliquer les listes dans `.agent/LEDGER.md`, des prompts ou des docs datées. Historique détaillé, preuves et conversations restent dans les issues/PR.
- Les écritures du fichier partagé suivent le workflow Git et les gates ordinaires : version fraîche de `main`, modification ciblée, SHA/rebase, résolution explicite des conflits avant merge. Ne jamais écraser silencieusement une ligne écrite par Sonnet, GPT ou Opus.
- La réservation de tâche est une règle de **coordination**, pas une nouvelle permission sur le code, les marchés, les paiements, les migrations ou les déploiements. `AGENTS.md` et les cartes restent prioritaires.

## 7.0.1. Mise au point locale, coordination continue et handoff (décision propriétaire du 08/12/2026)

**Mise au point locale, pas de CI de débogage.**
- Développer et diagnostiquer en local. Deux bases possibles :
  - une base reconstruite (`docs/db/railway-live-schema.sql` + `node scripts/ci-db-bootstrap.js`) ;
  - le snapshot assaini du staging : issue propriétaire `[staging-op] lab-snapshot`, puis `scripts/lab/restore-snapshot.sh`.
- Il est interdit de créer ou de relancer un workflow pour tester ou déboguer.
- La CI officielle tourne une fois, sur le candidat consolidé. Required Verdict, la CI des PR et les migrations depuis zéro restent inchangés.
- Une preuve locale ne vaut **jamais** certification : §0.3 (staging exclusivement) reste entière.
- Les checkpoints et l'empreinte de base locale sont distincts du staging.
- Un snapshot n'est jamais restauré par-dessus une campagne active.

**Frontières externes.**
- Les mocks se placent uniquement à la couche transport ou aux points d'injection existants (`context.fetchImpl`).
- Ils servent des fixtures explicites et refusent par défaut tout appel inconnu.
- Il est interdit de mocker le moteur métier, les droits, PostgreSQL ou les oracles.
- Toute ouverture locale d'une garde dépend de l'empreinte d'une base non staging, jamais d'une simple variable d'environnement.

**Coordination continue.**
- Relire les nouveautés de l'issue de pilotage (#5427), les PR actives et `main` :
  - au début de chaque intervention ;
  - environ toutes les 5 minutes en session active, aux frontières d'étape ;
  - avant d'éditer un fichier réservé ;
  - avant tout commit ou merge.
- Réserver explicitement les fichiers, publier chaque résultat significatif (SHA, tests, preuves, limites), signaler les blocages et libérer les réservations en fin d'intervention.
- Ne jamais interrompre une transaction en cours ni lancer une CI pour se synchroniser.
- `STATUS.md` porte l'état consolidé, #5427 la coordination opérationnelle. Aucun polling n'est garanti hors session active.

**Handoff intégré.** Réutiliser les mécanismes existants : `agent:context --handoff` et la publication sur l'issue de pilotage. Aucun registre concurrent.
- **Quand :** chaque agent lit le dernier handoff à l'ouverture et à la reprise. Il l'actualise à chaque jalon, avant un transfert ou un changement de périmètre, et avant la fin de session.
- **Contenu minimal :**
  - chantier, responsable et destinataire ;
  - SHA de base et du candidat, branche/PR, worktree et modifications non publiées (sans secrets) ;
  - fichiers réservés et libérés, faits acquis ;
  - commandes de reproduction ;
  - tests et preuves, en distinguant local, CI et staging (empreinte DB et checkpoints si pertinent) ;
  - blocages, dépendances, prochain geste exact et actions interdites.
- **Réception :** le receveur accuse réception, vérifie les changements intervenus et reprend au dernier checkpoint vérifié.

**Convergence.**
- En cas de chevauchement, geler seulement le fichier concerné et comparer base, SHA, diff et preuves.
- Retenir un seul contrat canonique compatible avec les invariants et la maquette gelée. Désigner le responsable de la consolidation, rejouer localement les tests ciblés, puis publier la décision et le handoff.
- Ne jamais écraser le travail concurrent ni affaiblir une garde ou une assertion.
- L'arbitrage du propriétaire est réservé aux changements métier, aux risques financiers ou de sécurité et aux décisions irréversibles.

**Publication de PR.**
- Avant de créer ou d'éditer une PR, prévalider le corps avec `node scripts/pr-governance-check.js --title "<titre>" --body-file <fichier>`. Le corps doit contenir les sections `## Pourquoi / Why`, `## Quoi / What / Changes` et `## Tests / Vérification`.
- Au rouge :
  1. identifier le premier job/step et son message exact sur le SHA concerné ;
  2. classer l'échec : gouvernance, infra, test ou métier ;
  3. appliquer une correction minimale et une preuve ciblée.
- Si les logs sont inaccessibles, demander le premier message au pair sur #5427 sans inventer de cause.
- Relancer un job rejoue l'ancien ref de merge. Après une correction de `main`, mettre la branche à jour (`update-branch`).

## 7.1. Économie de tokens — contexte compilé obligatoire

**Règle propriétaire (09/12/2026) : tout agent (GPT/Work, Opus, Sonnet et sous-agents) travaille en mode ultra-éco, en tokens comme en contexte.**
- Lectures ciblées : grep, plages de lignes et fichiers précis ; jamais de fichier entier ni de dépôt parcouru sans besoin.
- Sorties courtes : tronquer avec head/tail et ne garder que les erreurs des logs (CI, Playwright, serveur) ; aucune sortie longue recopiée.
- Rien de relancé ni de relu sans nécessité : les preuves acquises sont capitalisées.
- Pas de narration intermédiaire. Les rapports sont brefs (un verdict et les écarts), et les mandats délégués rappellent cette règle.

**Règle propriétaire (09/12/2026) : les projections dérivées ne se résolvent jamais à la main.** Ces projections sont `docs/FEATURE_360.*`, `docs/BUSINESS_FEATURE_GRAPH.*`, `docs/SECURITY_360.*` et les autres fichiers régénérés par script. Main les régénère après les merges.
- En cas de conflit sur l'une d'elles, prendre la version de main puis la régénérer avec son script (`npm run business-graph:gen`, `npm run feature:360:gen`, `npm run security:360:save`).
- Les PR d'écrans qui touchent les mêmes fichiers d'enregistrement (menu, `playwright.config.js`, fiches de fonctionnalités, build v43) sont enchaînées ou regroupées, jamais menées en parallèle.

La doctrine détaillée est conservée dans `docs/doctrine/AGENT_TOKEN_ECONOMY.md`.
Le chemin normal est **de ne pas la relire**.

Après chargement de ce fichier racine, l'agent doit compiler son contexte ciblé :

```bash
# contexte minimal selon le type de changement : ui | authz | migration | service | route
npm run agent:context -- --pack authz --feature <feature>
npm run agent:context -- --pack service --files path/a.js,path/b.js
# portée avant de coder (fichier ou feature)
npm run arch:impact -- <fichier|feature>
# orientation si la feature est inconnue ; --expand uniquement si ambiguïté
npm run agent:context -- --brief --files path/a.js
# déléguer à un agent externe à budget limité : brief autonome (règles §8 + pack + impact + définition de fini)
npm run agent:context -- --handoff <type> --feature <feature> --task "<mission>"
```

Cette projection dérive les cartes Feature First, headers `@komerce-arch`,
`interventionIndex.mustCheck`, scope CI et ledger pertinent. Elle ne crée
aucune autorité. Budget du chemin normal : **≤ 2800 caractères (~700 tokens)** pour `--brief`. Le mode complet reste compatible à ≤ 6000 caractères (~1500 tokens), mais n'est plus le point d'entrée recommandé.

Règles :
- ne pas relire `AGENTS.md`, `CARTE_FIRST_INDEX`, une carte entière, le graphe entier ou le Ledger entier si `agent:context` a déjà fourni l'information nécessaire ;
- ouvrir ensuite uniquement le code ou la doctrine explicitement requis par le changement ;
- si le contexte compilé est insuffisant, élargir une source à la fois et justifier l'élargissement ;
- les gates restent `npm run pr:preflight` ; le compilateur réduit la lecture, jamais la preuve ;
- **économie de tours** (mesure 2026-10-03 : chaque réponse relit ~400 k tokens de contexte, le coût suit le nombre de tours) : regrouper les commandes indépendantes en un seul appel ; attendre la CI par une seule commande bloquante, jamais par sondages répétés ; un seul push par PR, après prévol rapide vert.


## 7.2. GPT Execution Economy — spécifique à GPT

Cette section concerne uniquement GPT. Elle est additive : elle ne remplace aucune règle précédente et ne réduit jamais les preuves, gates, ownerships, `mustCheck`, packs, impacts ou preflights requis.

**Mode par défaut : FAST.** Quand la demande et le périmètre sont clairs, GPT suit directement :

`pack → impact → sources nécessaires → modification → tests ciblés → prévol rapide → PR → CI intégrale`

Règles de comportement :
- **vérifier beaucoup, raconter peu** : ne pas reformuler en prose ce qu'une preuve machine établit déjà ;
- ne faire une update intermédiaire que si un risque nouveau, une divergence, une hypothèse invalidée, un choix humain réel ou un premier résultat utile change la trajectoire ;
- ne pas réexpliquer une décision déjà acquise sauf si un nouveau fait la remet en cause ou si l'utilisateur le demande ;
- travailler en **delta** une fois le contexte de feature établi : diff, nouveaux fichiers touchés, nouvelles erreurs et mouvement de `main`, sans reconstruire le contexte complet ;
- regrouper les lectures, recherches, tests et inspections indépendantes afin de réduire le nombre de tours ;
- après implémentation, conclure de façon compacte : **changé / preuve / risque restant / PR-merge-statut** ;
- lorsqu'une preuve plus forte couvre déjà un point, ne pas empiler des preuves équivalentes seulement pour enrichir l'explication ;
- une intervention est terminée dès que la demande est satisfaite et que la preuve adaptée au risque est obtenue : ne pas poursuivre l'analyse pour produire plus de commentaire.

### PR rouge et synchronisation de branche

- **PR rouge reproductible** : la CI ne devient jamais la boucle de développement. Identifier le premier gate rouge ; s'il n'est pas déclaré `CI_ONLY`, revenir au gate canonique / `npm run pr:preflight`, corriger la cause, puis ne repousser qu'après retour au vert du gate concerné et prévol rapide. Les pushes successifs « log CI → petit patch → repush » sont interdits sauf preuve réellement CI_ONLY.
- **PR behind** : ne jamais synchroniser en fan-out toutes les PR ouvertes à chaque avancée de `main`. Les PR internes éligibles à l'auto-merge sont resynchronisées **une par une**, la plus ancienne d'abord, par `pr-sweep-behind.yml`. `hold`, draft, fork, conflit ou verdict rouge excluent la PR du sweep. Toute mutation `update-branch` exige un token attribuable explicite (`PR_SYNC_TOKEN`, ou legacy `SCHEMA_REFRESH_PR_TOKEN`) ; **aucun fallback sur `github.token`** n'est autorisé. Sans ce token, le workflow s'abstient et l'agent traite la synchronisation explicitement.
- **REBASE_NO_IMPACT** : après une synchronisation automatique, la CI peut réutiliser le dernier `Required verdict` vert et skipper les jobs lourds uniquement si la preuve fail-closed établit simultanément : ancien HEAD vert ancêtre du nouveau, patch PR strictement identique, aucun fichier commun avec le delta de `main`, aucune intersection avec `arch:impact`, aucun fichier global à risque. Toute preuve absente ou ambiguë retombe sur la CI normale complète.

GPT ne passe en **REVIEW** que pour une décision d'architecture, d'autorité, de schéma, de doctrine ou de périmètre réellement ouverte. GPT ne passe en **FORENSIC** que pour un incident, une divergence difficile, un problème de sécurité, un historique complexe ou un comportement non reproductible.

Principe : **même rigueur interne, moins de surface conversationnelle. La gouvernance décide quoi vérifier ; les outils fournissent la preuve ; GPT n'ajoute de prose que lorsqu'elle change une décision.**


## 8. Règles techniques non négociables

- Statuts commande : `services/order-status-machine.js`.
- Paiements Stripe/cash/wallet/shared-cart : services propriétaires.
- Webhooks Stripe : body brut avant `express.json`.
- Wallet : créditer, débiter, contre-passer, jamais supprimer.
- Pricing : composantes DB, jamais de coefficient dur.
- Toute transition laisse une trace.
- Authentification Git/GitHub : fournie par l'environnement d'exécution (proxy ou credential helper). Ne jamais demander, chercher, lire, afficher, copier ni persister un token (prompt, `.env`, remote, logs, dépôt). **Ne jamais conclure que push/PR est indisponible avant le probe non-mutant défini au §7.** Un refus réel d'authentification après probe se signale, il ne se contourne pas.
- Complétion au contact : si tu touches un fichier **et** son test dans la même
  PR, tu dois amener la couverture de ce fichier au seuil cible (100 % par
  défaut) — pas de retouche partielle qui laisse le fichier aussi peu couvert
  qu'avant. Voir `docs/doctrine/QUALITY_PYRAMID_DOCTRINE.md`, Niveau 3.1.

## 9. Divergence

Si code, DB, cartes et docs divergent : ne pas corriger silencieusement. Noter la divergence, corriger dans la même PR ou demander une validation humaine explicite. Ne jamais créer une nouvelle dette par défaut.
