# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## État : lot A GO ; B1 Hub GO (Opus) ; B1.3 Comptoir Relais LECTURES raccordées (à relire). Gestes NON branchés (lot C).
## Fait (B1.3)
- Garde anti-résidus : motifs démo/démonstration/(démo) ajoutés (`RESIDUALS_DEMO`, tous fichiers générés sauf `v42-adapter.js`) ; libellés retirés par le builder (`maquette-hub-strip.js`, règles ordonnées, tout résidu fait échouer le build).
- Comptoir Relais : page `/dashboards/v43/relay/` (même rendu que le Hub, acteur « relay ») ; `scripts/v43-front/relay-adapter.js` (pur, variables `$`) + `relay-boot.js`. Le shell monte cette page pour la destination `relay`.
- Lectures (GET existants) : session/capabilities (relais, rôle), `/api/relay/orders` (+ `/:id` articles), `/incidents`, `/dashboard`, `/api/cash/collections|deposits`, `/api/market-delegation/markets/:code/cash-custody` (finance.read ; refus = Non projeté).
- Périmètre : agent_relais borné à son affectation (relais non affecté = refus sans lecture) ; market_operator borné aux marchés ; lignes hors périmètre écartées côté adaptateur.
- « Non projeté » (aucune lecture existante) : réception KOMBOX, tri, remise par scan, retraits partiels/sessions, « À venir », soldes de caisse (en garde, remises en attente, disponible), répartition en contrôle/transit/attendus par unité.
- Le modèle de garde de la maquette (kcModel, soldes calculés dans le front) est remplacé par les lectures serveur.
- Tests : `v43-relay-adapter-contract.test.js` (champ à champ), `v43-relay.spec.js` (refus, gestes de lecture, garde, parité `PIXEL_V43=1`).
## Reste
- MATRICE : +19 lignes « lecture raccordée » (12 gestes de lecture relais + 7 lectures), SHA de preuve `3a58dbac6` ; total 32. Lot C : writers (encaissement à la commande, remise, dépôt/garde) ; ECO puis Finance ensuite.
## Outils
- Build : `node scripts/v43-front-build.js` ; unit : `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e : `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell v43-hub v43-relay` ; pixel : `PIXEL_V43=1` idem.
## Écarts à arbitrer
1. Destinations hors Hub/Relais/Caisse : admin seul. 2. `indexedDB` (pièces v11 du Hub) : interdit, à retirer au lot C. 3. Parité relais : accueil 50 %, caisse 36 %, historique 24 % = champs sans lecture (À venir, soldes, KOMBOX) ; encaissements 0,8 %.
4. Scanner du module (QR de test, « sans mutation ») encore visible sur le poste relais ; textes « simulation » (SMS/WhatsApp) restent dans la fiche client. 5. KEEP du builder : les corps de page `relayV4` du shell ne sont pas repris (le poste relais est le module intégré).
