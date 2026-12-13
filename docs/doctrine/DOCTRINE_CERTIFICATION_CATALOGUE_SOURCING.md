# Doctrine — Certification canonique Catalogue & Sourcing

## 1. Objet

La certification Komerce ne valide pas qu'un fournisseur a renvoyé une ligne ni qu'un produit existe en base. Elle valide qu'une entrée a traversé les frontières canoniques applicables, que les invariants métier sont satisfaits et que l'issue reste explicable.

Les fournisseurs et les tailles de campagnes ne définissent jamais la certification. CJ, AliExpress, CSV, JSON, saisie manuelle ou une future source utilisent les mêmes contrats après adaptation à la frontière.

Les campagnes 700 et 712 sont des corpus E2E de preuve et de non-régression. Elles ne sont pas la définition du système.

## 2. Principe de comptabilité totale

Toute campagne de certification possède un nombre d'entrées connu.

La comptabilité canonique est :

```text
INPUT_TOTAL
=
CERTIFIED
+ QUARANTINED
+ REJECTED
+ DUPLICATES
+ ARCHIVED
+ OTHER_TERMINAL
```

Deux quantités sont obligatoires :

```text
UNACCOUNTED = max(0, INPUT_TOTAL - TERMINAL_TOTAL)
OVERFLOW    = max(0, TERMINAL_TOTAL - INPUT_TOTAL)
```

Une certification batch n'est équilibrée que si :

```text
UNACCOUNTED = 0
OVERFLOW    = 0
```

Une entrée non certifiée, non rejetée, non quarantinée et non classée dans un autre état terminal explicite reste **UNACCOUNTED**. Elle ne peut jamais disparaître silencieusement d'un rapport.

Un double comptage produit **OVERFLOW** et invalide également le batch.

## 3. Certification Catalogue

Le contrat canonique est versionné par `services/catalog-certification.js`.

Un candidat catalogue certifié satisfait simultanément les invariants suivants.
Exception explicite : un contrat V2 `source_kind=central_hub_manual`, provenant
du fournisseur système `central_hub`, porte l'identité d'approvisionnement
interne sans prétendre identifier le vendeur réel ; pour ce cas seulement,
l'identité vendeur et le SKU fournisseur sont différés jusqu'à la confirmation
d'achat. Le média canonique actif, les autres contrôles ci-dessous et le statut
inactif restent obligatoires :

- identité fournisseur présente ;
- contrat source normalisé V2 présent ;
- décision Sourcing acceptée lorsqu'elle est requise ;
- titre et description présents ;
- préparation éditoriale française prête ;
- catégorie économique/douanière présente ;
- catégorie boutique canonique présente ;
- sous-catégorie boutique canonique présente ;
- couple catégorie/sous-catégorie actif dans la taxonomie ;
- au moins un média catalogue actif ;
- au moins un SKU fournisseur actif ;
- chaque SKU fournisseur actif possède une Supplier Order Identity complète ;
- le produit reste un candidat inactif avant première publication ;
- aucune exposition marché n'est active avant publication globale ;
- `product-publication-guard` retourne PASS.

Chaque échec produit une raison structurée. Aucun fallback de type `Other` ni catégorie racine seule ne peut transformer un produit incomplet en produit certifié. L'exception central_hub_manual est un contrat source distinct et strict, jamais une identité fournisseur implicite.

### 3.1 Remise Sourcing → Catalogue ≠ publication

La remise d'un produit certifié par le Sourcing au Catalogue est **automatique**. Elle matérialise un brouillon canonique, elle ne publie pas le produit.

Le brouillon issu de cette remise est obligatoirement :

- `lifecycle_status = 'candidate'` ;
- `is_active = false` ;
- `is_available = false` ;
- sans exposition marché ;
- autorisé à conserver `price_kmf = NULL`.

Aucun prix fictif, prix de test, prix recommandé ou prix économique de référence n'est copié silencieusement pour permettre cette remise.

`imported_to_catalog` signifie donc **« brouillon Catalogue matérialisé et relié »**, jamais « publié », « visible », « vendable » ou « prix décidé ».

Le prix de vente devient obligatoire uniquement lorsqu'une action de publication / activation / exposition cherche à rendre le produit visible ou vendable. À cette frontière, le moteur économique fournit ses contraintes et références, la décision de prix est prise par l'autorité compétente, puis `product-publication-guard` exige un `price_kmf > 0` ainsi que les autres invariants de publication.

Cette séparation interdit qu'une décision commerciale aval bloque artificiellement un passage Sourcing propre.

## 4. Certification Sourcing

Le miroir Sourcing est versionné par `services/sourcing-certification.js`.

Une observation Sourcing n'est pas certifiée parce qu'elle a été reçue. Elle doit atteindre une issue explicite et traçable.

La certification distingue le **cycle de vie persistant** du **résultat d'un batch de décision**.

États persistants terminaux ou explicitement décidés :

- `imported_to_catalog` ;
- `quarantined` ;
- `rejected` ;
- `archived` ;
- `watchlist` comme décision explicite mais réversible.

Après scan, les décisions sont interprétées de façon provider-independent :

- `TEST` / `PRIORITY` → `READY_FOR_REFINERY` : **SOURCING_CERTIFIED** ;
- `WATCH` / `AVOID` / `LOSS` → `DEFERRED` : issue explicite comptabilisée, mais non certifiée pour la Raffinerie ;
- `EXCLUDED` → rejet explicite.

Un état `normalized`, `scanned` ou `test_ready` sans décision reconnue reste **UNACCOUNTED** pour la certification du batch.

Le rail JSON s'arrête volontairement avant le scan : ses lignes `ready` sont comptabilisées comme `ready_for_scan` à l'étage d'ingestion, jamais comme `SOURCING_CERTIFIED`.

Pour `imported_to_catalog`, le lien vers un produit catalogue et le contrat source V2 sont obligatoires. Pour `READY_FOR_REFINERY`, le contrat source V2 est également obligatoire.

Une quarantaine doit conserver une raison explicite. Un rejet doit conserver sa raison. La provenance brute doit rester traçable.

Les rejets de pré-normalisation stockés dans `supplier_catalog_import_rejections` sont comptés comme rejet ou doublon selon leur `reason_code`.

## 5. Symétrie

```text
SOURCING
Komerce -> fournisseur -> observation -> issue explicite
                                  |
                                  v
                              Raffinerie
                                  |
                                  v
CATALOGUE
source -> normalisation -> produit canonique -> certification
```

Le Sourcing certifie qu'aucune entrée fournisseur ne se perd.

Le Catalogue certifie qu'aucun produit incomplet ne devient une référence prête.

Les deux côtés utilisent la même règle de comptabilité totale.

## 6. Certification positive et négative

Un rejet ou une quarantaine correctement expliqués sont des issues valides du système.

La certification ne signifie donc pas que 100 % des produits sont publiables. Elle signifie que 100 % des inputs ont une issue déterministe et auditable.

```text
VALID        -> CERTIFIED
AMBIGUOUS    -> QUARANTINED
INVALID      -> REJECTED
DUPLICATE    -> DUPLICATES
INEXPLIQUE   -> UNACCOUNTED -> FAIL
```

## 7. Versionnement

Chaque verdict expose une `certification_version`.

Une modification de la définition de la certification doit :

1. modifier explicitement la version ;
2. ajouter ou adapter les tests de mutation correspondants ;
3. conserver les anciennes preuves E2E comme historique ;
4. permettre d'identifier les datasets ou produits qui doivent être re-certifiés.

Le nombre de produits d'un dataset n'est jamais une version de certification.

## 8. Tests de mutation

Pour chaque invariant, au moins un test doit prouver le comportement négatif.

Exemples Catalogue :

- source V2 absente ;
- sous-catégorie absente ;
- taxonomie inactive ;
- média absent ;
- SKU absent ;
- Supplier Order Identity partielle ;
- contenu FR non prêt ;
- exposition marché prématurée ;
- publication guard en échec.

Exemples Sourcing :

- état non terminal ;
- provenance brute absente ;
- identité fournisseur absente ;
- produit catalogue non lié après `imported_to_catalog` ;
- quarantaine sans raison ;
- batch avec une entrée perdue ;
- batch avec double comptage.

La valeur d'un test de certification est de devenir rouge lorsque l'invariant est cassé.

## 9. Gates E2E

Les gates de campagne doivent consommer les contrats canoniques au lieu de recopier leur propre logique.

Un script `catalog-e2e-N-acceptance.js` peut fixer un corpus de preuve, mais il ne doit jamais redéfinir ce qu'est un produit certifié.

Le gate 712 consomme donc le contrat Catalogue partagé et ajoute uniquement les propriétés spécifiques de son corpus : composition des cohortes, identités attendues, absence de doublons et présence exacte des références certifiées.

## 10. Invariants canoniques

> **INV-CAT-CERT-01 — Aucun produit n'est certifié sans identité source, contrat canonique, taxonomie boutique catégorie+sous-catégorie active, contenu prêt et média. Une unité commandable avec Supplier Order Identity complète est obligatoire pour les sources vendeur ; le contrat V2 central_hub_manual reporte explicitement le vendeur et le SKU à la confirmation d'achat.**

> **INV-SRC-CERT-01 — Toute entrée Sourcing aboutit à une issue explicite et traçable ; aucune source ne possède son propre chemin de certification.**

> **INV-SRC-CAT-HANDOFF-01 — Tout candidat SOURCING_CERTIFIED est remis automatiquement au Catalogue comme brouillon inactif/non disponible ; aucun prix de vente n'est requis avant la publication.**

> **INV-CAT-PUBLICATION-PRICE-01 — Un brouillon peut avoir price_kmf=NULL ; toute activation/publication exige un prix strictement positif validé à la frontière de publication.**

> **INV-CERT-BATCH-01 — UNACCOUNTED=0 et OVERFLOW=0 sont des conditions bloquantes de certification batch.**

> **INV-CERT-VERSION-01 — La certification est versionnée ; un dataset et un fournisseur sont des preuves, jamais la définition du contrat.**


### Réutilisation locale des preuves visuelles automatisées de staging

La recette locale peut relire une preuve visuelle automatisée existante, sans
créer ni réécrire de revue. Cette exception de lecture acheteur (liste catalogue
et fiche détail) ne constitue ni une attestation humaine ni une certification
de publication, et ne modifie pas les règles d'écriture/validation Catalogue.

- Opt-in serveur explicite `KOMERCE_LOCAL_VISUAL_REPLAY=1`, désactivé par défaut.
- `NODE_ENV=test` et `KOMERCE_ENV=test`, crons et migrations/ensure de démarrage
  désactivés, aucune variable Railway active. URL front HTTP et URL PostgreSQL
  sur `127.0.0.1`, ports explicites, base dédiée `komerce_*_test`.
- PostgreSQL confirme lui-même son adresse, son port, le nom exact de la base
  attendue et le rattachement à un candidat importé `TEST`.
- La preuve conserve son auteur `automation:github-actions:<run>:<acteur>`
  et sa provenance staging. Identité source, URL, options, date et contrôle
  du texte/de la présentation FR restent obligatoires.
- Un candidat normal ou une cible non conforme ne bénéficie pas du rejeu.
  Les règles staging, production, prix, exposition, stock, blocages de vente
  et publication demeurent inchangées.

Le lanceur de recette reste responsable de l'isolation réseau, du contrôle de
l'empreinte PostgreSQL et de l'absence d'effets externes. Le flag ne doit
jamais être déployé vers une instance publique, même temporairement.
