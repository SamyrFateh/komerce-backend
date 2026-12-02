# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## B2 en cours : étape 0 faite (relay.market_code dans session/capabilities, relay-adapter le lit). Suite : ECO V13 puis Finance.
## État : lot A GO ; B1 Hub GO ; B1.3 Relais lectures relu (revue Opus : partiel) ; B1.3-bis (lectures V35) FAIT, SHA `4b310c595`, à relire. Gestes NON branchés (lot C).
## Fait (B1.3-bis)
- `relay-adapter.js` (pur) : lectures GET `/api/admin/workspaces/operations/market/:code` (espace relais, `/relay-shipments`), `lookup` = `/relay/boxes/scan`, `/relay/labels/resolve`, `/relay-shipments/:ref/bags/:bag` (tous GET, lecture pure ; scans = agent_relais seul, sac = agent ou admin).
- `relay-views.js` (nouveau) : écrans Réception & tri (expéditions > KOMBOX > commandes > articles, attendu/reçu/écart/reliquat/remis) et Remise client (prêtes/remises par commande, colis à remettre) ; formulaire de consultation de scan (boot, capture avant le moteur, aucune écriture).
- Marché de l'agent relais = marché de ses commandes (caps.markets vide pour lui) ; tout autre marché : aucun appel.
- Tests : contrat champ à champ (`$p/$w/$ex/$lr/$bg`…), refus (relais non affecté, autre marché, rôle), frontière serveur (relais de la session, GET sans écriture), e2e 403 = Non projeté.
- Parité pixel (PIXEL_V43=1) : accueil 50,3 % ; encaissements 0,8 % ; caisse 35,6 % ; historique 24,2 % ; tri 66,6 % ; remise 61,1 % (la maquette rend ses unités fictives, l'app les lectures serveur : écart structurel).
## Reste
- Lot C : writers (réception, tri, remise par scan, sessions de retrait, encaissement, dépôt) ; retirer scanner « QR de test », « simulation » SMS/WhatsApp, `indexedDB` (Hub).
## Outils
- Build `node scripts/v43-front-build.js` ; unit `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell v43-hub v43-relay` (+ `PIXEL_V43=1`).
## Écarts à arbitrer
1. Aucune lecture d'état de session de retrait (client-session/* = écritures) ; tri par unité physique et « À venir » : Non projeté. 2. Agent relais sans commande : marché inconnu côté client (caps.markets vide) donc aucune lecture d'expéditions ; une lecture `market_code` dans session/capabilities l'éviterait (à demander). 3. Scanner du module et textes « simulation » : lot C. 4. Destinations hors Hub/Relais/Caisse : admin seul.
