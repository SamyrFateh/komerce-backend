# Dashboards 360 — Canonical (généré)

> ⚠️ Fichier **généré** par `scripts/gen-dashboards-360-canonical.js`. Ne pas éditer à la main.
> Régénéré le 2027-01-02T16:27:56.902Z.
> Contrepartie de `docs/DASHBOARDS_360.md` (Legacy 1). Les deux coexistent tant que le rollback `?legacy=1` existe (`bootstrap/html-routes.js`).
> Chaîne de preuve : `navigation-policy-v4.js` (item × rôle) → `hrefFor()` → `app.js::surfaceForPath()` → module (`global.Komerce*`) → `fetch()` → `docs/contract/openapi.json`.

## Synthèse

- Items de navigation déclarés : **11** → **29** entrées (item × rôle visible)
- Modules JS Canonical scannés : **96**
- Arêtes API tracées (`fetch()` vers `/api/`) : **406**
- 🔴 Surfaces de navigation sans module résolu : **0**
- 🔴 Destination de navigation dont l'URL ne résout vers aucune surface connue (retombe sur Pilotage par défaut) : **0**
- 🔴 Endpoints appelés mais absents du contrat OpenAPI (statiques) : **1**
- 🟠 Endpoints appelés absents du contrat (URL dynamique — à vérifier à la main) : **24**
- ⚪ Endpoints appelés mais non prouvés par un test (`UNKNOWN` dans le contrat) : **107**
- ❓ `fetch()` dont l'URL n'a pas pu être résolue statiquement : **47**
- 🟣 Modules Canonical avec une dépendance textuelle vers Legacy 1 : **0**
- 🟡 Modules avec un motif `market_id`/`marketId` construit côté navigateur (à vérifier — le serveur rejette déjà ceci sur Action Center, cf. `rejectBrowserAuthority`) : **0**
- Modules sans header `@komerce-arch` : **3**

## 1. Anomalies à traiter (aucune tolérance nouvelle ajoutée)

- 🔴 **Endpoint appelé, absent du contrat** : `POST /api/admin/workspaces/catalog/france (catalog-france.js)`

## 2. Signaux informatifs (non bloquants, jamais inventés)

- 🟠 Endpoint dynamique absent du contrat (à vérifier à la main) : `GET* /api/admin/entities/orders/{param}{param} (order-360.js)`, `GET* /api/admin/workspaces/accounting/market/{param}/journal/{param}${suffix ?  (finance-journal-workspace.js)`, `GET* /api/admin/workspaces/accounting/market/{param}{param}{param} (finance-accounting-workspace.js)`, `GET* /api/admin/workspaces/catalog/products/{param}/france (catalog-france.js)`, `GET* /api/admin/workspaces/operations/market/{param}{param} (operations-workspace.js)`, `GET* /api/admin/workspaces/pricing/market/{param}/strategy (pricing-workspace.js)`, `GET* /api/admin/workspaces/pricing/market/{param}{param} (pricing-workspace.js)`, `GET* /api/admin/workspaces/shipping-customs/market/{param}{param} (shipping-customs-workspace.js)`, `GET* /api/admin/workspaces/sourcing{param} (sourcing-workspace.js)`, `GET* /api/hub/board{param} (hub-workstation.js)`, `GET* /api/market-delegation/markets/{param}/network/providers{param} (market-network.js)`, `GET* /api/market-delegation/markets/{param}/network/relais{param} (market-network.js)`, `GET* /api/market-delegation/markets/{param}/{param}{param} (market-readonly-views.js)`, `POST /api/admin/workspaces/accounting/market/{param}{param}{param} (finance-accounting-workspace.js)`, `POST /api/admin/workspaces/operations/market/{param}{param} (operations-workspace.js)`, `POST /api/admin/workspaces/shipping-customs/market/{param}/international{param} (international-journey-panel.js)`, `POST /api/admin/workspaces/shipping-customs/market/{param}{param} (shipping-customs-workspace.js)`, `POST /api/admin/workspaces/sourcing/candidates/{param} (sourcing-workspace.js)`, `POST /api/market-delegation/markets/{param}/network/relais/{param}/{param} (market-network.js)`, `POST /api/markets/{param}/local-stock (pricing-economic-cockpit.js)`, `POST /api/markets/{param}/local-stock/products (pricing-economic-cockpit.js)`, `POST /api/orders/{param} (order-360.js)`, `POST /api/pickup/client-session{param} (relay-pickup-session.js)`, `PUT /api/market-delegation/markets/{param}/local-offer/{param}/{param} (market-local-offer.js)`
- ⚪ Contrats non prouvés réellement appelés : `DELETE /api/market-delegation/markets/{marketCode}/team/invitations/{invitationId}`, `DELETE /api/market-delegation/markets/{marketCode}/team/{membershipId}`, `GET /api/admin/costing/local-stock/receipt-lots`, `GET /api/admin/market-settlements/markets/{marketCode}/hub-invoices`, `GET /api/admin/workspaces/catalog/products/{productRef}/quality`, `GET /api/admin/workspaces/pricing/market/{marketCode}/commercial-prices`, `GET /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activation-preview`, `GET /api/admin/workspaces/sourcing/candidates/{candidateRef}/boutique-category-options`, `GET /api/admin/workspaces/sourcing/candidates/{candidateRef}/category-options`, `GET /api/admin/workspaces/sourcing/client-requests/{ref}/supplier`, `GET /api/hub-dash/orders/{id}`, `GET /api/hub/administration`, `GET /api/hub/board`, `GET /api/hub/director-todo`, `GET /api/hub/dossier`, `GET /api/market-delegation/catalog/authorized-markets`, `GET /api/market-delegation/central/team-matrix`, `GET /api/market-delegation/markets/{marketCode}/cash-control-policy`, `GET /api/market-delegation/markets/{marketCode}/catalog/exposure`, `GET /api/market-delegation/markets/{marketCode}/client-cases/disputes`, `GET /api/market-delegation/markets/{marketCode}/local-offer/physical-offers`, `GET /api/market-delegation/markets/{marketCode}/local-offer/services`, `GET /api/market-delegation/markets/{marketCode}/network/providers`, `GET /api/market-delegation/markets/{marketCode}/network/relais`, `GET /api/market-delegation/markets/{marketCode}/network/relais-agents`, `GET /api/market-delegation/markets/{marketCode}/settlements`, `GET /api/market-delegation/markets/{marketCode}/team`, `GET /api/markets/{code}/client-request-suppliers`, `GET /api/markets/{marketCode}/local-stock`, `GET /api/markets/{marketCode}/local-stock/products`, `GET /api/orders/{ref}`, `GET /api/purchasing`, `GET /api/purchasing/open-lines`, `GET /api/purchasing/po/{po_id}`, `GET /api/purchasing/po/{po_id}/anomalies`, `GET /api/purchasing/supplier-payments/finance-queue`, `GET /api/purchasing/supplier-payments/{payment_id}/finance-settlements/{settlement_id}`, `GET /api/purchasing/suppliers`, `GET /api/relay/returns`, `GET /api/relay/returns/eligible`, `GET /api/scans/hub/receivable`, `GET /api/unsold`, `GET /api/unsold/stats/summary`, `GET /api/unsold/{id}`, `GET /api/unsold/{id}/whatsapp`, `POST /api/admin/catalog/approval-queue/{id}/media/{mediaId}/visual-fr-review`, `POST /api/admin/costing/local-stock/receipt-lots/close`, `POST /api/admin/costing/local-stock/receipt-lots/link`, `POST /api/admin/finance-config/fx-observations`, `POST /api/admin/finance-config/fx-observations/{id}/approve`, `POST /api/admin/market-settlements/markets/{marketCode}/hub-invoices/{invoiceId}/payment`, `POST /api/admin/workspaces/catalog/approval/{productRef}/prepare-hub-default-sku`, `POST /api/admin/workspaces/catalog/products/{productRef}/classify`, `POST /api/admin/workspaces/catalog/products/{productRef}/media`, `POST /api/admin/workspaces/catalog/products/{productRef}/quality/{action}`, `POST /api/admin/workspaces/catalog/products/{productRef}/recover-source-media`, `POST /api/admin/workspaces/catalog/refinery/{productRef}/prepare-fr`, `POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price`, `POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activate`, `POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/reset`, `POST /api/admin/workspaces/sourcing/candidates/{candidateRef}/confirm-boutique-category`, `POST /api/admin/workspaces/sourcing/candidates/{candidateRef}/resolve-category`, `POST /api/auth/register`, `POST /api/hub-dash/orders/{id}/comment`, `POST /api/hub/physical-codes/confirm`, `POST /api/market-delegation/markets/{marketCode}/local-offer/physical-offers`, `POST /api/market-delegation/markets/{marketCode}/network/providers`, `POST /api/market-delegation/markets/{marketCode}/network/providers/{providerId}/activate`, `POST /api/market-delegation/markets/{marketCode}/network/providers/{providerId}/suspend`, `POST /api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/agents`, `POST /api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/agents/invite`, `POST /api/market-delegation/markets/{marketCode}/settlements/{settlementId}/receive`, `POST /api/market-delegation/markets/{marketCode}/settlements/{settlementId}/request`, `POST /api/market-delegation/markets/{marketCode}/team/invitations`, `POST /api/market-delegation/team/invitations/{token}/accept`, `POST /api/markets/{marketCode}/local-stock/receipts`, `POST /api/orders/{id}/cancel`, `POST /api/orders/{id}/close-g6-hub-recipe`, `POST /api/purchasing/lines`, `POST /api/purchasing/lines/{id}/cancel`, `POST /api/purchasing/lines/{id}/change-supplier`, `POST /api/purchasing/lines/{id}/settle`, `POST /api/purchasing/po/prepare`, `POST /api/purchasing/po/{po_id}/anomalies/{incident_id}/resolve`, `POST /api/purchasing/po/{po_id}/attach`, `POST /api/purchasing/po/{po_id}/cancel-g6-recipe`, `POST /api/purchasing/po/{po_id}/confirm`, `POST /api/purchasing/po/{po_id}/detach`, `POST /api/purchasing/po/{po_id}/discard`, `POST /api/purchasing/po/{po_id}/submit`, `POST /api/purchasing/po/{po_id}/variance-decision`, `POST /api/purchasing/supplier-payments/{payment_id}/finance-settlements`, `POST /api/purchasing/suppliers`, `POST /api/purchasing/suppliers/{id}/map`, `POST /api/relay/orders/{id}/incident`, `POST /api/relay/returns`, `POST /api/relay/returns/intake`, `POST /api/relay/returns/remarks`, `POST /api/unsold/scan`, `POST /api/unsold/{id}/resolve`, `PUT /api/market-delegation/markets/{marketCode}/cash-control-policy`, `PUT /api/market-delegation/markets/{marketCode}/catalog/exposure/{productId}`, `PUT /api/market-delegation/markets/{marketCode}/client-cases/disputes/{disputeId}`, `PUT /api/market-delegation/markets/{marketCode}/team/{membershipId}/capabilities`, `PUT /api/markets/{code}/features/client-ordering`, `PUT /api/markets/{code}/features/client-proposals`, `PUT /api/markets/{marketCode}/local-stock/{productId}/exposure`
- ❓ `fetch()` non résolus statiquement : `...args (import-runtime.js)`, `a.href (hub-label-center.js)`, `base+(append&&oldest?'?before='+encodeURIComponent(oldest):'') (client-requests.js)`, `base.simulationEndpoint ? base.simulationEndpoint(endpoint,options) : endpoint (operations-decision.js)`, `chainDrillUrl(endpoint,phase,health,page,census.token,simulationScope) (operations-decision.js)`, `config.chargesEndpoint (pricing-structure-event-panel.js)`, `ctx.endpoint('relay/boxes/scan?code=' + encodeURIComponent(code)) (relay-spaces.js)`, `detailPath(ref) (client-requests.js)`, `detailPath(ref)+'/messages' (client-requests.js)`, `detailPath(ref)+'/proposal-preview' (client-requests.js)`, `detailPath(ref)+'?before='+encodeURIComponent(cursor) (client-requests.js)`, `detailPath(ref)+suffix (client-requests.js)`, `endpoint (client-360.js)`, `endpoint (orders.js)`, `endpoint(marketCode,'labels/index') (hub-label-center.js)`, `endpoint(workspace, options.requestedMarket) (pricing-workspace-simulation.js)`, `endpoint+'/cost-centers'+path (pricing-economic-cockpit.js)`, `endpoint+'/cost-centers?periodStart='+encodeURIComponent(periodStart) (pricing-economic-cockpit.js)`, `endpointFor(context.marketCode,
              'labels/resolve')+'?'+new URLSearchParams({code:raw}) (operations-workspace.js)`, `endpointFor(context.marketCode, 'international/' + encodeURIComponent(requestedRef)) (shipping-customs-workspace.js)`, `endpointFor(context.marketCode, 'relay/labels/resolve') + '?code=' + encodeURIComponent(code) (operations-workspace.js)`, `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw}) (operations-workspace.js)`, `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code}) (operations-workspace.js)`, `endpointFor(context.marketCode,'supply')+'?'+new URLSearchParams({fillable_offset:String(fillPage.offset+(d.fillable||[]).length),fillable_limit:String(fillPage.limit)}) (operations-workspace.js)`, `endpointFor(marketCode,'supply/receipt-checks')+'?purchase_order_id='+encodeURIComponent(poId) (operations-workspace.js)`, `href (operations-workspace.js)`, `key (finance-journal-workspace.js)`, `listEndpoint(context.loadEndpoint, context.domain, context.offset, context.scopeMode) (action-center.js)`, `panel.endpoint(context,encodeURIComponent(selectedShipment)) (operations-workspace.js)`, `path (action-center.js)`, `path (live-kit.js)`, `postUrl (finance-accounting-workspace.js)`, `proofUrl (finance-accounting-workspace.js)`, `requestUrl (pilotage.js)`, `simulationEndpoint(endpoint,options) (operations.js)`, `target (pricing-structure-event-panel.js)`, `url (catalog-workspace.js)`, `url (commerce-decision.js)`, `url (finance-accounting-workspace.js)`, `url (pricing-workspace.js)`, `url (purchasing-workspace.js)`, `url (relay-pickup-session.js)`, `url(key) (hub-workstation.js)`, `url+'/custody/actions' (finance-accounting-workspace.js)`, `workspace.endpointFor({ requestedMarket }) (pricing-atelier-views.js)`, `workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-journey' (pricing-economic-cockpit.js)`, `workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-validations' (pricing-economic-cockpit.js)`
- Modules sans header : `global-task-lease-ui.js`, `hub-context-actions.js`, `komerce-pays.js`

## 3. Matrice navigation × rôle × surface × module

| Rôle | Item nav | Destination | Surface résolue | Module(s) |
|---|---|---|---|---|
| admin | Comptabilité | `/admin/workspaces/accounting` | accounting-workspace | `finance-journal-workspace.js` |
| finance | Comptabilité | `/admin/workspaces/accounting` | accounting-workspace | `finance-journal-workspace.js` |
| market_operator | Comptabilité | `/admin/workspaces/accounting` | accounting-workspace | `finance-journal-workspace.js` |
| admin | Commerce | `/admin/commerce` | commerce | `commerce-decision.js`, `commerce.js` |
| market_operator | Commerce | `/admin/commerce` | commerce | `commerce-decision.js`, `commerce.js` |
| admin | Vue d’ensemble | `/admin/finance` | finance | `finance-decision.js`, `finance.js` |
| market_operator | Vue d’ensemble | `/admin/finance` | finance | `finance-decision.js`, `finance.js` |
| admin | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| agent_hub | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| agent_relais | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| finance | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| market_operator | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| sourcing | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| support | Hub · Tous les marchés | `/admin/hub` | hub-workstation | `hub-workstation.js` |
| admin | Sourcing live | `/admin/import-runtime` | import-runtime | `import-runtime.js` |
| sourcing | Sourcing live | `/admin/import-runtime` | import-runtime | `import-runtime.js` |
| admin | Vue d’ensemble | `/admin/operations` | operations | `operations-decision.js`, `operations.js` |
| market_operator | Vue d’ensemble | `/admin/operations` | operations | `operations-decision.js`, `operations.js` |
| admin | Commandes | `/admin/orders` | orders | `orders.js` |
| market_operator | Commandes | `/admin/orders` | orders | `orders.js` |
| admin | Achats fournisseurs | `/admin/workspaces/purchasing` | purchasing-workspace | `purchasing-workspace.js` |
| admin | Relais live | `/admin/relais-live` | relais-live | `operations-workspace-decision.js`, `operations-workspace.js` |
| agent_relais | Relais live | `/admin/relais-live` | relais-live | `operations-workspace-decision.js`, `operations-workspace.js` |
| market_operator | Relais live | `/admin/relais-live` | relais-live | `operations-workspace-decision.js`, `operations-workspace.js` |
| admin | Paramètres | `/admin/settings` | settings | `market-readonly-views.js` |
| admin | Expéditions & Douane | `/admin/workspaces/shipping-customs` | shipping-customs-workspace | `shipping-customs-workspace-decision.js`, `shipping-customs-workspace.js` |
| agent_hub | Expéditions & Douane | `/admin/workspaces/shipping-customs` | shipping-customs-workspace | `shipping-customs-workspace-decision.js`, `shipping-customs-workspace.js` |
| agent_transitaire | Expéditions & Douane | `/admin/workspaces/shipping-customs` | shipping-customs-workspace | `shipping-customs-workspace-decision.js`, `shipping-customs-workspace.js` |
| market_operator | Expéditions & Douane | `/admin/workspaces/shipping-customs` | shipping-customs-workspace | `shipping-customs-workspace-decision.js`, `shipping-customs-workspace.js` |

## 4. Chaîne module → fetch() → contrat

| Module | Méthode | URL appelée | Statut contrat |
|---|---|---|---|
| `action-center.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `action-center.js` | `POST` | `path` | ❓ url non résolue |
| `action-center.js` | `?` | `listEndpoint(context.loadEndpoint, context.domain, context.offset, context.scopeMode)` | ❓ url non résolue |
| `action-center.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `action-center.js` | `POST` | `path` | ❓ url non résolue |
| `action-center.js` | `?` | `listEndpoint(context.loadEndpoint, context.domain, context.offset, context.scopeMode)` | ❓ url non résolue |
| `app.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `app.js` | `GET` | `/api/auth/me` | 🟢 prouvé |
| `app.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `catalog-france.js` | `GET*` | `/api/admin/workspaces/catalog/products/${param}/france` | 🟠 absent (dynamique) |
| `catalog-france.js` | `POST` | `/api/admin/workspaces/catalog/france` | 🔴 absent du contrat |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${encodeURIComponent(row.product_ref)}/prepare-fr` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories/${encodeURIComponent(row.key)}/update` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories/${encodeURIComponent(row.key)}/subcategories` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?diagnose_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${encodeURIComponent(row.product_ref)}/prepare-fr` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/refinery/${encodeURIComponent(row.product_ref)}/prepare-fr` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `url` | ❓ url non résolue |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/classify` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/category-options` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/resolve-category` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/boutique-category-options` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/confirm-boutique-category` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/catalog/approval-queue/${param}/media/${param}/visual-fr-review` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/update` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?dossier_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${param}/prepare-hub-default-sku` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog/products/${param}/quality` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/quality/${param}` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/recover-source-media` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?dossier_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?diagnose_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${param}/approve` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?${params.toString()}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/media` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${encodeURIComponent(row.product_ref)}/prepare-fr` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories/${encodeURIComponent(row.key)}/update` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/categories/${encodeURIComponent(row.key)}/subcategories` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?diagnose_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${encodeURIComponent(row.product_ref)}/prepare-fr` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/refinery/${encodeURIComponent(row.product_ref)}/prepare-fr` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `url` | ❓ url non résolue |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/classify` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/category-options` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/resolve-category` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/boutique-category-options` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/confirm-boutique-category` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/catalog/approval-queue/${param}/media/${param}/visual-fr-review` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/update` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?dossier_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${param}/prepare-hub-default-sku` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog/products/${param}/quality` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/quality/${param}` | ⚪ non prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/products/${param}/recover-source-media` | ⚪ non prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?dossier_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?diagnose_product_ref=${param}` | 🟢 prouvé |
| `catalog-workspace.js` | `POST` | `/api/admin/workspaces/catalog/approval/${param}/approve` | 🟢 prouvé |
| `catalog-workspace.js` | `GET` | `/api/admin/workspaces/catalog?${params.toString()}` | 🟢 prouvé |
| `client-360.js` | `?` | `endpoint` | ❓ url non résolue |
| `client-360.js` | `?` | `endpoint` | ❓ url non résolue |
| `client-requests.js` | `?` | `base+(append&&oldest?'?before='+encodeURIComponent(oldest):'')` | ❓ url non résolue |
| `client-requests.js` | `?` | `detailPath(ref)+'?before='+encodeURIComponent(cursor)` | ❓ url non résolue |
| `client-requests.js` | `?` | `detailPath(ref)+suffix` | ❓ url non résolue |
| `client-requests.js` | `?` | `detailPath(ref)+suffix` | ❓ url non résolue |
| `client-requests.js` | `GET` | `/api/markets/${param}/client-request-suppliers` | ⚪ non prouvé |
| `client-requests.js` | `?` | `detailPath(ref)+'/proposal-preview'` | ❓ url non résolue |
| `client-requests.js` | `GET` | `/api/admin/workspaces/sourcing/client-requests/${param}/supplier` | ⚪ non prouvé |
| `client-requests.js` | `GET` | `/api/admin/workspaces/sourcing/client-requests/${param}/supplier` | ⚪ non prouvé |
| `client-requests.js` | `PUT` | `/api/markets/${param}/features/client-ordering` | ⚪ non prouvé |
| `client-requests.js` | `PUT` | `/api/markets/${param}/features/client-proposals` | ⚪ non prouvé |
| `client-requests.js` | `?` | `detailPath(ref)` | ❓ url non résolue |
| `client-requests.js` | `?` | `detailPath(ref)+'/messages'` | ❓ url non résolue |
| `commerce-decision.js` | `GET` | `url` | ❓ url non résolue |
| `demo-order-flow.js` | `PATCH` | `/api/orders/${selectedId}/status` | 🟢 prouvé |
| `demo-order-flow.js` | `GET` | `/api/admin/demo/orders/${orderId}/timeline` | 🟢 prouvé |
| `demo-order-flow.js` | `GET` | `/api/admin/orders?limit=30` | 🟢 prouvé |
| `demo-order-flow.js` | `PATCH` | `/api/orders/${selectedId}/status` | 🟢 prouvé |
| `demo-order-flow.js` | `GET` | `/api/admin/demo/orders/${orderId}/timeline` | 🟢 prouvé |
| `demo-order-flow.js` | `GET` | `/api/admin/orders?limit=30` | 🟢 prouvé |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `POST` | `postUrl` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `proofUrl` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `GET*` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `?` | `url+'/custody/actions'` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `url` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `url+'/custody/actions'` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `POST` | `postUrl` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `proofUrl` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `POST` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `GET*` | `/api/admin/workspaces/accounting/market/${param}${param}${param}` | 🟠 absent (dynamique) |
| `finance-accounting-workspace.js` | `?` | `url+'/custody/actions'` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `url` | ❓ url non résolue |
| `finance-accounting-workspace.js` | `?` | `url+'/custody/actions'` | ❓ url non résolue |
| `finance-journal-workspace.js` | `GET*` | `/api/admin/workspaces/accounting/market/${encodeURIComponent(code)}/journal/${view}${suffix ? ` | 🟠 absent (dynamique) |
| `finance-journal-workspace.js` | `POST` | `/api/purchasing/supplier-payments/${param}/finance-settlements` | ⚪ non prouvé |
| `finance-journal-workspace.js` | `GET` | `/api/purchasing/supplier-payments/${param}/finance-settlements/${param}` | ⚪ non prouvé |
| `finance-journal-workspace.js` | `POST` | `/api/purchasing/supplier-payments/${param}/finance-settlements` | ⚪ non prouvé |
| `finance-journal-workspace.js` | `?` | `key` | ❓ url non résolue |
| `finance-journal-workspace.js` | `GET` | `/api/auth/me` | 🟢 prouvé |
| `finance-journal-workspace.js` | `GET` | `/api/market-delegation/session/capabilities` | 🟢 prouvé |
| `finance-journal-workspace.js` | `GET` | `/api/purchasing/supplier-payments/finance-queue?limit=50&offset=${param}` | ⚪ non prouvé |
| `finance-journal-workspace.js` | `POST` | `/api/purchasing/supplier-payments/${param}/finance-settlements` | ⚪ non prouvé |
| `hub-context-actions.js` | `GET` | `/api/hub/dossier?market=${param}` | ⚪ non prouvé |
| `hub-context-actions.js` | `POST` | `/api/purchasing/po/${param}/variance-decision` | ⚪ non prouvé |
| `hub-label-center.js` | `GET` | `a.href` | ❓ url non résolue |
| `hub-label-center.js` | `?` | `endpoint(marketCode,'labels/index')` | ❓ url non résolue |
| `hub-workstation.js` | `POST` | `/api/hub-dash/orders/${param}/comment` | ⚪ non prouvé |
| `hub-workstation.js` | `POST` | `url(key)` | ❓ url non résolue |
| `hub-workstation.js` | `POST` | `/api/purchasing/po/${param}/anomalies/${param}/resolve` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub-dash/orders/${param}` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub/director-todo` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub/board?view=po` | ⚪ non prouvé |
| `hub-workstation.js` | `?` | `url(key)` | ❓ url non résolue |
| `hub-workstation.js` | `GET` | `/api/hub/board?view=po${param}` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/purchasing/po/${param}/anomalies` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub/board?view=po` | ⚪ non prouvé |
| `hub-workstation.js` | `GET*` | `/api/hub/board${param}` | 🟠 absent (dynamique) |
| `hub-workstation.js` | `GET` | `/api/hub/administration` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub/board?view=po` | ⚪ non prouvé |
| `hub-workstation.js` | `GET` | `/api/hub/administration` | ⚪ non prouvé |
| `import-runtime.js` | `?` | `...args` | ❓ url non résolue |
| `import-runtime.js` | `?` | `...args` | ❓ url non résolue |
| `international-journey-panel.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}/international${param}` | 🟠 absent (dynamique) |
| `international-journey-panel.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}/international${param}` | 🟠 absent (dynamique) |
| `live-kit.js` | `GET` | `path` | ❓ url non résolue |
| `market-autonomy.js` | `POST` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price` | ⚪ non prouvé |
| `market-autonomy.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/activation-preview` | ⚪ non prouvé |
| `market-autonomy.js` | `POST` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/activate` | ⚪ non prouvé |
| `market-autonomy.js` | `POST` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/reset` | ⚪ non prouvé |
| `market-autonomy.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais` | ⚪ non prouvé |
| `market-autonomy.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-autonomy.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}` | 🟢 prouvé |
| `market-autonomy.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/commercial-prices` | ⚪ non prouvé |
| `market-cash-control.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-cash-control.js` | `PUT` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/cash-control-policy` | ⚪ non prouvé |
| `market-cash-control.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/cash-control-policy` | ⚪ non prouvé |
| `market-catalog.js` | `GET` | `/api/market-delegation/catalog/authorized-markets` | ⚪ non prouvé |
| `market-catalog.js` | `PUT` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/catalog/exposure/${encodeURIComponent(row.product_id)}` | ⚪ non prouvé |
| `market-catalog.js` | `GET` | `/api/auth/me` | 🟢 prouvé |
| `market-catalog.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-catalog.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/catalog/exposure?price_page=${encodeURIComponent(pricePage)}&price_search=${encodeURIComponent(priceSearch)}` | ⚪ non prouvé |
| `market-client-case.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-client-case.js` | `PUT` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/client-cases/disputes/${encodeURIComponent(dispute.id)}` | ⚪ non prouvé |
| `market-client-case.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/client-cases/disputes` | ⚪ non prouvé |
| `market-local-offer.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-local-offer.js` | `PUT` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/${segment}/${encodeURIComponent(offer.id)}` | 🟠 absent (dynamique) |
| `market-local-offer.js` | `GET` | `/api/markets/${encodeURIComponent(marketCode)}/local-stock` | ⚪ non prouvé |
| `market-local-offer.js` | `PUT` | `/api/markets/${encodeURIComponent(marketCode)}/local-stock/${encodeURIComponent(row.product_id)}/exposure` | ⚪ non prouvé |
| `market-local-offer.js` | `GET` | `/api/markets/${encodeURIComponent(marketCode)}/local-stock/products?search=${encodeURIComponent(term)}` | ⚪ non prouvé |
| `market-local-offer.js` | `POST` | `/api/markets/${encodeURIComponent(marketCode)}/local-stock/receipts` | ⚪ non prouvé |
| `market-local-offer.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/services` | ⚪ non prouvé |
| `market-local-offer.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/physical-offers` | ⚪ non prouvé |
| `market-network.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-network.js` | `GET*` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais${param}` | 🟠 absent (dynamique) |
| `market-network.js` | `POST` | `/api/market-delegation/markets/${param}/network/relais/${param}/agents/invite` | ⚪ non prouvé |
| `market-network.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais/${encodeURIComponent(relais.id)}/agents` | ⚪ non prouvé |
| `market-network.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais/${encodeURIComponent(relais.id)}/${endpoint}` | 🟠 absent (dynamique) |
| `market-network.js` | `GET*` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers${param}` | 🟠 absent (dynamique) |
| `market-network.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers/${encodeURIComponent(provider.id)}/activate` | ⚪ non prouvé |
| `market-network.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers/${encodeURIComponent(provider.id)}/suspend` | ⚪ non prouvé |
| `market-network.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais` | ⚪ non prouvé |
| `market-network.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers` | ⚪ non prouvé |
| `market-network.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais-agents` | ⚪ non prouvé |
| `market-readonly-views.js` | `GET` | `/api/admin/market-settlements/markets/${encodeURIComponent(marketCode)}/hub-invoices` | ⚪ non prouvé |
| `market-readonly-views.js` | `POST` | `/api/admin/market-settlements/markets/${encodeURIComponent(marketCode)}/hub-invoices/${encodeURIComponent(invoice.id)}/payment` | ⚪ non prouvé |
| `market-readonly-views.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-readonly-views.js` | `GET*` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/${view.path}${param}` | 🟠 absent (dynamique) |
| `market-settlement.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-settlement.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/settlements/${encodeURIComponent(item.id)}/request` | ⚪ non prouvé |
| `market-settlement.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/settlements/${encodeURIComponent(item.id)}/receive` | ⚪ non prouvé |
| `market-settlement.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/settlements` | ⚪ non prouvé |
| `market-team.js` | `POST` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/team/invitations` | ⚪ non prouvé |
| `market-team.js` | `PUT` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/team/${encodeURIComponent(member.membership_id)}/capabilities` | ⚪ non prouvé |
| `market-team.js` | `DELETE` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/team/${encodeURIComponent(member.membership_id)}` | ⚪ non prouvé |
| `market-team.js` | `DELETE` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/team/invitations/${encodeURIComponent(invitation.id)}` | ⚪ non prouvé |
| `market-team.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `market-team.js` | `GET` | `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/team` | ⚪ non prouvé |
| `markets-decision-bootstrap.js` | `GET` | `/api/market-delegation/central/team-matrix` | ⚪ non prouvé |
| `markets-decision-bootstrap.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `markets-decision-bootstrap.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}` | 🟢 prouvé |
| `markets-decision-bootstrap.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/commercial-prices` | ⚪ non prouvé |
| `navigation-policy-v4.js` | `POST` | `/api/auth/logout` | 🟢 prouvé |
| `navigation-policy-v4.js` | `GET` | `/api/admin/dashboard/reference/resolve?reference=${param}` | 🟢 prouvé |
| `operations-decision.js` | `?` | `chainDrillUrl(endpoint,phase,health,page,census.token,simulationScope)` | ❓ url non résolue |
| `operations-decision.js` | `?` | `base.simulationEndpoint ? base.simulationEndpoint(endpoint,options) : endpoint` | ❓ url non résolue |
| `operations-workspace.js` | `POST` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `POST` | `/api/hub/physical-codes/confirm` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}?${query}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code})` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/scans/hub/receivable` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(marketCode,'supply/receipt-checks')+'?purchase_order_id='+encodeURIComponent(poId)` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `/api/purchasing/suppliers?active=true&product_id=${param}` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/suppliers/${param}/map` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/lines` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'supply')+'?'+new URLSearchParams({fillable_offset:String(fillPage.offset+(d.fillable||[]).length),fillable_limit:String(fillPage.limit)})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,
              'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `?` | `panel.endpoint(context,encodeURIComponent(selectedShipment))` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `/api/relay/returns` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns/intake` | ⚪ non prouvé |
| `operations-workspace.js` | `GET` | `/api/relay/returns/eligible?reference=${param}` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns/remarks` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/hub/administration` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode, 'relay/labels/resolve') + '?code=' + encodeURIComponent(code)` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/scans/hub/receivable` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `href` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `href` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `href` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `href` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `href` | ❓ url non résolue |
| `operations-workspace.js` | `POST` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `POST` | `/api/hub/physical-codes/confirm` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}?${query}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code})` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/scans/hub/receivable` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(marketCode,'supply/receipt-checks')+'?purchase_order_id='+encodeURIComponent(poId)` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `/api/purchasing/suppliers?active=true&product_id=${param}` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/suppliers/${param}/map` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/purchasing/lines` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'supply')+'?'+new URLSearchParams({fillable_offset:String(fillPage.offset+(d.fillable||[]).length),fillable_limit:String(fillPage.limit)})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,
              'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw})` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `?` | `panel.endpoint(context,encodeURIComponent(selectedShipment))` | ❓ url non résolue |
| `operations-workspace.js` | `GET` | `/api/relay/returns` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns/intake` | ⚪ non prouvé |
| `operations-workspace.js` | `GET` | `/api/relay/returns/eligible?reference=${param}` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns/remarks` | ⚪ non prouvé |
| `operations-workspace.js` | `POST` | `/api/relay/returns` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/hub/administration` | ⚪ non prouvé |
| `operations-workspace.js` | `?` | `endpointFor(context.marketCode, 'relay/labels/resolve') + '?code=' + encodeURIComponent(code)` | ❓ url non résolue |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET` | `/api/scans/hub/receivable` | ⚪ non prouvé |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations-workspace.js` | `GET*` | `/api/admin/workspaces/operations/market/${param}${param}` | 🟠 absent (dynamique) |
| `operations.js` | `?` | `simulationEndpoint(endpoint,options)` | ❓ url non résolue |
| `operations.js` | `?` | `simulationEndpoint(endpoint,options)` | ❓ url non résolue |
| `order-360.js` | `POST` | `/api/orders/${param}` | 🟠 absent (dynamique) |
| `order-360.js` | `GET` | `/api/orders/${param}` | ⚪ non prouvé |
| `order-360.js` | `GET*` | `/api/admin/entities/orders/${param}${param}` | 🟠 absent (dynamique) |
| `order-360.js` | `POST` | `/api/orders/${param}/cancel` | ⚪ non prouvé |
| `order-360.js` | `POST` | `/api/orders/${param}/close-g6-hub-recipe` | ⚪ non prouvé |
| `order-360.js` | `POST` | `/api/orders/${param}` | 🟠 absent (dynamique) |
| `order-360.js` | `GET` | `/api/orders/${param}` | ⚪ non prouvé |
| `order-360.js` | `GET*` | `/api/admin/entities/orders/${param}${param}` | 🟠 absent (dynamique) |
| `orders.js` | `?` | `endpoint` | ❓ url non résolue |
| `orders.js` | `?` | `endpoint` | ❓ url non résolue |
| `pilotage.js` | `?` | `requestUrl` | ❓ url non résolue |
| `pilotage.js` | `?` | `requestUrl` | ❓ url non résolue |
| `pricing-atelier-views.js` | `?` | `workspace.endpointFor({ requestedMarket })` | ❓ url non résolue |
| `pricing-economic-cockpit.js` | `?` | `endpoint+'/cost-centers?periodStart='+encodeURIComponent(periodStart)` | ❓ url non résolue |
| `pricing-economic-cockpit.js` | `POST` | `endpoint+'/cost-centers'+path` | ❓ url non résolue |
| `pricing-economic-cockpit.js` | `POST` | `workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-journey'` | ❓ url non résolue |
| `pricing-economic-cockpit.js` | `POST` | `workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-validations'` | ❓ url non résolue |
| `pricing-economic-cockpit.js` | `POST` | `/api/markets/${param}/local-stock` | 🟠 absent (dynamique) |
| `pricing-economic-cockpit.js` | `POST` | `/api/markets/${param}/local-stock/products?search=${param}` | 🟠 absent (dynamique) |
| `pricing-economic-cockpit.js` | `POST` | `/api/markets/${param}/local-stock/receipts` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `GET` | `/api/market-delegation/markets/${param}/local-offer/physical-offers` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `POST` | `/api/market-delegation/markets/${param}/network/providers` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `POST` | `/api/market-delegation/markets/${param}/local-offer/physical-offers` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `PUT` | `/api/markets/${param}/local-stock/${param}/exposure` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `GET` | `/api/admin/costing/products/margin-steering?market_code=${param}&since_days=90` | 🟢 prouvé |
| `pricing-economic-cockpit.js` | `GET` | `/api/admin/costing/local-stock/receipt-lots?market_code=${param}` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `POST` | `/api/admin/costing/local-stock/receipt-lots/close` | ⚪ non prouvé |
| `pricing-economic-cockpit.js` | `POST` | `/api/admin/costing/local-stock/receipt-lots/link` | ⚪ non prouvé |
| `pricing-structure-event-panel.js` | `?` | `config.chargesEndpoint` | ❓ url non résolue |
| `pricing-structure-event-panel.js` | `POST` | `target` | ❓ url non résolue |
| `pricing-structure-event-panel.js` | `?` | `config.chargesEndpoint` | ❓ url non résolue |
| `pricing-structure-event-panel.js` | `POST` | `target` | ❓ url non résolue |
| `pricing-workspace-simulation.js` | `POST` | `endpoint(workspace, options.requestedMarket)` | ❓ url non résolue |
| `pricing-workspace.js` | `GET` | `/api/admin/finance-config/fx-observations` | 🟢 prouvé |
| `pricing-workspace.js` | `POST` | `/api/admin/finance-config/fx-observations/${encodeURIComponent(obs.id)}/approve` | ⚪ non prouvé |
| `pricing-workspace.js` | `POST` | `/api/admin/finance-config/fx-observations` | ⚪ non prouvé |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/decision` | 🟢 prouvé |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/decision-policy/history` | 🟢 prouvé |
| `pricing-workspace.js` | `?` | `url` | ❓ url non résolue |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}` | 🟢 prouvé |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}${focusQuery}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET` | `/api/admin/finance-config/fx-observations` | 🟢 prouvé |
| `pricing-workspace.js` | `POST` | `/api/admin/finance-config/fx-observations/${encodeURIComponent(obs.id)}/approve` | ⚪ non prouvé |
| `pricing-workspace.js` | `POST` | `/api/admin/finance-config/fx-observations` | ⚪ non prouvé |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/decision` | 🟢 prouvé |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/decision-policy/history` | 🟢 prouvé |
| `pricing-workspace.js` | `?` | `url` | ❓ url non résolue |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}/strategy?product_ref=${encodeURIComponent(productRef)}` | 🟠 absent (dynamique) |
| `pricing-workspace.js` | `GET` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}` | 🟢 prouvé |
| `pricing-workspace.js` | `GET*` | `/api/admin/workspaces/pricing/market/${encodeURIComponent(context.requestedMarket)}${focusQuery}` | 🟠 absent (dynamique) |
| `product-360.js` | `GET` | `/api/admin/entities/products/${param}` | 🟢 prouvé |
| `product-360.js` | `GET` | `/api/admin/entities/products/${param}` | 🟢 prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/suppliers?active=true&product_id=${encodeURIComponent(line.product_id)}` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/suppliers/${encodeURIComponent(supplierId)}/map` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/change-supplier` | ⚪ non prouvé |
| `purchasing-workspace.js` | `?` | `url` | ❓ url non résolue |
| `purchasing-workspace.js` | `GET` | `/api/purchasing` | ⚪ non prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/open-lines` | ⚪ non prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/po/${encodeURIComponent(context.poId)}` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/cancel` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/prepare` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/confirm` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/settle` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/attach` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/detach` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/discard` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/submit` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/cancel-g6-recipe` | ⚪ non prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/suppliers?active=true&product_id=${encodeURIComponent(line.product_id)}` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/suppliers/${encodeURIComponent(supplierId)}/map` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/change-supplier` | ⚪ non prouvé |
| `purchasing-workspace.js` | `?` | `url` | ❓ url non résolue |
| `purchasing-workspace.js` | `GET` | `/api/purchasing` | ⚪ non prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/open-lines` | ⚪ non prouvé |
| `purchasing-workspace.js` | `GET` | `/api/purchasing/po/${encodeURIComponent(context.poId)}` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/cancel` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/prepare` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/confirm` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/lines/${encodeURIComponent(line.line_id)}/settle` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/attach` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/detach` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/discard` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/submit` | ⚪ non prouvé |
| `purchasing-workspace.js` | `POST` | `/api/purchasing/po/${encodeURIComponent(po.id)}/cancel-g6-recipe` | ⚪ non prouvé |
| `relay-live.js` | `POST` | `/api/relay/orders/${param}/incident` | ⚪ non prouvé |
| `relay-pickup-session.js` | `POST` | `url` | ❓ url non résolue |
| `relay-pickup-session.js` | `POST` | `/api/pickup/client-session${param}` | 🟠 absent (dynamique) |
| `relay-spaces.js` | `?` | `ctx.endpoint('relay/boxes/scan?code=' + encodeURIComponent(code))` | ❓ url non résolue |
| `shipping-customs-workspace.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `GET*` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `GET*` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `?` | `endpointFor(context.marketCode, 'international/' + encodeURIComponent(requestedRef))` | ❓ url non résolue |
| `shipping-customs-workspace.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `POST` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `GET*` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `GET*` | `/api/admin/workspaces/shipping-customs/market/${param}${param}` | 🟠 absent (dynamique) |
| `shipping-customs-workspace.js` | `?` | `endpointFor(context.marketCode, 'international/' + encodeURIComponent(requestedRef))` | ❓ url non résolue |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/products/${encodeURIComponent(row.product_ref)}/update` | 🟢 prouvé |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}` | 🟠 absent (dynamique) |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/boutique-category-options` | ⚪ non prouvé |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/confirm-boutique-category` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing?candidate_ref=${param}` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/category-options` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing?candidate_ref=${param}` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/catalog-suppliers` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing` | 🟢 prouvé |
| `sourcing-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET*` | `/api/admin/workspaces/sourcing${param}` | 🟠 absent (dynamique) |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/products/${encodeURIComponent(row.product_ref)}/update` | 🟢 prouvé |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}` | 🟠 absent (dynamique) |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/boutique-category-options` | ⚪ non prouvé |
| `sourcing-workspace.js` | `POST` | `/api/admin/workspaces/sourcing/candidates/${param}/confirm-boutique-category` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing?candidate_ref=${param}` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/candidates/${param}/category-options` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing?candidate_ref=${param}` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing/catalog-suppliers` | 🟢 prouvé |
| `sourcing-workspace.js` | `GET` | `/api/admin/workspaces/sourcing` | 🟢 prouvé |
| `sourcing-workspace.js` | `POST` | `/api/purchasing/suppliers` | ⚪ non prouvé |
| `sourcing-workspace.js` | `GET*` | `/api/admin/workspaces/sourcing${param}` | 🟠 absent (dynamique) |
| `standalone-shell-bootstrap-v4.js` | `GET` | `/api/auth/me` | 🟢 prouvé |
| `standalone-shell-bootstrap-v4.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `supplier-360.js` | `GET` | `/api/admin/entities/suppliers/${param}` | 🟢 prouvé |
| `supplier-360.js` | `GET` | `/api/admin/entities/suppliers/${param}` | 🟢 prouvé |
| `team-invite.js` | `GET` | `/api/auth/me` | 🟢 prouvé |
| `team-invite.js` | `POST` | `/api/auth/register` | ⚪ non prouvé |
| `team-invite.js` | `POST` | `/api/market-delegation/team/invitations/${encodeURIComponent(token)}/accept` | ⚪ non prouvé |
| `team-invite.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `unsold-workspace.js` | `GET` | `/api/unsold/${param}` | ⚪ non prouvé |
| `unsold-workspace.js` | `GET` | `/api/unsold/${param}/whatsapp` | ⚪ non prouvé |
| `unsold-workspace.js` | `POST` | `/api/unsold/${param}/resolve` | ⚪ non prouvé |
| `unsold-workspace.js` | `GET` | `/api/admin/dashboard/context` | 🟢 prouvé |
| `unsold-workspace.js` | `GET` | `/api/unsold` | ⚪ non prouvé |
| `unsold-workspace.js` | `GET` | `/api/unsold/stats/summary` | ⚪ non prouvé |
| `unsold-workspace.js` | `POST` | `/api/unsold/scan` | ⚪ non prouvé |

## 5. Pages HTML autonomes (hors dispatch app.js)

Ces surfaces ne passent pas par `app.js::surfaceForPath()` — chacune est
une page HTML servie telle quelle par `bootstrap/html-routes.js`, avec ses
propres `<script>`. Inventaire non couvert par la matrice ci-dessus :

- `/dashboards/canonical/access.html` → surface `market-access`
- `/dashboards/canonical/market-autonomy.html` → surface `market-autonomy`
- `/dashboards/canonical/market-catalog.html` → surface `market-catalog`

---
*Carte vérifiée par `dashboards:canonical:360:check` (cliquet sur les anomalies §1 ; les signaux §2 ne bloquent jamais). Agrégée avec Legacy dans `dashboards:360:check`.*
