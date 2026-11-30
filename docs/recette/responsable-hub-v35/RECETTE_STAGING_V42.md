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
