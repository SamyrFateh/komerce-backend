# Dette de contrat API

> Fichier généré depuis `docs/contract/openapi.json` par `scripts/contract-debt-sync.js`.
> Ne pas maintenir cette liste à la main.

- Routes dans le contrat : **1059**
- Réponses 200 `UNKNOWN` : **7**

| # | Opération | Source route |
|---:|---|---|
| 1 | `DELETE /api/admin/users/{id}/creator-profile` | `routes/admin/users.js` |
| 2 | `PUT /api/admin/users/{id}/creator-profile` | `routes/admin/users.js` |
| 3 | `POST /api/admin/workspaces/catalog/france` | `routes/admin-catalog-workspace.js` |
| 4 | `GET /api/admin/workspaces/catalog/products/{productRef}/france` | `routes/admin-catalog-workspace.js` |
| 5 | `POST /api/admin/workspaces/catalog/products/{productRef}/france` | `routes/admin-catalog-workspace.js` |
| 6 | `GET /api/product-sheet-drafts/suppliers` | `routes/product-sheet-drafts.js` |
| 7 | `POST /api/product-sheet-drafts/suppliers` | `routes/product-sheet-drafts.js` |

Chaque ligne doit être fermée par une preuve de forme de réponse (test, lecture de route/service fiable ou contrat explicite), jamais par une forme inventée.

