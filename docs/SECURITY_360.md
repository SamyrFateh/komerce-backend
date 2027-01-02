# Security 360 — couverture des gardes (hybride runtime + statique)

> 2027-01-02T02:05:59.177Z — 1149 endpoints

| Niveau | Compte |
|---|---|
| 🟢 PROTECTED | 1088 |
| ⚪ PUBLIC (légitime) | 58 |
| 🟠 UNPROTECTED | 0 |
| 🔴 ADMIN_NO_GUARD | 3 |
| ❔ UNKNOWN (statique n'a pas atteint — à auditer) | 0 |

## Flaggés

- 🔴 `POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/promotion/cancel` — ADMIN_NO_GUARD
- 🔴 `GET /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/promotion` — ADMIN_NO_GUARD
- 🔴 `POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/promotion` — ADMIN_NO_GUARD
