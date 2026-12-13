# Laboratoire local

## Faux services externes (rejeu local)
- Lancement : `node -r ./scripts/lab/external-mocks server.js` (base locale uniquement ; refus si `DATABASE_URL` non locale ou `NODE_ENV=production`, aucune variable ne lève ce refus).
- Tout hôte non couvert est refusé (`LAB_EXTERNAL_CALL_BLOCKED`) ; `localhost` passe. Prestataires : cj, stripe, paypal, kartapay, orange-money, mtn-momo, notifications (authkey, Meta, Brevo), imagekit.
- Scénario : `LAB_SCENARIO_<PRESTATAIRE>=<nom>` (ex. `LAB_SCENARIO_CJ=rate_limited_429`, `LAB_SCENARIO_ORANGE_MONEY=declined`), défaut `nominal`. Fixtures : `scripts/lab/fixtures/<prestataire>/<nom>.json`.
- Journal (sans corps ni secret) : `lab-artifacts/external-calls.jsonl`.
- CJ : variante simulée `<pid>-VID-1` / `<pid>-SKU-1` ; remplacer la fixture pour d'autres identifiants.
