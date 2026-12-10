# RM5712 — Rapport du tir à blanc LOCAL (diagnostic, pas une certification)

Environnement : base PG16 locale jetable `komerce_rm5712` (empreinte distincte du staging), app locale `server.js` avec `external-mocks`, `KOMERCE_ENV=staging` local uniquement pour servir le front V44, Chromium local, compte responsable de marché de recette (jamais admin), marché pilote KM, contrôles croisés CM/CG. Seed : `scripts/recette/rm5712-local-seed.js` ; runner : `tests/e2e/rm5712-partner-dry-run.spec.js` via `playwright.rm5712-dry-run.config.js`. Aucun défaut produit corrigé, aucun test adouci. Preuve locale : jamais une certification staging.

## Second tir à blanc (10/12) : vrais clics, 10 nouveaux écrans, J01 et J03
- Base reconstruite à neuf (schéma + `ci-db-bootstrap`), seed rejoué deux fois (idempotent), serveur `V43_FRONT=1 V44_FRONT=1 KOMERCE_ENV=staging` avec mocks externes ; limiteurs de débit désactivés en local (`DISABLE_RATE_LIMIT=1`, hors production) pour ne pas bloquer la rafale de connexions du tir. Aucun défaut produit corrigé, aucun test adouci.
- Résultat : **81 lignes, 79 OK, 2 KO** (RM04-07, J01). Objectif 81/81 non atteint : deux défauts produit bloquants.
- Dont 10 lignes « OK (API seule) » : le geste n'a aucun écran, donc aucun clic possible ; elles comptent comme des défauts d'écran (voir ci-dessous), pas comme des preuves de clic.
- Vrais clics Chromium en écriture : exposition catalogue (RM05-02), 5 écrans Prix et économie (RM06-05 à 09), politique de caisse (RM07-03), litige client (RM09-01), charge de structure (RM10-04), lancement de distribution (RM08-04), encaissement par l'agent relais, ouverture de session de retrait et scan (J01). Création de partenaire (RM04-07) : clic joué, refusé par le serveur.
- Les 10 nouveaux écrans (#5728, #5729, #5730) : RM04-06, RM06-05, RM06-06, RM06-07, RM06-08, RM06-09, RM07-03, RM09-01, RM10-04 fonctionnent ; RM04-07 échoue (voir bloquant 1).

### Seed complété (`scripts/recette/rm5712-local-seed.js`)
- Ajoutés par services canoniques : stock local KM de P01 et P03 (`local-stock-service`), stock produit de P03, trois composants de coût globaux (`cost-component-admin-service`), droits de lecture `network.read`, `finance.read`, `client.read`, `pricing.read` et `execution.cash.confirm` (plafonné) aux seuls comptes RM5712 de l'agent Hub et de l'agent relais ; image de P02 posée après activation (l'ancien ordre donnait 404).
- Fournisseur qualifié pour P02 : **non seedable, documenté**. `MANUAL_SUPPLIER_IDENTITY_REQUIRED` vient de `services/checkout-qualified-supplier-guard.js` : il faut une identité de commande fournisseur humaine sur un SKU, résolue par la chaîne canonique (capture, résolution fantôme, unité canonique, politique de continuité et approbation) ; aucun service unique ne la crée. `procurement_supplier_id` n'est posable qu'à la création du produit et la création de fournisseur n'existe que par route HTTP admin. Rien n'a été forcé en SQL.
- Incident P03 : déclenché au moment du tir (commande client réelle, `updateOrderItemAvailabilityDetails`, `createProductReturnRequest`), car il dépend du prix local posé par le responsable.
- Colis ouverts et inventaire Hub pour « Créer une KOMBOX » et « Affecter au colis » : `inventory-service.receiveItem` crée un article reçu (visible dans la liste du Hub), mais « Créer une KOMBOX » reste inactif sans flux d'expédition ; effets de expédier et assigner non rejoués (limite).

## Défauts produit trouvés (non corrigés), par priorité
**Bloquants**
1. RM04-07 : créer un partenaire depuis l'écran échoue, POST `/api/admin/partners` 400 `not_null` sur la colonne `island` (le formulaire n'a pas de champ île).
2. J01 / P02 : aucun bouton « Exposer » pour P02 (« Corridor à confirmer ») et commande client refusée 409 `MANUAL_SUPPLIER_IDENTITY_REQUIRED` : le fil rouge de la fiche (approvisionnement manuel Hub) n'est pas jouable.
3. J01 / remise : un article du stock local ne peut pas être remis. Le scan de la session de retrait répond 409 `PICKUP_SESSION_ITEM_OUT_OF_SCOPE` (l'identité d'unité attendue est le code physique du SKU, créé seulement à la réception d'un bon d'achat Hub) et « Confirmer la remise » reste inactif.
4. Dix gestes sans écran (clic impossible, API seule) : inviter, modifier les droits, annuler une invitation (Équipe & accès en lecture seule), créer, modifier, suspendre un relais, créer un prestataire (Réseau & relais), décider et activer un prix local (bouton « Ouvrir ↗ » du Catalogue désactivé), prendre en charge un signal (aucun signal généré).
5. Réception du stock local au relais : aucun écran V44, seule la route `local-relay-receipt` existe (l'ancien espace canonique la porte).

**Gênants**
- Poste relais : montant à encaisser affiché « [object Object] » ; la liste des commandes à encaisser est vide pour le responsable (compte avec `execution.cash.confirm`) alors que l'agent relais en voit une (observé en exploration).
- RM08-I4 : le serveur admet les gestes `execution.*` d'un responsable détenteur ; RM08-02 : `/api/relay-dashboard` répond 404.
- Un litige client ou une rupture n'alimentent pas le centre d'actions (J03).
- Validation de revue du catalogue : aucun bouton « Valider » dans l'écran.

**Cosmétique et ergonomie**
- Catalogue, « Autres actions » : une ligne « Exposer » et une ligne « Masquer » par produit (deux lignes identiques par produit), avec boîte de confirmation du navigateur.
- Poste relais : scanner « En pause · reprendre le scan » après activation ; le bouton de validation du scan est ambigu entre Réception et Remise.
- Aucun écran du responsable n'indique pourquoi un geste est absent (p. ex. P02 sans bouton).

## Limites du tir
- Commandes client passées par l'API avec session OTP (le geste client n'est pas un geste du responsable) ; réception du stock local et validation de revue par API faute d'écran.
- Effets de expédier et d'assigner non rejoués (pas de flux Hub seedable) ; règlement payé par le centre et remise cash déclarée non rejoués (dépendance autre acteur).
- Preuve locale : jamais une certification staging.

## Détail par ligne (81 lignes)
| Ligne | Objet | Verdict | Observation |
| --- | --- | --- | --- |
| PRE-01 | cible locale, empreinte base, rôle effectif, périmètre de session | OK | empreinte da50be0270acc0ee35187a60 base komerce_rm5712 / env serveur test / capabilities KM détenues : 43 |
| RM01-01 | dashboard.market.read VISIBILITÉ : Pilotage KM | OK |  |
| RM01-02 | decision_signal.manage ACTION : menu Alertes et garde acceptée | OK (API seule : aucun écran) | aucun signal ouvert sur le marché : l'écran Alertes n'a rien à prendre en charge, geste joué par l'API faute de signal ; geste joué par l'API (seul chemin) / acknowledge signal inconnu : 400 action_center_signal_ref_invalid « Réfé |
| RM01-I1 | interdit : lecteur seul, aucune prise en charge (API directe) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability decision_signal.manage requise. » |
| RM01-I2 | interdit : dashboard CM et CG depuis KM (G1) | OK | CM 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » / CG 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM01-I3 | marché inconnu 404 / code mal formé 400 | OK | ZZ 404 market_not_found « Marché introuvable ou inactif » ; 1 400 invalid_market_code « Code marché invalide » |
| RM02-01 | market_config.read VISIBILITÉ : configuration KM | OK | menu Paramètres présent : true |
| RM02-02 | market_config.update INTERDIT : aucune écriture, non délégable | OK | PUT config : 404 |
| RM02-03 | market.create INTERDIT : POST /api/admin/markets (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM02-I3 | config CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM03-01 | team.read VISIBILITÉ : liste équipe KM | OK | membres : 5 ; clés : market,assignment_id,actor_membership_id,actor_capabilities,actor_grantable_capabilities,members,invitations / menu Utilisateurs (partenaire) : true |
| RM03-02 | team.invite ACTION : inviter un collègue | OK (API seule : aucun écran) | écran « Équipe & accès » en lecture seule : aucun bouton d'invitation ; geste joué par l'API (seul chemin) / 201 |
| RM03-03 | team.grant ACTION : modifier les droits d\'un membre | OK (API seule : aucun écran) | écran « Équipe & accès » en lecture seule : aucun bouton de modification des droits ; geste joué par l'API (seul chemin) / 200 |
| RM03-04 | team.revoke ACTION : annuler l\'invitation | OK (API seule : aucun écran) | écran « Équipe & accès » en lecture seule : aucun bouton d'annulation d'invitation ; geste joué par l'API (seul chemin) / 200 |
| RM03-05 | user.role.set INTERDIT : absent des droits du partenaire | OK |  |
| RM03-I1 | team-matrix centrale (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM03-I2 | market_id interdit dans le corps | OK | 400 MARKET_ID_FORBIDDEN « market_id client interdit ; utilisez le code marché de la route. » |
| RM03-I3 | invitation sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM03-I4 | À VÉRIFIER levé : attribuer un droit non détenu (adjoint donne finance.act) | OK | statut réel observé : 403 MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR « Droit non détenu, délégation refusée : catalog.read, client.read, dashboard.market.read, f » |
| RM04-01 | network.read VISIBILITÉ : relais KM | OK | providers 200 |
| RM04-02 | network.create ACTION : créer un relais | OK (API seule : aucun écran) | écran « Réseau & relais » en lecture seule : aucun bouton de création de relais ; geste joué par l'API (seul chemin) / 201 |
| RM04-03 | network.update ACTION : modifier le relais | OK (API seule : aucun écran) | écran « Réseau & relais » : aucun bouton de modification de relais ; geste joué par l'API (seul chemin) / 200 |
| RM04-04 | network.suspend ACTION : suspendre puis réactiver | OK (API seule : aucun écran) | écran « Réseau & relais » : aucun bouton de suspension ou de réactivation ; geste joué par l'API (seul chemin) / suspend 200 / activate 200 |
| RM04-05 | provider.manage ACTION : créer un prestataire | OK (API seule : aucun écran) | écran « Réseau & relais » : seul « Consulter les prestataires », aucun bouton de création de prestataire ; geste joué par l'API (seul chemin) / 201 |
| RM04-06 | partners.read VISIBILITÉ : registre des partenaires du marché (écran Certifications / prestatai | OK | registre lisible à l'écran : Partenaires du marché Marché KM Aucun partenaire enregistré sur ce marché. Nom Type Relais |
| RM04-07 | partners.manage ACTION : créer puis désactiver un partenaire (vrais clics) | KO | POST /api/admin/partners 400 {"error":"Champ obligatoire manquant","code":"not_null","requestId":"req_mxgs7tfw_80951b4f","detail":"null value in column "island" of relation "partners" v |
| RM04-I1 | relais sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM04-I2 | partenaires d\'un pays non responsable | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability partners.manage requise sur ce marché » |
| RM04-I3 | rattacher un agent sans team.grant (G2) | OK | route invite (lecteur) : 400 RELAY_INVITE_PREPARATION « Acteur, mandat, relais et référence de préparation requis. » / route rattachement (lecteur) : 403 MARKET_CAPABILITY_REQUIRED « Capability network.update requise. » |
| RM05-01 | catalog.read VISIBILITÉ : produits du marché | OK | résumé {"catalog_products":4,"exposed_products":0,"hidden_products":4,"decided_products":0,"undecided_products":4,"explicit_hidden_products":0,"exposed_needs_review":0,"exposure_pct":0,"incoming_products":0,"ready_to_sell":0} / P0 |
| RM05-02 | catalog.expose ACTION : valider puis publier P01 (écran Catalogue, vrai clic « Exposer ») | OK | validation de revue : API seule (aucun bouton « Valider » dans l'écran) 200 / remise à « masqué » avant le clic : 200 / confirmation écran : « Exposer ce produit sur le marché ? » / PUT /api/market-delegation/markets/KM/catalog/ex |
| RM05-I1 | publier sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM05-I2 | P04 non exposé : absent de la vente et sans exposition | OK | lignes exposition P04/KM : [] / catalogue public 200 |
| RM05-I3 | lecteur sans catalog.expose (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability catalog.expose requise. » |
| RM06-01 | pricing.read VISIBILITÉ : prix et aperçu moteur | OK | aperçu : 200 {"market_code":"KM","currency":"KMF","amount":9000,"projected_price_kmf":9000,"variable_cost_kmf":405,"variable_cost_local":405,"landed_relay_cost_kmf":405,"lan |
| RM06-02 | pricing.decide ACTION : décision de prix P02 | OK (API seule : aucun écran) | aucun écran de décision de prix local (le bouton « Ouvrir ↗ » du Catalogue est désactivé) ; geste joué par l'API (seul chemin) / 200 {"ok":true,"action":"set_market_local_price_draft","result":{"product_ref":"KPR-000002","name":"S |
| RM06-03 | pricing.activate ACTION : publier le prix P02 | OK (API seule : aucun écran) | aucun écran d'activation de prix local (le bouton « Ouvrir ↗ » du Catalogue est désactivé) ; geste joué par l'API (seul chemin) / 200 {"ok":true,"action":"activate_market_local_price","result":{"preview":{"decision":{"product_ref" |
| RM06-04 | local_offer.manage ACTION : offres locales / stock local | OK | physical-offers 200 services 200 |
| RM06-05 | pricing.simulate ACTION (écran Prix et économie, vrai clic) | OK | message écran : « Simulation calculée par le moteur, rien n’est enregistré. » |
| RM06-06 | pricing.cost_component.update ACTION (vrai clic, relecture) | OK | POST /api/admin/workspaces/pricing/market/KM/cost-components/rm5712_fret/update 200 / message écran : « Composant enregistré et relu : 777. » |
| RM06-07 | pricing.cost_component.reset ACTION (vrai clic, relecture) | OK | POST /api/admin/workspaces/pricing/market/KM/cost-components/rm5712_fret/reset 200 / message écran : « Héritage global rétabli et relu. » |
| RM06-08 | pricing.policy.set ACTION (vrai clic) | OK | POST /api/admin/workspaces/pricing/market/KM/decision-policy 201 / message écran : « Politique RM5712-mxgs7cyp enregistrée. » |
| RM06-09 | market.observation.record ACTION (vrai clic) | OK | POST /api/admin/workspaces/pricing/market/KM/price-observations 201 / message écran : « Observation enregistrée. » |
| RM06-I1 | prix sur CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM06-I2 | politique de prix sans pricing.policy.set (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability pricing.policy.set requise. » |
| RM07-01 | client.read VISIBILITÉ : clients du marché | OK | 200 |
| RM07-02 | cash.custody.receive DÉPENDANCE : aucune remise déclarée | OK | actions garde cash : 200 {"market":"KM","actor":{"id":"54e15f46-bfe2-4d38-8616-ed2e70ed23ff","role":"market_operator"},"actions":{"declare":true,"receive":true,"revi |
| RM07-03 | cash_control.policy.manage ACTION : politique de caisse (écran Finance, vrai clic) | OK | PUT /api/market-delegation/markets/KM/cash-control-policy 200 / message écran : « Politique enregistrée et relue. » |
| RM07-04 | execution.cash.confirm ACTION : confirmation d\'encaissement raccordée (#5716), Suivi des relai | OK | confirmCash : formulaire et bouton présents, refus explicite sans espèces cochées |
| RM07-I1 | liste globale des clients (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM07-I2 | clients CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM08-01 | operations.read VISIBILITÉ : supervision, Hub, relais, invendus | OK | ops:true hub:true relay:true stock:true / unsold 200 |
| RM08-02 | hub.supervise VISIBILITÉ : Suivi des relais KM | OK | relay-dashboard 404 « Endpoint introuvable » |
| RM08-03 | logistics.read VISIBILITÉ : menu Expéditions & douane (voulu avec hub.supervise) | OK | entrée « Expéditions & douane » visible au responsable détenteur de hub.supervise : true (voulu, décision du 09/12) |
| RM08-04 | execution.distribution.run ACTION : « Lancer la distribution du marché » | OK | POST distribution/run : 200 |
| RM08-05 | execution.parcel.ship ACTION : atelier KOMBOX (« Créer une KOMBOX ») offert | OK (présence, effet non rejoué) | « Créer une KOMBOX » présent ; effet serveur non rejouable sans flux seedé (destination/rail), couvert par tests unitaires v44-hub-operator-gestures |
| RM08-06 | execution.inventory.assign ACTION : « Affecter au colis » | OK (présence, effet non rejoué) | « Affecter au colis » présent (désactivé tant qu'aucun article ni colis ouvert n'est lu) |
| RM08-07 | execution.parcel.receive ACTION : réception au scan, colis local, expédition relais | OK |  |
| RM08-08 | execution.parcel.collect ACTION : session de retrait (vrai clic, refus serveur explicite) | OK | POST client-session/open (code inconnu) : 400 |
| RM08-09 | execution.transit.confirm INTERDIT (G4) | OK | 403 « Accès refusé — rôle requis : admin ou agent_hub ou agent_transitaire » |
| RM08-I2 | résoudre un invendu (G4) | OK | 403 « Accès refusé — rôle requis : admin » |
| RM08-I3 | colis / commande de CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM08-I4 | À VÉRIFIER levé : le serveur admet un geste execution.* du responsable détenteur | Écart confirmé (garde franchie) | collect colis inexistant : 409 PICKUP_CODE_REQUIRED « Remise client : saisissez le code de retrait dans le comptoir, ou utilisez la procédure ex » |
| RM09-01 | client.case.handle ACTION : traiter un litige client (écran Clients, vrai clic) | OK | PUT /api/market-delegation/markets/KM/client-cases/disputes/:id 200 / message écran : « Litige KNDPC7C passé à « En traitement » et relu. » |
| RM09-I1 | litige sans client.case.handle (G2) | OK | 403 MARKET_CAPABILITY_REQUIRED « Capability client.case.handle requise. » |
| RM09-I2 | litige CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM10-01 | finance.read VISIBILITÉ : Finance & comptabilité KM | OK | 200 |
| RM10-02 | finance.act ACTION : règlements de marché | OK | liste règlements 200 / demande règlement inexistant : 404 SETTLEMENT_NOT_FOUND « Settlement introuvable dans ce Market ID. » |
| RM10-03 | settlement.receive DÉPENDANCE : aucun règlement payé par le centre | OK | 404 SETTLEMENT_NOT_FOUND « Settlement introuvable dans ce Market ID. » |
| RM10-04 | structure.event.record ACTION : constater une charge (écran Prix et économie, vrai clic) | OK | POST /api/admin/workspaces/pricing/market/KM/structure-events 201 / message écran : « Fait enregistré et relu. » |
| RM10-05 | group_cost.allocate INTERDIT : non délégable | OK |  |
| RM10-06 | dashboard.global.read INTERDIT : non délégable, pas de vue globale | OK | vue globale : 403 « Accès refusé — rôle requis : admin » |
| RM10-I1 | perte de garde (G4) | OK | 403 central_authority_required « Décision centrale requise » |
| RM10-I3 | règlement CM depuis KM (G1) | OK | 403 MARKET_MEMBERSHIP_REQUIRED « Aucune membership active sur ce Market ID. » |
| RM00-01 | écrans hors contrat : menus annoncés par la fiche vs menus servis | OK | users(Utilisateurs):true settings(Paramètres):true providers(Certifications):true docs(Aide):true communications(Communications):true markets(Mon marché):true stock(Stock local):true action(Alertes):true / bandeau profil affiché : |
| J05 | cloisonnement KM/CM/CG : URL et API directes, deux sens | OK | 30 lectures croisées refusées (403) / navigateur #market=CM : pas de données CM |
| J04 | produit non exposé P04 et interdictions | OK | lecteur tente d'exposer P04 : 403 MARKET_CAPABILITY_REQUIRED « Capability catalog.expose requise. » |
| J01 | fil rouge catalogue, prix, commande, Hub, relais, remise, finance | KO (bloquant) | P02 : exposition par clic impossible (aucun bouton « Exposer », « Corridor à confirmer »), commande client 409 MANUAL_SUPPLIER_IDENTITY_REQUIRED. Variante jouée sur P01 (stock local) : prix, commande client, encaissement par clic du relais (200), réception du stock local par API seule (aucun écran), session de retrait ouverte par clic (200), scan de l'article 409 PICKUP_SESSION_ITEM_OUT_OF_SCOPE (aucun code physique SKU pour le stock local), « Confirmer la remise » inactif : commande restée « available ». Effets financiers : encaissement attesté lu côté Finance, clôture de remise non atteinte. |
| J02 | vente sur stock local P01 | OK | stock P01 en base : 9 / disponibilité locale : 200 {"availability":"AVAILABLE_NOW","exposable":true} |
| J03 | incident de disponibilité P03 et escalade | OK | commande P03 réelle, ligne en rupture (service de disponibilité), litige ouvert (service des litiges), traité par clic (RM09-01) ; remboursement par le responsable refusé 400 REFUND_AUTHORITY_NOT_DELEGATED (escalade centrale) ; le litige n'alimente pas le centre d'actions. |
| J06 | réception, remise et suivi par le relais (acteur relais) | OK | session relais : 200 relay={"relais_id":"1d4c187e-21c6-460a-a08c-c0708147c0f6","name":"RM5712 Relais KM","market_code":"KM"} / réception colis inexistant par agent relais : 400 manual_reason_required « Motif de confirmation manuel |

Captures par ligne : `test-results/rm5712-dry-run/*.png` (local, non versionnées). Les mots de passe sont dans `lab-artifacts/rm5712-accounts.json` (non versionné, jamais affichés).
