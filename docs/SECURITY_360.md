# Security 360 — couverture des gardes (hybride runtime + statique)

> 2027-01-01T12:43:55.905Z — 1119 endpoints

| Niveau | Compte |
|---|---|
| 🟢 PROTECTED | 1059 |
| ⚪ PUBLIC (légitime) | 57 |
| 🟠 UNPROTECTED | 3 |
| 🔴 ADMIN_NO_GUARD | 0 |
| ❔ UNKNOWN (statique n'a pas atteint — à auditer) | 0 |

## Flaggés

- 🟠 `POST /api/refund-desk/{id}/give` — UNPROTECTED
- 🟠 `GET /api/refund-desk/{id}` — UNPROTECTED
- 🟠 `GET /api/refund-desk` — UNPROTECTED
