# STATUS — V44

Référence gelée `ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc`. [Feuille de route et décisions](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7434558727).

| Lot | État |
|---|---|
| R0 | Fusionné [#5442](https://github.com/SamyrFateh/komerce-backend/pull/5442), staging `e1dbacd`, empreinte et navigation vérifiées. |
| R1 | [#5443](https://github.com/SamyrFateh/komerce-backend/pull/5443), [#5445](https://github.com/SamyrFateh/komerce-backend/pull/5445), [#5446](https://github.com/SamyrFateh/komerce-backend/pull/5446) fusionnées ; multi-PO staging acquis, 679 Chromium verts, staging `d3f0d50` déployé. Recette native M01-Hub réception, KOMBOX et constitution du départ préparée (preuve R1 séparée de la remise R4) ; certification API/PostgreSQL encore requise. |
| R4 | À faire après R1. Expéditions, Relais V35, Caisse et M01 KM complet. |
| S-A | À faire après R4. Cadrage B4 soumis à Opus avant le code. |
| S-B | À faire après S-A. Lecteurs L1–L5. |
| R5a | À faire après S-B. Pilotage, Alertes, Supervision, Commerce. |
| R5b | À faire après R5a. Commandes, Clients, Documents. |
| R5c | À faire après R5b. Finance, ECO, Sourcing, Catalogue, Stock, Administration. |
| G6 | À faire après R5c. 46 scénarios par processus et captures sur les 7 profils. |
| Bascule | Sur GO propriétaire après les preuves G6. |


### R1 — revue préventive M01 (05/12/2026)
Run 47559255806 : import des preuves et réconciliation du label réussis, aucune nouvelle mutation ; le retour PO inutile après étiquetage bloque sur la carte qui n'est plus projetée. En mode resume-labelled, ne refaire aucune impression ni navigation PO, reprendre directement le scan dans l'atelier. Vérifié contre le module Hub embarqué V44 gelé : deux disclosures distincts `#boxScan` et `#unitScan`, fermeture `seal` et vérification QR `verify-box` liées à la référence physique, navigation `hub-tab-focus` ou tuile `open` (pack et ship). Le dossier expose `effective_transport_rail` y compris dans le contenu emballé ; ne jamais déduire le groupe de `requested_transport_rail` nullable. C14 utilise `data-c14-reference`, `shipment-open`, `data-c14-select`, `data-c14-scan`, `shipment-attach` ; writer et relectures API/PG conservés. Après fill, conserver identifiants placement/scan ; après fermeture, dossier PACKED et custody ; après création expédition, rattachement et dispatch, conserver chaque état API/PG. Si un geste échoue après POST, arrêter et réconcilier ce checkpoint, jamais relancer aveuglément. Préflight statique effectué ; exécution native restante non certifiée. R4 : qualification doit attendre PO hub_received (non confirmed), contrôle caisse et acteurs distincts ; campagne complète aval à préparer sur #5461 avant écriture.
