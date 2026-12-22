# V44 — Référence obligatoire des listes, tableaux et sélecteurs

Décision propriétaire : la base ergonomique commune des formulaires est validée et doit s'appliquer également aux listes. Périmètre initial : Admin, Responsable marché, Hub, Transitaire et Relais KM. Sourcing global identifié séparément. Généralisation à tous les modules.

## 1. Choisir le bon composant

| Usage | Composant | Comportement |
|---|---|---|
| Registre métier (commandes, fournisseurs, relais, expéditions) | Tableau compact | Colonnes utiles, recherche, filtres, pagination si volume, référence cliquable, fiche exacte |
| File de travail | Liste de dossiers | Priorité/statut, référence, prochaine action autorisée ; un dossier ouvert à la fois |
| Kanban Hub validé | Colonnes horizontales | Préserver le Kanban ; défilement interne si nécessaire, pas de transformation en pile verticale desktop |
| Petit référentiel | Sélecteur | Libellés métier et valeurs canoniques, aucune saisie technique |
| Grand référentiel | Combobox recherchable | Recherche par libellé et référence, résultats paginés si nécessaire, clavier et tactile |
| Historique / événements | Liste chronologique ou tableau compact | Date, acteur, action, résultat, référence ; lecture seule |
| Liste de valeurs libres | Texte contrôlé | Seulement lorsque le domaine ne possède pas de référentiel applicable |

## 2. Contrat de présentation commun

- Bandeau V44, poste actif et périmètre visibles ; titre unique, sans bandeau redondant.
- Recherche et filtres compacts, contextualisés au poste. Pas de filtrage client trompeur d'une seule page : si liste paginée, recherche, filtres et tri portent sur le périmètre serveur.
- Colonnes métier dans un ordre stable, libellés lisibles, unités explicites, texte à gauche, nombres à droite (chiffres tabulaires), dates et devises localisées sans arrondis destructeurs. Valeur absente distincte de zéro.
- Référence métier cliquable vers l'objet exact ; aucun UUID affiché comme libellé principal. Statuts lisibles, couleur jamais seule.
- Action principale contextualisée, actions secondaires compactes et autorisées. Pas de bouton sur chaque cellule ni d'action globale ambiguë. Une fiche ou un éditeur ouvert à la fois ; fermeture/retour conserve recherche, filtres et page lorsque possible.
- Résultat vide, chargement, erreur/retry et droits insuffisants clairement distingués. Aucun fallback silencieux tous marchés. Pas de données obsolètes présentées comme fraîches.
- Pagination : taille raisonnable, total uniquement s'il est fourni de manière fiable, précédent/suivant désactivés aux limites. Pas de N+1 de détail pour construire le registre.
- Mobile 390 px : priorité aux données clés, lignes empilées avec libellés ou tableau à défilement interne si comparaison nécessaire, aucune perte d'action ni débordement de page, cibles tactiles ≥44 px. Tablette selon largeur réelle du conteneur.
- Mutualiser les primitives existantes `v44-business-table`, `v44-object-link`, `v44-numeric`, `v44-business-status`, `v44-table-pager` dans transaction-forms.css ; étendre les usages existants plutôt que créer un nouveau moteur de données.

## 3. Contrat des suggestions de référentiels

Tout champ dont les choix existent dans le système utilise le lecteur canonique réellement applicable : pays fournisseur, marché, relais, transitaire, fournisseur, devise, catégorie, utilisateur, article, commande selon contexte. La source et le contrat doivent être identifiés par champ, pas supposés. Le pays d'un fournisseur global n'est pas le marché client.

- Montrer le libellé et si utile la référence ; transmettre l'identifiant/valeur exigé par le writer existant, jamais un label substitué au hasard.
- Restreindre aux droits, au marché, au rattachement et à l'éligibilité métier ; revalider côté serveur. Un changement du parent invalide une sélection enfant devenue incompatible.
- Ne pas dupliquer une table DB en liste codée en dur. Un enum métier canonique peut utiliser son contrat existant.
- Grand ensemble : recherche différée, résultats bornés, pas de chargement intégral ni requête par frappe sans contrôle. Navigation clavier, sélection et effacement explicites.
- En modification, conserver la valeur historique inactive en la signalant ; ne pas la proposer comme nouvelle sélection si inéligible.
- Absence de référentiel ou d'autorité : signaler le blocage, ne pas inventer les choix. Texte libre seulement si domaine ouvert ; création d'une nouvelle valeur via action métier distincte autorisée.

## 4. Certification par liste et formulaire

Inventaire par profil/poste/action : source/API réelle, périmètre, colonnes et champs, type de composant, captures 1440 et 390 px, preuves métier, design et référentiel. Pour un tableau : vérifier données initiales, filtre/recherche, pagination si applicable, formatage, ouverture exacte, retour, état vide/erreur, droits. Pour un sélecteur : options réellement issues du référentiel, filtre dépendant, sélection et persistance, refus valeur interdite, historique, clavier et mobile. Pour les formulaires : création et modification fictives en staging avec vérification PG et nettoyage ciblé selon mandat. Cas non applicable motivé. Aucun PASS global si une preuve obligatoire manque.

Les critères de lecture et de persistance sont indépendants du verdict visuel humain. Pas de rejeu des acquis G6/M06, pas d'effet externe réel, pas de modification des données historiques. La maquette est une référence de présentation, pas une preuve d'implémentation.