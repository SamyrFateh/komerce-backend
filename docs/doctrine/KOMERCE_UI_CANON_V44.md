# KOMERCE - Canon UI V44

## Autorite
Reference ergonomique unique du back-office V44. Les prescriptions visuelles historiques incompatibles sont subordonnees au present canon. La maquette V44 validee reste la reference graphique. Les contrats metier et de securite restent intacts.

## Primitives communes
- Largeur : 100% de la surface utile.
- Marges : 24px desktop, 12px mobile.
- Espacement des sections : 12px.
- Padding des cadres : 16px desktop, 12px mobile.
- Champs et boutons : minimum 40px desktop, 44px mobile.
- Espacement label/champ : 8px.
- Lignes simples : minimum 48px desktop, 56px mobile.
- Lignes detaillees : minimum 56px desktop, 64px mobile.
- Rayon des controles : 6px ; cartes : 8px.
- Texte principal : 14px ; secondaire : 12px.
- Interligne des descriptions : 1.5.
- Hauteurs adaptables au contenu.

## Six invariants
UI01 - Autorite ergonomique unique.
UI02 - Tokens communs centralises dans tokens.css.
UI03 - Primitives communes.
UI04 - Navigation et structure coherentes.
UI05 - Aucun recouvrement genant ni controle inaccessible.
UI06 - Conservation des comportements metier et habilitations.

## Souplesse metier
Les composants specialises peuvent adapter leur geometrie sans redefinir les fondations communes.

## Certification Chromium mutualisee
Une bibliotheque commune de controles ergonomiques couvre tous les postes V44.
Controles des styles calcules, geometrie, alignements, debordements et recouvrements.
Selecteurs semantiques et roles accessibles privilegies.
Dimensions attendues derivees des tokens communs.
Matrice responsive : 390, 1280, 1440 et 1920px.
Campagnes ciblees selon les impacts.
Aucun succes a vide : composants attendus presents et controles.
Conservation des parcours fonctionnels et preuves de securite.

## Implementation et protection
Consolider les feuilles existantes sans nouvelle couche CSS.
Renforcer raisonnablement css-tokens-guard.js.
Integrer les controles au preflight et a la CI.
Aucun affaiblissement des protections existantes.
Boutique hors perimetre.

## Canon des postes et parcours metier

### Poste de travail
- Un profil = un poste metier dans son perimetre autorise.
- Trois familles : operations, gestion, pilotage.
- Navigation, chaine de valeur, titre, indicateurs, file et atelier coherents.
- Registre ou file a gauche, atelier contextuel a droite lorsque pertinent.
- Mobile : organisation verticale, sans perte de fonctionnalite.
- Composants natifs conserves, jamais clones.
- Les scanners, Kanban et ateliers specialises gardent leurs besoins propres.

### Files et registres
- Reference, libelle, statut et priorite lisibles.
- Recherche, filtres, selection et affichage progressif homogenes.
- Lignes et cartes dimensionnees par les tokens communs.
- Hauteurs adaptables, aucun texte utile tronque.
- Etats vide, chargement, erreur et selection explicites.
- Conservation du contexte lors des lectures et actualisations.
- Aucun changement des regles de priorisation metier.

### Parcours operateur
- Selectionner, identifier, traiter, controler, valider, poursuivre.
- Action principale explicite et accessible.
- Informations secondaires consultables sans surcharge.
- Aucun changement de dossier implicite.
- Brouillons isoles par poste, marche, dossier et champ.
- Aucun scan physique restaure comme brouillon.
- Confirmation avant abandon de saisie non enregistree.
- Confirmation de succes fondee sur le resultat serveur.
- Aucun contournement des habilitations ou transitions metier.

### Responsabilites techniques
- tokens.css : primitives et dimensions communes.
- komerce-layout-canon-v1.css : structure generale.
- operations-workspace.css : files et tableaux metier.
- v44-ergo-postes.css : composition des postes.
- transaction-forms.css : formulaires transactionnels.
- v44-interaction.js : interactions communes.
- v44-postes.js : assemblage des composants natifs.
- Les adaptations specialisees ne redefinissent pas les fondations.
- Aucune nouvelle couche concurrente.

### Protection permanente
- UI01 : autorite unique et responsabilites explicites.
- UI02 : tokens communs et absence de nouvelles derives.
- UI03 : controles, listes, cartes et formulaires homogenes.
- UI04 : structure, files, ateliers et parcours coherents.
- UI05 : geometrie responsive, accessibilite et absence de recouvrement.
- UI06 : isolation des contextes, brouillons, habilitations et comportements metier.
- Les six invariants sont controles statiquement et dans Chromium selon leur nature.
- Aucun rejeu des transactions historiques pour une qualification ergonomique.

## UI07 - Stabilite visuelle et continuite

Navigation authentifiee avant presentation. Aucun affichage transitoire du chrome historique ou non autorise. Composition native avant affichage lorsque possible. Registre, selection et atelier stables pendant les actualisations. Aucun masque global ni delai artificiel. Qualification Chromium des etats intermediaires aux quatre resolutions, en chargement initial, navigation et actualisation. Une capture finale seule ne constitue pas une preuve UI07.

## Arbitrage propriétaire — Kanban informatif (22/12/2026)

- Un Kanban de suivi unique : progression réelle, références, filtres, blocages et responsabilité ; aucune mutation par carte, aucun formulaire ou scan transactionnel dans le Kanban.
- Ouvrir un dossier conduit à l'atelier métier correspondant, uniquement selon le périmètre et les capacités serveur. Les gestes transactionnels sont exclusivement dans cet atelier. Aucun nouveau writer, aucun changement de transition ou d'habilitation.
- Agent Hub : poste opérationnel, exceptions et historique ; Direction Hub : supervision et décisions réellement autorisées ; Responsable marché : suivi de ses seuls marchés et autonomie des décisions locales déléguées. Consultation aval distincte de l'exécution.
- Un seul sélecteur de contexte visible, pas de duplication du marché, du scanner ni de la navigation. Les six colonnes natives et les identifiants physiques sont conservés ; l'aval reste informatif.
- La recette guidée utilise les mêmes postes, marchés et dossiers autorisés ; constat humain distinct de preuve serveur, isolation par acteur/marché, aucun accès central accordé par le guide.
- L'audit Chromium compare le menu aux contrats de poste et aux capacités serveur, distingue les sous-vues d'une même destination et consigne chaque écart sans arrêter les autres vérifications indépendantes. Les résultats d'un audit de consultation ne certifient pas les gestes métier.
