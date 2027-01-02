# Méta-graphe des coutures — les 3 territoires

> ⚠️ Généré par `scripts/gen-meta-graph.js`. Ne pas éditer à la main.
> Régénéré le 2027-01-02T03:03:28.462Z.
> Clé de voûte : le contrat OpenAPI. Chaque endpoint consommé est remonté
> jusqu'à sa route backend → services → tables (`x-route-file`).

## Sources cousues

- Backend : **2673** nœuds · Contrat : **1049** endpoints
- Boutique : **118** modules, 73 endpoints
- Dashboards : **35** modules, 99 arêtes d'appel

## Synthèse des coutures

- Endpoints consommés par au moins un front : **219**
- 🔗 Endpoints **partagés** (boutique + dashboards) : **5** — rayon de casse amplifié
- 🔴 Coutures **fantômes** (front → hors contrat) : **0**
- ⚠️ Tables touchées par **les deux** fronts : **28**

## 1. Endpoints partagés — toucher = casse double

| Endpoint | Route backend | Boutique | Dashboards | Tables |
|---|---|---|---|---|
| `/api/auth/logout` | `routes/auth.js` | komerce-api | canonical/js/navigation-policy-v4.js | `credential_action_tokens`, `loyalty_tiers`, `users`, `revoked_tokens` |
| `/api/auth/me` | `routes/auth.js` | b-checkout, b-greeting, b-komerce, komerce-api | canonical/js/app.js, canonical/js/finance-journal-workspace.js, canonical/js/market-catalog.js, canonical/js/standalone-shell-bootstrap-v4.js, canonical/js/team-invite.js | `credential_action_tokens`, `loyalty_tiers`, `users`, `revoked_tokens` |
| `/api/orders` | `routes/orders/create.js` | b-checkout, b-tracking, komerce-api | OrdersLogisticsView, ProblemsView | `finance_config` |
| `/api/products` | `routes/products.js` | komerce-api | EconomicFlowView, PricingStrategyView | `product_skus`, `product_variants`, `products` |
| `/api/purchasing/suppliers` | `routes/purchasing.js` | komerce-api | canonical/js/operations-workspace.js, canonical/js/purchasing-workspace.js, canonical/js/sourcing-workspace.js | `orders`, `product_suppliers`, `purchase_orders`, `suppliers`, `supplier_execution_payments`, `supplier_payment_settlements` |

## 3. Tables à rayon de casse maximal (lues/écrites pour les 2 fronts)

| Table | Routes | Modules boutique | Vues dashboards |
|---|---|---|---|
| `assignment_capability_ceiling` | 9 | 1 | 26 |
| `assignment_memberships` | 10 | 3 | 26 |
| `client_notifications` | 2 | 1 | 1 |
| `credential_action_tokens` | 1 | 4 | 6 |
| `finance_config` | 3 | 4 | 6 |
| `invoices` | 4 | 2 | 2 |
| `loyalty_tiers` | 1 | 4 | 6 |
| `market_operating_assignments` | 11 | 3 | 26 |
| `markets` | 18 | 7 | 31 |
| `membership_capabilities` | 9 | 1 | 26 |
| `order_items` | 12 | 3 | 11 |
| `orders` | 29 | 9 | 23 |
| `parcel_items` | 7 | 1 | 8 |
| `parcels` | 13 | 2 | 15 |
| `product_skus` | 1 | 1 | 2 |
| `product_suppliers` | 3 | 1 | 7 |
| `product_variants` | 1 | 1 | 2 |
| `products` | 16 | 4 | 17 |
| `purchase_orders` | 5 | 1 | 9 |
| `relais` | 16 | 8 | 10 |
| `revoked_tokens` | 1 | 4 | 6 |
| `scan_events` | 3 | 1 | 3 |
| `scans` | 1 | 1 | 1 |
| `supplier_execution_payments` | 3 | 1 | 9 |
| `supplier_payment_settlements` | 1 | 1 | 6 |
| `suppliers` | 2 | 1 | 7 |
| `transaction_documents` | 2 | 2 | 1 |
| `users` | 22 | 12 | 21 |

## 4. Carte des coutures (partagés + fantômes)

```mermaid
graph TD
  subgraph FRONTS
    direction LR
  end
  ep__api_auth_logout["/api/auth/logout"] --> rt_routes_auth_js["routes/auth.js"]
  BTQ((boutique)) -->|1| ep__api_auth_logout
  DASH((dashboards)) -->|1| ep__api_auth_logout
  ep__api_auth_me["/api/auth/me"] --> rt_routes_auth_js["routes/auth.js"]
  BTQ((boutique)) -->|4| ep__api_auth_me
  DASH((dashboards)) -->|5| ep__api_auth_me
  ep__api_orders["/api/orders"] --> rt_routes_orders_create_js["routes/orders/create.js"]
  BTQ((boutique)) -->|3| ep__api_orders
  DASH((dashboards)) -->|2| ep__api_orders
  ep__api_products["/api/products"] --> rt_routes_products_js["routes/products.js"]
  BTQ((boutique)) -->|1| ep__api_products
  DASH((dashboards)) -->|2| ep__api_products
  ep__api_purchasing_suppliers["/api/purchasing/suppliers"] --> rt_routes_purchasing_js["routes/purchasing.js"]
  BTQ((boutique)) -->|1| ep__api_purchasing_suppliers
  DASH((dashboards)) -->|3| ep__api_purchasing_suppliers
  classDef phantom fill:#fdd,stroke:#c00;
```

---
*Vérifié en pre-commit par `meta:graph:check` (cliquet sur les coutures fantômes).*
