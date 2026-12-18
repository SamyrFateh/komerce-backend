# KOMERCE V44 — HANDOVER INTÉGRAL À SONNET
**18 décembre 2026 — reprise P15, mode ULTRA-ÉCO — équipe Komerce**

## 0. Mandat immédiatement exécutable

Tu reprends l'orchestrateur de recette guidée **permanente, locale, interactive, rejouable et explicative** de Komerce V44. Le travail de GPT a abouti au parcours complet de la commande M06 (14/14 technique) et à la qualification native des postes responsables marché (78/78 en lecture seule). Ne recommence aucun de ces deux lots. La suite concerne deux parcours complémentaires : **P15-A, initialisation/configuration des centres de services et économie/prix ; P15-B, administration centrale et gestion opérationnelle complète d'un marché**. Ces parcours sont à transformer en guides permanents, puis à généraliser, consolider et promouvoir après revue des preuves.

**La méthode gagnante est le tir à blanc global avant l'exécution réelle :** dériver les contrats du code réellement installé, tester les formulaires natifs en mock, sonder Chromium local en lecture seule, contrôler les autorités, réserver les dossiers, simuler les calculs sans appliquer, réconcilier les intentions et les preuves, puis exécuter sans interruption jusqu'au dernier checkpoint. Les échecs sont traités à la source, pas en multipliant les versions de sélecteurs au hasard.

Contraintes de opérateur :
- Mode ultra-éco : un lot ciblé, maximum de réutilisation, pas de balayage général de la V44.
- Local exclusif, aucun staging/Railway, aucune transaction réelle externe.
- Travailler à partir de la V44 native (pas de maquette substituée aux écrans métiers).
- Une commande PowerShell à copier, **une seule ligne commençant par `cls;`**, idéalement un PS1 autonome placé dans `D:\Users\<profil-Windows>\Downloads`.
- Pas de ZIP requis pour lancer le prochain lot. L'éventuelle archive de handover est documentaire, pas un programme à lancer.
- Conserver les acquis, sauvegarder avant mutation et demander une seule collecte précise lorsqu'un contrat manque. Ne déclarer un PASS qu'après preuve de sa portée.

## 1. Environnement de référence

| Élément | Valeur |
|---|---|
| Runtime local (actif) | `D:\Komerce\Recette\komerce-runtime-main-efd5d4f29` |
| Projet de promotion distinct | `D:\Komerce\Promotion-V44` |
| Base Git du runtime | `efd5d4f298b4ef7593257208ce7e62ecbb631896` |
| HTTP | `http://127.0.0.1:3917` |
| PostgreSQL | `127.0.0.1:5433/komerce_m06_test` |
| Fingerprint PG | `f107c254bc3f57ba1c07e2eb` |
| Exécutable Node V24.15.0 | `D:\Komerce\Recette\runtime\node.exe` |
| Chromium | Chromium 1194 ; prendre le chemin exact dans `KOMERCE_RECIPE_CHROME` |
| Service Windows | Komerce-V44-Recette-Locale |
| Cache | `D:\Komerce\Recette\cache` |
| Launcher canonique | `scripts\recette\local\komerce.ps1` |
| CLI et orchestration | `recipe-cli.js`, `m06-complete-journey.js`, `recipe-journal.js`, `m06-stage-checkpoint.js`, `m06-stage-oracle.js` |

Contrôles préalables indispensables : `GET /health`, `GET /health/version`, SHA + fingerprint exacts, identité locale test, Stripe test, aucune identité Railway, PG local uniquement. Garde réseau local effectif, Chromium sans proxy ni background networking, service workers bloqués pour les sondes. Flags historiques : V44_FRONT=1, KOMERCE_LOCAL_V44=1, KOMERCE_LOCAL_V44_ONLY=1, KOMERCE_DISABLE_CRONS=1, KOMERCE_ORDER_REFERENCE_V2_ENABLED=1. Ne pas modifier ces flags ni le runtime actif arbitrairement.

Ne pas publier le coffre : `KOMERCE_RECIPE_MARKET_VAULT`, `KOMERCE_RECIPE_PG_PASSWORD`, `KOMERCE_RECIPE_RUNTIME`, `KOMERCE_RECIPE_CHROME`, `KOMERCE_RECIPE_CACHE` sont transmis par le lanceur local contrôlé ; ne jamais écrire les secrets dans les logs, captures, arguments rapportés ni fichiers de transfert. L'authentification locale des comptes E2E est la seule exception explicite aux POST bloqués d'un sondeur en lecture seule, sauf éventuelle simulation pure préalablement qualifiée et annoncée.

Attention : le runtime a des modifications locales légitimes par rapport au commit de base. Les warnings CRLF→LF de hub.js et r0.js sont informatifs, pas une raison de restaurer les fichiers. `LOCAL_RUNTIME_UNEXPECTED_DIFF` est une vraie garde : injecter un candidat temporaire en mémoire, avec empreintes et liste des deltas historiques reconnue, au lieu de neutraliser globalement le contrôle. Aucun `git reset --hard`, `git clean`, checkout destructif ou remplacement permanent de sources avant revue.

## 2. Bilan des acquis — ne pas rejouer

| Parcours | Preuve | État exact |
|---|---|---|
| M06 commande client → SAV | 14/14, sortie 0, journal permanent | TECHNIQUE LOCAL PASS |
| Responsable marché KM, CM, CG | P14bis, 8 mocks + 78 contrôles natifs | LECTURE SEULE PASS, pas preuve de toutes les mutations |
| P15-A centres de services | Sources reçues et analysées ; WIP | À FINIR |
| P15-B gestion des marchés | Sources reçues et analysées ; WIP | À FINIR |
| Généralisation orchestrateur | Méthode définie | Après P15 |
| Revue indépendante / confirmation finale | Réserves explicites | À FAIRE |

### 2.1 M06 : identité permanente

- Commande **KM-IT01-DLS9300** ; UUID `a2f3e38a-53ff-4222-880e-aaf606ac7f40`.
- Trois articles : KM-IT01-DLS9301 / 02 / 03 (références complètes KM-IT01-DLS9302 et KM-IT01-DLS9303), total 30 000 KMF.
- KomBox `KOM-BOX-007A7358267B2B2041`, UUID `084820f3-9d31-4697-a0cb-e70b692543f4`.
- Expédition **EXP-2026-0015**, UUID `752ec9ee-592e-4733-9c52-e5c6da23611d` ; rail maritime.
- Run ID `ca64c966-6254-4ea2-be5e-888fc1ba9191`.
- Journal `D:\Komerce\Recette\cache\m06-permanent-f107c254bc3f57ba1c07e2eb`.
- Rapport `D:\Komerce\Recette\cache\m06-permanent-run-ca64c966-6254-4ea2-be5e-888fc1ba9191\journey.json`.
- Verdict exact `LOCAL_M06_TECHNICAL_14_OF_14` ; next_stage=null ; full_chain_certified=false ; external_effects=false.
- Objet order.status dans le rapport de lancement = pending, ce n'est pas l'état final : oracle PG final a prouvé order/parcel collected. Ne pas « corriger » ce snapshot initial.

| # | Checkpoint acquis | Preuve métier observée |
|---:|---|---|
| 1 | BUYER | Achat de 3 articles, référence agrégée + unités |
| 2 | RELAY_CASH | Encaissement client au relais |
| 3 | HUB_PO | Commande fournisseur préparée |
| 4 | HUB_COMMITMENT | Engagement Hub |
| 5 | M06_MANUAL_PURCHASE | Achat manuel fournisseur synthétique |
| 6 | M06_PAYMENT_AUTHORIZATION | Autorisation fournisseur interne, sans paiement réel |
| 7 | M06_RECEIVING | 3 unités reçues Hub |
| 8 | M06_DIRECT_COMBOX | KomBox emballée, 3 scans distincts, preuves physiques |
| 9 | M06_SHIPMENT_HANDOVER | Ouverture, rattachement, dispatch, scan Hub, handed_over |
| 10 | M06_FORWARDER | Réception transitaire, tracking, chargement, départ, transit, arrived |
| 11 | M06_CUSTOMS | Création dossier, lien, montant, mainlevée, local_delivery |
| 12 | M06_RELAY_RECEIPT | Scan KomBox + 3 articles, HTTP 201, 3 disponibles |
| 13 | M06_CLIENT_PICKUP | Credential privé, open, 3 scans, confirm, commande/colis collected |
| 14 | M06_SAV_ORACLE | GET éligibilité 200, 3 retour possibles, vrai formulaire, zéro création SAV |

Les limites du verdict sont intentionnelles : un fournisseur manuel synthétique, pas de multi-vendeurs démontré ; gestes physiques simulés ; paiement fournisseur autorisé en interne seulement ; SAV éligibilité seulement ; pas certification staging. Les précédents acquis SAV writer sont d'autres preuves, ne pas les confondre avec M06.

### 2.2 Responsable marché P14bis

Rapport natif local : `D:\Komerce\Recette\cache\p14bis-market-readonly-oQT7Zu\report.json`.
Verdict `P14BIS_NATIVE_READONLY_PASS`, 78/78, failed=[], blocked=[], businessWrites=0, checkpointWrites=0, certified=false. Journal M06 et rapport intacts.

Pour **chacun** de KM, CM, CG, 26 contrôles : identité et périmètre PG/session (1), API KM/CM/CG (3), scope menu (1), 19 destinations (post, chain, exceptions, economy, commerce, finance, customs, orders, clients, communications, catalog, hub, relay, stock, markets, users, providers, settings, docs), menu mobile (1), isolation indépendante (1). 78 = 3 × 26.

Méthode : sélectionner des comptes E2E market_operator à appartenance ACTIVE via PG et coffre ; privilégier des comptes mono-marché distincts ; comparer scopes PG et `/api/market-delegation/session/capabilities` ; pour opérations.read, attendre 200 autorisé / 403 interdit sur GET opérations + supply trace ; menu natif depuis compose/mockMenu, boutons visibles et état aria-current, iframe ou lecteur exact, marché local explicite, géométrie informative, mobile 390×844, captures ; pas de POST métier. Le lecteur économie ouvrait déjà « Centres de coûts », « Activité », « Rentabilité ». Le composant de navigation est générique pour les trois marchés. Inutile de rescanner 78 vues.

8 mocks P14bis : KM/CM/CG menu+atelier+scope ; délégation restreinte ; garde lecture seule ; navigation unifiée ; bandeau supprimé attendu ; trois familles de lecteurs natifs. P14bis prouve les lectures et cloisonnements testés, **pas** les invitations, créations, activations, modifications de tarifs, paiements ni autres écritures.

### 2.3 Patrimoine antérieur à rapprocher (ne pas additionner mécaniquement)

Les éléments suivants sont des bilans historiques rapportés par opérateur / sessions précédentes, pas de nouvelles vérifications durant ce handover : G6 palier A 46/46, 311 tests PASS ; registre historique 59/149 et estimation 129/149 cellules traitées ou préparées, mais G6_MATRIX_149=SCOPE_REVIEW_REQUIRED. Ne pas décréter 149/149. PR historique #5815 et registre G6_TRIAGE_149.json / G6_PILOTAGE_46.md, mandat #5427, branches work/g6-e2e-locaux et gpt/g6-delta-familles-51. Revue indépendante par preuve unique et scope.
- SAV 29/29 annoncés sur éligibilité / création / writer + réception sous rollback à distinguer ; aucun mouvement financier réel.
- Finance et C04 acquis historiques (cash exceptions 10, isolation finance 1, qualification fournisseur 7, exact SKU 1), périmètre à rapprocher.
- UX V44 40/40 finitions, 34/34 lot ciblé, 39 vues principales ; acquis de navigation sans écriture.
- Branche de promotion historique gpt/v44-promotion-integrale-20261217, archive D:\Komerce\Exports\Patrimoine-V44-20261217 ; vérifier état Git réel avant la consolidation.

## 3. La méthode qui a fonctionné, reproductible

### A. Référentiel et tir à blanc en trois niveaux
1. Épingler SHA runtime, fingerprint DB, comptes et scope ; calculer SHA-256 des fichiers sources/candidats. Collecter SEULEMENT les routes, services, renderers, tests et contrats du delta. Extraire les contrôles du code réellement installé, pas de sélecteurs présumés ni vieux helpers staging.
2. Mock de rendu : injecter les vrais renderers dans un contexte Chromium fermé, alimenter un modèle fictif réaliste, cliquer chaque action, vérifier type de champ, sélecteur, nom, payload, état, scope, absence d'appel réel. Les tests de source/code et les mocks ne sont pas un test backend.
3. Sonde native locale sans écriture : chaque rôle dans un contexte neuf, navigation réelle, iframe réel, bouton unique visible, marché et dossier exacts, GET autorisés, PG read-only indépendant, captures et métriques. Les écrans d'états futurs non accessibles ne peuvent pas être prouvés par cette sonde ; les exercer en mock et demain sur clone synthétique.
4. Si calculateur de simulation a un POST non persistant vérifié en source, allowlist exacte URL/méthode/scope, baseline + scenario et persisted=false, snapshot des tables et contrôle final ; distinguer explicitement POST simulation / POST auth / écriture métier. Ne jamais autoriser globalement tous les POST. Certains anciens GET ont des effets (economic/executive, print) : les bloquer explicitement.
5. Scanner les empreintes des données métier pertinentes avant/après, préserver les journaux antérieurs ; ne pas compter les sessions d'auth comme écritures métier. Si une table attendue manque, noter le schéma effectivement présent, ne pas prétendre avoir testé. Aucune évaluation des droits d'écriture sur seul résultat GET.
6. Sur clone local dédié, avec nouvel UUID/run/fingerprint exact et fixtures identifiables, exécuter les gestes réels dans l'ordre, sous garde locale, avec oracle HTTP + API + PG. Créer un journal permanent séparé par parcours, ne jamais recycler celui de M06. Le clone n'est pas encore préparé/provisionné pour P15.
7. Terminer par revue des preuves, synthèse suffisante et conservation des artefacts ; aucun PASS de certification automatique.

### B. Machine d'état / journal : règle fondamentale de reprise

Une étape = intent append-only AVANT première mutation ; write-journal par geste ; capture et résultat HTTP ; readback PostgreSQL indépendant + API ; checkpoint READBACK vérifié ; étape suivante seulement après preuve. Le journal seq/previous/digest est chaîné, conserver toutes ses entrées. Le journal métier M06 ne doit être ni édité, ni régénéré, ni effacé. Un arrêt après HTTP 2xx mais avant capture/checkpoint n'est pas un échec métier automatique : reconcilier par PG + API et conserver l'intention. Relire le périmètre : même id/reference, actor, état et ressources. Si aucune écriture précédente, démontrer par marker absent et preuve PG actuelle, conserver/archiver le rapport de tentative et son SHA ; si écriture partielle, contrôler chaque fait et preuves précédentes puis reprendre au premier geste NON acquis. Jamais de double POST, de nouveau draft, de double scan ou de remplacement de commande pour contourner un timeout.

Structure à reprendre : recipe-journal.inspect(dir,context), assertLocalDbIdentity, computeDbFingerprint, safeFailure, holdFailure, m06-stage-checkpoint + oracle ; onStatus peut relire les preuves au moment RUNNING. Pour no-write, une tentative LOCAL_PREFLIGHT avant RUNNING a une structure différente : la traiter par une branche précise, prouvée, pas en assouplissant le garde de toutes les tentatives. Préserver les hashs de la tentative archivée avant d'écrire le nouveau progress.json, faute de quoi onStatus déclenche LOCAL_FORWARDER_NO_WRITE_PROGRESS_DRIFT.

### C. Formulaires V44 et leases : le vrai enseignement des P7–P13

- Le DOM V44 post métier n'est pas celui de l'ancien helper staging : les formulaires sont souvent des sections `[data-wform]`, PAS des balises form. `closest('form')` peut retourner null. `to_stage`, `event_type` et scope peuvent être cachés (hidden input), donc vérifier inputValue au lieu de selectOption sur un champ caché. Ne jamais forcer un bouton disabled ou cliquer dans un panneau caché.
- Utiliser la file réelle `[data-v44-journey-ref="EXP-..."]` plutôt que le sélecteur interne et le faux bouton « Ouvrir le dossier » cachés par la file native. Ne pas attendre « Manifestes & preuves » si la vue post ne le présente pas. Ouvrir le bon dossier, attendre le lecteur et l'action effective de l'étape.
- Les gestes shipping nécessitent réservation (task lease). Détecter le vrai bouton « Prendre en charge/Réserver », acquérir via UI, vérifier jeton `X-Hub-Task-Session` (sans le logguer), scope et expiration, refuser une réservation concurrente, observer `mine:true`, vérifier avant chaque geste, libérer sa propre réservation en finally. Ne jamais forcer un contrôle ni contourner les permissions de writer. L'ancienne erreur LOCAL_UI_DISABLED_carrier-accept venait de ce prérequis, pas du timeout.
- Shipping : `/api/admin/workspaces/shipping-customs/market/KM/international/{shipment_ref}/task-lease` (clé expédition), Hub packing ressource UUID ; réception relais scope expédition. Lire la route de réservation exacte pour chaque nouveau domaine ; ne pas réutiliser celle de shipping sans preuve.
- CARRIER_ACCEPTED → forwarder-received → tracking → CARRIER_LOADED → CARRIER_DEPARTED (conteneur maritime scellé) → in-transit → arrived. Contrats dans bridge/transport.js ; chaque geste comparé à PG.
- Douane : depuis l'entrée native Direction/Douane, section secondaire de création (date/CIF), lien exact, montant avant mainlevée, cible de transition fixe cachée ; réserver et libérer puis rôle Hub acheminement local. Ne pas supposer que le menu navigation « Domaines » existe.
- Retrait : prouver dossier exact OUVRABLE AVANT émission du credential à usage unique ; ne pas afficher, capturer ou enregistrer le secret ; scanner les 3 références, confirmer et relire session consommée. SAV oracle GET exclusivement, bloquer les writers.
- Injecter les candidats dans une copie temporaire compilée en mémoire de l'orchestrateur ou en fichier temporaire, pin original ET candidat, restauration en finally. Ne pas écrire sur un fichier runtime validé. Certaines deltas sont de vrais correctifs produit et devront être portées dans la branche de promotion séparément.

### D. Rétrospective qui explique les versions

P7 a ouvert et rattaché l'expédition puis timeout ; P7bis dispatch a réussi puis timeout « Manifestes & preuves » ; P7ter a attendu une KomBox cachée ; P7quater a réussi scan handover puis selectOption sur hidden ; P7quinquies a attendu un boxScan disparu car le scan était déjà acquis ; P7sexies LOCAL_RESUME_DRIFT signalait en fait le passage à 9/14 (forwarder intent). P8/P9/P10 ont révélé successivement garde runtime, contrat UI, preuve no-write, marché, bouton disabled et closest(form) nul. P11 lease native a débloqué toutes les actions transitaire → 10/14. P12 Douane a échoué sur un menu présumé. **P13 a changé la méthode : 13 mocks, 6 sondes réelles de lecture, puis un seul run réel qui passe 11/14, 12/14, 13/14, 14/14 jusqu'au SAV.** P14bis a appliqué cette méthode aux 3 marchés. Ne pas revenir à l'approche empirique geste par geste.

## 4. P15 : ce qui est préparé et ce qui reste

Le ZIP source reçu (620 237 octets selon Windows, SHA-256 28493a8e6b7f6fdf9e87efbd333f2b56d070e229b7dd2715d0c4e0211c1bb0d1) contient 142 fichiers, chemins repository conservés. Le répertoire p15src de la session GPT en était l'extraction. Il ne contient pas la totalité du runtime, ni un serveur exécutable. **Aucun P15 live, aucun tir à blanc P15 terminé, aucun P15 PASS n'a été émis**.

Travail en cours sauvegardé (annexe p15out) :
- Audit-P15.cjs : 9 contrôles envisagés (3 calculs purs + 6 contrats source), non exécutés à ce stade ; attend manifest.json.
- Prepare-P15.cjs : réutilise le lanceur P10 exact local en remplaçant son here-string JS par un probe et l'invocation resume M06 par audit-v44 all ; écrit un lanceur temporaire. À vérifier sur la vraie version P10.
- Komerce-P15.ps1 : contrôles M06 14/14 et SHA avant/après, exécute audit + prepare + lanceur provisoire, nettoyage finally. Ajouter garde/hash P14bis et stabiliser gestion d'erreur sur tous les chemins.
- **Manquent** : Probe-P15.cjs, manifest.json, test offline, mock native, sonde locale, rapport, PS1 autonome final. Le WIP n'est pas exécutable tel quel. Ne pas annoncer qu'il est prêt.

### P15-A — Centres de services, coefficient et prix

Doctrine établie par source : les centres de services (UI « Centres de coûts ») organisent références, familles, postes et coûts. Certains coûts influent réellement sur la composante variable du produit et donc sur le plancher. La structure fixe N3 doit être couverte par la contribution globale : ne pas injecter mécaniquement cette structure dans le prix unitaire. Le coefficient partiel achat + transport est une **observation**, pas un multiplicateur arbitraire à configurer ; source cockpit annonce 3 expéditions/lots clôturés admissibles sur 90 jours pour coefficient décisionnel. Si observations insuffisantes, rendre le manque visible, ne pas fabriquer de valeurs. Et ne pas assimiler coefficient partiel et prix imposé.

`services/pricing-output.js`, computePrices :
- variableComplete = variable_cost_estimated_kmf (N1/N2).
- minimumSafePrice = arrondiPsycho(variableComplete × (1 + safetyPct/100)), safetyPct par défaut 10 % dans ce helper.
- référence économique de contribution : V/(1−marge cible), ou V0/(1−taux frais liés au prix−marge) si applicable ; arrondi psychologique. Ce n'est pas une décision de vente.
- N3 structure_allocation_reference_kmf n'est pas injecté dans ce calcul, fixed_structure_in_price=false.
- Cas de test à réaliser : variable 10 000→12 000 KMF, N3 2 000→8 000 KMF à variable constante, marge cible 40→50 %, vérifier les invariants. Valeurs synthétiques, pas résultats observés en live.
- KMF dans les champs historiques du moteur, mais ne pas présumer la devise de CM/CG ni relabeller les valeurs ; lire la devise du marché et les taux du moteur, conserver unités et arrondis.

Sources prioritaires :
- docs/contract/ECONOMIC_WORKSPACE_CONTRIBUTION_V1.md ; PRICING_WORKSPACE_4F.md ; PRICING_MARKET_CORRIDOR_4X.md ; PRICING_CUTOVER_4J.md.
- docs/doctrine/DOCTRINE_PRICING_ANCRE_MARCHE_VIABILITE.md ; PRICING_FLOOR_FORECAST_SHADOW.md.
- routes/admin-pricing-workspace.js ; services/pricing-workspace.js, pricing-engine.js, pricing-cdr.js, pricing-output.js.
- services/economic-cost-{reference,budget,commitment,post-actual,center-read-model,write-authority}-service.js (le centre read-model est economic-cost-center-read-model.js, l'autorité economic-cost-write-authority.js ; vérifier nom exact dans ZIP).
- public/dashboards/canonical/js/pricing-economic-cockpit.js ; pricing-workspace-simulation.js ; pricing-workspace.js ; pricing-atelier-views.js ; pricing-decision-chain.js ; pricing-equilibrium-panel.js.
- Tests integration economic-cost-{center-api,center-reference,budget-revisions,commitments}-postgres.test.js ; tests/e2e/pricing-atelier-mock.spec.js, pricing-atelier-views.spec.js, v44-rm06-pricing.spec.js ; tests/e2e-api/market-delegation.pricing.e2e.test.js.

Ordre proposé pour guide permanent (chaque étape correspond à un geste + explication + contrôle UI/API/PG) :
1. Entrer Économie/Centres de coûts au bon scope GROUP ou MARKET. Lire l'existant ; ne jamais réinitialiser inutilement.
2. Initialiser références si réellement absentes ; créer/paramétrer centre, familles, ressources, responsable ; état actif et périmètre.
3. Créer poste, nature FIXED/variable, base d'allocation, source, devise, responsabilité ; vérifier contrat réel des champs, pas de valeurs imaginées.
4. Budget initial et révision, engagement, mouvement/règlement, coût réel ; audit des modifications et séparation des droits. Tester le clôture de période si rôle et état l'autorisent, sur fixture.
5. Lire Activité, coefficient et historique, qualité/cohorte, Rentabilité et couverture structure ; vérifier comportement quand aucune observation exploitable.
6. Simuler coûts variables réels (achat/transport/paiement), hypothèses et scénarios ; prix plancher, référence économique, contribution, point mort et couverture. Simulation persistée=false ; comparer tables avant/après.
7. Simulation de prix local, décision humaine, brouillon, activation et changement atomique : une écriture explicitement autorisée uniquement sur clone. Refuser marché non autorisé, prix non admissible, état illégal selon contrat. Vérifier ancien prix, nouveau, exposition, audit et aucun effet trans-marché.
8. Retour à l'état attendu dans clone / conservation preuves ; rejouabilité sur une nouvelle fixture, pas réexécution sur M06.

Contrats navigateur/api à établir puis épingler :
- GET /api/admin/workspaces/pricing/cost-centers (GROUP) et /market/{code}/cost-centers (MARKET), /market/{code} pour composantes, scope et simulation_products, /decision, /corridor ; vérifier autorité centrale réelle, pricing.read ou refus explicite.
- POST .../cost-centers/initialize, /references, /families/{familyId}/posts, /posts/{postId}/budget-revisions, /posts/{postId}/commitments, /commitments/{commitmentId}/movements, /posts/{postId}/actuals.
- POST /api/admin/workspaces/pricing/market/{code}/simulate-impact ; route pricing.simulate appelle workspace.simulateImpact, même moteur baseline/scenario et persisted=false. Lire schema body/response exact dans source avant tout call ; utiliser simulation_products réel ou fixture reconnue. Pas d'apply.
- POST .../products/{productRef}/local-price/price-preview, brouillon /local-price, activate, change-active, reset ; utiliser les capacités pricing.decide / pricing.activate / catalog.expose et l'état métier.

### P15-B — Administration et gestion de marché, toutes les tâches

Deux autorités distinctes à respecter : administration centrale gère le cycle et les délégations/limites ; market_operator agit seulement sur ses capacités de marché. Appliquer le **même guide paramétré KM/CM/CG**, avec différences locales (devise, géographie, relais, taxes, maturité, tarifs, statut) lues depuis le serveur. Ne pas inventer une seule configuration universelle, mais généraliser le poste commun. P14bis a déjà qualifié menus/scopes : compléter uniquement les tâches réelles et contrats manquants.

1. Centrale : inventaire marchés, autorité centrale, contrôle, création/provisionnement sur fixture, readiness et gaps (un vrai gap n'est pas un PASS fictif), affectation du lead, storefront, attestations de livraison, activation/suspension/reprise, tarifs de vente transport et exit-readiness ; audits.
2. Responsable marché : équipe (invitation test sans email externe, acceptation, capacités autorisées/retirées, retrait, annulation invitation), réseau relais (création/modification/suspension/réactivation, agents et rattachements), prestataires (mêmes états, périmètre propre).
3. Config locale, économie/prix (lien P15-A), catalogue/exposition/local offers/stock local, prêt à vendre, commandes et clients/demandes, communications, douane déléguée, contrôle cash/paiements, comptes de paiement, règlement, coûts/structure, performance et récupération de gestion. Pour chaque famille, inventorier opérations réelles, droits, contrat, UI et preuve attendue. Ne pas écrire l'ensemble en un aveugle « tout POST » ; qualifier explicitement modes lecture, simulation, writer test.
4. Droits négatifs : marché rival 403 pour endpoints protégés et writer contrôlé sur clone, aucune fuite de données, pas d'élévation de privilège, pas d'accès via URL directe, aucune mutation si refus. Tester rôle central et délégation restreinte avec comptes distincts.
5. Guide de gestion réutilisable : création fixture + étapes + attendus + validation ; pouvoir rejouer sur nouvel identifiant, relire chaque checkpoint, s'arrêter/progresser proprement.

Contrats repérés dans ZIP :
- routes/admin-market-control-plane.js : GET /api/admin/markets, /central-authority, /{code}/control-plane, /exit-readiness, /transport-sale-rates. Writers POST racine, /reprovision, /lifecycle, /delivery-attestations, révocation, /assignment/status, /assignment/replace-lead ; PUT /storefront et /transport-sale-rates/{rateKey}. Confirmer préfixe de montage runtime.
- routes/market-delegation-{team,network,provider,market-config,session,catalog,local-offer,cash-control,payment-accounts,settlement,client-case,client,customs,cost-statement,structure-event,performance,management-recovery}.js ; routes/market-local-stock.js.
- GET /api/market-delegation/session/capabilities ; GET /markets/{code}/team (team.read), /network/relais (network.read), /network/providers (vérifier les capacités exactes), /config (market_config.read), /catalog/exposure (catalog.read). Préfixe /api/market-delegation.
- Invitations POST .../team/invitations, acceptation /team/invitations/{token}/accept, PUT .../team/{membershipId}/capabilities, DELETE .../team/{membershipId}, DELETE invitation. Token privé, notifications externes bloquées.
- POST/PUT relais et providers + activate/suspend, agents/invite. Les routes et schémas sont la source de vérité.
- config/market-delegation-capabilities.js ; services/market-lifecycle-service.js, market-operator-provisioning.js, market-delegation-{read-authority,service,team,network,provider,...}.js.
- front canonical market-team.js, market-network.js, market-autonomy.js, market-access.js, market-readonly-views.js, market-catalog*.js, market-cash-control.js, market-settlement.js, market-client-case.js.
- tests/e2e-api/market-delegation.*.e2e.test.js et scripts/recette/rct1/steps-markets.js, steps-pricing.js ; scripts staging-market-*.js = contrats historiques à réutiliser, surtout NE PAS LES EXÉCUTER contre leur cible staging.

## 5. Implémentation P15 concrète pour Sonnet (priorité immédiate)

1. Dans l'archive de continuité, récupérer p15out/ (WIP) et le ZIP P15 sources. Créer manifest.json des sources réellement requises et candidats, vérifier SHA brut (normalisation LF seulement quand le contrat historique l'impose). Exécuter audit JS sur extraction offline ; si dépendances relatives manquantes, isoler explicitement le calcul pur avec le code exact, ne pas mocker le résultat. Corriger les tests/source et non le métier au hasard.
2. Reprendre p14bis/Probe-P14.cjs comme patron éprouvé : cli.status() target_confirmed, createRequire(root/package.json) pour pg et playwright ; PG default_transaction_read_only=on ; compte E2E mono-marché sélectionné via users, e2e_test_accounts, assignment_memberships ACTIVE, market_operating_assignments ACTIVE, markets. Auth visible via /login.html et formulaire natif #email #password #btn-submit, attente HTTP 200 /api/auth/login ; GET /api/auth/me + session/capabilities. Se servir du coffre, aucune donnée privée dans les rapports.
3. Ajouter sondes admin central (compte test connu admin@komerce.km si présent dans coffre, identité réelle à valider), économie GROUP/MARKET + projections détaillées nouvelles, équipe et réseau. Pas de doublon avec 78 contrôles. Vérifier allowlist GET/HEAD/OPTIONS, aucun redirect externe, bloquer les anciens GET writers déjà recensés. Contrôler réponses en fonction de droits réels et schema ; 403 attendu != réussite d'une capacité non testée.
4. Snapshot PG en lecture seule avant/après : découvrir via schéma réel les tables marchés, memberships, capabilities, centres/familles/ressources/postes/budgets/engagements/mouvements/événements, composantes prix, produits, brouillons prix, expositions, relais, prestataires, audits délégation et tarifs. Noms candidats à vérifier : markets, market_operating_assignments, assignment_memberships, membership_capabilities, economic_cost_centers, economic_cost_families, economic_cost_resources, economic_cost_posts, economic_cost_budget_revisions, economic_cost_commitments, economic_cost_commitment_movements, economic_structure_cost_events, cost_components, pricing_components, products, product_market_price_drafts, product_market_exposure, relais, market_delegation_audit, market_transport_sale_rates. Ne pas imprimer les rows ; hash stable et count par table pertinente, snapshot indépendamment réconcilié ; mentionner tables absentes. Une requête PG read-only ne suffit pas à prouver que le serveur n'a rien écrit : comparer états.
5. Mock renderer ciblé : contexte Chromium avec route fulfill locale synthétique uniquement, zéro requête réelle ; charger pricing-economic-cockpit.js depuis source locale et monter createV7CostCenters(document, model, actions), actions capturant uniquement payloads. Scope MARKET KM, modèle centre/famille/poste plausible, responsables, budget, engagements. Cliquer « Configurer les centres », « Initialiser les centres, familles et postes », « Ajouter un centre », « Configurer ce centre », famille/ressource, « Ajouter un poste », « Valider le budget », « Enregistrer l’engagement », « Enregistrer la charge » ; vérifier les noms exacts de champs et signatures callback dans le renderer. Réinitialiser fixture indépendamment si utile. Tester market-team et market-network via mount et requestImpl in-memory ; vérifier URLs/méthodes/payloads d'invitation, relais, prestataire à partir du code. Pour centrale, si renderer absent de ZIP, collecter uniquement le fichier requis au lieu d'inventer.
6. Option de simulation backend en lecture non persistante : utiliser vrai /simulate-impact, préflight du contrat, comparaison même produit/scope et hypothèse (coût variable ↑), contrôle projected metrics/subject + persisted=false, vérifier pas d'apply ni de mutation. Si produit, composante ou capacité manque, rapport NOT_PROVEN et ne pas créer de donnée dans DB permanente. Il reste à écrire ce probe : pas de PASS annoncé.
7. Ajouter dans le wrapper P15 la vérification du report P14bis (passed=total=78, verdict exact, failed/blocked vides, businessWrites=checkpointWrites=0) et son SHA avant/après, M06 journal+journey déjà prévu. Vérifier en finally même en cas d'erreur. Rapports P15 nouveaux dossiers, jamais dans run M06.
8. Conditionner le verdict P15_DRY_RUN_PASS à tous les contrôles du périmètre annoncé, aucune écriture et invariants intacts. Rapport par contrôle : mode SOURCE/MOCK/NATIVE_READONLY/SIMULATION_ONLY ; rôle, scope, attendu/observé, status, reason, preuve/digest, limites. Echec ciblé explicite. P15_DRY_RUN_PASS ne signifie pas writers qualifiés.
9. Produire PS1 autonome (sans ZIP d'installation) en encapsulant ressources JS/manifest via base64 dans temp aléatoire, écriture UTF8 maîtrisée, PS1 BOM/CRLF, vérifier pin + node --check, nettoyage en finally. Le wrapper P10 historique dans Downloads est le support de P13/P14bis ; vérifier son exact contenu avant héritage. Pour exécuter lorsque fichier réellement livré :
   `cls; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\Users\<profil-Windows>\Downloads\Komerce-P15-Initialisation-Economie-Marches.ps1"`
   **Nom proposé seulement** ; ce fichier final n'existe pas encore. Ne pas demander à opérateur de le lancer avant génération/validation.
10. Après retour de tir à blanc vert : construire clone isolé (nouvelle DB/fingerprint, runtime/port séparés, garde en conséquence) et préparer fixtures dédiées. Reprendre tous les writers nécessaires dans un lot réel guidé, sans toucher à la DB M06 ou données KM/CM/CG existantes. Confirmer l'autorité, preuve et invariants par geste ; nouveau journal permanent distinct.

## 6. Généralisation et confirmation : objectif final

La logique ne doit pas rester dans des dizaines de PS1 P7/P10/P13 provisoires. Après preuves P15, prévoir intégration propre dans l'orchestrateur permanent (un adaptateur canonique par étape et une recette déclarative par scénario). Cette intégration reste à réaliser ; les injections temporaires n'établissent pas que le launcher standard du runtime est déjà à jour.

Architecture suggérée (à adapter au code réel) :
- Registre scénarios / étapes / dépendances / profils / marchés / capability / mode, journal par run/fingerprint, état durable.
- Commandes guidées style plan / dry-run / start / resume / readback / report (les noms sont des propositions, pas des commandes déjà installées). Rejouer un nouveau scénario avec nouvelle fixture ; reprendre idempotemment une instance existante. Pas de reset global de DB.
- Une fiche pas à pas par geste affichée dans le guide : objectif métier, rôle et marché, où cliquer, données de démonstration, résultat visible, explication d'impact, condition de PASS et preuve. Donner à opérateur un parcours interactif avec pause/continuer/lecture de preuves selon besoin.
- Adaptateurs V44 natifs partagés, contrats stable data-* + scope, contrôle des leases et états, protections secrets, replay sûr ; pas de dépendance à des sélecteurs obsolètes V43 ou à un writer staging.
- Paramétrer KM/CM/CG, et nouveaux marchés avec profile explicite ; distinguer communs vs règles locales. P14bis sert de référence pour navigation multi-marché, M06 pour machine de progression, P15 pour configuration et écriture.
- Réunir correctifs produit (pas les contournements de test) et orchestrateur durable dans worktree promotion, comparer SHA, inventaire précis par fichier, tests unitaires/intégration delta, git diff --check, revue de migrations. Ne pas pousser en staging avant décision explicite et preuves requises.
- Bilan final à trois colonnes distinctes : technique locale acquise, non prouvé/réserve, certification/revue indépendante. Réconcilier 46/149 sans double compter (scénario ≠ obligation ≠ test ≠ vue). PAS de nouvelle exécution des parcours verts sauf exigence de non-régression ciblée justifiée.

## 7. Artefacts transmis et sauvegardes

Le bundle privé et les fichiers de ce répertoire sont un checkpoint de fichiers de la session GPT, pas une nouvelle livraison exécutable. Il contient P13 (candidats, audit, probe, préparation), P14bis (probe exact et manifest, PS1 autonome), le WIP P15 et le ZIP source P15 original ; anciens packs P13/P14 et script P12 pour l'historique si utiles. Les véritables logs, captures et journaux PG restent sur D: chez opérateur ; le handover reprend leur contenu communiqué dans la conversation, pas une copie indépendante vérifiée de D:. Aucun secret ni fichier .env ajouté volontairement. Contrôler et garder les SHA du manifeste d'archive. Les anciens helpers sont fournis pour la méthode, pas pour relancer des mutations.

Les éléments décisifs à ne jamais effacer sur D: :
- journal permanent M06 et répertoire complet du run (incluant departure, forwarder, customs, relay, pickup, sav et attempt-history),
- rapport P14bis et ses captures,
- D:\Users\<profil-Windows>\Downloads\Komerce-P13\Komerce-P13-Run-Generated.ps1 s'il existe encore (lanceur éphémère, non nécessaire si original nettoyé),
- lanceurs P10/P11/P13/P14bis, sources P15 ; sauvegardes runtime et promotion.
- Les hashes, preuves et contenu archivés sont plus importants que les noms des variantes.

## 8. Message de reprise à Sonnet

« Tu as le handover complet et le checkpoint de sources. Continue immédiatement P15 en ultra-éco. Ne rejoue ni M06 ni P14bis. Termine un seul tir à blanc couvrant les deux nouveaux parcours : centres de services/prix/coefficient et administration/gestion des marchés, avec source+mock des vrais formulaires, accès Chromium local en lecture seule, simulation économique non persistante si prouvée et snapshot PG. Garde strictement les empreintes locales et les contrats de délégation. Termine le PS1 normalisé, une ligne cls; de lancement en D:\Users\<profil-Windows>\Downloads, puis attends le résultat du tir à blanc avant les mutations sur fixture isolée. Ne déclare pas de certification prématurée. Ensuite généralise proprement dans le permanent et confirme les preuves. »
