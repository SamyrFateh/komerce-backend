# STATUS — V44

Référence gelée `ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc`. [Feuille de route et décisions](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7434558727).

| Lot | État |
|---|---|
| R0 | Fusionné [#5442](https://github.com/SamyrFateh/komerce-backend/pull/5442), staging `e1dbacd`, empreinte et navigation vérifiées. |
| R1 | PASS technique staging M01 : [47561881262](https://github.com/SamyrFateh/komerce-backend/actions/runs/47561881262), verdict V44_R1_M01_HUB_CHROMIUM_API_PG_PASS_NOT_R4. Checkpoint KZSJS56, box DISPATCHED, expédition hub_ready ; revue Opus attendue. Ne pas rejouer R1. |
| R4 | En cours sur branche dédiée. Premier raccord Expéditions dans le panneau V44. Remise contextuelle Hub raccordée à la référence exacte. Douane M01 raccordée (création, lien, droits, mainlevée). Comptoir Relais V35 raccordé (réception, tri et remise). Caisse raccordée (déclaration, réception, contrôle et relecture de garde). Qualification API et PostgreSQL en lecture seule préparée pour le checkpoint M01 KM. Scan Hub, transition de remise et scan de prise en charge transitaire préparés sur le dossier exact. Harnais aval codé jusqu'au retrait V35 et contrôle de garde final ; workflow intégré en brouillon sur [#5461](https://github.com/SamyrFateh/komerce-backend/pull/5461). Prévol isolé et preuve staging encore requis. Recette staging après le checkpoint R1 certifié, sans rejeu. |
| S-A | À faire après R4. Cadrage B4 soumis à Opus avant le code. |
| S-B | À faire après S-A. Lecteurs L1–L5. |
| R5a | À faire après S-B. Pilotage, Alertes, Supervision, Commerce. |
| R5b | À faire après R5a. Commandes, Clients, Documents. |
| R5c | À faire après R5b. Finance, ECO, Sourcing, Catalogue, Stock, Administration. |
| G6 | À faire après R5c. 46 scénarios par processus et captures sur les 7 profils. |
| Bascule | Sur GO propriétaire après les preuves G6. |


### R1 — revue préventive M01 (05/12/2026)
Run 47559255806 : import des preuves et réconciliation du label réussis, aucune nouvelle mutation ; le retour PO inutile après étiquetage bloque sur la carte qui n'est plus projetée. En mode resume-labelled, ne refaire aucune impression ni navigation PO, reprendre directement le scan dans l'atelier. Vérifié contre le module Hub embarqué V44 gelé : deux disclosures distincts `#boxScan` et `#unitScan`, fermeture `seal` et vérification QR `verify-box` liées à la référence physique, navigation `hub-tab-focus` ou tuile `open` (pack et ship). Le dossier expose `effective_transport_rail` y compris dans le contenu emballé ; ne jamais déduire le groupe de `requested_transport_rail` nullable. C14 utilise `data-c14-reference`, `shipment-open`, `data-c14-select`, `data-c14-scan`, `shipment-attach` ; writer et relectures API/PG conservés. Après fill, conserver identifiants placement/scan ; après fermeture, dossier PACKED et custody ; après création expédition, rattachement et dispatch, conserver chaque état API/PG. Si un geste échoue après POST, arrêter et réconcilier ce checkpoint, jamais relancer aveuglément. Préflight statique effectué ; exécution native restante non certifiée. R4 : qualification doit attendre PO hub_received (non confirmed), contrôle caisse et acteurs distincts ; campagne complète aval à préparer sur #5461 avant écriture.

### R4 — exécution intégrée M01 KM (KZSJS56)

- Workflow : `.github/workflows/staging-v44-r4-m01-proof.yml`. Sur PR, prévol ciblé Jest + Chromium R4, aucune variable staging ni secret. Sur issue ouverte par le propriétaire, prévol obligatoire puis exécution sur le SHA exact de main au déclenchement (doit correspondre au runtime attesté). Aucun déploiement dans ce workflow.
- Après revue Opus, GO propriétaire, fusion et déploiement staging attesté seulement : titre exact `[staging-op] v44-r4-M01-KZSJS56 logistics` (qualification, scan Hub, remise, prise en charge, six étapes transport, cinq étapes douane/local, réception relais). R1 n'est jamais exécuté. L'artefact R1 15951105226 du run 47561881262 est contrôlé par métadonnées et SHA-256 avant extraction du seul rapport.
- Puis `[staging-op] v44-r4-M01-KZSJS56 pickup` : authentification OTP du client de recette marqué, seul write SQL exceptionnel dans une transaction locale `BEGIN READ WRITE` via le fixture canonique `preseedG6BuyerOtp` (aucun SMS/WhatsApp), retour vérifié en READ ONLY. Émission réelle dans « Mes retraits » et transfert du code uniquement en mémoire dans le même processus Chromium ; jamais dans les secrets GitHub, les logs, les captures ou les artefacts. Session ISSUED/OPEN préexistante = arrêt pour réconciliation, jamais de régénération implicite.
- Puis `[staging-op] v44-r4-M01-KZSJS56 cash` : reversement FINAL simulé, réception Finance et contrôle Admin. Nécessite trois acteurs distincts, le détenteur isolé M01 et une destination ACTIVE explicitement de test, KMF, sélectionnée par `vars.G6_V44_R4_CASH_TEST_DESTINATION_ID`. Ne pas créer de destination ni modifier un rattachement en rattrapage automatique. Aucune clôture de fonds mutualisés attribuée implicitement à M01.
- Les titres peuvent désigner une seule étape de `MODES` dans `scripts/recette/v44-r4-run-phase.js`. Aucun retry, y compris via « Re-run jobs » (run_attempt doit valoir 1). Au premier échec, conserver le manifest et les preuves réussies, réconcilier API/PG en lecture seule avant décision propriétaire sur le prochain mode. Une session V35 déjà ouverte exige une réconciliation spécifique : ne jamais réémettre/rejouer sans décision.
- Le verdict de chaque phase n'est PAS la certification globale. Consolider les trois manifestes, contrôler leur filiation, SHA, DB, historique et preuves après les gestes réels ; obtenir revue Opus. Aucune mutation staging effectuée lors de la préparation du candidat. La date de douane et les références de preuve utilisées sont des fixtures simulées, non des faits commerciaux réels.

#### Préqualification de garde R4

Avant la phase logistics, contrôle en lecture seule du montant de l'encaissement M01 isolé, destination finale KM de recette ACTIVE et pouvoirs de trois acteurs distincts. Mode autonome `prequalify-cash` possible ; aucun transfert, aucune réaffectation, aucun paiement. Contrôle répété automatiquement au début de logistics. Si refus : aucune avancée physique. La preuve réelle sur staging reste requise.

#### Consolidation de preuves R4

Issue propriétaire `[staging-op] v44-r4-M01-KZSJS56 consolidate`, corps strict sur trois lignes `logistics: <run_id>`, `pickup: <run_id>`, `cash: <run_id>`. Vérifie l'origine GitHub (workflow, acteur, run réussi sans retry, SHA identique, chronologie), SHA-256 des ZIP, manifestes complets, chaque rapport et filiation R1, remise, acteurs, session consommée, montant, dépôt et solde final. Aucun accès DB ni identifiant staging dans l'étape de consolidation. Produit `V44_R4_M01_EVIDENCE_CONSOLIDATED_REVIEW_REQUIRED`, jamais GO production. Les runs partiels repris individuellement nécessitent une réconciliation/revue dédiée ; le consolidateur refuse de les déclarer complets automatiquement.
