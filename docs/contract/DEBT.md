# Dette de contrat API

> Fichier généré depuis `docs/contract/openapi.json` par `scripts/contract-debt-sync.js`.
> Ne pas maintenir cette liste à la main.

- Routes dans le contrat : **1044**
- Réponses 200 `UNKNOWN` : **5**

| # | Opération | Source route |
|---:|---|---|
| 1 | `POST /api/client-requests/{ref}/proposal` | `routes/client-requests.js` |
| 2 | `POST /api/markets/{code}/client-requests/{ref}/proposal` | `routes/client-requests.js` |
| 3 | `GET /api/markets/{code}/client-requests/{ref}/proposal-preview` | `routes/client-requests.js` |
| 4 | `POST /api/markets/{code}/client-requests/{ref}/proposal-withdrawal` | `routes/client-requests.js` |
| 5 | `PUT /api/markets/{code}/features/client-proposals` | `routes/client-requests.js` |

Chaque ligne doit être fermée par une preuve de forme de réponse (test, lecture de route/service fiable ou contrat explicite), jamais par une forme inventée.

