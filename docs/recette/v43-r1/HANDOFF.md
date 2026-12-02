# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## État : lot A relu GO par Opus. LOT B1 en cours (capacités, Hub V43, Comptoir Relais). Gestes NON branchés (lot C).
## Fait (B1)
- B1.1 capacités : lecture existante insuffisante (`/api/auth/me` = rôle seul, `authorized-markets` = marchés `catalog.read`). Ajout d'UNE projection lecture seule `GET /api/market-delegation/session/capabilities` (`routes/market-delegation-session.js`, `services/session-capabilities-service.js`) : rôle relu en base, marchés + capacités déléguées, affectation relais, destinations. Hub/Relais/Caisse = miroir des gardes réelles ; les autres destinations = admin central seul tant que leur lecture n'est pas raccordée. Table de droits de la maquette SUPPRIMÉE du front (`v43-destinations.js` retiré). Tests : `session-capabilities.test.js` (401, inter-rôles, inter-marchés, lecture seule).
- B1.2 Hub V43 : module Hub EMBARQUÉ de la référence décapé (`scripts/lib/maquette-hub-strip.js` option `v43`, V42 inchangé) -> `public/dashboards/v43/hub/{hub.css,hub-render.js}` ; `hub-adapter.js` (contexte + refus par capacités) réutilise `v42-adapter.js` repris à l'identique (`opts.actors`). Gestes hors liste de lecture = « Indisponible » (lot C). Contexte marché par `postMessage` shell->iframe. Tests : `v43-hub-adapter.test.js`, e2e `v43-hub.spec.js`. Parité pixel `PIXEL_V43=1` : direction 4,243 %, agent 4,785 % (écart = champs sans source serveur, mêmes que le pilote V42).
## Reste (B1)
- Données de démonstration du poste relais et de l'équipe Hub retirées du module (v43Fixed, v43Names, v43Prices, hubTeamDemo) ; le poste relais reste inaccessible (agent_relais refusé par l'adaptateur Hub).
- MATRICE : 9 gestes de lecture Hub + 4 lectures (section dédiée) en « lecture raccordée ».
- B1.3 Comptoir Relais NON DÉMARRÉ (arrêt propre, contexte) (`/api/relay`, `/api/cash`, `/api/market-delegation`) : le module relais est déjà dans `hub-render.js` mais ses données (`v43Fixed`, `v43Names`, `kcNames`, `hubTeamDemo`, `v43Prices`) sont encore celles de la maquette : à remplacer par un adaptateur relais, puis fixture + pixel + contrat.
- Cible B1.3 : adaptateur relais depuis `/api/relay/orders|dashboard|incidents` (scopé `relais_id`), `/api/cash/collections|deposits`, cash-control market-delegation ; le module attend v43Rows/units/custody.
## Outils
- Build : `node scripts/v43-front-build.js` ; unit : `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e : `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell v43-hub` ; pixel : `PIXEL_V43=1` idem.
- Fixtures e2e : `tests/e2e/v43-capabilities-fixture.js` (vraie `destinationsFor`), `tests/e2e/pixel-v43/` (module décodé de la référence, jamais versionné).
## Écarts à arbitrer
1. Destinations hors Hub/Relais/Caisse : admin seul (à ouvrir aux autres rôles lecture par lecture).
2. Libellés « démo/démonstration » et `indexedDB` (pièces v11) restent dans le module Hub comme dans V42 (design maquette) : à arbitrer.
3. Le module relais contient un onglet « Encaissements » (encaissement à la commande par l'agent relais) : doctrine « aucun encaissement au retrait » respectée, mais l'écriture/lecture serveur correspondante est à confirmer (lot C).
