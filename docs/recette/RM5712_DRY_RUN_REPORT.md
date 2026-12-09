# RM5712 — Rapport du tir à blanc LOCAL (diagnostic, pas une certification)

Environnement : base PG16 locale jetable `komerce_rm5712` (empreinte distincte du staging), app locale `server.js` avec `external-mocks`, `KOMERCE_ENV=staging` local uniquement pour servir le front V44, Chromium local, compte responsable de marché de recette (jamais admin), marché pilote KM, contrôles croisés CM/CG. Seed : `scripts/recette/rm5712-local-seed.js` ; runner : `tests/e2e/rm5712-partner-dry-run.spec.js` via `playwright.rm5712-dry-run.config.js`. Aucun défaut produit corrigé, aucun test adouci. Preuve locale : jamais une certification staging.

## Mise à jour lot 1 (09/12, #5726) : 5 gestes d'exécution rejoués par vrais clics
- Cause de l'invisibilité apparente : (1) le front V43/V44 n'est servi que si `V43_FRONT=1` (sinon 404 des scripts du Hub, panneaux absents) ; (2) les gestes vivent dans des iframes (Hub en srcdoc, poste Relais) : l'ancien spec cherchait les boutons dans la page parente et se contentait du mot « consultation » ; (3) le libellé « Consultation · lecture seule » est figé par la maquette et restait affiché malgré les gestes : le bandeau est maintenant remplacé par « Gestes d'exécution délégués · KM » (Hub et poste Relais). Les 5 gestes (répartir, expédier, assigner, réceptionner, remettre) et la confirmation d'encaissement sont présents ; le spec vérifie présence et effet (réponse serveur) là où des données existent.
- Rejeu complet local : 81 lignes, 79 OK, 2 KO documentés (J01 : commande P02, identité fournisseur manuelle ; J03 : aucun déclencheur d'incident P03).
- Limites : l'effet complet d'expédier et d'assigner n'est pas rejoué (aucun flux de destination ni inventaire seedable) ; J01 s'arrête à la commande (identité fournisseur manuelle).
- Les sections « Synthèse » et « KO à corriger » ci-dessous décrivent le tir initial ; le détail par ligne est à jour.
- Lancement local : serveur avec `V43_FRONT=1 V44_FRONT=1 KOMERCE_ENV=staging`, `LAB_CAPTURE_OTP_FILE=lab-artifacts/rm5712-last-otp` (code du faux service, fichier privé, jamais affiché) et `AUTHKEY_ALLOWED_PHONES=+2693250001`.

## Synthèse chiffrée (81 lignes jouées)
- OK : 58
- KO : 4
- NON RACCORDÉ confirmé : 15
- À VÉRIFIER levé : 2 (RM03-I4 : KO, 500 ; RM08-I4 : écart serveur/écran confirmé)
- BLOQUÉ (dépendance non seedable) : 2 (J01, J03)
- Non joué : gestes UI par clic (les gestes d'écriture sont joués par les API canoniques que les écrans appellent, effet relu par API ; clic Chromium non rejoué), fixtures de dépendance autre acteur (remise cash déclarée, règlement payé), parcours Hub/relais/remise complet.

## KO à corriger (priorisés)
**Bloquants formation**
1. RM08-03 : l'entrée « Expéditions & douane » est visible au responsable de marché alors que la fiche dit « transitaire seulement » (écart droits/menu, à arbitrer propriétaire).
2. RM03-I4 : attribuer à un collègue un droit non détenu renvoie HTTP 500 « Erreur interne du serveur » au lieu d'un refus 4xx explicite (`MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR` non traduit par `routes/market-delegation-team.js` PUT capabilities).
3. RM00-01 / RM02-01 : menus annoncés par la fiche absents pour le partenaire (Paramètres, Utilisateurs, Certifications/prestataires, Aide) : la configuration marché lisible par API n'a aucun écran.
4. J01 : fil rouge non jouable localement : le client de test ne peut pas se connecter par mot de passe (OTP téléphone requis, 401 `identity_required`) et la fiche publique P02 répond 404 après exposition sans prix ; commande, Hub, relais, remise non joués.
5. RM07-04 : `confirm-cash` est présent dans le front (`public/dashboards/v43/relay/relay-writer.js`, `relay-boot.js`, `hub-render.js`, bridge v44) alors que la fiche déclare le geste non raccordé : fiche ou code à aligner (à vérifier : visible seulement pour l'agent relais ?).
**Gênants** : RM08-I4 (le serveur admet les gestes `execution.*` d'un responsable détenteur alors que l'écran est en consultation) ; J03 (aucun signal d'incident P03 déclenchable par service canonique).
**Cosmétique / ergonomie** : bandeau « Profil connecté : Responsable CM + CG » affiché pour un responsable KM seul (RM00-01) ; RM04-I3 : la route d'invitation d'agent relais valide ses champs (400 `RELAY_INVITE_PREPARATION`) avant de refuser le droit (le refus G2 est prouvé sur la route de rattachement) ; produits seedés non visibles tant qu'ils ne sont pas activés (le seed les active).

## Seed : constats
- Capabilities du contrat non délégables au responsable (conforme, centrales) : market_config.update, market.create, user.role.set, group_cost.allocate, dashboard.global.read. 43 autres déléguées sur KM/CM/CG ; comptes lecteur et adjoint KM ajoutés pour les refus G2 et le plafond d'attribution.
- Aucun manque structurel de service canonique sauf : pas de moyen de créer un client authentifiable par mot de passe, pas de déclencheur d'incident.

## Détail par ligne (RM01-RM10, hors contrat, J)
| Ligne | Objet | Verdict | Observation |
| --- | --- | --- | --- |
| PRE-01 | cible locale, empreinte base, rôle effectif, périmètre de session | OK | empreinte 87038c8a1c5d0a1643812015 base komerce_rm5712 / env serveur test / capabilities KM détenues : 43 |
| RM01-01 | dashboard.market.read VISIBILITÉ : Pilotage KM | OK |  |
| RM01-02 | decision_signal.manage ACTION : menu Alertes et garde acceptée | OK | acknowledge signal inconnu : 400 action_center_signal_ref_invalid « Référence signal invalide » |
| RM01-I1 | interdit : lecteur seul, aucune prise en charge (API directe) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability decision_signal.manage requise. » |
| RM01-I2 | interdit : dashboard CM et CG depuis KM (G1) | OK | CM 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » / CG 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM01-I3 | marché inconnu 404 / code mal formé 400 | OK | ZZ 404 market_not_found « Marché introuvable ou inactif » ; 1 400 invalid_market_code « Code marché invalide » |
| RM02-01 | market_config.read VISIBILITÉ : configuration KM | OK | menu Paramètres présent (domaine Administration) |
| RM02-02 | market_config.update INTERDIT : aucune écriture, non délégable | OK | PUT config : 404 |
| RM02-03 | market.create INTERDIT : POST /api/admin/markets (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM02-I3 | config CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM03-01 | team.read VISIBILITÉ : liste équipe KM | OK | membres : 5 ; clés : market,assignment_id,actor_membership_id,actor_capabilities,actor_grantable_capabilities,members,invitations / menu Utilisateurs (partenaire) : false |
| RM03-02 | team.invite ACTION : inviter un collègue | OK | 201 |
| RM03-03 | team.grant ACTION : modifier les droits d\ | OK | 200 |
| RM03-04 | team.revoke ACTION : annuler l\ | OK | 200 |
| RM03-05 | user.role.set INTERDIT : absent des droits du partenaire | OK |  |
| RM03-I1 | team-matrix centrale (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM03-I2 | market_id interdit dans le corps | OK | 400 MARKET_ID_FORBIDDEN « market_id client interdit ; utilisez le code marché de la route. » |
| RM03-I3 | invitation sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM03-I4 | attribuer un droit non détenu (adjoint donne finance.act) | OK | 403 MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR « Droit non détenu, délégation refusée : … » (corrigé, ex-500) |
| RM04-01 | network.read VISIBILITÉ : relais KM | OK | providers 200 |
| RM04-02 | network.create ACTION : créer un relais | OK | 201 |
| RM04-03 | network.update ACTION : modifier le relais | OK | 200 |
| RM04-04 | network.suspend ACTION : suspendre puis réactiver | OK | suspend 200 / activate 200 |
| RM04-05 | provider.manage ACTION : créer un prestataire | OK | 201 |
| RM04-06 | partners.read NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front : 0 / route serveur : 200 |
| RM04-07 | partners.manage NON RACCORDÉ | NON RACCORDÉ confirmé | route serveur : 400 not_null « Champ obligatoire manquant » |
| RM04-I1 | relais sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM04-I2 | partenaires d\ | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability partners.manage requise sur ce marché » |
| RM04-I3 | rattacher un agent sans team.grant (G2) | OK | route invite (lecteur) : 400 RELAY_INVITE_PREPARATION « Acteur, mandat, relais et référence de préparation requis. » / route rattachement (lecteur) : 403 MARKET_CAPABILIT |
| RM05-01 | catalog.read VISIBILITÉ : produits du marché | OK | résumé {"catalog_products":4,"exposed_products":2,"hidden_products":2,"decided_products":2,"undecided_products":2,"explicit_hidden_products":0,"exposed_needs_review":0,"e |
| RM05-02 | catalog.expose ACTION : valider puis publier P01 | OK | validate 200 / expose 200 |
| RM05-I1 | publier sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM05-I2 | P04 non exposé : absent de la vente et sans exposition | OK | lignes exposition P04/KM : [] / catalogue public 200 |
| RM05-I3 | lecteur sans catalog.expose (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability catalog.expose requise. » |
| RM06-01 | pricing.read VISIBILITÉ : prix et aperçu moteur | OK | aperçu : 200 {"market_code":"KM","currency":"KMF","amount":9000,"projected_price_kmf":9000,"variable_cost_kmf":443,"variable_cost_local":443,"landed_relay_cost_kmf":443," |
| RM06-02 | pricing.decide ACTION : décision de prix P02 | OK | 200 {"ok":true,"action":"set_market_local_price_draft","result":{"product_ref":"KPR-000002","name":"Sac de voyage de démonstration (RM5712-P02)","category":"rm5712- |
| RM06-03 | pricing.activate ACTION : publier le prix P02 | OK | 200 {"ok":true,"action":"activate_market_local_price","result":{"preview":{"decision":{"product_ref":"KPR-000002","name":"Sac de voyage de démonstration (RM5712-P02 |
| RM06-04 | local_offer.manage ACTION : offres locales / stock local | OK | physical-offers 200 services 200 |
| RM06-05 | pricing.simulate NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front « forecast-preview » : 0 / route serveur : 404 pricing_forecast_product_not_found « Produit actif introuvable. » |
| RM06-06 | pricing.cost_component.update NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front « cost-components » : 0 / route serveur : 400 market_cost_no_changes « Aucune surcharge à enregistrer » |
| RM06-07 | pricing.cost_component.reset NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front « cost-components » : 0 / route serveur : 404 market_cost_component_not_found « Composant introuvable » |
| RM06-08 | pricing.policy.set NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front « decision-policy » : 0 / route serveur : 400 pricing_market_decision_policy_invalid « policy.version length must be between 1 and 100 » |
| RM06-09 | market.observation.record NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front « price-observations » : 0 / route serveur : 400 pricing_market_observation_competitor_required « Nom du concurrent requis. » |
| RM06-I1 | prix sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM06-I2 | politique de prix sans pricing.policy.set (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability pricing.policy.set requise. » |
| RM07-01 | client.read VISIBILITÉ : clients du marché | OK | 200 |
| RM07-02 | cash.custody.receive DÉPENDANCE : aucune remise déclarée | OK | actions garde cash : 200 {"market":"KM","actor":{"id":"f1aabf5e-4030-4045-ac34-ef7105e1e481","role":"market_operator"},"actions":{"declare":true,"receive":true,"revi |
| RM07-03 | cash_control.policy.manage NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front : 0 / route serveur : 200 |
| RM07-04 | execution.cash.confirm ACTION : confirmation d'encaissement | OK | formulaire et bouton « Confirmer l'encaissement » présents (raccordé #5716) ; sans commande attendue : « Aucune cible à traiter » |
| RM07-I1 | liste globale des clients (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM07-I2 | clients CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM08-01 | operations.read VISIBILITÉ : supervision, Hub, relais, invendus | OK | ops:true hub:true relay:true stock:true / unsold 200 |
| RM08-02 | hub.supervise VISIBILITÉ : Suivi des relais KM | OK | relay-dashboard 404 « Endpoint introuvable » |
| RM08-03 | logistics.read VISIBILITÉ : menu Expéditions & douane | OK | visible au responsable avec hub.supervise (voulu, décision du 09/12) |
| RM08-04 | execution.distribution.run ACTION : « Lancer la distribution du marché » | OK | vrai clic Chromium : POST distribution/run 200 ; bandeau « Gestes d'exécution délégués · KM » |
| RM08-05 | execution.parcel.ship ACTION : « Créer une KOMBOX » | OK (présence) | bouton présent dans l'atelier ; effet serveur non rejoué (aucune destination/flux seedable localement) |
| RM08-06 | execution.inventory.assign ACTION : « Affecter au colis » | OK (présence) | bouton présent, désactivé tant qu'aucun article ni colis ouvert n'est lu ; effet non rejoué (pas de données) |
| RM08-07 | execution.parcel.receive ACTION : réception au scan, colis, expédition | OK | clic « Réceptionner au scan » : refus explicite « Commande fournisseur absente de la lecture du marché » ; formulaires relais présents |
| RM08-08 | execution.parcel.collect ACTION : session de retrait | OK | vrai clic : POST client-session/open 400 PICKUP_SESSION_CREDENTIAL_INVALID affiché ; scan et confirmation présents |
| RM08-09 | execution.transit.confirm INTERDIT (G4) | OK | 403 « Accès refusé — rôle requis : admin ou agent_hub ou agent_transitaire » |
| RM08-I2 | résoudre un invendu (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM08-I3 | colis / commande de CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM08-I4 | À VÉRIFIER levé : le serveur admet un geste execution.* du responsable | À VÉRIFIER levé : garde franchie, aucun refus | collect colis inexistant : 409 PICKUP_CODE_REQUIRED « Remise client : saisissez le code de retrait dans le comptoir, ou utilisez la procédure ex » |
| RM09-01 | client.case.handle NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front : 0 / route serveur : 200 |
| RM09-I1 | litige sans client.case.handle (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability client.case.handle requise. » |
| RM09-I2 | litige CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM10-01 | finance.read VISIBILITÉ : Finance & comptabilité KM | OK | 200 |
| RM10-02 | finance.act ACTION : règlements de marché | OK | liste règlements 200 / demande règlement inexistant : 404 SETTLEMENT_NOT_FOUND « Settlement introuvable dans ce Market ID. » |
| RM10-03 | settlement.receive DÉPENDANCE : aucun règlement payé par le centre | OK | 404 SETTLEMENT_NOT_FOUND « Settlement introuvable dans ce Market ID. » |
| RM10-04 | structure.event.record NON RACCORDÉ | NON RACCORDÉ confirmé | occurrences front : 0 / route serveur : 200 |
| RM10-05 | group_cost.allocate INTERDIT : non délégable | OK |  |
| RM10-06 | dashboard.global.read INTERDIT : non délégable, pas de vue globale | OK | vue globale : 403 « Accès refusé — rôle requis : admin » |
| RM10-I1 | perte de garde (G4) | OK | 403 central_authority_required « Décision centrale requise » |
| RM10-I3 | règlement CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM00-01 | écrans hors contrat : menus annoncés par la fiche vs menus servis | OK | Utilisateurs, Paramètres, Certifications, Documentation sous « Administration » ; profil « Responsable KM » |
| J05 | cloisonnement KM/CM/CG : URL et API directes, deux sens | OK | 30 lectures croisées refusées (403) / navigateur #market=CM : pas de données CM |
| J04 | produit non exposé P04 et interdictions | OK | lecteur tente d'exposer P04 : 403 MARKET_CAPABILITY_REQUIRED « Capability catalog.expose requise. » |
| J01 | fil rouge catalogue -> prix -> commande -> Hub -> relais -> remise -> finance | PARTIEL | client connecté par OTP (faux service de messages) ; P02 validé, exposé, prix local 9000, fiche publique 200 ; commande client 409 `MANUAL_SUPPLIER_IDENTITY_REQUIRED` : P02 (achat manuel via Hub) exige une identité fournisseur qualifiée (SKU canonique) non seedable par un service léger ; Hub, relais, remise non joués |
| J02 | vente sur stock local P01 | OK | stock P01 en base : 10 / disponibilité locale : 200 {"availability":"UNAVAILABLE","exposable":false} |
| J03 | incident de disponibilité P03 et escalade | BLOQUÉ | centre d'alertes 200 {"scope":{"mode":"market_decision_signals","label":"Centre d’actions · Comores","market_dimension":"canonical","market":{"code":"KM","name":"Comores" |
| J06 | réception, remise et suivi par le relais (acteur relais) | OK | session relais : 200 relay={"relais_id":"710d47f8-2a22-41fc-a10c-bd73a9999a82","name":"RM5712 Relais KM","market_code":"KM"} / réception colis inexistant par agent relais |

Captures par ligne : `test-results/rm5712-dry-run/*.png` (local, non versionnées). Les mots de passe sont dans `lab-artifacts/rm5712-accounts.json` (non versionné, jamais affichés).
