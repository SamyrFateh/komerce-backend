# RM5712 — Fiches pédagogiques des ateliers RM01–RM10 (recette partenaire Responsable de marché)

Issue #5712. Base : `docs/recette/RM5712_PARTNER_SEED_CONTRACT.json` (ateliers et capabilities, inventaire seulement : une capability listée n'est **jamais** un droit accordé). Ce document décrit ce que le code permet, pas ce qui est seedé : **rien ici ne vaut PASS**. Aucun montant n'est donné : tout chiffre vient du moteur canonique à l'écran.

## Synthèse

| Atelier | Capabilities | Lecture (VISIBILITÉ) | Autorisées (ACTION) | Interdites | Dépendance autre acteur | Non raccordées | Points À VÉRIFIER |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RM01 Accueil et pilotage | 2 | 1 | 1 | 0 | 0 | 0 | 0 |
| RM02 Configuration marché | 3 | 1 | 0 | 2 | 0 | 0 | 0 |
| RM03 Équipe et délégations | 5 | 1 | 3 | 1 | 0 | 0 | 1 |
| RM04 Réseau et partenaires | 7 | 1 | 4 | 0 | 0 | 2 | 0 |
| RM05 Catalogue | 2 | 1 | 1 | 0 | 0 | 0 | 0 |
| RM06 Prix et économie | 9 | 1 | 3 | 0 | 0 | 5 | 0 |
| RM07 Commandes, clients et cash | 4 | 1 | 0 | 0 | 1 | 2 | 0 |
| RM08 Hub, transit, relais et remise | 9 | 3 | 0 | 1 | 0 | 5 | 1 |
| RM09 Incidents et escalade | 1 | 0 | 0 | 0 | 0 | 1 | 0 |
| RM10 Finance et rentabilité | 6 | 1 | 1 | 2 | 1 | 1 | 0 |
| **Total** | **48** | **11** | **13** | **6** | **2** | **16** | **2** |

Chaque capability a un seul statut principal (la somme des 5 colonnes de statut = 48). Les points À VÉRIFIER sont comptés à part (ils peuvent porter sur un interdit).

## Légende des statuts

- **VISIBILITÉ** : le partenaire lit, sans rien modifier.
- **ACTION AUTORISÉE** : le partenaire agit seul, sur son marché, s'il détient la capability.
- **ACTION INTERDITE** : réservée au centre (administration), au Hub, à la finance ou au transitaire ; le partenaire doit être refusé.
- **DÉPENDANCE AUTRE ACTEUR** : le geste existe mais ne peut avoir lieu qu'après un geste d'un autre acteur.
- **NON RACCORDÉ** : aucun écran du front V44 servi ne porte ce geste (la route serveur peut exister, elle est citée). Le partenaire ne doit pas chercher de bouton.
- **À VÉRIFIER** : le code lu ne permet pas de conclure ; la raison est donnée.

## Prérequis communs

- Compte de test dédié, rôle `market_operator` (« Responsable de marché »), marché pilote **KM** (devise KMF) ; variantes CM et CG (XAF) uniquement pour les contrôles croisés. Jamais de compte admin, Hub ou finance pour « faire passer » un atelier (contrat `assertions`).
- Fixtures RM5712 du contrat : P01 stock local, P02 approvisionnement manuel Hub, P03 multi-variantes, P04 non exposé. Parcours J01–J06.
- Front V44 : `bootstrap/v44-front.js` (`V44_FRONT=1`, staging) sert la maquette figée + `public/dashboards/v44/bridge/r0.js` ; les écrans lisent les adaptateurs `public/dashboards/v43/<destination>/`. Le menu est **calculé par le serveur** (`services/session-capabilities-service.js:27-47`, `GET /api/market-delegation/session/capabilities`) : une entrée de menu absente = droit absent. Libellés du menu : `docs/recette/v44/Komerce_V44_maquette.html:1138` (non modifié ici).
- Étiquettes de menu visibles pour un responsable de marché : Pilotage, Commerce, Alertes & exceptions, Supervision des opérations, Hub, Expéditions & douane (avec `hub.supervise`), Suivi des relais, Catalogue, Stock local & invendus, Commandes, Clients, Prix & économie, Finance & comptabilité, Mon marché ; domaine « Administration » : Utilisateurs (`team.read`), Paramètres (`market_config.read`), Certifications (`network.read` ou `provider.manage`), Documentation (selon les droits détenus). Le profil affiché est « Responsable » suivi des seuls marchés délégués au compte (ex. « Responsable KM »).

## Refus communs (référencés « G1 » à « G5 » dans les fiches)

| Code | Cas | Réponse attendue | Preuve code |
| --- | --- | --- | --- |
| G1 | Marché dont on n'est pas membre (ex. KM connecté, appel sur CM ou CG, par URL ou API directe) | HTTP 403, code `MARKET_MEMBERSHIP_REQUIRED`, « Aucune membership active sur ce Market ID. » | `services/market-delegation-service.js:371` ; relayé par `middleware/require-market-delegated-capability.js:23-27,196-198` |
| G2 | Marché de l'utilisateur mais droit non détenu | HTTP 403, `MARKET_CAPABILITY_REQUIRED`, « Capability <nom> requise. » | `services/market-delegation-service.js:381` |
| G3 | Marché suspendu, geste d'écriture | HTTP 409, `MARKET_SUSPENDED` ; les lectures restent permises | `services/market-delegation-service.js:403` |
| G4 | Route réservée à un autre rôle (admin, transitaire, Hub) | HTTP 403, « Accès refusé — rôle requis : … » | `middleware/auth.js:125-126` |
| G5 | Code marché inconnu | HTTP 404, `MARKET_NOT_FOUND` | `services/market-delegation-service.js:75` |

Remarque commune de contrôle d'effet : tout geste d'écriture protégé par `requireMarketDelegatedCapability` écrit une trace d'audit `DELEGATION_CAPABILITY_AUTHORIZED` dans `market_delegation_audit` (`middleware/require-market-delegated-capability.js:170-185`, `@db-write` l.12) ; la lecture seule PostgreSQL du runner peut la relire. Les tables métier précises de chaque effet ne sont pas vérifiées ici : le runner doit les définir.

---

## RM01 — Accueil et pilotage

**Objectif métier** : voir en un coup d'œil l'état de son marché et traiter ses alertes.
**Prérequis** : rôle Responsable de marché sur KM ; droit de lecture `dashboard.market.read` (et `decision_signal.manage` pour agir sur les alertes). Aucune fixture produit obligatoire ; des alertes ouvertes sur KM rendent l'exercice concret.

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `dashboard.market.read` | VISIBILITÉ | Menu « Pilotage » (et « Commerce », « Commandes », « Alertes & exceptions ») | Ouvrir « Pilotage », choisir la période (7, 30 ou 90 jours) | Indicateurs du marché KM ; chiffres issus du serveur, rien de calculé dans le navigateur | Aucune écriture à contrôler ; comparer l'indicateur à la lecture serveur ; aucune ligne de modification | Serveur : `routes/admin-dashboard-market.js:119-121` (`requireDashboardMarketCapability`). Écran : `public/dashboards/v43/pilot/pilot-adapter.js:4-12` ; menu : `services/session-capabilities-service.js:27-29,31` |
| `decision_signal.manage` | ACTION AUTORISÉE | Menu « Alertes & exceptions » → ligne d'alerte | Cliquer « Prendre en charge », ou « Reporter de 24 h », ou saisir une note d'au moins 3 caractères puis « Résoudre » | L'alerte change d'état (prise en charge, reportée 24 h, résolue avec la note) ; message d'erreur « Accusé divergent » si le serveur ne confirme pas | L'écran relit l'état reçu et refuse un accusé différent ; trace `market_delegation_audit` (`DELEGATION_CAPABILITY_AUTHORIZED`/action de cycle de vie) | Serveur : `routes/admin-action-center.js:187,198,209` (garde `resolveMarketAuthority` l.74-90) ; audit l.119. Écran : `public/dashboards/v43/action/action-boot.js:11,87,98-99,115-121,133` |

**INTERDIT à vérifier**
1. Avec uniquement `dashboard.market.read` (lecture), cliquer sur une alerte : aucun bouton d'action ne doit être proposé (`canManage` calculé par `canManageSignals`, `routes/admin-action-center.js:94-103,182`). Par API directe `POST /api/admin/action-center/market/KM/signals/<réf>/acknowledge` : HTTP 403 `MARKET_CAPABILITY_REQUIRED` (G2).
2. Autre marché : `GET /api/admin/dashboard/commerce/market/CM` (ou CG) depuis le compte KM : HTTP 403 (G1).
3. Marché inconnu `.../market/ZZ` : HTTP 404 `market_not_found` « Marché introuvable ou inactif » (`routes/admin-dashboard-market.js:78`) ; code mal formé : HTTP 400 `invalid_market_code` (`routes/admin-dashboard-market.js:65`).

Observation partenaire : ____

---

## RM02 — Configuration marché

**Objectif métier** : consulter la configuration de son marché, et comprendre que le paramétrage (monnaie, ouverture du marché, création) reste au centre.
**Prérequis** : `market_config.read` sur KM. Les droits `market_config.update` et `market.create` ne sont pas délégués au partenaire.

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `market_config.read` | VISIBILITÉ | Menu « Paramètres » → onglet « Marché » | Ouvrir « Paramètres », rester sur l'onglet « Marché » | Configuration du marché KM en lecture ; les autres onglets ne lisent pas la configuration | Lecture seule ; aucune écriture possible | Serveur : `routes/market-delegation-market-config.js:36-60`. Écran : `public/dashboards/v43/b5-adapter.js:10,154` ; menu : `services/session-capabilities-service.js:41` |
| `market_config.update` | ACTION INTERDITE | Aucun écran | Aucun geste (nulle part) | Aucun bouton de modification dans « Paramètres » | Aucun | Registre : `config/market-delegation-capabilities.js:113` (`CENTRAL_ONLY`, `CENTRAL_HELD`, ligne justifiée l.108-112) ; aucune route d'écriture (`routes/market-delegation-market-config.js` ne déclare que `GET`, l.53) |
| `market.create` | ACTION INTERDITE | Aucun écran pour le partenaire | Aucun geste | Aucun bouton « Créer un marché » | Aucun | Registre : `config/market-delegation-capabilities.js:132` (`CENTRAL_ONLY`, statut `MISSING`). Route de création : `routes/admin-market-control-plane.js:76` derrière `centralAdmin` (l.51 : rôle `admin`) |

**INTERDIT à vérifier**
1. `POST /api/admin/markets` avec le compte partenaire : HTTP 403 « Accès refusé — rôle requis : admin » (G4 ; `routes/admin-market-control-plane.js:51,76`).
2. `PUT /api/market-delegation/markets/KM/config` : aucune route d'écriture n'existe (`routes/market-delegation-market-config.js:53`, `GET` seul) ; réponse attendue : 404 générique du serveur (non testé ici).
3. `GET /api/market-delegation/markets/CM/config` depuis le compte KM : HTTP 403 (G1).

Observation partenaire : ____

---

## RM03 — Équipe et délégations

**Objectif métier** : voir son équipe sur le marché, inviter, donner ou retirer des droits, dans la limite de ses propres droits.
**Prérequis** : `team.read` pour voir ; `team.invite`, `team.grant`, `team.revoke` pour agir. Le serveur refuse de donner plus que ce que le partenaire détient (plafond d'attribution).

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `team.read` | VISIBILITÉ | Menu « Utilisateurs » (équipe locale) ; menu « Mon marché » | Ouvrir « Utilisateurs » | Liste des membres de KM (nom, rôle, statut) | Lecture seule | Serveur : `routes/market-delegation-team.js:111-120`. Écran : `public/dashboards/v43/b5-adapter.js:160-172` ; menu : `services/session-capabilities-service.js:34,39` |
| `team.invite` | ACTION AUTORISÉE | « Mon marché » → dossier du marché → bouton de gestion des accès (fenêtre « Gestion des accès ») | Saisir l'e-mail et choisir les droits à offrir, valider l'invitation | Invitation créée, visible dans la liste ; le bouton de relecture « Relire la preuve de gestion » existe si la réponse est perdue | Relire l'équipe : l'invitation apparaît ; audit en base | Serveur : `routes/market-delegation-team.js:148` ; capacités exigées `services/market-delegation-team-service.js:543`. Écran : `public/dashboards/v43/b5-boot.js:527,556,712` ; ouverture conditionnée par les droits reçus `public/dashboards/v43/b5-adapter.js:77` |
| `team.grant` | ACTION AUTORISÉE | Même fenêtre « Gestion des accès » → membre → cases des droits | Cocher un droit et enregistrer | Le droit apparaît chez le collègue ; modification complète exige aussi `team.revoke` | Relire l'équipe ; table `membership_capabilities` en lecture seule | Serveur : `routes/market-delegation-team.js:213-247` (message 403 « La modification complète des capabilities exige team.grant et team.revoke. », code `MARKET_CAPABILITY_REQUIRED`). Plafond : `services/market-delegation-service.js:456`. Écran : `public/dashboards/canonical/js/market-team.js:141-150` (cases à cocher) |
| `team.revoke` | ACTION AUTORISÉE | Même fenêtre → membre ou invitation | Retirer le membre, ou annuler l'invitation | Statut « REVOKED » du membre ou de l'invitation | Relire l'équipe ; statut `REVOKED` | Serveur : `routes/market-delegation-team.js:249,272` ; écran : `public/dashboards/v43/b5-adapter.js:205-206` |
| `user.role.set` | ACTION INTERDITE | Aucun écran pour le partenaire | Aucun geste | Aucun sélecteur de rôle utilisateur | Aucun | Registre : `config/market-delegation-capabilities.js:131` (`CENTRAL_ONLY`, autorité centrale `null` l.178 : aucune route ne la consomme) |

**INTERDIT à vérifier**
1. `GET /api/market-delegation/central/team-matrix` (matrice multi-marchés) : HTTP 403 « Accès refusé — rôle requis : admin » (G4 ; `routes/market-delegation-team.js:101`).
2. `POST /api/market-delegation/markets/KM/team/invitations` avec `market_id` dans le corps : HTTP 400 `MARKET_ID_FORBIDDEN` « market_id client interdit… » (`routes/market-delegation-team.js:70-76`).
3. Invitation sur un autre marché `/markets/CM/team/invitations` : HTTP 403 (G1).
4. **À VÉRIFIER** : tenter de donner à un collègue un droit que le partenaire ne détient pas. Le serveur lève `MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR` (`services/market-delegation-service.js:456`) mais cette erreur n'a pas de code HTTP dans l'objet d'erreur et le gestionnaire de la route `PUT` (l.213-247) ne la traduit pas explicitement : le statut HTTP réellement renvoyé n'est pas prouvé par le code lu. Le runner doit l'observer et le consigner.

Observation partenaire : ____

---

## RM04 — Réseau et partenaires

**Objectif métier** : gérer les points relais et prestataires de son marché (voir, créer, modifier, suspendre, rattacher des agents).
**Prérequis** : `network.read` pour lire ; `network.create`, `network.update`, `network.suspend`, `provider.manage` pour agir.

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `network.read` | VISIBILITÉ | Menu « Certifications » (prestataires) et « Mon marché » (relais) | Ouvrir le dossier du marché KM | Liste des relais, agents de relais et prestataires de KM | Lecture seule | Serveur : `routes/market-delegation-network.js:82-101` ; `routes/market-delegation-provider.js:93-105`. Écran : `public/dashboards/v43/b5-adapter.js:156,174`; menu : `services/session-capabilities-service.js:40` |
| `network.create` | ACTION AUTORISÉE | « Mon marché » → bouton de gestion du réseau (fenêtre « Gestion du réseau ») | Créer un relais | Nouveau relais listé ; bouton « Relire la preuve de création » si réponse perdue | Relire la liste ; audit `NETWORK_RELAIS_CREATED` | Serveur : `routes/market-delegation-network.js:122` ; `services/market-delegation-network-service.js:62,74`. Écran : `public/dashboards/v43/b5-boot.js:527,556,584,712` |
| `network.update` | ACTION AUTORISÉE | Même fenêtre → relais | Modifier un relais ; rattacher ou inviter un agent ; réactiver un relais | Valeurs modifiées ; agent rattaché | Relire ; audit `NETWORK_RELAIS_UPDATED` / `NETWORK_RELAIS_AGENT_ASSIGNED` | Serveur : `routes/market-delegation-network.js:150,194,230,247` ; service `network-service.js:83,99,149-157` (l'invitation d'un agent exige aussi `team.grant`, l.157) |
| `network.suspend` | ACTION AUTORISÉE | Même fenêtre → relais | Suspendre un relais | Statut « suspendu » | Relire ; audit | Serveur : `routes/market-delegation-network.js:213` ; `services/market-delegation-network-service.js:99` |
| `provider.manage` | ACTION AUTORISÉE | Menu « Certifications » → prestataires du marché | Créer, modifier, suspendre ou réactiver un prestataire | Prestataire listé / statut modifié | Relire ; audit `NETWORK_PROVIDER_CREATED` / `NETWORK_PROVIDER_UPDATED` | Serveur : `routes/market-delegation-provider.js:122,141,165,183` ; `services/market-delegation-provider-service.js:51,66,82`. Écran : `public/dashboards/v43/b5-adapter.js:136` (`canManage`) |
| `partners.read` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Route serveur seule : `routes/admin/partners.js:93,123,135` (lecture bornée aux marchés du partenaire l.140) ; aucune occurrence dans `public/dashboards/v43` ni `v44` (seul `transitPartners` du Hub, données distinctes : `public/dashboards/v43/hub/hub-render.js:9`) |
| `partners.manage` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Route serveur seule : `routes/admin/partners.js:147,157,175` |

**INTERDIT à vérifier**
1. Création de relais sur un autre marché `POST /api/market-delegation/markets/CM/network/relais` : HTTP 403 (G1).
2. `POST /api/admin/partners` pour un pays dont on n'est pas responsable : HTTP 403 `MARKET_CAPABILITY_REQUIRED` « Capability partners.manage requise sur ce marché » (`routes/admin/partners.js:78-90,150`).
3. Rattacher un agent à un relais sans `team.grant` : refus attendu G2 sur `team.grant` (`services/market-delegation-network-service.js:157`).

Observation partenaire : ____

---

## RM05 — Catalogue

**Objectif métier** : choisir quels produits sont proposés aux clients de son marché.
**Prérequis** : `catalog.read` ; `catalog.expose` pour valider et publier. Fixtures : P01 (stock local), P02 (via Hub), P03 (multi-variantes), P04 (non exposé).

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `catalog.read` | VISIBILITÉ | Menu « Catalogue » (marché KM) | Ouvrir « Catalogue », choisir KM | Produits du marché avec leur état d'exposition (rien d'autre n'est inventé) | Lecture seule | Serveur : `routes/market-delegation-catalog.js:76-122`. Écran : `public/dashboards/v43/catalog/catalog-surface.js:12,57` ; menu : `services/session-capabilities-service.js:33` |
| `catalog.expose` | ACTION AUTORISÉE | « Catalogue » → produit en revue ou exposé | Cliquer « Valider pour le marché » (produit entrant) ; puis « Publier » ou « Masquer » | Produit exposé (« Exposition activée ») ou masqué ; refus affiché « Action refusée. … » si le serveur dit non | Relecture automatique : la décision n'est confirmée que si la relecture serveur montre la décision enregistrée | Serveur : `routes/market-delegation-catalog.js:172,189` ; `services/market-delegation-catalog-service.js:117,171`. Écran : `public/dashboards/v43/catalog/catalog-surface.js:141-156,272-277` ; `public/dashboards/canonical/js/market-catalog-pricing-list.js:335-341` |

**INTERDIT à vérifier**
1. Publier P01 sur CM (`PUT /api/market-delegation/markets/CM/catalog/exposure/<produit>`) depuis le compte KM : HTTP 403 (G1).
2. P04 : ne pas le publier ; vérifier qu'il n'apparaît pas à la vente (contrôle côté boutique, hors de ce code lu). Sans `catalog.expose`, aucun bouton n'est proposé (`public/dashboards/v43/catalog/catalog-surface.js:57,272`) et l'API répond G2.
3. Après ces gestes, une demande d'exposition sur un marché suspendu : HTTP 409 (G3).

Observation partenaire : ____

---

## RM06 — Prix et économie

**Objectif métier** : fixer le prix local des produits à partir du coût réel calculé par le moteur, et gérer l'offre et le stock local.
**Prérequis** : `pricing.read` pour lire ; `pricing.decide` et `pricing.activate` pour décider et publier un prix ; `local_offer.manage` pour l'offre/stock locaux. Fixtures : P02 pour un prix « réel calculé », P01 pour le stock local.

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `pricing.read` | VISIBILITÉ | Menu « Prix & économie » ; aperçu dans « Catalogue » → « Décider les prix pays » | Ouvrir, ou saisir un montant pour obtenir l'aperçu | « Estimation moteur », « Détail du coût » ; si non vérifiable : « Coût ou prix non vérifiable » | Aucun écrit pour l'aperçu | Serveur : `routes/admin-pricing-workspace.js:266,348,528` (aperçu `price-preview`). Écran : `public/dashboards/v43/eco/eco-adapter.js:3-12` ; `public/dashboards/canonical/js/market-catalog-pricing-list.js:282,299,360-379` ; menu : `services/session-capabilities-service.js:45` |
| `pricing.decide` | ACTION AUTORISÉE | « Catalogue » → bouton « Décider les prix pays » | Saisir un prix positif et enregistrer la décision | Décision de prix enregistrée ; la relecture montre `LOCAL_ACTIVE` et le montant | Relecture `verifyPrice` (montant, devise, exposition) | Serveur : `routes/admin-pricing-workspace.js:550,622,641`. Écran : `public/dashboards/v43/catalog/catalog-boot.js:50,84-110` ; `public/dashboards/v43/catalog/catalog-surface.js:123-135` |
| `pricing.activate` | ACTION AUTORISÉE | Même fenêtre, ligne produit | Cliquer « Publier » (active le prix et l'exposition) | « Exposition activée » ; ou « Prix actif · catalogue masqué » | Relecture : prix actif et exposition cohérents | Serveur : `routes/admin-pricing-workspace.js:563,622-624` (exige `pricing.decide` + `pricing.activate` + `catalog.expose`). Écran : `market-catalog-pricing-list.js:335-341` |
| `local_offer.manage` | ACTION AUTORISÉE | « Catalogue » → bouton « Offres et stock locaux » | Déclarer une réception de stock local, ou modifier l'exposition/l'offre | Quantité avant/après cohérente ; message d'accusé | Relecture exacte de la preuve ; la réception n'est jamais postée deux fois automatiquement | Serveur : `routes/local-stock.js` (api `…/local-stock`) l.49-89 ; `routes/market-delegation-local-offer.js:92,131` ; service `…-local-offer-service.js:50,75` ; `…-local-stock-service.js:32`. Écran : `catalog-boot.js:50,122-133,175-182` |
| `pricing.simulate` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/admin-pricing-workspace.js:448,473` ; aucune occurrence `forecast-preview` / `simulate-impact` dans `public/dashboards/v43|v44` |
| `pricing.cost_component.update` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/admin-pricing-workspace.js:298-346,653,664` |
| `pricing.cost_component.reset` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Route seule : `routes/admin-pricing-workspace.js:674` |
| `pricing.policy.set` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/admin-pricing-workspace.js:420,431` |
| `market.observation.record` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/admin-pricing-workspace.js:504,515` |

**INTERDIT à vérifier**
1. Décision de prix sur CM depuis le compte KM : `POST /api/admin/workspaces/pricing/market/CM/products/<réf>/local-price` : HTTP 403 (G1).
2. Définir une politique de prix sans `pricing.policy.set` : `POST /api/admin/workspaces/pricing/market/KM/decision-policy` : HTTP 403 `MARKET_CAPABILITY_REQUIRED` (G2 ; `routes/admin-pricing-workspace.js:176-182,431`).
3. Aucun montant saisi à la main n'est une vérité : le navigateur ne fait que des hypothèses (`routes/admin-pricing-workspace.js:470-473`) ; le prix affiché vient du serveur.

Observation partenaire : ____

---

## RM07 — Commandes, clients et cash

**Objectif métier** : retrouver ses clients et commandes, et recevoir en garde les espèces qui lui sont remises.
**Prérequis** : `client.read` ; `cash.custody.receive` pour la garde cash. Fixture : J02 (vente sur stock local P01), J01 (parcours complet avec remise).

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `client.read` | VISIBILITÉ | Menu « Clients » ; « Commandes » (via `dashboard.market.read`) | Ouvrir « Clients », filtrer par marché KM | Clients du marché uniquement ; pas de liste globale | Lecture seule | Serveur : `routes/admin-client-index.js:79,115` (route par marché) ; `routes/admin-client-360.js:30`. Écran : `public/dashboards/v43/records/records-read.js:32,602-609` ; menu : `services/session-capabilities-service.js:32` |
| `cash.custody.receive` | DÉPENDANCE AUTRE ACTEUR | Menu « Finance & comptabilité » → « Garde cash » → ligne de remise | Cliquer « Enregistrer la réception » sur une remise déclarée **à son nom** et confirmer | Message : « La responsabilité vous est transférée à hauteur du montant reçu » ; la ligne passe à reçue | Relire la garde (la ligne change d'état) ; lecture seule PG | Serveur : `routes/admin-finance-accounting-workspace.js:49,244,382` ; l'action n'est offerte que si `actions.receive` l.224-241. Écran : `public/dashboards/canonical/js/finance-accounting-workspace.js:609-620` (condition `DECLARED` + destinataire = soi-même) ; montage : `public/dashboards/v44/bridge/r0.js:176,289-326` |
| `cash_control.policy.manage` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/market-delegation-cash-control.js:67,89` ; aucune occurrence `cash-control` dans `public/dashboards/v43|v44` |
| `execution.cash.confirm` | ACTION AUTORISÉE | « Suivi des relais » → onglet « Encaissements » → « Autres actions » | Choisir la commande en attente d'encaissement, cocher « Espèces reçues et comptées », « Confirmer l'encaissement » | Encaissement confirmé après relecture serveur ; sans commande attendue, message « Aucune cible à traiter » (jamais « Poste en consultation ») | Relire la commande : espèces confirmées | Raccordé par #5716 : `public/dashboards/v43/relay/relay-writer.js`, `relay-boot.js` (`confirmCash`) ; route `routes/admin-operations-workspace.js:915-917` ; preuve de clic : `tests/e2e/rm5712-partner-dry-run.spec.js` (RM07-04) |

**Dépendance** : la remise doit d'abord être **déclarée par le relais ou l'agent** et **destinée** au partenaire ; sans cela aucun bouton n'apparaît (`finance-accounting-workspace.js:609`).

**INTERDIT à vérifier**
1. `GET /api/admin/entities/clients` (liste globale de tous les marchés) : HTTP 403 « Accès refusé — rôle requis : admin » (G4 ; `routes/admin-client-index.js:117`).
2. `GET /api/admin/entities/clients/market/CM` depuis le compte KM : HTTP 403 (G1 ; `routes/admin-client-index.js:115`).
3. Recevoir une garde non destinée au partenaire : aucun bouton (`finance-accounting-workspace.js:609`).

Observation partenaire : ____

---

## RM08 — Hub, transit, relais et remise

**Objectif métier** : suivre la chaîne Hub → relais → remise au client et comprendre ce qui relève du Hub, du transitaire et des relais, et non du partenaire.
**Prérequis** : `operations.read` ; `hub.supervise` ; `logistics.read`. Fixtures : P02 (approvisionnement Hub), parcours J01 et J06.

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `operations.read` | VISIBILITÉ | Menus « Supervision des opérations », « Hub » (consultation), « Suivi des relais », « Stock local & invendus » (onglet « Invendus ») | Ouvrir et filtrer | Données du marché KM ; Hub en consultation (aucun geste d'écriture) | Lecture seule | Serveur : `routes/admin-dashboard-market.js:122` ; `routes/hub.js:55,110` ; `routes/unsold.js:31-33,45`. Écran : `public/dashboards/v43/ops/ops-adapter.js:4-11` ; `hub/hub-adapter.js:12,68` ; `stock/stock-read.js:41` ; menu : `services/session-capabilities-service.js:30,35,42-43` |
| `hub.supervise` | VISIBILITÉ | « Suivi des relais » (tableau de bord relais du marché) | Ouvrir | Vue de supervision des relais de KM | Lecture seule | Serveur : `routes/relay-dashboard.js:58-67` ; `routes/hub-dashboard.js:112-115`. Écran : `public/dashboards/v43/relay/relay-adapter.js:6,15-23`. Le geste douane « retenir / lever la retenue » (`routes/admin-shipping-customs-workspace.js:241,250`) n'a **aucun écran V44** pour le partenaire (NON RACCORDÉ) |
| `logistics.read` | VISIBILITÉ | « Commandes » → dossier d'une commande → onglet transit | Ouvrir la commande | État de transit de la commande | Lecture seule | Serveur : `routes/admin-shipping-customs-workspace.js:46,63`. Écran : `public/dashboards/v43/records/records-read.js:455-458` (visible si `logistics.read` **ou** `operations.read` : on ne peut pas dire laquelle des deux déclenche l'affichage). La page « Expéditions » n'est offerte qu'au transitaire (`services/session-capabilities-service.js:47`) |
| `execution.distribution.run` | ACTION AUTORISÉE | Hub → onglet « Tableau » → bloc « Distribution et affectation » | « Lancer la distribution du marché » ; « Distribuer cette commande » (liste lue au serveur) | Distribution enregistrée, lecture rafraîchie | Relire les commandes à répartir du marché | Raccordé par #5715 : `public/dashboards/v44/bridge/hub.js` (`data-rmx`) ; route `routes/admin-operations-workspace.js:869,883` ; clic : RM08-04 |
| `execution.parcel.ship` | ACTION AUTORISÉE | Hub → « Atelier multi-KOMBOX » | « Créer une KOMBOX » puis gestes d'atelier (scan, scellé, expédition) | KOMBOX créée / expédition rattachée | Relire le Hub | Raccordé par #5718 : `hub.js` (`shipWritable`, `SHIP_GESTURES`) ; routes `routes/admin-operations-workspace.js:446,483,624-897` ; présence au clic : RM08-05 (effet complet : flux de destination non seedable localement) |
| `execution.inventory.assign` | ACTION AUTORISÉE | Hub → onglet « Tableau » → bloc « Distribution et affectation » | Choisir l'article et le colis ouvert, « Affecter au colis » (actif seulement si les deux listes ne sont pas vides) | Article affecté au colis | Relire l'inventaire du marché | Raccordé par #5717 : `hub.js` (`data-rmx="assign"`) ; route `routes/admin-operations-workspace.js:1032` ; clic : RM08-06 |
| `execution.parcel.receive` | ACTION AUTORISÉE | Hub → « Réception et code physique » ; Suivi des relais → « Réception & tri » → « Autres actions » | « Réceptionner au scan », « Confirmer le code physique », « Attester la réception », « Réceptionner le colis » | Réception enregistrée ; refus explicite si la commande n'est pas lue | Relire la commande fournisseur / le colis | Raccordé (#5716, #5717) : `hub.js` (`data-rmr`), `relay-writer.js` ; routes `routes/admin-operations-workspace.js:284-519,535,952-990` ; clic : RM08-07 |
| `execution.parcel.collect` | ACTION AUTORISÉE | Suivi des relais → « Remise client » → « Autres actions » | « Ouvrir la session » avec le code de retrait du client, scan par article, « Confirmer la remise » | Session ouverte ; code invalide : `PICKUP_SESSION_CREDENTIAL_INVALID` (400) | Relire la commande : remise enregistrée | Raccordé (#5718) : `relay-boot.js` (`sessionOpen`), `routes/pickup` `client-session/open` ; clic : RM08-08 |
| `execution.transit.confirm` | ACTION INTERDITE | Aucun geste de transit pour le partenaire (la page « Expéditions & douane » lui est offerte en lecture avec `hub.supervise`, décision du 09/12 ; la confirmation de transit reste au transitaire, au Hub et à l'admin) | Aucun | Aucun | Aucun | `routes/admin-shipping-customs-workspace.js:39,184` (rôles `admin`, `agent_hub`, `agent_transitaire`) ; `routes/transitaire-api.js:39,84` ; menu : `services/session-capabilities-service.js` (`shipping`, `hub.supervise`) ; RM08-03 |

**INTERDIT à vérifier**
1. `POST /api/admin/workspaces/shipping-customs/market/KM/parcels/<réf>/confirm-transit` avec le compte partenaire : HTTP 403 « Accès refusé — rôle requis : admin ou agent_hub ou agent_transitaire » (G4 ; `routes/admin-shipping-customs-workspace.js:39,184`).
2. `POST /api/unsold/<id>/resolve` (résoudre un invendu, réservé admin) : HTTP 403 (G4 ; `routes/unsold.js:145`).
3. Lecture d'un colis ou d'une commande de CM depuis KM : HTTP 403 (G1).
4. **À VÉRIFIER** (écart serveur / écran, à arbitrer par le propriétaire) : pour les cinq gestes `execution.*` ci-dessus, le serveur admet un responsable de marché qui détiendrait la capability (garde `forceCapability: true`, projection du rôle Hub ou relais : `middleware/require-market-execution-capability.js:303`, `routes/admin-operations-workspace.js:49-62`), alors que l'écran V44 ne l'offre qu'en consultation. Aucun bouton n'est donc visible : le partenaire ne doit pas s'attendre à pouvoir jouer ces gestes en V44, même si la délégation existe.

Observation partenaire : ____

---

## RM09 — Incidents et escalade

**Objectif métier** : suivre les litiges clients du marché et savoir à qui les escalader.
**Prérequis** : `client.case.handle`. Fixture : J03 (incident de disponibilité sur P03).

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `client.case.handle` | NON RACCORDÉ | Aucun écran V44 (aucune occurrence `client-cases` dans `public/dashboards/v43|v44`) | Aucun | Aucun | Aucun | Routes seules : `routes/market-delegation-client-case.js:81,104` ; service `services/market-delegation-client-case-service.js:46`. L'écran existe dans l'ancien front canonique (`public/dashboards/canonical/js/market-client-case.js`), **non servi par V44** |

**À retenir pour la démonstration** : en V44, l'escalade d'un incident passe par le centre « Alertes & exceptions » (atelier RM01, `decision_signal.manage`), pas par un écran de traitement de litige.

**INTERDIT à vérifier**
1. `PUT /api/market-delegation/markets/KM/client-cases/disputes/<id>` sans `client.case.handle` : HTTP 403 `MARKET_CAPABILITY_REQUIRED` (G2 ; `services/market-delegation-client-case-service.js:46`).
2. Même appel sur CM : HTTP 403 (G1).

Observation partenaire : ____

---

## RM10 — Finance et rentabilité

**Objectif métier** : suivre la finance de son marché, demander et confirmer les règlements, et reconnaître ce qui reste au groupe (coûts partagés, tableau de bord global, pertes de garde).
**Prérequis** : `finance.read` ; `finance.act` ; `settlement.receive`. Fixture : J01 (effets financiers).

| Capability | Statut | Chemin d'écran | Geste exact | Résultat visible attendu | Contrôle d'effet réel | Preuve code |
| --- | --- | --- | --- | --- | --- | --- |
| `finance.read` | VISIBILITÉ | Menu « Finance & comptabilité » | Ouvrir, onglets de lecture | Encaissements, factures, journal du marché KM | Lecture seule | Serveur : `routes/admin-finance-accounting-workspace.js:45,206` ; `routes/admin-dashboard-market.js:123`. Écran : `public/dashboards/v43/finance/finance-adapter.js:18,113` ; menu : `services/session-capabilities-service.js:44` |
| `finance.act` | ACTION AUTORISÉE | « Finance & comptabilité » → panneau « Règlements de marché » ; « Garde cash » → « Contrôler et clôturer » | Cliquer « Demander le règlement » sur un règlement prêt ; ou contrôler la réception finale | Règlement « demandé » ; ou « Réception finale contrôlée : circuit clôturé. » | Relecture de la ligne (statut) ; audit ; la preuve est relue avant d'afficher le succès | Serveur : `routes/admin-finance-accounting-workspace.js:46,328,342,385` ; `routes/market-delegation-settlement.js:110` ; `services/market-delegation-settlement-service.js:53,72`. Écran : `public/dashboards/v43/finance/market-settlement-actions.js:142,70` ; `finance-views.js:35` ; `finance-boot.js:65,87` ; `finance-accounting-workspace.js:640-650` |
| `settlement.receive` | DÉPENDANCE AUTRE ACTEUR | Même panneau « Règlements de marché » | Cliquer « Confirmer la réception » sur un règlement **déjà payé par le centre** (note facultative) | Règlement « reçu » | Relire la ligne | Serveur : `routes/market-delegation-settlement.js:128` ; `services/market-delegation-settlement-service.js:62,115`. Écran : `market-settlement-actions.js:70,144` (n'apparaît que si l'état est « payé » ; le paiement est consigné par le centre, l.67-69) |
| `structure.event.record` | NON RACCORDÉ | Aucun écran V44 | Aucun | Aucun | Aucun | Routes seules : `routes/market-delegation-structure-event.js:58,80` ; `routes/admin-pricing-workspace.js:708,720,747` |
| `group_cost.allocate` | ACTION INTERDITE | Aucun écran | Aucun | Aucun | Aucun | `config/market-delegation-capabilities.js:129,177` (`BOUNDARY`, groupe, `CENTRAL_ONLY`, aucune route ne la consomme) |
| `dashboard.global.read` | ACTION INTERDITE (lecture globale réservée au centre) | Aucun écran pour le partenaire | Aucun | Aucune vue « tous marchés » | Aucun | `config/market-delegation-capabilities.js:130,176` ; seule occurrence de la chaîne : `services/dashboard-admin-context.js:134` (mode global) |

**Dépendance** : un règlement doit d'abord être attesté (« Attester le montant ») et payé par le centre (`market-settlement-actions.js:67-71`) ; le partenaire demande puis confirme la réception, il ne consigne pas le paiement.

**INTERDIT à vérifier**
1. `POST /api/admin/workspaces/accounting/market/KM/custody/losses` (décision de perte de garde, réservée au centre) : HTTP 403 (G4 ; `routes/admin-finance-accounting-workspace.js:402`).
2. `GET /api/admin/entities/clients` (vue globale) : HTTP 403 (G4 ; `routes/admin-client-index.js:117`).
3. Règlement du marché CM depuis KM `POST /api/market-delegation/markets/CM/settlements/<id>/request` : HTTP 403 (G1 ; `routes/market-delegation-settlement.js:110`).
4. « Consigner le paiement » n'est pas proposé au partenaire (`market-settlement-actions.js:67-71`, mode délégué : demande et réception seulement).

Observation partenaire : ____

---

## Écrans et gestes hors contrat, à classer (ajout demandé par le mandat)

| Élément | Statut | Preuve code |
| --- | --- | --- |
| Menu « Mon marché » : dossier du marché avec panneau « Gestion du marché » (market-team, markets-management) | À VÉRIFIER : le contenu exact pour un responsable de marché n'a pas été lu en détail (gestion de règlement/garde dans `markets-management.js` selon `finance.act`, `settlement.receive`, `cash.custody.receive`) | `public/dashboards/v43/b5-boot.js:399` ; `public/dashboards/canonical/js/markets-management.js` |
| Menu « Stock local & invendus » : lecture des invendus | VISIBILITÉ ; résoudre un invendu = admin | `routes/unsold.js:45,145` ; `public/dashboards/v43/stock/stock-read.js:41` |
| Menu « Commandes » : détail de commande, observation caisse | VISIBILITÉ | `public/dashboards/v43/records/records-read.js:144,392` |
| Menu « Utilisateurs » (staff central, matrice multi-marchés) | ACTION INTERDITE | `public/dashboards/v43/b5-boot.js:422,429` (`state.central`) ; `routes/market-delegation-team.js:101` |
| Routes `performance`, `cost-statement`, `customs-shipments`, `payment-accounts` | NON RACCORDÉ (aucune occurrence dans le front V44) ; capability exacte non relevée | `routes/market-delegation-performance.js:35` ; `…-cost-statement.js:33` ; `…-customs.js:33` ; `…-payment-accounts.js:33` |
| Menu « Communications » (`client.read`) | NON RACCORDÉ pour le contrat (lecture de messages, hors des 48 capabilities) | `services/session-capabilities-service.js:38` ; `public/dashboards/v43/b5-adapter.js:121` |
