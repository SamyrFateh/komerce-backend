# Clôture V43 après audit Opus

[Audit indépendant](https://github.com/SamyrFateh/komerce-backend/pull/5403#issuecomment-7417691831) sur `51d046d3`. La CI officielle et le Chromium intégré référencés par Opus portent sur `820b6434`. Le second utilise des réponses API simulées.

## Correctifs Hub

| Écart | Changement | Preuve et limite |
| --- | --- | --- |
| P2-1 KOMBOX vide | La création canonique accepte le relais et le rail de l’atelier. Le serveur valide le relais actif du marché et les codes de rail, puis conserve l’atelier dans l’événement de garde initial. La relecture rattache la boîte vide à cet atelier. Dès qu’un contenu est attesté, ses affectations priment. Les anciennes boîtes sans provenance atelier restent visibles dans la vue globale, avec un libellé explicite. | Chromium sur API simulée ouvre l’atelier, crée la boîte, relit la référence et vérifie le compte des boîtes ouvertes. À reproduire avec le POST réel, la relecture dossier, le QR canonique et PostgreSQL. |
| P2-2 Risque PO | Les seuils de la maquette et l’action « Confirmer la vérification » sont retirés du produit servi. Les contrôles et anomalies fournisseur lus par le poste restent visibles. | Aucun signal canonique correspondant au contrôle montant/quantité, ni writer de validation de ce contrôle, n’a été identifié dans les routes Hub, achats et opérations inspectées. Recetter une PO au-dessus de l’ancien seuil sans blocage ajouté et vérifier le maintien des refus canoniques. |
| P2-3 Livraison groupée | La projection des colis fournisseur déjà reçus joint les dossiers autorisés par identifiant exact de l’unité physique et affiche l’heure serveur et les quantités reçues par marché. | Chromium simulé vérifie l’unicité du colis, l’heure exacte et les deux quantités. Le GET actuel renseigne `received_at` après réception. Une livraison groupée annoncée, son heure prévisionnelle et un geste de réception groupée avant la première réception restent sans preuve d’autorité dans ce delta. |

## Validation à reprendre sur la convergence

Après fusion initiale et déploiement coordonné, relever le SHA effectif du backend, puis rejouer les neuf scénarios du §6 de l’audit. Pour chaque acteur, relever le marché, les références liées, la requête issue de l’interface, le résultat serveur, la relecture et les effets associés dans les espaces habilités. Les fournisseurs externes doivent être en mode test. Le guide existant doit laisser les écritures dans les postes métier et distinguer enregistrement, émission, acquittement applicatif et preuve externe.

La continuité Finance, Sourcing et Support depuis `/admin`, le recadrage pixel, la réconciliation individuelle des 422 gestes et la contre-revue Opus restent à établir.

## Mesure pilote Hub après le lot D

Sur Chromium Linux, données issues du même seed de référence, viewport 1440 × 900. Deux captures par vue : page entière avec le bandeau, puis tableau complet `#app .board` depuis son origine propre. Le recadrage sépare le déplacement du tableau des différences dans ses cartes. Les différences de taille restent comptées. Le rapport `parite.json` conserve les coordonnées et les deux mesures.

| Vue | Écart brut | Décalage vertical du tableau | Écart du tableau aligné |
| --- | ---: | ---: | ---: |
| Hub Direction | 35,695 % | −40,6 px | 14,432 % |
| Hub Agent | 40,868 % | −36,3 px | 19,357 % |

Ces écarts résiduels restent à qualifier. Les deux tests produisent des mesures, sans seuil de certification. Les autres écrans et les dossiers intérieurs doivent encore recevoir des régions homologues vérifiées.

La matrice contient 422 identifiants distincts. Les lignes G0292, G0308, G0338 et G0353 reprennent les raccordements et preuves ciblées des gestes exacts. La mention « écriture raccordée » ne certifie pas la transaction sur staging. Le titre du module embarqué vient de l'inventaire de la référence et certaines actions du Hub y figurent sous le titre Comptoir Relais. Le poste autorisé est indiqué par la colonne Rôles.

## Mesures complémentaires

Même protocole à 1440 × 900. Le tableau complet des Alertes et le graphe ou le dossier de phase de Supervision sont comparés dans leur propre repère. La mesure brute reste au rapport. Les valeurs alignées portent sur les régions nommées, pas sur le reste de chaque page.

| Vue | Écart brut | Région alignée | Écart aligné |
| --- | ---: | --- | ---: |
| Alertes, en cours | 39,640 % | Tableau | 7,017 % |
| Alertes, en retard | 69,863 % | Tableau | 6,767 % |
| Supervision, chaîne | 21,056 % | Graphe | 7,566 % |
| Supervision, phase Relais | 21,517 % | Détail de phase | 3,317 % |

`V43_PIXEL_OUT` accepte un répertoire de résultats dédié. Utiliser un seul worker lorsque plusieurs suites écrivent dans le même `parite.json`.

## Entrée normale des profils

| Profil | Surface historique vérifiée | Continuité à démontrer avant retrait du repli |
| --- | --- | --- |
| Finance | `/admin/workspaces/accounting`. Lecteurs Synthèse, Journal, Rapprochements, Pièces justificatives et Garde des espèces. Le règlement fournisseur est monté par `mountSupplierPayments`. | Comparer les routes, les dossiers et les droits des gestes F1–F4, dont règlement et preuve de reprise, en session Finance via `/admin`. |
| Sourcing | `/admin/import-runtime`. Cockpit des imports, suivi d'exécutions, actions sur sources, premier import, lien vers la saisie manuelle. Certaines actions, dont la révocation d'identifiants, sont réservées à l'admin. | Faire correspondre chaque opération accessible au rôle Sourcing avec S1–S3 et vérifier les refus admin-only dans le même contexte. |
| Support | `/admin/pilotage`. La politique de navigation historique donne notamment accès à « Hub · Tous les marchés ». V43 projette Hub en consultation et Documentation pour ce rôle. | Vérifier les destinations et gestes historiques effectivement accessibles sous une session Support complète avant de modifier l'entrée. |

## Mesures Pilotage, Commerce, Finance et Expéditions

Onze contrôles Chromium sur les fixtures existantes. La comparaison alignée sélectionne le premier bloc d'indicateurs ou le premier panneau homologue. Elle ne s'étend pas aux autres panneaux. Les chiffres bruts gardent les différences de structure et de position.

| Vue | Écart brut | Région alignée | Écart aligné |
| --- | ---: | --- | ---: |
| Pilotage | 21,060 % | Priorités immédiates | 5,818 % |
| Commerce | 15,534 % | Ventes et demande | 6,037 % |
| Finance, Synthèse | 16,337 % | Bloc d'indicateurs cash | 1,601 % |
| Expéditions, En transit | 78,402 % | Premier panneau | 2,711 % |
| Expéditions, En douane | 77,008 % | Premier panneau | 1,892 % |
| Expéditions, Manifestes et preuves | 77,081 % | Premier panneau | 2,828 % |
| Expéditions, Coûts documentés | 74,501 % | Premier panneau | 0,623 % |

Les quatre autres vues Finance restent mesurées en brut dans cette campagne. Les écarts de l'en-tête et de la zone plus large d'Expéditions restent visibles dans les mesures séparées. Aucun de ces chiffres n'est un seuil de certification.

Les quatre lanceurs de démonstration « Tester le poste Transitaire » sont classés non applicables dans la matrice. L'ouverture de l'outil d'import manuel Sourcing est renseignée comme navigation raccordée, avec contrôle d'accès direct et sans mutation à l'ouverture.

### Contrôle Chromium des portes

Cinq scénarios isolés reproduisent la navigation. Sur `/admin`, Finance, Sourcing et Support prennent encore leur repli historique. Sur `/admin/v43`, Finance avec grant ouvre Finance & comptabilité, Sourcing avec grant ouvre Sourcing & import, Support ouvre le Hub et dispose d'Aide. Sans autorité Finance ou Sourcing, le poste spécialisé n'est ni affiché ni monté. Les projections navigateur sont construites par le véritable sélecteur serveur de destinations avec des données simulées. Les scénarios démontrent l'entrée et le montage, aucun parcours métier complet ni retrait de repli.

### Support depuis `/admin`

La bascule Support est raccordée sur la branche Work. La navigation historique autorise le tableau global Hub et la documentation. Le tableau historique consomme `GET /api/hub/board` et les notes de synthèse par étape. L'ancien journal de suivi par étape réservé à admin, agent Hub et responsable marché ne s'ouvre pas pour Support. V43 reprend les notes serveur des étapes lors de l'ouverture du détail de la commande et filtre les champs non projetés.

Le scénario Chromium sur API simulée ouvre `/admin` avec le profil Support, vérifie le montage du Hub en lecture seule et ouvre la Documentation. Un autre scénario vérifie la note d'étape, l'absence de lecture dossier et l'absence d'écriture. Les replis Finance et Sourcing sont toujours testés. Le parcours Support réel reste à inclure dans la certification staging.

### Sourcing depuis `/admin`

Le repli Sourcing est retiré sur la branche Work. Le shell sélectionne le poste Sourcing uniquement si la projection serveur l'autorise. Les outils V43 montent les contrôleurs historiques Import Runtime et Sourcing Workspace avec le garde et la relecture du résultat S1–S3. Depuis `/admin`, Chromium sur API simulée ouvre Sources, Candidats et Fournisseurs sous le rôle Sourcing, et exécute un replay manuel confirmé avec relecture canonique. Les refus sans droit et la révocation en cours d'opération restent couverts. Le repli Finance reste en place. La certification sur staging est ouverte.

### Finance depuis `/admin`

Le dernier repli est retiré sur la branche Work. Finance centrale ouvre la file des règlements fournisseurs via le contrôleur canonique et lit le journal et les pièces de son marché. Une session à lecture déléguée ouvre le même journal dans son marché, sans montage de la file centrale ni appel au lecteur de règlements fournisseur. Les deux parcours ont été vérifiés dans Chromium depuis `/admin`, sur origine HTTPS et API simulées. Les tests unitaires de règlement et de reprise couvrent l'identité, les refus et la vérification du résultat. Le règlement réel et ses effets croisés restent à certifier sur staging.

### Rapprochement Sourcing et Stock

Vingt-deux lignes ont été renseignées sans modifier les 422 identifiants. Les preuves distinguent le geste Chromium réellement exécuté, les variantes partageant le même lecteur et le détail invendu encore à recetter. Sur Passages Sourcing, les contrôles source, état et recherche filtrent désormais la page serveur déjà chargée, comme l'indique le poste. La pagination conserve sa portée et aucune requête supplémentaire n'est émise pendant le filtrage.

## Rejeu consolidé du candidat — 4 décembre 2026

Sur Chromium local, avec les fixtures et API simulées des suites, les neuf fichiers de parcours ciblés ont produit **58 tests fonctionnels réussis**. Le rejeu pixel activé a produit **53 tests réussis**, dont **21 vues mesurées** à 1440 × 900. Les comparaisons restent des mesures et ne prononcent pas de seuil de certification. Le JSON brut est versionné dans `evidence/pixel-final-2026-12-04.json`. Deux tests unitaires de démarrage et d'adaptateur Hub ajoutent **22 assertions réussies**. Aucun de ces résultats ne certifie staging ni un effet PostgreSQL réel.

Le constructeur `scripts/v43-front-build.js`, exécuté vers un répertoire temporaire, reproduit octet pour octet les fichiers qu'il génère dans `public/dashboards/v43/`. `v43-boot.js` et `v43-data.js` sont les deux fichiers présents dans la destination mais hors de la sortie du constructeur. `git diff --check` est propre.

La ventilation des 422 gestes identifiés dans la matrice est : 135 lectures raccordées, 4 écritures raccordées, 35 écarts, 8 écarts d'écriture du lot C, 4 non-applicables justifiés et **236 encore à inventorier**. Les statuts d'écriture raccordée décrivent le raccord et sa preuve locale, pas une certification sur staging.

## Conditions externes encore ouvertes

La tête de convergence #5403 reste au SHA `51d046d38177f5f9a0a089d17ee03f964f9d5005` et attend la résolution de synchronisation #5421 avant report. Aucune campagne n'a été exécutée sur staging dans ce rejeu. Le parcours des neuf scénarios Opus sur les vraies API et PostgreSQL, la contre-revue Opus, l'observation simultanée des effets entre espaces, le signal PO validé par une autorité serveur, et les 236 gestes non inventoriés restent ouverts. La source canonique des livraisons planifiées et de leur arrivée groupée doit également être établie avant d'afficher ces valeurs.
