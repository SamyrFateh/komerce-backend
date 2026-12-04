# Maquette = interface, API = vérité — méthode (pilote Hub V42)

Statut : première version, écrite à partir du pilote Hub V42 (étapes 0 à 2). Les points non encore faits sont marqués **À FAIRE**.
Principe : la maquette validée par le propriétaire est le front. On ne la recode pas ; on remplace sa source de données locale par un adaptateur vers les API existantes. Le serveur reste la seule autorité.

## 1. Découpage de la maquette (fichier unique -> front)
- Entrée : un HTML autonome (rendu + états + rôles + seed + sauvegarde locale). Sortie : `public/dashboards/<nom>/` avec `<nom>.css`, `<nom>-render.js`, `<nom>-adapter.js`, `<nom>-boot.js`, `index.html`.
- Le découpage est un script rejouable (`scripts/v42-front-build.js`), pas une copie manuelle : chaque remplacement échoue s'il ne retrouve plus sa cible, et le script refuse de produire un rendu qui contient encore `localStorage`, `seed()`, l'acteur ou la réinitialisation. Si la maquette change, on rejoue le script.
- Le rendu est conservé tel quel, enveloppé dans une fonction `Render(INIT)` : l'état initial est injecté, jamais construit dans le rendu. Retiré : bandeau prototype, sélecteur d'acteur, « Réinitialiser », sauvegarde locale, fonctions de seed, référentiels de démonstration (partenaires, repères de tri, clients fictifs). Les constantes de démonstration deviennent vides ou viennent de l'état.
- Piège rencontré : les couches successives de la maquette se surchargent (`poPage=function…`). Ne pas les réécrire ; ne patcher que les points d'entrée de données (`settled`, `product`, `dirSeed`).

## 2. Adaptateur et contrat de champs
- `<nom>-adapter.js` expose `build({session, board, dossiers…}) -> état` (fonction pure, testable sous Node) et `load(fetchJson)` (lectures GET uniquement). Aucune écriture, aucun calcul métier : renommage, regroupement, et dérivation d'une étape d'affichage à partir de champs serveur.
- Aucune donnée inventée : un champ sans source reste vide ou affiche « Non projeté » (variante produit, commentaires, échéance…). Les codes individuels d'étiquette ne sont pas lus : les unités sont comptées à partir des quantités.
- Autorité : l'acteur est dérivé du rôle de `/api/auth/me` (`admin` Direction, `agent_hub` Agent) ; tout autre rôle est refusé par l'adaptateur. Le marché vient des marchés renvoyés par le serveur ; le front n'a aucun sélecteur d'acteur.
- Contrat : toute lecture d'un champ serveur passe par une variable préfixée `$` (`$po.reference`). `tests/unit/v42-adapter-contract.test.js` analyse l'adaptateur (AST) et vérifie que chaque champ lu existe dans le sérialiseur serveur de la lecture correspondante (`services/hub-global-board.js`, `getDossier`, requête `/api/auth/me`). Une variable `$` non classée fait échouer le test. Le même test vérifie que la fixture API ne contient aucune clé inconnue du serveur.
- Projection serveur permise : lecture seule, dans une lecture existante, sans endpoint, writer ni migration nouveaux. Exemple : `physical_settled` (agrégation SQL par PO dans `getDossier`, indépendante de la pagination) ; elle remplace un calcul qui dépendait d'une page paginée.

## 3. Gestes (étape 3 — À FAIRE)
- Règle « jamais simulé » : un bouton est relié à un writer existant ou il répond « Bientôt disponible ». Aucun état local n'est modifié à la place du serveur.
- Déjà en place : liste blanche de gestes de navigation (ouvrir, onglets, filtres, tiroirs) ; tout le reste, scan compris, est bloqué par une garde finale. L'étape 3 ajoute au plus un handler par geste dans `INIT._wired`, appelle le writer, puis recharge les lectures (pas de mise à jour optimiste).
- Tenir dans le handoff une table geste -> endpoint -> rôle autorisé -> refus attendu.

## 4. « Autres actions » (étape 4 — À FAIRE)
- Les fonctions réelles absentes de la maquette (recherche, incidents/SAV, vue de secours, chaîne internationale) vont dans un bloc replié sous la maquette, qui réutilise les modules existants. On n'ajoute jamais ces fonctions dans le rendu de la maquette.

## 5. Interrupteur et bascule
- Route dédiée dans le shell canonique (`/admin/hub-v42`, surface `HUB_V42`), cadre `iframe` same-origin : CSS et DOM de la maquette sont isolés du shell, la session est partagée.
- Interrupteur serveur `HUB_V42_FRONT=1`, absent par défaut : route et fichiers statiques répondent 404 (`bootstrap/html-routes.js`, testé). Aucun changement pour les autres routes.
- Bascule : mêmes API, donc même autorité. Passer l'interrupteur sur staging, démonstration au propriétaire, puis faire pointer la route canonique (`/admin/hub`) vers la nouvelle surface. L'activation reste une décision séparée du merge.

## 6. Preuve pixel et e2e
- Pilote pixel : `PIXEL_V42=1 npx playwright test hub-v42-pilot` (config : `tests/e2e/hub-v42-pilot.spec.js`). Il monte la maquette d'origine (seed, horloge figée) et la route V42 alimentée par une fixture API **dérivée du même seed** (`tests/e2e/pixel-v42/api-fixture.js`), puis compare les captures. Les deux côtés partagent le même rendu : l'écart mesure uniquement ce que l'adaptateur ne peut pas projeter.
- Lecture des résultats : 0 % = projection complète. Tableau 4-5 %, dossier 0 à 5 %, un dossier à 24-36 % : chaque résidu doit être relié à un champ « Non projeté » (commentaires, échéance, vignette, variante, groupe d'une KOMBOX vide). Un écart non expliqué est un bug de l'adaptateur. Piège : une capture prise avant la fin du chargement des polices donne un faux écart ; attendre `document.fonts.ready`.
- e2e de parcours (rôles Direction et Agent, ouverture du dossier, un geste branché, vérification de l'appel API par route simulée) : **À FAIRE** avec l'étape 3. Ils ne remplacent pas la certification staging.

## 7. Débrancher l'ancienne vue après bascule
- Les vues recodées restent en place et intactes jusqu'à la bascule ; ne rien y modifier pendant le pilote.
- Après décision : rediriger la route, garder l'ancienne vue derrière l'interrupteur inverse pendant une période de retour arrière, puis retirer son code et ses tests dans une PR dédiée (carte feature, `arch:impact`, test de couverture au contact), jamais dans la PR de bascule.

## 8. Checklist pour le prochain tableau de bord (ex. ECO V13)
1. Script de découpage + garde de prototype résiduel. 2. Inventaire des lectures existantes et de la structure d'état attendue. 3. Adaptateur pur + test de contrat AST. 4. Fixture API dérivée du seed + pilote pixel. 5. Garde « jamais simulé », puis gestes un par un. 6. Interrupteur 404 par défaut. 7. Carte feature (`files`) et tests déclarés avant le prévol.
