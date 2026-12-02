# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## État : lot A GO ; B1 Hub GO ; B1.3/B1.3-bis Relais GO ; B2 GO raccordements. **B2-bis (preuve de parité seed->contrat) : Relais et ECO faits, Finance à arbitrer.**
## Mesures (écart pixel %, avant -> après ; 1440x900, hors masques)
- Relais : accueil 50,3->0,5 ; caisse 35,6->0,7 ; historique 24,2->0 ; tri 66,6->0,002 ; remise 61,1->0,003 ; encaissements 0,8->0.
- ECO : ensemble 46,4->1,7 ; centres 57,4->1,3 ; activité 63,6->16,7 ; rentabilité 61,6->12,8 ; refacturation 62,9->2,4 ; règles 88,8->3,5.
- Finance (fixtures non encore seed : maquette sans modèle) : synthèse 64,0->52,4 ; garde 61,9->58,8 ; PSP 84,1->78,8 ; rapprochements 64,7->55,7 ; factures Hub 65,5->38,0 (masques bandeau/pied de la maquette).
- Cause du « 46-89 % » : (1) fixtures inventées (tri/remise : KOMBOX et encaissements absents du seed ; ECO : centres OPS, 1 règle) ; (2) DÉFAUT DE MESURE ECO : la maquette était rendue sans la feuille de tokens partagés (`ecoHtml()` la réinjecte).
## Fixtures (tests uniquement, jamais servies)
- Relais : lignes lues dans la maquette (`relayRowsFromMaquette`) ; `shipments` vide et `collections` vides par défaut (seed) ; `{kombox:true}`/`{collected:true}` = scénarios de test avec données. Sans KOMBOX, tri/remise = page de la maquette (`v43BaseRelay`) ; avec KOMBOX, vues V35.
- ECO : `node tests/e2e/pixel-v43/extract-eco-seed.js` -> `fixtures/eco-seed.json` ; `seed-eco.js` -> format serveur ; clés vérifiées par `tests/unit/v43-eco-adapter-contract.test.js` ; règles = `V13_ALLOCATION_REFERENCE` (identiques).
## Résidus nommés (sans champ serveur / défaut de rendu connu)
- Relais : « À venir » (transit/attendus par unité), En garde/Remises en attente/Disponible (agent_relais sans finance.read), total « Encaissements et reçus », libellés « démo » retirés, options destinataire. ECO : « Charges restant à rapprocher », « Disponible hors marchandises », KPI centres hors marchandises, volume m3, coût/kg et coefficient par rail, découpage achats/fret/autres charges, grand livre d'imputation, série du graphique, marché de l'expédition, version de règles IMP-2/V13, noms/drapeaux de marché, « Hypothèse démo ». Panneau FX/consolidation = ajout app (disclosure).
## À faire / à arbitrer (Opus)
1. Finance : la maquette = marquage littéral sans modèle (tables « PSP-001 mock », KPI fixe). Réaligner les vues (titre à pastilles, 7 onglets, « Flux financiers ») ; « Journal & pièces » n'existe pas dans la maquette. 2. PSP : `stripe-proofs` non paginé (un mois entier, un appel Stripe/commande). 3. Prix & économie : lecture V13 = `/api/admin/workspaces/pricing`, pas `/api/admin/economic` (choix validé par Opus ; contrat inchangé). 4. Refacturation marché délégué : Non projeté. 5. ECO : drill-down centre/famille/poste/expédition simplifié (non mesuré). 6. Lot C : writers, scanner, indexedDB.
## Outils
Build `node scripts/v43-front-build.js` ; unit `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell v43-hub v43-relay v43-eco v43-finance` (+ `PIXEL_V43=1`) ; matrice ECO `V43_MATRIX_MERGE=1 node scripts/v43-matrix-extract.js`.
