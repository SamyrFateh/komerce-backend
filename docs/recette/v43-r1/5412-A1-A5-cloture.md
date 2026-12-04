# A1–A5 — matrice de reprise et décisions ouvertes

Point de reprise `e24f76d`. Les preuves de C1–C24, la référence gelée et les writers Finance et ECO conservent leur périmètre. « À recetter » indique un raccord à contrôler en session réelle. Une simulation locale peut établir une garde front ou un contrat HTTP sans certifier un flux réel.

| Lot | Acteur et autorité à vérifier | Gestes et projections à recetter | Refus ou limite |
| --- | --- | --- | --- |
| A1 | Admin ou responsable de marché avec `decision_signal.manage` | Lister actifs et historique, ouvrir une référence exacte, prendre en charge, reporter 24 h, résoudre avec motif. Pilotage et Commerce suivent le marché projeté. | Hors marché et sans autorité d’écriture, refus serveur. État sans accusé attribuable insuffisant. |
| A1 | Hub, relais et transitaire avec périmètre serveur du poste | Lire les signaux du périmètre, prendre en charge, reporter sur référence exacte. | Résolution manuelle refusée. Aucun transfert de périmètre entre agents. |
| A2 | Admin ou responsable de marché selon capacités de lecture et d’écriture | Recherche exacte et dossier Commande 360, annuaire et Client 360, navigation contextualisée vers communications, Catalogue, prix pays et exposition, offre locale, réception locale avec même clé après incertitude. | Refus hors marché, droit d’écriture distinct de la lecture, absence dans une liste bornée non concluante. Aucun traitement automatique d’une réception incertaine. |
| A3 | Admin central avec autorité des routes de gestion | Marchés, préparation et cycle de vie, configurations existantes, invitation utilisateur, renvoi, ajout/modification/retrait d’affectation. | Identity et grant relus. Journal durable après refus ou perte d’accusé. L’état d’un compte ne prouve pas l’envoi ou la réception de l’invitation. |
| A3 | Responsable marché avec capacité effective sur l’affectation | Lire et gérer équipe, réseau, relais et prestataires, rattacher une identité déjà éligible. | Aucun provisionnement délégué d’une identité agent relais ni remplacement autonome de responsable. |
| A3 | Hub et acteurs terrain | Lire les postes projetés, agir selon leurs capacités opérationnelles. | Aucun droit implicite de créer une identité ou de changer le titulaire d’un mandat. |
| A4 | Support, Finance, Sourcing, Hub, Relais, Transitaire, responsable marché et admin | Matrice détaillée dans [5412-A4-coverage.md](5412-A4-coverage.md), dont lecture Hub selon audience et documentation 17 chapitres. | La documentation ne confère aucun droit. Support n’obtient ni Commande 360 ni écrivain SAV par ce raccord. |
| A5 | Admin ou responsable marché avec lecture du contexte | Voir le tableau par étape ci-dessous et les lectures croisées autorisées. | Lecture seule, acteur exécutant distinct de l’observateur, aucun verdict certifiant. |
| A1–A5 | Client, session absente ou rôle sans destination | Parcours boutique selon son autorité propre, aucun poste interne impliqué. | Pas de repli global ni de mutation par le guide. |

## A5 — contrôle d’intégration

| Étape | Lecture disponible | Reste à établir |
| --- | --- | --- |
| G01 | Commande, statut paiement, historique et registre de communications après création | Baseline avant création par identifiant de checkout canonique, rail et notification effectivement reçue. Aucune corrélation par approximation. |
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

## Arbitrages serveur séparés

- Création d’identité agent relais. Le rattachement réseau suppose une identité éligible. Une éventuelle création déléguée doit borner le rôle créé, le marché et le relais, vérifier la capacité côté serveur et refuser le marché étranger, le relais hors affectation, l’élévation de rôle, le doublon et l’octroi implicite de droits. Il faut une décision propriétaire sur le circuit d’invitation et son périmètre Hub.
- Remplacement du responsable marché. Le cycle central connaît la fin du mandat et ses prérequis, le rattachement d’un membre n’effectue pas un transfert de responsabilité. Arbitrer un geste distinct avec acteur habilité, sortie conforme, successeur actif et transfert atomique audité. Refuser tout remplacement sans contrôle de l’affectation en cours ni sortie requise.
- Résolution assistée A3. Le rapprochement utilise la référence de préparation et les lectures canoniques. Un refus, une absence ou la fermeture du dialogue ne permet pas de purger. Il reste à établir un contrat serveur terminal corrélant l’invitation ou la mutation exacte à l’acteur et à l’affectation, ou prouvant sa non-exécution. Aucun rejeu automatique ni purge sans ce contrat.
