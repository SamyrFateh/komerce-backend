# Komerce — localisation catalogue, devises et interface (préparation hors M01)

Statut : proposition à instruire sur branche dédiée, aucune fusion ni mise en staging pendant M01. Base de l'audit : 2bdcee137a1010d60f687a2118efc906ed21e8ac. Ce document ne certifie pas une implémentation.

## Chantier A — publication du catalogue par marché et devises

### Constat
- services/market-lifecycle-service.js : provisioning avec currency, minor_unit, business_timezone, storefront_texts, sans politique linguistique catalogue identifiée.
- services/fx-authority.js : autorité unique, pivot EUR, parités KMF/XAF, USD et pegs DJF/AED, cotation flottante CNY ; listes de devises et chemins codés en dur.
- currency_parities, fx_pegs, fx_rate_observations, fx_public_reference_quotes : réutiliser les autorités existantes, ne pas créer une seconde vérité FX.
- docs/doctrine/DOCTRINE_CATALOGUE.md §4, services/catalog-fr-quality.js, services/product-publication-guard.js, services/catalog-certification.js, services/refinery-fr-recheck.js : contrats explicitement FR. services/catalog-public-view.js inclut aussi des preuves visuelles FR.
- products conserve name_source, description_source, source_locale et contenu éditorial. Le connecteur AliExpress spécifie SOURCE_LOCALE=en ; ne pas supposer que toutes les sources sont anglaises.
- product_market_exposure sépare déjà approbation globale et mise en vente locale.

### Cible et frontière
1. Market définit les langues commerciales autorisées, une langue principale, les langues secondaires, le mode single / bilingual / selectable, l'ordre d'affichage et la politique de repli explicite. Modifiable après création ; FR conserve le comportement historique.
2. La Raffinerie reçoit la demande des langues cibles (via les marchés préparés/actifs et les produits concernés), mutualisée par produit × langue, hors requête client. Elle prépare et certifie le contenu ; ne décide ni prix ni exposition. Un texte fournisseur anglais peut être repris en anglais s'il satisfait les mêmes contrôles (exactitude, qualité, sécurité, cohérence variantes/médias) ; aucune retraduction obligatoire. Ne pas altérer la provenance ni traduire depuis une traduction lorsque la source est disponible.
3. Catalog détient les variantes éditoriales par produit × locale, avec révision, empreinte de source, état draft/review/approved/stale, auteur/approbateur, version de glossaire et audit. Les catégories, attributs, valeurs de variantes et textes incrustés dans médias font partie de la couverture, sans changer les identifiants SKU. Traduction automatique facultative, pas d'appel LLM à la lecture ; permettre préparation humaine et hors ligne.
4. Publication/exposition locale sélectionne les révisions approuvées selon la politique de langue du marché ; pas de duplication produit, SKU, stock, prix ou décisions commerciales. Une nouvelle langue se prépare en amont ; activation atomique après contrôle de couverture. Une traduction manquante/obsolète bloque la nouvelle exposition linguistique requise, sans retirer silencieusement le FR existant. Réactivation/rollback sur une révision approuvée compatible ; pas de repli caché.
5. Exemples : CM FR + EN sous-titre léger ; KM FR + swahili ou shikomori sur demande ; ET amharique/anglais. Codes BCP 47 validés ; pas de pays ou liste fermée de langues dans le moteur.

### Devises
- Registre gouverné des devises ISO 4217 (code, minor unit, état, source et politique de conversion/version), avec configuration en base plutôt que liste JS. Ajouter ETB au registre ; ne pas inventer de taux ni le qualifier de fixe. Configurer le chemin flottant et la source officielle/licenciée réellement disponible, contrôlée et approuvée ; sans taux valide, pas d'activation monétaire. Ne pas présumer une cotation BCE.
- Distinguer pivot de consolidation EUR (inchangé), ancre/référence de conversion EUR ou USD et régime fixe/peg/flottant. Résoudre des jambes sourcées, datées et approuvées, sans matrice concurrente ni arbitrage implicite ; snapshots immuables à la commande, précision décimale et arrondi unique.
- Inventorier tous les consommateurs de MINOR_UNITS et les contraintes DB (y compris limites de paires des tables de taux) avant migration additive ; préserver les taux/snapshots historiques et le comportement KM/CM/CG/DJ/YT. Autorité market/finance et audit ; contrôles de fraîcheur, absence de taux, cohérence et permissions fail-closed.

## Chantier B — interface multilingue Komerce

Indépendant de la langue commerciale et de la devise. FR et EN complets pour les agents (notamment Hub/achats Dubaï), puis extension des dictionnaires. Préférence par utilisateur, sélection visible FR/EN, persistance inter-session, défaut FR historique ; la langue de l'agent ne change pas le marché, les droits ni les données. Boutique : langue d'interface client distincte de la politique d'affichage catalogue.

Audit préalable : vérifier les mécanismes de traduction déjà disponibles dans la maquette/pont V44 et chaque surface réelle ; recherche initiale i18n/dictionary sans résultat probant, ne pas conclure que le moteur est absent ou prêt avant inspection. Inventorier chaînes HTML/JS et modules encapsulés, menus, boutons, statuts, messages serveur, erreurs, formulaires, confirmations, accessibilité, formats dates/nombres et documents (langue document explicite). Si un moteur existe, le réutiliser. Sinon dictionnaires par clés stables, interpolation sûre, pluriels, format Intl, sans remplacement textuel global du DOM. Traduire les codes de statut, non leur valeur métier ; conserver endpoints, gestes, autorisations, identifiants et contrats d'automatisation. FR par défaut, EN activable, contrôle des clés manquantes, test des deux langues sur les mêmes gestes. Ne pas modifier la référence V44 gelée dans M01 ; évolution versionnée séparément après décision propriétaire.

## Lots et preuves avant intégration
- A0 inventaire précis des autorités, tables, contraintes et tests ; ADR de frontière et contrat de compatibilité.
- A1 registre FX + reprise des taux actuels + ETB désactivé tant que source/taux non approuvés ; tests fixe/peg/flottant, sans taux, stale, arrondi et snapshots.
- A2 contrat de localisation Market et préparation Raffinerie + révisions Catalog (migration additive, FR historique), réutilisation source EN vérifiée.
- A3 publication FR/EN, bilingue simultané et sélecteur, activation tardive, couverture incomplète, changement de source, rollback, isolation marché ; aucune duplication de produit/SKU/stock/prix.
- B1 inventaire i18n réel, moteur/dictionnaires FR/EN, préférence agent ; B2 couverture des surfaces et preuve Chromium desktop sur mêmes actions FR/EN, clés manquantes et accessibilité.
- Tests ciblés puis CI officielle ; migrations non destructives, pas de DB from scratch, pas de déploiement ni fusion avant GO propriétaire après M01. Aucun changement sur main par cette proposition.
