# V43 R1 — couverture du standard de raccordement

Référence immuable : HTML V43 R1 gelé. Une seule PR de convergence #5403. Le registre `scripts/v43-front/reference-coverage.json` est exhaustif et contrôlé par le builder contre le DOM canonique (déclaration des domaines) et le registre serveur. Il ne contient aucun droit d'accès.

## État réel
| Destination | Lot | Rendu | Lectures |
|---|---|---|---|
| pilot | B3 | pending | pending |
| commerce | B3 | pending | pending |
| action | B3 | pending | pending |
| ops | B3 | pending | pending |
| hub | B1 | extracted | connected |
| shipping | B3 | pending | pending |
| relay | B1.3 | hybrid | connected |
| sourcing | B4 | pending | pending |
| catalog | B4 | pending | pending |
| stock | B4 | pending | pending |
| orders | B4 | pending | pending |
| clients | B4 | pending | pending |
| communications | B5 | pending | pending |
| eco | B2 | hybrid | connected_with_gaps |
| cash | B2-bis | extracted (preuve : `finance/provenance.json`) | connected_with_gaps |
| markets | B5 | pending | pending |
| users | B5 | pending | pending |
| settings | B5 | pending | pending |
| providers | B5 | pending | pending |
| docs | B5 | pending | pending |

**Extrait** = moteur de rendu de référence repris automatiquement ; **hybride** = structure/CSS/composants repris mais corps partiellement recodé ; **pending** = écran non raccordé. « Extrait » ne vaut pas certification de tous les gestes. Les 355 lignes de la matrice métier restent l'autorité de couverture fonctionnelle.

## Standard obligatoire pour chaque destination
1. Extraction du rendu et des composants depuis la référence, transformations bornées et reproductibles ; conserver ordre, densité, tokens, navigation, textes et gestes validés. Adapter les sources de données, pas le design.
2. Adaptateur pur et contrat des champs serveur ; autorisations serveur, marché/période hérités du shell, absence explicitement non projetée. Aucun calcul métier ni seed de production.
3. Gestionnaires vers writers propriétaires, refus testés, relecture après succès ; pas de geste fictif.
4. Fonctions historiques inventoriées, conservation dans le poste propriétaire ou Autres actions, sans nouvelle navigation parasite.
5. Preuves de génération et tests ciblés au contact ; pixel final à données équivalentes. Ne pas considérer un test de capture vert comme un score acceptable.

## Ordre
Finir Finance puis éliminer les écarts de méthode dans ECO et Relais sans supprimer les acquis. B3, B4, B5 utilisent directement le générateur. Hub : conserver le moteur extrait, auditer les exceptions seulement. C couvre tous les gestes, D la certification Chromium sur staging et la bascule sur GO distinct. Aucune destination ni écran intérieur hors périmètre.

## État du dernier contrôle (Sonnet, 02/12, SHA 3ad8e06b5)
**Extrait** exige une preuve générée (`public/dashboards/v43/<dest>/provenance.json`, contrôlée par le builder) ; `tests/unit/v43-provenance.test.js` prouve : hash de chaque statement repris de la référence gelée, transformations bornées (1 occurrence exacte chacune), module servi = manifeste, rendu de chacun des 7 onglets par le corps extrait, aucun titre de corps recopié dans les vues. La garde temporaire « hybride » de `cash` est remplacée par cette preuve ; `relay` et `eco` restent hybrides.
Pixel Finance (fixtures issues du seed de la maquette, 1440x900, sans masque de contenu) : Synthèse 0,281 % ; Garde cash 10,252 % ; PSP 20,787 % ; Rapprochements 0,411 % ; Factures Hub 0,018 %. Résidus nommés dans `HANDOFF.md`. Aucun GO global.

Matrice des gestes : 422 attendus = 355 + 67 gestes ECO (lot B2-bis).
