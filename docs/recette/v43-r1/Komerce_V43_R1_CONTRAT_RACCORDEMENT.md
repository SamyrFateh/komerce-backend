# Komerce — Contrat de raccordement V43 R1

**Décision : GO préparation et intégration ; pas encore GO bascule ni certification.**

## 1. Références et périmètre

- V43 R1 validée par le propriétaire dans la conversation : `Komerce_V43_R1_centre_documents_notifications.html`.
- SHA-256 contrôlé le 02/12/2026 : `0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98` (identique à la matrice).
- `Komerce_MATRICE_V43_R1_documents_notifications.md` : 22 destinations historiques, 20 destinations principales cibles, 6 domaines. La documentation utilisateur demeure à rédiger.
- Dépôt `SamyrFateh/komerce-backend` ; résolution de `main` retournée par l'API GitHub lors de cette préparation : [`749bc9345755e091bbe28f50f2b2bb0658d05109`](https://github.com/SamyrFateh/komerce-backend/commit/749bc9345755e091bbe28f50f2b2bb0658d05109). Revalider la tête au démarrage effectif ; ne pas supposer que staging sert ce SHA.
- Méthode existante : [MAQUETTE_AS_FRONT.md](https://github.com/SamyrFateh/komerce-backend/blob/749bc9345755e091bbe28f50f2b2bb0658d05109/docs/architecture/MAQUETTE_AS_FRONT.md). Inventaire des montages : [bootstrap/api-routes.js](https://github.com/SamyrFateh/komerce-backend/blob/749bc9345755e091bbe28f50f2b2bb0658d05109/bootstrap/api-routes.js).

Aucune modification GitHub, Railway ou staging effectuée dans cette préparation. Ce contrat est un plan exécutable et une matrice de familles API, non un inventaire exhaustif des payloads ni une preuve de parité.

## 2. Principe technique

La maquette est le front : découpage reproductible du HTML/CSS/JS de référence, sans redessin. Un shell horizontal, six domaines, onglets contextuels, une identité visuelle. Un seul candidat intégré pour staging. Des adaptateurs purs par domaine convertissent les réponses API en état de rendu, avec dépendances déclarées et tests de contrat ; pas de calcul métier parallèle. L'état de session, les marchés, affectations et capacités sont lus du serveur. Aucun sélecteur d'acteur fictif, seed, reset, données de démonstration ou résultat de mutation simulé ne doit subsister sur une route opérationnelle. Le HTML inspecté comporte un script principal et sept blocs style, dont `komerce-design-tokens` : découper prudemment, préserver l'ordre de cascade et traiter les modules embarqués selon leur structure réelle. Ne pas supposer que toute la dette CSS est déjà résolue.

Chaque geste métier suit le circuit UI → contrôle de capacité serveur → writer existant → résultat serveur → relecture canonique. Ne jamais fabriquer de succès optimiste ; conserver la saisie lors d'un refus, afficher le motif pertinent, prévenir le double clic. Les gestes manquants sont explicitement indisponibles jusqu'à leur raccordement et bloquent la certification si nécessaires. Une lecture indisponible n'est ni zéro ni un état conforme.

## 3. Registre initial de raccordement par destination

Les préfixes ci-dessous sont constatés dans `bootstrap/api-routes.js`, sauf précision. Ils désignent des familles montées et des pistes de raccordement, pas une affirmation que tous les endpoints, droits ou champs existent. Pour chaque famille, inspecter les routes, les sérialiseurs, les services et les tests avant de câbler un geste. Les chemins contextualisés conservent leur périmètre.

| Destination V43 R1 | Famille API existante / source | Travail restant / autorité |
|---|---|---|
| Pilotage | `/api/admin/dashboard`, `/api/dashboard`, `/api/market-delegation`, ECO | KPIs sourcés, période, marché, fraîcheur ; rentabilité via ECO uniquement |
| Commerce | `/api/admin/dashboard`, `/api/dashboard`, `/api/market-delegation` | Ventes payées, acheteurs et assortiment ; pas de KPI inventé |
| Alertes & exceptions | `/api/admin/action-center`, `/api/agent/action-center` | File unique ; résolution dans le dossier propriétaire |
| Supervision des opérations | `/api/admin/workspaces/operations` | Chaîne 1–6, jalons, causes ; lecture sans writer concurrent |
| Hub | `/api/hub`, `/api/hub-dash`, `/api/purchasing` | Réutiliser le pilote V42, mapper tous les états/gestes V43 ; rôle, PO, réception, KomBox, départ, gestion |
| Expéditions & douane | `/api/admin/workspaces/shipping-customs`, `/api/transit-dashboard`, `/api/admin/customs-shipments` | Manifestes, transit, douane, preuves et coûts ; geste transitaire borné |
| Comptoir Relais | `/api/relay`, `/api/cash`, `/api/market-delegation` | Réception, tri, remise, retraits partiels, caisse/custody ; pas d'encaissement au retrait |
| Sourcing & import | `/api/admin/workspaces/sourcing`, `/api/admin/sourcing` | Sources, import, passages, fournisseurs, preuve et correction source |
| Catalogue | `/api/admin/workspaces/catalog`, `/api/products`, `/api/market-delegation` | Catalogue global / pays, raffinerie automatique, taxonomie, contenu, qualité, exposition et prix |
| Stock local & invendus | `/api/unsold`, `/api/market-delegation` | Retours, orientations et décisions d'offre locale |
| Commandes | `/api/orders`, `/api/admin/entities` | Dossier 360, historique, incidents, paiements et remboursement ; contexte conservé |
| Clients | `/api/admin/entities`, `/api/market-delegation` | Client 360, demandes On Demand, support, portée marché/relais |
| Documents & notifications | `/api/v2/notifications`, `/api/auth/me/documents`, `/api/auth/me/notifications`, `/api/invoices` (route historique), `invoices`, `transaction_documents`, `notification_log`, `client_notifications` | Projection administrative à compléter, identifiant stable, filtres, autorisations, PDF privés et journal exhaustif ; ne jamais déduire réception de `sent` |
| Prix & économie | `/api/admin/economic`, `/api/admin/workspaces/pricing` | ECO V13 unique, six centres, activité Hub, refacturation, coûts et FX ; coordonner chantier #5280 |
| Finance & comptabilité | `/api/admin/workspaces/accounting`, `/api/admin/finance`, `/api/cash`, `/api/admin/market-settlements` | Flux, journal, pièces, garde, PSP, règlements et rapprochements ; ECO reste autorité des coûts |
| Marchés & responsables | `/api/admin/markets`, `/api/market-delegation` | Mandats, cycle de vie, réseau, équipe ; réutiliser capacités et plafonds serveur |
| Utilisateurs | `/api/admin`, `/api/market-delegation` | Identité unique ; délégation des agents Hub et relais à vérifier/compléter |
| Paramètres | `/api/admin`, `/api/market-delegation`, familles propriétaires | Inventorier réglages et droits ; aucun réglage local inventé |
| Certifications | Familles prestataires/contrôles historiques à inventorier | Projections et preuves, pas de nouveau mécanisme de certification |
| Documentation | Contenu à écrire ; procédures par rôle | Pas un moteur métier ; publier les gestes raccordés et les restrictions |
| Achats administratifs (contextuel) | `/api/purchasing`, `/api/hub`, `/api/admin/workspaces/accounting` | Geste unique par autorité ; préserver clôture, preuves, reliquats et distinction paiement |
| Golden E2E (contextuel, staging) | Cockpit historique à vérifier, accès admin | Préserver le parcours de recette ; aucun acte de recette en exploitation |

## 4. Séquence proposée — un candidat, quatre blocs de travail

1. **Socle** : déposer la référence exacte et son empreinte sous contrôle Git ; builder reproductible ; tokens CSS communs ; shell horizontal unique ; session/permissions ; navigation et retour contexte ; garde résidus mock. Candidat isolé en staging, routes opérationnelles inchangées tant que la bascule n'est pas décidée.
2. **Lectures** : réutiliser les projections existantes dans les 20 destinations ; Hub, Relais, ECO et Finance prioritaires. Contrats champs/objets, gestion des erreurs, isolation, comparaisons Chromium avec fixture dérivée du seed uniquement en test.
3. **Gestes** : raccordement vertical complet achats→réception→KomBox→expédition→transitaire→relais→retrait ; flux cash, paiements/retours/On Demand, catalogue/sourcing, mandats et administration ; compléter uniquement les capacités manquantes. Les mêmes objets et writers sont partagés entre les vues. Documenter chacun des gestes avec endpoint, payload, garde, refus et relecture.
4. **Intégration et bascule** : candidat unique avec tous les domaines, coordination ECO #5280 (pas de moteur concurrent ni écrasement du staging), vérification de la tête réellement déployée, données de recette cohérentes. Basculer la navigation canonique sur V43 après GO de recette intégrée ; retirer les anciennes vues redondantes après preuve de parité, sans double maintenance fonctionnelle. Le retour arrière technique doit être identifié et ne pas créer un second système métier.

La méthode historique V42 décrit un interrupteur et une PR de retrait séparée. Ici, l'adaptation proposée est un seul candidat de raccordement intégré avec activation distincte du merge ; le découpage des commits/PR techniques doit suivre les dépendances et la CI, sans multiplier les déploiements ni rouvrir le design.

## 5. Écarts connus à fermer ou à revalider sur la tête courante

- Création déléguée agent Hub/relais et cycle d'activation, capacité et portée exactes ; ne pas donner le pouvoir admin central aux responsables locaux.
- Registre documents et notifications : rapprochement client stable, lecture par marché et rôle, téléchargements authentifiés et immuables, séparation états in-app/outbound, métadonnées d'authentification sans secrets. Routes historiques admin et accès par commande ne démontrent pas le nouveau périmètre ; couvrir refus inter-marchés et accès aux fichiers. Aucune émission documentaire WhatsApp ni rejeu manuel libre.
- ECO V13 : vérifier le raccordement des six centres, initialisation, activité Hub/refacturation, consolidation et lecture Finance, en coordination avec le chantier existant.
- Achats, réglages et prestataires historiques : préserver leurs gestes spécifiques même lorsque l'entrée de menu a été regroupée.
- On Demand, garde cash multihop, exceptions, Golden E2E : confirmer couverture détaillée et droits. Documentation à finaliser sans bloquer la préparation technique.

## 6. Matrice de preuve à remplir pendant l'intégration

Pour chaque écran/onglet/geste, enregistrer : identifiant stable ; rôle/capacité ; périmètre ; route UI ; endpoint + méthode ; champ/payload réel ; service propriétaire ; refus attendu ; état avant/après ; test ciblé et preuve Chromium ; verdict (à inventorier / lecture raccordée / écriture raccordée / écart / certifié). Aucun geste de démonstration ne reçoit le verdict certifié.

## 7. Gates proportionnées

- **Socle** : déterminisme du build, parité visuelle, aucun résidu de simulation, shell unique, droits et retour contexte.
- **Par domaine modifié** : contrat API et tests de refus ciblés, parcours Chromium desktop, aucun affaiblissement des protections requises. Ne pas rejouer sans motif les prévols non impactés.
- **Intégration** : vérifier les 23 rubriques marché et refus, les flux inter-domaines, la couverture des 46 scénarios (oracles indépendants) selon la matrice de certification, preuves documentaires et financières, isolation marché/relais. Pas de suite complète à chaque correction visuelle.
- **Bascule** : SHA GitHub/artefact Railway/staging vérifiés, CI requise verte, aucune simulation, écart bloquant fermé, GO de recette explicite. Pas de production dans ce chantier.

**État au terme de cette préparation : référence vérifiée, architecture et familles API identifiées, contrat préparé. Aucun adaptateur implémenté, aucune PR créée, aucun déploiement ou test serveur effectué dans ce tour.**
