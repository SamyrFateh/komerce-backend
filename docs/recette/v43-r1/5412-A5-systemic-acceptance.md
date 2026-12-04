# A5 — Recette guidée systémique : contrat de preuve
État : À AUDITER. Référence de code inspectée : e360c6ee83ca9e9b11ce6d038ef5b261be5da43e. Complément au mandat #5412 et au commentaire #5413 du 04/12/2026 00:49 (Paris). Ce document n'est ni un résultat de test ni une certification.

## Un seul geste métier, plusieurs lectures
Le pilote (admin central ou responsable marché disposant réellement de operations.read et de la destination orders) ouvre Commande 360 sur une référence exacte, y compris hors de la liste prioritaire. L'observation s'ouvre dans une fenêtre indépendante à côté du vrai poste. Le geste s'effectue dans le poste et avec la session de l'acteur autorisé ; aucun writer de recette, aucun changement de rôle implicite, aucun second moteur ECO. L'observateur ne reçoit pas les droits de l'exécutant. La référence et le marché restent verrouillés pour une étape. Les identifiants liés (PO, KomBox, expédition, relais, règlement et document) proviennent des lectures serveur, jamais d'un rapprochement par nom ou par date seule. Une PO/KomBox peut couvrir plusieurs commandes : ne pas attribuer automatiquement tous ses montants à la commande observée.

## Séquence minimale à implémenter
1. Sélectionner une étape et afficher acteur exécutant, préconditions, poste réel et effets attendus. Distinguer action non autorisée, précondition absente et lecture non projetée. Aucune action automatique.
2. Relire et figer l'avant ; verrouiller référence/marché/périmètre simulation ; afficher les sources et heures de lecture, la disponibilité et la complétude. Si la source nécessaire manque, ne pas annoncer un résultat prouvé.
3. Ouvrir le poste canonique avec le contexte exact, sans perdre marché, onglet, recherche et position du poste d'origine. Le vrai acteur confirme le geste dans ce poste ; ses gardes restent serveur.
4. Relire les projections autorisées en parallèle, vérifier à nouveau la session et afficher avant/après côte à côte. Une source lente ou refusée reste explicitement indisponible. Autoriser une nouvelle lecture sans rejouer le writer ; horodater chaque lecture.
5. Conserver un verdict humain distinct des constats observés. Les statuts de couverture restent PROUVÉ (preuves réelles), ÉCART, À AUDITER, NON APPLICABLE justifié, BLOQUÉ par contrat serveur. Une observation manuelle conforme n'est pas à elle seule une certification CI.
6. Revenir au poste d'origine ; pour l'étape suivante, établir une nouvelle baseline et conserver la référence ou sélectionner explicitement une autre référence liée. Pas de modification silencieuse du contexte.

## Matrice initiale de gestes et effets à observer
Chaque ligne est À AUDITER. Les effets conditionnels sont des hypothèses à confronter au contrat serveur et à la recette existante, pas des promesses de notification ou d'écriture. Réutiliser les preuves C1–C24 : ne rejouer que les deltas et le fil intégrateur nécessaire.

| Étape | Acteur / poste réel à confirmer | Identité de corrélation | Lectures primaires | Effets complémentaires à vérifier selon contrat |
|---|---|---|---|---|
| G01 commande et encaissement | Client / boutique, rail applicable | commande, marché, paiement | Commande 360, paiement, historique | Commerce, Opérations, notification enregistrée ; distinguer Stripe EUR et cash relais |
| G02 engagement et transmission achat | Responsable Hub / Achats | commande, PO | PO canonique, état d'engagement/envoi | Hub, Opérations, document si généré ; pas de confusion avec confirmation ou paiement fournisseur |
| G03 confirmation fournisseur | Responsable Hub / validation et suivi | PO, articles | quantité commandée, confirmation, reliquat/anomalie | Hub et position de la commande, notification uniquement si prévue |
| G04 autorisation puis consignation règlement fournisseur | Autorités Hub et Finance distinctes | PO, paiement fournisseur, preuve | file et journal Finance, détail règlement | relecture du même montant/devise/frais/date selon contrat, effet achat ; aucun débit externe initié par observation |
| G05 réception et contrôle | Agent Hub | PO, articles | quantité reçue, conforme, défaut, reliquat | tableau Hub, Opérations ; comparaison des quantités serveur, ne pas déclarer la commande complète si réception partielle |
| G06 constitution et fermeture KomBox | Agent Hub | KomBox, articles, commande | atelier, contenu et fermeture | commande/colis, étiquette/document si produit ; éviter double scan |
| G07 remise Hub au Transitaire / départ | Agents habilités Hub et Transitaire | KomBox, expédition | départ et prise en charge canonique | chaîne Opérations, Hub, Transitaire ; état par unité physique |
| G08 transport / arrivée | Transitaire selon contrat | expédition, KomBox | jalons de transport | Opérations, Relais, notification si prévue |
| G09 réception et tri Relais | Agent Relais | KomBox, commande, relais | réception, file de tri | Opérations, commande disponible selon contrat ; notification enregistrée et registre |
| G10 remise client | Agent Relais | commande, session de retrait | relecture de retrait et état commande | Opérations, historique, notification prévue ; aucun deuxième paiement au retrait |
| G11 règlement marché / remise d'espèces | Autorités Finance/marché/relais selon contrat | règlement/dépôt, marché | écritures et transitions canoniques, garde de fonds | tableaux Finance et marché selon rattachement serveur ; pas de rattachement artificiel à une commande |
| G12 invendu | Admin ou délégué selon capacités effectives | invendu, marché, commande si réellement liée | détail exact après décision/résolution | stock, communication si générée ; relire la ligne résolue hors pipeline des disponibles |

## État réel des lectures sur e360c6e
Source inspectée : scripts/v43-front/records-read.js, fonction observe. Commande 360 GET /api/admin/entities/orders/:reference : vérifie référence et marché, expose paiement/historique/notifications/PO/colis selon projection. Hub GET /api/hub/board?market= : valide scope HUB_GLOBAL, marchés et audience pour délégué ; une référence absente du tableau est non concluante. Opérations GET /api/admin/dashboard/operations/market/:code : valide mode, marché, population et simulation_scope (real_only hors simulation). Communications GET /api/admin/communications?market=...&order_reference=...&limit=100&offset=0 : valide chaque ligne ; seule la première page est lue. Capacités relues au début et en fin ; les anciennes observations sont purgées si l'accès est retiré. La fenêtre existante ne permet que la baseline et la relecture manuelles.

Écarts à fermer :
- Catalogue des étapes et orchestration UI du parcours, navigation contextuelle, verdict/trace par étape.
- Delta PO/colis/documents et lectures exactes Finance/Relais/Transitaire, après identification de leurs routes, formes, autorités, complétude et IDs canoniques ; aucune ouverture basée sur le menu seul.
- Pour chaque notification distinguer enregistrée, émission constatée si disponible, réception effective côté client si preuve distincte. Ne pas déclarer livrée à partir d'une ligne de registre.
- Les timestamps actuels des lectures sont pris avant l'attente de réponse ; afficher séparément début/fin si nécessaire. Les appels ne constituent pas un snapshot transactionnel.
- Aucune conclusion sur l'ensemble d'une population à partir d'une liste paginée/bornée, même si aucune ligne correspondante n'est affichée.

## Refus et reprises obligatoires
Marché hors périmètre ; rôle sans capacité ; révocation en cours de lecture ; réponse avec référence/marché/scope simulation divergent ; absence d'un objet dans une file incomplète ; timeout/accusé de mutation perdu (relire avant toute reprise) ; double clic/rejeu ; interruption d'une étape et retour au poste initial ; données d'un autre acteur non projetées ; aucun mélange simulation/activité réelle. Un écart réel bloque le verdict et ne doit pas provoquer un rejeu automatique.

## Preuves attendues pour report
Pour chaque étape : SHA exact, environnement, rôle/grant effectif, référence et IDs liés (données de recette, sans secrets), geste unique, réponses autorisées et refus, horodatage avant/après, captures Chromium Windows des deux fenêtres et du retour contextuel, verdict et écarts. Validation Jest/HTTP/PostgreSQL ciblée aux deltas, CI officielle au SHA reporté. Ne pas convertir ce document en preuve exécutée. Ne pas modifier le moteur ECO, la maquette gelée, les C1–C24 acquis ou la compatibilité temporaire avant preuve D0.

## Coordination
Comparaison au 04/12 00:50 Paris des SHA e360c6e et Finance 494ffacae4852a60c2a3f9069f461c5ccab838a2, tous deux par rapport à 6d38e10dac6ad46c277951a983c59c7fa58284c4 : quatre chemins partagés (public/dashboards/v43/v43-data.js, scripts/v43-front-build.js, services/session-capabilities-service.js, tests/unit/session-capabilities.test.js). Refaire la comparaison sur les têtes exactes avant report ; cette intersection n'établit pas à elle seule un conflit textuel. Aucun report, déploiement ou certification autorisé par cette matrice.

## Avancement de code — f1442c78 (non certifié)

G01 est raccordé : le mode opt-in `?recette_checkout=1` de la boutique prépare la clé d’idempotence effectivement utilisée par le checkout (clé dédiée mobile money le cas échéant), sans créer de commande. L’observateur saisit la référence exacte en mémoire, marché verrouillé, puis fige NOT_OBSERVED uniquement avant création. Cette absence n’est pas une preuve terminale de non-exécution. Le GET privé de corrélation exige l’autorité Commande 360, lit acheteur/clé/marché et le commit réel ; après création, vérifie le rail et la référence, puis lit les projections autorisées Hub, Opérations et communications en parallèle. Le registre et l’acquittement applicatif horodaté sont distincts de la livraison externe. Les clés ne figurent pas dans l’URL. Les changements d’identité, de droit, de rail ou une lecture divergente effacent l’avant. 42 assertions isolées réussies ; validation Jest, PostgreSQL, Chromium, contrat généré et parcours réel restant à faire.

Le retour des capacités `contextual` est raccordé au GET session ; conserver également `sourcingWrite` de convergence lors de la composition. Ouvertures exactes G06–G10 non clôturées. Aucun verdict de certification, aucun report ni bascule staging.

## Candidat de convergence à partir de 8ba1ab6f

G06 ouvre l’atelier Hub à partir d’une commande exacte relue dans le tableau ou le dossier du poste. G07 ouvre le départ Hub et la prise en charge Transitaire à partir d’un couple expédition/KomBox explicitement lié à la commande dans le dossier Hub ou la projection Relais. G08 retrouve cette KomBox dans le manifeste Transitaire et revérifie son contenu. G09 retrouve la KomBox et la commande dans la projection du relais connecté, puis ouvre Réception et tri. G10 ouvre Remise client sur une commande du périmètre relu. Le code de retrait reste saisi dans le poste et aucun raccourci ne crée de session ni ne confirme un geste. La fermeture de l’onglet métier laisse intact l’avant de la fenêtre d’observation.

L’observation transversale reste réservée aux profils qui disposent de la lecture Commande 360 sur le marché. Les agents Hub, Transitaire et Relais exécutent dans leurs postes sous leurs droits existants. Un changement de session n’est jamais réalisé par le guide. Finance, Sourcing, Support et le client n’acquièrent pas de droit d’observation transversal par leur rôle. Leur visibilité propre et le parcours client G01 restent ceux du serveur.

L’enregistrement in-app, l’émission signalée par le registre sortant et l’acquittement applicatif sont présentés séparément. Le registre ne projette aucune réception externe probante. Les observations et différences avant/après ne certifient pas un envoi ou une remise réelle.
