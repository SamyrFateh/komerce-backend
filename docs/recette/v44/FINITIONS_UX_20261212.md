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
