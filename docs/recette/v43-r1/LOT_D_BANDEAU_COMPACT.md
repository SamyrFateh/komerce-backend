# Lot D · Bandeau compact du backoffice V43 R1

Candidat de l’issue [#5411](https://github.com/SamyrFateh/komerce-backend/issues/5411), préparé sur la convergence [`05e2472`](https://github.com/SamyrFateh/komerce-backend/commit/05e2472c2f11ef825dc5394a790903097362fb31). Le [mock approuvé et ses règles](https://github.com/SamyrFateh/komerce-backend/tree/99c816deb3b0dfafdfb85a00ea40d0589c595c09/docs/recette/v43-r1/ergonomie) sont la référence ergonomique. La référence métier gelée conserve son empreinte.

| Domaine | Destinations canoniques équipées |
| --- | --- |
| Pilotage | Pilotage, Commerce |
| Opérations | Alertes & exceptions, Supervision, Hub, Expéditions & douane, Comptoir Relais |
| Offre | Catalogue, Sourcing, Stock local & invendus |
| Dossiers | Commandes, Clients, Documents & notifications |
| Gestion | Prix & économie, Finance & comptabilité, Marchés & responsables |
| Administration | Documentation, Paramètres, Prestataires, Utilisateurs & équipes |

Le générateur V43 charge une fois le même composant et ses tokens dans le shell et dans chacune des 20 destinations. Le composant reprend l’en-tête du module et rapproche les onglets adjacents du titre. Le Hub réutilise ses en-têtes de Kanban, de dossier et d’atelier. L’entrée autonome du Transitaire garde ses liens profonds et son titre réel. Le composant peut placer le retour du shell seul sur un écran de refus ou d’erreur sans titre.

Les sélecteurs natifs conservent leurs options, leurs valeurs et leurs gestionnaires. Le composant s’appuie sur les codes marché déjà projetés pour afficher les SVG locaux. Les filtres reliés au shell sont projetés dans le hero lorsque le module en dépend. Lorsqu’un module a sa propre lecture de marché, son sélecteur conserve ce périmètre et le périmètre global est identifié séparément. La période des flux est proposée dans Pilotage et Commerce. ECO conserve sa propre période. Le shell vérifie l’origine et la fenêtre active avant d’accepter un retour ou un changement de contexte.

## Mesures pilotes

Mesures CSS depuis le haut du viewport parent, décalage d’iframe compris. Les scénarios réutilisent les fixtures des lecteurs d’Alertes et de Supervision.

| Viewport CSS | Alertes avant → après | Supervision avant → après |
| --- | ---: | ---: |
| 1440 × 900 | 276 → 168 px | 276 → 168 px |
| 1920 × 1080 | 276 → 168 px | 276 → 168 px |
| 1280 × 800 | 276 → 168 px | 276 → 168 px |
| 1280 × 720 | 168 px après | 168 px après |
| 1024 × 576, largeur effective à 125 % sur 1280 × 720 | ≈ 232 px après | 208 px après |

Au plus petit viewport, la navigation principale passe sur une ligne dédiée. Les onglets d’Alertes prennent une ligne supplémentaire. Le test vérifie l’absence de débordement horizontal du document parent et des deux iframes pilotes. Les comparaisons avant/après se reproduisent avec `V43_COMPACT_BASELINE` (répertoire des assets V43 de `05e2472`) et `V43_COMPACT_CAPTURES=1` dans `tests/e2e/v43-shell.spec.js`.

La validation locale couvre le logo, les drapeaux et le clavier, les accès refusés, la continuité marché/période au retour, le montage des 20 destinations et les contrôles V43 ciblés. Les captures des familles complètent les mesures pilotes. Le passage à 125 % a été contrôlé par largeur CSS effective sous Chromium Linux. Le rendu Chromium Windows et une mesure chiffrée pour chaque variante d’écran restent à confirmer.

Le delta ne change ni les routes, ni les lecteurs/writers, ni les habilitations, ni le moteur ECO, ni les migrations, ni la bascule `/admin`. La recette métier des lots A–C reste distincte. La revue indépendante précède le report et la CI officielle sur #5403.
