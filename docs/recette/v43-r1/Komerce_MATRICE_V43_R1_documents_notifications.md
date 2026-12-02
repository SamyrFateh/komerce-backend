# Komerce — Matrice V43 R1 : amendement Documents & notifications

**Statut : candidat à validation propriétaire.** Le gel initial reste conservé ; cet amendement ne modifie aucun autre geste métier.

- Référence R1 : `Komerce_V43_R1_centre_documents_notifications.html`
- SHA-256 R1 : `0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98`
- Base : `Komerce_V43_REFERENCE_GELEE.html` et `Komerce_MATRICE_V43_GELEE.md`, inchangées.
- Navigation : Dossiers → Documents & notifications. Le nombre de destinations principales centrales passe de 19 à 20.

## Amendement fonctionnel

| Fonction | Cible V43 R1 | Source canonique / raccordement |
|---|---|---|
| Documents émis | Registre factures, avoirs/reçus de remboursement, reçus wallet, preuves de retrait | `invoices`, `transaction_documents`, services documentaires propriétaires |
| Notifications émises | Catégories Commandes, Paiements, Livraison & retrait, Annulations & remboursements, SAV & demandes, Fidélité, Authentification | `notification_log`, `client_notifications`, journaux SMS et autres sources selon couverture réelle |
| Suivi des émissions | Génération documentaire, envois, échecs, ignorés/journalisés, états in-app distingués | États sources, pas de déduction de livraison ou lecture à partir de `sent` |
| Historique individuel | Recherche client, commande, référence, catégorie, canal, état, dates et marché | Identifiant propriétaire stable ; jointures contrôlées côté serveur, pas de rapprochement incertain par numéro seul |
| Dossier 360 | Entrée contextualisée depuis Commande 360 et Client 360, retour au dossier | Même registre ; filtre marché et référence exacts |
| Pièces originales | Consultation et téléchargement privés, contrôlés par les droits | Reprendre les PDF canoniques immuables ; ne pas régénérer à l'ouverture du registre |

## Règles à préserver

- Aucun nouveau writer documentaire ni notification ; aucune émission en ouvrant le centre. La décision métier reste au service propriétaire.
- Facture après paiement confirmé, remboursement après exécution confirmée, preuve de retrait après retrait réel. Séparer documents clients et internes ; aucun reçu de contribution artificiel pour les listes partagées.
- Notification in-app essentielle, idempotente et acquittement distinct de l'état métier ; historique administratif distinct du flux client actif. Pas de pièces jointes ni de liens documentaires WhatsApp.
- Authentification : métadonnées minimales réservées à l'autorité habilitée, jamais OTP, jeton, lien magique ou contenu sensible. Le mock liste la catégorie mais ne simule aucun secret.
- Les catégories constituent une classification UX proposée ; conserver les clés d'événement exactes des sources. Inventorier les types effectivement émis et signaler les données non disponibles.
- Direction, responsables marché et Support : visibilité proposée dans le mock. La délégation de lecture, la portée individuelle, le masquage et les refus inter-marchés restent à établir côté serveur. Les routes historiques ne prouvent pas ces droits.
- Finance reste propriétaire de ses pièces et écritures ; le centre client est une projection, pas une comptabilité. Aucun envoi manuel ou rejeu libre ajouté.

## Sources GitHub de référence (SHA historique 749bc934)

- [Doctrine documents transactionnels](https://github.com/SamyrFateh/komerce-backend/blob/749bc9345755e091bbe28f50f2b2bb0658d05109/docs/doctrine/DOCTRINE_DOCUMENTS_TRANSACTIONNELS_KOMERCE.md)
- [Doctrine notifications client](https://github.com/SamyrFateh/komerce-backend/blob/749bc9345755e091bbe28f50f2b2bb0658d05109/docs/doctrine/DOCTRINE_NOTIFICATIONS_CLIENT_KOMERCE.md)
- `routes/invoices.js` : GET `/api/invoices` (admin), routes par commande avec garde historique et génération possible ; préférer une projection sans mutation et vérifier portée réelle.
- `routes/notification-api.js` : GET `/api/v2/notifications` et `/stats` (admin) ; filtres référence/canal/événement, couverture client et marché à compléter.
- `services/client-notification-service.js` : événements in-app et cycle de vie distinct.

## Contrôles et limites

11/11 contrôles Chromium ciblés réussis via chargement direct du HTML : registre, notifications, recherche, détail, synthèse, isolation KM simulée, absence d'accès agent Hub, lien Commande 360, contexte exact, retour au dossier, absence d'erreur JS observée. La navigation `file://` est bloquée dans l'environnement ; `set_content` a permis les tests de maquette.

Les données, dates, références et événements du candidat sont des exemples de démonstration ; aucun PDF réel, envoi réel, reçu de livraison ni droit serveur n'est certifié. La couverture complète de l'historique, les téléchargements privés et le mapping des catégories restent à raccorder. La documentation utilisateur demeure à rédiger. Aucun changement GitHub ou staging.

---

## Matrice gelée initiale (conservée ci-dessous)

# Komerce — Matrice fonctionnelle V43 gelée

**Date : 2 décembre 2026. Décision propriétaire : gel de la matrice fonctionnelle.**

Statut : **référence de conception pour le raccordement staging ; documentation à rédiger ; certification serveur non acquise.** Le gel porte sur les responsabilités, destinations, gestes, navigation et règles de design. Il n'interdit pas la correction d'un défaut de raccordement ni la restitution d'un geste historique omis. Toute évolution fonctionnelle volontaire est identifiée séparément.

## 1. Références immuables

- HTML de référence : `Komerce_V43_REFERENCE_GELEE.html`, copie à l'identique du candidat `Komerce_V43_navigation_horizontale.html`.
- SHA-256 HTML : `4d32d0abc122a8de182e25a3397a3c214a2848ad48affa4bf20f0521220af326`.
- Ancien Canonical audité : [commit 749bc934](https://github.com/SamyrFateh/komerce-backend/commit/749bc9345755e091bbe28f50f2b2bb0658d05109). Ce SHA est la référence comparative historique, pas une affirmation de la tête actuelle du dépôt.
- Plan : `Komerce_PLAN_CONVERGENCE_V43.md` ; audit initial : `komerce-audit-parite-v43(1).md`.
- Cette matrice remplace la matrice intermédiaire des lots 0/1 pour les destinations. La sous-matrice équipe/réseau est conservée comme registre des autorités à raccorder.

## 2. Navigation de référence

Deux niveaux horizontaux, sans barre latérale permanente. Onglets locaux au métier. Les entrées affichées dépendent des droits et du périmètre, pas du profil simulé seul une fois raccordé.

| Domaine | Rubriques du candidat de référence |
|---|---|
| Pilotage | Pilotage ; Commerce |
| Opérations | Alertes & exceptions ; Supervision des opérations ; Hub ; Expéditions & douane ; Comptoir Relais |
| Offre | Sourcing & import ; Catalogue ; Stock local & invendus |
| Dossiers | Commandes ; Clients |
| Gestion | Prix & économie ; Finance & comptabilité ; Marchés & responsables (Mon marché pour le responsable local) |
| Administration | Utilisateurs ; Paramètres ; Certifications ; Documentation (Aide pour les profils non-admin) |

**19 destinations principales possibles** pour le profil central, réparties dans six domaines. Le suivi administratif des achats reste une destination contextuelle, hors menu principal. La proposition antérieure de 17 entrées n'est pas le comptage du HTML final. Les dossiers et liens directs ne constituent pas de nouvelles rubriques.

## 3. Correspondance des 22 destinations historiques

Statuts : **M** = représentée dans le mock, données/gestes éventuellement simulés ; **R** = regroupée ou contextualisée ; **D** = documentation à rédiger ; **A** = accès ou fonction à raccorder. Aucun de ces statuts ne signifie certification backend. La colonne « à raccorder/vérifier » sert de checklist, pas de nouveau chantier de refonte.

| # | Ancienne destination | Destination gelée | État | Périmètre à préserver / raccordement |
|---|---|---|---|---|
| 1 | À traiter | Opérations > Alertes & exceptions | M | File transverse unique, filtres, propriétaire, accès au dossier exact, clôture dans le poste propriétaire. |
| 2 | Hub | Opérations > Hub | M | Accès direct ; Kanban unique, achats/confirmation, réception/contrôle, étiquetage, KomBox, départ, réouvertures, historiques, gestion et équipe ; onglets À venir/Au Hub/Dossiers/Exceptions sur les mêmes objets. |
| 3 | Expéditions & douane | Opérations > Expéditions & douane | M | Manifestes, transit, douane, preuves de custody, coûts, poste transitaire limité à ses gestes et droits. |
| 4 | Relais live | Opérations > Comptoir Relais | M | Accueil, recherche, mini-Kanban À venir/Au relais, scan KomBox, tri, remise/retraits partiels, SAV et caisse. Aucun paiement au retrait. Garde détaillée §4. |
| 5 | Achats fournisseurs | Suivi administratif contextuel Hub/Finance/Sourcing selon droits | R | Registre, preuves, anomalies, reliquats, clôture/réouverture ; décision fournisseur dans PO, débit Finance distinct. Préserver les fonctions non dupliquées. |
| 6 | Sourcing | Offre > Sourcing & import | M | Sources, connecteurs, onboarding, import, passages, corrections des faits source, demandes, historiques et preuves. |
| 7 | Pilotage | Pilotage > Pilotage | M | KPI et drills, fraîcheur et périmètre ; aucune autorité de calcul économique concurrente. |
| 8 | Commerce | Pilotage > Commerce | M | Ventes payées, commandes, acheteurs, assortiment, cohortes ; métriques disponibles uniquement. |
| 9 | Opérations | Opérations > Supervision des opérations | M | Chaîne 1–6, jalons, causes et dossiers ; lecture transverse sans gestes concurrents. |
| 10 | Commandes | Dossiers > Commandes | M | Recherche, dossier 360, paiements, preuves, reliquats, incidents, SAV, remboursements selon droits. |
| 11 | Clients | Dossiers > Clients | M | Dossier client, commandes et demandes, On Demand et support ; isolation marché/relais. |
| 12 | Catalogue | Offre > Catalogue | M | Registre global pré-KPR/KPR, taxonomie, contenu FR, médias, qualité, gel et levée, approbation ; catalogue pays (prix, plancher, corridor, exposition). Raffinerie automatique, diagnostic technique lecture seule. |
| 13 | Prix & économie | Gestion > Prix & économie (ECO V13) | M | Six centres, coûts réels, imputations, activité Hub, consolidation, refacturation et FX ; une seule autorité. |
| 14 | Vue finance | Gestion > Finance & comptabilité > Synthèse | R | Flux natifs, garde, PSP, règlements et rapprochements. |
| 15 | Comptabilité | Gestion > Finance & comptabilité | R | Journal, preuves, débits fournisseurs, remboursements, factures et rapprochements, dont vues ECO communes. |
| 16 | Invendus | Offre > Stock local & invendus | M | Retours, contrôle, orientation W3, offre locale autorisée ; pas de remise en vente automatique. |
| 17 | Responsables pays | Gestion > Marchés & responsables / Mon marché | M | Cycle de vie, mandat, readiness, équipe, réseau, plafonds, ouverture/suspension et sortie de mandat. Pas de page Espaces de travail redondante. |
| 18 | Utilisateurs | Administration > Utilisateurs ; équipes Hub et marché | R | Identité unique, invitation, affectation, rôle, révocation, réinitialisation ; création déléguée agent Hub/relais à établir côté serveur. |
| 19 | Relais & prestataires | Marchés > Réseau ; Sourcing ; Expéditions ; Administration > Certifications | R | Pas de registre métier concurrent. Préserver création/modification/suspension/réactivation, affectations et gestion des partenaires suivant les droits ; certifications en lecture seule. |
| 20 | Paramètres | Administration > Paramètres ; accès local contextuel | R | Paramètres centraux, politiques de caisse et paiement ; réglages dans leur espace propriétaire. Ne pas inventer d'écriture locale. |
| 21 | Documentation | Administration/Aide > Documentation | D | Rédiger les procédures, par rôle et geste, sur le périmètre gelé. Les raccourcis existants ne sont pas un manuel. |
| 22 | Recette guidée | Administration/Aide de recette (admin staging) | A | Golden E2E à raccorder, sans accès agent ni intégration des actes de recette à l'exploitation. |

## 4. Invariants métier et ergonomie gelés

- **Hub** : un seul poste de travail et un seul Kanban ; Responsable Hub et agent Hub conservent leurs gestes respectifs. Les vues Direction/marché ne confèrent pas de droits supplémentaires. KomBox est l'unité physique ; les étapes et scans validés restent inchangés.
- **Relais** : encaissement à la commande, réception et tri, remise par scan, retraits partiels et historique. Mini-Kanban À venir/Au relais calculé sur les mêmes articles, pas un deuxième stock.
- **Caisse** : déclaration de remise ≠ transfert ; seule l'acceptation effective transfère la garde, éventuellement partiellement ; refus = maintien de garde. Réception finale contrôlée indépendamment et attribution aux encaissements d'origine. Circuits et plafonds réels issus du moteur existant, non du scénario fictif AJ01/KM. Finance consulte la même garde ; aucun solde concurrent.
- **Économie** : ECO V13 unique, six centres de coûts, coûts réels avec justificatifs, activité et refacturation Hub ; pas de marge ou de FX concurrent. Finance conserve la preuve de règlement.
- **Identités** : registre unique, délégation bornée par marché/Hub, aucun grant implicite, aucun secret affiché, séparation des capacités d'identité, de réseau et de finance.
- **Design** : `komerce-design-tokens` comme socle CSS commun, composants et styles partagés à poursuivre lors du raccordement sans modifier le design validé ; pas de barre latérale permanente. Les styles hérités ne sont pas tous mutualisés à ce stade.
- **Données** : maquette = interface de référence ; API = vérité. Les jeux fictifs, scénarios, calculs de démonstration et boutons simulés ne deviennent pas des autorités métier.

## 5. Reste à faire (sans rouvrir le gel)

1. Rédiger Documentation par rôle et geste, sur les procédures validées (Hub, Relais/caisse, transitaire, responsables marché, Sourcing, Catalogue, ECO/Finance, Support, Administration).
2. Raccorder le candidat aux API propriétaires existantes ; compléter uniquement les capacités manquantes, notamment la création déléguée de profils agents et les refus/contrôles serveur associés. Réutiliser les objets, identités et sources canoniques.
3. Vérifier les gestes spécifiques dont la couverture n'est pas démontrée : réglages, achats administratifs, prestataires, On Demand, cas de garde complexes, Golden E2E, isolation et habilitations. Un manque fonctionnel historique est une correction de parité, non une nouvelle conception.
4. Basculer sur staging, contrôler en Chromium desktop et corriger au fil des recettes ciblées. Garder les contrôles CI requis ; suite complète/23 rubriques marché et campagne 46 lors de la certification finale, pas à chaque retouche.

**Décision : GO gel de la matrice de conception pour raccordement ; pas de déclaration de certification ou de bascule production.** Aucun fichier du dépôt ni environnement staging modifié par ce gel. La copie HTML est strictement identique au candidat fourni ; la documentation demeure à écrire.

## Annexe — Sous-matrice équipe et réseau (autorités historiques)

Les statuts et notes ci-dessous proviennent du lot 0/1 et restent une liste de vérification des contrats serveur ; ils ne décrivent pas tous les enrichissements UI ultérieurs.

Préfixes : M = `/api/market-delegation/markets/:marketCode`, A = `/api/admin`, H = `/api/hub`. Les permissions réelles sont lues du serveur ; les rôles du mock ne sont pas des grants. P = partiel / simulé, M = manque. Chaque ligne représente un geste ; les variantes de rôles et gardes détaillées restent à étendre.

| Geste | Ancien / source API | Cible V43 | Autorité / périmètre | UI | Écart / preuve restante |
|---|---|---|---|---|---|
| Lire équipe | GET M/team | Mon marché > Équipe | Marché autorisé | P | Liste/états réels et plafonds |
| Inviter collaborateur | POST M/team/invitations | Équipe > Inviter | team.invite | P | Choix capacités simulé ; payload email/capabilities et acceptation réels |
| Accepter invitation | POST /api/market-delegation/team/invitations/:token/accept | Parcours d'activation | Identité invitée | M | Écran externe et refus à inventorier |
| Modifier capacités | PUT M/team/:membershipId/capabilities | Équipe > Capacités | team.grant + team.revoke ; pas d'auto-modification | P | Sous-ensemble de 6 capacités fictives sélectionnables, source réelle actor_grantable_capabilities |
| Révoquer adhésion | DELETE M/team/:membershipId | Équipe > Révoquer | team.revoke | P | Simulation avec confirmation ; refus du serveur |
| Annuler invitation | DELETE M/team/invitations/:invitationId | Équipe > Annuler | team.revoke | P | Simulation ; état PENDING réel |
| Lire réseau | GET M/network/relais | Réseau & relais | network.read | P | Données réelles |
| Créer relais | POST M/network/relais | Réseau > Ajouter | network.create | P | Payload réel, rattachement, livrabilité |
| Modifier relais | PUT M/network/relais/:relaisId | Réseau > Modifier | Autorité réseau | P | Formulaire ajouté ; champs contrat à valider |
| Suspendre relais | POST M/network/relais/:relaisId/suspend | Réseau > Suspendre | Autorité réseau | P | Règles métier exactes à vérifier |
| Réactiver relais | POST M/network/relais/:relaisId/activate | Réseau > Réactiver | Autorité réseau | P | Règles métier exactes à vérifier |
| Lister agents existants | GET M/network/relais-agents | Réseau > Rattacher | Autorité réseau | P | Liste réelle |
| Affecter agent existant | POST M/network/relais/:relaisId/agents | Réseau > Rattacher | Autorité réseau, même marché | P | Refus inter-marchés à certifier |
| Créer agent relais | POST A/users (central) | Équipe > Nouveau profil agent relais | Délégation locale à établir, rôle agent_relais | P | Préparation uniquement ; pas de compte réel |
| Créer agent Hub | POST A/users (central) | Hub > Gestion > Administration | Délégation Hub à établir, rôle agent_hub | P | Préparation uniquement |
| Préparer invitation Hub | POST A/users/:id/resend-invitation (route centrale, pas un provisionnement) | Gestion > Équipe Hub | Autorité à établir | P | Aucune invitation envoyée |
| Préparer suspension Hub | DELETE A/users (ne pas assimiler à suspension) | Gestion > Équipe Hub | Politique à arbitrer | P | Demande simulée ; pas de suppression ni suspension réelle |
| Modifier rôle global | PUT A/users/:id/role | Utilisateurs centraux | Garde centrale | P | Inventaire UI restant |
| Affecter scope | POST A/users/:id/market-scopes | Utilisateurs centraux | Garde centrale | P | Inventaire UI restant |
| Retirer scope | DELETE A/users/:id/market-scopes/:marketCode | Utilisateurs centraux | Garde centrale | P | Inventaire UI restant |
| Réinitialiser identifiants | PUT A/users/:id/password | Utilisateurs centraux | Garde centrale | P | Inventaire UI restant ; pas de secret dans mock |
| Lire administration Hub | GET H/administration | Hub > Gestion | Garde admin/agent_hub constatée ; vérifier capacité Direction | P | Ne prouve pas création déléguée |
