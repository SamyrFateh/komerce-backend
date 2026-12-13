# Komerce — visite guidée comme outil de connaissance

> Priorité décidée le 13/12 : livrer d'abord une bonne recette guidée opérationnelle. Formation, glossaire et recherche sont reportés. La pédagogie reste facultative.

Statut : candidat UX et pédagogique, non certifié. Aucun déploiement ni geste métier effectué.
Sources : contrat A5 (5412-A5-systemic-acceptance.md), catalogue G01–G12 de records-read.js et cockpit golden-e2e-cockpit.html.

## Produit cible
Une entrée depuis l'espace responsable marché. Trois intentions distinctes : Découvrir (sans données métier), Pratiquer (un geste dans le poste autorisé), Valider (constats humains et preuves réelles, séparés). Un seul référentiel de connaissances, pas de nouveau moteur métier ni second moteur de certification.

## Catalogue de formation
| Chapitre | Objectif pédagogique | Cas complémentaires à relier |
| --- | --- | --- |
| Offre et catalogue (amont) | Source, sourcing, raffinerie, catalogue, publication, marché | Parcours amont existant du cockpit ; source non vendable |
| G01 | Checkout, rail, paiement, historique et notification | Cash impayé, stock local, OTP, paiement selon marché |
| G02–G04 | Engagement, confirmation, reliquat, autorité Hub / Finance | Multi-PO, indisponibilité, paiement fournisseur et consignation |
| G05–G06 | Réception, conformité, consolidation | Réception partielle, défaut, scan et mode manuel selon contrat |
| G07–G09 | Transfert de responsabilité, transport, réception et tri | Expédition exacte, suivi, relais destinataire |
| G10 | Remise client sans second paiement | Retrait autorisé, refus et double geste |
| G11 | Garde des fonds et règlement marché | Dépôt et règlement indépendants, devise du marché |
| G12 | Invendus et résolution | Objet exact, stock, lien commande s'il existe |
| Pilotage du marché | Lecture des dashboards, responsabilités, alertes et exceptions | 5 dashboards de décision + 3 Live du cockpit |
| Scénarios complémentaires | Comprendre les règles et écarts avant de jouer | RCT1 × P1–P7, CJ 20/15/5, partage/financement collectif, L1–L10, Hub → remise, processus canonique |

Ne pas inventer les règles de chaque rail, les SLA, ni les gestes des cas complémentaires : les enrichir à partir des contrats canoniques et tests correspondants. Distinguer une règle générale de son application sur KM, CM, CG, et de la capacité effective de l'acteur.

## Structure commune par chapitre
1. Pourquoi cette étape existe ; acteurs et responsabilité.
2. Votre mission, préconditions et cas normal.
3. Dossier exact : ouvrir le vrai poste avec la référence/objet et le contexte serveur autorisés. Expliquer une absence de droit ou de projection, sans fabriquer de lien.
4. Effets attendus ; expliquer chaque résultat en français métier. Les preuves et le détail technique sont accessibles à la demande.
5. Point de vigilance et question de compréhension avec réponse expliquée.
6. Si mode recette, figer avant, agir une fois dans le poste réel, relire et consigner un constat. Ce constat n'est pas une certification.
7. Étape suivante pertinente, sans rejouer les acquis.

## Ce lot
- Catalogue pédagogique G01–G12 partagé entre le mode Découvrir sans commande et l'observateur.
- Accès depuis Commandes par marché, contrôle d'autorité existant, aucun nouvel appel métier du mode Découvrir.
- L'observateur garde les gardes, lectures, corrélations, refus et purge existants. Progression par étapes constatées dans la fenêtre ; liens exacts toujours derrière baseline et droits ; preuves techniques repliées avant comparaison.
- Cockpit : entrée par intention, sans déplacer ni modifier les moteurs de preuve.
- Tests ciblés ajoutés pour autorité, marché et absence d'appel métier en mode Découvrir.

## À terminer avant livraison responsable marché
- Généraliser la même présentation aux fenêtres indépendantes G01, G11 et G12 et aux 7 familles de scénarios complémentaires du cockpit, aux parcours amont et au pilotage. Conserver les liens/identifiants canoniques.
- Ajouter une entrée V44 dédiée dans l'espace responsable de marché (vérifier le vrai menu et droits RM, pas seulement admin), navigation continue et liens de retour. Aucun changement de maquette gelée sans décision dédiée.
- Revoir le design responsive sur Chromium desktop/mobile : une étape principale, pas de conteneurs imbriqués ni de tableau technique visible par défaut ; hiérarchie des boutons, lisibilité, focus et clavier. Valider les tokens V44 avant toute certification visuelle.
- Sauvegarde/reprise de la connaissance et de la recette : distinguer progression de lecture, progression humaine et preuve. Étudier le contrat de sauvegarde existant du cockpit ; ne pas conserver de références sensibles, clés checkout, OTP ou preuves métier dans un nouveau stockage client. Les baselines et constats de l'observateur restent en mémoire aujourd'hui.
- Glossaire et FAQ par rôle, recherche par tâche, exemples réalistes et anonymisés, variantes par marché, règles de refus. Toute règle nouvelle doit référencer sa source propriétaire.
- Bilan final avec couverture et anomalies, jamais déduit du nombre de chapitres lus. Rapport séparant non applicable justifié, bloqué, non prouvé, écart et preuve réellement acquise.
- Exécuter les tests Jest existants et nouveaux, le contrat source/miroir, les parcours Chromium locaux sur KM/CM/CG (droits, reprise, G01–G12, navigation, responsive, révocation, contexte simulation/activité). Ne pas rejouer les E2E déjà acquis, cibler les deltas de présentation et d'autorité.
- Vérification de la version effectivement servie sur staging avant validation finale ; aucune affirmation de déploiement à ce stade.

## Critère utilisateur
Un responsable de marché novice sait expliquer le rôle de chaque acteur, retrouver le dossier réel, comprendre ce qui doit changer et pourquoi, reconnaître une anomalie et savoir qui solliciter, sans connaître l'architecture interne ni obtenir des droits supplémentaires.

## Lot opérationnel du 13/12
- Guide G01–G12 : mission, conditions de départ, résultat attendu, trois phases, navigation précédente/suivante explicite et verrouillée pendant baseline, progression humaine et comparaison visible avant le constat.
- G01 checkout et G11/G12 indépendants : présentation commune, lectures distinctes ; constat explicite en mémoire pour dépôt/règlement/invendu. Aucun nouveau writer.
- CSS responsive à tokens existants, source/miroir et enregistrement asset ; provenance lecteur recalculée (celle de main ne correspondait déjà pas au lecteur récupéré).
- Contrôles isolés : quatre fixtures existantes de records-read et scénario dépôt exécutés avec doubles JS ; tests Jest ajoutés/étendus, mais ni Jest réel ni Chromium local exécutés ici.
- Avant livraison : vérifier les accès depuis V44 RM, tous les liens exacts possibles, notamment les postes indépendants, les scénarios complémentaires existants, la reprise des constats hors fenêtre et les vues sur mobile. Aucun merge/déploiement.

## Balayage Chromium local ciblé — raccordement réel
Commande du runner existant : `komerce.ps1 audit-guide all -ExpectedSha <SHA_RUNTIME> -ExpectedFingerprint <EMPREINTE_DB>`. Précondition : le serveur isolé V44 doit servir exactement ce SHA (port 3917, PG 5433, coffre local, réseau bloqué). Le runner vérifie cette identité au début et à la fin. Il n'aligne ni ne redémarre le serveur de lui-même.

Le contrôle ouvre V44 Commandes, suit le lien indépendant G01 et le lien exact Commande 360, parcourt les 12 étapes, fige, relit les vrais GET, affiche le delta, consigne « Observation à compléter », vérifie la progression et les refus inter-marchés. Les liens métier projetés sont ouverts dans Chromium et leur contexte exact est contrôlé. Captures desktop/mobile et rapport JSON sous cache/v44-guide-<SHA>-*. Aucun writer métier autorisé ; oracle SQL en lecture seule sur la commande. Les données manquantes sont NOT_PROVEN et ne valent jamais validation métier. Le verdict PASS_GUIDE_WIRING exige les trois marchés RM et une couverture des liens G02–G10 par les acteurs/dossiers autorisés. Ce verdict ne certifie pas les gestes métiers, ni la persistance hors fenêtre. Le test ne rejoue pas M01/M06. G11/G12 indépendants restent à valider avec leurs objets exacts.

État : code et miroirs contrôlés, quatre fixtures JS rejouées ; exécution réelle sur Windows et captures non encore obtenues.

## Lot parallèle — bilan et raccordements indépendants
- Bilan de la commande : 12 étapes, dernier constat humain, concordances partielles, écarts, observations à compléter et étapes non jouées. Historique intégral en mémoire ; accès direct à une étape sans changement pendant une baseline.
- Export JSON volontaire, nouvelle lecture d'autorité avant téléchargement, référence/market/scope/horodatages et constats catégoriels seulement. Les projections techniques, identifiants acteurs, données client, preuves et secrets ne sont pas exportés. Pas de stockage automatique ni reprise automatique d'un bilan importé. Le fichier ne certifie aucun geste ; `certification: NOT_PROVEN`.
- Retour Commandes V44 et formulaires indépendants prépositionnés sur le marché autorisé. G01 : lien boutique avec mode recette, session client séparée obligatoire. G11 : lecteur canonique central ou délégué selon l'autorité. G11/G12 : entrée V44 Finance/Stock après baseline, recherche de la référence exacte dans le poste ; pas encore de deep-link du dossier indépendant.
- Gate `audit-guide` étendu : vrais objets existants règlement/dépôt/invendu, refus des absences de données comme preuve, vrai téléchargement du JSON, validation minimale du payload et oracle SQL sans mutation. `PASS_GUIDE_WIRING` exige aussi un contrôle indépendant réussi pour chaque famille d'objet. Les gestes métier, le bilan agrégé marché et la reprise durable ne sont pas certifiés.
- Vérifications en environnement JS isolé : 7 fixtures passées (4 non-régression, 2 lecteurs règlement, 1 export/révocation). Syntaxe JS, miroirs et provenance contrôlés. Le vrai Chromium avec PostgreSQL est différé pour ne pas interrompre la campagne des 46 ; aucun changement du serveur Windows actif ni de sa base.

## Lot reprise documentaire et consolidation marché
- Reprise volontaire d'un JSON de la commande exacte, après relecture de l'identité, de l'autorité, du marché et de la simulation. Les constats importés sont étiquetés, non authentifiés et non certifiants. Aucun ancien avant/après, aucune clé, aucun HTML de fichier restauré. Retour à une étape à compléter, nouvelle lecture et baseline exigées. L'import n'écrase pas un fil en cours. Export ultérieur préserve la provenance importée.
- Consolidation via Recettes indépendantes → Bilan du marché, jusqu'à 20 fichiers, 64 Kio chacun, une référence par fichier. Lectures exactes serveur et contrôle final d'autorité, rejet atomique en cas de doublon ou divergence. Ventilation activité réelle/simulation, 12 étapes par dossier, liens de reprise. Les totaux ne couvrent que les fichiers sélectionnés et non tout le marché. Aucun stockage automatique, aucune écriture métier ou nouvelle permission. Pas de partage serveur ou signature des fichiers.
- Gate Chromium étendu à l'import du fichier réellement téléchargé, à la reprise sans ancienne baseline, à la consolidation et au refus du doublon. Contrôles JS isolés 9/9, dont une régression de visibilité technique détectée puis corrigée. Vrai Jest et Chromium restent à exécuter hors campagne des 46.

## Lot dossiers ciblés G11/G12
- Les liens de l'observateur après gel ouvrent le règlement, le dépôt/transfert de garde ou l'invendu exact dans le poste V43 déjà utilisé par V44. Marché et référence imposés à l'entrée, puis vérifiés par les lecteurs serveur existants. Invendu : identité relue avant/après, aucune action d'administration ajoutée au délégué.
- Finance : réutilisation des contrôleurs de règlement et de garde existants, présentation ciblée, absence des gestes sur les dossiers voisins et des créations de dossier. Toute opération antérieure conservée empêche les nouveaux gestes dans ce mode ciblé ; retour au poste Finance normal pour rapprochement. Aucun nouveau writer, endpoint ou permission.
- Audit Chromium : ouvre réellement chaque lien G11/G12 et exige le marqueur du dossier exact, capture du poste réel ; absence ou droits insuffisants = non prouvé. Aucune action financière jouée pendant le gate.
- Vérifications isolées : 9 fixtures observations, 10 cas règlements, 5 cas garde, 2 fixtures entrées exactes (26 contrôles). Syntaxe et miroirs contrôlés. Exécution Jest/Chromium réelle non réalisée ; campagne des 46 préservée. Aucun merge ni déploiement.

## Lot lisibilité et contrôle responsive
- Page de recette mobile en largeur utile, sans empilement de cartes, contrôles tactiles 44 px, raccourci direct vers l'action de recette, champs de fichier et de checkout bornés à la largeur, grille de preuves dépliées sans minimum fixe de 280 px sur les petits écrans.
- Gate réel enrichi : mesure de largeur du document et des contrôles visibles, hauteur des contrôles actifs, 1440/768/390/320 px pour les 12 étapes, G01 indépendant, objets G11/G12, reprise, bilan marché et preuves G05 dépliées ; captures représentatives. Un débordement ou contrôle hors écran ne permet pas de déclarer la recette câblée.
- Précontrôle effectué hors backend : vrai Chromium en mode hors ligne sur trois HTML représentatifs de G05/G01/bilan, CSS de recette et base V43 simplifiée. 12 mesures sur quatre largeurs, zéro débordement, zéro contrôle actif hors écran ou trop petit selon le seuil de 40 px ; saut mobile vers l'action vérifié. Ce précontrôle ne qualifie ni l'intégralité des CSS/JS générés ni les données serveur. Ne pas le confondre avec audit-guide sur le runtime local réel.
- 9 fixtures JS observation/reprise/règlement rejouées avec succès ; miroirs et provenance alignés. Campagne des 46 non touchée. Gate Chromium réel et Jest complet non exécutés.

## Lot fiabilisation du câblage et du balayage
- G02–G05 : les liens PO ciblent `/admin/workspaces/purchasing?po=<uuid>`, le poste canonique déjà utilisé par la recette M06, et non le résumé Achats V43. Droits administratifs et PO liée conservés.
- Le gate exige le dossier PO rendu (`data-purchasing-po`), la boîte transport ciblée (`data-carrier-box`) ou le contexte recette Hub/Relais rendu après contrôle de périmètre. Un HTTP 200 ne suffit plus. Le contrôle de reprise vérifie l'absence d'ancien avant et exige une relecture si nécessaire.
- Les anomalies de liens et dossiers indépendants sont collectées individuellement pour poursuivre le balayage. Tout échec de navigation/dossier empêche le verdict global PASS ; absence de données ou de droits nécessaires signalée comme non prouvée, jamais transformée en réussite.
- Vérifications de ce lot : 9 fixtures JavaScript isolées rejouées, syntaxe et miroir du lecteur contrôlés, provenance actualisée. Jest complet et audit-guide réel non exécutés ; couverture des liens dépendante des dossiers existants. La campagne des 46 et son runtime restent inchangés.
