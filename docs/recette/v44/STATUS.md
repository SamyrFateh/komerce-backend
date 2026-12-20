# STATUS — V44

Référence gelée `ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc`. [Feuille de route et décisions](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7434558727).

| Lot | État |
|---|---|
| R0 | Fusionné [#5442](https://github.com/SamyrFateh/komerce-backend/pull/5442), staging `e1dbacd`, empreinte et navigation vérifiées. |
| R1 | PASS technique historique sur KZSJS56 dans [47561881262](https://github.com/SamyrFateh/komerce-backend/actions/runs/47561881262). Raccord Hub C4/C5 et réception du nouveau M01 fusionné dans [#5484](https://github.com/SamyrFateh/komerce-backend/pull/5484). |
| R4 | Pilotes et rendu V44 en revue dans [#5461](https://github.com/SamyrFateh/komerce-backend/pull/5461) et [#5485](https://github.com/SamyrFateh/komerce-backend/pull/5485). Le [handoff du nouveau M01 KM](HANDOFF-M01-KM.md) détaille les preuves, le raccord aval et les étapes encore ouvertes. |
| S-A | À faire après R4. Cadrage B4 soumis à Opus avant le code. |
| S-B | À faire après S-A. Lecteurs L1–L5. |
| R5a | À faire après S-B. Pilotage, Alertes, Supervision, Commerce. |
| R5b | À faire après R5a. Commandes, Clients, Documents. |
| R5c | À faire après R5b. Finance, ECO, Sourcing, Catalogue, Stock, Administration. |
| G6 | À faire après R5c. 46 scénarios par processus et captures sur les 7 profils. |
| Bascule | Sur GO propriétaire après les preuves G6. |


### R1 — revue préventive M01 (05/12/2026)
Run 47559255806 : import des preuves et réconciliation du label réussis, aucune nouvelle mutation ; le retour PO inutile après étiquetage bloque sur la carte qui n'est plus projetée. En mode resume-labelled, ne refaire aucune impression ni navigation PO, reprendre directement le scan dans l'atelier. Vérifié contre le module Hub embarqué V44 gelé : deux disclosures distincts `#boxScan` et `#unitScan`, fermeture `seal` et vérification QR `verify-box` liées à la référence physique, navigation `hub-tab-focus` ou tuile `open` (pack et ship). Le dossier expose `effective_transport_rail` y compris dans le contenu emballé ; ne jamais déduire le groupe de `requested_transport_rail` nullable. C14 utilise `data-c14-reference`, `shipment-open`, `data-c14-select`, `data-c14-scan`, `shipment-attach` ; writer et relectures API/PG conservés. Après fill, conserver identifiants placement/scan ; après fermeture, dossier PACKED et custody ; après création expédition, rattachement et dispatch, conserver chaque état API/PG. Si un geste échoue après POST, arrêter et réconcilier ce checkpoint, jamais relancer aveuglément. Préflight statique effectué ; exécution native restante non certifiée. R4 : qualification doit attendre PO hub_received (non confirmed), contrôle caisse et acteurs distincts ; campagne complète aval à préparer sur #5461 avant écriture.

### R4 — référence historique KZSJS56

Les titres et procédures ci-dessous décrivent le harnais historique. La décision propriétaire 7445293754 réserve la campagne à une commande fraîche. Le [handoff à jour](HANDOFF-M01-KM.md) s’applique à la reprise.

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


### Gouvernance avant promotion V44 — 20/12/2026

- Responsable : Work (GPT). Mandat propriétaire/Opus : [#5427](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7890326240). État : mandat reçu, inventaire et qualification à réaliser.
- Inventaire initial déclaré : 64 fichiers applicatifs sans signal de test, 86 tests liés en échec, 26 sous-déclarations headers ↔ SQL. Rapprocher les preuves historiques, distinguer défauts produit et tests obsolètes, justifier individuellement les cas sans test dans `## Tests` de la PR.
- Intégrer et vérifier les corrections Sonnet des trois services de leases, du rattachement economic-eco-journey et du résidu C04 ; régénérer les projections par script.
- Préflight complet contre main obligatoire avant merge ; aucune exemption, allowlist ou baseline silencieuse, aucun --no-verify. Préserver les acquis P16/M06. Sonnet conserve la responsabilité du lot fonctionnel M06-sur-P16 et de la livraison A–D. Aucun merge ni déploiement sans qualification et GO propriétaire.
