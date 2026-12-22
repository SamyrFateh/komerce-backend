<!-- V44_UI_AUTHORITY -->

> **Autorite ergonomique V44 :** `docs/doctrine/KOMERCE_UI_CANON_V44.md`.
> Le present document conserve sa valeur historique et ses dispositions metier.
> En cas de contradiction graphique, ergonomique ou interactionnelle,
> le canon UI V44 prevaut.
> Les habilitations, responsabilites, transitions et controles metier
> ne sont pas modifies par cette subordination.

# KOMERCE LAYOUT CANON V1

## Statut

**Canonique pour la composition des surfaces Back Office Komerce.**

Ce contrat complète `KOMERCE_VISUAL_CANON_V1.md` :

- Visual Canon = couleurs, matériaux, typographie, identité ;
- Layout Canon = disposition, densité, ordre, grilles et premier viewport.

## Référence

La composition de base issue de la revue du 9 octobre 2026 est actualisée par le mock directeur V5.4 gelé (#5315, SHA-256 `c18493c4055827fe0355a4697d6bc142fba3ddffa415722f63649d2625701a2c`) et l'exigence propriétaire du 29 novembre : exploitation de la surface utile. Les valeurs ci-dessous sont des cibles d'implémentation à qualifier, pas une certification de parité :

- sidebar sombre ;
- Hero en haut de la surface ;
- contrôles contextuels intégrés au Hero ;
- bande compacte de décision/KPI immédiatement sous le Hero ;
- objet métier principal visible sans détour ;
- surfaces secondaires après l'objet principal.

Les mocks servent de référence de composition. Le CSS `komerce-layout-canon-v1.css` est l'implémentation vérifiable.

## Contrat desktop

Pour un viewport de référence proche de **1672×941** :

1. le contenu commence au même niveau sur toutes les rubriques ;
2. le Hero a une hauteur naturelle, minimum desktop **112 px**, sans plafond qui tronque le contenu ;
3. le Hero occupe toute la largeur utile ;
4. le marché, la période ou les contrôles essentiels appartiennent visuellement au Hero ;
5. la bande Attention/KPI suit immédiatement, en quatre colonnes lorsque quatre indicateurs sont présents ;
6. l'objet métier principal commence dans le premier viewport ;
7. le dashboard ne crée pas de grand vide décoratif ;
8. une rubrique ne peut pas inventer ses propres marges, hauteurs ou rythme vertical.

## Grille

Variables canoniques desktop :

- padding horizontal page : **24 px** ;
- padding haut : **18 px** ;
- gap vertical principal : **12 px** ;
- gap compact : **10 px** ;
- Hero : **112 px minimum**, hauteur naturelle ;
- carte Attention/KPI : **96 px minimum**, hauteur naturelle ;
- largeur utile : **100 %** du canvas après navigation et marges communes.

## Hiérarchie

Ordre obligatoire :

**Hero → Attention/KPI → Primary → Secondary**

Le DOM peut varier selon la surface, mais la composition visuelle doit respecter cet ordre.

## Différenciation par domaine

Les domaines ne se différencient pas par une grille propre.

Ils se différencient par :

- le titre ;
- le message de pilotage ;
- les contrôles utiles ;
- l'illustration métier ;
- l'objet Primary.

Ils conservent la même structure de page.

## Responsive

Sous 1180 px :

- Hero minimum réduit à 104 px ;
- Attention/KPI passe à 2 colonnes ;
- densité légèrement réduite.

Sous 760 px :

- Hero reprend une hauteur naturelle ;
- contrôles et KPI passent en une colonne ;
- aucune règle de premier viewport desktop n'est imposée.

## Interdit

- carte Périmètre séparée au-dessus du Hero ;
- Hero qui commence plus bas selon le domaine ;
- Hero coupé par la navigation ;
- largeur de contenu différente sans raison métier ;
- grand espace vide entre Hero et décision ;
- padding local concurrent du canon ;
- domaine qui définit sa propre hauteur de Hero ;
- couleur ou décoration utilisée pour compenser une mauvaise hiérarchie.

## Qualification occupation utile — #5315

Contrôler à 1280×800, 1440×900 et 1920×1080 : cadre commun, gouttières raisonnables, largeur utile, titre non tronqué, ordre des zones, premier objet métier visible, absence de débordement horizontal et de hauteur de page forcée en plus de la topbar. Les écrans denses peuvent défiler naturellement ; aucune information ou action ne doit être cachée pour atteindre un seuil. Les contrôles de composant ne remplacent pas la recette Chromium staging avec données réelles, sur toutes les destinations et les rôles autorisés.
