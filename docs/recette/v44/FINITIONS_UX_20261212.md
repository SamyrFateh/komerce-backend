# V44 — finition ergonomique transversale (GO propriétaire du 12 décembre 2026)

Source : navigation Direction/admin et captures du propriétaire du 12/12. Statut : chantier ouvert, aucune certification globale acquise. La maquette gelée et son SHA ne doivent pas changer ; les corrections s'effectuent dans les composants de raccordement et les lecteurs propriétaires, en conservant les gardes, les routes, les contrats d'écriture et les preuves.

## Doctrine et critères d'acceptation
| ID | Attendu | Écrans observés |
| --- | --- | --- |
| UX-01 | L'identité de l'objet (référence, nom, miniature) ouvre sa fiche réellement raccordée, avec clavier, focus et retour au registre filtré ; pas de bouton Ouvrir/Consulter redondant. Les boutons d'action métier restent distincts. Aucun lien factice ni destination non autorisée. | Tous |
| UX-02 | Certifications regroupées par prestataire, détails par capacité, preuve et décision runtime distinctes, raisons lisibles et code technique accessible ; les décomptes proviennent uniquement des données disponibles. | Administration |
| UX-03 | Un code marché au plus dans un même bloc ; drapeau et nom si pertinents. Pas de doublon de titre, devise ou période. | Marchés, tous |
| UX-04 | Dialogue canonique accessible (focus, fermeture, confirmation), panneau latéral pour consultation contextuelle ou page pleine pour traitement complexe. Pas de boîte brute. | Alertes, offres |
| UX-05 | Une zone de défilement verticale principale, en-tête de contexte et actions critiques sticky sans chevauchement ni double scroll ; en-têtes de tableaux longs conservés. Mobile : actions compactes, sans empilement excessif. | Hub, Catalogue, ECO, PSP |
| UX-06 | Étape consultée explicitement identifiable, parcours cliquable si autorisé ; progression réelle distincte de l'onglet actif, jamais déduite d'un index. | Hub, Relais, Expéditions |
| UX-07 | Identité KOMBOX commune aux postes physiques, cartes sans vide réservé, priorisation des unités à traiter, séparation ouverte/fermée/transit/réception selon le contexte réel ; scan et accès manuel conservés. | Hub, Relais |
| UX-08 | Tableaux à largeur utile, colonnes min/max adaptées, textes à gauche, nombres à droite, aucun débordement horizontal de la page, filtres avant tableau, état vide explicite, pagination conditionnelle ; sur mobile réorganisation sans perte de données. | Tous |
| UX-09 | Fiche métier avec identité, statut, retour au registre et actions autorisées visibles ; pas de barre flottante masquant le contenu ; navigation conserve recherche et position. | Catalogue, dossiers |
| UX-10 | Miniature issue du vrai média du produit et désignation ouvrent l'objet autorisé ; placeholder si absent, jamais d'image externe illustrative dans un poste opérationnel. | Stock, Hub, Relais, Catalogue, commandes, achats |
| UX-11 | Résumé lisible, détail et justificatifs accessibles sans perte de règle ou preuve ; menu ECO compact, textes alignés à gauche. | ECO, certifications |
| UX-12 | Statuts et motifs métier FR/EN conformément à leur sens réel, couleur réservée à l'état significatif ; code brut accessible pour diagnostic, inconnu explicitement signalé. | Tous |
| UX-13 | Responsive desktop/tablette/mobile ; fiche pleine page sur mobile ; pas de conteneur dans conteneur. | Tous |

## Écarts fonctionnels distincts (ne pas masquer par le CSS)
- F01 : marché CG avec KMF dans Alertes et agrégat EUR/KMF en PSP. Vérifier la source, la devise de transaction et le périmètre exact ; ne jamais convertir ou réétiqueter les montants arbitrairement.
- F02 : marché Ouvert / Prêt avec six prérequis Non vérifié : vérifier les projections et la distinction readiness/exploitation.
- F03 : registre candidats affichant des importés. Le premier correctif renomme le registre sans cacher les lignes ; qualifier la file de travail et les filtres par état avec le serveur.
- F04 : compteur de scan KOMBOX ouvertes incluant des fermées ; vérifier la sémantique des compteurs.
- F05 : Catalogue global indique actions métier non raccordées ; distinguer lecture seule du profil et défaut de writer.
- F06 : stock physique ≠ stock disponible à la vente ; une quantité n'est pas une action attendue.

## Douane / Transitaire : couverture manquante de la navigation propriétaire
R0 charge customs.js ou transport.js via les contrats shipping-adapter/writer/boot existants. Sélection explicite du marché obligatoire, rôle et capacités déterminés par le serveur. Le contrat SHIPPING_CUSTOMS_WORKSPACE_4B et les évolutions runtime font autorité ; aucune extension de droits par ce lot. Le test tests/e2e/v44-r4-shipping.spec.js vérifie déjà des formulaires à 1440/900/390, avec fixtures HTTP (pas une preuve réelle).
Exiger une recette sur les vrais formulaires avec comptes de test autorisés : création/rattachement dossier douane, montant y compris zéro, preuve et mainlevée ; remise Hub, prise en charge transitaire, scan/manifeste, transition, refus et relecture serveur. Couvrir les droits négatifs, l'isolation marché et la consultation Direction. Ne pas simuler une mutation en production. Captures avant/après, aucune déclaration de certification avant résultats.

## Première tranche implémentée dans cette branche
- Styles opt-in v44-business-table, v44-object-link, v44-business-status dans le bridge existant.
- Surveillance des offres : tableau présenté, revue par identité du produit, SKU conservé, raison connue traduite, code brut en info-bulle, chiffres alignés, état vide et pagination, vue mobile empilée.
- Registre des candidats : titre neutre, état imported_to_catalog traduit, colonnes redistribuées.
- Restant : déploiement des composants dans tous les lecteurs, fiches, modales, sticky, KOMBOX, miniatures, certifications, ECO, statuts complets et vérification des formulaires. Ne pas clôturer le chantier sur la première tranche.

## Recette
Balayage de toutes les destinations autorisées, profils Direction, Hub, Relais, Transitaire, Sourcing, Finance, responsables marché. Chromium desktop/tablette/mobile, captures et contrôles géométriques avant/après, navigation clavier et retour, aucune mutation involontaire, mêmes endpoints et payloads, droits négatifs, aucune erreur console/page. Exécuter localement puis CI sur la branche avant revue et fusion. Ne pas modifier la maquette gelée ni affaiblir CSP/sandbox. Aucune fusion avant preuves.


## F07 — Administration / Utilisateurs & équipes (capture propriétaire 12/12)
Défaut confirmé dans le lecteur `public/dashboards/v43/users/b5-reference.js` : `l5Button` génère systématiquement `disabled title="Action non raccordée"` pour Profil, Affectations, Réinitialiser, Supprimer ; + Nouvel utilisateur est également désactivé. Liste et recherche raccordées. Le style rend la désactivation peu évidente.
Routes existantes dans `routes/admin/users.js` : POST /users, PUT /users/:id/role, GET/POST /users/:id/market-scopes, DELETE /users/:id/market-scopes/:marketCode, POST /users/:id/resend-invitation, PUT /users/:id/password, DELETE /users/:id. Leur existence n'atteste ni l'autorité effective ni la certification des gestes.
B5 possède déjà `openCentralUsers` et un writer journalisé borné aux invitations market_operator, affectations et renvoi ; le renderer n'émet pas son point d'entrée `data-b5-central-users`. Le lecteur users/index.html ne charge pas b5-legacy-frame.js. Ne pas simplement retirer disabled ou élargir guardedFetch ; vérifier la doctrine de retrait des anciens postes, l'autorité et le chargement CSP/iframe ; réutiliser les writers canoniques.
Cible : identité cliquable vers fiche, profil/affectations/capacités, invitation selon rôle autorisé, réinitialisation via contrat existant, suppression uniquement lorsque autorisée et protégée (confirmation explicite, refus auto-suppression / dépendances selon contrat réel). Actions sensibles dans la fiche. Filtres profil/marché/activation, séparation comptes centraux / équipes locales, pagination serveur à qualifier. Aucun effacement arbitraire des comptes de test.
Recette locale isolée obligatoire : chaque geste positif sur identité de test, relecture API/SQL indépendante, refus négatifs (rôle non habilité, hors marché, affectation/changement de rôle non autorisé), aucune mutation production ni notification sortante. Statut F07 : diagnostic confirmé, implémentation métier à réaliser ; pas de certification sur la seule lecture.


## Tranche logistique — Douane et Transitaire
Implémentation partielle : contexte de dossier et manifeste compact communs, compteurs de scan et cartes KOMBOX adaptatifs ; une fois un dossier international relu, les trois gestes transport utilisent sa référence exacte, sans sélecteurs répétés, et la sélection du dossier reste en haut. Le colis indépendant conserve sa sélection. Aucun changement de payload, writer ou autorité serveur ; disponibilité de liste toujours fail-closed. Test unitaire de la référence et des sélecteurs ajouté. Restent le parcours d'étapes complet, sticky vérifié en Chromium, actions prioritaires, liens vers objets associés, preuve réelle sur profils et données de recette. Ne pas déclarer cette tranche certifiée.

## F07 — première tranche native
La fiche utilisateur et le point d'entrée d'invitation sont raccordés dans le boot B5, sans modification de la référence gelée et sans chargeur de cadre historique. Identité UUID issue du registre autorisé, relecture exacte du dossier, invitation market_operator, affectation/retrait et renvoi réutilisent centralWrite, le journal et les preuves existantes. Test Chromium avec fixtures ajouté pour l'affectation. Profil (mutation), réinitialisation et suppression restent non raccordés : leur contrat de preuve et récupération doit être traité explicitement. Tests non encore exécutés ici, aucune certification réelle.

## F07 — changement de profil préparé
Le changement de rôle est raccordé au formulaire natif avec confirmation explicite, choix de marchés obligatoire pour la promotion en responsable marché, refus de modification de son propre profil. Le protocole user-v43 porte désormais le rôle cible exact uniquement pour cette opération ; la preuve transactionnelle, la relecture des affectations et la clôture anti-rejeu sont étendues sans changer l'autorité serveur ni les gestes historiques. Tests de preuve, divergence, récupération et clôture ajoutés. Réinitialisation et suppression/anonymisation restent à traiter séparément : pas de secret dans le journal, pas de réémission aveugle, preuve durable requise. Non certifié avant résultats.

## F07 — sécurité du compte
Réinitialisation préparée des comptes activés (pas sur soi-même), politique mot de passe, relecture du fait durable, révocation des anciennes sessions via credentials_changed_at et des liens via le store canonique. Aucun secret dans la preuve locale ou serveur. Suppression V44 = anonymisation irréversible d'un compte non-admin, avec retrait des affectations, coordonnées neutralisées, révocation des liens, preuve transactionnelle ; garde d'authentification sur l'identité anonymisée. Le parcours V44 ne propose pas de suppression physique, afin de conserver l'historique ; le chemin historique de hard delete n'est pas certifié. Tests de récupération, preuve et formulaire ajoutés, pas de certification avant résultats de CI et recette réelle.

## Tranche visuelle — certifications, stock, catalogue
Regroupement par prestataire avec compteurs dérivés des lignes projetées, détails preuve/décision runtime distincts. Stock disponible : identité ouvrant le dossier existant, miniature HTTPS issue de la donnée produit, marché et quantité physique séparés de l'exposition commerciale. Invendus : identité ouvrant le dossier existant, sans inventer de média. Catalogue global : déplacement du point d'entrée de lecture vers l'identité, miniature issue du registre autorisé, retour au scroll précédent et correction sticky du lecteur compact. Références gelées préservées, provenance runtime recalculée. La CI antérieure a signalé un sélecteur Niveau et trois tests de suppression historique : correction du nom accessible et du mock du store de révocation, assertions métier maintenues. Recette réelle et verdict sur le nouveau SHA requis.

## Catalogue pays — priorité opérationnelle
Le registre pays ne doit plus présenter une maquette inerte : identité produit dépliable, données de classement, disponibilité, exposition et gestes autorisés dans la fiche. Registres Assortiment, Marchés & prix, Produits entrants (pagination serveur), À revoir (needs_review), Masqués (décision DISABLED explicite seulement). Absence de décision ≠ masquage décidé ; masquage ≠ suspension. Les suspensions et la surveillance fournisseur restent non projetées dans ce poste. Prix proposé distinct du prix actif ; action visible depuis l'onglet prix et chargement direct, à la demande, du composant canonique de prix et de ses gardes, sans iframe historique. Aucune nouvelle autorité, aucun writer dupliqué. Source CSS et provenance synchronisées, scénario fixture pour exposition/relecture et ouverture du prix ajouté. Recette réelle et validation ergonomique par capture encore nécessaires. Catalogue global : mutations éditoriales et approbation restent à raccorder. Les dix tables non classées du contrôle de nettoyage restent un blocage distinct ; ne pas modifier leur politique sans qualification.

## Catalogue global — gestes natifs prioritaires
Accroche boutique, préparation FR du candidat inactif, contrôle canonique des prérequis puis approbation humaine explicite. La lecture admin ne vaut pas droit d'écriture : vérification du grant Catalogue effectif via la projection `write_authority=1`, les routes POST conservent leurs gardes. Relecture exacte de la fiche après chaque POST, aucun rejeu automatique ; si résultat ambigu, nouvelle lecture requise. Aucune activation pays ni prix. Tests fixtures et route ajoutés ; restent classement, médias et qualité/suspension, taxonomie et édition active complète. Non certifié avant résultats et recette réelle.

## Catalogue global — classement, couverture et qualité
Classement parmi les paires actives, contrôle du maintien de la catégorie douanière ; sélection de la couverture parmi les médias existants avec preuve visuelle prête, rang -1 relu ; remarque qualité, gel global et levée explicite, accusé exact et relecture des dates, raisons et commentaires. Pas d'effet direct sur les commandes engagées ni de writer marché. Tests fixtures ajoutés, CI non encore vérifiée. Restent administration du référentiel taxonomique, ajout/revue des médias, édition active et projection de la suspension dans le catalogue pays ; aucune assimilation du masquage au gel.
