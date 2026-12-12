# Reprise de conformité V44 — référence avant correction, preuves avant fusion
Date : 12 décembre 2026. PR #5824. La CI verte de #5814 est une preuve technique historique, pas un certificat d'ergonomie ou de gestes réels. Ne pas modifier la maquette gelée, ne pas refaire les writers, ne pas assouplir les protections.
## Sources effectivement retrouvées
- [Maquette gelée](Komerce_V44_maquette.html), SHA-256 ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc, PR #5439.
- [Index des captures](README.md) et [décisions de finition UX01–13/F01–07](FINITIONS_UX_20261212.md).
- [A4 — invitation et affectation](captures/A4.jpg) : capture originale inspectée. Dialog compact, titre et contexte, fermeture à droite, champs structurés, action principale. Les choix réels sont bornés par les autorités existantes, pas par les données de démo.
- Captures propriétaire du 12/12 : Catalogue global et pays, Alertes CG, atelier KOMBOX, Caisse Relais CG, qualification Sourcing, invitation et fiche utilisateur. Ce sont des écarts observés, PAS des maquettes cibles.
- Les maquettes intermédiaires validées avant le dernier run ne sont pas toutes retrouvées. Leur absence bloque toute déclaration de conformité exacte ; ne pas substituer des propositions inventées.
## Registre de qualification (séparer les preuves)
| Surface | Référence retrouvée | Visuel réel | Métier réel |
|---|---|---|---|
| Invitation | A4 | Rouge (capture propriétaire) ; retouche proposée à éprouver | Non démontré |
| Fiche utilisateur | A4 partielle, UX01/04/09/13 ; mock détaillé à retrouver | Rouge | Rouge signalé, cause non reproduite |
| Catalogue global/pays | A6 + UX05/08/09/10 | Rouge | Non qualifié sur ces captures |
| Alertes | UX04, panneau de consultation contextuelle ; mock exact à retrouver | Rouge | F01 devise du montant à expliquer |
| Hub KOMBOX | B3, Hub/Hub-3-PO, UX07 | Rouge ; compteur 15 ouvertes / 12 fermées sur capture | Préserver les preuves physiques historiques |
| Caisse Relais | A5 + UX05/13 | Rouge | F01 et consultation à vérifier |
| Sourcing | A1/A2/A3 | Rouge | 409 à qualifier, ne pas neutraliser la garde |
| Autres destinations et profils | Maquette + inventaire complet | Non requalifié | Preuves historiques distinctes |
## Utilisateurs : différence entre tests et exploitation
Le test tests/e2e/v43-b5.spec.js fournit une fixture HTTP interceptée : l'affectation, le changement de rôle, le mot de passe et l'anonymisation y reçoivent des réponses et preuves COMMITTED fabriquées par le test. Il ne prouve pas une transaction réelle. L'invitation, le retrait et le renvoi nécessitent des preuves propres. L'écran propriétaire montre les boutons mais le propriétaire signale un défaut de fonctionnement. Ne pas intervenir sur l'identité réelle affichée dans sa capture.
Recette locale réelle isolée : comptes réservés au test, états initiaux indépendants, PostgreSQL local, aucune notification externe. Pour chaque ligne, capture avant/après, requête exacte (sans secret), statut/code, relecture API et SQL indépendante, refus négatif, état terminal et nettoyage canonique si prévu. Ne pas rejouer une écriture dont l'accusé est incertain.
| Geste | Preuve requise |
|---|---|
| Invitation | compte créé, rôle exact, scopes actifs, émission réelle distinguée de la préparation ; zéro sortie externe en local |
| Affectation | marché et niveau exact, relecture historique |
| Retrait | scope révoqué, accès refusé après retrait |
| Changement de rôle | rôle et scopes conformes, contrôle des droits et refus de modification de soi |
| Réinitialisation | secret absent des artefacts, fait durable, ancienne session/lien invalidés |
| Anonymisation | compte synthétique uniquement, accès désactivé, coordonnées neutralisées, historique conservé |
| Renvoi | compte éligible, fait durable, émission distinguée de préparation |
## Première reprise technique
A4 : formulaire natif conservé, styles et géométrie bornés, fermeture et contexte regroupés, mobile pleine page selon UX13. Fiche : lisibilité minimale et zones séparées, pas de prétention à reproduire le mock détaillé encore manquant. Échec de lecture après ouverture rendu explicite sans fermer silencieusement le dossier. Libellé de rôle métier avec code brut accessible. Aucune modification du payload ou des gardes. Tests de géométrie de l'invitation et de la fiche à 390/900/1440 (fixture HTTP), à exécuter. Ils ne constituent pas une certification réelle.
## Gate de livraison
1. Identifier et versionner la dernière référence validée de chaque écran et état. Si indisponible : non qualifié.
2. Capturer côte à côte la cible et le runtime exact aux trois largeurs. Examiner visuellement, compléter les assertions ciblées (pas seulement HTTP 200 et overflow).
3. Rejouer les gestes concernés sur local isolé, sans rejouer les acquis ni dépendance artificielle entre tests. Préserver les preuves existantes.
4. CI verte, puis validation propriétaire des écarts et des preuves ; aucune fusion au seul motif que la CI passe.
5. Staging SHA exact avant captures réelles. Le run R0 48991677843 est rouge (capture non produite), la matrice antérieure est historique et incomplète. Aucun statut global vert.

## Documents & notifications — écart complémentaire du propriétaire
Capture CG du registre (52 documents filtrés) : colonne Client occupée par UUID, bouton Consulter redondant, contexte répété, conteneur scroll interne. Référence B4 (captures/B4.jpg) examinée : journal compact, émission et livraison séparées ; une réception ne peut jamais être déduite d'un envoi. Le service existant projette seulement client_id, pas de nom. Retouche : jointure de lecture **après** filtrage de l'autorité marché sur la page exacte, nom du compte propriétaire uniquement si marché et commande rattachés, jamais nom du destinataire ni contact. UUID conservé pour recherche et diagnostic, identité documentaire ouvre le lecteur existant, tableau mobile réorganisé. Ne pas modifier le PDF, les droits ou les writers. Test PostgreSQL, unitaire et Chromium ajustés ; non exécutés. Reste à comparer en Chromium réel et supprimer le double scroll au niveau du shell commun, sans masquer le contenu. Aucun acquittement de livraison inventé.

## Généralisation demandée par le propriétaire — socle V44 commun
La V44 gelée reste l'archive de référence. Les propositions ultérieures validées sont à intégrer comme un référentiel d'évolution, pas en retouches isolées. Les maquettes détaillées intermédiaires restent à retrouver, et leur conformité exacte ne peut être déclarée. Mutualiser la présentation et la navigation, jamais les autorisations, les états ou les writers par approximation.
Premier passage : même style d'identité cliquable pour Commandes, Clients, Alertes et Documents ; Documents réutilise le registre commun, avec montants seuls alignés à droite ; même conteneur natif pour dialogue court et panneau de consultation. Alertes reprend le principe UX04 du panneau latéral à droite sur desktop et pleine page mobile. Invitation reste compacte selon A4 ; fiche utilisateur distincte. Test de géométrie du panneau ajouté, CI et captures réelles à confirmer.
Ordre de généralisation restant : (1) shell et propriétaire unique du scroll, (2) identité produit avec vrai média et référence secondaire, (3) registre/filtres et fiches, (4) formulaires et confirmations, (5) postes physiques et progression, (6) état métier et devise à la source. Appliquer par familles de composants sur toutes les destinations autorisées, vérifier chaque profil à 390/900/1440. Préserver les preuves acquises, ne pas qualifier par simple nombre de captures. Aucun nouveau mock arbitraire, aucun merge avant comparaison réelle staging.

## Identités et liens métier — généralisation, sans destination inventée
Sur le SHA précédent, les liens natifs Commandes, Clients, Alertes, Documents utilisaient déjà un style partagé ; la fiche utilisateur restait un bouton de registre générique. Ce passage aligne Utilisateurs, présentation des identités produits Catalogue global/pays/Stock, revue Sourcing et disclosure KOMBOX sur les mêmes règles visuelles (nom/référence hiérarchisés, alignement, focus, zone tactile). Les éléments gardent leur sémantique : lien réel si destination URL autorisée, bouton si ouverture de dossier par contrôleur existant, summary si disclosure. Ne pas créer de faux href. Tests clavier Catalogue et Utilisateurs ajoutés ; contrôle d'identité exact préservé. Le run 49000182258 avait 712 Chromium verts et un échec sur l'ouverture répétée de l'invitation ; le registre est maintenant rendu temporairement indisponible pendant sa relecture après fermeture, puis le focus revient à l'identité. Hypothèse de course à confirmer en CI, pas une cause prouvée du défaut métier signalé. Les PO, expéditions, relais, fournisseurs, liens croisés et indicateurs restent à inventorier et éprouver par rôle sur staging ; pas de certification de ces routes par simple style. Aucun changement de garde, writer ou maquette gelée.

## Défilement transversal — premier socle
La hauteur historique des iframes intégrées est calc(100vh - 138px) avec minimum 540px, sans tenir compte de la navigation effective ni de la barre mobile. Pour les lecteurs directs autorisés qui occupent seuls le bas de main, le bridge calcule la hauteur restante après mise en page, avec marge basse réelle et réévaluation sur resize et changement de lecteur. Le document lecteur conserve son scroll ; aucun overflow global masqué. Si la place est insuffisante (<260px), si le document n'est pas autorisé/exact, ou si d'autres actions existent après le lecteur (Administration centrale), conserver le comportement antérieur. Ces exceptions, Sourcing imbriqué et postes physiques intégrés restent à qualifier. Les registres déjà adaptatifs ne sont plus enveloppés d'un second conteneur de scroll mobile (exception Commandes, dont la présentation spécifique est conservée) ; les vrais tableaux larges gardent leur accès horizontal. Dans un Catalogue sans header propre, le titre dossier reste dans le flux ; le shell conserve sa navigation sticky. Correction de l'offset de contexte physique embarqué. Tests unitaires de calcul et opt-in ajoutés ; captures réelles 390/900/1440 à obtenir, vérifier notamment premier et dernier KPI, fin de registre, accès aux actions, clavier et absence de défilement horizontal. Aucun writer ni garde modifié. Ce lot n'est pas une preuve Chromium.
