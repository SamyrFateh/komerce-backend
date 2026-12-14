# Mandat Work — V44 par poste métier

## Références
- PR unique de reprise : https://github.com/SamyrFateh/komerce-backend/pull/5840
- Branche : `gpt/v44-functional-workspaces`
- Mock autonome interactif : `docs/recette/v44/mock-portail-par-poste.html` (ouvrir dans Chromium local, hors serveur).
- PR #5839 : correctifs contextuels Expéditions/Douane à examiner et intégrer sans double implémentation.
- Chantier G6 #5815 indépendant : conserver ses preuves, ne pas rejouer les acquis.

## Doctrine validée
Un profil existant = son poste. Pas de nouveau rôle, matrice d'affectation ou cumul de fonctions dans ce lot. Les habilitations serveur déterminent exclusivement les lectures et gestes. Le mock est une référence de présentation, pas un moteur d'état, un modèle d'autorisation ou une source de données.

Bandeau permanent, compact et horizontal : Sourcing & offre → Commande → Paiement → Achats fournisseurs → Hub (réception, contrôle, KomBox) → Transport international → Douane → Logistique locale → Réception relais → Remise client → Clôture financière. Repère import de référence : les autres parcours peuvent différer. Surbrillance du périmètre du poste, jamais un statut d'avancement fictif. Sur mobile, défilement horizontal ou version compacte. Pas de navigation vers une destination interdite.

## Ordre d'exécution
1. Hub : finaliser le Kanban existant, colonnes commandes/achats/réception et contrôle/KomBox/expédition, suivi aval distinct. Vérifier engagements, paiements et fonctions réellement autorisées. Conserver multi-PO, scans, mode manuel, références et formulaires canoniques.
2. Transitaire : files par étape et une action contextualisée sur un dossier relu. Après arrivée, consultation; la douane ne relève plus de lui.
3. Douane : poste administratif existant (pas de nouveau rôle), dossier/justificatifs/droits/mainlevée; distinguer retenue et mainlevée. Logistique locale seulement après libération réelle. Réconcilier #5839.
4. Relais : comptoir, recherche/scan, réception, remise, encaissement distinct; seulement le relais assigné.
5. Finance : transactions, paiements autorisés, garde cash, rapprochements; devises réelles non additionnées.
6. Sourcing : file/kanban de qualification à partir de lecteurs et gestes existants. Support : seulement si lecteur et droits réels; ne pas simuler de tickets.
7. Direction et responsable marché : supervision consolidée, périmètres délégués, liens vers dossiers; aucune écriture implicite. Ne pas supprimer leurs destinations existantes.

Navigation cible : Mon poste, Mes opérations, Mes exceptions, Mon historique lorsque les lecteurs existent. N'afficher ni historique vide trompeur, ni faux compteurs. Garder les accès de consultation et l'aide autorisés. Références cliquables; contexte marché/devise/objet maintenu. Une étape, un responsable, un geste. Pas de drag-and-drop qui simule une mutation. Utiliser les composants et writers existants; ne pas toucher à la maquette gelée.

## Recette
Travailler exclusivement en local, Chromium et PostgreSQL isolés, sans toucher staging/production. Utiliser les scripts locaux et les comptes de recette existants. Pour chaque profil : connexion réelle, bon poste initial, bandeau, absence des gestes hors périmètre, liens et retour, changement de marché autorisé, états vides/erreurs, mobile. Vérifier au moins une opération pertinente avec lecture serveur et preuve si nécessaire, sans rejouer les validations G6 déjà acquises. Vérifier que la recette guidée ouvre le poste correspondant à l'acteur et conserve ses identifiants. Préserver les chemins existants et les sélecteurs E2E ou adapter explicitement les tests.
Publier les résultats et captures par poste dans la PR; lister KO et non testés, ne pas annoncer vert sans preuve. Aucun merge ni déploiement avant recette.

## État de reprise
Le socle de navigation et le bandeau desktop, ainsi que la séparation du Kanban Hub / suivi aval, sont déjà commités dans #5840. 1 536 combinaisons pures de navigation vérifiées antérieurement; contrôles syntaxiques réalisés. Jest/Chromium réel et intégration mobile restent à faire. Le mock autonome a été ajouté pour le handoff; il est une consolidation de la maquette de conversation, pas une copie pixel à pixel et n'a pas encore été testé en navigateur.

**Livrable : V44 réorganisée, poste par poste, dans la même PR, avec preuves locales. D'abord simple, fonctionnel et lisible.**

### Revue propriétaire Sourcing (14/12)
Le Sourcing intervient en amont : qualification d'une unité avec preuve, prix et disponibilité, puis revue/approbation d'observation selon les autorisations existantes. Aucun achat ni geste de transmission au Hub. Le référentiel fournisseurs (y compris les fournisseurs locaux et WhatsApp référencés par Komerce) est distinct du poste. Candidats et Sources disposent d'entrées propres. Exceptions : lecture des offres suspendues/à renouveler, page par page, sans double writer. Historique : passages existants (ne pas assimiler à un historique exhaustif des qualifications). Création fournisseur à raccorder uniquement après identification du contrôleur et des droits réels. Validation Chromium locale requise.

### Revue propriétaire Transitaire (14/12)
Deux entrées : Mon poste et Mon historique. Une seule file cliquable, recherche et compteurs filtrants ; le sélecteur natif est conservé comme mécanisme interne de lecture, sans doublon visible. Un seul geste principal dépend des preuves physiques du dossier. Les scans de réception, chargement, départ, les justificatifs et la confirmation de l'arrivée restent distincts et soumis aux règles serveur. Le suivi documentaire reste contextuel. Historique en lecture seule des prises en charge attestées ; aucune action de douane ni logistique locale. Transit historique par colis conservé s'il existe des colis projetés. Recette Chromium locale requise.

### Revue propriétaire Douane & acheminement local (14/12)
Pas de poste supplémentaire : même espace administratif, filtres avant arrivée, à dédouaner, retenues, à acheminer et historique. Après mainlevée, confirmation de l'acheminement local par le writer existant (admin/agent Hub selon droits et contexte). Le Hub conserve son accès autorisé ; pas de doublon du geste dans la vue transport administrative générale. Le responsable marché reste limité à la retenue et sa levée ; aucune extension de droits. La réception appartient au relais. Recette locale obligatoire.

### Revue propriétaire Support / SAV & remboursements (14/12)
Le Support conserve uniquement le suivi Hub en lecture et les procédures selon droits réels. Le relais traite le retour et accède directement au parcours G8 espèces depuis Retours & SAV. Le contrôleur G8 reste unique, avec l'identité du détenteur habilité, l'engagement de remise et la confirmation après remise réelle au payeur initial (quittance, signature et témoin). Décisions et autorisations : administration. Finance : rapprochement. Aucun droit ajouté au profil Support. Le lien ouvre la file canonique des remises affectées ; préselection d'une commande SAV et intégration plus fine restent à vérifier, pas de nouveau writer. Recette locale obligatoire.

### Revue propriétaire Direction (14/12)
Accueil Pilotage global ; chaîne opérationnelle, alertes, commerce, finance & économie et marchés accessibles directement. Les autres accès autorisés restent classés et accessibles sans doublon. Le comparatif utilise les lectures unifiées existantes par marché, sans total multidevise ni changement du nombre de requêtes ; stocks distincts des flux et du mois économique. Commandes bloquées non certifiées tant que leur population justificative ne l'est pas. Validation locale obligatoire : choix marché/période, fraîcheur, refus, liens réels, mobile, accès à tous les domaines.

### Revue propriétaire Responsable marché (14/12)
Accueil Mon marché (pilotage serveur si autorisé), chaîne, alertes, Atelier économique, commerce, finance et retenues en accès directs selon destinations. L'Atelier économique ouvre la surface canonique existante /admin/workspaces/pricing (marché explicite seulement si pricing.read sur ce marché, sinon sélection canonique) : pas de deuxième cockpit ni de nouveaux calculs, pas de copie des formulaires V7/V6. Centres de coûts / Activité / Rentabilité et doctrine figée #5280, charges et budgets locaux selon capabilities, quotes-parts centrales en lecture seule. Navigation vers l'Atelier en pleine page ; la continuité visuelle et le retour V44 doivent être vérifiés en Chromium local, ainsi que l'affichage des quotes-parts et les gestes locaux autorisés. Aucune modification du moteur économique ni extension de droits.

### Premier balayage des neuf espaces
`audit-v44 all -MockOnly` : comptes réels, entrées principales par rôle, 1440/900/390, passage explicite Douane et entrée canonique ECO. Écritures métier bloquées ; conserver les captures et les gaps (dont comptes manquants). Ce balayage n'est pas une certification complète : gestes contextuels, sous-onglets, rapprochements et revue visuelle restent nécessaires. Le recensement historique FULL_CENSUS doit être réaligné sur le nouveau menu avant utilisation.

### Reprise Hub — conformité poste par poste
Référence de présentation : mock HTML de handoff et précisions propriétaire ultérieures (six colonnes natives avec réception relais en suivi aval, pas cinq colonnes fictives). Menu agent unique Mon poste / Mes exceptions / Mon historique, sans second accès Hub ; commandes natives conservées mais non affichées en doublon. Le retour Mon poste efface le filtre de file, les lecteurs exceptions/historique restent actifs lors du rafraîchissement si le contexte est valide. Recette ciblée `audit-v44 all -HubOnly` : tous les agents disponibles, contrôle du menu, du filtre/réinitialisation, des vues, horizontalité sur 1440/900/390. Pas de preuve de conformité visuelle ni de gestes au nouveau SHA avant captures locales. Ne pas modifier le mock de référence pour faire passer les tests.

### Reprise transversale et Relais — second lot
Une destination déjà représentée dans le menu principal ne réapparaît pas dans les accès secondaires ; les destinations distinctes (notamment caisse canonique) restent accessibles. Comptoir : un seul dossier déplié, action éligible avant les articles et l'identité protégée, preuves et détails accessibles à la demande ; aucune mutation supplémentaire. Atelier : si ALL et exactement un marché pricing.read, ouvrir ce marché explicite, sinon conserver la sélection canonique. Audit : distinguer le défilement horizontal prévu du débordement de page, sans supprimer les mesures d'overflow, nested scroll, réseau et contrôles hors zone. Motifs détaillés par viewport. À valider en Chromium, pas de certification visuelle implicite.

### Reprise Transitaire / Douane
Recherche de référence dans les deux files, références natives uniques, contexte du dossier allégé et parcours détaillé repliable. Geste principal mis en avant ; manifeste, progression et justificatifs conservés. Les contrôles natifs de lecture et les writers restent inchangés. Le contrôle local Douane vérifie également le filtre acheminement (lecture). Recette visuelle non exécutée à ce stade.

### Reprise Finance / Sourcing / Support
Finance : règlement fournisseur prioritaire ; lecteurs de suivi regroupés en disclosure, preuve d'engagement/autorisation accessible, aucune exécution bancaire implicite. Remises : ouverture directe du contrôleur canonique dans le poste. Sourcing : formulaire d'unité borné, sélection fournisseur protégée des réponses asynchrones obsolètes, offres et exceptions lisibles sur mobile, titres contextualisés. Support : indication active du lecteur de consultation ou des procédures, aucune création fictive de tickets. Les tests de droits et les contrôleurs existants restent autoritatifs. Vérification réelle locale à faire.

### Reprise Direction / Responsable marché
Même présentation de pilotage contextuelle pour l'administrateur et le responsable marché (périmètre serveur inchangé). Comparatif des résultats mensuels natifs distinct des ventes de période et des stocks ; état du rapprochement affiché. Atelier économique : lien explicite de retour à la V44, sans copier ni recalculer les coûts. Audit : ouverture du périmètre pricing.read si sélection requise, trois vues canoniques Centres de coûts / Activité / Rentabilité et retour au poste. Aucun changement de rôle ni de modèle économique. Recette Windows et comparaison visuelle requises.

### Séparation effective Expéditions / Douane
Direction → Postes métier : deux entrées distinctes, également sur mobile, derrière le même droit serveur shipping. Les anciens onglets combinés restent uniquement internes ; l'espace actif possède son propre lecteur et cache. Expéditions : file transitaire jusqu'à arrivée, historique en lecture seule ; Douane & logistique locale : dossier administratif, mainlevée, puis acheminement. Les modes locaux interdisent mutuellement les formulaires hors poste ; le lien contextualisé Hub reste inchangé. Les formulaires natifs gardent les mêmes noms, preuves, contrôleurs et validations ; présentation simplifiée et responsive. Audit local : deux entrées séparées, un seul lecteur monté, absence du lecteur opposé. Les anciens parcours de recette utilisant le menu fusionné devront être réalignés sans rejouer leurs preuves. Aucune exécution staging.

### Contrôle transversal des frontières métier et navigation mobile
Le menu mobile reprend désormais les entrées exactes du poste, leur état actif et leur disponibilité, en déclenchant la même commande de navigation que le menu bureau. Les accès secondaires déjà couverts ne sont pas répétés ; Expéditions et Douane restent deux entrées distinctes. Le Hub, le Relais et la Finance reflètent les vues natives confirmées lors des navigations contextuelles (retrait/encaissement restent dans Comptoir client ; les clôtures dans Historique). Le balayage mesure l'identité des deux menus à 390 px, sans geste métier. Ce lot ne certifie pas les formulaires visuellement et ne remplace pas la comparaison capture/mock.

### Inventaire visuel des raccordements (mode LinkCensus)
Le runner local authentifié conserve ses gardes réseau/PG, puis explore les liens et commandes de navigation reconnues dans le DOM de chaque compte, sous-menus, détails et onglets inclus. Rejoue uniquement les chemins de consultation depuis le poste et consigne origine, libellé, destination et capture à 1440/900/390. Inventorie séparément les contrôles métier, liens externes, désactivés et commandes non qualifiées ; pas de clic aveugle. Limite de sécurité 1000 tentatives par compte, toute interruption ou dérive reste une lacune. Galerie index.html locale et report.json ; aucune certification visuelle implicite. Ne pas transmettre les captures contenant des données client à un tiers.
