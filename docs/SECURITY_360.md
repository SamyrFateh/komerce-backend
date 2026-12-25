# Security 360 — couverture des gardes (hybride runtime + statique)

> 2026-12-25T19:09:42.798Z — 1031 endpoints

| Niveau | Compte |
|---|---|
| 🟢 PROTECTED | 966 |
| ⚪ PUBLIC (légitime) | 57 |
| 🟠 UNPROTECTED | 0 |
| 🔴 ADMIN_NO_GUARD | 0 |
| ❔ UNKNOWN (statique n'a pas atteint — à auditer) | 8 |

## Flaggés

- ❔ `PATCH /api/hub-station/containers/{kind}/{id}` — UNKNOWN
- ❔ `POST /api/hub-station/lanes` — UNKNOWN
- ❔ `POST /api/hub-station/parcels/{id}/reopen` — UNKNOWN
- ❔ `POST /api/hub-station/pieces/{id}/reassign` — UNKNOWN
- ❔ `POST /api/hub-station/pieces/{id}/resolve` — UNKNOWN
- ❔ `POST /api/hub-station/purchase-orders/{id}/unit-aliases` — UNKNOWN
- ❔ `PUT /api/hub-station/settings` — UNKNOWN
- ❔ `POST /api/hub-station/stations/{id}/release` — UNKNOWN
