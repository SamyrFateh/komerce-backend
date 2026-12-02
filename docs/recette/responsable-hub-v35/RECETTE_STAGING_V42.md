# Recette Chromium staging V42 — #5371 @ 12681973736

Date : 2026-11-30. Staging : /health/version renvoie bien 12681973736478d92a3c2917fd2790c7f1a8ae7b (lecture publique, aucune écriture).
Aucune capture : 0 sur 15 autorisées (voir blocage).

## Blocage (cause unique pour tous les points d'écran)
- L'environnement de cet agent ne contient AUCUNE identité staging : ni E-mail/mot de passe des acteurs (préfixes lus par `login()` de `g6-hub-commitment-chromium.js`), ni `G6_CANONICAL_*`, ni `E2E_EXPECTED_DEPLOY_SHA`, ni accès PostgreSQL de lecture (les scripts g6 lisent l'état par `db.js`).
- Je n'ai pas extrait ces secrets des variables Railway : hors mandat de la consigne (« aucun secret », « réutilise leur mode d'authentification »).
- Conséquence : aucun geste d'écran n'a pu être joué. Rien n'a été créé ni modifié sur staging. Aucune sonde API substituée.

## Verdicts
| Point | Verdict | Détail |
|---|---|---|
| 1. 2 PO compatibles dans une KOMBOX ouverte, et 1 PO sur 2 KOMBOX (PO→KOMBOX et KOMBOX→PO) | NOT_PROVEN | Pas d'accès staging authentifié. PO, articles, KOMBOX : aucun utilisé. Le constat du propriétaire est cohérent avec la fixture : ART-0003/KM-PO-0090 et ART-0006/KM-PO-0091 sont des données de la maquette et de `hub-v42-multi-po-kombox-postgres.test.js` (schéma isolé CI), pas des données staging. La règle à prouver reste la forme, sur PO réelles reçues. |
| 2. Libellés des cartes Kanban vs maquette V42 | FAIL (écart de forme, par lecture de code, sans capture) | Voir ci-dessous. |
| Retrait d'article (KOMBOX ouverte / refus fermée) | NOT_PROVEN | Couvert seulement par le test PG `hub-box-article-removal-postgres` en CI (verte), pas par un geste d'écran staging. |
| Refus rail 409 HUB_BOX_RAIL_MISMATCH | NOT_PROVEN | Idem (garde en tests CI). |
| Anomalie fournisseur depuis le dossier PO | NOT_PROVEN | Idem. |
| Arrivage groupé / échec partiel | NOT_PROVEN | Idem. |
| En-tête six étapes + dossier deux volets (Hub, Direction, Achats, Transitaire, Relais) | NOT_PROVEN | e2e `hub-global-board.spec.js` vert en CI couvre Hub seulement ; comparaison visuelle à la maquette non faite. |
| Non-régression M03/M04/M06, N15, N16, V35-REF | NOT_PROVEN (non rejoués) | Scripts identifiés : `g6-m03-import-distribute-chromium.js`, `g6-m06-direct-combox-chromium.js` (+ `g6-hub-kombox-direct-chromium.js`, remplissage/fermeture), `g6-canonical-relay-receipt-chromium.js` (réception relais), `g6-negative-n15-n16-chromium.js`, `g6-v35-ref-pickup-chromium.js`. Les e2e g6-hub verts en CI ne remplacent pas un rejeu staging sur ce SHA. |

## Point 2 — écart libellés/pastille (maquette d9d54947, `komerce-hub-kanban-unique-v42.html`)
- Réel : `hub-workstation.js:834-835` : `poHealth` = `issue` si anomalie/exception/étape inconnue, sinon `unknown` ; `healthLabel` = « Souci à traiter » ou « Délai non qualifié ». Ligne 1037 : une pastille `kmc-hub-po-health` est posée sur CHAQUE carte (aria-label et title = libellé). Ligne 1123 : en cas de souci, le texte « Souci à traiter » est affiché en clair dans le dossier.
- Maquette : lignes 693-707 (`v32Reasons`, `v32Tone`, surcharge de `board`). La carte normale n'a aucune pastille (`.dot,.v14warn` supprimés, classe `v33-normal`). Seule une carte avec point d'attention prend un ton `v32-amber` ou `v32-red` (couleur seule) et un aria-label « … · dossier avec point d'attention ». Le détail apparaît dans la bannière « Point d'attention » du dossier, avec des motifs concrets (« Arrivage en retard · n article(s) attendu(s) · date », « Refus fournisseur. », « Réponse API à rapprocher. », motif d'exception…). Les chaînes « Délai non qualifié » et « Souci à traiter » n'existent pas dans la maquette (0 occurrence).
- Écart : (a) la carte réelle montre un état « Délai non qualifié » sur les cartes saines, que la maquette laisse sobres et sans marqueur ; (b) le libellé générique « Souci à traiter » remplace les motifs précis de la maquette (ton amber/rouge sur deux niveaux, la réelle n'a que issue/unknown) ; (c) le libellé est un jargon d'état interne, exposé en title/aria sur toutes les cartes. Écart de conformité et d'ergonomie : à corriger (carte sobre, sans pastille hors souci, couleur seule, motif dans le volet dossier). Rien corrigé ici. Capture : non faite (blocage).

## Pour débloquer
Fournir à l'agent les variables d'identité staging (acteurs Hub, Direction, Achats, Transitaire, Relais) et la lecture DB habituelle des scripts g6, ou lancer les scripts g6 depuis le poste du propriétaire. Aucune PO n'a été inspectée : l'existence de 2 PO réceptionnées compatibles reste à vérifier avec ces accès.


## Reprise GPT — mandat 7292838166 (30/11/2026)

Source : [mandat Opus du 30/11 à 22h45](https://github.com/SamyrFateh/komerce-backend/pull/5371#issuecomment-7292838166).
GitHub confirme indépendamment la tête `12681973736478d92a3c2917fd2790c7f1a8ae7b`, PR ouverte, draft, non fusionnée. L'identité du staging reste celle attestée par Opus, non revérifiée par GPT. Aucun redéploiement, aucune fusion, aucun workflow staging-op, aucune écriture SQL, aucune sonde API métier.

Rectificatif : aucun navigateur exécutable ni session authentifiée n'a été utilisé par GPT dans cette conversation ; le message d'erreur Chromium précédemment indiqué n'est pas étayé par une trace d'exécution et est retiré. Aucun geste métier exécuté. Le blocage est un manque de moyen de recette, pas un défaut applicatif. La recette manuelle ne nécessite pas de lecture DB : uniquement une session navigateur autorisée, des identités de simulation et des données créées/consultées par écran. Ne pas fournir de secrets dans ce rapport ou dans les captures.

### Matrice exhaustive du mandat (verdicts de reprise)

| Point | Attendu à vérifier par écran | Verdict | Capture |
|---|---|---|---|
| 1a | Scanner KOMBOX ouverte puis articles de deux PO KM compatibles (même relais/rail) | NOT_PROVEN | Absente |
| 1b | Lecture PO A → KOMBOX et KOMBOX → PO A + B | NOT_PROVEN | Absente |
| 2 | Autre article de PO A dans KOMBOX 2 ; dossier PO A affiche les deux | NOT_PROVEN | Absente |
| 3a (C9) | Retirer article de KOMBOX ouverte et le replacer dans l'autre | NOT_PROVEN | Absente |
| 3b (C9) | Refus de retrait d'une KOMBOX fermée | NOT_PROVEN | Absente |
| 3c (C9) | Refus de retrait d'une KOMBOX expédiée | NOT_PROVEN | Absente |
| 4 (C8) | Article aérien dans KOMBOX maritime : refus et message lisible | NOT_PROVEN | Absente |
| 5a (C3) | Anomalie crée un incident sans diminution/annulation des quantités | NOT_PROVEN | Absente |
| 5b (C3) | Case notification visible sur PO G6 et absente sur PO non G6 | NOT_PROVEN | Absente |
| 6a (C7) | Arrivage groupé : PO suivante | NOT_PROVEN | Absente |
| 6b (C7) | Échec partiel visible | NOT_PROVEN | Absente |
| 7a | En-tête six étapes : Hub | NOT_PROVEN | Absente |
| 7b | En-tête six étapes : Direction Hub | NOT_PROVEN | Absente |
| 7c | En-tête six étapes : Achats | NOT_PROVEN | Absente |
| 7d | En-tête six étapes : Transitaire | NOT_PROVEN | Absente |
| 7e | En-tête six étapes : Relais | NOT_PROVEN | Absente |
| 7f | Dossier PO deux volets, ergonomie vs V42 | NOT_PROVEN | Absente |
| 7g | Colonnes Achats / Réception Hub / COMBOX / Expédition / Réception Relais | NOT_PROVEN | Absente |
| 8a (V35) | Fermeture KOMBOX refusée à poids nul | NOT_PROVEN | Absente |
| 8b (V35) | Fermeture KOMBOX acceptée à poids positif | NOT_PROVEN | Absente |
| 8c (V35) | Réception relais par scan KOMBOX | NOT_PROVEN | Absente |
| 8d (V35) | Session retrait client par scan article | NOT_PROVEN | Absente |
| F1 | Cartes saines sans pastille, couleur seule si attention, motif concret dans dossier | FAIL (écart statique déjà établi par Opus ; non observé à l'écran par GPT) | Absente |

Bilan : 0 PASS écran, 22 NOT_PROVEN, 1 FAIL de forme statique préexistant, 0 capture de preuve. **NO GO recette / certification non acquise** ; aucun nouveau défaut applicatif déduit du blocage navigateur. Reprise requise depuis un Chromium autorisé et authentifié sur le staging, sans utiliser les workflows interdits. Ne pas assimiler CI verte à preuve de geste. Aucun changement de données staging.

### Vérification complémentaire via API GitHub

La voie habituelle GitHub Actions / issues `[staging-op]` a été identifiée. Lecture des workflows au SHA candidat :
- `hub-v1-clicks-staging.yml` : checkout forcé de main, garde de déploiement, et chemin issue avec préparation HTTP/SQL incompatible avec la consigne gestes uniquement.
- `staging-canonical-chromium-audit.yml` : même en workflow_dispatch sur une branche, le SHA attendu est explicitement `origin/main` ; navigation en lecture seule.
- `hub-v1-chromium-encrypted-recording.yml` : SHA attendu origin/main, lecture seule.
- `staging-g6-cleanup-recette.yml` : checkout main, garde G6_DYNAMIC_STAGING_SHA_DRIFT.
- Run [46484713739](https://github.com/SamyrFateh/komerce-backend/actions/runs/46484713739) vert au SHA exact : Chromium synthétique et PG isolé, non preuve staging.

Aucun de ces workflows n'a été lancé. Le connecteur GitHub disponible ne propose pas workflow_dispatch. Pour une recette via Actions sans merger ni redéployer, il faut un point d'entrée de recette autorisé, capable de pinner explicitement le SHA candidat (checkout et SHA déployé strictement égaux, garde conservée), limité aux gestes écran de simulation et aux captures. Les verdicts précédents restent inchangés.


## Réalignement Hub–Relais V42 — 01/12/2026, 21 h 36 Paris

Mandat propriétaire #5239 : **la maquette complète est la spécification de conformité, pas une inspiration**. Réaligner staging ET matrice sur elle, jamais les attendus sur les écarts du staging. Cette section actualise la cible de recette ; l'historique et ses preuves ci-dessus restent conservés.

- Mock immuable : `komerce-hub-kanban-unique-v42.html`, blob `af5814127006ee0bac0a12788836c7af689771a7`.
- Railway staging : déploiement SUCCESS `f75434db-a455-4551-b192-119cee6e7e1a`, main `178687b4e1c057de3e68cf7dde38f8cccc8456e3`, terminé 19:55:45 UTC. `/health/version` et identité PG à vérifier au début du run effectif.
- Références : [cartographie V42](https://github.com/SamyrFateh/komerce-backend/blob/main/docs/recette/responsable-hub-v35/CARTOGRAPHIE_DELTA_V42.md), [C1–C9](https://github.com/SamyrFateh/komerce-backend/pull/5371#issuecomment-7286034473), [mandat de recette](https://github.com/SamyrFateh/komerce-backend/pull/5371#issuecomment-7292838166), [D1–D3](https://github.com/SamyrFateh/komerce-backend/issues/5239#issuecomment-7265031297), [impact G6](https://github.com/SamyrFateh/komerce-backend/issues/5239#issuecomment-7272654243).
- Déploiements historiques : #5388 régularisation, #5390 remplacement, #5392 disposition Achats, #5394 variante Direction, #5393 ECO. Aucun de ces merges n'est une preuve de conformité visuelle. Ancien FAIL cartes à revérifier sur le nouveau SHA, pas de transfert automatique du verdict.
- **NP = NOT_PROVEN sur la cible actuelle**. Pour chaque ligne : rôle, identifiants de simulation, SHA servi, geste, capture app/mock, oracle applicable et résultat indépendant. Si écart : classifier forme/projection/règle et corriger le runtime existant ; aucun changement d'attendu pour obtenir un vert. Les tests de CI restent séparés de la recette staging.

| ID | Poste | Attendu à vérifier dans Chromium desktop | Verdict staging |
|---|---|---|---|
| V42-01 | Direction / Hub | Tableau unique six colonnes, en-tête canonique et cartes sobres ; motifs dans le dossier, pas de badges redondants | NP |
| V42-02 | Tous postes | Onglets dossiers fixes, fermeture et retour au contexte ; consultation sans démontage du poste actif | NP |
| V42-03 | Direction | Commandes clients : dossier et rattachement exact aux PO ; quantités et état issus des faits | NP |
| V42-04 | Direction / Achats | Ouverture depuis Kanban ET Direction : contexte, commandes et preuves à gauche, actions à droite, dimensions et ordre conformes V42 | NP |
| V42-05 | Direction | Engagement B4 : référence obligatoire, document facultatif, seuils et autorité serveur | NP |
| V42-06 | Direction | Lancer achat automatique ; retour tableau, carte mise à jour et toujours visible | NP |
| V42-07 | Direction | Achat manuel à distance et sur place, soumission et attestation d'envoi distinctes ; jamais d'envoi déduit | NP |
| V42-08 | Direction | Confirmation fournisseur sans ressaisie des quantités ; saisies conditionnelles selon garde canonique | NP |
| V42-09 | Direction / Finance | Autorisation de règlement, preuve du débit et paiement différé distincts du flux physique ; refus sans habilitation | NP |
| V42-10 | Direction | Signalement anomalie ciblée ligne/article, incident canonique sans réduction ni annulation automatique ; notification simulée G6 seulement | NP |
| V42-11 | Direction | Exceptions : motifs précis, traitement et régularisation avec référence, historique fournisseur, remplacement selon dernier arbitrage | NP |
| V42-12 | Direction | Réouverture corrective selon arbitrage #5239 : motif, autorité de supervision, refus agent et conséquences irréversibles, conservation des preuves | NP |
| V42-13 | Agent Hub | Réception PO nominale : quantités attendues, cases conforme/défaut/retour/reliquat, écarts par ligne et totaux réactifs | NP |
| V42-14 | Agent Hub | Réception partielle : résultat persistant et écarts lisibles, sans simuler un reçu | NP |
| V42-15 | Agent Hub | Arrivage groupé : sélectionner PO, enchaîner PO suivante ; afficher échec partiel sans écraser succès | NP |
| V42-16 | Agent Hub | Contrôle, étiquetage article unitaire, QR, impression/réimpression et traçabilité sans assimilation à un placement | NP |
| V42-17 | Direction / Agent | Bilan et récapitulatif PO : articles, commandes, destinations, quantités, historique et preuves physiques sans fausse clôture | NP |
| V42-18 | Agent Hub | Atelier multi-KOMBOX : filtres marché/relais/rail, sélection et création KOMBOX, QR dès création, autofocus et poste libérable | NP |
| V42-19 | Agent Hub | Scanner KOMBOX ouverte puis articles reçus disponibles de deux PO compatibles ; lecture PO A → KOMBOX et KOMBOX → PO A+B | NP |
| V42-20 | Agent Hub | Répartir une PO dans deux KOMBOX ; retrouver les deux dans dossier et manifeste | NP |
| V42-21 | Agent Hub | Retirer article par scan dans KOMBOX ouverte, replacer ailleurs ; refus sur KOMBOX fermée et expédiée | NP |
| V42-22 | Agent Hub | Refuser article d'un autre marché/relais/rail, notamment aérien vers maritime ; garde serveur et message lisible | NP |
| V42-23 | Agent Hub | Fermer KOMBOX : refuse vide/poids nul, accepte poids positif ; manifeste, étiquette et preuve ; secours manuel justifié | NP |
| V42-24 | Agent Hub | Constitution du départ : sélectionner KOMBOX fermées, rail maritime/aérien, poids et manifeste ; sortie et rattachement distincts | NP |
| V42-25 | Agent Hub / Transitaire | Passage de main, départ différé par KOMBOX, refus d'une expédition vide, statut reflète les attestations réelles | NP |
| V42-26 | Transitaire | Interface partenaire étroite avec en-tête V42 même à vide, uniquement expéditions confiées ; refus scan hors périmètre | NP |
| V42-27 | Transitaire | Scanner KOMBOX, attestations de prise en charge / chargement / arrivée selon faits et garde ; progression de chaque KOMBOX | NP |
| V42-28 | Relais | Réception et tri : scan KOMBOX puis contrôle des articles, manifeste, quantités attendues/reçues/écarts, lettre de tri et FIFO | NP |
| V42-29 | Relais | Réception additive : article réparti sur deux KOMBOX, arrivées décalées, écarts explicites ; aucun zéro implicite | NP |
| V42-30 | Relais | Vue commandes alimentées et reliquats consultables, repère client stable malgré arrivée tardive ; aucun paiement au retrait | NP |
| V42-31 | Relais | Remise client : QR/code ouvre session client × relais, scan articles, confirmation globale, refus hors scope et vieux QR | NP |
| V42-32 | Relais / Client | Retrait partiel puis suite (2 puis 3) : historique et repère conservés, Mes retraits et attente explicite | NP |
| V42-33 | Tous postes | En-tête six étapes : statut et compteurs issus des preuves, pas de progression fictive ; comparaison à V42 dans états vide/actif/terminé | NP |
| V42-34 | Direction | Gestion : accès et navigation conformes aux quatre rubriques V42 ; activité Hub et refacturation via ECO unique (raccordement seulement) | NP |
| V42-35 | Tous postes | Permissions et périmètre marché/relais/partenaire : positifs et négatifs, pas de nouveau droit implicite | NP |
| V42-36 | Tous postes | Comparaison visuelle 1440×900 : occupation espace, proportions, boutons, zones de saisie, couleur, densité, scan et transitions ; aucune variante ajoutée sans arbitrage | NP |

### Raccordement à la campagne G6

Rejeu ciblé après fidélité V42 : M01 à M06, N09, N15, N16, N19, N20, N23, N24, N36 et V35-REF (mandat #5239). N27 non impacté selon arbitrage ; conserver sa preuve et les autres preuves antérieures, avec provenance, sans les requalifier en PASS sur un SHA non exécuté. Vérifier les séquences du registre `scripts/recette/canonical/stage-registry.js` et les scripts Chromium réellement utilisés ; corriger les gestes/sélecteurs obsolètes, jamais les oracles ou négatifs pour masquer un défaut. Campagne 46 complète distincte après convergence. Aucun reset, aucun PSP réel, aucun fournisseur réel. Un seul run staging à la fois, aucun merge pendant le run. Gardes propriétaire, SHA et PG intactes. Pas de nouveau prévol général pour une simple mise à jour documentaire.

**État de cette reprise :** matrice de contrôle étendue (36 lignes), déploiement Railway identifié, zéro geste staging authentifié, zéro capture nouvelle, zéro PASS staging attribué. Ce document est une base de réalignement, pas une certification ni une affirmation que tous les écrans sont déjà correctement raccordés. Aucun changement de code produit, de maquette, de DB ou de déploiement dans cette reprise. Le périmètre ECO #5280 reste séparé.


### Consolidation technique — 02/12/2026 — PR #5398

La [PR unique Hub–Relais V42](https://github.com/SamyrFateh/komerce-backend/pull/5398) est encore en brouillon au SHA `437e68d94974f792dd0e308a5b425a3ef827a264`. Les preuves ci-dessous ne sont pas des preuves staging ; les 36 verdicts NP restent inchangés.

| Cellules concernées | Preuve technique disponible | Limite |
|---|---|---|
| V42-18 à 24 | [Atelier, contrôle fermeture, départ](https://github.com/SamyrFateh/komerce-backend/actions/runs/46768432896), [poids physiques](https://github.com/SamyrFateh/komerce-backend/actions/runs/46769978965) | QR individuels limités au placement actif dans la tête 437e68d ; Chromium final non conclu |
| V42-26 à 27 | [Manifeste Transitaire et poids](https://github.com/SamyrFateh/komerce-backend/actions/runs/46825404037) | Départs et attestations physiques à prouver indépendamment sur staging |
| V42-28 à 29 | [Compteurs par KOMBOX physique](https://github.com/SamyrFateh/komerce-backend/actions/runs/46828538294), [KOMBOX active](https://github.com/SamyrFateh/komerce-backend/actions/runs/46828904501) | API simulée ; pas de preuve de tri ou réception additive en DB staging |
| V42-31 à 32 | [Séquence de retrait et remise partielle](https://github.com/SamyrFateh/komerce-backend/actions/runs/46829257295) | API simulée ; pas de preuve de retrait 2 puis 3 sur staging |
| V42-28 / G6 réception, N19, N20 | [Recettes alignées et exception de perte totale](https://github.com/SamyrFateh/komerce-backend/actions/runs/46830973188) : 172 tests unitaires et 91 Chromium verts, prévol rapide vert | Recettes nominales sur une KOMBOX ; scénario multi-KOMBOX distinct indispensable |
| V42-16, 18, 19, 21 | [Tête 437e68d, QR par placement](https://github.com/SamyrFateh/komerce-backend/actions/runs/46831680389) : syntaxe, architecture et unitaires verts au moment de ce relevé | Chromium et prévol encore en cours ; aucun PASS de scan caméra physique |

Avant fusion : attendre les verdicts de la tête, traiter les échecs réels, retirer le workflow temporaire, obtenir le verdict officiel applicable à la tête définitive. Après fusion : vérifier main et SHA Railway, pinner la cible staging et effectuer les gestes réels selon la matrice, sans réduire les attendus. Les cellules V42-01 à 17, 30, 33 à 36 restent à comparer intégralement ; aucune équivalence visuelle à la maquette ne peut être déduite des tests ci-dessus. ECO hors périmètre.

