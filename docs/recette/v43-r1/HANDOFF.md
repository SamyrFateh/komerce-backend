# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## État : lot A GO ; B1 Hub GO ; B1.3/B1.3-bis Relais GO. **B2 (ECO V13 + Finance) : lectures raccordées, SHA de preuve `523bed6a2`, matrice à jour, à relire par Opus.**
## Fait (B2)
- Étape 0 : `relay.market_code` (lecture seule, `relais.market_id`) dans `session/capabilities` ; `relay-adapter` le lit (plus de déduction par les commandes). SHA `3c4c313fc`.
- Ouverture par rôle (serveur, `DESTINATION_RULES`) : `eco` = admin ou `pricing.read` délégué ; `cash` = admin, agent relais ou `finance.read` délégué. Le shell héberge `eco` et `cash` en iframe (`showModule`).
- **Prix & économie** `public/dashboards/v43/eco/` (CSS/squelette décodés de l'ECO V13 embarqué par le builder) : `eco-adapter.js` (pur) lit `/api/admin/workspaces/pricing/cost-centers` (groupe, admin) et `/market/:code/cost-centers` ; refacturation EUR/XAF = `/api/admin/market-settlements/markets/:code/hub-invoices` (admin). Six centres, Hub, activité, résultat, FX et consolidation tels que projetés par le serveur ; rien n'est calculé.
- **Finance** `finance/` : `finance-adapter.js` lit `/api/admin/workspaces/accounting/market/:code` (+ `/journal/*`), `/api/admin/market-settlements/markets/:code/{settlements,hub-invoices}`, `/api/admin/finance/stripe-proofs` (PSP : noms/e-mails non projetés). Onglets lus à la demande. Agent relais : cash de son marché seul.
- Tests : `tests/unit/v43-{eco,finance}-adapter-contract.test.js` (contrat AST champ à champ, refus, Non projeté), `tests/e2e/v43-{eco,finance}.spec.js` (+ `PIXEL_V43=1`), shell mis à jour.
- Parité pixel (structurelle : la maquette rend ses données fictives) : ECO ensemble 46,4 % ; centres 57,4 % ; activité 63,6 % ; rentabilité 61,6 % ; règles 88,8 % ; Finance synthèse 64,0 % ; garde 61,9 % ; PSP 84,1 % ; rapprochements 64,7 % ; factures Hub 65,5 %.
## B2-bis (en cours) : PSP prouvé (1 lecture stripe-proofs, admin, à l'onglet) ; matrice ECO = 67 gestes (script `V43_MATRIX_MERGE=1`) ; 
- Relais (fixture dérivée du seed : 0 KOMBOX, 0 encaissement, relais `KM · AJ01`, client = code C0xx via téléphone) : écart avant->après accueil 50,3->0,5 ; caisse 35,6->0,7 ; historique 24,2->0 ; tri 66,6->0,002 ; remise 61,1->0,003 ; encaissements 0,8->0. Résidus nommés : « À venir » (transit/attendus par unité : pas de champ serveur), En garde/Remises en attente/Disponible (pas de lecture pour agent_relais), « Encaissements et reçus · total », « Périmètre de démonstration » (libellé démo retiré), options du destinataire (« · démo » retiré).
- tri/remise : sans KOMBOX la page de la maquette (`v43BaseRelay`) est rendue telle quelle ; avec KOMBOX serveur, vues V35 (tests : `apiFromRows(rows,{kombox:true})`).
## Outils
- Build `node scripts/v43-front-build.js` ; unit `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell v43-hub v43-relay v43-eco v43-finance` (+ `PIXEL_V43=1`).
## Écarts à arbitrer
0. Prix & économie : lecture V13 = `/api/admin/workspaces/pricing`, pas `/api/admin/economic` (choix validé par Opus ; le contrat reste inchangé).
1. `/api/admin/economic/*` non utilisé : `GET /executive` appelle `redistribute()` (écriture) et c'est le moteur historique, pas ECO V13 ; la lecture V13 est le workspace pricing.
2. Refacturation EUR/XAF : seule lecture = `market-settlements/hub-invoices` (finance centrale) ; pas de lecture marché délégué.
3. `/api/cash/*` non rappelé : le workspace accounting sert les mêmes collections/dépôts par marché. PSP = stripe-proofs (toutes places, appel PSP serveur par commande).
4. Clôtures & exports, base analytique Hub par marché pour un responsable marché, « Recette économique » : Non projeté. Inventaire ECO absent du script de matrice (à ajouter).
5. Lot C : writers, scanner « QR de test », « simulation » SMS/WhatsApp, `indexedDB` (Hub), état des sessions de retrait.
