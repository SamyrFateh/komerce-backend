# G6 — Rapprochement des preuves locales du palier A

Arrêté au 12 décembre 2026 sur la branche locale `work/g6-e2e-locaux`, tête de code `8ee81742d`. L’inventaire provient du registre G6 et de `CANONICAL_FIRST_V1`. Le palier A d’Opus correspond aux preuves de comportement sur API ou service réel et PostgreSQL. La catégorie canonique du registre comprend également des parcours complets.

| Statut | Scénarios / 46 | Obligations / 149 |
|---|---:|---:|
| PASS (test) validé par Opus | 3 | 3 |
| Partiel | 21 | 28 |
| À écrire ou à rapprocher | 22 | 118 |

Les trois PASS sont N07, N08 et N09 sur KM. Aucune cellule partagée n’est promue sur cette base. Sur les **77 obligations directes**, **46** restent à écrire ou à rapprocher, dont **5** d’intégration. Les 72 références partagées restent soumises à la validation de leurs sources. Le 24/149 historique Windows est exclu de ce décompte.

## Preuves rapprochées et compléments

| Cellules | Preuve exécutée | Statut et complément |
|---|---|---|
| N07-KM, N08-KM | Deux POST concurrents avec la même clé, rejeu, clé réutilisée avec payload différent refusée. Une commande et une seule ligne, stock inchangé, paiement en attente. | PASS (test) pour chaque cellule KM. Double clic V44 au palier interface. |
| N09-KM | Commande cash impayée, réception et geste de remise refusés, snapshot PG inchangé. | PASS (test) sur KM. Le parcours nominal M02 garde son obligation propre. |
| N39-N39F3-KM | Commande payée et reliée à un carton DISPATCHED, remise transitaire attestée, refus HTTP 422, étape inchangée et zéro remboursement, intention ou crédit wallet. | Partiel. F3 embarqué testé sur KM. Reste à compléter les branches F1/F2 et le rapprochement financier complet. |
| N10-KM | Stripe signé, rejeu exact, signature invalide, état PG stable. | Contrats des rails réellement applicables et oracles financiers par marché. |
| N11-KM | Trois routes refusées avant engagement, état PG stable. | Oracle financier complet sur la PO. |
| N12-KM | Engagement seul insuffisant, approbateur distinct, aucune exécution financière. | Oracle financier complet sur la PO. |
| N13-KM | Reliquat lié à sa ligne, zéro reçu, allocation ou autorisation de paiement. | Oracle Hub et financier complet sur fixture canonique. |
| N14-KM | Partiel, rejeu, complément, zéro et négatif refusés, excès en quarantaine sur PO historique. | Réception d’une PO regroupée et oracle Hub. |
| N15-KM | Manifeste vide bloqué et suites poids et destination vertes. | Fermeture canonique avec carton partiellement rempli, scans et oracle Hub. |
| N16-KM | Carton PACKED bloqué à la remise, lien immuable après remise. | Composition et autres mutations post-remise, oracle Hub. |
| N17-KM | Service, rôle interdit et marché étranger, état inchangé. | Routes HTTP et gestes de la matrice des droits. |
| N18-KM | Retenue bloque, mainlevée permet la réception transitaire avec un événement. | Départ en transit avec les prérequis réels de transport. |
| N19-KM | Perte totale, incident haut, zéro reçu ou remis. | Branche retard et mise en situation transport de la matrice. |
| N20-KM | Deux reçus sur trois expédiés, incident relié et preuve immuable. | Rapprochement avec les contrôles financiers applicables. |
| N21-KM, N22-KM | Statut et réception cloisonnés dans les deux sens, état PG stable. | Ouvrir et reprendre la session de retrait et compléter les lectures prévues. |
| N23-KM | Cinq échecs V2 persistés puis refus du code valide sous verrou. | Rapprocher les variantes d’expiration et les limites prévues au contrat. |
| N24-KM | Deux agents confirment simultanément, une remise et une unité en PG. | Référence article V2 et oracle financier. |
| N25-KM | Reprise unique, stock inchangé, aucun paiement ni compensation. | Gel et règles d’exposition du produit sur le circuit concerné. |
| N26-N26a-KM, N26-N26a-CM, N26-N26a-CG | Contrat isolé exécuté trois fois avant retrait : une ligne remboursée, reçu partiel, facture initiale inchangée et rejeu idempotent sur preuve PSP simulée. | Partiel. Schéma isolé KMF/XAF, configurations PSP réelles par marché et geste HTTP/V44 à rapprocher. |
| N32-KM, N32-CM, N32-CG | Preuve commune de la garde de confirmation physique : 403 hors marché et pour un profil en lecture, aucune écriture. Admin autorisé sur le même objet, un seul enregistrement. | Partiel. La garde compare des identifiants de marché sans branche KM/CM/CG. Les affectations et les autres gestes de la matrice doivent encore être vérifiés. |
| N26-N26b-KM, N26-N26b-CM, N26-N26b-CG | Wallet crédité une fois au payeur, devise KMF/XAF vérifiée, décision motivée. | Regrouper les preuves de reprise physique, de gel et les oracles financiers sur le cas. |
| N29-KM | 401/403 sur l’ouverture du retrait, PG inchangé. | Navigation de session V44 au palier interface. |
| N40-KM | Justificatif divergent refusé sans motif, écart motivé persisté, aucun paiement implicite. | Seuil C04, arbitrage et oracle économique. |

## Obligations directes sans nouveau rapprochement

- **Canoniques (18)** — M01-C01/C02/C03 KM, M03-C05 KM, M06-C04 KM, N03 suspension et route absente, N04, N05 absence de SKU et SOI incomplet, N27, N28, N30, N33, N34, N36, N38 et N39 F2, tous sur KM.
- **Différentielles (23)** — N01, N02, N06, N31, N35, N37 et N39 F1 sur KM/CM/CG, ainsi que N10 sur CM/CG.
- **Intégrations (5)** — M02 sur KM/CM/CG, M04-C03 CM et M05-C03 CG. À traiter dans le lot parcours complets.

Pour accélérer le palier A, rapprocher d’abord les suites existantes de checkout, annulation et remboursement pour N39 F1/F2. Traiter ensuite les compléments des preuves déjà exécutées. Le navigateur et les parcours complets restent rattachés aux exigences qui les demandent.

## Exécutions sources

| Lot local | Commits | Rapports Jest | Suites | Tests réussis |
|---|---|---|---:|---:|
| Relais, SAV, Stripe | `3a5395aef`, `0f21fd6ae` | `g6-api-local-0f21fd6ae.json` | 73 | 389 |
| Achats et réception Hub | `0d02d6423` | `g6-purchases-hub.json` | 9 | 82 |
| Transport et douane | `72593b550` | `g6-transport.json` | 6 | 36 |
| Cartons et réception relais | `69a94cbff` | `g6-box-relay.json` | 4 | 33 |
| Marchés et autorisations | `53c0c0990` | `g6-markets.json` | 5 | 47 |
| Checkout, annulation et remboursement | `200d9604b` | `g6-checkout-cancel.json` | 6 | 29 |

| N26a, contrat PSP isolé | `8ee81742d` | `g6-n26a-KM.json`, `g6-n26a-CM.json`, `g6-n26a-CG.json` | 3 | 3 |
| Annulation F3 payé/embarqué | `8ee81742d` | `g6-f3-paid.json` | 1 | 7 |

Les lignes du tableau des preuves sans mention PASS sont partielles. Les rapports sont des résultats de travail locaux et se recoupent entre lots. Le nombre de tests ne se cumule pas en obligations. Les références à la matrice sont reproductibles depuis `campaign-registry.expand()` et `campaign-qualification.plan()`.
