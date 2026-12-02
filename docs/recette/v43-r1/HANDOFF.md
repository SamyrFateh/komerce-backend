# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403, brouillon). **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html` SHA-256 `0b4779220cc97be7…` (jamais modifiée). Aucune bascule, aucune fusion.
## État : lot A relu GO par Opus. LOT B1 en cours (capacités, Hub V43, Comptoir Relais). Gestes NON branchés (lot C).
## Fait (B1)
- B1.1 capacités : lecture existante insuffisante (`/api/auth/me` = rôle seul, `authorized-markets` = marchés `catalog.read`). Ajout d'UNE projection lecture seule `GET /api/market-delegation/session/capabilities` (`routes/market-delegation-session.js`, `services/session-capabilities-service.js`) : rôle relu en base, marchés + capacités déléguées, affectation relais, destinations. Hub/Relais/Caisse = miroir des gardes réelles ; les autres destinations = admin central seul tant que leur lecture n'est pas raccordée. Table de droits de la maquette SUPPRIMÉE du front (`v43-destinations.js` retiré). Tests : `session-capabilities.test.js` (401, inter-rôles, inter-marchés, lecture seule).
## Reste (B1)
- B1.2 Hub V43 (module embarqué, `KEEP`, adaptateur V42 factorisé, contrat champ par champ, pixel `PIXEL_V43=1`) ; B1.3 Comptoir Relais (`/api/relay`, `/api/cash`, `/api/market-delegation`).
## Outils
- Build : `node scripts/v43-front-build.js` ; tests : `npx jest tests/unit/v43-*.test.js tests/unit/session-capabilities.test.js` ; e2e : `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell` ; pixel : `PIXEL_V43=1` + `v43-shell-pixel`.
- Fixture e2e des capacités : `tests/e2e/v43-capabilities-fixture.js` (utilise la vraie `destinationsFor`).
## Écarts à arbitrer
1. Destinations hors Hub/Relais/Caisse : admin seul (à ouvrir aux autres rôles lecture par lecture).
2. `market_operator` délégué : Hub/Relais via `operations.read` (aligné sur les gardes), non revalidé sur donnée réelle.
