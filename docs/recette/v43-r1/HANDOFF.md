# HANDOFF V43-R1 (reprise à froid) — mis à jour à chaque push

**Branche** `feat/v43-r1-raccordement-integral` (PR #5403). **Base main** `749bc9345`. **Référence gelée** `Komerce_V43_R1_centre_documents_notifications.html`, SHA-256 `0b4779220cc97be7…` (jamais modifiée, test d'empreinte). **Dernier code** : `7b5625eed` (lot A). Ce fichier suit chaque push par un commit docs seul.

## État : LOT A (socle) livré, en attente de relecture Opus. Lots B, C, D non démarrés. Aucune bascule.
## Fait
- `scripts/v43-front-build.js` : extrait la référence vers `public/dashboards/v43/` (tokens séparés, 6 feuilles dans l'ordre, shell, destinations, `hub/`). Statements du script principal repris par nom (liste `KEEP`, échec si un sélecteur ne trouve pas exactement 1 statement) ; seuls les `onclick` sont réécrits en `data-km-click` (CSP). Logique de retrait du prototype Hub factorisée dans `scripts/lib/maquette-hub-strip.js` (V42 inchangé octet pour octet).
- Hand-écrits : `scripts/v43-front/shell-{prelude,epilogue}.js` (injectés dans `v43-render.js`), `public/dashboards/v43/v43-data.js` (point d'injection `window.KomerceV43Data`), `v43-boot.js`.
- Session : `GET /api/auth/me` (rôle) + `GET /api/market-delegation/catalog/authorized-markets` (marchés affectés). Rôle serveur -> clé de droits maquette ; rôle inconnu = refus.
- Candidat : `/admin/v43(/*)` + `/dashboards/v43/*`, 404 sans `V43_FRONT=1`. `/dashboards/v43/` ajouté à `SAME_ORIGIN_FRAMEABLE_PREFIXES` (seul élargissement). Routes opérationnelles et V42 inchangées. Aucun fichier Canonical modifié (pas de `?v=` à bumper).
- Pages hors Hub : en-tête, tableau de bord de navigation, retour avec contexte, puis « Non projeté » (jamais zéro).
## Preuves (local, Chromium, API simulée)
- `npx jest tests/unit/v43-*.test.js tests/unit/bootstrap-html-routes.test.js tests/unit/bootstrap-security.test.js tests/unit/v42-front-build.test.js` : verts (empreinte, build x2 identique, commité = sortie, garde anti-résidus, 6 domaines/20 destinations, adaptateur, boot, 404/interrupteur, CSP).
- `NODE_PATH=/home/claude/pxdeps/node_modules npx playwright test v43-shell` : 5 verts (admin, 3 destinations + retour contexte, Hub iframe, client refusé, agent Hub).
- Parité : `PIXEL_V43=1 NODE_PATH=... npx playwright test v43-shell-pixel` -> `pixel/parite.json` : shell 0 % d'écart (zones de session masquées), Hub direction/tableau 4,243 % (identique au pilote V42).
- `MATRICE_PREUVE.md` : 355 gestes extraits par `scripts/v43-matrix-extract.js` (verdict « à inventorier »).
## Écarts / décisions à arbitrer
1. Le module Hub embarqué dans V43 (Comptoir Relais, cash AJ01, `S.v43`) n'a plus la structure V42 : le décapage V42 échoue. Lot A héberge donc le front V42 (copie octet) ; parité Hub mesurée contre la maquette V42, pas contre le module V43. Lot B : porter relais/cash/facturation.
2. Aucun endpoint serveur ne donne les destinations autorisées : indice = droits de la maquette (`v43-destinations.js`), refus réels rendus par lecture (lot B). Proposition : endpoint de capacités (lot C).
3. Corps des pages (données, onglets, dossiers) de la maquette non repris : ils embarquent les données fictives ; chaque adaptateur de lecture (lot B) étend `KEEP`. Onglets par destination = matrice.
4. Matrice : un seul dossier ouvert par écran ; modules embarqués inventoriés statiquement.
## Prochaine action
Relecture Opus du lot A, puis lot B : adaptateurs Hub (Relais), ECO (coordination #5280), Finance.
