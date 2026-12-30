# Matrice E2E Feature First

> Fichier **généré** par `scripts/gen-feature-e2e-matrix.js`. Ne pas éditer à la main.

## Bilan

| Statut | Features |
|---|---|
| `PROVEN` | 23 |
| `PARTIAL` | 13 |
| `MISSING` | 0 |
| `NOT_APPLICABLE` | 1 |

## Harnais exécutables

| Harnais | Commande | Prérequis |
|---|---|---|
| E2E API (Feature First) | `npm run test:e2e:features` | DATABASE_URL vers une base de test (garde fail-closed : tests/helpers/e2eDbKit.js) |
| Intégration | `npm run test:integration` | `DATABASE_URL` (voir `.github/workflows/ci.yml`) |
| E2E navigateur | `npm run test:e2e:business (depuis public/boutique)` | BASE_URL vers un environnement de staging + compte de test |

E2E navigateur : 63 specs Playwright, dont 22 sous `authenticated/`.

## Lot 1

| Feature | Nature | Cycle | Routes | Invariants (exéc./décl.) | Preuves exécutables | Couverture | Gap |
|---|---|---|---|---|---|---|---|
| `auth` | feature / transversal | production | 0 | 1/6 | integration:1 unit:16 | `PROVEN` | Aucun E2E fonctionnel possédé. 5/6 invariant(s) non exécutable(s). |
| `auth-identity` | feature / transversal | production | 28 | 2/5 | e2e-api:1 integration:2 invariant:1 unit:15 | `PROVEN` | 3/5 invariant(s) non exécutable(s). |
| `auth-passkey` | feature / transversal | production | 8 | 2/13 | e2e-api:2 unit:6 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). 11/13 invariant(s) non exécutable(s). |
| `catalog` | feature / feature | production | 57 | 10/35 | e2e-api:1 integration:10 unit:219 | `PROVEN` | 25/35 invariant(s) non exécutable(s). |
| `orders` | feature / feature | production | 44 | 14/17 | e2e-api:8 integration:6 invariant:1 unit:63 | `PROVEN` | 3/17 invariant(s) non exécutable(s). |
| `payments` | feature / feature | production | 30 | 14/16 | boutique-unit:1 e2e-api:3 integration:2 invariant:2 unit:41 | `PROVEN` | 2/16 invariant(s) non exécutable(s). |
| `shared-cart` | feature / feature | production | 16 | 0/10 | e2e-api:1 unit:17 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). 10/10 invariant(s) non exécutable(s). |

## Lot 2

| Feature | Nature | Cycle | Routes | Invariants (exéc./décl.) | Preuves exécutables | Couverture | Gap |
|---|---|---|---|---|---|---|---|
| `customs` | feature / feature | production | 24 | 0/3 | e2e-api:1 integration:5 unit:11 | `PROVEN` | 3/3 invariant(s) non exécutable(s). |
| `inventory` | feature / feature | staging | 8 | 2/2 | e2e-api:1 unit:2 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). |
| `logistics` | feature / feature | production | 104 | 20/32 | autre:6 e2e-api:6 integration:22 unit:108 | `PROVEN` | 12/32 invariant(s) non exécutable(s). |
| `loyalty` | feature / feature | production | 12 | 0/2 | integration:1 unit:5 | `PARTIAL` | Aucun E2E fonctionnel possédé. 2/2 invariant(s) non exécutable(s). |
| `purchasing` | feature / feature | production | 45 | 48/54 | e2e-api:2 integration:19 unit:89 | `PROVEN` | 6/54 invariant(s) non exécutable(s). |
| `refunds` | feature / feature | production | 0 | 17/19 | autre:1 e2e-api:10 integration:1 unit:18 | `PROVEN` | 2/19 invariant(s) non exécutable(s). |
| `unsold-resolution` | feature / feature | production | 7 | 2/4 | autre:1 e2e-api:1 unit:2 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). 2/4 invariant(s) non exécutable(s). |
| `wallet` | feature / feature | production | 9 | 1/2 | e2e-api:2 integration:1 invariant:1 unit:3 | `PROVEN` | 1/2 invariant(s) non exécutable(s). |

## Lot 3

| Feature | Nature | Cycle | Routes | Invariants (exéc./décl.) | Preuves exécutables | Couverture | Gap |
|---|---|---|---|---|---|---|---|
| `business-rules` | feature / transversal | production | 5 | 0/3 | integration:1 unit:2 | `PARTIAL` | Aucun E2E fonctionnel possédé. 3/3 invariant(s) non exécutable(s). |
| `dashboard` | feature / transversal | production | 218 | 18/34 | autre:53 e2e-api:2 integration:7 unit:250 | `PROVEN` | 16/34 invariant(s) non exécutable(s). |
| `decision-signals` | capability | staging | 9 | 0/8 | unit:15 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 8/8 invariant(s) non exécutable(s). |
| `documents` | feature / feature | production | 12 | 0/7 | e2e-api:1 integration:2 unit:18 | `PROVEN` | 7/7 invariant(s) non exécutable(s). |
| `economic-engine` | feature / feature | production | 159 | 0/11 | integration:14 unit:110 | `PARTIAL` | Aucun E2E fonctionnel possédé. 11/11 invariant(s) non exécutable(s). |
| `incident-management` | feature / transversal | production | 0 | 0/10 | integration:2 unit:6 | `PARTIAL` | Aucun E2E fonctionnel possédé. 10/10 invariant(s) non exécutable(s). |
| `infrastructure` | feature / transversal | production | 6 | 12/16 | autre:3 e2e-api:2 integration:8 unit:101 | `PROVEN` | 4/16 invariant(s) non exécutable(s). |
| `notifications` | feature / feature | production | 6 | 0/9 | autre:1 notifications:5 unit:20 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 9/9 invariant(s) non exécutable(s). |
| `platform-ops` | feature / transversal | production | 33 | 0/3 | integration:8 unit:16 | `PARTIAL` | Aucun E2E fonctionnel possédé. 3/3 invariant(s) non exécutable(s). |
| `recommendations` | feature / feature | staging | 1 | 6/7 | unit:5 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 1/7 invariant(s) non exécutable(s). |
| `sourcing` | feature / feature | production | 66 | 13/35 | integration:12 unit:64 | `PROVEN` | Aucun E2E fonctionnel possédé. 22/35 invariant(s) non exécutable(s). |

## Lot 4

| Feature | Nature | Cycle | Routes | Invariants (exéc./décl.) | Preuves exécutables | Couverture | Gap |
|---|---|---|---|---|---|---|---|
| `market-delegation` | feature / feature | staging | 73 | 46/46 | e2e-api:9 integration:2 unit:58 | `PROVEN` |  |

## Hors lot

| Feature | Nature | Cycle | Routes | Invariants (exéc./décl.) | Preuves exécutables | Couverture | Gap |
|---|---|---|---|---|---|---|---|
| `external-provider-contracts` | feature / transversal | staging | 0 | 0/9 | unit:8 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 9/9 invariant(s) non exécutable(s). |
| `local-stock` | feature / feature | staging | 2 | 12/12 | unit:5 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). |
| `market` | feature / feature | production | 0 | 0/30 | e2e-api:1 integration:11 unit:20 | `PROVEN` | 30/30 invariant(s) non exécutable(s). |
| `market-autonomy` | feature / feature | staging | 0 | 10/10 | autre:1 integration:2 unit:8 | `PROVEN` | Aucun E2E fonctionnel possédé. |
| `market-control-plane` | feature / feature | staging | 14 | 0/6 | e2e-api:1 unit:12 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). 6/6 invariant(s) non exécutable(s). |
| `market-operator-dashboard` | feature / feature | staging | 0 | 0/15 | unit:3 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 15/15 invariant(s) non exécutable(s). |
| `providers-services` | feature / feature | staging | 3 | 9/9 | boutique-unit:1 unit:7 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). |
| `settlement` | feature / feature | staging | 9 | 0/8 | e2e-api:1 unit:8 | `PROVEN` | Aucune preuve traversant les couches réelles (unitaire seul). 8/8 invariant(s) non exécutable(s). |
| `supplier-connectivity` | feature / feature | staging | 0 | 5/7 | unit:5 | `PARTIAL` | Aucun E2E fonctionnel possédé. Aucune preuve traversant les couches réelles (unitaire seul). 2/7 invariant(s) non exécutable(s). |
| `wallet-loyalty` | feature / feature | deprecated | 0 | 0/0 | — | `NOT_APPLICABLE` | Feature dépréciée — ne pas lui inventer de comportement (chantier §3). |

## Lecture

- `unit` ne prouve aucun parcours : mocks internes, aucune traversée de couche.
- `PROVEN` exige un E2E fonctionnel possédé, ou un invariant exécutable adossé à une preuve d'intégration/contrat.
- Un fichier de test appartient à **exactement une** feature (`files.tests`). Les features traversées par un scénario vertical sont documentées dans l'en-tête du scénario, jamais par une seconde déclaration d'ownership.
