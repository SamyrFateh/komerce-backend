# STATUS — V44

Référence gelée `ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc`. [Feuille de route et décisions](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7434558727).

| Lot | État |
|---|---|
| R0 | Fusionné [#5442](https://github.com/SamyrFateh/komerce-backend/pull/5442), staging `e1dbacd`, empreinte et navigation vérifiées. |
| R1 | [#5443](https://github.com/SamyrFateh/komerce-backend/pull/5443), [#5445](https://github.com/SamyrFateh/komerce-backend/pull/5445), [#5446](https://github.com/SamyrFateh/komerce-backend/pull/5446) fusionnées ; multi-PO staging acquis, 679 Chromium verts, staging `d3f0d50` déployé. Recette native M01-Hub réception, KOMBOX et constitution du départ préparée (preuve R1 séparée de la remise R4) ; certification API/PostgreSQL encore requise. |
| R4 | En cours sur branche dédiée. Premier raccord Expéditions dans le panneau V44. Remise contextuelle Hub raccordée à la référence exacte. Douane M01 raccordée (création, lien, droits, mainlevée). Comptoir Relais V35 raccordé (réception, tri et remise). Caisse raccordée (déclaration, réception, contrôle et relecture de garde). Qualification API et PostgreSQL en lecture seule préparée pour le checkpoint M01 KM. Scan Hub, transition de remise et scan de prise en charge transitaire préparés sur le dossier exact. Les étapes aval et la recette staging restent à valider. Recette staging après le checkpoint R1 certifié. |
| S-A | À faire après R4. Cadrage B4 soumis à Opus avant le code. |
| S-B | À faire après S-A. Lecteurs L1–L5. |
| R5a | À faire après S-B. Pilotage, Alertes, Supervision, Commerce. |
| R5b | À faire après R5a. Commandes, Clients, Documents. |
| R5c | À faire après R5b. Finance, ECO, Sourcing, Catalogue, Stock, Administration. |
| G6 | À faire après R5c. 46 scénarios par processus et captures sur les 7 profils. |
| Bascule | Sur GO propriétaire après les preuves G6. |
