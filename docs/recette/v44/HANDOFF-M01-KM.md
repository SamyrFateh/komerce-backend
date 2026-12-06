# Handoff V44 · nouveau M01 KM

La [décision propriétaire](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7445293754) demande une commande KM fraîche sur un parcours intégralement V44, avec des preuves Chromium, API et PostgreSQL reliées aux mêmes objets. KZSJS56 reste un antécédent. Son [rapport R1](https://github.com/SamyrFateh/komerce-backend/actions/runs/47561881262) documente le parcours antérieur. Toute reprise métier de cette commande est hors mandat.

## État au 6 décembre 2026

| Préalable | Candidat et décision | Preuves acquises |
| --- | --- | --- |
| 1 — Hub R1 | [#5484 fusionnée](https://github.com/SamyrFateh/komerce-backend/pull/5484), main vérifié à `d5407be9bde117e79650f4a67cb524c3b0c0a354` | [Required verdict vert](https://github.com/SamyrFateh/komerce-backend/actions/runs/47570722928). Réception, contrôle et autorisations C4/C5 bornés au dossier actif. |
| 2 — Expéditions et Comptoir Relais V44 | [#5461](https://github.com/SamyrFateh/komerce-backend/pull/5461), brouillon `f68a93712773c033f737b6cac6b1865c70703f88`, revue propriétaire attendue | [Required verdict vert](https://github.com/SamyrFateh/komerce-backend/actions/runs/47625007355), 6 scénarios Chromium isolés, 135 tests ciblés sur le correctif du build V43, prévol 24/24 du correctif. Rendu V44 des postes, contrats serveur réutilisés. |
| 3 — Pilotes G6 Boutique, Relais et Hub | [#5485](https://github.com/SamyrFateh/komerce-backend/pull/5485), brouillon empilé sur `wip/v44-r4`. Dernier candidat fonctionnel `268e996609976703c31fa2d4efe7171d4e0c61eb`. | Boutique, cash relais, Hub jusqu’au départ. 156 tests unitaires ciblés sur le dernier delta Hub, 39 tests ciblés et prévol 34/34 pour le point de passage frais. Verdict officiel et revue du candidat encore attendus. |

Maquette gelée `ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc`. La recette réelle de la nouvelle commande, le déploiement du candidat et l’attestation de staging restent à faire. Aucune écriture staging pour ce nouveau M01 n’a été exécutée.

## Reprendre l’aval R4

Le mode opt-in `G6_V44_M01_NATIVE` du pilote G6 couvre la Boutique, le cash relais, puis le Hub de la préparation de la PO jusqu’à `hub_ready` avec KomBox `DISPATCHED`. La ligne d’achat ouverte doit être présente après encaissement. La confirmation simulée exige quantité, prix et devise projetés par le serveur. L’autorisation de règlement exige un acteur habilité et une relecture attestant zéro paiement fournisseur externe et zéro règlement.

1. Partir de `test-results/g6-dynamic-checkpoints/HUB_SHIPMENT.json` et du rapport associé `test-results/g6-hub-shipment/report.json`. Le premier porte `r4_checkpoint`, qui lie la commande, la PO, la KomBox, le colis, l’allocation et l’expédition. Le rapport de départ est lié par SHA-256. Le lecteur `scripts/recette/v44-r4-m01-checkpoint.js` contrôle ce format et permet la qualification API/PG en lecture seule.
2. Relier le workflow R4 à un artefact authentifié du nouveau run Hub. Vérifier les métadonnées GitHub, le run, l’acteur propriétaire, le verdict, `run_attempt=1`, le SHA et l’empreinte DB avant de consommer le point de passage. La qualification fraîche attend `G6_V44_R4_FRESH_CHECKPOINT`, `G6_V44_R4_FRESH_DEPARTURE_REPORT`, `G6_V44_R4_FRESH_SOURCE_RUN` et `G6_CANONICAL_DB_FINGERPRINT`. Elle reste bornée au mode `qualify`. L’intégration du téléchargement contrôlé de l’artefact et l’activation du workflow frais restent à faire.
3. Adapter les phases mutantes de `.github/workflows/staging-v44-r4-m01-proof.yml` et des scripts `scripts/recette/v44-r4-*.js` à l’identité issue de ce point de passage. Sont concernés le runner de phases, les contrats de transport et de douane, la réception et le tri relais, le retrait V35 et sa fixture OTP, la caisse et le consolidateur. Dériver les références de preuve de la commande fraîche. Conserver les gardes d’acteur, d’origine, de périmètre, de statut et d’identité des objets. Les entrées historiques KZSJS56 sont hors campagne.
4. Ajouter les oracles transverses en lecture seule sur la même référence. Vérifier notifications enregistrées et émises, documents, ECO, journal financier et cohérence des projections Commandes, Finance, Relais et Pilotage. Recueillir les rapports de phase et consolider leur filiation.

## Ordre de recette et de revue

1. Obtenir les revues propriétaire et les verdicts CI des PR dans l’ordre #5461 puis #5485. Après fusion de #5461, vérifier le ciblage de #5485 vers `main`, la présence du correctif #5484 dans l’arbre candidat et relire le diff exact avant fusion.
2. Attester le SHA et la base réellement servis par Railway staging. Geler `main` pendant la campagne. Faire la préqualification en lecture seule des acteurs, droits, affectation Relais et destination de garde cash KM de recette ACTIVE. Soumettre cette préqualification au propriétaire avant la première écriture. La qualification R4 liée au départ Hub vient ensuite, une fois la commande et son point de passage produits.
3. Exécuter le nouveau M01 par phases et issues du propriétaire, chacune en tentative 1 et revue par Opus avant écriture. Arrêter au premier échec, conserver les preuves déjà obtenues et réconcilier API/PG avant toute décision de reprise. Garder l’OTP de recette borné au client marqué. Les codes restent en mémoire, hors traces et rapports.
4. Consolider le M01 et relancer **Full Chromium sur le même SHA staging attesté** pour les non-régressions. La certification et la bascule relèvent des décisions de revue et du propriétaire.

## Delta d’intégration du parcours frais — 6 décembre

Le runner R4, le workflow, la garde OTP et le consolidateur utilisent désormais le checkpoint HUB_SHIPMENT authentifié du même run, du même SHA et de la même base. Le titre propriétaire `[staging-op] v44-r4-fresh-M01-KM <phase>` sélectionne `qualify`, `logistics`, `pickup`, `cash` ou `consolidate` ; chaque phase importe l’artefact source (corps `hub_run: <id>`), sans référence historique. Pour la consolidation, ajouter les trois lignes `logistics: <id>`, `pickup: <id>`, `cash: <id>`. Les rapports sont liés au checkpoint, au run source et au digest du rapport de départ. KZSJS56 n’est plus un déclencheur du workflow R4. La date de douane simulée et la destination cash active de recette doivent être définies explicitement via `G6_V44_R4_CUSTOMS_DATE` et `G6_V44_R4_CASH_TEST_DESTINATION_ID` avant la phase logistique. Le runner refuse les entrées absentes avant écriture. Aucune campagne n’a été lancée.

**À valider avant départ :** CI officielle sur les arbres convergés (#5461 puis #5485), revue indépendante Opus de M01 entier, contrôle des oracles transverses (notifications, documents, ECO, Finance, projections inter-profils), attestation staging et préqualification avant la création de la commande. Le raccordement du runner ne constitue pas une preuve réelle. Ne pas rejouer KZSJS56, ne pas lancer de M01 ni Full Chromium avant GO propriétaire.
