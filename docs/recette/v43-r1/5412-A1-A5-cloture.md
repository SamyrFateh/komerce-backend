# A1–A5 — matrice de reprise et décisions ouvertes

Point de reprise `e24f76d`. État de code contrôlé sur `34b3c833` (clôture négative A3) et `f1442c78` (A5 G01). Les preuves de C1–C24, la référence gelée et les writers Finance et ECO conservent leur périmètre. « À recetter » indique un raccord à contrôler en session réelle. Une simulation locale peut établir une garde front ou un contrat HTTP sans certifier un flux réel.

| Lot | Acteur et autorité à vérifier | Gestes et projections à recetter | Refus ou limite |
| --- | --- | --- | --- |
| A1 | Admin ou responsable de marché avec `decision_signal.manage` | Lister actifs et historique, ouvrir une référence exacte, prendre en charge, reporter 24 h, résoudre avec motif. Pilotage et Commerce suivent le marché projeté. | Hors marché et sans autorité d’écriture, refus serveur. État sans accusé attribuable insuffisant. |
| A1 | Hub, relais et transitaire avec périmètre serveur du poste | Lire les signaux du périmètre, prendre en charge, reporter sur référence exacte. | Résolution manuelle refusée. Aucun transfert de périmètre entre agents. |
| A2 | Admin ou responsable de marché selon capacités de lecture et d’écriture | Recherche exacte et dossier Commande 360, annuaire et Client 360, navigation contextualisée vers communications, Catalogue, prix pays et exposition, offre locale, réception locale avec même clé après incertitude. | Refus hors marché, droit d’écriture distinct de la lecture, absence dans une liste bornée non concluante. Aucun traitement automatique d’une réception incertaine. |
| A3 | Admin central selon l’autorité canonique de chaque route (grant global explicite pour Utilisateurs et transfert de responsable) | Marchés, préparation et cycles de vie, attestation/révocation, invitation utilisateur, renvoi, ajout/modification/retrait d’affectation, remplacement explicite du responsable, création et rattachement d’agent relais dans le circuit autorisé. | Acteur, mandat ou périmètre et corrélation relus. Preuves COMMITTED et NOT_EXECUTED raccordées ; recette réelle à établir. Création/rotation d’un lien ne prouve ni son émission ni sa réception. |
| A3 | Responsable marché avec capacités effectives sur son affectation active | Lire et gérer équipe, réseau, relais et prestataires, rattacher une identité déjà éligible et créer une identité `agent_relais` sur un relais de son marché selon le circuit autorisé. | Refus inter-marchés, absence de capacité, élévation de rôle et remplacement de responsable. Aucun droit de création pour Hub. Preuves COMMITTED et NOT_EXECUTED raccordées ; recette réelle à établir. |
| A3 | Hub et acteurs terrain | Lire les postes projetés, agir selon leurs capacités opérationnelles. | Aucun droit implicite de créer une identité ou de changer le titulaire d’un mandat. |
| A4 | Support, Finance, Sourcing, Hub, Relais, Transitaire, responsable marché et admin | Matrice détaillée dans [5412-A4-coverage.md](5412-A4-coverage.md), dont lecture Hub selon audience et documentation 17 chapitres. | La documentation ne confère aucun droit. Support n’obtient ni Commande 360 ni écrivain SAV par ce raccord. |
| A5 | Admin ou responsable marché avec lecture du contexte | Voir le tableau par étape ci-dessous et les lectures croisées autorisées. | Lecture seule, acteur exécutant distinct de l’observateur, aucun verdict certifiant. |
| A1–A5 | Client, session absente ou rôle sans destination | Parcours boutique selon son autorité propre, aucun poste interne impliqué. | Pas de repli global ni de mutation par le guide. |

## A5 — contrôle d’intégration

| Étape | Lecture disponible | Reste à établir |
| --- | --- | --- |
| G01 | Avant création sur clé d’idempotence exacte du checkout réel ; après : commande, paiement, historique, Hub, Opérations et registre autorisés ; acquittement applicatif distinct. | Recette Chromium avec client et observateur séparés ; réception externe à établir par preuve indépendante. |
| G02 | Commande, PO exactes, Hub et Opérations, ouverture PO autorisée en onglet distinct | Engagement et envoi exécutés sous l’autorité réelle. |
| G03 | Même contexte exact et tableau Hub | Confirmation, reliquat et anomalie en session indépendante. |
| G04 | Paiements et preuves liés à chaque PO, consignations liées à chaque paiement, distinction débit vérifié | Exécuter autorisation et consignation avec les acteurs réels. Aucun montant de PO imputé à une commande. |
| G05 | Commande, PO, Hub et Opérations | Réception partielle, contrôle conforme/défaut et mesure en session réelle. |
| G06 | Colis, Hub, état de commande | Ouverture contextuelle de l’atelier et preuve exacte de la fermeture. |
| G07 | Transitaire, expédition/KomBox selon la projection et Opérations | Navigation contextuelle et remise réelle. |
| G08 | Jalon transit et effets Relais sur les références projetées | Navigation et arrivée réelle. |
| G09 | Expédition, KomBox, articles attendus/reçus/écarts selon commande | Navigation et tri effectif en session relais. |
| G10 | Historique, articles remis et état de commande | Relecture de la session de retrait et vérification de l’absence de second encaissement. |
| G11 | Fenêtre indépendante par référence de règlement ou dépôt, marché exact, avant et après | Exécuter les gestes Finance ou marché en circuit autorisé. Une absence dans la période projetée ne prouve pas l’absence du fait. |
| G12 | Fenêtre indépendante par UUID de l’invendu et marché, détail lisible après résolution | Recette de résolution, effet stock et communication si générée. Le lien commande est présenté seulement s’il est retourné par le serveur. |

## A3 — arbitrages tranchés, preuves de reprise et limites

Arbitrage propriétaire : [7407246389](https://github.com/SamyrFateh/komerce-backend/pull/5413#issuecomment-7407246389). Création d’une identité agent relais : Admin ou responsable marché sur le mandat actif et le relais exact, rôle fixé à `agent_relais`, pas de droit Hub. Remplacement du responsable marché : Admin avec grant global explicite, titulaire exact, successeur actif éligible, contrôles de sortie et remise attestée, transfert atomique audité sans reprovisionnement ni augmentation des droits. La remise attestée ne constitue pas une clôture financière.

| Gestes A3 | Autorité / cible | Preuve terminale d’exécution, état du code | Limites de validation |
| --- | --- | --- | --- |
| Création d’identité agent relais | Admin global ou responsable habilité, relais et mandat exacts | Audit NETWORK_RELAIS_AGENT_INVITED, GET corrélé, aucun renvoi | À recetter ; preuve d’émission/réception non projetée |
| Remplacement responsable marché | Admin global, mandat et deux memberships exacts | Audit OPERATING_LEAD_REPLACED, GET corrélé, journal minimal | À recetter ; ancienne préparation dépourvue des UUID bloquée |
| Invitation équipe, modification capabilities, retrait membre, révocation invitation | Capacités team.* et mandat effectif | TEAM_OPERATION_COMMITTED, quatre gestes, audit dans la transaction du writer et de la projection | À recetter ; token perdu non récupéré ; émission non prouvée |
| Création/modification/activation/suspension relais, rattachement agent | Capacités network.* ; rattachement central préparé avec grant explicite | NETWORK_OPERATION_COMMITTED, cinq gestes ; agent et relais exacts | À recetter ; décision traitée peut être un no-op valide |
| Création/modification/activation/suspension prestataire | provider.manage | NETWORK_OPERATION_COMMITTED, quatre gestes, périmètre exact | À recetter ; aucune autorité déduite d’une lecture réseau |
| Invitation utilisateur marché, attribution/modification d’un scope, retrait, renvoi du lien | Admin global ; identité, codes marchés et niveau exacts | CENTRAL_USER_OPERATION_COMMITTED, quatre gestes | À recetter ; envoi après COMMIT, réception non prouvée |
| Provisionnement, reprovisionnement, fuseau, cycle marché, cycle mandat, attestation/révocation livrabilité | Admin selon le contrat central par rôle ; marché, mandat et sélection préparés | CENTRAL_MARKET_OPERATION_COMMITTED, sept gestes ; preuve historique même après évolution du mandat | À recetter ; ne pas assimiler preuve historique à l’état actuel |

**Preuve d’exécution raccordée, pas de certification A3.** Le rapprochement GET ne déclenche aucune mutation. Les journaux sont conservés si acteur/autorité/contexte, référence, mandat ou résultat divergent. La preuve négative est raccordée sur `34b3c833` pour les 26 gestes préparés : clôture volontaire, même verrou transactionnel acteur/corrélation que le writer, lecteurs d’autorité et d’audit, preuve terminale NOT_EXECUTED et barrière d’arrivée tardive. L’absence d’audit, le timeout, le refus HTTP ou la fermeture ne suffisent toujours pas. Les anciennes préparations sans protocole `v43-fence-1` restent conservées. Déploiement homogène des writers protégés indispensable ; aucun verdict négatif sur une version non protégée.

### Preuves de reprise après Work

- `aa0ab043` : 37 assertions isolées, transfert de responsable.
- `1b5bad0a` : 38 assertions fonctions + 17 handlers isolés, Équipe.
- `0d398df6` : 57 assertions fonctions + 56 handlers isolés, Réseau/Prestataires.
- `2a318b21` : 35 assertions fonctions + 27 handlers isolés, Utilisateurs.
- `92a59ec4` : 46 assertions fonctions + 49 handlers isolés, Marchés.
- Sur `92a59ec4`, réexécution des 11 cas du fichier `tests/unit/v43-delegation-recovery.test.js` dans un environnement JS isolé, dépendances simulées, 11/11 réussis ; source/public identiques. Ce n’est pas une exécution Jest officielle. Les preuves Work au SHA précédent ne sont pas substituées à un prévol du SHA intégré.

- `34b3c833` : 76 assertions isolées (service, front, routes et wrappers), 12/12 scénarios isolés de reprise ; pas de test de concurrence PostgreSQL réel.
- `f1442c78` : 42 assertions isolées, service SQL simulé et DOM simulé, G01 avant/après, clés réelles des writers checkout, relecture identité/rail/marché et acquittement applicatif. Pas de recette réelle de paiement ni livraison externe.

### Clôture et report

Restent : A5 (ouvertures contextuelles G06–G10, preuve de réception externe distincte lorsque applicable, recette réelle), génération et vérification des contrats OpenAPI/registre, prévol rapide et Jest/HTTP/DB/Chromium ciblés puis revue consolidée. Vérifier les têtes Finance/Sourcing/convergence et composer les fichiers communs sans écraser un delta. Aucun report #5403 avant revue favorable ; aucune fusion main ni bascule staging sans GO propriétaire. Finance, ECO et maquette gelée préservés.
