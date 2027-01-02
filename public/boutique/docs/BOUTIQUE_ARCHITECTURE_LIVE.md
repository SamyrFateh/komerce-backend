# Komerce Boutique — Architecture LIVE

> **Document généré automatiquement.** Ne pas éditer à la main.
> Régénération : `npm run boutique:arch`.
>
> Source canonique des bundles : `scripts/css-bundles.js`.
> Le pendant normatif est `BOUTIQUE_ARCHITECTURE.md`.

---

## 1. Inventaire CSS

50 fichier(s) source sur disque, 0 orphelin(s), 0 source(s) bundle manquante(s).

| Fichier | Lignes | Bundle(s) |
|---|---:|---|
| `boutique-desktop.css` | 1328 | desktop.css |
| `cart.css` | 2486 | components.css |
| `categories.css` | 989 | components.css |
| `category-cutout-navigation.css` | 406 | components.css |
| `category-cutout-navigation-desktop.css` | 583 | desktop.css |
| `checkout-desktop-v2.css` | 83 | checkout-desktop-v2.css |
| `checkout-vertical-rail.css` | 1790 | components.css |
| `critical-home.css` | 1553 | critical-home.css |
| `discovery-desktop-v2.css` | 165 | discovery-desktop-v2.css |
| `discovery-rail.css` | 280 | components.css |
| `hero.css` | 908 | base.css |
| `hero-cart-proxy.css` | 22 | components.css |
| `hero-ultra-mobile.css` | 122 | base.css |
| `identity.css` | 346 | components.css |
| `interactions.css` | 445 | components.css |
| `komerce.css` | 396 | components.css |
| `layout.css` | 1281 | base.css |
| `mobile-cart-convergence.css` | 109 | components.css |
| `mobile-catalog-convergence.css` | 81 | components.css |
| `mobile-money.css` | 97 | components.css |
| `mobile-shell-convergence.css` | 289 | base.css |
| `modal-cart-sku-guard.css` | 20 | components.css |
| `modal-desktop-density.css` | 51 | components.css |
| `modal-enriched-content.css` | 225 | components.css |
| `modal-media.css` | 500 | components.css |
| `modal-mobile-canonical.css` | 925 | components.css |
| `modal-mobile-suggestion-actions.css` | 68 | components.css |
| `modal-product.css` | 1529 | components.css |
| `modal-product-lot4-hybrid.css` | 656 | components.css |
| `modal-product-polish.css` | 434 | components.css |
| `modal-shell.css` | 1608 | components.css |
| `modal-suggestion-card-polish.css` | 26 | components.css |
| `modal-suggestion-filter.css` | 22 | components.css |
| `notifications.css` | 51 | components.css |
| `on-demand.css` | 80 | components.css |
| `paypal.css` | 102 | components.css |
| `pdp-kit.css` | 46 | components.css |
| `product-image-loading.css` | 102 | components.css |
| `products.css` | 1104 | components.css |
| `reset.css` | 104 | base.css |
| `responsive-desktop-matrix.css` | 80 | desktop.css |
| `service-detail.css` | 392 | service-detail.css |
| `shared-list-library-remove.css` | 42 | components.css |
| `shared-list-lists-tab.css` | 278 | components.css |
| `shared-list-side-cart.css` | 935 | components.css |
| `shared-list-side-cart-responsive.css` | 91 | components.css |
| `side-cart-desktop-polish.css` | 323 | desktop.css |
| `simple-facts.css` | 64 | components.css |
| `tokens.css` | 607 | base.css |
| `wallet.css` | 191 | components.css |

## 2. Ordre de chargement CSS (index.html)

Cascade réelle des bundles livrés :

```
 1. /boutique/css/dist/base.css?v=310
 2. /boutique/css/dist/critical-home.css?v=21
 3. /boutique/css/dist/components.css?v=779
 4. /boutique/css/dist/components.css?v=779
 5. /boutique/css/dist/desktop.css?v=172
```

## 3. Cartographie des sélecteurs critiques

| Sélecteur | Owners trouvés (base / desktop) |
|---|---|
| `.k-chip` ⚠️ | `categories.css` (45/21)<br>`interactions.css` (1/0) |
| `.k-cats-shell` ⚠️ | `boutique-desktop.css` (0/1)<br>`categories.css` (4/4) |
| `.k-hero-cats-sticky` ⚠️ | `categories.css` (0/2)<br>`hero.css` (8/1) |
| `#k-subcats-wrap` ⚠️ | `boutique-desktop.css` (12/30)<br>`categories.css` (7/0)<br>`responsive-desktop-matrix.css` (0/2) |
| `.k-subchip` ⚠️ | `boutique-desktop.css` (19/12)<br>`categories.css` (6/0) |
| `.k-grid` ⚠️ | `cart.css` (2/0)<br>`layout.css` (0/1)<br>`products.css` (11/6)<br>`responsive-desktop-matrix.css` (0/2) |
| `.k-sec-grid` ⚠️ | `categories.css` (1/0)<br>`products.css` (4/3)<br>`responsive-desktop-matrix.css` (0/2) |
| `.k-card` ⚠️ | `boutique-desktop.css` (0/1)<br>`categories.css` (9/0)<br>`products.css` (9/16) |
| `.k-card-add` ⚠️ | `cart.css` (0/2)<br>`products.css` (15/3) |
| `.k-card-fav` ⚠️ | `cart.css` (0/1)<br>`products.css` (6/3) |
| `.k-side-cart` ⚠️ | `boutique-desktop.css` (0/6)<br>`layout.css` (2/0)<br>`responsive-desktop-matrix.css` (0/2) |
| `#k-desktop-catalog-wrap` | `layout.css` (1/6) |
| `.k-header` ⚠️ | `layout.css` (9/7)<br>`mobile-shell-convergence.css` (27/0) |
| `.k-hero-media` ⚠️ | `hero.css` (2/7)<br>`hero-ultra-mobile.css` (8/0)<br>`mobile-catalog-convergence.css` (1/0) |
| `.k-modal` ⚠️ | `modal-product.css` (0/1)<br>`modal-shell.css` (9/3) |

> ⚠️ = plusieurs fichiers touchent le sélecteur ; confronter au contrat d’ownership avant modification.

## 4. Tokens cassés (`var(--x)nnn`)

Aucun. ✅

## 5. Hex hardcodés hors tokens.css

15 occurrence(s) au total.

| Fichier | Nombre |
|---|---:|
| `paypal.css` | 14 |
| `layout.css` | 1 |

## 6. `!important` par fichier

3 déclaration(s) au total.

| Fichier | Nombre |
|---|---:|
| `boutique-desktop.css` | 3 |

## 7. Variables CSS posées par JS

| Variable | Owner(s) JS trouvé(s) |
|---|---|
| `--pager-top` | `js/b-pager.js` (×1) |
| `--pager-h` | `js/b-pager.js` (×1)<br>`js/b-subcat.js` (×1) ⚠️ multi-owner |
| `--pager-w` | `js/b-pager.js` (×1) |
| `--bnav-h` | `js/b-pager.js` (×1) |
| `--modal-scroll-y` | `js/b-modal-core.js` (×1) |

## 8. Score architecture

- **CSS orphelins** : 0 (cible : 0)
- **Sources bundle manquantes** : 0 (cible : 0)
- **Tokens cassés** : 0 (cible : 0)
- **Hex hardcodés** : 15 (cible : 0 ou exceptions documentées)
- **`!important`** : 3 (cible : 0 ou exceptions indispensables)
- **Sélecteurs multi-owner observés** : 14 (à classifier par ownership)

## 9. Dette structurelle exécutable

- **Conflits de cascade suivis** : 0 (cible : 0)
- **Overrides de spécificité suivis** : 0 (cible : 0)
- **Dette `!important` ouverte** : 0 (cible : 0)
- **`!important` physiques** : 3 (guards revus inclus)
- **Guards `!important` revus** : 1 registre(s)

> Les compteurs cascade/spécificité/!important ouvert proviennent des baselines exécutables, pas d’un recompte documentaire.

---

*Généré par `scripts/gen-boutique-arch-live.js` depuis les sources réelles.*
