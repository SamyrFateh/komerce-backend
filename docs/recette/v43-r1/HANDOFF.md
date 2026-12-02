# HANDOFF V43-R1 (reprise à froid, 30 lignes max) — PR #5403, brouillon, aucune fusion/bascule
**WIP** `wip/sonnet-v43-industrialise` (depuis `wip/gpt-v43-finance-b2bis-4464e0e` 8456ed0e9). Les commits `wip(ci)` restent sur le WIP ; convergence = `feat/v43-r1-raccordement-integral` (cherry-pick des seuls commits produit, après GO d'Opus).
Référence gelée SHA-256 `0b4779220cc97be7…` (jamais modifiée). Build `node scripts/v43-front-build.js` (idempotent). Pixel : `PIXEL_V43=1 NODE_PATH=<wt>/node_modules:/home/claude/pxdeps/node_modules npx playwright test v43-finance`.
## Standard (méthode)
Corps de page = statements de la référence repris par nom (AST) + transformations BORNÉES (1 occurrence exacte chacune, build en échec sinon) + environnement `E` fourni par l'adaptateur serveur. Preuve : `provenance.json` (hash de chaque statement, transformations, hash du module) + `tests/unit/v43-provenance.test.js` (provenance, consommation des 7 onglets, exclusivité).
## Finance (cash) : extrait
Générateur `scripts/lib/v43-finance-reference.js` -> `finance/finance-reference.js`. En-tête, KPI, contexte, raccourcis, 7 corps (surcharges finales dans l'ordre) : de la référence. Fonctions hors maquette sous « Autres actions » (hors `#main`) : Journal & pièces, Détail de la garde / des rapprochements / de la refacturation. Gestes de la maquette inertes (lot C).
Pixel avant -> après (%, fixtures du seed de la maquette) : Synthèse 15,344->0,281 ; Garde 66,012->10,252 ; PSP 33,693->20,787 ; Rapprochements 36,59->0,411 ; Factures Hub 35,963->0,018.
Résidus nommés : Garde = titre « AJ01 · Comores », note de scénario, Attribution « Non projeté » (aucun champ serveur par commande) ; PSP = 3 colonnes ajoutées (montants, date), barre mois/totaux/pagination sous la table, statuts littéraux ; KPI = fraîcheur « (mock) » retirée ; raccourci « Suivi administratif des achats » absent (destination `purchase` hors des 20 du serveur ; référence rendue sans ce droit) ; demandes de remboursement « Non projeté » (aucun lecteur).
## Reste (voir COUVERTURE_STANDARD_V43.md)
ECO, Relais (étapes 2-3), matrice 355 gestes (étape 4), puis B3/B4/B5 après GO Opus. C : writers/scanners ; D : recette staging.
