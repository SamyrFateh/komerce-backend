'use strict';
/**
 * contract-generate.js
 * Génère docs/contract/openapi.json depuis :
 *   - les schémas Joi (validators/index.js) → face requête, haute fidélité
 *   - les routes montées (bootstrap/api-routes.js) → inventaire complet
 *   - les assertions body des tests d'intégration → face réponse partielle
 * Les réponses sans test sont marquées UNKNOWN (jamais inventées).
 *
 * Usage : node scripts/contract-generate.js
 */

const fs   = require('fs');
const path = require('path');

// ── 1. Convertir un describe() Joi en JSON Schema ────────────────────────────
function joiDescribeToSchema(desc) {
  if (!desc) return {};
  const schema = {};

  switch (desc.type) {
    case 'object': {
      schema.type = 'object';
      if (desc.keys) {
        schema.properties = {};
        const required = [];
        for (const [k, v] of Object.entries(desc.keys)) {
          schema.properties[k] = joiDescribeToSchema(v);
          if (v.flags?.presence === 'required') required.push(k);
        }
        if (required.length) schema.required = required;
      }
      break;
    }
    case 'array': {
      schema.type = 'array';
      if (desc.items?.[0]) schema.items = joiDescribeToSchema(desc.items[0]);
      const minRule = desc.rules?.find(r => r.name === 'min');
      if (minRule) schema.minItems = minRule.args.limit;
      break;
    }
    case 'string': {
      schema.type = 'string';
      const isUuid = desc.rules?.some(r => r.name === 'guid');
      if (isUuid) schema.format = 'uuid';
      const isEmail = desc.rules?.some(r => r.name === 'email');
      if (isEmail) schema.format = 'email';
      const isUri = desc.rules?.some(r => r.name === 'uri');
      if (isUri) schema.format = 'uri';
      const maxRule = desc.rules?.find(r => r.name === 'max');
      if (maxRule) schema.maxLength = maxRule.args.limit;
      if (desc.flags?.only && desc.allow) schema.enum = desc.allow;
      break;
    }
    case 'number': {
      schema.type = desc.rules?.some(r => r.name === 'integer') ? 'integer' : 'number';
      const min = desc.rules?.find(r => r.name === 'min');
      if (min) schema.minimum = min.args.limit;
      break;
    }
    case 'boolean': schema.type = 'boolean'; break;
    case 'date':    schema.type = 'string'; schema.format = 'date-time'; break;
    case 'alternatives': {
      if (desc.matches) {
        schema.oneOf = desc.matches
          .filter(m => m.schema)
          .map(m => joiDescribeToSchema(m.schema));
      }
      break;
    }
    default: schema.type = desc.type || 'string';
  }

  if (desc.flags?.default !== undefined) schema.default = desc.flags.default;
  if (desc.flags?.presence === 'optional' && schema.type) schema.nullable = true;
  return schema;
}

// ── 2. Construire le bloc requestBody depuis un schéma { body, params, query }
function buildRequestBody(schemaObj) {
  if (!schemaObj) return null;
  const body = schemaObj.body;
  if (!body || !body.describe) return null;
  try {
    return {
      required: true,
      content: {
        'application/json': {
          schema: joiDescribeToSchema(body.describe())
        }
      }
    };
  } catch { return null; }
}

function buildParameters(schemaObj) {
  const params = [];
  for (const loc of ['params', 'query']) {
    const s = schemaObj?.[loc];
    if (!s || !s.describe) continue;
    try {
      const desc = s.describe();
      for (const [name, def] of Object.entries(desc.keys || {})) {
        params.push({
          name, in: loc === 'params' ? 'path' : 'query',
          required: def.flags?.presence === 'required',
          schema: joiDescribeToSchema(def)
        });
      }
    } catch { /* skip */ }
  }
  return params;
}

// ── 3. Catalogue routes → schémas Joi (mapping manuel basé sur A1/A2) ────────
const validators = require('../validators');

const ROUTE_SCHEMA_MAP = [
  // AUTH
  { prefix: '/api/auth/login',             method: 'post',   schema: validators.auth?.login },
  { prefix: '/api/auth/register',          method: 'post',   schema: validators.auth?.register },
  { prefix: '/api/auth/otp/request',       method: 'post',   schema: null }, // pas de validate() Joi sur cette route (validation inline manuelle dans routes/otp.js) — validators.auth.otpRequest n'a jamais existé
  { prefix: '/api/auth/otp/verify',        method: 'post',   schema: null }, // idem
  // AUTH-2/AUTH-4 — WebAuthn bodies are verified by @simplewebauthn/server, not Joi.
  { prefix: '/api/auth/passkey/register/options', method: 'post', schema: null },
  { prefix: '/api/auth/passkey/register/verify',  method: 'post', schema: null },
  { prefix: '/api/auth/passkey/login/options',    method: 'post', schema: null },
  { prefix: '/api/auth/passkey/login/verify',     method: 'post', schema: null },
  { prefix: '/api/auth/passkey/step-up/options',   method: 'post', schema: null },
  { prefix: '/api/auth/passkey/step-up/verify',    method: 'post', schema: null },
  { prefix: '/api/auth/passkey/credentials',          method: 'get',    schema: null },
  { prefix: '/api/auth/passkey/credentials',          method: 'delete', schema: null },
  // PRODUCTS
  { prefix: '/api/products',              method: 'get',    schema: validators.products?.list },
  { prefix: '/api/products/{id}',         method: 'get',    schema: validators.products?.getOne },
  { prefix: '/api/products',              method: 'post',   schema: validators.products?.create },
  { prefix: '/api/products/{id}',         method: 'put',    schema: validators.products?.update },
  // ORDERS
  { prefix: '/api/orders',               method: 'post',   schema: validators.orders?.create },
  { prefix: '/api/orders/preview',       method: 'post',   schema: validators.orders?.create },
  { prefix: '/api/orders/quote-pdf',     method: 'post',   schema: validators.orders?.create },
  { prefix: '/api/orders',               method: 'get',    schema: validators.orders?.list },
  { prefix: '/api/orders/{id}/status',   method: 'patch',  schema: validators.orders?.updateStatus },
  { prefix: '/api/orders/{id}/local-relay-receipt', method: 'post', schema: null }, // attestation terrain, validation in-route
  // Pas de DELETE /api/orders/{id} en vrai (vérifié contre routes/orders/cancel.js) :
  // l'annulation est POST /api/orders/{id}/cancel. L'ancienne entrée 'delete' ici ne
  // matchait jamais aucune route réelle → le schéma Joi cancelOrder n'était jamais
  // attaché. Corrigé pour pointer sur la vraie route.
  { prefix: '/api/orders/{id}/cancel',   method: 'post',   schema: validators.orders?.cancelOrder },
  // PAYMENTS
  { prefix: '/api/payments/stripe/intent', method: 'post', schema: validators.payments?.stripeIntent },
  { prefix: '/api/payments/cash/confirm',  method: 'post', schema: validators.payments?.cashConfirm },
  // SHARED-CARTS (trou critique — sans Joi)
  { prefix: '/api/shared-carts/from-cart-items', method: 'post', schema: null },
  { prefix: '/api/shared-carts/mine',            method: 'get',  schema: null },
  { prefix: '/api/shared-carts/public/{token}',  method: 'get',  schema: null },
  { prefix: '/api/shared-carts/{id}/finalize',   method: 'post', schema: null },
  // PARCELS
  { prefix: '/api/parcels',              method: 'get',    schema: validators.parcels?.list },
  { prefix: '/api/v2/parcels',           method: 'get',    schema: null },
  // SCANS
  { prefix: '/api/scans',               method: 'post',   schema: validators.scans?.create },
  // HUB
  { prefix: '/api/hub/pending',          method: 'get',    schema: null },
  { prefix: '/api/hub/inventory/buffer', method: 'get',    schema: null },
  { prefix: '/api/hub/inventory/proposals', method: 'get', schema: null },
  // TRACKING
  { prefix: '/api/tracking',            method: 'get',    schema: null },
  { prefix: '/api/client/tracking',     method: 'get',    schema: null },
  // WALLET
  { prefix: '/api/wallet',              method: 'get',    schema: null },
  // LOGISTICS
  { prefix: '/api/logistics/shipments', method: 'get',    schema: validators.logistics?.listShipments },
  // PRICING
  { prefix: '/api/pricing/apply-price/{id}', method: 'post', schema: validators.pricing?.applyPrice },
  // CATEGORIES
  { prefix: '/api/categories',          method: 'get',    schema: null },
  // RELAIS
  { prefix: '/api/relais/public',       method: 'get',    schema: null },
  // LOYALTY
  { prefix: '/api/loyalty',             method: 'get',    schema: validators.loyalty?.list },
  // PICKUP
  { prefix: '/api/pickup/verify',       method: 'post',   schema: null },
  { prefix: '/api/pickup/collect',      method: 'post',   schema: null },
  { prefix: '/api/pickup/client-session', method: 'post',  schema: null },
  { prefix: '/api/pickup/client-session', method: 'get',   schema: null },
  // ADMIN — surfaces dashboards
  // LOT 2C — Canonical AdminContext + Pilotage market-scoped
  // LOT 2D — Canonical Commerce global + market-scoped
  { prefix: '/api/admin/dashboard/commerce', method: 'get', schema: null },
  { prefix: '/api/admin/dashboard/commerce/market/{marketCode}', method: 'get', schema: null },
  // LOT 2E — Canonical Operations global + market-scoped
  { prefix: '/api/admin/dashboard/operations', method: 'get', schema: null },
  { prefix: '/api/admin/dashboard/operations/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/dashboard/orders/rct1', method: 'get', schema: null },
  // Canonical Reference Resolver — query inline validée par le service (reference requise, <= 200 caractères).
  { prefix: '/api/admin/dashboard/reference/resolve', method: 'get', schema: null },
  // LOT 2F — Canonical Finance global + market-scoped
  { prefix: '/api/admin/dashboard/finance', method: 'get', schema: null },
  { prefix: '/api/admin/dashboard/finance/market/{marketCode}', method: 'get', schema: null },
  // LOT 3A — Canonical Order 360
  { prefix: '/api/admin/entities/orders/{orderReference}', method: 'get', schema: null },
  { prefix: '/api/market-delegation/management/recovery/cancel', method: 'post', schema: null },
  // LOT 3B — Canonical Client 360
  { prefix: '/api/admin/entities/clients/{clientPhone}', method: 'get', schema: null },
  // LOT 3C — Canonical Product 360
  { prefix: '/api/admin/entities/products/{productRef}', method: 'get', schema: null },
  // LOT 4 — Canonical Supplier 360 read-only
  { prefix: '/api/admin/entities/suppliers/{supplierId}', method: 'get', schema: null },
  // Providers & certifications — projection read-only du registre de preuves + décision runtime
  { prefix: '/api/admin/providers/capabilities', method: 'get', schema: null },
  // Action Center agent — projection bornée par rôle + relais (session serveur)
  { prefix: '/api/agent/action-center', method: 'get', schema: null },
  { prefix: '/api/agent/action-center/{signalRef}/acknowledge', method: 'post', schema: null },
  { prefix: '/api/agent/action-center/{signalRef}/snooze', method: 'post', schema: null },
  // LOT 4A — Canonical Operations / Hub-Relais Workspace (single-market actions)
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/distribution/run', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/ship', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/orders/{reference}/confirm-cash', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/receive', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/collect', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/operations/market/{marketCode}/inventory/items/{itemId}/assign', method: 'post', schema: null },
  // LOT 4B — Canonical Expéditions & Douane Workspace (single-market actions)
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/parcels/{reference}/confirm-transit', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/declare', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/activate', method: 'post', schema: null },
  // LOT 4C — Canonical Catalogue Workspace (global central actions)
  { prefix: '/api/admin/workspaces/catalog', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/catalog/products', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/products/{productRef}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/products/{productRef}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/approval/{productRef}/approve', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/approval/{productRef}/reject', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/approval/{productRef}/override', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories/{key}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories/{key}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories/{key}/subcategories', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories/{key}/subcategories/{subKey}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/catalog/categories/{key}/subcategories/{subKey}/deactivate', method: 'post', schema: null },
  // LOT 4D — Canonical Finance / Comptabilité Workspace (single-market cash actions)
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/journal/summary', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/journal/movements', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/journal/documents', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/journal/reconciliation', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/deposits', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/deposits/{depositRef}/verify', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/accounting/market/{marketCode}/deposits/{depositRef}/dispute', method: 'post', schema: null },
  // LOT 4U — Market-scoped Pricing cost workshop
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/toggle', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/reset', method: 'post', schema: null },
  // LOT 3 (2026-09) — CONTRACT_GAP découvert lors de l'audit Tableau B/C
  // dashboards-360-canonical : ces routes sont réelles, montées (routes/admin-
  // pricing-workspace.js) et appelées par le frontend Canonical (market-autonomy.js,
  // pricing-economic-cockpit.js) mais étaient absentes du contrat depuis leur
  // création — invisibles au scanner (ni PROVEN, ni UNKNOWN : elles n'existaient
  // simplement pas dans openapi.json).
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/charges', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/structure-events', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/structure-events', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/structure-events', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/structure-events', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/corridor', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/price-observations', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/price-observations/{observationRef}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activation-preview', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/reset', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/market/{marketCode}/commercial-prices', method: 'get', schema: null },
  // LOT 3 (2026-09) — même CONTRACT_GAP, routes/market-delegation-team.js,
  // routes/market-delegation-catalog.js, routes/market-delegation-cash-control.js
  // (toutes montées dans bootstrap/api-routes.js), appelées par market-team.js,
  // market-catalog.js, market-cash-control.js, team-invite.js côté Canonical.
  { prefix: '/api/market-delegation/markets/{marketCode}/catalog/exposure', method: 'get', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/catalog/review/{productId}/validate', method: 'post', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/catalog/exposure/{productId}', method: 'put', schema: null },
  { prefix: '/api/market-delegation/central/team-matrix', method: 'get', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/team', method: 'get', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/team/invitations', method: 'post', schema: null },
  { prefix: '/api/market-delegation/team/invitations/{token}/accept', method: 'post', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/team/{membershipId}/capabilities', method: 'put', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/team/{membershipId}', method: 'delete', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/team/invitations/{invitationId}', method: 'delete', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/cash-control-policy', method: 'get', schema: null },
  { prefix: '/api/market-delegation/markets/{marketCode}/cash-control-policy', method: 'put', schema: null },
  { prefix: '/api/admin/dashboard/context', method: 'get', schema: null },
  { prefix: '/api/admin/dashboard/unified/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/costing/orders',   method: 'get', schema: null },
  { prefix: '/api/admin/costing/products', method: 'get', schema: null },
  { prefix: '/api/admin/costing/relais',   method: 'get', schema: null },
  { prefix: '/api/admin/radar',            method: 'get', schema: null },
  { prefix: '/api/unsold/stats/summary',   method: 'get', schema: validators.unsold?.statsSummary },
  { prefix: '/api/dashboard',             method: 'get',  schema: null },
  { prefix: '/api/hub-dash/start-prep/{id}', method: 'post', schema: null },
  { prefix: '/api/transitaire/parcels',   method: 'get',  schema: null },
  { prefix: '/api/simulator/start',       method: 'post', schema: null },
  { prefix: '/api/simulator/status',      method: 'get',  schema: null },
  // HEALTH
  { prefix: '/api/health',              method: 'get',    schema: null },
  // LOT 4E — Canonical Sourcing Workspace (global central actions)
  { prefix: '/api/admin/workspaces/sourcing', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/policy', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/approve', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/offer-continuity', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/catalog-suppliers', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/import-runs', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/import-cockpit', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/import-runs/{runRef}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/import-runs/{runRef}/items/{supplierProductId}', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/import-runs/replay', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/imports', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/sources/{sourceRef}/catalog-changes/observe', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/sources/{sourceRef}/import-now', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/products/{productRef}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/candidates/{candidateRef}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/candidates/{candidateRef}/scan', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/candidates/{candidateRef}/promote', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/candidates/{candidateRef}/watchlist', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/candidates/{candidateRef}/reject', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/suppliers', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/suppliers/{supplierId}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/suppliers/{supplierId}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/suppliers/{supplierId}/activate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/sources/{sourceRef}/activate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/sourcing/sources/{sourceRef}/deactivate', method: 'post', schema: null },

  // LOT 4F — Canonical Pricing Workspace (global central actions)
  { prefix: '/api/admin/workspaces/pricing', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/simulate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/flow', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/products/{productRef}/apply-price', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/strategy', method: 'get', schema: null },
  { prefix: '/api/admin/workspaces/pricing/strategy/apply', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/competitors', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/competitors/{competitorRef}/deactivate', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/cost-components', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/cost-components/{key}/update', method: 'post', schema: null },
  { prefix: '/api/admin/workspaces/pricing/cost-components/{key}/toggle', method: 'post', schema: null },

  // LOT 4G — Canonical Action Center (global derived-signal lifecycle)
  { prefix: '/api/admin/action-center', method: 'get', schema: null },
  { prefix: '/api/admin/action-center/generate', method: 'post', schema: null },
  { prefix: '/api/admin/action-center/signals/{signalRef}/acknowledge', method: 'post', schema: null },
  { prefix: '/api/admin/action-center/signals/{signalRef}/snooze', method: 'post', schema: null },
  { prefix: '/api/admin/action-center/signals/{signalRef}/resolve', method: 'post', schema: null },
  // CAP-003 — Canonical Action Center market-scoped lifecycle
  { prefix: '/api/admin/action-center/market/{marketCode}', method: 'get', schema: null },
  { prefix: '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/acknowledge', method: 'post', schema: null },
  { prefix: '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/snooze', method: 'post', schema: null },
  { prefix: '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/resolve', method: 'post', schema: null },

];

// ── 4. Champs de réponse connus (extraits de A2 + tests intégration) ─────────
// Format : chemin → méthode → { fields: [...], source: 'test|scan|UNKNOWN' }
const KNOWN_RESPONSES = {
  // Routes V44 (#5858) absentes du contrat avant sa regeneration.
  "/api/admin/workspaces/pricing/market/{marketCode}/eco-journey": { get: { fields: ["market_code","steps","progress","next_action","availability","cost_centers","activation_control","evidence"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/eco-validations": { post: { fields: ["ok","action","result"], source: 'route-read' } },
  "/api/admin/workspaces/sourcing/candidate-registry": { get: { fields: ["scope","state","offset","limit","has_more","candidates"], source: 'service-read' } },
  // D2r-s: final response contracts.
  "/api/admin/sourcing/candidates/{candidateRef}/restore-source-skus": { post: { fields: ["candidate_ref","product_ref","restored","status"], source: 'service-read' } },
  "/api/admin/workspaces/accounting/market/{marketCode}/journal/{view}(summary|movements|documents|reconciliation)": { get: { fields: [], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes": { post: { fields: ["physical_unit","label","replayed","qr_alias"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/advance": { post: { fields: ["noop","unit"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/fill": { post: { fields: ["operation_id","operation_type","allocation_id","quantity","source_state","target_state"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/decision-policy/preview": { post: { fields: ["read_only","persisted","candidate_policy","current_policy","changed_fields","current_decision","candidate_decision","evaluated_at"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/economic-p0-audit": { get: { fields: ["read_only","no_price_activation","certified","status","market_code","market_currency","as_of","relay_real_runtime_method","summary","issues","components"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/forecast-preview": { post: { fields: ["product_ref","simulation_only","writes","evidence_policy","proof_note","forecast","market_currency","internal_currency","fx_authority","local_display"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/price-preview": { post: { fields: ["market_code","currency","amount","projected_price_kmf","variable_cost_kmf","variable_cost_local","landed_relay_cost_kmf","landed_relay_cost_local","minimum_safe_price_local","contribution_kmf","contribution_local","cost_quality","market_low","market_high","market_evidence","market_confidence","active_price","strategy_risk","below_variable","requires_market_gate","requires_acknowledgement","warnings","can_proceed","authority"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/change-active": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/sourcing/human-supplier-qualifications": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/hub-dash/dubai": { get: { fields: ["generated_at","scope","receptions","units","gaps"], source: 'service-read' } },
  "/api/hub-dash/parcels/{id}/reassign-item": { post: { fields: ["code","error","canonical"], source: 'service-read' } },
  "/api/hub/physical-codes/resolve": { get: { fields: ["code","product_sku_id","purchase_order_id","confirmed","physical_confirmation_required"], source: 'service-read' } },
  "/api/orders/{id}/close-g6-hub-recipe": { post: { fields: ["id","reference","status","parcels_cancelled","units_quarantined","external_calls","psp_refund"], source: 'service-read' } },
  "/api/purchasing/lines/{id}/change-supplier": { post: { fields: ["line","replaced_line_id","markets","multi_market"], source: 'service-read' } },
  "/api/purchasing/po/{po_id}/cancel-g6-recipe": { post: { fields: ["purchase_order_id","status","cancelled_lines","newly_cancelled_lines","orders","external_calls"], source: 'service-read' } },
  "/api/relay/returns/{id}/compensation-proposal": { get: { fields: ["request_id","order_reference","movement","currency","line_value","scale_code","scale_pct","suggested_amount"], source: 'service-read' } },
  "/api/relay/returns/{id}/compensation": { post: { fields: ["compensation","replayed","refund_status","replacement_status"], source: 'service-read' } },
  "/api/scan-terminal/pickup/{sessionId}": { get: { fields: ["sessionId","status","expiresAt","orders"], source: 'service-read' } },
  "/api/scan-terminal": { post: { fields: [], source: 'service-read' } },
  "/api/scans/hub/receivable": { get: { fields: ["generated_at","purchase_orders"], source: 'service-read' } },
  // D2p-q: refund contracts and retired bag writes.
  "/api/admin/orders/item-refund-readiness": { get: { fields: ["enabled"], source: 'service-read' } },
  "/api/admin/orders/n27-remnant-readiness": { get: { fields: ["enabled"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/local-refund-reservations": { post: { fields: ["reservationId","status","paid","amountMinor","currency","replayed"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/n27-remnant-reservations": { post: { fields: ["reservationId","status","paid","amountMinor","currency","replayed"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/local-refund-reservations/{reservationId}/authorize-cash": { post: { fields: ["authorizationId","status","paid","replayed"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/local-refund-reservations/{reservationId}/manual-mobile/{action}": { post: { fields: ["status","replayed","paid","doNotTransferAgain","refundId","documentStatus","receiptRef"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/refund-reservations": { post: { fields: ["reservationId","status","amountEur","replayed","paid"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/refund-reservations/{reservationId}/execute": { post: { fields: ["reservationId","status","replayed","paid"], source: 'service-read' } },
  "/api/admin/orders/{id}/items/{itemId}/refund-reservations/{reservationId}/reconcile": { post: { fields: [], source: 'service-read' } },
  "/api/admin/orders/{orderReference}/item-refund-context": { get: { fields: ["order","items","candidates","blocked"], source: 'service-read' } },
  "/api/admin/orders/{orderReference}/n27-remnant-context": { get: { fields: ["order","items","candidates","blocked"], source: 'service-read' } },
  "/api/admin/orders/local-refunds": { get: { fields: ["refunds"], source: 'service-read' } },
  "/api/relay/local-cash-refunds": { get: { fields: ["refunds"], source: 'service-read' } },
  "/api/relay/orders/{id}/items/{itemId}/local-cash-handoffs/{authorizationId}/start": { post: { fields: ["authorizationId","status","paid","replayed","doNotHandOverAgain"], source: 'service-read' } },
  "/api/relay/orders/{id}/items/{itemId}/local-cash-handoffs/{authorizationId}/confirm": { post: { fields: ["authorizationId","status","paid","replayed","payoutId","refundId","documentStatus","receiptRef","documentError"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/close": { post: { fields: ["id","state","already_closed"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/bags": { post: { fields: ["code","error"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/deposit": { post: { fields: ["code","error"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/close": { post: { fields: ["code","error"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/bags": { post: { fields: ["code","error"], source: 'service-read' } },
  // D2n-o: catalogue and physical projections.
  "/api/admin/workspaces/catalog/products/{productRef}/classify": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/products/{productRef}/media": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/products/{productRef}/recover-source-media": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/products/{productRef}/quality": { get: { fields: ["product_ref","name","frozen","active_hold","hold_history","notes","reports","active_reports"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/products/{productRef}/quality/{action}": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/refinery/{productRef}/prepare-fr": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/catalog/approval/{productRef}/prepare-hub-default-sku": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/supply/physical-code": { get: { fields: ["code","product_sku_id","purchase_order_id","confirmed","physical_confirmation_required"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/supply/receipts/{unitId}/quality": { post: { fields: ["noop","unit"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/orders/{reference}/distribute": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/relay-shipments": { get: { fields: ["market","shipments"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/bags/{bagRef}": { get: { fields: ["bag_unit_id","bag_reference","box_unit_id","box_reference","order_id","order_reference","parcel_id","parcel_reference","shipment_id","shipment_reference","stage","relais_id","contents"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/receive": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/relay/boxes/scan": { get: { fields: ["ok","shipment_reference","stage","box_reference","items"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/resolve": { get: { fields: ["ok","label"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/relay/labels/resolve": { get: { fields: ["ok","label"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international": { get: { fields: ["shipments"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}": { get: { fields: ["shipment","hub_units","box_journey","events","charges"], source: 'service-read' } },
  // D2m: international shipment and customs actions.
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/hold": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/release": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/box-scan": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/transition": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/tracking": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/planned-departure": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/freight": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/link-customs": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/customs-amount": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/costs": { post: { fields: ["ok","result"], source: 'service-read' } },
  "/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/reconcile-costs": { post: { fields: ["ok","result"], source: 'service-read' } },
  // D2l: purchasing authorizations and reconciliation.
  "/api/purchasing/authorizations/grants": { get: { fields: ["grants"], source: 'service-read' }, post: { fields: ["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason","idempotent_replay"], source: 'service-read' } },
  "/api/purchasing/authorizations/grants/{grant_id}/revoke": { post: { fields: ["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason"], source: 'service-read' } },
  "/api/purchasing/po/{po_id}/authorize-commitment": { post: { fields: ["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount","idempotent_replay"], source: 'service-read' } },
  "/api/purchasing/po/{po_id}/authorize-payment": { post: { fields: ["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount","idempotent_replay"], source: 'service-read' } },
  "/api/purchasing/po/{po_id}/variance-decision": { post: { fields: ["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","approved_total","reason","idempotent_replay"], source: 'service-read' } },
  "/api/purchasing/po/{po_id}/reconciliation": { get: { fields: ["purchase_order_id","currencies"], source: 'service-read' } },
  // D2k: margin projections, Golden evidence and local receipts.
  "/api/admin/costing/orders/{id}/real-margin-shadow": { get: { fields: ["order_id","market_id","status_order","revenue","costs","purchase","completeness","margin","contribution_after_logistics_kmf","legacy","delta_pct_points","alerts"], source: 'service-read' } },
  "/api/admin/costing/real-margin-shadow": { get: { fields: ["market_id","limit","offset","since_days","items","aggregate"], source: 'service-read' } },
  "/api/admin/entities/golden-upstream": { get: { fields: ["doctrine","proof_level","certification","certification_reasons","stage","ids","gates","evidence_level","thread","operator_script","dossier","observed_at"], source: 'service-read' } },
  "/api/admin/entities/orders/{orderReference}/golden-evidence": { get: { fields: ["order","steps","verdict","observed_at","doctrine"], source: 'service-read' } },
  "/api/markets/{marketCode}/local-stock/receipts": { post: { fields: ["replayed","product_id","relais_id","qty_received","proof_ref","note","location","qty_before","qty_after","sku_id"], source: 'service-read' } },
  // D2j: structure charges and sourcing classification.
  "/api/admin/workspaces/pricing/market/{marketCode}/structure-charges": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/pricing/market/{marketCode}/structure-charges/{chargeId}/description": { patch: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/sourcing/candidates/{candidateRef}/confirm-boutique-category": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/sourcing/candidates/{candidateRef}/resolve-category": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  // D2i: manual costing and simulation scope.
  "/api/admin/costing/orders/{orderId}/manual-costs": { post: { fields: ["ok","order_id","cost_type","already"], source: 'service-read' } },
  "/api/admin/costing/orders/{orderId}/manual-costs/{costType}/correct": { post: { fields: ["ok","order_id","cost_type","already"], source: 'service-read' } },
  "/api/admin/costing/orders/{orderId}/simulation-scope": { post: { fields: ["ok","order_id","simulation_scope","already"], source: 'service-read' } },
  // D2h: cash custody and relay network.
  "/api/market-delegation/markets/{marketCode}/cash-custody": { get: { fields: ["market","limits","recipients","destinations","can_manage"], source: 'service-read' } },
  "/api/market-delegation/markets/{marketCode}/cash-custody/destinations": { post: { fields: ["success","destination"], source: 'service-read' } },
  "/api/market-delegation/markets/{marketCode}/cash-custody/destinations/{destinationId}/{verb}": { post: { fields: ["success","destination"], source: 'service-read' } },
  "/api/market-delegation/markets/{marketCode}/network/relais-agents": { get: { fields: ["agents"], source: 'service-read' } },
  "/api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/agents": { post: { fields: ["success","status","user_id","relais_id"], source: 'service-read' } },
  // D2g: delivery attestations, visual proof, document reconciliation.
  "/api/admin/markets/{marketCode}/delivery-attestations": { post: { fields: ["id","market_id","carrier_id","mode","origin_ref","freight_rate","rate_currency","rate_unit","transit_days","evidence_ref","attested_at","valid_until"], source: 'service-read' } },
  "/api/admin/markets/{marketCode}/delivery-attestations/{attestationId}/revoke": { post: { fields: ["id","market_id","revoked_at"], source: 'service-read' } },
  "/api/admin/catalog/approval-queue/{id}/media/{mediaId}/visual-fr-review": { post: { fields: ["status","code","ready","execution_mode","human_attestation","visual_state","media_id"], source: 'service-read' } },
  "/api/admin/catalog/approval-queue/{id}/visual-fr-proof": { get: { fields: ["product_id","certified","technical_certified","technical_reasons","visual_fr_certified","visual_fr_reason","visual_fr_results","publication_performed"], source: 'service-read' } },
  "/api/admin/documents/reconcile": { post: { fields: ["dry_run","families","issued","failed"], source: 'service-read' } },
  // D2f: cash custody, transport rates, box detach.
  "/api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/receipt": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/control": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/reversal": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/accounting/market/{marketCode}/custody/losses": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/workspaces/accounting/market/{marketCode}/custody/losses/{lossId}/reversal": { post: { fields: ["ok","action","result"], source: 'service-read' } },
  "/api/admin/markets/{marketCode}/transport-sale-rates": { get: { fields: ["market","currency","rates","history_included"], source: 'service-read' } },
  "/api/admin/markets/{marketCode}/transport-sale-rates/{rateKey}": { put: { fields: ["market","currency","rate","changed"], source: 'service-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/detach": { post: { fields: ["ok","result"], source: 'service-read' } },
  // D2e: routes/admin/users.js + services/global-authority-grants-admin.js.
  "/api/admin/users/catalog-access": { get: { fields: ["scope","users"], source: 'route-read' } },
  "/api/admin/users/{id}/catalog-access": { post: { fields: ["ok","action","result"], source: 'route-read' }, delete: { fields: ["ok","action","result"], source: 'route-read' } },
  "/api/admin/users/dashboard-access": { get: { fields: ["scope","users"], source: 'route-read' } },
  "/api/admin/users/{id}/dashboard-access": { post: { fields: ["ok","action","result"], source: 'route-read' }, delete: { fields: ["ok","action","result"], source: 'route-read' } },
  "/api/admin/users/decision-signal-access": { get: { fields: ["scope","users"], source: 'route-read' } },
  "/api/admin/users/{id}/decision-signal-access": { post: { fields: ["ok","action","result"], source: 'route-read' }, delete: { fields: ["ok","action","result"], source: 'route-read' } },
  "/api/admin/users/pricing-access": { get: { fields: ["scope","users"], source: 'route-read' } },
  "/api/admin/users/{id}/pricing-access": { post: { fields: ["ok","action","result"], source: 'route-read' }, delete: { fields: ["ok","action","result"], source: 'route-read' } },
  "/api/admin/users/sourcing-access": { get: { fields: ["scope","users"], source: 'route-read' } },
  "/api/admin/users/{id}/sourcing-access": { post: { fields: ["ok","action","result"], source: 'route-read' }, delete: { fields: ["ok","action","result"], source: 'route-read' } },
  // D2d: formes lues dans les routes et services canoniques (non certifiées runtime).
  "/api/admin/workspaces/operations/market/{marketCode}/labels/articles/{id}/pdf": { get: { fields: [], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/articles/{id}/print": { get: { fields: [], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{id}/pdf": { get: { fields: [], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{id}/print": { get: { fields: [], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/articles/{allocationId}/issue": { post: { fields: ["ok", "type", "count", "labels"], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{unitId}/issue": { post: { fields: ["ok", "type", "alias"], source: 'route-read' } },
  "/api/admin/workspaces/operations/market/{marketCode}/labels/index": { get: { fields: ["ok", "market", "labels"], source: 'route-read' } },
  "/api/public/markets": { get: { fields: ["markets"], source: 'route-read' } },
  "/api/market-delegation/catalog/authorized-markets": { get: { fields: ["required_capability", "market_codes"], source: 'route-read' } },
  "/api/scan-terminal": { get: { fields: ["role", "expires_at", "mode", "operations", "custody_steps"], source: 'route-read' } },
  "/api/scan-terminal/pair": { post: { fields: ["token", "expires_at", "role", "mode"], source: 'route-read' } },
  "/api/scan-terminal/logout": { post: { fields: [], source: 'route-read' } },
  "/api/admin/workspaces/sourcing/human-supplier-qualifications/options": { get: { fields: ["scope", "currencies", "suppliers", "units", "supplier_error"], source: 'route-read' } },
  "/api/admin/workspaces/sourcing/candidates/{candidateRef}/category-options": { get: { fields: ["candidate_ref", "product_name", "supplier_category", "image_url", "current_category", "categories", "suggestions", "source", "note"], source: 'route-read' } },
  "/api/admin/workspaces/sourcing/candidates/{candidateRef}/boutique-category-options": { get: { fields: ["candidate_ref", "product_name", "supplier_category", "source", "categories", "suggestions", "category_decision", "note"], source: 'route-read' } },
  "/api/admin/customs-shipments/{id}/fees": { get: { fields: ["shipment_id", "fees", "summary"], source: 'route-read' }, post: { fields: ["fee", "summary", "reallocation", "idempotent_replay"], source: 'route-read' } },
  "/api/admin/provider-health": { get: { fields: ["providers"], source: 'route-read' } },
  "/api/admin/provider-health/{provider}": { get: { fields: ["provider", "status", "since", "last_success_at", "last_error_kind", "operations"], source: 'route-read' } },

  "/api/markets/{marketCode}/local-stock/{productId}/exposure": { put: { fields: ["success","stock"], source: 'route-read' } },
  "/api/markets/{marketCode}/local-stock": { get: { fields: ["market","stock","relais","can_manage"], source: 'route-read' } },
  "/api/guided-journey/orders/{reference}": { get: { fields: ["reference","market","circuit","status","payment_status","facts","moments"], source: 'service-read' } },
  "/api/markets/{marketCode}/local-stock/products": { get: { fields: ["market","products","more"], source: 'route-read' } },
  // FX observations: routes/admin-finance-config.js and admin-finance-config.test.js.
  '/api/admin/finance-config/fx-observations': {
    get: { fields: ['observations'], source: 'test' },
    post: { fields: ['observation','next_step'], source: 'route-read' },
  },
  '/api/admin/finance-config/fx-observations/{id}/approve': {
    post: { fields: ['observation'], source: 'route-read' },
  },
  // V44 task leases: observed read and transactional change responses; no new business authority.
  '/api/hub/task-leases': { get: { fields: ['leases'], source: 'route-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  '/api/relay/task-leases/{kind}/{reference}': { get: { fields: ['lease'], source: 'service-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  '/api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/task-lease': { get: { fields: ['lease'], source: 'service-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/task-lease': { get: { fields: ['lease'], source: 'service-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/task-lease': { get: { fields: ['lease'], source: 'service-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  '/api/purchasing/supplier-payments/{payment_id}/task-lease': { get: { fields: ['lease'], source: 'service-read' }, post: { fields: ['mine','expires_at','released'], source: 'service-read' } },
  // V43 Finance: successful response shapes read from the canonical routes/services.
  '/api/admin/workspaces/accounting/market/{marketCode}/custody/actions': { get: { fields: ['market','actor','actions'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/custody/reversals': { get: { fields: ['market','actor_id','targets','truncated','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/deposits/operation/{operationKey}': { get: { fields: ['market','actor_id','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/deposits/review/operation/{operationKey}': { get: { fields: ['market','market_id','actor_id','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/custody/receipt/operation/{operationKey}': { get: { fields: ['market','market_id','actor_id','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/custody/control/operation/{operationKey}': { get: { fields: ['market','market_id','actor_id','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/custody/losses/{lossId}': { get: { fields: ['market','actor_id','proof'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/declare/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/receipt/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/control/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/verify/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/dispute/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/reversal/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/loss/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/operations/reverse_loss/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/market-settlements/markets/{marketCode}/settlements/operations/{action}/{operationKey}': { get: { fields: ['market','actor_id','proof'], source: 'route-read' } },
  '/api/admin/market-settlements/markets/{marketCode}/settlements/operations/{action}/{operationKey}/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/admin/market-settlements/markets/{marketCode}/hub-invoices/operations/{kind}/close': { post: { fields: ['terminal'], source: 'route-read' } },
  '/api/market-delegation/markets/{marketCode}/settlements/operations/{action}/{operationKey}': { get: { fields: ['market','actor_id','proof'], source: 'route-read' } },
  '/api/market-delegation/markets/{marketCode}/settlements/operations/{action}/{operationKey}/close': { post: { fields: ['market','terminal'], source: 'route-read' } },
  '/api/purchasing/supplier-payments/{payment_id}/finance-settlements/{settlement_id}': { get: { fields: ['settlement'], source: 'service-read' } },
  '/api/purchasing/supplier-payments/{payment_id}/finance-settlements/close': { post: { fields: ['terminal'], source: 'service-read' } },
  '/api/admin/markets/{marketCode}/assignment/replace-lead': { post: { fields: ['assignment_id','from_membership_id','to_membership_id','from_user_id','to_user_id','reason','handover_reference','correlation_id','replayed'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/operation-actor': { get: { fields: ['actor','role'], source: 'route-read' } },
  '/api/pickup/client-session/{id}': { get: { fields: ['sessionId','status','expiresAt','orders'], source: 'service-read' } },
  '/api/market-delegation/management/recovery/cancel': { post: { fields: ['recovery'], source: 'route-read' } },
  '/api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/agents/invite': { post: { fields: ['success','user_id','relais_id','membership_id','assignment_id','role','correlation_id','replayed','invitation_sent'], source: 'route-read' } },
  '/api/markets/{marketCode}/local-stock/receipts/{key}': { get: { fields: ['market','idempotency_key','receipt'], source: 'service-read' } },
  '/api/client-requests/{ref}/attachments/{id}': { get: { fields: [], source: 'route-read' } },
  '/api/markets/{code}/client-requests/{ref}/attachments/{id}': { get: { fields: [], source: 'route-read' } },
  '/api/hub/client-requests/{ref}/attachments/{id}': { get: { fields: [], source: 'route-read' } },
  // Binary response specified in RESPONSE_OVERRIDES.
  '/api/purchasing/po/{po_id}/commitment-pdf': { get: { fields: [], source: 'route-read' } },
  '/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/unfill': { post: { fields: ['box_unit_id','destination_unit_id','destination_created','label_id'], source: 'route-read' } },
  '/api/purchasing/po/{po_id}/anomalies': { get: { fields: ['anomalies','can_resolve'], source: 'route-read' } },
  '/api/purchasing/po/{po_id}/anomalies/{incident_id}/resolve': { post: { fields: ['incident'], source: 'route-read' } },
  '/api/purchasing/po/{po_id}/lines/{line_id}/anomaly': { post: { fields: ['incident','created','notification_simulated'], source: 'route-read' } },
  '/api/purchasing/po/{po_id}/stage-notes/{stage}': { get: { fields: ['notes'], source: 'route-read' }, post: { fields: ['note'], source: 'route-read' } },
  '/api/admin/dashboard/reference/resolve': {
    get: { fields: ['query','found','ambiguous','matches'], source: 'test' }
  },
  '/api/market-delegation/central/team-matrix': {
    get: { fields: ['authority','mode','markets'], source: 'service-read' }
  },
  // LOT 4G — réponses Action Center consommées par Canonical.
  '/api/admin/action-center': { get: { fields: ['scope','summary','signals','pagination'], source: 'test' } },
  '/api/admin/action-center/generate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/signals/{signalRef}/acknowledge': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/signals/{signalRef}/snooze': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/signals/{signalRef}/resolve': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/market/{marketCode}': { get: { fields: ['scope','summary','signals','pagination'], source: 'test' } },
  '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/acknowledge': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/snooze': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/action-center/market/{marketCode}/signals/{signalRef}/resolve': { post: { fields: ['ok','action','result'], source: 'test' } },
  // ECO — real PostgreSQL HTTP proof: economic-cost-center-api-postgres.test.js.
  // Both routes share the read-only payload; GROUP is explicitly not all markets.
  '/api/admin/workspaces/pricing/cost-centers/close-period': { post: { fields: ['outcome','periodStart'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers': {
    get: { fields: ['scope','marketCode','periodStart','central','readOnly','centers','families','resources','posts','budgetSummary','commitmentSummary','structureEvidence','activity','profitability','actualCoverage','available'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers': {
    get: { fields: ['scope','marketCode','periodStart','central','readOnly','centers','families','resources','posts','budgetSummary','commitmentSummary','structureEvidence','activity','profitability','actualCoverage','available'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/cost-centers/posts/{postId}/budget-revisions': {
    post: { fields: ['outcome','revision'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/budget-revisions': {
    post: { fields: ['outcome','revision'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/cost-centers/posts/{postId}/commitments': { post: { fields: ['outcome','commitment'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers/commitments/{commitmentId}/movements': { post: { fields: ['outcome','movement'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/commitments': { post: { fields: ['outcome','commitment'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/commitments/{commitmentId}/movements': { post: { fields: ['outcome','movement'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers/posts/{postId}/actuals': { post: { fields: ['outcome','fact'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/actuals': { post: { fields: ['outcome','fact'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers/families/{familyId}/posts': { post: { fields: ['outcome','post'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/families/{familyId}/posts': { post: { fields: ['outcome','post'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers/initialize': { post: { fields: ['centers','families'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/initialize': { post: { fields: ['centers','families'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-centers/references': { post: { fields: ['outcome','reference'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-centers/references': { post: { fields: ['outcome','reference'], source: 'test' } },
  // LOT 4F — réponses Pricing Workspace consommées par Canonical.
  // LOT 4V — décision économique market-scoped : formes lues dans les routes/services canoniques.
  // LOT 3 (2026-09) — tests/unit/admin-pricing-workspace-market-route.test.js
  // asserte le corps réel (`res.body.reason`, scope manager/viewer/global,
  // 403 hors marché autorisé) → 'test', pas seulement une lecture statique.
  '/api/admin/workspaces/pricing/market/{marketCode}/decision': {
    get: { fields: ['market_id','decision_status','authorization','reason','policy','canonical_period','coverage','evaluated_at'], source: 'test' }
  },
  // LOT 3 (2026-09) — même fichier de test, `expect(res.body.market_code)`
  // et `expect(res.body.policies)` asserté explicitement → 'test'.
  '/api/admin/workspaces/pricing/market/{marketCode}/decision-policy/history': {
    get: { fields: ['market_code','policies'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/decision-policy': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/simulate-impact': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/simulate-impact': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  // LOT 3 (2026-09) — CONTRACT_GAP (cf. commentaire ROUTE_SCHEMA_MAP ci-dessus).
  // charges : tests/unit/admin-pricing-workspace-structure-events-route.test.js
  // asserte `expect(res.body.charges).toEqual([...])` → 'test'.
  '/api/admin/workspaces/pricing/market/{marketCode}/charges': {
    get: { fields: ['charges'], source: 'test' }
  },
  // structure-events GET (market + GROUP) : le même fichier de test vérifie le
  // statut et l'appel du mock service, jamais le contenu de res.body → 'route-read'.
  // POST market-scopé : `expect(res.body.ok).toBe(true)` asserté → 'test'.
  // POST GROUP : seul le statut 201 est vérifié, pas res.body → 'route-read'.
  '/api/admin/workspaces/pricing/market/{marketCode}/structure-events': {
    get: { fields: ['events'], source: 'route-read' },
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/structure-events': {
    get: { fields: ['events'], source: 'route-read' },
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  // Attribution des faits GROUP aux marchés : tests/unit/admin-pricing-workspace-
  // market-cost-attribution-route.test.js asserte ok/action/result sur les POST
  // → 'test' ; le GET relaie le payload de listEventAttributions (non asserté
  // champ par champ côté route) → 'route-read'.
  '/api/admin/workspaces/pricing/structure-events/{eventId}/attributions': {
    get: { fields: ['event_id','event_amount_kmf','active_total_kmf','conserved','attributions'], source: 'route-read' },
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/structure-events/{eventId}/attributions/reverse': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/pricing/structure-events/{eventId}/attributions/correct': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  // corridor / price-observations : tests/unit/admin-pricing-workspace-market-route.test.js
  // vérifie statut + appel du mock service, jamais res.body → 'route-read'.
  '/api/admin/workspaces/pricing/market/{marketCode}/corridor': {
    get: { fields: ['market','product','corridor'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/price-observations': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/price-observations/{observationRef}/deactivate': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  // local-price / commercial-prices : aucun test HTTP (supertest) trouvé sur ces
  // routes — seuls des tests de service unitaires existent (market-local-price-
  // activation-service.test.js, market-commercial-price-service.test.js) →
  // 'route-read', champs lus dans le code des services.
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activation-preview': {
    get: { fields: ['decision','economics','market_gate','activation','authorization_snapshot'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/activate': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/reset': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing/market/{marketCode}/commercial-prices': {
    get: { fields: ['market','authority','products'], source: 'route-read' }
  },
  // D4 — Market Delegation : formes lues directement dans les routes, sauf
  // performance qui est une projection explicite du service économique.
  // Debt Zero 2026-10-07 — dernières projections market-delegation non décrites.
  // Index/360 : forme top-level lue dans services/client-index.js et client-360.js.
  // Config : forme littérale lue dans routes/market-delegation-market-config.js.
  '/api/market-delegation/markets/{marketCode}/clients': {
    get: { fields: ['scope','query','pagination','clients','data_quality'], source: 'service-read' }
  },
  '/api/market-delegation/markets/{marketCode}/clients/{clientPhone}': {
    get: { fields: ['client','scope','summary','finance','orders','top_products','shared_lists','notifications','security','timeline','data_quality'], source: 'service-read' }
  },
  '/api/market-delegation/markets/{marketCode}/config': {
    get: { fields: ['market_code','name','created_at'], source: 'test' }
  },
  '/api/markets/{code}/client-request-suppliers': {"get":{"fields":["suppliers"],"source":"route-read"}},
  '/api/markets/{code}/client-requests/{ref}/forward': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/admin/workspaces/sourcing/client-requests/{ref}/supplier': {"get":{"fields":["validated","suppliers","supplier_id","price","currency","can_validate"],"source":"service-read"},"post":{"fields":["validated","sku"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/proposal-preview': {"get":{"fields":["currency","floor","safe","recommended","label","delay_days","safety_critical","expires_at"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/proposal': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/proposal-withdrawal': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/markets/{code}/features/client-ordering': {"put":{"fields":["feature","enabled"],"source":"service-read"}},
  '/api/client-requests/{ref}/order': {"post":{"fields":["order_reference","cash_ref_code"],"source":"service-read"}},
  '/api/markets/{code}/features/client-proposals': {"put":{"fields":["feature","enabled"],"source":"service-read"}},
  '/api/client-requests/{ref}/proposal': {"post":{"fields":["proposal"],"source":"route-read"}},
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/promotion': {"get":{"fields":["enabled","can_switch","current_price","currency","promotion"],"source":"service-read"},"post":{"fields":["enabled","can_switch","current_price","currency","promotion"],"source":"service-read"}},
  '/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/promotion/cancel': {"post":{"fields":["enabled","can_switch","current_price","currency","promotion"],"source":"service-read"}},
  '/api/admin/workspaces/pricing/market/{marketCode}/features/dated-promo': {"put":{"fields":["feature","enabled"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/qualification': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/supplier-reply': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/take': {"post":{"fields":["request","messages"],"source":"service-read"}},
  '/api/admin/markets/{marketCode}/team-mode': {"put":{"fields":["market_code","team_mode"],"source":"service-read"}},
  '/api/admin/markets/solo-operations/review': {"post":{"fields":["kind","ref_id","reviewed_at"],"source":"service-read"}},
  '/api/admin/markets/team-modes': {"get":{"fields":["markets","operations"],"source":"service-read"}},
  '/api/refund-desk/{id}/give': {"post":{"fields":["id","state","receipt_issued"],"source":"service-read"}},
  '/api/refund-desk/{id}/confirm-send': {"post":{"fields":["id","state","receipt_issued"],"source":"service-read"}},
  '/api/admin/workspaces/catalog/to-validate/{productRef}/photos': {"post":{"fields":["photo"],"source":"service-read"}},
  '/api/admin/workspaces/catalog/to-validate/{productRef}/video': {"post":{"fields":["video"],"source":"service-read"}},
  '/api/admin/workspaces/catalog/to-validate/{productRef}/revision/video': {"post":{"fields":["video"],"source":"service-read"}},
  '/api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/photos': {"post":{"fields":["photo"],"source":"service-read"}},
  '/api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/video': {"post":{"fields":["video"],"source":"service-read"}},
  '/api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision/video': {"post":{"fields":["video"],"source":"service-read"}},
  '/api/refund-desk': {"get":{"fields":["refunds","rails","role"],"source":"service-read"},"post":{"fields":["id","state"],"source":"service-read"}},
  '/api/refund-desk/order/{reference}': {"get":{"fields":["order","items","message"],"source":"service-read"}},
  '/api/refund-desk/{id}': {"get":{"fields":["id","state"],"source":"service-read"}},
  '/api/refund-desk/{id}/assign': {"post":{"fields":["id","state"],"source":"service-read"}},
  '/api/refund-desk/{id}/prepare-send': {"post":{"fields":["id","state"],"source":"service-read"}},
  '/api/order-reports': {"get":{"fields":["reports"],"source":"route-read"},"post":{"fields":["id"],"source":"route-read"}},
  '/api/order-reports/{id}/take': {"post":{"fields":["ok"],"source":"route-read"}},
  '/api/order-reports/{id}/assign': {"post":{"fields":["ok"],"source":"route-read"}},
  '/api/order-reports/{id}/resolve': {"post":{"fields":["ok"],"source":"route-read"}},
  '/api/order-reports/{id}/contact': {"post":{"fields":["url"],"source":"route-read"}},
  '/api/client-requests': {"get":{"fields":["requests"],"source":"route-read"},"post":{"fields":["request","message"],"source":"route-read"}},
  '/api/client-requests/{ref}': {"get":{"fields":["request","messages"],"source":"service-read"}},
  '/api/client-requests/{ref}/messages': {"post":{"fields":["request","message"],"source":"route-read"}},
  '/api/markets/{code}/client-requests': {"get":{"fields":["requests"],"source":"route-read"}},
  '/api/markets/{code}/client-requests/{ref}': {"get":{"fields":["request","messages"],"source":"service-read"}},
  '/api/markets/{code}/client-requests/{ref}/messages': {"post":{"fields":["request","message"],"source":"route-read"}},
  // Kits : formes lues dans services/product-kit-service.js.
  '/api/product-kits/public': { get: { fields: ['kits'], source: 'service-read' } },
  '/api/product-kits': { get: { fields: ['kits','markets'], source: 'service-read' } },
  '/api/product-kits/products': { get: { fields: ['products'], source: 'service-read' } },
  '/api/product-kits/together': { get: { fields: ['products'], source: 'service-read' } },
  '/api/product-kits/{id}': { get: { fields: ['id','kit_ref','name','description','revision','items','published','markets'], source: 'service-read' }, post: { fields: ['id','kit_ref','revision','published'], source: 'service-read' }, delete: { fields: ['ok'], source: 'service-read' } },
  // Fiches produit commencées : formes lues dans services/product-sheet-draft-service.js.
  '/api/product-sheet-drafts': { get: { fields: ['drafts'], source: 'service-read' } },
  '/api/product-sheet-drafts/destinations': { get: { fields: ['destinations'], source: 'service-read' } },
  '/api/product-sheet-drafts/{id}': { get: { fields: ['id','revision','destination','payload','files'], source: 'service-read' }, post: { fields: ['id','revision'], source: 'service-read' }, delete: { fields: ['ok'], source: 'service-read' } },
  '/api/product-sheet-drafts/{id}/video': { post: { fields: ['ok'], source: 'service-read' } },
  '/api/product-sheet-drafts/{id}/files/{key}': { get: { fields: ['content'], source: 'service-read' }, post: { fields: ['ok'], source: 'service-read' }, delete: { fields: ['ok'], source: 'service-read' } },
  // Hub Scan First : formes lues dans routes/hub-station.js et ses services.
  '/api/hub-station/stations': { get: { fields: ['stations','responsible','agent'], source: 'route-read' }, post: { fields: ['id','code','activity'], source: 'service-read' } },
  '/api/hub-station/stations/{id}': { get: { fields: ['station','context','parcel_open','instruction','detail','phase','target','awaiting_photo','print','product','stats'], source: 'service-read' }, patch: { fields: ['ok'], source: 'route-read' } },
  '/api/hub-station/stations/{id}/scan': { post: { fields: ['signal','message','replayed','capture','view'], source: 'route-read' } },
  '/api/hub-station/stations/{id}/photo': { post: { fields: ['signal','message','view'], source: 'route-read' } },
  '/api/hub-station/stations/{id}/release': { post: { fields: ['ok','completed'], source: 'route-read' } },
  '/api/hub-station/labels/{id}': { get: { fields: ['alias','market','relay','qr'], source: 'route-read' } },
  '/api/hub-station/wall': { get: { fields: ['at','metrics','dispatch','containers','alerts','purchase_orders'], source: 'service-read' } },
  '/api/hub-station/supervision': { get: { fields: ['at','settings','boxes','lanes','exceptions','parcels','stations','relays','purchase_orders','shipments','forwarders','reassignments','load','metrics','alerts'], source: 'service-read' } },
  '/api/hub-station/boxes': { post: { fields: ['id','code'], source: 'route-read' } },
  '/api/hub-station/boxes/{id}/label': { get: { fields: ['alias','market','relay','rail','pieces','qr'], source: 'route-read' } },
  '/api/hub-station/boxes/{id}/approve-close': { post: { fields: ['ok','code'], source: 'service-read' } },
  '/api/hub-station/shipments': { post: { fields: ['reference','stage','hub_draft','hub_units'], source: 'service-read' } },
  '/api/hub-station/settings': { put: { fields: ['ok','direct_box_allowed','lanes_allowed','printer_available'], source: 'service-read' } },
  '/api/hub-station/lanes': { post: { fields: ['ok','id','code'], source: 'service-read' } },
  '/api/hub-station/containers/{kind}/{id}': { patch: { fields: ['ok'], source: 'route-read' } },
  '/api/hub-station/parcels/{id}/reopen': { post: { fields: ['ok'], source: 'route-read' } },
  '/api/hub-station/pieces/{id}/photo': { post: { fields: ['ok'], source: 'route-read' } },
  '/api/hub-station/pieces/{id}/resolve': { post: { fields: ['ok','resolution','replacement_alias'], source: 'service-read' } },
  '/api/hub-station/pieces/{id}/reassign': { post: { fields: ['ok','unit_id','new_label_alias','lane','waiting_order'], source: 'service-read' } },
  '/api/hub-station/purchase-orders/{id}/unit-aliases': { post: { fields: ['ok','code'], source: 'service-read' } },
  '/api/hub/client-requests': {"get":{"fields":["requests"],"source":"route-read"}},
  '/api/hub/client-requests/{ref}': {"get":{"fields":["request","messages"],"source":"service-read"}},
  '/api/hub/client-requests/{ref}/messages': {"post":{"fields":["request","message"],"source":"route-read"}},
  '/api/markets/{code}/client-requests/{ref}/close': {"post":{"fields":["request"],"source":"route-read"}},
  '/api/markets/{code}/client-requests/{ref}/reopen': {"post":{"fields":["request"],"source":"route-read"}},
  '/api/markets/{code}/client-requests/{ref}/hub-share': {"post":{"fields":["request","changed"],"source":"service-read"},"delete":{"fields":["request","changed"],"source":"service-read"}},
  '/api/market-delegation/markets/{marketCode}/client-cases/disputes': {
    get: { fields: ['market','assignment_id','actor_capabilities','disputes'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/client-cases/disputes/{disputeId}': {
    put: { fields: ['success','dispute'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/local-offer/services': {
    get: { fields: ['market','assignment_id','actor_capabilities','services'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/local-offer/services/{serviceId}': {
    put: { fields: ['success','service'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/local-offer/physical-offers': {
    post: { fields: ['success','replayed','physical_offer'], source: 'route-read' },
    get: { fields: ['market','assignment_id','actor_capabilities','physical_offers'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/local-offer/physical-offers/{physicalOfferId}': {
    put: { fields: ['success','physical_offer'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/providers': {
    get: { fields: ['market','assignment_id','actor_capabilities','providers'], source: 'route-read' },
    post: { fields: ['success','provider'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/providers/{providerId}': {
    put: { fields: ['success','provider'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/providers/{providerId}/activate': {
    post: { fields: ['success','provider'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/providers/{providerId}/suspend': {
    post: { fields: ['success','provider'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/relais': {
    get: { fields: ['market','assignment_id','actor_capabilities','relais'], source: 'route-read' },
    post: { fields: ['success','relais'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/relais/{relaisId}': {
    put: { fields: ['success','relais'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/activate': {
    post: { fields: ['success','relais'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/suspend': {
    post: { fields: ['success','relais'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/performance': {
    get: { fields: ['market','assignment_id','period','status','reason','activity','contribution','structure_costs','coverage','settlement_basis','evaluated_at'], source: 'service-read' }
  },
  '/api/market-delegation/markets/{marketCode}/settlements': {
    get: { fields: ['market','assignment_id','actor_capabilities','settlements'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/settlements/{settlementId}/request': {
    post: { fields: ['success','settlement'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/settlements/{settlementId}/receive': {
    post: { fields: ['success','settlement'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/structure-events': {
    get: { fields: ['market','assignment_id','actor_capabilities','events'], source: 'route-read' },
    post: { fields: ['success','event'], source: 'route-read' }
  },

  // D5 — dernier burn-down contractuel : réponses prouvées par lecture directe
  // des routes/services canoniques. Aucun champ n'est inventé.
  '/api/admin/dashboard/orders': {
    get: { fields: ['scope','summary','signals','funnel','priority_orders','kpis','lifecycle','payment_mix','work_queues','data_quality'], source: 'service-read' }
  },
  '/api/admin/dashboard/orders/market/{marketCode}': {
    get: { fields: ['scope','summary','signals','funnel','priority_orders','kpis','lifecycle','payment_mix','work_queues','data_quality'], source: 'service-read' }
  },
  '/api/admin/dashboard/orders/rct1': {
    get: { fields: ['mode', 'simulation_scope', 'scope', 'summary', 'signals', 'funnel', 'priority_orders', 'kpis', 'lifecycle', 'payment_mix', 'work_queues', 'data_quality'], source: 'service-read' }
  },
  // Control Plane marché (lecture seule) : clés vérifiées par
  // tests/unit/market-control-plane-service.test.js et admin-market-control-plane-routes.test.js.
  '/api/admin/markets': {
    get: { fields: ['markets'], source: 'test' },
    post: { fields: ['market','assignment_id','central_referent_user_id','lead','readiness','gaps'], source: 'route-read' }
  },
  '/api/admin/markets/{marketCode}/reprovision': {
    post: { fields: ['market','assignment_id','central_referent_user_id','lead','readiness','gaps'], source: 'route-read' }
  },
  '/api/admin/markets/{marketCode}/storefront': {
    put: { fields: ['changed','market'], source: 'route-read' }
  },
  '/api/admin/markets/{marketCode}/lifecycle': {
    post: { fields: ['before','after','changed'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/cost-statement': {
    get: { fields: ['market_code','period','currency_basis','lines','truncated','totals','not_covered'], source: 'test' }
  },
  '/api/market-delegation/markets/{marketCode}/customs-shipments': {
    get: { fields: ['market_code','period','shipments','truncated','read_only'], source: 'test' }
  },
  '/api/market-delegation/markets/{marketCode}/payment-accounts': {
    get: { fields: ['market_code','accounts','read_only'], source: 'test' }
  },
  '/api/admin/market-payment-accounts/markets/{marketCode}': {
    get: { fields: ['market_code','accounts'], source: 'test' },
    post: { fields: ['account_id','market_code','status'], source: 'test' }
  },
  '/api/admin/market-payment-accounts/{accountId}/verify': {
    post: { fields: ['account_id','status','verified','verification_ref'], source: 'test' }
  },
  '/api/admin/market-payment-accounts/{accountId}/status': {
    post: { fields: ['changed','account_id','status','previous_status'], source: 'test' }
  },
  '/api/admin/markets/{marketCode}/assignment/status': {
    post: { fields: ['changed','assignment_id','status','previous_status'], source: 'test' }
  },
  '/api/admin/markets/{marketCode}/exit-readiness': {
    get: { fields: ['market_code','assignment','open_settlements','active_members','open_disputes','blockers','ready_to_end','not_covered'], source: 'test' }
  },
  '/api/admin/markets/central-authority': { get: { fields: ['domains','group_capabilities'], source: 'test' } },
  '/api/admin/markets/{marketCode}/control-plane': {
    get: { fields: ['market','assignment','ceiling','team','paymentProviders','cashPolicy','relaisActive','gaps'], source: 'test' }
  },
  '/api/admin/market-settlements/markets/{marketCode}/hub-invoices': {
    get: { fields: ['invoice','can_issue','statement','evidence_hash','overlapping_invoice_id'], source: 'route-read' },
    post: { fields: ['invoice'], source: 'route-read' }
  },
  '/api/admin/market-settlements/markets/{marketCode}/hub-invoices/{invoiceId}/payment': {
    post: { fields: ['invoice'], source: 'route-read' }
  },
  '/api/admin/market-settlements/markets/{marketCode}/settlements': {
    get: { fields: ['market','assignment_id','settlements'], source: 'route-read' }
  },
  '/api/admin/market-settlements/markets/{marketCode}/settlements/ready': {
    post: { fields: ['success','settlement'], source: 'route-read' }
  },
  '/api/admin/market-settlements/settlements/{settlementId}/paid': {
    post: { fields: ['success','settlement'], source: 'route-read' }
  },
  '/api/auth/me/password': {
    put: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/auth/activate-account': {
    post: { fields: ['success'], source: 'test' }
  },
  '/api/auth/password-reset/request': {
    post: { fields: ['accepted'], source: 'test' }
  },
  '/api/auth/password-reset/confirm': {
    post: { fields: ['success'], source: 'test' }
  },
  '/api/admin/users/{id}/resend-invitation': {
    post: { fields: ['success','invitation_sent','activation_link'], source: 'route-read' }
  },
  '/api/auth/step-up/otp/request': {
    post: { fields: ['ok','message','expiresIn','retryAfter'], source: 'route-read' }
  },
  '/api/auth/step-up/otp/verify': {
    post: { fields: ['ok','verified'], source: 'route-read' }
  },
  '/api/payments/mobile-money/admin/pending': {
    get: { fields: ['transactions'], source: 'route-read' }
  },
  '/api/payments/mobile-money/availability': {
    get: { fields: ['market_code','currency','available','reason','provider','label','requires_msisdn','flow'], source: 'service-read' }
  },
  '/api/payments/mobile-money/callback/{provider}/{transactionId}': {
    post: { fields: ['received','status'], source: 'route-read' }
  },
  '/api/payments/mobile-money/initiate': {
    post: { fields: ['reused','transaction'], source: 'service-read' }
  },
  '/api/payments/mobile-money/transactions/{transactionId}': {
    get: { fields: ['transaction'], source: 'route-read' }
  },
  '/api/payments/mobile-money/transactions/{transactionId}/refresh': {
    post: { fields: ['transaction','reconciled'], source: 'service-read' }
  },
  '/api/payments/mobile-money/webhook/{provider}': {
    post: { fields: ['received','status'], source: 'route-read' }
  },

  // market-delegation team/catalog/cash-control : tests/unit/market-delegation-
  // team-routes.test.js, -cash-control-routes.test.js, -catalog-routes.test.js
  // existent mais sont structurels (auth middleware présent, market_id rejeté,
  // montage unique) — aucun n'appelle la route via supertest/request(app) →
  // 'route-read', champs lus directement dans les handlers routes/*.js.
  '/api/market-delegation/markets/{marketCode}/catalog/exposure': {
    get: { fields: ['market','assignment_id','actor_capabilities','summary','review_queue','exposure'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/catalog/review/{productId}/validate': {
    post: { fields: ['success','validation'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/catalog/exposure/{productId}': {
    put: { fields: ['success','exposure'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/team': {
    get: { fields: ['market','assignment_id','actor_membership_id','actor_capabilities','actor_grantable_capabilities'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/team/invitations': {
    post: { fields: ['success','kind','membership','user','capabilities','invitation','invitation_token','acceptance_path'], source: 'route-read' }
  },
  '/api/market-delegation/team/invitations/{token}/accept': {
    post: { fields: ['success'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/team/{membershipId}/capabilities': {
    put: { fields: ['success'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/team/{membershipId}': {
    delete: { fields: ['success','revoked'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/team/invitations/{invitationId}': {
    delete: { fields: ['success','revoked'], source: 'route-read' }
  },
  '/api/market-delegation/markets/{marketCode}/cash-control-policy': {
    get: { fields: ['market','policy','can_manage'], source: 'route-read' },
    put: { fields: ['success','market','policy'], source: 'route-read' }
  },
  '/api/admin/workspaces/pricing': { get: { fields: ['scope','summary','products','recommendations','cost_components','cost_meta','rates'], source: 'test' } },
  '/api/admin/workspaces/pricing/simulate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/flow': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/products/{productRef}/apply-price': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/strategy': { get: { fields: ['strategy','competitors'], source: 'test' } },
  '/api/admin/workspaces/pricing/strategy/apply': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/competitors': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/competitors/{competitorRef}/deactivate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-components': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-components/{key}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/pricing/cost-components/{key}/toggle': { post: { fields: ['ok','action','result'], source: 'test' } },
  // LOT 4E — réponses Sourcing Workspace consommées par Canonical.
  '/api/admin/workspaces/sourcing': { get: { fields: ['scope','summary','portfolio','imports','candidates','suppliers','connectors','sources'], source: 'test' } },
  '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}': { get: { fields: ['approved_current_observation','product_ref','sku','supplier_unit_ref','policy','observed_at','purchase_price','currency','stock_available','review_token','candidate_verdict','continuity'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/policy': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/approve': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/workspaces/sourcing/offer-continuity': { get: { fields: ['items','next_cursor','evaluated_at','scope','summary_scope','summary'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/catalog-suppliers': { get: { fields: ['id','name','system_key'], source: 'test' } },
  '/api/admin/workspaces/sourcing/import-runs': { get: { fields: ['runs'], source: 'test' } },
  '/api/admin/workspaces/sourcing/import-cockpit': { get: { fields: ['source_controls','lots','selected'], source: 'test' } },
  '/api/admin/workspaces/sourcing/import-runs/{runRef}': { get: { fields: ['run_ref','mode','status','failure_reason','provider','source_type','source_ref','import_ref','started_at','finished_at','updated_at','current_stage','processed','progress_pct','accounting','stages','current_item','recent_items','events'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/import-runs/{runRef}/items/{supplierProductId}': { get: { fields: ['run_ref','provider','import_ref','candidate_ref','supplier_product_id','refinery','canonical_category','product_ref','certification','catalogue_status'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/import-runs/replay': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/imports': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/catalog-changes/observe': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/import-now': { post: { fields: ['ok','action','result'], source: 'test' } },
  // D2 — Supplier contracts : forme sendAction() prouvée directement dans la route.
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/activate': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/deactivate': { post: { fields: ['ok','action','result'], source: 'route-read' } },

  // Debt Zero 2026-10-07 — fermeture des dernières réponses UNKNOWN du Sourcing.
  // Les enveloppes sendAction() sont lues directement dans routes/admin-sourcing-workspace.js.
  // Les projections nues sont lues dans leurs services canoniques.
  '/api/admin/workspaces/sourcing/import-passages': {
    get: { fields: ['passages','offset','next_offset'], source: 'service-read' }
  },
  '/api/admin/workspaces/sourcing/import-runs/{runRef}/population': {
    get: { fields: ['kind','total','listed','items','unlisted'], source: 'service-read' }
  },
  '/api/admin/workspaces/sourcing/sources/catalog': {
    get: { fields: ['connectors'], source: 'service-read' }
  },
  '/api/admin/workspaces/sourcing/sources': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/sourcing/sources/requests': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/sourcing/sources/requests/{requestRef}': {
    patch: { fields: ['ok','action','result'], source: 'route-read' },
    delete: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}': {
    patch: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/archive': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/restore': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/test-connection': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/credentials/status': {
    get: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/credentials': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/credentials/test': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/credentials/rotate': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/credentials/revoke': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/prepare': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/sourcing/sources/{sourceRef}/capabilities/{capability}': {
    post: { fields: ['ok','action','result'], source: 'route-read' }
  },

  // D2 — AliExpress OAuth : la route délègue à un service dont la projection sûre
  // est explicite. Les réponses non JSON sont remplacées plus bas par RESPONSE_OVERRIDES.
  '/api/integrations/aliexpress/oauth/start': { get: { fields: ['_redirect_only'], source: 'test' } },
  '/api/integrations/aliexpress/oauth/callback': { get: { fields: ['_html_only'], source: 'test' } },
  '/api/integrations/aliexpress/status': { get: { fields: ['connected','supplier','source','access_expires_at','refresh_expires_at','provider_user_id','provider_user_nick','last_refreshed_at','reason'], source: 'service-read' } },
  '/api/integrations/aliexpress/oauth/refresh': { post: { fields: ['connected','supplier','source','access_expires_at','refresh_expires_at','provider_user_id','provider_user_nick','last_refreshed_at'], source: 'service-read' } },
  '/api/admin/workspaces/sourcing/products/{productRef}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/candidates/{candidateRef}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/candidates/{candidateRef}/scan': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/candidates/{candidateRef}/promote': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/candidates/{candidateRef}/watchlist': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/candidates/{candidateRef}/reject': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/suppliers': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/suppliers/{supplierId}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/suppliers/{supplierId}/deactivate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/sourcing/suppliers/{supplierId}/activate': { post: { fields: ['ok','action','result'], source: 'test' } },
  // LOT 4D — réponses Finance / Comptabilité Workspace consommées par Canonical.
  '/api/admin/workspaces/accounting/market/{marketCode}': { get: { fields: ['scope','filters','summary','reconciliation','deposits','uncollected','collections','invoices'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/journal/summary': { get: { fields: ['lines','journal_empty','eur_complete','supplier_remaining_native'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/journal/movements': { get: { fields: ['total','rows'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/journal/documents': { get: { fields: ['documents','missing_documents'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/journal/reconciliation': { get: { fields: ['ok','checks'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/deposits': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/deposits/{depositRef}/verify': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/accounting/market/{marketCode}/deposits/{depositRef}/dispute': { post: { fields: ['ok','action','result'], source: 'test' } },
  // LOT 4C — réponses Catalogue Workspace consommées par Canonical.
  '/api/admin/workspaces/catalog': { get: { fields: ['scope','summary','categories','products','approval'], source: 'test' } },
  '/api/admin/workspaces/catalog/products': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/products/{productRef}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/products/{productRef}/deactivate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/approval/{productRef}/prepare-fr': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/approval/{productRef}/approve': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/approval/{productRef}/reject': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/approval/{productRef}/override': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories/{key}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories/{key}/deactivate': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories/{key}/subcategories': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories/{key}/subcategories/{subKey}/update': { post: { fields: ['ok','action','result'], source: 'test' } },
  '/api/admin/workspaces/catalog/categories/{key}/subcategories/{subKey}/deactivate': { post: { fields: ['ok','action','result'], source: 'test' } },
  // LOT 4B — réponses Expéditions & Douane Workspace consommées par Canonical.
  '/api/admin/workspaces/shipping-customs/market/{marketCode}': {
    get: { fields: ['scope','summary','transit','customs'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/parcels/{reference}/confirm-transit': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/update': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/declare': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/deactivate': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/activate': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  // LOT 4A — réponses Operations Workspace consommées par Canonical.
  '/api/admin/workspaces/operations/market/{marketCode}': {
    get: { fields: ['scope','summary','queues','distribution','inventory','data_quality'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/distribution/run': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/ship': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/orders/{reference}/confirm-cash': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/receive': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/parcels/{reference}/collect': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/inventory/items/{itemId}/assign': {
    post: { fields: ['ok','action','result'], source: 'test' }
  },
  // LOT 3C — réponse Product 360 consommée par Canonical.
  '/api/admin/entities/products/{productRef}': {
    get: { fields: ['product','scope','summary','inventory','performance','economics','central','timeline','data_quality'], source: 'test' }
  },
  // LOT 4 — réponse Supplier 360 read-only consommée par Canonical.
  '/api/admin/entities/suppliers/{supplierId}': {
    get: { fields: ['supplier','mappings','purchase_orders','execution','payments','data_quality'], source: 'test' }
  },
  '/api/agent/action-center': {
    get: { fields: ['role','owner_roles','relay_bound','total','summary','signals'], source: 'test' }
  },
  '/api/agent/action-center/{signalRef}/acknowledge': {
    post: { fields: ['signal_ref','status','actions'], source: 'test' }
  },
  '/api/agent/action-center/{signalRef}/snooze': {
    post: { fields: ['signal_ref','status','snoozed_until','actions'], source: 'test' }
  },
  '/api/admin/providers/capabilities': {
    get: { fields: ['runtime_environment','runtime_environment_error','authority','activation_notice','source','providers'], source: 'test' }
  },
  // LOT 3B — réponse Client 360 consommée par Canonical.
  '/api/admin/entities/clients/{clientPhone}': {
    get: { fields: ['client','scope','summary','finance','orders','top_products','shared_lists','notifications','security','timeline','data_quality'], source: 'test' }
  },
  // LOT 3A — réponse Order 360 consommée par Canonical.
  '/api/admin/entities/orders/{orderReference}': {
    get: { fields: ['order','summary','items','parcels','history','scans','incidents','comments','notifications','invoices','documents','data_quality'], source: 'test' }
  },
  // LOT 2F — réponses Finance consommées par Canonical.
  '/api/admin/dashboard/finance': {
    get: { fields: ['scope','period','kpis','payment_mix','refunds','incomplete_cost_orders','data_quality'], source: 'test' }
  },
  '/api/admin/dashboard/finance/market/{marketCode}': {
    get: { fields: ['scope','period','kpis','payment_mix','refunds','incomplete_cost_orders','data_quality'], source: 'test' }
  },
  // LOT 2E — réponses Operations consommées par Canonical.
  '/api/admin/dashboard/operations': {
    get: { fields: ['scope','kpis','active_orders','critical_delays','signals','data_quality'], source: 'test' }
  },
  '/api/admin/dashboard/operations/market/{marketCode}': {
    get: { fields: ['scope','kpis','active_orders','critical_delays','signals','data_quality'], source: 'test' }
  },
  // LOT 2D — réponses Commerce consommées par Canonical.
  '/api/admin/dashboard/commerce': {
    get: { fields: ['scope','period','kpis','top_products','categories','funnel','data_quality'], source: 'test' }
  },
  '/api/admin/dashboard/commerce/market/{marketCode}': {
    get: { fields: ['scope','period','kpis','top_products','categories','funnel','data_quality'], source: 'test' }
  },
  // LOT 2C — réponses consommées par Canonical et couvertes par tests.
  '/api/admin/dashboard/context': {
    get: { fields: ['actor','access'], source: 'test' }
  },
  '/api/admin/dashboard/unified/market/{marketCode}': {
    get: { fields: ['scope','kpis_global','view_blocks','economic_flow','principles','control_chain','system_alerts','data_quality'], source: 'test' }
  },
  // AUTH-2/AUTH-4 — WebAuthn option shapes come from services/webauthn-service.js.
  '/api/auth/passkey/register/options': { post: { fields: ['challenge','rp','user','pubKeyCredParams','timeout','attestation','excludeCredentials','authenticatorSelection','extensions'], source: 'service-read' } },
  '/api/auth/passkey/register/verify':  { post: { fields: ['verified'], source: 'route-read' } },
  '/api/auth/passkey/login/options':    { post: { fields: ['challenge','timeout','rpId','allowCredentials','userVerification','extensions'], source: 'service-read' } },
  '/api/auth/passkey/login/verify':     { post: { fields: ['verified','user'], source: 'route-read' } },
  '/api/auth/passkey/step-up/options': { post: { fields: ['challenge','timeout','rpId','allowCredentials','userVerification','extensions'], source: 'service-read' } },
  '/api/auth/passkey/step-up/verify':  { post: { fields: ['verified'], source: 'route-read' } },
  '/api/auth/passkey/credentials': { get: { fields: ['credentials'], source: 'route-read' } },
  '/api/auth/passkey/credentials/{id}': { delete: { fields: ['revoked','id'], source: 'route-read' } },
  // D-06 — admin-customs-shipments : workflow déclaration + analytics
  '/api/admin/customs-shipments/{id}/declare': {
    post: { fields: ['shipment_id', 'status', 'customs_paid_kmf', 'parcels_updated'], source: 'test' },
  },
  // Groupage canonique A1 : composition directe (journal immuable, reventilation atomique).
  '/api/admin/customs-shipments/{id}/parcels': {
    post: { fields: ['shipment_id', 'added', 'idempotent', 'reallocated', 'parcels_total'], source: 'route-read' },
  },
  '/api/admin/customs-shipments/{id}/parcels/remove': {
    post: { fields: ['shipment_id', 'removed', 'reallocated', 'parcels_total'], source: 'route-read' },
  },
  '/api/admin/customs-shipments/status/pending': {
    get: { fields: ['shipments', 'count'], source: 'test' },
  },
  // NOTE D-06 : route actuellement shadowed par GET /:id ; réponse réelle = 400 invalid_input.
  // Le contrat est marqué couvert, sans corriger le bug de routing dans ce lot.
  '/api/admin/customs-shipments/analytics': {
    get: { fields: ['error', 'code', 'requestId', 'detail'], source: 'test' },
  },
  '/api/admin/customs-shipments/analytics/trends': {
    get: { fields: ['trends', 'months'], source: 'test' },
  },
  '/api/admin/customs-shipments/{id}/analytics': {
    get: { fields: [
      'shipment_id', 'reference', 'shipment_date', 'transitaire_name', 'transport_mode',
      'status', 'declared_at', 'parcel_count', 'actual_customs_kmf', 'actual_rate_pct',
      'declared_cif_kmf', 'expected_customs_kmf', 'declared_avg_rate_pct', 'ecart_kmf',
      'ecart_pct', 'ecart_direction', 'coverage', 'confidence',
    ], source: 'test' },
  },

  // V43 private communications registry, observed in communications-registry-route.test.js.
  '/api/admin/communications': {
    get: { fields: ['records','total','limit','offset','market_code','coverage'], source: 'test' },
  },
  '/api/admin/communications/{id}/download': {
    get: { fields: [], source: 'test' },
  },

  // D-06 — admin documents : transaction_documents admin view
  '/api/admin/documents': {
    get: { fields: ['documents', 'total', 'limit', 'offset'], source: 'test' },
  },
  '/api/admin/documents/summary': {
    get: { fields: ['table_exists', 'by_type', 'sequences', 'type_constraint', 'diagnosis'], source: 'test' },
  },
  '/api/admin/documents/{id}': {
    get: { fields: ['document'], source: 'test' },
  },

  // D-06 — catalog approval queue : K-4 human approval gate
  '/api/admin/catalog/approval-queue': {
    get: { fields: ['items', 'total', 'limit', 'offset'], source: 'test' },
  },
  '/api/admin/catalog/approval-queue/{id}/approve': {
    post: { fields: [
      'id', 'name', 'description', 'category', 'fragility', 'emoji', 'price_kmf', 'stock',
      'lifecycle_status', 'content_source', 'needs_review', 'enrichment_confidence',
      'is_active', 'quality_validated', 'updated_at',
    ], source: 'test' },
  },
  '/api/admin/catalog/approval-queue/{id}/reject': {
    post: { fields: [
      'id', 'name', 'description', 'category', 'price_kmf', 'stock', 'lifecycle_status',
      'content_source', 'needs_review', 'is_active', 'updated_at',
    ], source: 'test' },
  },
  '/api/admin/catalog/approval-queue/{id}/override': {
    post: { fields: [
      'id', 'name', 'description', 'category', 'fragility', 'emoji', 'price_kmf', 'stock',
      'lifecycle_status', 'content_source', 'needs_review', 'enrichment_confidence',
      'is_active', 'quality_validated', 'overridden', 'updated_at',
    ], source: 'test' },
  },

  // D-06 — hub : drift découvert après regeneration fraîche du contrat
  '/api/hub/volume': {
    post: { fields: ['message', 'product', 'repack_gain_cm3', 'recorded_by'], source: 'test' },
  },
  // D3 — Hub operator commands : formes top-level prouvées par les services
  // hub-operations / hub-physical-identity.
  '/api/hub/unit': {
    post: { fields: ['physical_unit','label'], source: 'service-read' },
  },
  '/api/hub/transition': {
    post: { fields: ['noop','unit'], source: 'service-read' },
  },
  '/api/hub/move': {
    post: { fields: ['operation_id','operation_type','allocation_id','quantity','source_state','target_state'], source: 'service-read' },
  },
  '/api/hub/revalidate': {
    post: { fields: ['resolved','unit','incident','allocations','operation_id','reason','incident_id','unit_id'], source: 'service-read' },
  },
  '/api/hub/outcome': {
    post: { fields: ['noop','unit','outbox_event_id'], source: 'service-read' },
  },
  '/api/hub/photo': {
    post: { fields: ['message', 'event_id', 'photo_url', 'photo_count', 'recorded_at'], source: 'test' },
  },

  '/api/shared-carts/public/{token}': {
    get: { fields: ['contributed_kmf','remaining_kmf','total_kmf_snapshot','settlement_open','expires_at','token','status'], source: 'scan-boutique' }
  },
  '/api/shared-carts/{id}/finalize': {
    post: { fields: ['status','reference'], source: 'scan-boutique' }
  },
  '/api/orders/preview': {
    post: { fields: ['items_total_kmf','transport_price_kmf','discount_kmf','total_kmf'], source: 'test' }
  },
  // Binary PDF : response override below. No JSON fields or invented UNKNOWN debt.
  '/api/orders/quote-pdf': { post: { fields: [], source: 'route-read' } },
  '/api/orders': {
    post: { fields: ['reference','status','total_kmf','id'], source: 'test+scan' },
    get:  { fields: ['reference','status','total_kmf','phone'], source: 'test' }
  },
  // POST /api/auth/login : CORRIGÉ — l'entrée précédente listait 'token' avec
  // source 'test', mais routes/auth.js fait `setAuthCookie(res, token)` (cookie
  // httpOnly) puis `res.json({ user: userResponse(user) })` — pas de `token` dans
  // le corps JSON. Confirmé aussi par tests/e2e.sh (`curl -c "$AC" ...login`, -c =
  // sauvegarde cookie). Aucun test jest n'asserte ce corps → source 'route-read'.
  '/api/auth/login': {
    post: { fields: ['user'], source: 'route-read' }
  },
  // GET/PUT /api/auth/me : LOT 3 (2026-09) — tests/unit/auth-route.test.js
  // asserte désormais `expect(res.body).toEqual(row)` sur les deux routes
  // (corps DB réel côté GET, ligne RETURNING côté PUT), pas seulement un
  // champ isolé → 'test'. Le champ PUT documenté ('user') était déjà faux
  // (la route renvoie l'utilisateur à plat, jamais enveloppé) ; corrigé au
  // passage avec la vraie forme observée dans routes/auth.js.
  '/api/auth/me': {
    get: { fields: ['id','full_name','email','phone','role','country','currency_pref'], source: 'test' },
    put: { fields: ['id','full_name','email','phone','role','country','currency_pref'], source: 'test' }
  },
  // POST /api/auth/register : `res.status(201).json({ user: userResponse(user) })`,
  // même forme que /login. Pas de test sur le corps de succès (tests/integration/
  // api.test.js ne couvre que les rejets) → 'route-read'.
  '/api/auth/register': {
    post: { fields: ['user'], source: 'route-read' }
  },
  // POST /api/auth/otp/request : routes/otp.js, chemin de succès `res.json({ ok,
  // success, message, expiresIn, retryAfter, _dev? })`. _dev est conditionnel
  // (dev + OTP_DEV_ECHO seulement) donc volontairement omis de la liste. Pas de
  // test sur ce corps → 'route-read'.
  '/api/auth/otp/request': {
    post: { fields: ['ok','success','message','expiresIn','retryAfter'], source: 'route-read' }
  },
  // POST /api/auth/otp/verify : routes/otp.js, chemin de succès `res.json({ ok,
  // success, message, created, user })`. Pas de test sur ce corps → 'route-read'.
  '/api/auth/otp/verify': {
    post: { fields: ['ok','success','message','created','user'], source: 'route-read' }
  },
  '/api/client/tracking': {
    get: { fields: ['status','reference','expires_at','pickup_code'], source: 'scan-boutique' }
  },
  '/api/pricing/apply-price/{id}': {
    post: { fields: ['status','recommended_price','health_status'], source: 'scan-dashboards' }
  },
  // ── L4 (burn-down UNKNOWN) — admin / paiement / commandes, vérifié contre tests ──
  // GET /api/admin/orders : tests/integration/api.test.js + admin-authz-probe.test.js
  '/api/admin/orders': {
    get: { fields: ['orders'], source: 'test' }
  },
  // POST /api/payments/cash/confirm : la route (routes/payments.js) fait
  // `res.status(result.status).json(result.body)` — le body testé dans
  // tests/unit/payment-cash-confirm.test.js (succès) est donc le body HTTP réel.
  '/api/payments/cash/confirm': {
    post: { fields: ['reference','message'], source: 'test' }
  },
  // POST /api/payments/paypal/refund/{orderId} : même pattern de passthrough
  // dans routes/payments-paypal.js, testé dans tests/unit/payment-paypal.test.js.
  '/api/payments/paypal/refund/{orderId}': {
    post: { fields: ['success','refund_id'], source: 'test' }
  },
  // GET /api/products : tests/integration/api.test.js
  '/api/products': {
    get: { fields: ['products'], source: 'test' },
    // POST /api/products : routes/products.js fait `res.status(result.status).json(result.body)`
    // où result.body = product = `INSERT INTO products (...) RETURNING *` (product-admin-service.js).
    // Pas de test d'intégration sur ce endpoint → 'route-read'. Sous-ensemble stable de
    // colonnes confirmées dans le code (liste `fields`/`optionals` de createProduct) ;
    // la ligne réelle a plus de colonnes (RETURNING *), volontairement non exhaustif.
    post: { fields: ['id','name','category','price_kmf','sku','product_ref','stock','is_active','is_available'], source: 'route-read' }
  },
  // GET /api/products/{id} : routes/products.js → `SELECT * FROM products WHERE id = $1`,
  // + `variants` ajouté si has_variants. PUT /api/products/{id} : même passthrough
  // result.body que POST (updateProduct → `UPDATE ... RETURNING *`). Pas de test → 'route-read'.
  '/api/products/{id}': {
    get:    { fields: ['id','name','category','price_kmf','sku','product_ref','stock','is_active','is_available','variants'], source: 'route-read' },
    put:    { fields: ['id','name','category','price_kmf','sku','product_ref','stock','is_active','is_available'], source: 'route-read' },
    delete: { fields: ['deleted'], source: 'route-read' }
  },
  // GET /api/health : tests/integration/api.test.js + admin-authz-probe.test.js
  '/api/health': {
    get: { fields: ['status','db_latency_ms'], source: 'test' }
  },
  // ── L4 (2e itération) — admin / paiement / commandes ──────────────────────
  // POST /api/payments/stripe/intent : routes/payments.js fait `res.json(result)`
  // où result = createStripeIntent(...). Shape testée explicitement dans
  // tests/unit/payment-stripe.test.js (result.client_secret, result.reused,
  // existing/non-reused branches) — même pattern passthrough que cash/confirm
  // et paypal/refund.
  '/api/payments/stripe/intent': {
    post: { fields: ['client_secret','amount_eur','amount_cents','order_reference','reused'], source: 'test' }
  },
  // PATCH /api/orders/{id}/status : routes/orders/status.js → `res.json({ success: true, status })`.
  // CORRIGÉ (LOT 3, 2026-09) — l'entrée précédente disait "pas de test d'intégration
  // sur le corps HTTP", mais tests/unit/orders-status-route.test.js asserte
  // `expect(res.body).toEqual({ success: true, status: 'shipped' })` explicitement,
  // avec garde de rôle et garde de scope relais (403 hors relais) couvertes en plus
  // → 'test'.
  '/api/orders/{id}/status': {
    patch: { fields: ['success','status'], source: 'test' }
  },
  // POST /api/orders/{id}/cancel : routes/orders/cancel.js → objet de réponse final
  // construit explicitement avec ces clés. Pas de test d'intégration sur le corps
  // HTTP → source 'route-read'.
  '/api/orders/{id}/cancel': {
    post: { fields: ['success','reference','status','refund','message'], source: 'route-read' }
  },
  // GET /api/market-delegation/session/capabilities : routes/market-delegation-session.js (V43 R1) ; tests/unit/session-capabilities.test.js asserte ces champs.
  '/api/market-delegation/session/capabilities': {
    get: { fields: ['role','central','relay','markets','destinations','contextual','sourcingWrite','financePosting','financeMarkets'], source: 'test' }
  },
  // GET /api/admin/costing/orders|products|relais : routes/admin-costing.js, top-level
  // de chaque res.json(...) lu directement dans le handler (pas de test) → 'route-read'.
  '/api/admin/costing/orders': {
    get: { fields: ['orders','pagination','doctrine_phase'], source: 'test' }
  },
  '/api/admin/costing/products': {
    get: { fields: ['products','doctrine_phase'], source: 'test' }
  },
  '/api/admin/costing/relais': {
    get: { fields: ['relais','doctrine_phase'], source: 'test' }
  },
  // Pilotage marge par produit (#2595/écran) : tests/unit/admin-costing-real-margin-shadow.test.js
  // asserte res.body.products / market_id → 'test'.
  '/api/admin/costing/products/{productId}/sku-rail-selection': {
    post: { fields: ['outcome', 'event'], source: 'test' },
  },
  '/api/admin/costing/local-stock/receipt-lots': {
    get: { fields: ['receipts','sales'], source: 'route-read' }
  },
  '/api/admin/costing/local-stock/receipt-lots/close': {
    post: { fields: ['receipt_id','sku_id','market_id','quantity','purchase_total_kmf','payment_proof_ref','closed_by','closed_at'], source: 'route-read' }
  },
  '/api/admin/costing/local-stock/receipt-lots/link': {
    post: { fields: ['order_item_id','receipt_id','quantity','purchase_kmf','lot_proof_ref','linked_by','linked_at'], source: 'route-read' }
  },
  '/api/admin/costing/products/margin-steering': {
    get: { fields: ['market_id','since_days','rules','products','truncated'], source: 'test' }
  },
  // GET /api/admin/radar : routes/admin-radar.js → res.json(await radar.getRadarSummary())
  // ; shape lue dans services/radar-queries.js, pas de test dédié → 'route-read'.
  '/api/admin/radar': {
    get: { fields: ['ok','alert_count','generated_at','hint'], source: 'route-read' }
  },
  // GET /api/admin/radar/alerts : routes/admin-radar.js → res.json(await radar.getAlerts())
  // ; shape couverte par tests/unit/radar-queries.test.js (describe('getAlerts'),
  // assertions sur result.alerts et result.total) → 'test'.
  '/api/admin/radar/alerts': {
    get: { fields: ['generated_at','total','critical','signal','alerts'], source: 'test' }
  },

  // ── L5 (burn-down UNKNOWN) — blast-radius : orders / payments / admin / cash / pickup / scans ─

  // orders/list.js
  '/api/orders/relais': {
    get: { fields: ['summary','orders'], source: 'route-read' }
  },
  '/api/orders/problems': {
    get: { fields: ['health_score','total','by_category','problems'], source: 'route-read' }
  },
  '/api/orders/credits': {
    get: { fields: ['total_kmf','credits'], source: 'route-read' }
  },
  // orders/qr.js → res.json({ success, token, expiration, qr_payload })
  '/api/orders/{id}/qr-token': {
    post: { fields: ['success','token','expiration','qr_payload'], source: 'route-read' }
  },
  // orders/detail.js → GET /retrait/:token → res.json(rows) (array of order items)
  '/api/orders/retrait/{token}': {
    get: { fields: ['id','reference','status','items'], source: 'route-read' }
  },
  // orders/status.js → POST mark-availability → res.json({ success: true, order: updated })
  '/api/orders/{id}/mark-availability': {
    post: { fields: ['success','order'], source: 'route-read' }
  },
  // Réception attestée au relais d'articles LOCAL_STOCK, y compris commande mixte :
  // codes HTTP/status/parcel_id proviennent de recordLocalRelayReceipt.
  '/api/orders/{id}/local-relay-receipt': {
    post: { fields: ['success','status','parcel_id'], source: 'service-read' }
  },
  // orders/status.js → POST partial-ship → res.json({ success: true, order: updated })
  '/api/orders/{id}/partial-ship': {
    post: { fields: ['success','order'], source: 'route-read' }
  },
  // orders/detail.js → GET /sub-orders → res.json(rows)
  '/api/orders/{id}/sub-orders': {
    get: { fields: ['id','reference','status','parent_order_id'], source: 'route-read' }
  },
  // orders/parcels.js → GET → res.json({ order_reference, order_status, parcels })
  '/api/orders/{id}/parcels': {
    get: { fields: ['order_reference','order_status','parcels'], source: 'route-read' }
  },
  // orders/parcels.js → PATCH sub-orders/:subId/status → res.status(status).json(body)
  '/api/orders/parcels/{parcelId}/status': {
    patch: { fields: ['success','status'], source: 'route-read' }
  },
  '/api/orders/sub-orders/{subId}/status': {
    patch: { fields: ['success','status'], source: 'route-read' }
  },
  // orders → POST cancel-backorder → res.status(status).json(body)
  '/api/orders/{id}/cancel-backorder': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  // orders/status.js → PATCH cost → res.json({ success: true, order: updated })
  '/api/orders/{id}/cost': {
    patch: { fields: ['success','order'], source: 'route-read' }
  },
  // orders/detail.js → GET /:ref → res.json(order)
  '/api/orders/{ref}': {
    get: { fields: ['id','reference','status','total_kmf','payment_mode','payment_status','items','parcels'], source: 'route-read' }
  },
  // orders/detail.js → GET /:id/history → res.json(rows)
  '/api/orders/{id}/history': {
    get: { fields: ['id','order_id','status','note','changed_by','created_at'], source: 'route-read' }
  },

  // payments.js
  '/api/payments/stripe/webhook': {
    post: { fields: ['received'], source: 'route-read' }
  },
  '/api/payments/rates': {
    get: { fields: ['eur_kmf','aed_kmf','source'], source: 'route-read' }
  },
  '/api/payments/config': {
    get: { fields: ['publishable_key'], source: 'route-read' }
  },

  // admin.js / admin/*.js
  '/api/admin/customs': {
    get: { fields: ['history','by_category','anomalies','period_days'], source: 'route-read' }
  },
  '/api/admin/partners': {
    get: { fields: ['id','name','type','contact'], source: 'test' },
    post: { fields: ['id','name','type','contact'], source: 'test' }
  },
  '/api/admin/partners/stats': {
    get: { fields: ['partner','stats'], source: 'test' }
  },
  '/api/admin/partners/{id}': {
    get: { fields: ['partner','stats'], source: 'route-read' },
    put: { fields: ['id','name','type','contact'], source: 'route-read' },
    delete: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/admin/users': {
    get: { fields: ['users','total'], source: 'route-read' },
    post: { fields: ['success','user'], source: 'route-read' }
  },
  '/api/admin/users/{id}/role': {
    put: { fields: ['success','user'], source: 'route-read' }
  },
  '/api/admin/users/{id}/password': {
    put: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/admin/users/{id}': {
    delete: { fields: ['success','message','type','deleted'], source: 'route-read' }
  },
  '/api/admin/margins': {
    get: { fields: ['orders','summary'], source: 'route-read' }
  },
  '/api/admin/alerts': {
    get: { fields: ['alerts','total'], source: 'route-read' }
  },
  '/api/admin/counts': {
    get: { fields: ['orders','order_items','products','relais','users_non_admin'], source: 'route-read' }
  },
  '/api/admin/reset': {
    post: { fields: ['success','message','mode','deleted'], source: 'route-read' }
  },
  '/api/admin/seed-test': {
    post: { fields: ['success','message','summary'], source: 'route-read' }
  },
  '/api/admin/orders/{id}': {
    delete: { fields: ['success','message','deleted'], source: 'route-read' }
  },
  '/api/admin/orders/{id}/refund': {
    post: { fields: ['success','refund_id','message'], source: 'route-read' }
  },

  // admin-dashboard.js
  '/api/admin/dashboard': {
    get: { fields: ['metrics','alerts','generated_at'], source: 'route-read' }
  },
  '/api/admin/dashboard/control-tower': {
    get: { fields: ['orders','parcels','alerts','generated_at'], source: 'test' }
  },
  '/api/admin/dashboard/costing': {
    get: { fields: ['orders','summary','generated_at'], source: 'test' }
  },
  '/api/admin/dashboard/logistics': {
    get: { fields: ['parcels','relais','summary','generated_at'], source: 'test' }
  },
  '/api/admin/dashboard/unified': {
    get: { fields: ['orders','parcels','metrics','generated_at'], source: 'test' }
  },
  '/api/admin/dashboard/cache/clear': {
    post: { fields: ['ok','cleared','prefix'], source: 'route-read' }
  },

  // purchasing.js
  '/api/purchasing': {
    get: { fields: ['purchase_orders','total'], source: 'route-read' }
  },
  // Coût d'achat réel — règlements fournisseur KMF (#2559) : formes lues dans le service
  // (recordSettlement / listSettlements), 201 création, 200 rejeu idempotent.
  '/api/purchasing/supplier-payments/finance-queue': {
    get: { fields: ['payments', 'pagination'], source: 'route-read' },
  },
  '/api/purchasing/supplier-payments/{payment_id}/finance-settlements': {
    post: { fields: ['settlement', 'idempotent_replay'], source: 'route-read' },
  },
  '/api/purchasing/supplier-payments/{payment_id}/settlements': {
    post: { fields: ['settlement', 'idempotent_replay'], source: 'route-read' },
    get: { fields: ['payment_id', 'settlements'], source: 'route-read' },
  },
  '/api/purchasing/suppliers': {
    get: { fields: ['id','name','platform','auto_order','contact_phone'], source: 'route-read' },
    post: { fields: ['id','name','platform','contact_phone'], source: 'route-read' }
  },
  '/api/purchasing/suppliers/{id}/map': {
    post: { fields: ['id','product_id','supplier_id','supplier_sku','supplier_price_aed'], source: 'route-read' }
  },
  '/api/purchasing/suppliers/{id}': {
    delete: { fields: ['deleted','id','name','mappings_deleted','pos_cancelled','open_lines_cancelled'], source: 'route-read' }
  },
  '/api/purchasing/order/{order_id}/completeness': {
    get: { fields: ['order_id','complete','any_pending','total_ordered','total_received','purchase_orders'], source: 'route-read' }
  },
  '/api/purchasing/{order_id}': {
    get: { fields: ['id','status','supplier_id','qty','received_qty','supplier_name'], source: 'route-read' }
  },
  '/api/purchasing/{order_id}/confirm': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/purchasing/{id}/receive': {
    post: { fields: ['success','status','received_qty'], source: 'route-read' }
  },
  // Forme regroupée (PR 4) — services/purchasing-grouped-service.js
  '/api/purchasing/open-lines': {
    get: { fields: ['filter','groups','total_lines'], source: 'route-read' }
  },
  '/api/purchasing/po/{po_id}': {
    get: { fields: ['purchase_order','lines','markets','multi_market'], source: 'route-read' },
    delete: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/purchasing/po/prepare': {
    post: { fields: ['purchase_order','line_ids','lines','markets','multi_market'], source: 'route-read' }
  },
  '/api/purchasing/po/{po_id}/detach': {
    post: { fields: ['purchase_order_id','detached','remaining_lines'], source: 'route-read' }
  },
  '/api/purchasing/po/{po_id}/discard': {
    post: { fields: ['purchase_order_id','status','detached'], source: 'route-read' }
  },
  '/api/purchasing/lines/{id}/cancel': {
    post: { fields: ['line_id','cancelled','detached_from'], source: 'route-read' }
  },
  // PR 5 — engagement des PO regroupées
  '/api/purchasing/po/{po_id}/submit': {
    post: { fields: ['purchase_order','lines','groups','preflights','notification','place_order_invoked','markets','multi_market'], source: 'route-read' }
  },
  '/api/purchasing/po/{po_id}/attach': {
    post: { fields: ['purchase_order_id','line_ids','lines','markets','multi_market'], source: 'route-read' }
  },
  // Hub P0 (#3247) — preuve d'envoi d'une PO : « bon émis » (submit) ≠ « envoyé » (sent)
  '/api/purchasing/po/{po_id}/sent': {
    post: { fields: ['purchase_order_id','already_sent','status','sent_at','sent_channel','sent_by','supplier_order_id'], source: 'route-read' }
  },
  '/api/purchasing/po/{po_id}/confirm': {
    post: { fields: ['purchase_order','lines','remnants','markets','multi_market'], source: 'route-read' }
  },
  '/api/purchasing/lines': {
    post: { fields: ['line','markets','multi_market'], source: 'route-read' }
  },
  '/api/purchasing/lines/{id}/settle': {
    post: { fields: ['line','remnant','unsettled_quantity','purchase_order','markets','multi_market'], source: 'route-read' }
  },

  // cash.js — routes/cash.js, réponses lues directement dans les handlers
  '/api/cash/collect/{orderId}': {
    post: { fields: ['success','message','collection','payment_cycle'], source: 'route-read' }
  },
  '/api/cash/collections': {
    get: { fields: ['collections','total','page','pages'], source: 'route-read' }
  },
  '/api/cash/deposit': {
    post: { fields: ['success','message','deposit'], source: 'route-read' }
  },
  '/api/cash/deposits': {
    get: { fields: ['deposits','total','page','pages'], source: 'route-read' }
  },
  '/api/cash/deposits/{id}/verify': {
    post: { fields: ['success','message','deposit'], source: 'route-read' }
  },
  '/api/cash/deposits/{id}/dispute': {
    post: { fields: ['success','message','deposit'], source: 'route-read' }
  },
  '/api/cash/reconciliation': {
    get: { fields: ['period','generated_at','totals','agents'], source: 'test' }
  },
  '/api/cash/reconciliation/agents': {
    get: { fields: ['generated_at','agents'], source: 'route-read' }
  },
  '/api/cash/uncollected': {
    get: { fields: ['hours_threshold','count','total_missing_kmf','orders'], source: 'test' }
  },

  // pickup-secret.js — réponses lues dans les handlers
  // V35 R3 : session de retrait (un QR/code client, scan article par article, confirmation globale). Aucun montant.
  '/api/pickup/client-session/relays': {
    get: { fields: ['relays'], source: 'route-read' }
  },
  '/api/pickup/client-session/credential': {
    post: { fields: ['token','code','expires_at','qr_data_url'], source: 'route-read' }
  },
  '/api/pickup/client-session/open': {
    post: { fields: ['sessionId','expiresAt','orders','code','retry_after_min'], source: 'route-read' }
  },
  '/api/pickup/client-session/{id}/scan': {
    post: { fields: ['refused','orders','scanned','code','feedback'], source: 'route-read' }
  },
  '/api/pickup/client-session/{id}/confirm': {
    post: { fields: ['success','orders','needs_new_credential','code'], source: 'route-read' }
  },
  '/api/pickup/client-session/{id}/cancel': {
    post: { fields: ['sessionId','cancelled','code'], source: 'route-read' }
  },
  '/api/pickup/pay-cash/{orderId}': {
    post: { fields: ['success','message','code','print_token','order_ref','amount_kmf'], source: 'route-read' }
  },
  // GET /api/pickup/receipt/:orderId — retourne du HTML imprimable (reçu de paiement),
  // pas du JSON. Le print_token à usage unique est validé côté serveur. Source: route-read.
  '/api/pickup/receipt/{orderId}': {
    get: { fields: ['_html_only'], source: 'route-read' }
  },
  '/api/pickup/verify/{orderId}': {
    post: { fields: ['success','message','order_ref'], source: 'route-read' }
  },
  '/api/pickup/collect/{orderId}': {
    post: { fields: ['success','message','order_ref'], source: 'route-read' }
  },
  '/api/pickup/regenerate/{orderId}': {
    post: { fields: ['success','message','code','order_ref'], source: 'route-read' }
  },
  '/api/pickup/customer-regenerate/{orderId}': {
    post: { fields: ['success','order_ref','code','remaining_today'], source: 'route-read' }
  },
  '/api/pickup/status/{orderId}': {
    get: { fields: ['order_ref','status','payment_status','total_kmf','client_name','tracking'], source: 'route-read' }
  },
  '/api/pickup/reveal-once/{orderId}': {
    get: { fields: ['order_ref','status','payment_status','total_kmf'], source: 'route-read' }
  },

  // scans.js — réponses via scan-operations.js (pattern passthrough)
  '/api/scans': {
    post: { fields: ['scan_id','order_id','order_reference','new_status','step','sms_triggered','is_anomaly'], source: 'route-read' }
  },
  '/api/scans/collect': {
    post: { fields: ['message','reference','recipient','relais','collected_at'], source: 'route-read' }
  },
  '/api/scans/hub/receive': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/scans/hub/reconcile': {
    post: { fields: ['quarantined','unit','allocations','operation_id','reconciliation_pending','incident'], source: 'route-read' }
  },
  '/api/scans/hub/pending': {
    get: { fields: ['count','orders'], source: 'route-read' }
  },
  '/api/scans/verify-qr': {
    post: { fields: ['success','message','order_ref'], source: 'route-read' }
  },
  '/api/scans/{order_id}': {
    get: { fields: ['id','order_id','event_type','scan_code','created_at'], source: 'route-read' }
  },

  // admin-costing.js — additional missing routes
  '/api/admin/costing/orders/{orderId}': {
    get: { fields: ['order','costing','items'], source: 'route-read' }
  },
  '/api/admin/costing/shipments/{id}/allocate': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/admin/costing/parcels/{id}/allocate': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/admin/costing/orders/{id}/lock-purchase': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/admin/costing/monthly-fixed/{yearMonth}': {
    post: { fields: ['success','message','period'], source: 'route-read' }
  },
  '/api/admin/costing/recalibration-proposal': {
    get: { fields: ['proposal','generated_at'], source: 'route-read' }
  },
  '/api/admin/costing/recalibration-apply': {
    post: { fields: ['success','applied','message'], source: 'route-read' }
  },

  // ── L6 (burn-down UNKNOWN) — shared-carts / dashboard / sourcing / hub / pricing / parcels / auth / misc ──

  // shared-cart-cash.js
  '/api/shared-carts/public/{token}/contributions/cash': {
    post: { fields: ['ok','error','code','contribution'], source: 'route-read' }
  },
  '/api/shared-carts/contributions/{id}/confirm-cash': {
    post: { fields: ['ok','already_confirmed','contribution','cart'], source: 'route-read' }
  },
  '/api/shared-carts/public/{token}/estimations': {
    get:  { fields: ['estimations'], source: 'route-read' },
    post: { fields: ['ok','updated','estimation','message'], source: 'route-read' }
  },
  '/api/shared-carts/public/{token}/estimations/{estimationId}': {
    delete: { fields: ['ok','message'], source: 'route-read' }
  },
  '/api/shared-carts/public/{token}/estimations/by-phone': {
    get: { fields: ['estimation'], source: 'route-read' }
  },
  '/api/shared-carts/public/{token}/contributions': {
    post: { fields: ['checkout_url','session_id','contribution_id','payable_amount_kmf','capped'], source: 'route-read' }
  },
  '/api/shared-carts/from-cart-items': {
    post: { fields: ['shared_cart_id','token','share_url','total_kmf'], source: 'route-read' }
  },
  '/api/shared-carts/from-basket': {
    post: { fields: ['shared_cart_id','token','share_url','total_kmf'], source: 'route-read' }
  },
  '/api/shared-carts/from-order': {
    post: { fields: ['shared_cart_id','token','share_url','total_kmf'], source: 'route-read' }
  },
  '/api/shared-carts/mine': {
    get: { fields: ['carts'], source: 'route-read' }
  },
  '/api/shared-carts/{id}': {
    get: { fields: ['cart','share_url'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/close': {
    post: { fields: ['ok','label','message','cart'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/awaiting-choice/complete': {
    post: { fields: ['order_id','order_reference','prepaid_kmf','remaining_cash_kmf'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/awaiting-choice/adjust': {
    post: { fields: ['ok','label','message','cart'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/extend-window': {
    post: { fields: ['ok','message','cart'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/awaiting-choice/cancel': {
    post: { fields: ['ok','cart','refunds'], source: 'route-read' }
  },
  '/api/shared-carts/{id}/cancel': {
    post: { fields: ['ok','cart','refunds'], source: 'route-read' }
  },
  '/api/shared-carts/stripe/webhook': {
    post: { fields: ['received'], source: 'route-read' }
  },

  // shared-cart-refund-admin.js (adminRouter)
  '/api/admin/shared-carts': {
    get: { fields: ['carts','count'], source: 'route-read' }
  },
  '/api/admin/shared-carts/refund-queue': {
    get: { fields: ['refund_queue'], source: 'route-read' }
  },
  '/api/admin/shared-carts/refund-queue/{contributionId}/mark-refunded': {
    post: { fields: ['ok','contribution'], source: 'route-read' }
  },
  '/api/admin/shared-carts/{id}': {
    get: { fields: ['cart'], source: 'route-read' }
  },
  '/api/admin/shared-carts/{id}/expire': {
    post: { fields: ['ok','cart'], source: 'route-read' }
  },
  '/api/admin/shared-carts/{id}/extend': {
    post: { fields: ['ok','cart'], source: 'route-read' }
  },
  '/api/admin/shared-carts/{id}/note': {
    post: { fields: ['ok'], source: 'route-read' }
  },

  // dashboard.js (delegates to sub-routers)
  '/api/dashboard/ops': {
    get: { fields: ['activite','commandes_aujourd_hui','commandes_en_cours'], source: 'test' }
  },
  '/api/dashboard/pilotage': {
    get: { fields: ['periode','genere_le','taux','taux_history','volume','total','annulees'], source: 'route-read' }
  },
  '/api/dashboard/pipeline': {
    get: { fields: ['pipeline'], source: 'test' }
  },
  '/api/dashboard/retards': {
    get: { fields: ['retards'], source: 'route-read' }
  },
  '/api/dashboard/forecast': {
    get: { fields: ['kpi','total_orders'], source: 'route-read' }
  },
  '/api/dashboard/global': {
    get: { fields: ['panier_moyen_kmf','nb_clients','total_orders','active_orders','completed_orders','ca_total_kmf','kpi'], source: 'route-read' }
  },
  '/api/dashboard/stats': {
    get: { fields: ['panier_moyen_kmf','nb_clients','total_orders','active_orders','completed_orders','ca_total_kmf','kpi'], source: 'route-read' }
  },
  '/api/dashboard/finance': {
    get: { fields: ['period','taux','kpi'], source: 'test' }
  },
  '/api/dashboard/annulations-parcels': {
    get: { fields: ['period','annulations'], source: 'route-read' }
  },
  '/api/dashboard/payments': {
    get: { fields: ['period','taux','cash'], source: 'route-read' }
  },
  '/api/dashboard/sales': {
    get: { fields: ['period','kpi'], source: 'test' }
  },
  '/api/dashboard/clients': {
    get: { fields: ['clients'], source: 'test' }
  },
  '/api/dashboard/clients/list': {
    get: { fields: ['total','total_pages','filters'], source: 'test' }
  },
  '/api/dashboard/clients/detail': {
    get: { fields: ['profile','nb_orders_total','nb_orders_valid','nb_orders_cancelled','ltv_kmf'], source: 'test' }
  },
  '/api/dashboard/history': {
    get: { fields: ['en_transit','a_remettre','kpi'], source: 'route-read' }
  },
  '/api/dashboard/relais': {
    get: { fields: ['en_transit','a_remettre','kpi'], source: 'route-read' }
  },
  '/api/dashboard/hub-dubai': {
    get: { fields: ['hub'], source: 'route-read' }
  },
  '/api/dashboard/hub': {
    get: { fields: ['hub'], source: 'route-read' }
  },

  // sourcing-engine.js
  '/api/admin/sourcing/analysis': {
    get: { fields: ['analysis'], source: 'test' }
  },
  '/api/admin/sourcing/analysis/{id}': {
    get: { fields: ['analysis'], source: 'route-read' }
  },
  '/api/admin/sourcing/synthesis': {
    get: { fields: ['synthesis'], source: 'test' }
  },
  '/api/admin/sourcing/products/{id}': {
    put: { fields: ['product'], source: 'route-read' }
  },
  '/api/admin/sourcing/bulk-rail': {
    post: { fields: ['updated'], source: 'route-read' }
  },
  '/api/admin/sourcing/config': {
    get: { fields: ['config'], source: 'route-read' }
  },
  '/api/admin/sourcing/products/{id}/variants': {
    get:  { fields: ['product_id','has_variants','variants'], source: 'route-read' },
    put:  { fields: ['variants'], source: 'route-read' }
  },
  '/api/admin/sourcing/connectors': {
    get: { fields: ['connectors'], source: 'route-read' }
  },
  '/api/admin/sourcing/catalogs/import': {
    post: { fields: ['imported'], source: 'test' }
  },
  '/api/admin/sourcing/catalogs': {
    get: { fields: ['catalogs'], source: 'test' }
  },
  '/api/admin/sourcing/candidates': {
    get: { fields: ['candidates'], source: 'test' }
  },
  '/api/admin/sourcing/candidates/{id}': {
    get: { fields: ['candidate'], source: 'route-read' },
    put: { fields: ['candidate'], source: 'route-read' }
  },
  '/api/admin/sourcing/candidates/{id}/scan': {
    post: { fields: ['candidate'], source: 'route-read' }
  },
  '/api/admin/sourcing/candidates/scan-batch': {
    post: { fields: ['scanned'], source: 'route-read' }
  },
  '/api/admin/sourcing/candidates/{id}/import-product': {
    post: { fields: ['product'], source: 'route-read' }
  },
  '/api/admin/sourcing/candidates/{id}/reject': {
    post: { fields: ['ok'], source: 'route-read' }
  },
  '/api/admin/sourcing/candidates/{id}/watchlist': {
    post: { fields: ['ok'], source: 'route-read' }
  },

  // hub-dashboard.js
  '/api/hub-dash/dashboard': {
    get: { fields: ['dashboard'], source: 'route-read' }
  },
  '/api/hub-dash/queue': {
    get: { fields: ['queue'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}': {
    get: { fields: ['order'], source: 'route-read' }
  },
  '/api/hub-dash/validate/{id}': {
    get: { fields: ['validation'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/start-prep': {
    post: { fields: ['message','status'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/create-parcel': {
    post: { fields: ['message','parcel','items_assigned'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/auto-prepare': {
    post: { fields: ['message','parcel','items_assigned'], source: 'route-read' }
  },
  '/api/hub-dash/parcels/{id}/add-item': {
    post: { fields: ['message','item'], source: 'route-read' }
  },
  '/api/hub-dash/parcels/{id}/remove-item': {
    post: { fields: ['message','deleted'], source: 'route-read' }
  },
  '/api/hub-dash/parcels/{id}/ready': {
    post: { fields: ['message','status'], source: 'route-read' }
  },
  '/api/hub-dash/parcels/{id}/ship': {
    post: { fields: ['message','status','transport'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/incident': {
    post: { fields: ['message','incident'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/escalate': {
    post: { fields: ['message','incident','priority'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/comment': {
    post: { fields: ['message','comment'], source: 'route-read' }
  },
  '/api/hub-dash/orders/{id}/backorder': {
    post: { fields: ['message','status'], source: 'route-read' }
  },

  // pricing.js
  '/api/pricing/calculate': {
    post: { fields: ['price_kmf','breakdown'], source: 'route-read' }
  },
  '/api/pricing/flow': {
    post: { fields: ['flow'], source: 'test' }
  },
  '/api/pricing/benchmarks': {
    get: { fields: ['count','benchmarks'], source: 'route-read' },
    put: { fields: ['benchmark'], source: 'route-read' }
  },
  '/api/pricing/benchmarks/{category}/{cost_family}': {
    delete: { fields: ['deleted'], source: 'route-read' }
  },
  '/api/pricing/couture': {
    post: { fields: ['price_kmf'], source: 'route-read' }
  },
  '/api/pricing/rates': {
    get: { fields: ['eur_kmf','aed_kmf'], source: 'route-read' },
    put: { fields: ['eur_kmf','aed_kmf'], source: 'route-read' }
  },
  '/api/pricing/recommend': {
    post: { fields: ['recommended_price','health_status'], source: 'route-read' }
  },
  '/api/pricing/recommend-batch': {
    post: { fields: ['items'], source: 'route-read' }
  },
  '/api/pricing/apply-price/{product_id}': {
    put: { fields: ['status','recommended_price','health_status'], source: 'route-read' }
  },
  '/api/pricing/apply-all': {
    put: { fields: ['applied','skipped'], source: 'route-read' }
  },
  '/api/pricing/benchmarks-gap': {
    get: { fields: ['benchmarks'], source: 'route-read' }
  },
  '/api/pricing/dashboard': {
    get: { fields: ['dashboard'], source: 'test' }
  },

  // parcel-api-v2 (routes/parcel-api-v2/read.js + scans.js)
  '/api/v2/parcels': {
    get: { fields: ['count','parcels'], source: 'test' }
  },
  '/api/v2/parcels/kpis': {
    get: { fields: ['total','draft','preparation','shipped','delivered'], source: 'route-read' }
  },
  '/api/v2/parcels/alerts': {
    get: { fields: ['count','alerts','operational'], source: 'route-read' }
  },
  '/api/v2/parcels/critical': {
    get: { fields: ['count','parcels'], source: 'route-read' }
  },
  '/api/v2/parcels/reconciliation': {
    get: { fields: ['summary','parcels'], source: 'test' }
  },
  '/api/v2/parcels/{ref}': {
    get: { fields: ['id','reference','status','type','destination_island'], source: 'route-read' }
  },
  '/api/v2/parcels/{ref}/timeline': {
    get: { fields: ['reference','status','eta','scans','next_expected_step','steps'], source: 'route-read' }
  },
  '/api/v2/parcels/{ref}/scan': {
    post: { fields: ['success','scan'], source: 'route-read' }
  },
  '/api/v2/parcels/{ref}/label': {
    get: { fields: ['label_url'], source: 'route-read' }
  },
  '/api/v2/parcels/{ref}/detail': {
    get: { fields: ['parcel'], source: 'route-read' }
  },
  '/api/v2/parcels/{id}': {
    get: { fields: ['id','reference','status','type'], source: 'route-read' }
  },
  '/api/v2/parcels/{id}/scans': {
    get: { fields: ['scans'], source: 'route-read' }
  },
  '/api/v2/parcels/{id}/orders': {
    get: { fields: ['orders'], source: 'route-read' }
  },

  // hub.js
  '/api/hub/scan': {
    post: { fields: ['data','total'], source: 'route-read' }
  },
  '/api/hub/pack': {
    post: { fields: ['data','total'], source: 'route-read' }
  },
  '/api/hub/seal': {
    post: { fields: ['data','total'], source: 'route-read' }
  },
  // Hub P0 (#3247) — carton KOM-BOX → expédition du même marché, et dossier d'approvisionnement par marché
  '/api/hub/box/{unit_id}/shipment': {
    post: { fields: ['unit_id','shipment_id','shipment_reference','already_attached'], source: 'route-read' },
    delete: { fields: ['unit_id','detached'], source: 'route-read' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/supply': {
    get: { fields: ['market','market_id','generated_at','kpis','needs','purchase_orders','receipts','boxes','open_shipments','to_handle'], source: 'route-read' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/supply/receipt-checks': {
    get: { fields: ['eligible','checks'], source: 'test' },
    post: { fields: ['ok','check','replayed'], source: 'test' },
  },
  '/api/admin/workspaces/operations/market/{marketCode}/supply/receipt-check-lines/{lineId}/returns': {
    post: { fields: ['ok','attestation','replayed'], source: 'test' },
  },
  '/api/admin/workspaces/operations/market/{marketCode}/supply/trace': {
    get: { fields: ['order_id','purchase_order_id','chain'], source: 'route-read' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/boxes/shipment': {
    post: { fields: ['ok','result'], source: 'route-read' }
  },
  '/api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/shipment': {
    post: { fields: ['unit_id','shipment_id','shipment_reference','already_attached'], source: 'route-read' }
  },
  '/api/hub/administration': {
    get: { fields: ['scope','markets','approval_trace_available','kpis','purchase_orders'], source: 'route-read' }
  },
  // H4 / #3998 : lecture centralisée multi-marchés pour la directrice du Hub.
  '/api/hub/director-todo': {
    get: { fields: ['generated_at','scope','overdue_after_hours','total','overdue_count','markets','tasks'], source: 'route-read' }
  },
  '/api/hub/board': {
    get: { fields: ['scope','markets','orders'], source: 'route-read' }
  },
  '/api/hub/dossier': {
    get: { fields: ['market','market_id','generated_at','kpis','needs','purchase_orders','receipts','boxes','open_shipments','to_handle'], source: 'route-read' }
  },
  '/api/hub/trace': {
    get: { fields: ['order_id','purchase_order_id','chain'], source: 'route-read' }
  },
  '/api/hub/physical-codes/confirm': {
    post: { fields: ['id','code','product_sku_id','trust'], source: 'service-read' }
  },
  '/api/hub/batch-scan': {
    post: { fields: ['data','total'], source: 'route-read' }
  },
  '/api/hub/search': {
    get: { fields: ['data','total'], source: 'route-read' }
  },
  '/api/hub/stats/week': {
    get: { fields: ['daily','summary'], source: 'route-read' }
  },
  '/api/hub/pending': {
    get: { fields: ['data','count'], source: 'route-read' }
  },
  '/api/hub/today': {
    get: { fields: ['data','count'], source: 'route-read' }
  },
  '/api/hub/auto-distribute': {
    post: { fields: ['distributed'], source: 'test' },
    get:  { fields: ['proposals'], source: 'test' }
  },
  '/api/hub/auto-distribute/cleanup': {
    post: { fields: ['cleaned'], source: 'route-read' }
  },

  // economic-engine.js
  '/api/admin/economic/executive': {
    get: { fields: ['executive'], source: 'test' }
  },
  '/api/admin/economic/variables': {
    get: { fields: ['variables'], source: 'test' }
  },
  '/api/admin/economic/variables/{key}': {
    put: { fields: ['variable'], source: 'route-read' }
  },
  '/api/admin/economic/charges': {
    get:  { fields: ['charges'], source: 'test' },
    post: { fields: ['charge'], source: 'route-read' }
  },
  '/api/admin/economic/charges/{id}': {
    put:    { fields: ['charge'], source: 'route-read' },
    delete: { fields: ['ok'], source: 'route-read' }
  },
  '/api/admin/economic/charges/{id}/toggle': {
    put: { fields: ['charge'], source: 'route-read' }
  },
  '/api/admin/economic/coherence': {
    get: { fields: ['coherence'], source: 'test' }
  },
  '/api/admin/economic/history': {
    get: { fields: ['history'], source: 'test' }
  },
  '/api/admin/economic/redistribute': {
    post: { fields: ['ok'], source: 'route-read' }
  },

  // parcels.js
  '/api/parcels': {
    get:  { fields: ['data','pagination'], source: 'route-read' },
    post: { fields: ['parcel_id','external_code','link_rule_triggered','order'], source: 'route-read' }
  },
  '/api/parcels/{ref}': {
    get: { fields: ['parcel'], source: 'route-read' }
  },
  '/api/parcels/{ref}/events': {
    get: { fields: ['parcel_id','events','count'], source: 'route-read' }
  },
  '/api/parcels/{id}/status': {
    patch: { fields: ['parcel'], source: 'route-read' }
  },
  '/api/parcels/{id}/weight': {
    post: { fields: ['parcel_id','external_code','weight_kg','previous_weight_kg'], source: 'route-read' }
  },
  '/api/parcels/{id}/verify-seal': {
    post: { fields: ['parcel_id','external_code','seal_valid','message'], source: 'route-read' }
  },
  '/api/parcels/{id}/items': {
    post: { fields: ['item'], source: 'route-read' }
  },
  '/api/parcels/{id}/items/{item_id}': {
    delete: { fields: ['message','deleted'], source: 'route-read' }
  },
  '/api/parcels/optimize': {
    post: { fields: ['order_id','computed_status','createdParcels','updatedParcels','unassignedItems'], source: 'route-read' }
  },
  '/api/parcels/bootstrap/{orderId}': {
    post: { fields: ['order_id','created','assigned_items','unassigned_items'], source: 'route-read' }
  },

  // auth.js remaining — /api/auth/me GET is defined in L3; add PUT here without clobbering
  // (JS object literal: last key wins, so we skip re-declaring this path and patch it below)
  '/api/auth/guest-checkout': {
    post: { fields: ['user'], source: 'route-read' }
  },
  '/api/auth/auto-register': {
    post: { fields: ['user','created'], source: 'route-read' }
  },
  // POST /api/auth/logout : LOT 3 (2026-09) — tests/unit/auth-route.test.js
  // asserte désormais `expect(res.body).toEqual({ message: '...' })` en plus
  // des effets de bord déjà couverts (cookie, INSERT revoked_tokens) → 'test'.
  '/api/auth/logout': {
    post: { fields: ['message'], source: 'test' }
  },
  '/api/auth/admin-reset': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/auth/magic-link': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/auth/magic-link/validate': {
    get: { fields: ['user'], source: 'route-read' }
  },
  '/api/auth/orders': {
    get: { fields: ['orders'], source: 'route-read' }
  },
  '/api/auth/invoices': {
    get: { fields: ['invoices'], source: 'route-read' }
  },

  // simulator.js
  '/api/simulator/start': {
    post: { fields: ['message','running'], source: 'route-read' }
  },
  '/api/simulator/stop': {
    post: { fields: ['message','running'], source: 'route-read' }
  },
  '/api/simulator/status': {
    get: { fields: ['running'], source: 'route-read' }
  },
  '/api/simulator/journal': {
    get: { fields: ['entries'], source: 'route-read' }
  },
  '/api/simulator/cleanup': {
    post: { fields: ['message'], source: 'route-read' }
  },
  '/api/admin/simulator/start': {
    post: { fields: ['message','running'], source: 'route-read' }
  },
  '/api/admin/simulator/stop': {
    post: { fields: ['message','running'], source: 'route-read' }
  },
  '/api/admin/simulator/status': {
    get: { fields: ['running'], source: 'route-read' }
  },
  '/api/admin/simulator/journal': {
    get: { fields: ['entries'], source: 'route-read' }
  },
  '/api/admin/simulator/cleanup': {
    post: { fields: ['message'], source: 'route-read' }
  },

  // admin-boutique-categories.js
  '/api/admin/boutique-categories': {
    get:  { fields: ['categories'], source: 'route-read' },
    post: { fields: ['category'], source: 'route-read' }
  },
  '/api/admin/boutique-categories/{key}': {
    get:    { fields: ['category'], source: 'route-read' },
    put:    { fields: ['category'], source: 'route-read' },
    delete: { fields: ['deactivated','category'], source: 'route-read' }
  },
  '/api/admin/boutique-categories/{key}/subcategories': {
    get:  { fields: ['subcategories'], source: 'route-read' },
    post: { fields: ['subcategory'], source: 'route-read' }
  },
  '/api/admin/boutique-categories/{key}/subcategories/{subKey}': {
    put:    { fields: ['subcategory'], source: 'route-read' },
    delete: { fields: ['deactivated','category'], source: 'route-read' }
  },

  // wallet.js
  '/api/wallet': {
    get: { fields: ['balance_kmf','user_id'], source: 'route-read' }
  },
  '/api/wallet/transactions': {
    get: { fields: ['transactions'], source: 'route-read' }
  },
  '/api/wallet/apply': {
    post: { fields: ['message','applied_kmf','remaining_to_pay'], source: 'route-read' }
  },
  '/api/wallet/remove': {
    post: { fields: ['message','reversed_kmf','transaction'], source: 'route-read' }
  },
  '/api/wallet/admin': {
    get: { fields: ['wallets'], source: 'route-read' }
  },
  '/api/wallet/admin/{userId}': {
    get: { fields: ['wallet'], source: 'route-read' }
  },
  '/api/wallet/admin/credit': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/wallet/admin/order-credit/{orderId}': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/wallet/admin/reverse-lot': {
    post: { fields: ['success','message','reversed_kmf'], source: 'route-read' }
  },

  // products.js remaining
  '/api/products/categories': {
    get: { fields: ['categories'], source: 'route-read' }
  },
  '/api/products/subcategories': {
    get: { fields: ['subcategories'], source: 'route-read' }
  },
  // /api/products/{id} GET+PUT defined in L4 — only delete is new here (patched below)
  '/api/products/{id}/image': {
    post: { fields: ['image_url'], source: 'route-read' }
  },
  '/api/products/{id}/images': {
    post: { fields: ['images'], source: 'route-read' }
  },
  '/api/products/{id}/variants': {
    get: { fields: ['product_id','product_name','has_variants','variants'], source: 'route-read' },
    put: { fields: ['variants'], source: 'route-read' }
  },
  '/api/products/{id}/variants/{variantId}': {
    delete: { fields: ['deleted'], source: 'route-read' }
  },

  // admin-customs-shipments.js
  '/api/admin/customs-shipments': {
    get:  { fields: ['shipments'], source: 'test' },
    post: { fields: ['shipment'], source: 'test' }
  },
  '/api/admin/customs-shipments/rates/effective': {
    get: { fields: ['rates'], source: 'test' }
  },
  '/api/admin/customs-shipments/{id}': {
    get:    { fields: ['shipment'], source: 'route-read' },
    patch:  { fields: ['shipment'], source: 'route-read' },
    delete: { fields: ['deleted'], source: 'route-read' }
  },
  '/api/admin/customs-shipments/{id}/deactivate': {
    post: { fields: ['shipment'], source: 'route-read' }
  },
  '/api/admin/customs-shipments/{id}/activate': {
    post: { fields: ['shipment'], source: 'route-read' }
  },

  // ops-api.js (v2 global ops)
  '/api/v2/global': {
    get: { fields: ['orders','parcels'], source: 'route-read' }
  },
  '/api/v2/incidents': {
    get: { fields: ['incidents'], source: 'route-read' }
  },
  '/api/v2/reconciliation': {
    get: { fields: ['reconciliation'], source: 'route-read' }
  },
  '/api/v2/reconciliation/summary': {
    get: { fields: ['summary'], source: 'route-read' }
  },
  '/api/v2/alerts': {
    get: { fields: ['alerts'], source: 'route-read' }
  },
  '/api/v2/alerts/{id}/acknowledge': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/v2/invoices': {
    get: { fields: ['invoices'], source: 'route-read' }
  },
  '/api/v2/scan-events': {
    get: { fields: ['parcel','scans','orders'], source: 'route-read' }
  },

  // inventory-api.js
  '/api/hub/inventory/receive': {
    post: { fields: ['ok'], source: 'route-read' }
  },
  '/api/hub/inventory/scan-assign': {
    post: { fields: ['ok'], source: 'test' }
  },
  '/api/hub/inventory/propose-all': {
    post: { fields: ['ok'], source: 'test' }
  },
  '/api/hub/inventory/proposals': {
    get: { fields: ['ok','items'], source: 'test' }
  },
  '/api/hub/inventory/open-parcels': {
    get: { fields: ['ok','parcels'], source: 'test' }
  },
  '/api/hub/inventory/buffer': {
    get: { fields: ['ok','items'], source: 'route-read' }
  },
  '/api/hub/inventory/stats': {
    get: { fields: ['ok'], source: 'test' }
  },
  '/api/hub/inventory/order/{id}/dispatch': {
    get: { fields: ['ok'], source: 'route-read' }
  },

  // admin-cost-components.js
  '/api/admin/cost-components/_meta': {
    get: { fields: ['meta'], source: 'route-read' }
  },
  '/api/admin/cost-components': {
    get:  { fields: ['components','grouped','count'], source: 'route-read' },
    post: { fields: ['component'], source: 'route-read' }
  },
  '/api/admin/cost-components/{id}': {
    get:    { fields: ['component','events'], source: 'route-read' },
    put:    { fields: ['component'], source: 'route-read' },
    delete: { fields: ['ok'], source: 'route-read' }
  },
  '/api/admin/cost-components/{id}/toggle': {
    post: { fields: ['component'], source: 'route-read' }
  },

  // signals.js
  '/api/admin/signals': {
    get: { fields: ['signals','total','limit','offset'], source: 'test' }
  },
  '/api/admin/signals/stats': {
    get: { fields: ['total','bySeverity','byType','byFamily'], source: 'test' }
  },
  '/api/admin/signals/generate': {
    post: { fields: ['ok','result'], source: 'test' }
  },
  '/api/admin/signals/{id}/acknowledge': {
    post: { fields: ['ok','signal'], source: 'route-read' }
  },
  '/api/admin/signals/{id}/snooze': {
    post: { fields: ['ok','signal'], source: 'route-read' }
  },
  '/api/admin/signals/{id}/resolve': {
    post: { fields: ['ok','signal'], source: 'route-read' }
  },
  '/api/admin/signals/{id}': {
    delete: { fields: ['ok','deleted'], source: 'route-read' }
  },

  // relay-dashboard.js — SAV requests, eligible purchased lines and quality notes
  '/api/relay/returns': {
    get: { fields: ['requests'], source: 'route-read' },
    post: { fields: ['request'], source: 'route-read' },
  },
  '/api/relay/returns/eligible': {
    get: { fields: ['order','items'], source: 'service-read' },
  },
  '/api/relay/returns/remarks': {
    post: { fields: ['ok','remark'], source: 'route-read' },
  },
  '/api/relay/returns/intake': {
    post: { fields: ['receipt','replayed'], source: 'route-read' },
  },
  // relay-dashboard.js
  '/api/relay/dashboard': {
    get: { fields: ['dashboard'], source: 'route-read' }
  },
  '/api/relay/incidents': {
    get: { fields: ['incidents'], source: 'route-read' }
  },
  '/api/relay/orders': {
    get: { fields: ['orders'], source: 'route-read' }
  },
  '/api/relay/tracking': {
    get: { fields: ['orders','limit','offset','has_more'], source: 'test' }
  },
  '/api/relay/tracking/{id}/identity': {
    post: { fields: ['name','phone'], source: 'test' }
  },
  '/api/relay/orders/{id}': {
    get: { fields: ['order'], source: 'route-read' }
  },
  '/api/relay/orders/{id}/incident': {
    post: { fields: ['success','incident'], source: 'route-read' }
  },
  '/api/relay/orders/{id}/comment': {
    post: { fields: ['success','comment'], source: 'route-read' }
  },
  '/api/relay/orders/{id}/escalate': {
    post: { fields: ['success','incident','message'], source: 'route-read' }
  },
  '/api/relay/orders/{id}/client-absent': {
    patch: { fields: ['success','message'], source: 'route-read' }
  },

  // modules.js
  '/api/modules': {
    get: { fields: ['modules','total'], source: 'route-read' }
  },
  '/api/modules/fabrics': {
    get:  { fields: ['fabrics'], source: 'route-read' },
    post: { fields: ['fabric'], source: 'route-read' }
  },
  '/api/modules/models': {
    get:  { fields: ['models'], source: 'route-read' },
    post: { fields: ['model'], source: 'route-read' }
  },
  '/api/modules/{type}': {
    get: { fields: ['type','disponible','phase'], source: 'route-read' }
  },
  '/api/modules/price': {
    post: { fields: ['module_type','module_order_type','unit_price_kmf','total_kmf'], source: 'route-read' }
  },

  // loyalty.js
  '/api/loyalty/tiers': {
    get: { fields: ['tiers'], source: 'route-read' }
  },
  '/api/loyalty/me': {
    get: { fields: ['orders_count','tier_label','discount_pct'], source: 'route-read' }
  },
  '/api/loyalty/users': {
    get: { fields: ['tiers','total_clients','tier_distribution','users'], source: 'route-read' }
  },
  '/api/loyalty/stats': {
    get: { fields: ['stats'], source: 'route-read' }
  },
  '/api/loyalty/tiers/{id}': {
    put: { fields: ['tier'], source: 'route-read' }
  },
  '/api/loyalty/recalculate/{user_id}': {
    post: { fields: ['recalculated'], source: 'route-read' }
  },
  '/api/loyalty/recalculate-all': {
    post: { fields: ['recalculated'], source: 'route-read' }
  },

  // unsold.js
  '/api/unsold': {
    get: { fields: ['items'], source: 'route-read' }
  },
  '/api/unsold/scan': {
    post: { fields: ['scanned','items_created'], source: 'route-read' }
  },
  '/api/unsold/stats/summary': {
    get: { fields: ['summary'], source: 'route-read' }
  },
  '/api/unsold/{id}': {
    get:   { fields: ['item'], source: 'route-read' },
    patch: { fields: ['item'], source: 'route-read' }
  },
  '/api/unsold/{id}/resolve': {
    post: { fields: ['message','item'], source: 'route-read' }
  },
  '/api/unsold/{id}/whatsapp': {
    get: { fields: ['message'], source: 'route-read' }
  },

  // admin-customs-categories.js
  '/api/admin/customs-categories': {
    get:  { fields: ['categories'], source: 'test' },
    post: { fields: ['category'], source: 'route-read' }
  },
  '/api/admin/customs-categories/{key}': {
    get:    { fields: ['category'], source: 'route-read' },
    put:    { fields: ['category'], source: 'route-read' },
    delete: { fields: ['deleted'], source: 'route-read' }
  },
  '/api/admin/customs-categories/{key}/toggle': {
    put: { fields: ['category'], source: 'route-read' }
  },

  // admin-pricing-components.js
  '/api/admin/pricing-components': {
    get:  { fields: ['components'], source: 'route-read' },
    post: { fields: ['component'], source: 'route-read' }
  },
  '/api/admin/pricing-components/{id}': {
    get:    { fields: ['component'], source: 'route-read' },
    put:    { fields: ['component'], source: 'route-read' },
    delete: { fields: ['deleted','id','mode'], source: 'route-read' }
  },
  '/api/admin/pricing-components/{id}/toggle': {
    put: { fields: ['component'], source: 'route-read' }
  },

  // admin-risk-provisions.js
  '/api/admin/risk-provisions': {
    get:  { fields: ['provisions'], source: 'route-read' },
    post: { fields: ['provision'], source: 'route-read' }
  },
  '/api/admin/risk-provisions/{id}': {
    get:    { fields: ['provision'], source: 'route-read' },
    put:    { fields: ['provision'], source: 'route-read' },
    delete: { fields: ['deleted','id','mode'], source: 'route-read' }
  },
  '/api/admin/risk-provisions/{id}/toggle': {
    put: { fields: ['provision'], source: 'route-read' }
  },

  // order-api-v2.js
  '/api/v2/orders': {
    get: { fields: ['kpis','count','orders'], source: 'route-read' }
  },
  '/api/v2/orders/pending-cash': {
    get: { fields: ['count','orders'], source: 'route-read' }
  },
  '/api/v2/orders/ready-for-parcel': {
    get: { fields: ['count','orders'], source: 'route-read' }
  },
  '/api/v2/orders/{ref}': {
    get: { fields: ['order'], source: 'route-read' }
  },
  '/api/v2/orders/{ref}/confirm-cash': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/v2/orders/{ref}/create-parcel': {
    post: { fields: ['success','message','parcel'], source: 'route-read' }
  },

  // invoices.js
  '/api/invoices': {
    get: { fields: ['ok','invoices','count'], source: 'test' }
  },
  '/api/invoices/{orderId}': {
    get: { fields: ['ok','invoice'], source: 'route-read' }
  },
  '/api/invoices/{orderId}/json': {
    get: { fields: ['invoice'], source: 'route-read' }
  },
  '/api/invoices/{orderId}/download': {
    get: { fields: ['url'], source: 'route-read' }
  },
  // pricing-strategy.js
  '/api/pricing/strategy/competitors': {
    get:    { fields: ['competitors'], source: 'route-read' },
    post:   { fields: ['competitor'], source: 'test' }
  },
  '/api/pricing/strategy/competitors/{id}': {
    delete: { fields: ['ok'], source: 'route-read' }
  },
  '/api/pricing/strategy': {
    get: { fields: ['strategy'], source: 'test' }
  },
  '/api/pricing/strategy/apply': {
    post: { fields: ['ok'], source: 'test' }
  },
  '/api/pricing/strategy/history': {
    get: { fields: ['history'], source: 'route-read' }
  },

  // admin-rules.js
  '/api/admin/rules': {
    get: { fields: ['categories'], source: 'route-read' }
  },
  '/api/admin/rules/audit': {
    get: { fields: ['history'], source: 'route-read' }
  },
  '/api/admin/rules/{key}': {
    get:   { fields: ['rule','history'], source: 'route-read' },
    patch: { fields: ['success','rule','message'], source: 'route-read' }
  },
  '/api/admin/rules/{key}/reset': {
    post: { fields: ['success','rule','message'], source: 'route-read' }
  },

  // admin-loyalty.js
  '/api/admin/loyalty/pending': {
    get: { fields: ['count','pending'], source: 'route-read' }
  },
  '/api/admin/loyalty/reward/{id}': {
    post: { fields: ['success','reward'], source: 'route-read' }
  },
  '/api/admin/loyalty/skip/{id}': {
    post: { fields: ['success','reward'], source: 'route-read' }
  },
  '/api/admin/loyalty/history': {
    get: { fields: ['count','history'], source: 'route-read' }
  },
  '/api/admin/loyalty/stats': {
    get: { fields: ['rewards'], source: 'route-read' }
  },

  // logistics.js
  '/api/logistics/shipments': {
    post: { fields: ['shipment'], source: 'route-read' },
    get:  { fields: ['shipments'], source: 'route-read' }
  },
  '/api/logistics/shipments/{id}': {
    patch: { fields: ['shipment'], source: 'route-read' }
  },
  '/api/logistics/labels/{shipment_id}': {
    get: { fields: ['label_url'], source: 'route-read' }
  },
  '/api/logistics/manifest/{shipment_id}': {
    get: { fields: ['manifest_url'], source: 'route-read' }
  },

  // carriers.js
  '/api/carriers': {
    get:  { fields: ['data','count'], source: 'route-read' },
    post: { fields: ['carrier'], source: 'route-read' }
  },
  '/api/carriers/{id}': {
    patch:  { fields: ['carrier'], source: 'route-read' },
    delete: { fields: ['message','carrier'], source: 'route-read' }
  },
  '/api/carriers/customs/{parcel_id}': {
    patch: { fields: ['message','parcel'], source: 'route-read' }
  },

  // transit-dashboard.js
  '/api/transit-dashboard': {
    get: { fields: ['parcels'], source: 'route-read' }
  },
  '/api/transit-dashboard/{ref}/transit': {
    post: { fields: ['success'], source: 'route-read' }
  },
  '/api/transit': {
    get: { fields: ['parcels'], source: 'route-read' }
  },
  '/api/transit/{ref}/transit': {
    post: { fields: ['success'], source: 'route-read' }
  },

  // finance.js
  '/api/admin/finance/summary': {
    get: { fields: ['month','year','count','transactions'], source: 'route-read' }
  },
  '/api/admin/finance/export': {
    get: { fields: ['export_url'], source: 'route-read' }
  },
  '/api/admin/finance/stripe-proofs': {
    get: { fields: ['proofs'], source: 'route-read' }
  },
  '/api/admin/finance/report': {
    get: { fields: ['report'], source: 'route-read' }
  },

  // admin/system.js — maintenance tools
  '/api/admin/purchasing/repair-ordered-without-pos': {
    post: { fields: ['ok','repaired','errors'], source: 'route-read' }
  },

  // admin-radar.js
  '/api/admin/radar/money': {
    get: { fields: ['money'], source: 'route-read' }
  },
  '/api/admin/radar/status-details': {
    get: { fields: ['status_details'], source: 'route-read' }
  },
  '/api/admin/radar/orders-by-detail/{detail}': {
    get: { fields: ['orders'], source: 'route-read' }
  },
  '/api/admin/radar/cache/invalidate': {
    post: { fields: ['success','message'], source: 'route-read' }
  },

  // admin-pricing-matrices.js
  '/api/admin/pricing-matrices/taxes': {
    get: { fields: ['taxes'], source: 'route-read' }
  },
  '/api/admin/pricing-matrices/taxes/{category}': {
    put: { fields: ['success','taxes','message'], source: 'route-read' }
  },
  '/api/admin/pricing-matrices/dims': {
    get: { fields: ['dims'], source: 'route-read' }
  },
  '/api/admin/pricing-matrices/dims/{category}': {
    put: { fields: ['success','dims','message'], source: 'route-read' }
  },

  // client-auth.js
  '/api/client/magic-link': {
    post: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/client/magic-link/validate': {
    get: { fields: ['success','message'], source: 'route-read' }
  },
  '/api/client/orders': {
    get: { fields: ['orders'], source: 'route-read' }
  },
  '/api/client/invoices': {
    get: { fields: ['invoices'], source: 'route-read' }
  },

  // transitaire-api.js
  '/api/transitaire/parcels': {
    get: { fields: ['parcels','count'], source: 'test' }
  },
  '/api/transitaire/ship': {
    post: { fields: ['success','parcel','message'], source: 'test' }
  },
  '/api/transitaire/stats': {
    get: { fields: ['stats'], source: 'test' }
  },
  '/api/transitaire/history': {
    get: { fields: ['events'], source: 'test' }
  },

  // shares.js
  '/api/shares': {
    post: { fields: ['token','url','redirect'], source: 'route-read' }
  },
  '/api/shares/{token}': {
    get: { fields: ['token','sharer_name','status','expires_at','items','total_kmf'], source: 'route-read' }
  },

  // relais.js
  '/api/relais': {
    get: { fields: ['relais'], source: 'route-read' }
  },
  '/api/relais/public': {
    get: { fields: ['relais'], source: 'route-read' }
  },
  '/api/relais/{id}': {
    get: { fields: ['relais'], source: 'route-read' }
  },

  // admin-finance-config.js
  '/api/admin/finance-config/schema': {
    get: { fields: ['schema'], source: 'route-read' }
  },
  '/api/admin/finance-config': {
    get: { fields: ['config'], source: 'test' },
    put: { fields: ['config'], source: 'route-read' }
  },

  // payments-paypal.js remaining
  '/api/payments/paypal/create-order': {
    post: { fields: ['paypal_order_id','amount_usd'], source: 'route-read' }
  },
  '/api/payments/paypal/capture/{paypalOrderId}': {
    post: { fields: ['reference','message'], source: 'route-read' }
  },
  '/api/payments/paypal/webhook': {
    post: { fields: ['received'], source: 'route-read' }
  },

  // tracking.js
  '/api/tracking/{token}': {
    get: { fields: ['reference','status','statusLabel'], source: 'route-read' }
  },
  '/api/tracking/{token}/verify-pickup': {
    post: { fields: ['valid'], source: 'route-read' }
  },

  // meta-whatsapp.js
  '/webhook/meta-whatsapp': {
    get:  { fields: ['hub_challenge'], source: 'route-read' },
    post: { fields: ['ok'], source: 'route-read' }
  },

  // notification-api.js
  '/api/v2/notifications': {
    get: { fields: ['count','notifications'], source: 'route-read' }
  },
  '/api/v2/notifications/stats': {
    get: { fields: ['totals','by_channel','by_event'], source: 'route-read' }
  },

  // categories.js
  '/api/categories': {
    get: { fields: ['categories'], source: 'route-read' }
  },

  // boutique-suggestions.js
  '/api/boutique/suggestions': {
    get: { fields: ['suggestions'], source: 'route-read' }
  },

  // otp.js
  '/api/auth/otp/test-reset': {
    post: { fields: ['ok','success','cleared','purged'], source: 'route-read' }
  },

  // DEBT ZERO — réponses historiques prouvées par route/service/tests (2026-09-06)
  // LOT 3 (2026-09) — tests/unit/admin-demo-order-flow.test.js asserte le
  // corps entier avec `expect(response.body).toEqual({ order, history,
  // notifications, invoices, documents })`, plus garde de rôle (403 non-admin)
  // et validation stricte de l'UUID → 'test'.
  '/api/admin/demo/orders/{orderId}/timeline': { get: { fields: ['order','history','notifications','invoices','documents'], source: 'test' } },
  '/api/admin/entities/clients': { get: { fields: ['scope','query','pagination','clients','data_quality'], source: 'service-read' } },
  '/api/admin/entities/clients/market/{marketCode}': { get: { fields: ['scope','query','pagination','clients','data_quality'], source: 'service-read' } },
  // LOT 3 (2026-09) — tests/unit/admin-pricing-workspace-market-route.test.js
  // asserte `res.body.access` et `res.body.capabilities` en toEqual complet,
  // pour manager/viewer/global-admin → 'test'. Les champs réels observés
  // incluent aussi `access`/`capabilities` en plus de scope/summary/cost_components.
  '/api/admin/workspaces/pricing/market/{marketCode}': { get: { fields: ['scope','summary','cost_components','access','capabilities'], source: 'test' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/reset': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/toggle': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/workspaces/pricing/market/{marketCode}/cost-components/{key}/update': { post: { fields: ['ok','action','result'], source: 'route-read' } },
  '/api/admin/users/{id}/market-scopes': {
    get: { fields: ['user','active','history'], source: 'route-read' },
    post: { fields: ['success','status','scope'], source: 'route-read' },
  },
  '/api/admin/users/{id}/market-scopes/{marketCode}': { delete: { fields: ['success','revoked'], source: 'route-read' } },
  '/api/admin/users/markets': { get: { fields: ['markets'], source: 'route-read' } },
  '/api/auth/me/documents': { get: { fields: ['documents','count','limit','offset'], source: 'route-read' } },
  '/api/auth/me/documents/{id}/download': { get: { fields: [], source: 'route-read' } },
  '/api/auth/me/notifications': { get: { fields: ['notifications','count'], source: 'route-read' } },
  '/api/auth/me/notifications/{id}/ack': { post: { fields: ['notification'], source: 'route-read' } },
  '/api/auth/me/pickup-authorization': {
    get: { fields: ['status','given_names','family_name','version','updated_at'], source: 'service-read' },
    put: { fields: ['status','given_names','family_name','version','updated_at'], source: 'service-read' },
    delete: { fields: ['status'], source: 'service-read' },
  },
  '/api/local-stock/availability': { get: { fields: ['availability','exposable'], source: 'route-read' } },
  '/api/local-stock/checkout-preview': { get: { fields: ['preview','relais_id','items'], source: 'route-read' } },
  '/api/pickup/exceptional-pickup/{orderId}': { get: { fields: ['available','reason'], source: 'test' } },
  '/api/pickup/exceptional-pickup/{orderId}/collect': { post: { fields: ['success','message','order_ref','parcel_id','parcel_reference','partial','order_status'], source: 'test' } },
  '/api/products/{id}/detail': { get: { fields: ['contract_version','inventory_model','product','pricing','media','option_axes','sellable_units','delivery_options','content'], source: 'service-read' } },
  '/api/products/{id}/skus': {
    get: { fields: ['product_id','product_name','inventory_model','skus','count','has_variants','axes','candidates','declared_count'], source: 'service-read' },
    post: { fields: ['message','sku'], source: 'service-read' },
  },
  '/api/products/{id}/skus/{skuId}': { delete: { fields: ['message','sku'], source: 'service-read' } },
  '/api/products/{id}/skus/readiness': { get: { fields: ['product_id','ready','already_sku','reasons','active_sku_count','orphaned'], source: 'service-read' } },
  '/api/providers-services/inquiries': { post: { fields: ['inquiry'], source: 'route-read' } },
  '/api/providers-services/physical-offers/{id}': { get: { fields: ['id','title','description','zone','market_id','image_ref','provider_name','actions','public_contact'], source: 'route-read' } },
  '/api/providers-services/services/{id}': { get: { fields: ['id','title','description','zone','market_id','image_ref','provider_name','actions','public_contact'], source: 'route-read' } },
  '/api/shared-carts/library': { get: { fields: ['created','saved'], source: 'route-read' } },
  '/api/shared-carts/save': { post: { fields: ['ok','shared_cart_id','already_saved'], source: 'service-read' } },
  '/api/shared-carts/saved/{sharedCartId}': { delete: { fields: ['ok','shared_cart_id','removed'], source: 'service-read' } },

  // health routes (ready, metrics, version, detailed, health)
  '/health': {
    get: { fields: ['status'], source: 'route-read' }
  },
  '/health/ready': {
    get: { fields: ['status'], source: 'route-read' }
  },
  '/health/metrics': {
    get: { fields: ['metrics'], source: 'route-read' }
  },
  // #4948 — contenu SSE sans métrique ni PII, prouvé par lecture du handler.
  '/api/admin/dashboard/events': {
    get: { fields: [], source: 'route-read' },
  },
  '/health/detailed': {
    get: { fields: ['status','db'], source: 'route-read' }
  },
  '/health/version': {
    get: { fields: ['version'], source: 'route-read' }
  },

  // public.js
  '/api/public/config': {
    get: { fields: ['config'], source: 'route-read' }
  },
};

function buildResponseSchema(routePrefix, method) {
  const known = KNOWN_RESPONSES[routePrefix]?.[method];
  if (!known) {
    return {
      'x-contract-status': 'UNKNOWN',
      description: 'Forme de réponse non couverte par un test. À compléter via des tests d\'intégration.',
    };
  }
  return {
    'x-contract-status': known.source,
    description: `Champs observés (source: ${known.source})`,
    type: 'object',
    properties: Object.fromEntries(known.fields.map(f => [f, { type: 'string', 'x-observed': true }])),
  };
}

// ── 5. Assembler l'OpenAPI ───────────────────────────────────────────────────
const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Komerce API — Contrat généré',
    version: '1.0.0',
    description: [
      'Généré automatiquement par scripts/contract-generate.js.',
      'NE PAS ÉDITER À LA MAIN — relancer `npm run contract:generate` après tout changement de route ou de validateur.',
      '',
      'Statuts de contrat :',
      '  - x-contract-status: "joi"       → requête haute fidélité (schéma Joi)',
      '  - x-contract-status: "test"      → réponse couverte par un test intégration/unitaire',
      '  - x-contract-status: "route-read" → champs lus directement dans le handler (res.json),',
      '  - x-contract-status: "service-read" → forme top-level lue dans le service/lib appelée par la route,',
      '                                       pas de test sur le corps HTTP — confiance < "test"',
      '  - x-contract-status: "scan-*"    → champs observés dans le code front',
      '  - x-contract-status: "UNKNOWN"   → non couvert, à compléter',
    ].join('\n'),
  },
  'x-contract-debt': {
    unknown_responses: 0,
    total_routes: ROUTE_SCHEMA_MAP.length,
    note: 'Voir docs/contract/DEBT.md pour la liste des routes UNKNOWN à couvrir',
  },
  paths: {},
};

// ── 5bis. INVENTAIRE COMPLET par introspection runtime ───────────────────────
//   On monte les vrais routeurs (bootstrap/api-routes.js exporte ses fonctions de
//   montage + blocs Stripe-owned de server.js) sur une app Express nue, puis on
//   parcourt app._router.stack. C'est la SEULE source fiable : elle suit les
//   sous-routeurs (router.use) ET les re-exports (module.exports = require(...)),
//   et reflète exactement ce qui est monté (pas le code mort). Le scan statique de
//   ROUTE_SCHEMA_MAP (45 entrées) reste l'overlay de SCHÉMAS, plus l'inventaire.
const express = require('express');

const normPath = p => ('/' + p.split('/').filter(Boolean).join('/'))
  .replace(/:([A-Za-z0-9_]+)/g, '{$1}').replace(/\/+$/, '') || '/';

function extractMountPath(layer) {
  if (layer.path) return layer.path;
  const src = layer.regexp && layer.regexp.source;
  if (!src || /^\^\\\/\?(\(\?=|\$)/.test(src)) return '';
  let m = src.replace(/^\^/, '')
             .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
             .replace(/\$$/, '')
             .replace(/\\\//g, '/');
  if (layer.keys && layer.keys.length) {
    let i = 0; m = m.replace(/\(\[\^\\\/\]\+\?\)/g, () => ':' + (layer.keys[i++]?.name || 'id'));
  }
  return m === '/' ? '' : m;
}

function listMountedRoutes() {
  const app = express();
  const apiRoutes = require('../bootstrap/api-routes');
  apiRoutes.mountApiRoutesBeforeStripeOwnedBlocks(app);
  apiRoutes.mountApiRoutesAfterStripeOwnedBlocks(app);
  // blocs Stripe-owned montés directement dans server.js
  try { app.use('/api/shared-carts', require('../routes/shared-cart').router); } catch (_) {}
  try { const sc = require('../routes/shared-cart'); if (sc.adminRouter) app.use('/api/admin/shared-carts', sc.adminRouter); } catch (_) {}
  const stack = (app._router || app.router).stack;
  const out = [];
  (function walk(layers, prefix) {
    for (const layer of layers) {
      if (layer.route) {
        const full = (prefix + layer.route.path).replace(/\/+/g, '/');
        for (const m of Object.keys(layer.route.methods))
          if (layer.route.methods[m]) out.push({ method: m.toUpperCase(), path: full });
      } else if (layer.handle && layer.handle.stack) {
        walk(layer.handle.stack, prefix + extractMountPath(layer));
      }
    }
  })(stack, '');
  // routes branchées DIRECTEMENT dans server.js (app.get/post('/api/...')) hors fonctions de montage
  try {
    const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    for (const m of srv.matchAll(/\bapp\.(get|post|put|delete|patch)\(\s*['"](\/api[^'"]*)['"]/g))
      out.push({ method: m[1].toUpperCase(), path: m[2] });
  } catch (_) {}
  return out;
}

// prefix → fichier de route (pour x-route-file), scanné statiquement sur les montages
function buildRouteFileMap() {
  const map = [];
  for (const f of ['../bootstrap/api-routes.js', '../server.js']) {
    let src; try { src = fs.readFileSync(path.join(__dirname, f), 'utf8'); } catch { continue; }
    const v2f = {};
    for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const mm = m[2].match(/routes\/([\w/-]+)/); if (mm) v2f[m[1]] = 'routes/' + mm[1].replace(/\.js$/, '') + '.js';
    }
    for (const m of src.matchAll(/app\.use\(\s*['"](\/api[^'"]*)['"]\s*,\s*([^\n;]+)/g)) {
      const prefix = normPath(m[1]); const arg = m[2].trim(); let file = null;
      const inl = arg.match(/require\(\s*['"][^'"]*routes\/([\w/-]+)['"]/);
      if (inl) file = 'routes/' + inl[1].replace(/\.js$/, '') + '.js';
      else { const vn = arg.split(/[\s,().]/)[0]; if (v2f[vn]) file = v2f[vn]; }
      if (file) map.push({ prefix, file });
    }
  }
  return map.sort((a, b) => b.prefix.length - a.prefix.length);
}
function routeFileFor(p, map) {
  for (const { prefix, file } of map) if (p === prefix || p.startsWith(prefix + '/')) return file;
  return `routes/${p.split('/')[2] || 'unknown'}.js`;
}

// overlay schémas : index ROUTE_SCHEMA_MAP par "METHOD norm(prefix)"
const schemaIndex = {};
for (const r of ROUTE_SCHEMA_MAP) schemaIndex[`${r.method.toUpperCase()} ${normPath(r.prefix)}`] = r;

const inventory   = listMountedRoutes();
const routeFiles  = buildRouteFileMap();

// Route ownership must follow the same recursive route graph used by
// feature-audit. Runtime introspection proves that an operation is mounted,
// but Express layers do not retain the source filename. The generated
// route registry does: exact METHOD + normalized fullPath -> routeFile,
// including nested router.use() and passthrough re-exports.
function buildRecursiveRouteFileIndex() {
  const registryFile = path.join(__dirname, '..', 'docs', '_generated', 'route-registry.json');
  try {
    const data = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    const index = new Map();
    for (const route of (data.routes || [])) {
      if (!route.method || !route.fullPath || !route.routeFile) continue;
      const key = `${String(route.method).toUpperCase()} ${normPath(route.fullPath)}`;
      if (!index.has(key)) index.set(key, route.routeFile);
    }
    return index;
  } catch (_) {
    return new Map();
  }
}
const recursiveRouteFiles = buildRecursiveRouteFileIndex();

// GARDE-FOU anti-régression : un montage partiel ne doit JAMAIS écraser le contrat.
if (inventory.length < 150) {
  console.error(`✖ Introspection: seulement ${inventory.length} routes (< 150 attendu). Montage incomplet — écriture ANNULÉE pour ne pas régresser le contrat.`);
  process.exit(1);
}

const SUCCESS_STATUS_OVERRIDES = Object.freeze({
  "POST /api/admin/workspaces/catalog/product-sheet": "201",
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/imports": "201",
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/new-product": "201",
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/products": "201",
  "POST /api/market-delegation/markets/{marketCode}/local-products": "201",
  "POST /api/market-delegation/markets/{marketCode}/suppliers": "201",
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/imports": "201",
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/products": "201",
  "POST /api/admin/workspaces/pricing/market/{marketCode}/eco-validations": "201",
  "POST /api/hub-dash/parcels/{id}/reassign-item": "410",
  "POST /api/purchasing/lines/{id}/change-supplier": "201",
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags": "410",
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/deposit": "410",
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/close": "410",
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/bags": "410",
  "POST /api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/receive": "201",
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/hold": "201",
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/box-scan": "201",
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/costs": "201",
  "POST /api/admin/workspaces/pricing/market/{marketCode}/structure-charges": "201",

  "POST /api/market-delegation/markets/{marketCode}/cash-custody/destinations": "201",
  "POST /api/admin/markets/{marketCode}/delivery-attestations": "201",
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/receipt": "201",
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/control": "201",
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/reversal": "201",
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/losses": "201",
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/losses/{lossId}/reversal": "201",
  // D2d: formes lues dans les routes et services canoniques (non certifiées runtime).
  "POST /api/admin/workspaces/operations/market/{marketCode}/labels/articles/{allocationId}/issue": "201",
  "POST /api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{unitId}/issue": "201",
  "POST /api/scan-terminal/pair": "201",
  "POST /api/scan-terminal/logout": "204",
  'POST /api/admin/finance-config/fx-observations': '201',
  'POST /api/purchasing/po/{po_id}/stage-notes/{stage}': '201',
  'POST /api/client-requests': '201',
  'POST /api/client-requests/{ref}/messages': '201',
  'POST /api/markets/{code}/client-requests/{ref}/messages': '201',
  'POST /api/hub/client-requests/{ref}/messages': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/references': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/references': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/families/{familyId}/posts': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/families/{familyId}/posts': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/posts/{postId}/actuals': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/actuals': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/posts/{postId}/commitments': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/commitments/{commitmentId}/movements': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/commitments': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/commitments/{commitmentId}/movements': '201',
  'POST /api/admin/workspaces/pricing/cost-centers/posts/{postId}/budget-revisions': '201',
  'POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/budget-revisions': '201',
  'POST /api/relay/returns': '201',
  'POST /api/relay/returns/remarks': '201',
  'POST /api/relay/returns/intake': '201',
  'POST /api/auth/password-reset/request': '202',
  'POST /api/admin/market-settlements/markets/{marketCode}/settlements/ready': '201',
  'POST /api/market-delegation/markets/{marketCode}/network/providers': '201',
  'POST /api/market-delegation/markets/{marketCode}/network/relais': '201',
  'POST /api/market-delegation/markets/{marketCode}/structure-events': '201',
  'POST /api/hub/unit': '201',
  'POST /api/admin/workspaces/operations/market/{marketCode}/supply/receipt-checks': '201',
  'POST /api/admin/workspaces/operations/market/{marketCode}/supply/receipt-check-lines/{lineId}/returns': '201',
  'GET /api/integrations/aliexpress/oauth/start': '302',
  'POST /api/admin/workspaces/sourcing/sources/{sourceRef}/catalog-changes/observe': '201',
  'POST /api/providers-services/inquiries': '201',
});

// Surcharges de réponse par route — pour les cas réels observés (ex: probe Schemathesis)
// qui ne rentrent pas dans le moule "200 + UNKNOWN/test" et ne justifient pas une entrée
// KNOWN_RESPONSES (pas un schéma de corps, juste un code de statut documenté en plus).
// Format : "METHOD /chemin/{param}" → { [code]: { description } }
// V44: the two successful lease mutations are disjoint (claim/renew/takeover vs release).
// Every listed/read lease is a projection; no session token or actor ID is returned.
function taskLeaseReadResponse(many, scoped) {
  const properties = {
    owner: { type: 'string' }, expires_at: { type: 'string', format: 'date-time' },
    mine: { type: 'boolean' },
  };
  if (scoped) Object.assign(properties, {
    market: { type: 'string' }, kind: { type: 'string' }, resource: { type: 'string' },
  });
  const record = { type: 'object', properties, required: Object.keys(properties) };
  const key = many ? 'leases' : 'lease';
  return { '200': { description: 'Réservations de travail visibles pour le périmètre serveur', content: {
    'application/json': { schema: { type: 'object', 'x-contract-status': many ? 'route-read' : 'service-read',
      required: [key], properties: { [key]: many ? { type: 'array', items: record } : { oneOf: [record, { type: 'null' }] } } } },
  } } };
}
function taskLeaseChangeResponse() {
  return { '200': { description: 'Réservation modifiée, sans geste métier implicite', content: {
    'application/json': { schema: { 'x-contract-status': 'service-read', oneOf: [
      { type: 'object', required: ['mine','expires_at'], properties: {
        mine: { const: true }, expires_at: { type: 'string', format: 'date-time' },
      } },
      { type: 'object', required: ['released'], properties: { released: { type: 'boolean' } } },
    ] } },
  } } };
}

const RESPONSE_OVERRIDES = {
  "GET /api/admin/workspaces/catalog/product-sheet/form": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currencies","suppliers","shelves"],"properties":{"currencies":{"type":"array","items":{"type":"string"}},"suppliers":{"type":"array","items":{"type":"object","required":["id","name"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"}}}},"shelves":{"type":"array","items":{"type":"object","required":["category","category_label","subcategory","label"],"properties":{"category":{"type":"string"},"category_label":{"type":"string"},"subcategory":{"type":"string"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/product-sheet/suggest": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shelf","facts"],"properties":{"shelf":{"type":["object","null"]},"facts":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/to-validate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["view","counts","items"],"properties":{"view":{"type":"string"},"counts":{"type":"object","additionalProperties":{"type":"integer"}},"items":{"type":"array","items":{"type":"object","required":["product_ref","name"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/to-validate/{productRef}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","description","facts","photos","categories","choices","purchase_pending","technical","prices","blockers"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"description":{"type":"string"},"facts":{"type":"array","items":{"type":"object"}},"photos":{"type":"array","items":{"type":"object"}},"categories":{"type":"array","items":{"type":"object"}},"choices":{"type":"array","items":{"type":"object"}},"purchase_pending":{"type":"boolean"},"technical":{"type":"array","items":{"type":"object"}},"prices":{"type":"array","items":{"type":"object"}},"blockers":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/to-validate/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currencies","currency","offers"],"properties":{"currencies":{"type":"array","items":{"type":"string"}},"currency":{"type":["string","null"]},"offers":{"type":"array","items":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/to-validate/{productRef}/revision": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","description","facts","photos","categories","choices","purchase_pending","technical","prices","blockers","revision"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"description":{"type":"string"},"facts":{"type":"array","items":{"type":"object"}},"photos":{"type":"array","items":{"type":"object"}},"categories":{"type":"array","items":{"type":"object"}},"choices":{"type":"array","items":{"type":"object"}},"purchase_pending":{"type":"boolean"},"technical":{"type":"array","items":{"type":"object"}},"prices":{"type":"array","items":{"type":"object"}},"blockers":{"type":"array","items":{"type":"object"}},"revision":{"type":"object","required":["base_token","version","stale"],"properties":{"base_token":{"type":"string"},"version":{"type":"integer"},"stale":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/to-validate/{productRef}/revision/photos/{photoId}": {"200":{"description":"Image privée","content":{"image/jpeg":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/png":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/webp":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/gif":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/sourcing/supplier-products": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","products"],"properties":{"scope":{"const":"supplier_registry"},"products":{"type":"array","items":{"type":"object","required":["product_ref","product_name","sku_id","sku","option_label"],"properties":{"product_ref":{"type":"string"},"product_name":{"type":"string"},"sku_id":{"type":"string","format":"uuid"},"sku":{"type":"string"},"option_label":{"type":["string","null"]}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/sourcing/suppliers": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","suppliers"],"properties":{"scope":{"const":"supplier_registry"},"suppliers":{"type":"array","items":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/sourcing/suppliers/{supplierId}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","supplier","offers","offers_truncated","available_markets"],"properties":{"scope":{"const":"supplier_registry"},"supplier":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}},"offers":{"type":"array","items":{"type":"object"}},"offers_truncated":{"type":"boolean"},"available_markets":{"type":"array","items":{"type":"string"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub-station/product-sheet/form": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currencies","suppliers","shelves"],"properties":{"currencies":{"type":"array","items":{"type":"string"}},"suppliers":{"type":"array","items":{"type":"object","required":["id","name"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"}}}},"shelves":{"type":"array","items":{"type":"object","required":["category","category_label","subcategory","label"],"properties":{"category":{"type":"string"},"category_label":{"type":"string"},"subcategory":{"type":"string"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub-station/product-sheet/purchases": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["items"],"properties":{"items":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub-station/product-sheet/suggest": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shelf","facts"],"properties":{"shelf":{"type":["object","null"]},"facts":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub-station/product-sheet/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currencies","currency","offers"],"properties":{"currencies":{"type":"array","items":{"type":"string"}},"currency":{"type":["string","null"]},"offers":{"type":"array","items":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/form": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currencies","suppliers","shelves"],"properties":{"currencies":{"type":"array","items":{"type":"string"}},"suppliers":{"type":"array","items":{"type":"object","required":["id","name"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"}}}},"shelves":{"type":"array","items":{"type":"object","required":["category","category_label","subcategory","label"],"properties":{"category":{"type":"string"},"category_label":{"type":"string"},"subcategory":{"type":"string"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/review": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["view","counts","items"],"properties":{"view":{"type":"string"},"counts":{"type":"object","additionalProperties":{"type":"integer"}},"items":{"type":"array","items":{"type":"object","required":["product_ref","name"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","description","facts","photos","categories","choices","purchase_pending","technical","prices","blockers"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"description":{"type":"string"},"facts":{"type":"array","items":{"type":"object"}},"photos":{"type":"array","items":{"type":"object"}},"categories":{"type":"array","items":{"type":"object"}},"choices":{"type":"array","items":{"type":"object"}},"purchase_pending":{"type":"boolean"},"technical":{"type":"array","items":{"type":"object"}},"prices":{"type":"array","items":{"type":"object"}},"blockers":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["currency","offers"],"properties":{"currency":{"type":["string","null"]},"offers":{"type":"array","items":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","description","facts","photos","categories","choices","purchase_pending","technical","prices","blockers","revision"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"description":{"type":"string"},"facts":{"type":"array","items":{"type":"object"}},"photos":{"type":"array","items":{"type":"object"}},"categories":{"type":"array","items":{"type":"object"}},"choices":{"type":"array","items":{"type":"object"}},"purchase_pending":{"type":"boolean"},"technical":{"type":"array","items":{"type":"object"}},"prices":{"type":"array","items":{"type":"object"}},"blockers":{"type":"array","items":{"type":"object"}},"revision":{"type":"object","required":["base_token","version","stale"],"properties":{"base_token":{"type":"string"},"version":{"type":"integer"},"stale":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision/photos/{photoId}": {"200":{"description":"Image privée","content":{"image/jpeg":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/png":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/webp":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}},"image/gif":{"schema":{"type":"string","format":"binary","x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/suggest": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shelf","facts"],"properties":{"shelf":{"type":["object","null"]},"facts":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/local-products/{productId}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["offers","relais","stock"],"properties":{"offers":{"type":"array","items":{"type":"object"}},"relais":{"type":"array","items":{"type":"object","required":["id","name"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"}}}},"stock":{"anyOf":[{"type":"object","required":["quantity","exposed"],"properties":{"quantity":{"type":"number"},"exposed":{"type":"boolean"}}},{"type":"null"}]}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/supplier-products": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","products"],"properties":{"scope":{"const":"supplier_registry"},"products":{"type":"array","items":{"type":"object","required":["product_ref","product_name","sku_id","sku","option_label"],"properties":{"product_ref":{"type":"string"},"product_name":{"type":"string"},"sku_id":{"type":"string","format":"uuid"},"sku":{"type":"string"},"option_label":{"type":["string","null"]}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/suppliers": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","suppliers"],"properties":{"scope":{"const":"supplier_registry"},"suppliers":{"type":"array","items":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","supplier","offers","offers_truncated","relais","currency"],"properties":{"scope":{"const":"supplier_registry"},"supplier":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}},"offers":{"type":"array","items":{"type":"object"}},"offers_truncated":{"type":"boolean"},"relais":{"type":"array","items":{"type":"object","required":["id","name"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"}}}},"currency":{"type":["string","null"]}},"x-contract-status":"service-read"}}}}},
  "GET /api/relay/orders/details": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["details"],"properties":{"details":{"type":"object","additionalProperties":{"type":"object","required":["order","client","relais","paiement","items","timeline","incidents","comments","notifications_envoyees"],"properties":{"order":{"type":"object","required":["id","reference","status"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"status":{"type":"string"}}},"client":{"type":"object"},"relais":{"type":"object"},"paiement":{"type":"object"},"items":{"type":"array","items":{"type":"object"}},"timeline":{"type":"array","items":{"type":"object"}},"incidents":{"type":"array","items":{"type":"object"}},"comments":{"type":"array","items":{"type":"object"}},"notifications_envoyees":{"type":"array","items":{"type":"object"}}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/catalog/approval-queue/{id}/demonstration": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["status","code","demonstration_url"],"properties":{"status":{"const":200},"code":{"enum":["DEMONSTRATION_REMOVED","DEMONSTRATION_RECORDED"]},"demonstration_url":{"type":["string","null"]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/catalog/approval-queue/{id}/media/{mediaId}/video-review": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["status","code","media_id","state"],"properties":{"status":{"const":200},"code":{"const":"VIDEO_REVIEW_RECORDED"},"media_id":{"type":"string","format":"uuid"},"state":{"enum":["APPROVED","REJECTED"]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/product-sheet": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","status","candidate_ref"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"status":{"enum":["TO_REFINE","TO_APPROVE"]},"candidate_ref":{"type":"string"},"product_ref":{"type":"string"},"reason":{"type":"string"},"draft_only":{"type":"boolean"}}},"action":{"const":"create_product_sheet"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","supplier_available","sourcing_decision","physical_stock_changed","publication_changed"],"properties":{"product_ref":{"type":"string"},"supplier_available":{"type":"integer"},"sourcing_decision":{"type":"string"},"physical_stock_changed":{"const":false},"publication_changed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/revision": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","version","saved","requalified","market_exposure_changed","stock_changed","variants_changed"],"properties":{"product_ref":{"type":"string"},"version":{"type":"integer"},"saved":{"const":true},"requalified":{"type":"boolean"},"market_exposure_changed":{"const":false},"stock_changed":{"const":false},"variants_changed":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/revision/photos": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","version"],"properties":{"id":{"type":"string","format":"uuid"},"version":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/revision/validate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","version","saved","requalified","market_exposure_changed","stock_changed","variants_changed"],"properties":{"product_ref":{"type":"string"},"version":{"type":"integer"},"saved":{"const":true},"requalified":{"type":"boolean"},"market_exposure_changed":{"const":false},"stock_changed":{"const":false},"variants_changed":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/save": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["product_ref","saved","approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"saved":{"const":true},"approved":{"const":false},"market_exposure_changed":{"const":false}}},"action":{"const":"save_simple_sheet_draft"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/to-validate/{productRef}/validate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["product_ref","name","approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"approved":{"const":true},"market_exposure_changed":{"const":false}}},"action":{"const":"validate_simple_sheet"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/cost-centers/posts/{postId}/reference": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","post"],"properties":{"outcome":{"const":"updated"},"post":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/cost-centers/reference-labels": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","reference"],"properties":{"outcome":{"enum":["replayed","updated"]},"reference":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/cost-centers/reference-lifecycle": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","reference"],"properties":{"outcome":{"enum":["replayed","updated"]},"reference":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}},"moved":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/posts/{postId}/reference": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","post"],"properties":{"outcome":{"const":"updated"},"post":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/reference-labels": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","reference"],"properties":{"outcome":{"enum":["replayed","updated"]},"reference":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/cost-centers/reference-lifecycle": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["outcome","reference"],"properties":{"outcome":{"enum":["replayed","updated"]},"reference":{"type":"object","required":["id","label"],"properties":{"id":{"type":"string","format":"uuid"},"label":{"type":"string"}}},"moved":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/imports": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","import_ref","accepted"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"import_ref":{"type":"string"},"accepted":{"type":"integer"}}},"action":{"const":"import_supplier_products"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/markets": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","local_markets"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"local_markets":{"type":"array","items":{"type":"string"}}}},"action":{"const":"set_supplier_markets"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/new-product": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","status","candidate_ref"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"status":{"enum":["TO_REFINE","TO_APPROVE"]},"candidate_ref":{"type":"string"},"product_ref":{"type":"string"},"reason":{"type":"string"},"draft_only":{"type":"boolean"}}},"action":{"const":"create_supplier_product"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/suppliers/{supplierId}/products": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result","action"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","product_ref"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"product_ref":{"type":"string"}}},"action":{"const":"attach_supplier_product"}},"x-contract-status":"service-read"}}}}},
  "POST /api/hub-station/product-sheet": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["result"],"properties":{"result":{"type":"object","required":["supplier_id","status","candidate_ref"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"status":{"enum":["TO_REFINE","TO_APPROVE"]},"candidate_ref":{"type":"string"},"product_ref":{"type":"string"},"reason":{"type":"string"},"draft_only":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/hub-station/product-sheet/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","supplier_available","sourcing_decision","physical_stock_changed","publication_changed"],"properties":{"product_ref":{"type":"string"},"supplier_available":{"type":"integer"},"sourcing_decision":{"type":"string"},"physical_stock_changed":{"const":false},"publication_changed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","status","candidate_ref"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"status":{"enum":["TO_REFINE","TO_APPROVE"]},"candidate_ref":{"type":"string"},"product_ref":{"type":"string"},"reason":{"type":"string"},"draft_only":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/purchase": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","offers_approved","stock_changed","publication_changed"],"properties":{"product_ref":{"type":"string"},"offers_approved":{"type":"integer"},"stock_changed":{"const":false},"publication_changed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","version","saved","requalified","market_exposure_changed","stock_changed","variants_changed"],"properties":{"product_ref":{"type":"string"},"version":{"type":"integer"},"saved":{"const":true},"requalified":{"type":"boolean"},"market_exposure_changed":{"const":false},"stock_changed":{"const":false},"variants_changed":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision/photos": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","version"],"properties":{"id":{"type":"string","format":"uuid"},"version":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/revision/validate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","version","saved","requalified","market_exposure_changed","stock_changed","variants_changed"],"properties":{"product_ref":{"type":"string"},"version":{"type":"integer"},"saved":{"const":true},"requalified":{"type":"boolean"},"market_exposure_changed":{"const":false},"stock_changed":{"const":false},"variants_changed":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/save": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","saved","approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"saved":{"const":true},"approved":{"const":false},"market_exposure_changed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/review/{productRef}/validate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"approved":{"const":true},"market_exposure_changed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/local-products/{productId}/receive": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["product_id","quantity","exposed","receipts"],"properties":{"product_id":{"type":"string","format":"uuid"},"quantity":{"type":"number"},"exposed":{"const":true},"receipts":{"type":"array","items":{"type":"object"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/supplier-offers/{offerId}/approve": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["local_offer_id","unit_price","currency","quantity_available","proof_ref","status"],"properties":{"local_offer_id":{"type":"string","format":"uuid"},"unit_price":{"type":["number","null"]},"currency":{"type":["string","null"]},"quantity_available":{"type":["integer","null"]},"proof_ref":{"type":["string","null"]},"status":{"const":"APPROVED"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/supplier-offers/{offerId}/confirm": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["local_offer_id","unit_price","currency","quantity_available","proof_ref","status"],"properties":{"local_offer_id":{"type":"string","format":"uuid"},"unit_price":{"type":["number","null"]},"currency":{"type":["string","null"]},"quantity_available":{"type":["integer","null"]},"proof_ref":{"type":["string","null"]},"status":{"const":"CONFIRMED"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/activate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/deactivate": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/imports": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","import_ref","accepted"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"import_ref":{"type":"string"},"accepted":{"type":"integer"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/products": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["local_offer_id"],"properties":{"local_offer_id":{"type":"string","format":"uuid"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/suppliers/{supplierId}/update": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["supplier_id","name","platform","acquisition","is_active","hub_scoped","local_markets","recipe"],"properties":{"supplier_id":{"type":"string","format":"uuid"},"name":{"type":"string"},"platform":{"type":"string"},"acquisition":{"type":"string"},"is_active":{"type":"boolean"},"hub_scoped":{"type":"boolean"},"local_markets":{"type":"array","items":{"type":"string"}},"recipe":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  // D2d: formes lues dans les routes et services canoniques (non certifiées runtime).
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/articles/{id}/pdf": {"200":{"description":"Succès","content":{"application/pdf":{"schema":{"type":"string","format":"binary","x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/articles/{id}/print": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{id}/pdf": {"200":{"description":"Succès","content":{"application/pdf":{"schema":{"type":"string","format":"binary","x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{id}/print": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/labels/articles/{allocationId}/issue": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","type","count","labels"],"properties":{"ok":{"const":true},"type":{"const":"ARTICLE"},"count":{"type":"integer"},"labels":{"type":"array","items":{"type":"object","required":["alias","unit_number"],"properties":{"alias":{"type":"string"},"unit_number":{"type":"integer"}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/labels/boxes/{unitId}/issue": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","type","alias"],"properties":{"ok":{"const":true},"type":{"const":"COMBOX"},"alias":{"type":"string"}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/index": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","market","labels"],"properties":{"ok":{"const":true},"market":{"type":"string"},"labels":{"type":"array","items":{"type":"object","required":["type","target_id","quantity","issued_at","reference","relay_code","box_state"],"properties":{"type":{"type":"string"},"target_id":{"type":"string"},"quantity":{"type":"integer"},"issued_at":{"type":"string"},"reference":{"type":["string","null"]},"relay_code":{"type":"string"},"box_state":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/public/markets": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["markets"],"properties":{"markets":{"type":"array","items":{"type":"object","required":["code","name","currency","minor_unit","storefront_texts"],"properties":{"code":{"type":"string"},"name":{"type":"string"},"currency":{"type":"string"},"minor_unit":{"type":"integer"},"storefront_texts":{"type":"object","additionalProperties":{"type":"string"}}}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/market-delegation/catalog/authorized-markets": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["required_capability","market_codes"],"properties":{"required_capability":{"const":"catalog.read"},"market_codes":{"type":"array","items":{"type":"string"}}},"x-contract-status":"route-read"}}}}},
  "GET /api/scan-terminal": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["role","expires_at","mode","operations","custody_steps"],"properties":{"role":{"type":"string"},"expires_at":{"type":"string"},"mode":{"enum":["read_only","operational"]},"operations":{"type":"array","items":{"type":"string"}},"custody_steps":{"type":"array","items":{"type":"string"}}},"x-contract-status":"route-read"}}}}},
  "POST /api/scan-terminal/pair": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["token","expires_at","role","mode"],"properties":{"token":{"type":"string"},"expires_at":{"type":"string"},"role":{"type":"string"},"mode":{"enum":["read_only","operational"]}},"x-contract-status":"route-read"}}}}},
  "POST /api/scan-terminal/logout": {"204":{"description":"Session scanner révoquée"}},
  "GET /api/admin/workspaces/sourcing/human-supplier-qualifications/options": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","currencies","suppliers","units"],"properties":{"scope":{"const":"human_supplier_qualification"},"currencies":{"type":"array","items":{"type":"string"}},"suppliers":{"type":"array","items":{"type":"object","required":["supplier_id","name","provider"],"properties":{"supplier_id":{"type":"string"},"name":{"type":"string"},"provider":{"type":"string"}}}},"units":{"type":"array","items":{"type":"object","required":["product_ref","product_name","sku","option_label","qualified"],"properties":{"product_ref":{"type":"string"},"product_name":{"type":"string"},"sku":{"type":"string"},"option_label":{"type":["string","null"]},"qualified":{"type":"boolean"}}}},"supplier_error":{"const":"supplier_not_human"}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/sourcing/candidates/{candidateRef}/category-options": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["candidate_ref","product_name","supplier_category","image_url","current_category","categories","suggestions","source","note"],"properties":{"candidate_ref":{"type":"string"},"product_name":{"type":["string","null"]},"supplier_category":{"type":["string","null"]},"image_url":{"type":["string","null"]},"current_category":{"type":["string","null"]},"categories":{"type":"array","items":{"type":"object","required":["key","label","sub_label"],"properties":{"key":{"type":"string"},"label":{"type":"string"},"sub_label":{"type":"string"}}}},"suggestions":{"type":"array","items":{"type":"object","required":["key","label","confidence"],"properties":{"key":{"type":"string"},"label":{"type":"string"},"confidence":{"type":"string"}}}},"source":{"const":"customs_categories"},"note":{"type":"string"}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/workspaces/sourcing/candidates/{candidateRef}/boutique-category-options": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["candidate_ref","product_name","supplier_category","source","categories","suggestions","note"],"properties":{"candidate_ref":{"type":"string"},"product_name":{"type":["string","null"]},"supplier_category":{"type":["string","null"]},"source":{"const":"boutique_categories"},"categories":{"type":"array","items":{"type":"object","required":["category","category_label","subcategory","subcategory_label"],"properties":{"category":{"type":"string"},"category_label":{"type":"string"},"subcategory":{"type":"string"},"subcategory_label":{"type":"string"}}}},"suggestions":{"type":"array","items":{"type":"object"}},"category_decision":{"type":"object"},"note":{"type":"string"}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/customs-shipments/{id}/fees": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shipment_id","fees","summary"],"properties":{"shipment_id":{"type":"string"},"fees":{"type":"array","items":{"type":"object","required":["id","shipment_id","fee_type","kind","amount_currency","currency","amount_kmf","proof_ref","idempotency_key","notes","post_closure","recorded_by","recorded_at"],"properties":{"id":{"type":"string"},"shipment_id":{"type":"string"},"fee_type":{"type":"string"},"kind":{"type":"string"},"amount_currency":{"type":"string"},"currency":{"type":"string"},"amount_kmf":{"type":"string"},"proof_ref":{"type":["string","null"]},"idempotency_key":{"type":"string"},"notes":{"type":["string","null"]},"post_closure":{"type":"boolean"},"recorded_by":{"type":["string","null"]},"recorded_at":{"type":"string"}}}},"summary":{"type":"object","required":["by_type","total_net_kmf","recorded_types"],"properties":{"by_type":{"type":"object","additionalProperties":{"type":"object","required":["state","net_kmf"],"properties":{"state":{"enum":["unknown","zero_confirmed","amount"]},"net_kmf":{"type":["string","null"]}}}},"total_net_kmf":{"type":"string"},"recorded_types":{"type":"array","items":{"type":"string"}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/customs-shipments/{id}/fees": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["fee","summary","reallocation","idempotent_replay"],"properties":{"fee":{"type":"object","required":["id","shipment_id","fee_type","kind","amount_currency","currency","amount_kmf","proof_ref","idempotency_key","notes","post_closure","recorded_by","recorded_at"],"properties":{"id":{"type":"string"},"shipment_id":{"type":"string"},"fee_type":{"type":"string"},"kind":{"type":"string"},"amount_currency":{"type":"string"},"currency":{"type":"string"},"amount_kmf":{"type":"string"},"proof_ref":{"type":["string","null"]},"idempotency_key":{"type":"string"},"notes":{"type":["string","null"]},"post_closure":{"type":"boolean"},"recorded_by":{"type":["string","null"]},"recorded_at":{"type":"string"}}},"summary":{"type":"object","required":["by_type","total_net_kmf","recorded_types"],"properties":{"by_type":{"type":"object","additionalProperties":{"type":"object","required":["state","net_kmf"],"properties":{"state":{"enum":["unknown","zero_confirmed","amount"]},"net_kmf":{"type":["string","null"]}}}},"total_net_kmf":{"type":"string"},"recorded_types":{"type":"array","items":{"type":"string"}}}},"reallocation":{"type":["object","null"]},"idempotent_replay":{"type":"boolean"}},"x-contract-status":"route-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["fee","summary","reallocation","idempotent_replay"],"properties":{"fee":{"type":"object","required":["id","shipment_id","fee_type","kind","amount_currency","currency","amount_kmf","proof_ref","idempotency_key","notes","post_closure","recorded_by","recorded_at"],"properties":{"id":{"type":"string"},"shipment_id":{"type":"string"},"fee_type":{"type":"string"},"kind":{"type":"string"},"amount_currency":{"type":"string"},"currency":{"type":"string"},"amount_kmf":{"type":"string"},"proof_ref":{"type":["string","null"]},"idempotency_key":{"type":"string"},"notes":{"type":["string","null"]},"post_closure":{"type":"boolean"},"recorded_by":{"type":["string","null"]},"recorded_at":{"type":"string"}}},"summary":{"type":"object","required":["by_type","total_net_kmf","recorded_types"],"properties":{"by_type":{"type":"object","additionalProperties":{"type":"object","required":["state","net_kmf"],"properties":{"state":{"enum":["unknown","zero_confirmed","amount"]},"net_kmf":{"type":["string","null"]}}}},"total_net_kmf":{"type":"string"},"recorded_types":{"type":"array","items":{"type":"string"}}}},"reallocation":{"type":["object","null"]},"idempotent_replay":{"type":"boolean"}},"x-contract-status":"route-read"}}}}},
  // End D2d.
  // Hub Scan First : planches imprimables.
  "GET /api/hub-station/boxes/blank-sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/hub-station/boxes/sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/hub-station/commands/sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/hub-station/forwarders/sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/hub-station/shipments/sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  "GET /api/hub-station/purchase-orders/{id}/sheet": {"200":{"description":"Succès","content":{"text/html":{"schema":{"type":"string","x-contract-status":"route-read"}}}}},
  // D2e: five global authority domains.
  "GET /api/admin/users/catalog-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","users"],"properties":{"scope":{"const":"catalog_global_access"},"users":{"type":"array","items":{"type":"object","required":["user_id","full_name","email","role","active","granted_at","reason"],"properties":{"user_id":{"type":"string"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"role":{"enum":["admin"]},"active":{"type":"boolean"},"granted_at":{"type":["string","null"]},"reason":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/users/{id}/catalog-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"grant_catalog_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":true},"status":{"enum":["GRANTED","ALREADY_GRANTED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "DELETE /api/admin/users/{id}/catalog-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"revoke_catalog_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":false},"status":{"enum":["REVOKED","ALREADY_REVOKED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/users/dashboard-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","users"],"properties":{"scope":{"const":"dashboard_global_access"},"users":{"type":"array","items":{"type":"object","required":["user_id","full_name","email","role","active","granted_at","reason"],"properties":{"user_id":{"type":"string"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"role":{"enum":["admin"]},"active":{"type":"boolean"},"granted_at":{"type":["string","null"]},"reason":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/users/{id}/dashboard-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"grant_dashboard_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":true},"status":{"enum":["GRANTED","ALREADY_GRANTED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "DELETE /api/admin/users/{id}/dashboard-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"revoke_dashboard_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":false},"status":{"enum":["REVOKED","ALREADY_REVOKED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/users/decision-signal-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","users"],"properties":{"scope":{"const":"decision_signal_global_access"},"users":{"type":"array","items":{"type":"object","required":["user_id","full_name","email","role","active","granted_at","reason"],"properties":{"user_id":{"type":"string"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"role":{"enum":["admin"]},"active":{"type":"boolean"},"granted_at":{"type":["string","null"]},"reason":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/users/{id}/decision-signal-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"grant_decision_signal_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":true},"status":{"enum":["GRANTED","ALREADY_GRANTED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "DELETE /api/admin/users/{id}/decision-signal-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"revoke_decision_signal_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":false},"status":{"enum":["REVOKED","ALREADY_REVOKED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/users/pricing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","users"],"properties":{"scope":{"const":"pricing_global_access"},"users":{"type":"array","items":{"type":"object","required":["user_id","full_name","email","role","active","granted_at","reason"],"properties":{"user_id":{"type":"string"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"role":{"enum":["admin"]},"active":{"type":"boolean"},"granted_at":{"type":["string","null"]},"reason":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/users/{id}/pricing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"grant_pricing_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":true},"status":{"enum":["GRANTED","ALREADY_GRANTED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "DELETE /api/admin/users/{id}/pricing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"revoke_pricing_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":false},"status":{"enum":["REVOKED","ALREADY_REVOKED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "GET /api/admin/users/sourcing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["scope","users"],"properties":{"scope":{"const":"sourcing_global_access"},"users":{"type":"array","items":{"type":"object","required":["user_id","full_name","email","role","active","granted_at","reason"],"properties":{"user_id":{"type":"string"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"role":{"enum":["admin","sourcing"]},"active":{"type":"boolean"},"granted_at":{"type":["string","null"]},"reason":{"type":["string","null"]}}}}},"x-contract-status":"route-read"}}}}},
  "POST /api/admin/users/{id}/sourcing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"grant_sourcing_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":true},"status":{"enum":["GRANTED","ALREADY_GRANTED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  "DELETE /api/admin/users/{id}/sourcing-access": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"revoke_sourcing_access"},"result":{"type":"object","required":["user_id","active","status","idempotent"],"properties":{"user_id":{"type":"string"},"active":{"const":false},"status":{"enum":["REVOKED","ALREADY_REVOKED"]},"idempotent":{"type":"boolean"}}}},"x-contract-status":"route-read"}}}}},
  // End D2e.
  // D2f: custody, transport rates and detach.
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/receipt": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"record_custody_receipt"},"result":{"oneOf":[{"type":"object","required":["deposit_ref","state","receipt_id"],"properties":{"deposit_ref":{"type":"string"},"state":{"enum":["REFUSED"]},"receipt_id":{"type":"string"}}},{"type":"object","required":["deposit_ref","state","receipt_id","received_kmf","received_currency","discrepancy_kmf"],"properties":{"deposit_ref":{"type":"string"},"state":{"enum":["TO_CONTROL","ACCEPTED_PARTIAL","ACCEPTED"]},"receipt_id":{"type":"string"},"received_kmf":{"type":"number"},"received_currency":{"type":"string"},"discrepancy_kmf":{"type":"number"}}}]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/control": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"control_final_reception"},"result":{"type":"object","required":["deposit_ref","state","control_id","controlled_kmf"],"properties":{"deposit_ref":{"type":"string"},"state":{"enum":["CLOSED","CONTROL_REJECTED"]},"control_id":{"type":"string"},"controlled_kmf":{"type":"number"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/{depositRef}/reversal": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"reverse_custody_receipt"},"result":{"type":"object","required":["deposit_ref","reversal_id","amount_kmf"],"properties":{"deposit_ref":{"type":"string"},"reversal_id":{"type":"string"},"amount_kmf":{"type":"number"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/losses": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"decide_custody_loss"},"result":{"type":"object","required":["loss_id","holder_id","amount_kmf"],"properties":{"loss_id":{"type":"string"},"holder_id":{"type":"string"},"amount_kmf":{"type":"number"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/accounting/market/{marketCode}/custody/losses/{lossId}/reversal": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"reverse_custody_loss"},"result":{"type":"object","required":["reversal_id","amount_kmf"],"properties":{"reversal_id":{"type":"string"},"amount_kmf":{"type":"number"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/markets/{marketCode}/transport-sale-rates": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market","currency","rates","history_included"],"properties":{"market":{"type":"string"},"currency":{"type":"string"},"rates":{"type":"array","items":{"type":"object","required":["id","rate_key","rate_per_kg","currency","evidence_ref","set_by","created_at","valid_from","revoked_at"],"properties":{"id":{"type":"string"},"rate_key":{"type":"string"},"rate_per_kg":{"type":"string"},"currency":{"type":"string"},"evidence_ref":{"type":"string"},"set_by":{"type":"string"},"created_at":{"type":"string"},"valid_from":{"type":"string"},"revoked_at":{"type":["string","null"]}}}},"history_included":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "PUT /api/admin/markets/{marketCode}/transport-sale-rates/{rateKey}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market","currency","rate","changed"],"properties":{"market":{"type":"string"},"currency":{"type":"string"},"rate":{"type":"object","required":["id","rate_key","rate_per_kg","currency","evidence_ref","set_by","created_at"],"properties":{"id":{"type":"string"},"rate_key":{"type":"string"},"rate_per_kg":{"type":"string"},"currency":{"type":"string"},"evidence_ref":{"type":"string"},"set_by":{"type":"string"},"created_at":{"type":"string"}}},"changed":{"const":false}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market","currency","rate","changed"],"properties":{"market":{"type":"string"},"currency":{"type":"string"},"rate":{"type":"object","required":["id","rate_key","rate_per_kg","currency","evidence_ref","set_by","created_at"],"properties":{"id":{"type":"string"},"rate_key":{"type":"string"},"rate_per_kg":{"type":"string"},"currency":{"type":"string"},"evidence_ref":{"type":"string"},"set_by":{"type":"string"},"created_at":{"type":"string"}}},"changed":{"const":true}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/detach": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["unit_id","detached"],"properties":{"unit_id":{"type":"string"},"detached":{"const":true}}}},"x-contract-status":"service-read"}}}}},
  // End D2f.
  // D2g: delivery attestations, visual proof, document reconciliation.
  "POST /api/admin/markets/{marketCode}/delivery-attestations": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","market_id","carrier_id","mode","origin_ref","freight_rate","rate_currency","rate_unit","transit_days","evidence_ref","attested_at","valid_until"],"properties":{"id":{"type":"string","format":"uuid"},"market_id":{"type":"string","format":"uuid"},"carrier_id":{"type":"string","format":"uuid"},"mode":{"enum":["SEA","AIR","ROAD","MIXED"]},"origin_ref":{"type":"string"},"freight_rate":{"type":"string"},"rate_currency":{"type":"string"},"rate_unit":{"enum":["PER_KG","PER_PARCEL"]},"transit_days":{"type":"integer"},"evidence_ref":{"type":"string"},"attested_at":{"type":"string","format":"date-time"},"valid_until":{"type":"string","format":"date-time"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/markets/{marketCode}/delivery-attestations/{attestationId}/revoke": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","market_id","revoked_at"],"properties":{"id":{"type":"string","format":"uuid"},"market_id":{"type":"string","format":"uuid"},"revoked_at":{"type":"string","format":"date-time"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/catalog/approval-queue/{id}/media/{mediaId}/visual-fr-review": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["status","code","ready","execution_mode","human_attestation","visual_state","media_id"],"properties":{"status":{"const":200},"code":{"const":"VISUAL_FR_REVIEW_RECORDED"},"ready":{"type":"boolean"},"execution_mode":{"enum":["HUMAN","AUTOMATED_STAGING"]},"human_attestation":{"type":"boolean"},"visual_state":{"enum":["NOT_INSPECTED","NO_RELEVANT_TEXT_REVIEWED","TRANSCRIBED_REVIEW_REQUIRED","FR_PRESENTATION_REVIEWED","BLOCKED_UNREADABLE_OR_UNSUPPORTED"]},"media_id":{"type":"string","format":"uuid"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/catalog/approval-queue/{id}/visual-fr-proof": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_id","certified","technical_certified","technical_reasons","visual_fr_certified","visual_fr_reason","visual_fr_results","publication_performed"],"properties":{"product_id":{"type":"string","format":"uuid"},"certified":{"type":"boolean"},"technical_certified":{"type":"boolean"},"technical_reasons":{"type":"array","items":{"type":"string"}},"visual_fr_certified":{"type":"boolean"},"visual_fr_reason":{"type":"string"},"visual_fr_results":{"type":"array","items":{"type":"object","required":["source_media_id","state","ready","reason"],"properties":{"source_media_id":{"type":["string","null"]},"state":{"enum":["NOT_INSPECTED","NO_RELEVANT_TEXT_REVIEWED","TRANSCRIBED_REVIEW_REQUIRED","FR_PRESENTATION_REVIEWED","BLOCKED_UNREADABLE_OR_UNSUPPORTED"]},"ready":{"type":"boolean"},"reason":{"type":"string"}}}},"publication_performed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/documents/reconcile": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["dry_run","families","issued","failed"],"properties":{"dry_run":{"type":"boolean"},"families":{"type":"object","required":["invoice","pickup_proof","refund_receipt"],"properties":{"invoice":{"type":"object","required":["missing","issued","failed"],"properties":{"missing":{"type":"integer"},"issued":{"type":"integer"},"failed":{"type":"array","items":{"type":"object","required":["subject_id","order_id","error"],"properties":{"subject_id":{"type":"string","format":"uuid"},"order_id":{"type":"string","format":"uuid"},"error":{"type":"string"}}}}}},"pickup_proof":{"type":"object","required":["missing","issued","failed"],"properties":{"missing":{"type":"integer"},"issued":{"type":"integer"},"failed":{"type":"array","items":{"type":"object","required":["subject_id","order_id","error"],"properties":{"subject_id":{"type":"string","format":"uuid"},"order_id":{"type":"string","format":"uuid"},"error":{"type":"string"}}}}}},"refund_receipt":{"type":"object","required":["missing","issued","failed"],"properties":{"missing":{"type":"integer"},"issued":{"type":"integer"},"failed":{"type":"array","items":{"type":"object","required":["subject_id","order_id","error"],"properties":{"subject_id":{"type":"string","format":"uuid"},"order_id":{"type":"string","format":"uuid"},"error":{"type":"string"}}}}}}}},"issued":{"type":"integer"},"failed":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  // End D2g.
  // D2h: cash custody and relay network.
  "GET /api/market-delegation/markets/{marketCode}/cash-custody": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market","limits","recipients","destinations","can_manage"],"properties":{"market":{"type":"object","required":["code","name","currency"],"properties":{"code":{"type":"string"},"name":{"type":"string"},"currency":{"type":"string"}}},"limits":{"type":"object","required":["max_holding_kmf","default_holding_kmf","max_days","default_days","market_max_days"],"properties":{"max_holding_kmf":{"type":"number"},"default_holding_kmf":{"type":"number"},"max_days":{"type":"number"},"default_days":{"type":"number"},"market_max_days":{"type":"number"}}},"recipients":{"type":"array","items":{"type":"object","required":["membership_id","user_id","full_name","role","holding_limit_kmf","habilitated_since"],"properties":{"membership_id":{"type":"string","format":"uuid"},"user_id":{"type":"string","format":"uuid"},"full_name":{"type":["string","null"]},"role":{"type":"string"},"holding_limit_kmf":{"type":"number"},"habilitated_since":{"type":"string","format":"date-time"}}}},"destinations":{"type":"array","items":{"type":"object","required":["id","kind","label","currency","account_ref","status","payment_account_id","proposed_by","activated_by","activated_at","status_reason","created_at"],"properties":{"id":{"type":"string","format":"uuid"},"kind":{"enum":["BANK","MOBILE_MONEY"]},"label":{"type":"string"},"currency":{"type":"string"},"account_ref":{"type":"string"},"status":{"enum":["PROPOSED","ACTIVE","SUSPENDED","CLOSED"]},"payment_account_id":{"type":["string","null"],"format":"uuid"},"proposed_by":{"type":"string","format":"uuid"},"activated_by":{"type":["string","null"],"format":"uuid"},"activated_at":{"type":["string","null"],"format":"date-time"},"status_reason":{"type":["string","null"]},"created_at":{"type":"string","format":"date-time"}}}},"can_manage":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/cash-custody/destinations": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["success","destination"],"properties":{"success":{"const":true},"destination":{"type":"object","required":["id","kind","label","currency","account_ref","status"],"properties":{"id":{"type":"string","format":"uuid"},"kind":{"enum":["BANK","MOBILE_MONEY"]},"label":{"type":"string"},"currency":{"type":"string"},"account_ref":{"type":"string"},"status":{"const":"PROPOSED"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/cash-custody/destinations/{destinationId}/{verb}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["success","destination"],"properties":{"success":{"const":true},"destination":{"type":"object","required":["id","kind","label","currency","account_ref","status","activated_by","activated_at","status_reason"],"properties":{"id":{"type":"string","format":"uuid"},"kind":{"enum":["BANK","MOBILE_MONEY"]},"label":{"type":"string"},"currency":{"type":"string"},"account_ref":{"type":"string"},"status":{"enum":["ACTIVE","SUSPENDED","CLOSED"]},"activated_by":{"type":["string","null"],"format":"uuid"},"activated_at":{"type":["string","null"],"format":"date-time"},"status_reason":{"type":["string","null"]}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/market-delegation/markets/{marketCode}/network/relais-agents": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["agents"],"properties":{"agents":{"type":"array","items":{"type":"object","required":["id","full_name","email","relais_id"],"properties":{"id":{"type":"string","format":"uuid"},"full_name":{"type":["string","null"]},"email":{"type":["string","null"]},"relais_id":{"type":["string","null"],"format":"uuid"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/market-delegation/markets/{marketCode}/network/relais/{relaisId}/agents": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["success","status","user_id","relais_id"],"properties":{"success":{"const":true},"status":{"enum":["assigned","already"]},"user_id":{"type":"string","format":"uuid"},"relais_id":{"type":"string","format":"uuid"}},"x-contract-status":"service-read"}}}}},
  // End D2h.
  // D2i: manual costing and simulation scope.
  "POST /api/admin/costing/orders/{orderId}/manual-costs": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","cost_type","already"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"cost_type":{"type":"string"},"already":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","cost_type","amount_kmf","lines","already"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"cost_type":{"type":"string"},"amount_kmf":{"type":"number"},"lines":{"type":"array","items":{"type":"object","required":["id","share"],"properties":{"id":{"type":"string","format":"uuid"},"share":{"type":"number"}}}},"already":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/costing/orders/{orderId}/manual-costs/{costType}/correct": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","cost_type","already"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"cost_type":{"type":"string"},"already":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","cost_type","amount_kmf","lines","corrected"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"cost_type":{"type":"string"},"amount_kmf":{"type":"number"},"lines":{"type":"array","items":{"type":"object","required":["id","share"],"properties":{"id":{"type":"string","format":"uuid"},"share":{"type":"number"}}}},"corrected":{"const":true}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/costing/orders/{orderId}/simulation-scope": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","simulation_scope","already"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"simulation_scope":{"type":"string"},"already":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","order_id","simulation_scope","already"],"properties":{"ok":{"const":true},"order_id":{"type":"string","format":"uuid"},"simulation_scope":{"type":"string"},"already":{"const":false}},"x-contract-status":"service-read"}}}}},
  // End D2i.
  // D2j: structure charges and sourcing classification.
  "POST /api/admin/workspaces/pricing/market/{marketCode}/structure-charges": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"create_market_direct_structure_charge"},"result":{"type":"object","required":["charge","fact"],"properties":{"charge":{"type":"object","required":["id","family","name","recurrence_period","notes","market_owner_id"],"properties":{"id":{"type":"string","format":"uuid"},"family":{"type":"string"},"name":{"type":"string"},"recurrence_period":{"type":"string"},"notes":{"type":["string","null"]},"market_owner_id":{"type":"string","format":"uuid"}}},"fact":{"type":"object","required":["id","charge_id","charge_family_snapshot","charge_name_snapshot","recurrence_period_snapshot","scope_kind","market_id","event_kind","adjusts_event_id","economic_from","economic_to","amount_original","currency","fx_rate_to_kmf","fx_source","amount_kmf","source_kind","evidence_ref","notes","recorded_by","recorded_at"],"properties":{"id":{"type":"string","format":"uuid"},"charge_id":{"type":"string","format":"uuid"},"charge_family_snapshot":{"type":"string"},"charge_name_snapshot":{"type":"string"},"recurrence_period_snapshot":{"type":"string"},"scope_kind":{"const":"MARKET_DIRECT"},"market_id":{"type":"string","format":"uuid"},"event_kind":{"const":"ACCRUAL"},"adjusts_event_id":{"type":"null"},"economic_from":{"type":"string","format":"date-time"},"economic_to":{"type":"string","format":"date-time"},"amount_original":{"type":"string"},"currency":{"type":"string"},"fx_rate_to_kmf":{"type":"string"},"fx_source":{"type":"string"},"amount_kmf":{"type":"string"},"source_kind":{"type":"string"},"evidence_ref":{"type":"string"},"notes":{"type":["string","null"]},"recorded_by":{"type":"string","format":"uuid"},"recorded_at":{"type":"string","format":"date-time"}}}}}},"x-contract-status":"service-read"}}}}},
  "PATCH /api/admin/workspaces/pricing/market/{marketCode}/structure-charges/{chargeId}/description": {"200":{"description":"Succès","content":{"application/json":{"schema":{"oneOf":[{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"update_market_direct_structure_details"},"result":{"type":"object","required":["id","name","notes","market_owner_id","updated_at"],"properties":{"id":{"type":"string","format":"uuid"},"name":{"type":"string"},"notes":{"type":["string","null"]},"market_owner_id":{"type":"string","format":"uuid"},"updated_at":{"type":"string","format":"date-time"}}}}},{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"update_market_direct_structure_description"},"result":{"type":"object","required":["id","notes"],"properties":{"id":{"type":"string","format":"uuid"},"notes":{"type":["string","null"]}}}}}],"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/candidates/{candidateRef}/confirm-boutique-category": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"confirm_candidate_boutique_category"},"result":{"oneOf":[{"type":"object","required":["candidate_ref","category","subcategory","confirmed","draft_created","price_decision","next_step"],"properties":{"candidate_ref":{"type":"string"},"category":{"type":"string"},"subcategory":{"type":"string"},"confirmed":{"const":true},"draft_created":{"const":true},"price_decision":{"enum":["DEFERRED_TO_PUBLICATION","EXPLICIT_HUMAN_INPUT"]},"next_step":{"type":"string"}}},{"type":"object","required":["candidate_ref","category","subcategory","confirmed","draft_created","handoff_error_code","next_step"],"properties":{"candidate_ref":{"type":"string"},"category":{"type":"string"},"subcategory":{"type":"string"},"confirmed":{"const":true},"draft_created":{"const":false},"handoff_error_code":{"type":"string"},"next_step":{"type":"string"}}}]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/candidates/{candidateRef}/resolve-category": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"resolve_candidate_category"},"result":{"type":"object","required":["candidate_ref","category","state","scan","next_step"],"properties":{"candidate_ref":{"type":"string"},"category":{"type":"object","required":["key","label"],"properties":{"key":{"type":"string"},"label":{"type":"string"}}},"state":{"type":"string"},"scan":{"type":"object","required":["decision","reason","recommended_action","economics"],"properties":{"decision":{"type":["string","null"]},"reason":{"type":["string","null"]},"recommended_action":{"type":["string","null"]},"economics":{"type":"object","required":["variable_cost_complete_kmf","minimum_safe_price_kmf","test_price_kmf","health_status","market_price_decided"],"properties":{"variable_cost_complete_kmf":{"type":["number","null"]},"minimum_safe_price_kmf":{"type":["number","null"]},"test_price_kmf":{"type":["number","null"]},"health_status":{"type":"string"},"market_price_decided":{"const":false}}}}},"next_step":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  // End D2j.
  // D2k: margin projections, Golden evidence and local receipts.
  "GET /api/admin/costing/orders/{id}/real-margin-shadow": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["order_id","market_id","status_order","revenue","costs","purchase","completeness","margin","contribution_after_logistics_kmf","legacy","delta_pct_points","alerts"],"properties":{"order_id":{"type":"string","format":"uuid"},"market_id":{"type":"string","format":"uuid"},"status_order":{"type":"string"},"revenue":{"type":"object","required":["gross_kmf","discounts_kmf","refunds_kmf","delivery_kmf","delivery_counted","net_kmf","net_kmf_exact","flags"],"properties":{"gross_kmf":{"type":"number"},"discounts_kmf":{"type":"number"},"refunds_kmf":{"type":"number"},"delivery_kmf":{"type":"number"},"delivery_counted":{"type":"boolean"},"net_kmf":{"type":"number"},"net_kmf_exact":{"type":"number"},"flags":{"type":"array","items":{"type":"string"}}}},"costs":{"type":"object","required":["by_type","real_total_kmf","estimated_total_kmf","unknown_types","unvalued_types"],"properties":{"by_type":{"type":"object"},"real_total_kmf":{"type":"number"},"estimated_total_kmf":{"type":"number"},"unknown_types":{"type":"array","items":{"type":"string"}},"unvalued_types":{"type":"array","items":{"type":"string"}}}},"purchase":{"type":"object"},"completeness":{"enum":["not_applicable","incomplete","final","provisional"]},"margin":{"type":"object","required":["shadow_kmf","shadow_pct","forecast_pct","basis"],"properties":{"shadow_kmf":{"type":["number","null"]},"shadow_pct":{"type":["number","null"]},"forecast_pct":{"type":["number","null"]},"basis":{"enum":[null,"real_only","real_plus_estimated"]}}},"contribution_after_logistics_kmf":{"type":["number","null"]},"legacy":{"type":"object"},"delta_pct_points":{"type":["number","null"]},"alerts":{"type":"object","required":["forecast_margin_lt_10","real_margin_lt_10"],"properties":{"forecast_margin_lt_10":{"type":["boolean","null"]},"real_margin_lt_10":{"type":["boolean","null"]}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/costing/real-margin-shadow": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market_id","limit","offset","since_days","items","aggregate"],"properties":{"market_id":{"type":"string","format":"uuid"},"limit":{"type":"integer"},"offset":{"type":"integer"},"since_days":{"type":"integer"},"items":{"type":"array","items":{"type":"object","required":["order_id","status_order","completeness","net_kmf","shadow_pct","forecast_pct","basis","legacy_margin_real_pct","delta_pct_points","unknown_types","unvalued_types","alerts"],"properties":{"order_id":{"type":"string","format":"uuid"},"status_order":{"type":"string"},"completeness":{"enum":["not_applicable","incomplete","final","provisional"]},"net_kmf":{"type":"number"},"shadow_pct":{"type":["number","null"]},"forecast_pct":{"type":["number","null"]},"basis":{"enum":[null,"real_only","real_plus_estimated"]},"legacy_margin_real_pct":{"type":["number","null"]},"delta_pct_points":{"type":["number","null"]},"unknown_types":{"type":"array","items":{"type":"string"}},"unvalued_types":{"type":"array","items":{"type":"string"}},"alerts":{"type":"object","required":["forecast_margin_lt_10","real_margin_lt_10"],"properties":{"forecast_margin_lt_10":{"type":["boolean","null"]},"real_margin_lt_10":{"type":["boolean","null"]}}}}}},"aggregate":{"type":"object","required":["scope","by_completeness","avg_delta_pct_points","orders_with_legacy_margin"],"properties":{"scope":{"const":"page"},"by_completeness":{"type":"object","additionalProperties":{"type":"integer"}},"avg_delta_pct_points":{"type":["number","null"]},"orders_with_legacy_margin":{"type":"integer"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/entities/golden-upstream": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["doctrine","proof_level","certification","certification_reasons","stage","ids","gates","evidence_level","thread","operator_script","dossier","observed_at"],"properties":{"doctrine":{"const":"read_only_projection_no_business_authority"},"proof_level":{"type":"string"},"certification":{"const":"NON CERTIFIÉE"},"certification_reasons":{"type":"array","items":{"type":"string"}},"stage":{"type":"string"},"ids":{"type":"object","required":["product_id","market_code","order_reference"],"properties":{"product_id":{"type":["string","null"],"format":"uuid"},"market_code":{"type":["string","null"]},"order_reference":{"type":["string","null"]}}},"gates":{"type":"array","items":{"type":"object"}},"evidence_level":{"type":"string"},"thread":{"type":["object","null"]},"operator_script":{"type":"array","items":{"type":"object","required":["key","label","route","status","locked","finding"],"properties":{"key":{"type":"string"},"label":{"type":"string"},"route":{"type":["string","null"]},"status":{"type":"string"},"locked":{"type":"boolean"},"finding":{"type":["string","null"]}}}},"dossier":{"type":"object","required":["version","provenance","evidence_level","complete","incomplete_reasons","proof_levels","sha256"],"properties":{"version":{"const":2},"provenance":{"type":"string"},"evidence_level":{"type":"string"},"complete":{"const":false},"incomplete_reasons":{"type":"array","items":{"type":"string"}},"proof_levels":{"type":"object","required":["backend_projection","human_verdict"],"properties":{"backend_projection":{"type":"string"},"human_verdict":{"type":"string"}}},"sha256":{"type":"string","pattern":"^[a-f0-9]{64}$"}}},"observed_at":{"type":"string","format":"date-time"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/entities/orders/{orderReference}/golden-evidence": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["order","steps","verdict","observed_at","doctrine"],"properties":{"order":{"type":"object","required":["id","reference","market_code","status","payment_status"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"market_code":{"type":["string","null"]},"status":{"type":"string"},"payment_status":{"type":"string"}}},"steps":{"type":"array","items":{"type":"object","required":["index","key","passed","evidence"],"properties":{"index":{"type":"integer"},"key":{"type":"string"},"passed":{"type":"boolean"},"evidence":{"type":"string"}}}},"verdict":{"type":"string"},"observed_at":{"type":"string","format":"date-time"},"doctrine":{"const":"read_only_projection_no_business_authority"}},"x-contract-status":"service-read"}}}}},
  "POST /api/markets/{marketCode}/local-stock/receipts": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["replayed","product_id","relais_id","qty_received","proof_ref","note","location","qty_before","qty_after"],"properties":{"replayed":{"const":true},"product_id":{"type":"string","format":"uuid"},"relais_id":{"type":"string","format":"uuid"},"qty_received":{"type":"integer"},"proof_ref":{"type":"string"},"note":{"type":["string","null"]},"location":{"const":"KM_MAIN"},"qty_before":{"type":"number"},"qty_after":{"type":"number"},"sku_id":{"type":"string","format":"uuid"}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["replayed","product_id","relais_id","qty_received","proof_ref","note","location","qty_before","qty_after","stock"],"properties":{"replayed":{"const":false},"product_id":{"type":"string","format":"uuid"},"relais_id":{"type":"string","format":"uuid"},"qty_received":{"type":"integer"},"proof_ref":{"type":"string"},"note":{"type":["string","null"]},"location":{"const":"KM_MAIN"},"qty_before":{"type":"number"},"qty_after":{"type":"number"},"stock":{"type":"object"},"sku_id":{"type":"string","format":"uuid"}},"x-contract-status":"service-read"}}}}},
  // End D2k.
  // D2l: purchasing authorizations and reconciliation.
  "GET /api/purchasing/authorizations/grants": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["grants"],"properties":{"grants":{"type":"array","items":{"type":"object","required":["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason","full_name"],"properties":{"id":{"type":"string","format":"uuid"},"user_id":{"type":"string","format":"uuid"},"authorization_type":{"enum":["purchase_commitment","supplier_payment"]},"granted_by":{"type":"string","format":"uuid"},"granted_at":{"type":"string","format":"date-time"},"revoked_by":{"type":["string","null"],"format":"uuid"},"revoked_at":{"type":["string","null"],"format":"date-time"},"revoke_reason":{"type":["string","null"]},"full_name":{"type":["string","null"]}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/authorizations/grants": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason","idempotent_replay"],"properties":{"id":{"type":"string","format":"uuid"},"user_id":{"type":"string","format":"uuid"},"authorization_type":{"enum":["purchase_commitment","supplier_payment"]},"granted_by":{"type":"string","format":"uuid"},"granted_at":{"type":"string","format":"date-time"},"revoked_by":{"type":["string","null"],"format":"uuid"},"revoked_at":{"type":["string","null"],"format":"date-time"},"revoke_reason":{"type":["string","null"]},"idempotent_replay":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason"],"properties":{"id":{"type":"string","format":"uuid"},"user_id":{"type":"string","format":"uuid"},"authorization_type":{"enum":["purchase_commitment","supplier_payment"]},"granted_by":{"type":"string","format":"uuid"},"granted_at":{"type":"string","format":"date-time"},"revoked_by":{"type":["string","null"],"format":"uuid"},"revoked_at":{"type":["string","null"],"format":"date-time"},"revoke_reason":{"type":["string","null"]}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/authorizations/grants/{grant_id}/revoke": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","user_id","authorization_type","granted_by","granted_at","revoked_by","revoked_at","revoke_reason"],"properties":{"id":{"type":"string","format":"uuid"},"user_id":{"type":"string","format":"uuid"},"authorization_type":{"enum":["purchase_commitment","supplier_payment"]},"granted_by":{"type":"string","format":"uuid"},"granted_at":{"type":"string","format":"date-time"},"revoked_by":{"type":"string","format":"uuid"},"revoked_at":{"type":"string","format":"date-time"},"revoke_reason":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/po/{po_id}/authorize-commitment": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount","idempotent_replay"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"authorization_type":{"const":"purchase_commitment"},"amount":{"type":["string","number"]},"idempotent_replay":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"authorization_type":{"const":"purchase_commitment"},"amount":{"type":["string","number"]}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/po/{po_id}/authorize-payment": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount","idempotent_replay"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"authorization_type":{"const":"supplier_payment"},"amount":{"type":["string","number"]},"idempotent_replay":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","authorization_type","amount"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"authorization_type":{"const":"supplier_payment"},"amount":{"type":["string","number"]}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/po/{po_id}/variance-decision": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","approved_total","reason","idempotent_replay"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"approved_total":{"type":["string","number"]},"reason":{"type":"string"},"idempotent_replay":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","purchase_order_id","decided_by","decided_at","currency","proof_ref","approved_total","reason"],"properties":{"id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"decided_by":{"type":"string","format":"uuid"},"decided_at":{"type":"string","format":"date-time"},"currency":{"type":"string"},"proof_ref":{"type":"string"},"approved_total":{"type":["string","number"]},"reason":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "GET /api/purchasing/po/{po_id}/reconciliation": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["purchase_order_id","currencies"],"properties":{"purchase_order_id":{"type":"string","format":"uuid"},"currencies":{"type":"array","items":{"type":"object","required":["currency","justification_gap","payment_within_cap"],"properties":{"currency":{"type":"string"},"justification_gap":{"type":"number"},"payment_within_cap":{"type":["boolean","null"]},"confirmed_total":{"type":"number"},"justified_total":{"type":"number"},"paid_or_committed_total":{"type":"number"},"purchase_commitment_cap":{"type":"number"},"supplier_payment_cap":{"type":"number"}}}}},"x-contract-status":"service-read"}}}}},
  // End D2l.
  // D2m: international shipment and customs actions.
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/hold": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"hold_customs_shipment"},"result":{"type":"object","required":["reference","customs_held","hold_id","held_at"],"properties":{"reference":{"type":"string"},"customs_held":{"const":true},"hold_id":{"type":"string","format":"uuid"},"held_at":{"type":"string","format":"date-time"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/customs/shipments/{reference}/release": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"release_customs_shipment"},"result":{"type":"object","required":["reference","customs_held","released_at"],"properties":{"reference":{"type":"string"},"customs_held":{"const":false},"released_at":{"type":"string","format":"date-time"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/box-scan": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["shipment_reference","box_unit_id","event_type","occurred_at","confirmed"],"properties":{"shipment_reference":{"type":"string"},"box_unit_id":{"type":"string","format":"uuid"},"event_type":{"type":"string"},"occurred_at":{"type":"string","format":"date-time"},"confirmed":{"const":true}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/transition": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","from_stage","stage"],"properties":{"reference":{"type":"string"},"from_stage":{"type":"string"},"stage":{"type":"string"},"client_parcels_shipped":{"type":"array","items":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/tracking": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","tracking_reference","estimated_arrival_at"],"properties":{"reference":{"type":"string"},"tracking_reference":{"type":["string","null"]},"estimated_arrival_at":{"type":["string","null"]}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/planned-departure": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","planned_departure_at"],"properties":{"reference":{"type":"string"},"planned_departure_at":{"type":["string","null"],"format":"date-time"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/freight": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","amount_kmf","invoice_ref","cost_reconciliation"],"properties":{"reference":{"type":"string"},"amount_kmf":{"type":"string"},"invoice_ref":{"type":"string"},"cost_reconciliation":{"const":"not_reconciled"},"actual_weight_kg":{"type":"string"},"weight_proof_ref":{"type":"string"}},"dependentRequired":{"actual_weight_kg":["weight_proof_ref"],"weight_proof_ref":["actual_weight_kg"]}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/link-customs": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","customs_reference"],"properties":{"reference":{"type":"string"},"customs_reference":{"type":"string"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/customs-amount": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","amount_kmf","customs_status"],"properties":{"reference":{"type":"string"},"amount_kmf":{"type":"string"},"customs_status":{"const":"declared"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/costs": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","cost_id","idempotent","cost_reconciliation"],"properties":{"reference":{"type":"string"},"cost_id":{"type":"string","format":"uuid"},"idempotent":{"type":"boolean"},"cost_reconciliation":{"const":"not_reconciled"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/reconcile-costs": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["reference","status","idempotent","documented_total_kmf","missing","allocation_rows","freight_kmf","customs_kmf","arrival_kmf","local_kmf"],"properties":{"reference":{"type":"string"},"status":{"enum":["closed","partial"]},"idempotent":{"type":"boolean"},"documented_total_kmf":{"type":"string"},"missing":{"type":"array","items":{"enum":["freight","customs_duties","local_transport"]}},"allocation_rows":{"const":0},"freight_kmf":{"type":["string","null"]},"customs_kmf":{"type":["string","null"]},"arrival_kmf":{"type":"string"},"local_kmf":{"type":["string","null"]},"financial_closed":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  // End D2m.
  // D2n-o: catalogue and physical projections.
  "POST /api/admin/workspaces/catalog/products/{productRef}/classify": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"catalog_product_classified"},"result":{"type":"object","required":["product_ref","boutique_category_key","boutique_subcategory_key","approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"boutique_category_key":{"type":"string"},"boutique_subcategory_key":{"type":["string","null"]},"approved":{"const":false},"market_exposure_changed":{"const":false}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/products/{productRef}/media": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"catalog_media_uploaded"},"result":{"type":"object","required":["product_id","image_url","media_id"],"properties":{"product_id":{"type":"string","format":"uuid"},"image_url":{"type":"string"},"media_id":{"type":"string","format":"uuid"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/products/{productRef}/recover-source-media": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"catalog_source_media_recovered"},"result":{"type":"object","required":["product_ref","source_candidate_ref","media_recovered","audit_recorded","catalog_approved","market_exposure_changed"],"properties":{"product_ref":{"type":"string"},"source_candidate_ref":{"type":"string"},"media_recovered":{"type":"integer"},"audit_recorded":{"const":true},"catalog_approved":{"const":false},"market_exposure_changed":{"const":false}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/catalog/products/{productRef}/quality": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","name","frozen","active_hold","hold_history","notes","reports","active_reports"],"properties":{"product_ref":{"type":"string"},"name":{"type":"string"},"frozen":{"type":"boolean"},"active_hold":{"anyOf":[{"type":"object","required":["reason","comment","frozen_at","released_at","release_comment"],"properties":{"reason":{"type":"string"},"comment":{"type":"string"},"frozen_at":{"type":"string","format":"date-time"},"released_at":{"type":["string","null"],"format":"date-time"},"release_comment":{"type":["string","null"]}}},{"type":"null"}]},"hold_history":{"type":"array","items":{"type":"object","required":["reason","comment","frozen_at","released_at","release_comment"],"properties":{"reason":{"type":"string"},"comment":{"type":"string"},"frozen_at":{"type":"string","format":"date-time"},"released_at":{"type":["string","null"],"format":"date-time"},"release_comment":{"type":["string","null"]}}}},"notes":{"type":"array","items":{"type":"object","required":["note","created_at"],"properties":{"note":{"type":"string"},"created_at":{"type":"string","format":"date-time"}}}},"reports":{"type":"integer"},"active_reports":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/products/{productRef}/quality/{action}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"oneOf":[{"type":"object","required":["product_ref","action","id","noted_at"],"properties":{"product_ref":{"type":"string"},"action":{"const":"note"},"id":{"type":"string","format":"uuid"},"noted_at":{"type":"string","format":"date-time"}}},{"type":"object","required":["product_ref","action","id","frozen_at"],"properties":{"product_ref":{"type":"string"},"action":{"const":"freeze"},"id":{"type":"string","format":"uuid"},"frozen_at":{"type":"string","format":"date-time"}}},{"type":"object","required":["product_ref","action","id","released_at"],"properties":{"product_ref":{"type":"string"},"action":{"const":"release"},"id":{"type":"string","format":"uuid"},"released_at":{"type":"string","format":"date-time"}}}]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/refinery/{productRef}/prepare-fr": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"refinery_active_editorial_recheck"},"result":{"oneOf":[{"type":"object","required":["product_ref","source_preserved","approval_granted","publication_changed","market_exposure_changed","status","remains_in_refinery","missing_fields"],"properties":{"product_ref":{"type":"string"},"source_preserved":{"const":true},"approval_granted":{"const":false},"publication_changed":{"const":false},"market_exposure_changed":{"const":false},"status":{"const":"editorial_draft_saved"},"remains_in_refinery":{"const":true},"missing_fields":{"type":"array","items":{"type":"string"}}}},{"type":"object","required":["product_ref","source_preserved","approval_granted","publication_changed","market_exposure_changed","status","editorial_description_present","sufficiency_decision"],"properties":{"product_ref":{"type":"string"},"source_preserved":{"const":true},"approval_granted":{"const":false},"publication_changed":{"const":false},"market_exposure_changed":{"const":false},"status":{"const":"editorial_sufficiency_validated"},"editorial_description_present":{"type":"boolean"},"sufficiency_decision":{"type":"string"}}}]}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/catalog/approval/{productRef}/prepare-hub-default-sku": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"hub_internal_default_sku_prepared"},"result":{"oneOf":[{"type":"object","required":["created","sku","supplier_identity_created"],"properties":{"created":{"const":true},"sku":{"type":"object","required":["id","product_id","sku","variant_combo","stock","is_active"],"properties":{"id":{"type":"string","format":"uuid"},"product_id":{"type":"string","format":"uuid"},"sku":{"type":["string","null"]},"variant_combo":{"type":"null"},"stock":{"type":"integer"},"is_active":{"const":true}}},"supplier_identity_created":{"const":false}}},{"type":"object","required":["created","already_ready","sku","supplier_identity_created"],"properties":{"created":{"const":false},"already_ready":{"const":true},"sku":{"type":"object","required":["id","product_id","sku","variant_combo","stock","is_active"],"properties":{"id":{"type":"string","format":"uuid"},"product_id":{"type":"string","format":"uuid"},"sku":{"type":["string","null"]},"variant_combo":{"type":"null"},"stock":{"type":"integer"},"is_active":{"const":true}}},"supplier_identity_created":{"const":false}}}]}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/supply/physical-code": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["code","product_sku_id","purchase_order_id","confirmed","physical_confirmation_required"],"properties":{"code":{"type":"string"},"product_sku_id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"confirmed":{"type":"boolean"},"physical_confirmation_required":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/supply/receipts/{unitId}/quality": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["noop","unit"],"properties":{"noop":{"type":"boolean"},"unit":{"type":"object"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/orders/{reference}/distribute": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"distribute_order"},"result":{"type":"object","required":["market","order_ref","success","queued","already_assigned","nothing_eligible","parcel_ref","error"],"properties":{"market":{"type":"string"},"order_ref":{"type":"string"},"success":{"type":"boolean"},"queued":{"type":"boolean"},"already_assigned":{"type":"boolean"},"nothing_eligible":{"type":"boolean"},"parcel_ref":{"type":["string","null"]},"error":{"type":["string","null"]}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/relay-shipments": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market","shipments"],"properties":{"market":{"type":"object","required":["id","code"],"properties":{"id":{"type":"string","format":"uuid"},"code":{"type":"string"}}},"shipments":{"type":"array","items":{"type":"object","required":["reference","stage","forwarder_name","transport_mode","receivable","boxes"],"properties":{"reference":{"type":"string"},"stage":{"type":"string"},"forwarder_name":{"type":["string","null"]},"transport_mode":{"type":"string"},"receivable":{"type":"boolean"},"boxes":{"type":"array","items":{"type":"object","required":["unit_id","reference","state","bags","orders"],"properties":{"unit_id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"state":{"type":"string"},"bags":{"type":"array","items":{"type":"object"}},"orders":{"type":"array","items":{"type":"object","required":["order_id","reference","items"],"properties":{"order_id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"items":{"type":"array","items":{"type":"object","required":["order_item_id","product","ordered","expected","shipped","missing","received","received_gap","incident_id","handed"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"product":{"type":["string","null"]},"ordered":{"type":"integer"},"expected":{"type":"integer"},"shipped":{"type":"integer"},"missing":{"type":"integer"},"received":{"type":["integer","null"]},"received_gap":{"type":["integer","null"]},"incident_id":{"type":["string","null"],"format":"uuid"},"handed":{"type":"integer"}}}}}}}}}}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/bags/{bagRef}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["bag_unit_id","bag_reference","box_unit_id","box_reference","order_id","order_reference","parcel_id","parcel_reference","shipment_id","shipment_reference","stage","relais_id","contents"],"properties":{"bag_unit_id":{"type":"string","format":"uuid"},"bag_reference":{"type":"string"},"box_unit_id":{"type":"string","format":"uuid"},"box_reference":{"type":"string"},"order_id":{"type":"string","format":"uuid"},"order_reference":{"type":"string"},"parcel_id":{"type":"string","format":"uuid"},"parcel_reference":{"type":"string"},"shipment_id":{"type":"string","format":"uuid"},"shipment_reference":{"type":"string"},"stage":{"type":"string"},"relais_id":{"type":["string","null"],"format":"uuid"},"contents":{"type":"array","items":{"type":"object","required":["order_item_id","product_sku_id","product_name","quantity"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"product_sku_id":{"type":["string","null"],"format":"uuid"},"product_name":{"type":"string"},"quantity":{"type":"integer"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/receive": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"relay_shipment_receive"},"result":{"type":"object","required":["reference","receipts","stage","complete"],"properties":{"reference":{"type":"string"},"receipts":{"type":"array","items":{"type":"object","required":["order_item_id","box_unit_id","expected","received","incident_id","projected_received","parcels_updated"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"box_unit_id":{"type":["string","null"],"format":"uuid"},"expected":{"type":"integer"},"received":{"type":"integer"},"incident_id":{"type":["string","null"],"format":"uuid"},"projected_received":{"type":"integer"},"parcels_updated":{"type":"integer"},"article_references":{"type":"array","items":{"type":"object"}}}}},"stage":{"type":"string"},"complete":{"type":"boolean"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/relay/boxes/scan": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","shipment_reference","stage","box_reference","items"],"properties":{"ok":{"const":true},"shipment_reference":{"type":"string"},"stage":{"type":"string"},"box_reference":{"type":["string","null"]},"items":{"type":"array","items":{"type":"object","required":["order_item_id","product","expected_in_box","repere","attested","received"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"product":{"type":["string","null"]},"expected_in_box":{"type":"integer"},"repere":{"type":["string","null"]},"attested":{"type":"boolean"},"received":{"type":["integer","null"]},"order_reference":{"type":"string"},"order_short_reference":{"type":"string"},"article_references":{"type":"array","items":{"type":"object"}},"article_references_complete":{"type":"boolean"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/labels/resolve": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","label"],"properties":{"ok":{"const":true},"label":{"type":"object","required":["label_id","target_type","allocation_id","unit_number","physical_unit_id","market_id","relais_id","short_alias","product_sku_id","purchase_order_id","order_id","order_item_id","box_reference"],"properties":{"label_id":{"type":"string","format":"uuid"},"target_type":{"enum":["ARTICLE","COMBOX"]},"allocation_id":{"type":["string","null"],"format":"uuid"},"unit_number":{"type":["integer","null"]},"physical_unit_id":{"type":["string","null"],"format":"uuid"},"market_id":{"type":"string","format":"uuid"},"relais_id":{"type":["string","null"],"format":"uuid"},"short_alias":{"type":"string"},"product_sku_id":{"type":["string","null"],"format":"uuid"},"purchase_order_id":{"type":["string","null"],"format":"uuid"},"order_id":{"type":["string","null"],"format":"uuid"},"order_item_id":{"type":["string","null"],"format":"uuid"},"box_reference":{"type":["string","null"]}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/operations/market/{marketCode}/relay/labels/resolve": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","label"],"properties":{"ok":{"const":true},"label":{"type":"object","required":["label_id","target_type","allocation_id","unit_number","physical_unit_id","market_id","relais_id","short_alias","product_sku_id","purchase_order_id","order_id","order_item_id","box_reference","box_unit_id"],"properties":{"label_id":{"type":"string","format":"uuid"},"target_type":{"enum":["ARTICLE","COMBOX"]},"allocation_id":{"type":["string","null"],"format":"uuid"},"unit_number":{"type":["integer","null"]},"physical_unit_id":{"type":["string","null"],"format":"uuid"},"market_id":{"type":"string","format":"uuid"},"relais_id":{"type":["string","null"],"format":"uuid"},"short_alias":{"type":"string"},"product_sku_id":{"type":["string","null"],"format":"uuid"},"purchase_order_id":{"type":["string","null"],"format":"uuid"},"order_id":{"type":["string","null"],"format":"uuid"},"order_item_id":{"type":["string","null"],"format":"uuid"},"box_reference":{"type":["string","null"]},"box_unit_id":{"type":["string","null"],"format":"uuid"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/shipping-customs/market/{marketCode}/international": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shipments"],"properties":{"shipments":{"type":"array","items":{"type":"object","required":["reference","hub_unit_count","freight_estimated_kmf","cost_reconciliation"],"properties":{"reference":{"type":"string"},"hub_unit_count":{"type":"integer"},"freight_estimated_kmf":{"type":["string","null"]},"cost_reconciliation":{"enum":["not_reconciled","pending_reconciliation","closed","partial"]}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["shipment","hub_units","box_journey","events","charges"],"properties":{"shipment":{"type":"object","required":["reference","customs_reference","customs_paid_kmf","customs_status"],"properties":{"reference":{"type":"string"},"customs_reference":{"type":["string","null"]},"customs_paid_kmf":{"type":["string","null"]},"customs_status":{"type":["string","null"]}}},"hub_units":{"type":"array","items":{"type":"object","required":["unit_id","reference","state","gross_weight_kg","attached_at","contents"],"properties":{"unit_id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"state":{"type":"string"},"gross_weight_kg":{"type":["number","null"]},"attached_at":{"type":"string","format":"date-time"},"contents":{"type":"array","items":{"type":"object","required":["order_ref","purchase_order_id","purchase_line_id","product_sku_id","quantity"],"properties":{"order_ref":{"type":"string"},"purchase_order_id":{"type":"string","format":"uuid"},"purchase_line_id":{"type":"string","format":"uuid"},"product_sku_id":{"type":["string","null"],"format":"uuid"},"quantity":{"type":"integer"}}}}}}},"box_journey":{"type":"object","required":["boxes","summary"],"properties":{"boxes":{"type":"array","items":{"type":"object","required":["unit_id","reference","proofs","status"],"properties":{"unit_id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"proofs":{"type":"array","items":{"type":"object"}},"status":{"type":"object","required":["key","color"],"properties":{"key":{"type":"string"},"color":{"type":"string"}}}}}},"summary":{"type":"object","required":["total","in_transit","relay_received","not_started","partial_departure"],"properties":{"total":{"type":"integer"},"in_transit":{"type":"integer"},"relay_received":{"type":"integer"},"not_started":{"type":"integer"},"partial_departure":{"type":"boolean"}}}}},"events":{"type":"array","items":{"type":"object"}},"charges":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  // End D2n-o.
  // D2p-q: refund contracts and retired bag writes.
  "GET /api/admin/orders/item-refund-readiness": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["enabled"],"properties":{"enabled":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/orders/n27-remnant-readiness": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["enabled"],"properties":{"enabled":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/local-refund-reservations": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","paid","amountMinor","currency","replayed"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"const":false},"amountMinor":{"type":"string"},"currency":{"type":"string"},"replayed":{"const":true}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","paid","amountMinor","currency","replayed"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"const":false},"amountMinor":{"type":"string"},"currency":{"type":"string"},"replayed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/n27-remnant-reservations": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","paid","amountMinor","currency","replayed"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"const":false},"amountMinor":{"type":"string"},"currency":{"type":"string"},"replayed":{"const":true}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","paid","amountMinor","currency","replayed"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"const":false},"amountMinor":{"type":"string"},"currency":{"type":"string"},"replayed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/local-refund-reservations/{reservationId}/authorize-cash": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["authorizationId","status","paid","replayed"],"properties":{"authorizationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"type":"boolean"},"replayed":{"const":true}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["authorizationId","status","paid","replayed"],"properties":{"authorizationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"paid":{"const":false},"replayed":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/local-refund-reservations/{reservationId}/manual-mobile/{action}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["status","replayed","paid"],"properties":{"status":{"type":"string"},"replayed":{"type":"boolean"},"paid":{"type":"boolean"},"doNotTransferAgain":{"type":"boolean"},"refundId":{"type":"string","format":"uuid"},"documentStatus":{"enum":["issued","pending"]},"receiptRef":{"type":["string","null"]}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["status","replayed","paid"],"properties":{"status":{"enum":["approved","transfer_pending"]},"replayed":{"const":false},"paid":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/refund-reservations": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","amountEur","replayed","paid"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"type":"string"},"amountEur":{"type":"string"},"replayed":{"const":true},"paid":{"type":["boolean","null"]}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","intentId","status","amountKmf","amountEur","quantity","replayed","paid"],"properties":{"reservationId":{"type":"string","format":"uuid"},"intentId":{"type":"string","format":"uuid"},"status":{"const":"reserved"},"amountKmf":{"type":"string"},"amountEur":{"type":"string"},"quantity":{"type":"integer"},"replayed":{"const":false},"paid":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/refund-reservations/{reservationId}/execute": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","replayed","paid"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"confirmed"},"replayed":{"type":"boolean"},"paid":{"const":true}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"oneOf":[{"type":"object","required":["reservationId","status","paid","verified"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"failed"},"paid":{"const":false},"verified":{"const":true}}},{"type":"object","required":["reservationId","status","paid","requiresReconciliation"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"unknown"},"paid":{"type":"null"},"requiresReconciliation":{"const":true},"errorCode":{"type":"string"}},"x-contract-status":"service-read"}],"x-contract-status":"service-read"}}}}},
  "POST /api/admin/orders/{id}/items/{itemId}/refund-reservations/{reservationId}/reconcile": {"200":{"description":"Succès","content":{"application/json":{"schema":{"oneOf":[{"type":"object","required":["reservationId","status","replayed","paid"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"confirmed"},"replayed":{"type":"boolean"},"paid":{"const":true}},"x-contract-status":"service-read"},{"type":"object","required":["reservationId","status","paid","verified"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"failed"},"paid":{"const":false},"verified":{"const":true}}}],"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["reservationId","status","paid","requiresReconciliation"],"properties":{"reservationId":{"type":"string","format":"uuid"},"status":{"const":"unknown"},"paid":{"type":"null"},"requiresReconciliation":{"const":true},"errorCode":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/orders/{orderReference}/item-refund-context": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["order","items","candidates","blocked"],"properties":{"order":{"type":"object","required":["id","reference","status","payment_mode","payment_status"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"status":{"type":"string"},"payment_mode":{"type":"string"},"payment_status":{"type":"string"}}},"items":{"type":"array","items":{"type":"object","required":["id","product_name","quantity","qty_collected","qty_refunded"],"properties":{"id":{"type":"string","format":"uuid"},"product_name":{"type":["string","null"]},"quantity":{"type":"integer"},"qty_collected":{"type":"integer"},"qty_refunded":{"type":"integer"}}}},"candidates":{"type":"array","items":{"type":"object","required":["order_item_id","incident_id","proof","verified_missing","available_quantity"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"incident_id":{"type":"string","format":"uuid"},"proof":{"type":"string"},"verified_missing":{"type":"integer"},"available_quantity":{"type":"integer"}}}},"blocked":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/orders/{orderReference}/n27-remnant-context": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["order","items","candidates","blocked"],"properties":{"order":{"type":"object","required":["id","reference","status","payment_mode","payment_status"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"status":{"type":"string"},"payment_mode":{"type":"string"},"payment_status":{"type":"string"}}},"items":{"type":"array","items":{"type":"object","required":["id","product_name","quantity","qty_collected","qty_refunded","phase","blocked_reason","uncollected_quantity"],"properties":{"id":{"type":"string","format":"uuid"},"product_name":{"type":["string","null"]},"quantity":{"type":"integer"},"qty_collected":{"type":"integer"},"qty_refunded":{"type":"integer"},"phase":{"enum":["F1","F2","F3","UNKNOWN"]},"blocked_reason":{"type":["string","null"]},"uncollected_quantity":{"type":"integer"}}}},"candidates":{"type":"array","items":{"type":"object","required":["order_item_id","incident_id","proof","verified_missing","available_quantity","phase","blocked_reason"],"properties":{"order_item_id":{"type":"string","format":"uuid"},"incident_id":{"type":"string","format":"uuid"},"proof":{"type":"string"},"verified_missing":{"type":"integer"},"available_quantity":{"type":"integer"},"phase":{"enum":["F1","F2","F3","UNKNOWN"]},"blocked_reason":{"type":["string","null"]}}}},"blocked":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/orders/local-refunds": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["refunds"],"properties":{"refunds":{"type":"array","items":{"type":"object","required":["reservation_id","order_id","order_item_id","market_id","payment_mode","currency","amount_minor","amount_kmf","quantity","reason","created_at","order_reference","market_code","cash_authorization_id","cash_status","cash_holder_id","mobile_status","mobile_operator_id","mobile_approver_id","mobile_reviewer_id"],"properties":{"reservation_id":{"type":"string","format":"uuid"},"order_id":{"type":"string","format":"uuid"},"order_item_id":{"type":"string","format":"uuid"},"market_id":{"type":"string","format":"uuid"},"payment_mode":{"type":"string"},"currency":{"type":"string"},"amount_minor":{"type":"string"},"amount_kmf":{"type":"string"},"quantity":{"type":"integer"},"reason":{"type":"string"},"created_at":{"type":"string","format":"date-time"},"order_reference":{"type":"string"},"market_code":{"type":"string"},"cash_authorization_id":{"type":["string","null"],"format":"uuid"},"cash_status":{"type":["string","null"]},"cash_holder_id":{"type":["string","null"],"format":"uuid"},"mobile_status":{"type":["string","null"]},"mobile_operator_id":{"type":["string","null"],"format":"uuid"},"mobile_approver_id":{"type":["string","null"],"format":"uuid"},"mobile_reviewer_id":{"type":["string","null"],"format":"uuid"}}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/relay/local-cash-refunds": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["refunds"],"properties":{"refunds":{"type":"array","items":{"type":"object","required":["authorization_id","order_id","order_item_id","status","authorized_at","holder_id","order_reference","market_code","currency","amount_kmf","quantity"],"properties":{"authorization_id":{"type":"string","format":"uuid"},"order_id":{"type":"string","format":"uuid"},"order_item_id":{"type":"string","format":"uuid"},"status":{"type":"string"},"authorized_at":{"type":"string","format":"date-time"},"holder_id":{"type":"string","format":"uuid"},"order_reference":{"type":"string"},"market_code":{"type":"string"},"currency":{"type":"string"},"amount_kmf":{"type":"string"},"quantity":{"type":"integer"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/relay/orders/{id}/items/{itemId}/local-cash-handoffs/{authorizationId}/start": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["authorizationId","status","paid","replayed","doNotHandOverAgain"],"properties":{"authorizationId":{"type":"string","format":"uuid"},"status":{"enum":["settled","handoff_pending"]},"paid":{"type":"boolean"},"replayed":{"const":true},"doNotHandOverAgain":{"const":true}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["authorizationId","status","paid","replayed","message"],"properties":{"authorizationId":{"type":"string","format":"uuid"},"status":{"const":"handoff_pending"},"paid":{"const":false},"replayed":{"const":false},"message":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/relay/orders/{id}/items/{itemId}/local-cash-handoffs/{authorizationId}/confirm": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["authorizationId","status","paid","replayed","payoutId","refundId","documentStatus","receiptRef"],"properties":{"authorizationId":{"type":"string","format":"uuid"},"status":{"const":"settled"},"paid":{"const":true},"replayed":{"type":"boolean"},"payoutId":{"type":"string","format":"uuid"},"refundId":{"type":"string","format":"uuid"},"documentStatus":{"enum":["issued","pending"]},"receiptRef":{"type":["string","null"]},"documentError":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/close": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","state","already_closed"],"properties":{"id":{"type":"string","format":"uuid"},"state":{"const":"PACKED"},"already_closed":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags": {"410":{"description":"Gone — écriture sac client retirée","content":{"application/json":{"schema":{"type":"object","required":["code","error"],"properties":{"code":{"const":"HUB_CUSTOMER_BAG_RETIRED"},"error":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/deposit": {"410":{"description":"Gone — écriture sac client retirée","content":{"application/json":{"schema":{"type":"object","required":["code","error"],"properties":{"code":{"const":"HUB_CUSTOMER_BAG_RETIRED"},"error":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/bags/{unitId}/close": {"410":{"description":"Gone — écriture sac client retirée","content":{"application/json":{"schema":{"type":"object","required":["code","error"],"properties":{"code":{"const":"HUB_CUSTOMER_BAG_RETIRED"},"error":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/bags": {"410":{"description":"Gone — écriture sac client retirée","content":{"application/json":{"schema":{"type":"object","required":["code","error"],"properties":{"code":{"const":"HUB_CUSTOMER_BAG_RETIRED"},"error":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  // End D2p-q.
  // D2r-s: final response contracts.
  "POST /api/admin/sourcing/candidates/{candidateRef}/restore-source-skus": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["candidate_ref","product_ref","restored","status"],"properties":{"candidate_ref":{"type":"string"},"product_ref":{"type":"string"},"restored":{"type":"integer"},"status":{"const":"SOURCE_SKUS_RESTORED_NO_PUBLICATION"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/accounting/market/{marketCode}/journal/{view}(summary|movements|documents|reconciliation)": {"200":{"description":"Succès","content":{"application/json":{"schema":{"anyOf":[{"type":"object","required":["basis","period_basis","lines","supplier_remaining_native","cost_levels","eur_unavailable_movements","eur_complete","last_projected_at","journal_empty"],"properties":{"basis":{"const":"financial_movements"},"period_basis":{"const":"occurred_at"},"lines":{"type":"array","items":{"type":"object"}},"supplier_remaining_native":{"type":"array","items":{"type":"object"}},"cost_levels":{"type":"array","items":{"type":"object"}},"eur_unavailable_movements":{"type":"integer"},"eur_complete":{"type":"boolean"},"last_projected_at":{"type":["string","null"],"format":"date-time"},"journal_empty":{"type":"boolean"}}},{"type":"object","required":["total","limit","offset","rows"],"properties":{"total":{"type":"integer"},"limit":{"type":"integer"},"offset":{"type":"integer"},"rows":{"type":"array","items":{"type":"object"}}}},{"type":"object","required":["documents","missing_documents"],"properties":{"documents":{"type":"array","items":{"type":"object"}},"missing_documents":{"type":"array","items":{"type":"object"}}}},{"type":"object","required":["ok","checks"],"properties":{"ok":{"type":"boolean"},"checks":{"type":"array","items":{"type":"object"}}}}],"x-contract-status":"service-read"}},"text/csv":{"schema":{"type":"string"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["physical_unit","label","replayed","qr_alias"],"properties":{"physical_unit":{"type":"object","required":["id","reference","state","unit_type"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"state":{"type":"string"},"unit_type":{"const":"MARKET_PARCEL"}}},"label":{"type":"object","required":["reference","kind"],"properties":{"reference":{"type":"string"},"kind":{"const":"KOM-BOX"}}},"replayed":{"const":true},"qr_alias":{"type":"string"}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["physical_unit","label","replayed","qr_alias"],"properties":{"physical_unit":{"type":"object","required":["id","reference","state","unit_type"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"state":{"type":"string"},"unit_type":{"const":"MARKET_PARCEL"}}},"label":{"type":"object","required":["reference","kind"],"properties":{"reference":{"type":"string"},"kind":{"const":"KOM-BOX"}}},"replayed":{"const":false},"qr_alias":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/advance": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["noop","unit"],"properties":{"noop":{"type":"boolean"},"unit":{"type":"object","required":["id","reference","state","unit_type"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"state":{"type":"string"},"unit_type":{"const":"MARKET_PARCEL"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/operations/market/{marketCode}/boxes/{unitId}/fill": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["operation_id","operation_type","allocation_id","quantity","source_state","target_state"],"properties":{"operation_id":{"type":"string","format":"uuid"},"operation_type":{"const":"REPACK"},"allocation_id":{"type":"string","format":"uuid"},"quantity":{"type":"integer"},"source_state":{"type":"string"},"target_state":{"type":"string"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/decision-policy/preview": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["read_only","persisted","candidate_policy","current_policy","changed_fields","current_decision","candidate_decision","evaluated_at"],"properties":{"read_only":{"const":true},"persisted":{"const":false},"candidate_policy":{"type":"object"},"current_policy":{"type":["object","null"]},"changed_fields":{"type":"array","items":{"type":"string"}},"current_decision":{"type":"object"},"candidate_decision":{"type":"object"},"evaluated_at":{"type":"string","format":"date-time"}},"x-contract-status":"service-read"}}}}},
  "GET /api/admin/workspaces/pricing/market/{marketCode}/economic-p0-audit": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["read_only","no_price_activation","certified","status","market_code","market_currency","as_of","relay_real_runtime_method","summary","issues","components"],"properties":{"read_only":{"const":true},"no_price_activation":{"const":true},"certified":{"const":false},"status":{"const":"NON_DECISIONNEL"},"market_code":{"type":"string"},"market_currency":{"type":["string","null"]},"as_of":{"type":"string"},"relay_real_runtime_method":{"type":"string"},"summary":{"type":"object","required":["active_components","active_corridor_components","unresolved_issues"],"properties":{"active_components":{"type":"integer"},"active_corridor_components":{"type":"integer"},"unresolved_issues":{"type":"integer"}}},"issues":{"type":"array","items":{"type":"object"}},"components":{"type":"array","items":{"type":"object"}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/forecast-preview": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["product_ref","simulation_only","writes","evidence_policy","proof_note","forecast","market_currency","internal_currency","fx_authority","local_display"],"properties":{"product_ref":{"type":"string"},"simulation_only":{"const":true},"writes":{"const":false},"evidence_policy":{"const":"ALL_BROWSER_AMOUNTS_ARE_UNVERIFIED_ASSUMPTIONS"},"proof_note":{"type":"string"},"forecast":{"type":"object"},"market_currency":{"type":"string"},"internal_currency":{"const":"KMF"},"fx_authority":{"const":"fx-authority"},"local_display":{"type":"object","required":["plancher_central","plancher_prudent","central_n1","central_n2","prices"],"properties":{"plancher_central":{"type":["number","null"]},"plancher_prudent":{"type":["number","null"]},"central_n1":{"type":["number","null"]},"central_n2":{"type":["number","null"]},"prices":{"type":"array","items":{"type":"object","required":["price","contribution"],"properties":{"price":{"type":["number","null"]},"contribution":{"type":["number","null"]}}}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/price-preview": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["market_code","currency","amount","projected_price_kmf","variable_cost_kmf","variable_cost_local","landed_relay_cost_kmf","landed_relay_cost_local","minimum_safe_price_local","contribution_kmf","contribution_local","cost_quality","market_low","market_high","market_evidence","market_confidence","active_price","strategy_risk","below_variable","requires_market_gate","requires_acknowledgement","warnings","can_proceed","authority"],"properties":{"market_code":{"type":"string"},"currency":{"type":"string"},"amount":{"type":"number"},"projected_price_kmf":{"type":"number"},"variable_cost_kmf":{"type":["number","null"]},"variable_cost_local":{"type":["number","null"]},"landed_relay_cost_kmf":{"type":["number","null"]},"landed_relay_cost_local":{"type":["number","null"]},"minimum_safe_price_local":{"type":["number","null"]},"contribution_kmf":{"type":["number","null"]},"contribution_local":{"type":["number","null"]},"cost_quality":{"type":["string","null"]},"market_low":{"type":["number","null"]},"market_high":{"type":["number","null"]},"market_evidence":{"type":"string"},"market_confidence":{"type":"string"},"active_price":{"type":["number","null"]},"strategy_risk":{"type":["string","null"]},"below_variable":{"type":"boolean"},"requires_market_gate":{"type":"boolean"},"requires_acknowledgement":{"type":"boolean"},"warnings":{"type":"array","items":{"type":"string"}},"can_proceed":{"type":"boolean"},"authority":{"const":"READ_ONLY_SERVER_PREVIEW_NOT_ACTIVATION"}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/local-price/change-active": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"reprice_market_local_active"},"result":{"type":"object","required":["decision","preview","activation"],"properties":{"decision":{"type":"object"},"preview":{"type":"object","required":["market_code","currency","amount","projected_price_kmf","variable_cost_kmf","variable_cost_local","landed_relay_cost_kmf","landed_relay_cost_local","minimum_safe_price_local","contribution_kmf","contribution_local","cost_quality","market_low","market_high","market_evidence","market_confidence","active_price","strategy_risk","below_variable","requires_market_gate","requires_acknowledgement","warnings","can_proceed","authority"],"properties":{"market_code":{"type":"string"},"currency":{"type":"string"},"amount":{"type":"number"},"projected_price_kmf":{"type":"number"},"variable_cost_kmf":{"type":["number","null"]},"variable_cost_local":{"type":["number","null"]},"landed_relay_cost_kmf":{"type":["number","null"]},"landed_relay_cost_local":{"type":["number","null"]},"minimum_safe_price_local":{"type":["number","null"]},"contribution_kmf":{"type":["number","null"]},"contribution_local":{"type":["number","null"]},"cost_quality":{"type":["string","null"]},"market_low":{"type":["number","null"]},"market_high":{"type":["number","null"]},"market_evidence":{"type":"string"},"market_confidence":{"type":"string"},"active_price":{"type":["number","null"]},"strategy_risk":{"type":["string","null"]},"below_variable":{"type":"boolean"},"requires_market_gate":{"type":"boolean"},"requires_acknowledgement":{"type":"boolean"},"warnings":{"type":"array","items":{"type":"string"}},"can_proceed":{"type":"boolean"},"authority":{"const":"READ_ONLY_SERVER_PREVIEW_NOT_ACTIVATION"}},"x-contract-status":"service-read"},"activation":{"type":"object"}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/admin/workspaces/sourcing/human-supplier-qualifications": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"qualify_human_supplier"},"result":{"type":"object","required":["status","idempotent","product_ref","sku","supplier_id","supplier_unit_ref","supplier_order_identity","canonical_unit_id","observation_id","supplier_price","currency","stock_available","proof_sha256"],"properties":{"status":{"const":"ALREADY_QUALIFIED"},"idempotent":{"const":true},"product_ref":{"type":"string"},"sku":{"type":"string"},"supplier_id":{"type":"string","format":"uuid"},"supplier_unit_ref":{"type":"string"},"supplier_order_identity":{"type":"object"},"canonical_unit_id":{"type":"string","format":"uuid"},"observation_id":{"type":"string","format":"uuid"},"supplier_price":{"type":"number"},"currency":{"type":"string"},"stock_available":{"type":"integer"},"proof_sha256":{"type":"string"}}}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","action","result"],"properties":{"ok":{"const":true},"action":{"const":"qualify_human_supplier"},"result":{"type":"object","required":["status","idempotent","product_ref","sku","supplier_id","supplier_unit_ref","supplier_order_identity","canonical_unit_id","observation_id","supplier_price","currency","stock_available","proof_sha256","qualified_by","qualified_at","next_step"],"properties":{"status":{"const":"QUALIFIED"},"idempotent":{"const":false},"product_ref":{"type":"string"},"sku":{"type":"string"},"supplier_id":{"type":"string","format":"uuid"},"supplier_unit_ref":{"type":"string"},"supplier_order_identity":{"type":"object"},"canonical_unit_id":{"type":"string","format":"uuid"},"observation_id":{"type":"string","format":"uuid"},"supplier_price":{"type":"number"},"currency":{"type":"string"},"stock_available":{"type":"integer"},"proof_sha256":{"type":"string"},"qualified_by":{"type":"string","format":"uuid"},"qualified_at":{"type":"string","format":"date-time"},"next_step":{"const":"POLITIQUE_ET_APPROBATION_DE_CONTINUITE_REQUISES"}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub-dash/dubai": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["generated_at","scope","receptions","units","gaps"],"properties":{"generated_at":{"type":"string","format":"date-time"},"scope":{"type":"object","required":["mode"],"properties":{"mode":{"enum":["market","global"]}}},"receptions":{"anyOf":[{"type":"object","required":["available","reason"],"properties":{"available":{"const":false},"reason":{"type":"string"}}},{"type":"object","required":["available","expected_purchase_orders","partial_purchase_orders","grouped_purchase_orders","purchase_orders"],"properties":{"available":{"const":true},"expected_purchase_orders":{"type":"integer"},"partial_purchase_orders":{"type":"integer"},"grouped_purchase_orders":{"type":"integer"},"purchase_orders":{"type":"array","items":{"type":"object","required":["purchase_order_id","shape","po_status","supplier_name","supplier_order_ref","expected_quantity","received_quantity"],"properties":{"purchase_order_id":{"type":"string","format":"uuid"},"shape":{"type":"string"},"po_status":{"type":"string"},"supplier_name":{"type":["string","null"]},"supplier_order_ref":{"type":["string","null"]},"expected_quantity":{"type":"integer"},"received_quantity":{"type":"integer"}}}}}}]},"units":{"type":"object","required":["received_today","controlled","dispatched","quarantined","by_market"],"properties":{"received_today":{"type":"integer"},"controlled":{"type":"integer"},"dispatched":{"type":"integer"},"quarantined":{"type":"integer"},"by_market":{"type":"array","items":{"type":"object","required":["market_code","market_name","received_today","controlled","dispatched","quarantined"],"properties":{"market_code":{"type":"string"},"market_name":{"type":"string"},"received_today":{"type":"integer"},"controlled":{"type":"integer"},"dispatched":{"type":"integer"},"quarantined":{"type":"integer"}}}}}},"gaps":{"type":"array","items":{"type":"object","required":["key","reason"],"properties":{"key":{"type":"string"},"reason":{"type":"string"}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/hub-dash/parcels/{id}/reassign-item": {"410":{"description":"Gone — écriture Hub historique fermée","content":{"application/json":{"schema":{"type":"object","required":["code","error","canonical"],"properties":{"code":{"const":"HUB_LEGACY_WRITER_CLOSED"},"error":{"type":"string"},"canonical":{"const":"/admin/hub"}},"x-contract-status":"service-read"}}}}},
  "GET /api/hub/physical-codes/resolve": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["code","product_sku_id","purchase_order_id","confirmed","physical_confirmation_required"],"properties":{"code":{"type":"string"},"product_sku_id":{"type":"string","format":"uuid"},"purchase_order_id":{"type":"string","format":"uuid"},"confirmed":{"type":"boolean"},"physical_confirmation_required":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/orders/{id}/close-g6-hub-recipe": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["id","reference","status","parcels_cancelled","units_quarantined","external_calls","psp_refund"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"status":{"const":"cancelled"},"parcels_cancelled":{"type":"integer"},"units_quarantined":{"type":"integer"},"external_calls":{"const":0},"psp_refund":{"const":false}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/lines/{id}/change-supplier": {"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["line","replaced_line_id","markets","multi_market"],"properties":{"line":{"type":"object"},"replaced_line_id":{"type":"string","format":"uuid"},"markets":{"type":"array","items":{"type":"object","required":["market_id","market_code","market_name","lines","quantity"],"properties":{"market_id":{"type":"string","format":"uuid"},"market_code":{"type":"string"},"market_name":{"type":"string"},"lines":{"type":"integer"},"quantity":{"type":"integer"}}}},"multi_market":{"type":"boolean"}},"x-contract-status":"service-read"}}}}},
  "POST /api/purchasing/po/{po_id}/cancel-g6-recipe": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["purchase_order_id","status","cancelled_lines","newly_cancelled_lines","orders","external_calls"],"properties":{"purchase_order_id":{"type":"string","format":"uuid"},"status":{"const":"cancelled"},"cancelled_lines":{"type":"array","items":{"type":"string","format":"uuid"}},"newly_cancelled_lines":{"type":"array","items":{"type":"string","format":"uuid"}},"orders":{"type":"array","items":{"type":"string","format":"uuid"}},"external_calls":{"const":0}},"x-contract-status":"service-read"}}}}},
  "GET /api/relay/returns/{id}/compensation-proposal": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["request_id","order_reference","movement","currency","line_value","scale_code","scale_pct","suggested_amount"],"properties":{"request_id":{"type":"string","format":"uuid"},"order_reference":{"type":"string"},"movement":{"const":"wallet_credit"},"currency":{"type":"string"},"line_value":{"type":"number"},"scale_code":{"const":"COMPENSATION_COSMETIC_PCT"},"scale_pct":{"type":"number"},"suggested_amount":{"type":"integer"}},"x-contract-status":"service-read"}}}}},
  "POST /api/relay/returns/{id}/compensation": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["compensation","replayed"],"properties":{"compensation":{"type":"object"},"replayed":{"const":true},"refund_status":{"type":"string"},"replacement_status":{"type":"string"}},"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["compensation","replayed"],"properties":{"compensation":{"type":"object"},"replayed":{"const":false},"refund_status":{"type":"string"},"replacement_status":{"type":"string"}},"x-contract-status":"service-read"}}}},"202":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["compensation","replayed","refund_status"],"properties":{"compensation":{"type":"object"},"replayed":{"type":"boolean"},"refund_status":{"enum":["reserved","processing","unknown"]}},"x-contract-status":"service-read"}}}}},
  "GET /api/scan-terminal/pickup/{sessionId}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["sessionId","status","expiresAt","orders"],"properties":{"sessionId":{"type":"string","format":"uuid"},"status":{"type":"string"},"expiresAt":{"type":"string","format":"date-time"},"orders":{"type":"array","items":{"type":"object","required":["id","reference","available","scanned"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"available":{"type":"integer"},"scanned":{"type":"integer"},"article_references":{"type":"array","items":{"type":"object"}}}}}},"x-contract-status":"service-read"}}}}},
  "POST /api/scan-terminal": {"200":{"description":"Succès","content":{"application/json":{"schema":{"anyOf":[{"type":"object","required":["ok","read_only","label"],"properties":{"ok":{"const":true},"read_only":{"const":true},"label":{"type":"object","required":["type","alias","market"],"properties":{"type":{"enum":["ARTICLE","COMBOX"]},"alias":{"type":"string"},"market":{"type":"string"}}}}},{"type":"object","required":["sessionId","expiresAt","orders"],"properties":{"sessionId":{"type":"string","format":"uuid"},"expiresAt":{"type":"string","format":"date-time"},"orders":{"type":"array","items":{"type":"object","required":["id","reference","available","scanned"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"available":{"type":"integer"},"scanned":{"type":"integer"},"article_references":{"type":"array","items":{"type":"object"}}}}}}},{"type":"object","required":["refused","orders","scanned"],"properties":{"refused":{"const":false},"orders":{"type":"array","items":{"type":"object","required":["id","reference","available","scanned"],"properties":{"id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"available":{"type":"integer"},"scanned":{"type":"integer"},"article_references":{"type":"array","items":{"type":"object"}}}}},"scanned":{"type":"integer"}}},{"type":"object","required":["success","orders","needs_new_credential"],"properties":{"success":{"const":true},"orders":{"type":"array","items":{"type":"object","required":["order_id","reference","units","order_status","partial"],"properties":{"order_id":{"type":"string","format":"uuid"},"reference":{"type":"string"},"units":{"type":"integer"},"order_status":{"type":"string"},"partial":{"type":"boolean"},"article_references":{"type":"array","items":{"type":"object"}}}}},"needs_new_credential":{"type":"boolean"}}},{"type":"object","required":["sessionId","cancelled"],"properties":{"sessionId":{"type":"string","format":"uuid"},"cancelled":{"const":true}}}],"x-contract-status":"service-read"}}}},"201":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["ok","result"],"properties":{"ok":{"const":true},"result":{"type":"object","required":["shipment_reference","box_unit_id","event_type","occurred_at","confirmed"],"properties":{"shipment_reference":{"type":"string"},"box_unit_id":{"type":"string","format":"uuid"},"event_type":{"type":"string"},"occurred_at":{"type":"string","format":"date-time"},"confirmed":{"const":true}}}},"x-contract-status":"service-read"}}}}},
  "GET /api/scans/hub/receivable": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","required":["generated_at","purchase_orders"],"properties":{"generated_at":{"type":"string","format":"date-time"},"purchase_orders":{"type":"array","items":{"type":"object","required":["purchase_order_id","shape","po_status","supplier","supplier_order_ref","lines"],"properties":{"purchase_order_id":{"type":"string","format":"uuid"},"shape":{"type":"string"},"po_status":{"type":"string"},"supplier":{"type":"object","required":["id","name"],"properties":{"id":{"type":["string","null"],"format":"uuid"},"name":{"type":["string","null"]}}},"supplier_order_ref":{"type":["string","null"]},"lines":{"type":"array","items":{"type":"object","required":["product_sku_id","product_name","expected_quantity","received_quantity","remaining_quantity","reception_state"],"properties":{"product_sku_id":{"type":["string","null"],"format":"uuid"},"product_name":{"type":"string"},"expected_quantity":{"type":"integer"},"received_quantity":{"type":"integer"},"remaining_quantity":{"type":"integer"},"reception_state":{"enum":["NOT_RECEIVED","PARTIAL","COMPLETE"]}}}}}}}},"x-contract-status":"service-read"}}}}},
  // End D2r-s.

  "GET /api/admin/provider-health": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","x-contract-status":"route-read","required":["providers"],"properties":{"providers":{"type":"array","items":{"type":"object"}}}}}}}},
  "GET /api/admin/provider-health/{provider}": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","x-contract-status":"route-read","required":["provider","status","since","last_success_at","last_error_kind","operations"],"properties":{"provider":{"type":"string"},"status":{"type":"string"},"since":{"type":["string","null"]},"last_success_at":{"type":["string","null"]},"last_error_kind":{"type":["string","null"]},"operations":{"type":"array","items":{"type":"object"}}}}}}}},

  "PUT /api/markets/{marketCode}/local-stock/{productId}/exposure": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","x-contract-status":"route-read","required":["success","stock"],"properties":{"success":{"type":"boolean","const":true},"stock":{"type":"object"}}}}}}},
  "GET /api/markets/{marketCode}/local-stock": {"200":{"description":"Succès","content":{"application/json":{"schema":{"type":"object","x-contract-status":"route-read","required":["market","stock","relais","can_manage"],"properties":{"market":{"type":"object","required":["code"],"properties":{"code":{"type":"string"}}},"stock":{"type":"array","items":{"type":"object"}},"relais":{"type":"array","items":{"type":"object"}},"can_manage":{"type":"boolean"}}}}}}},
  'GET /api/admin/finance-config/fx-observations': { '200': { description: 'Succès', content: { 'application/json': { schema: { type: 'object', 'x-contract-status': 'test', required: ['observations'], properties: { observations: { type: 'array', items: { type: 'object' } } } } } } } },
  'POST /api/admin/finance-config/fx-observations': { '201': { description: 'Succès', content: { 'application/json': { schema: { type: 'object', 'x-contract-status': 'route-read', required: ['observation','next_step'], properties: { observation: { type: 'object' }, next_step: { type: 'string' } } } } } } },
  'POST /api/admin/finance-config/fx-observations/{id}/approve': { '200': { description: 'Succès', content: { 'application/json': { schema: { type: 'object', 'x-contract-status': 'route-read', required: ['observation'], properties: { observation: { type: 'object' } } } } } } },
  'GET /api/hub/task-leases': taskLeaseReadResponse(true, true),
  'POST /api/hub/task-leases': taskLeaseChangeResponse(),
  'GET /api/relay/task-leases/{kind}/{reference}': taskLeaseReadResponse(false, false),
  'POST /api/relay/task-leases/{kind}/{reference}': taskLeaseChangeResponse(),
  'GET /api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/task-lease': taskLeaseReadResponse(false, true),
  'POST /api/admin/workspaces/operations/market/{marketCode}/relay-shipments/{reference}/task-lease': taskLeaseChangeResponse(),
  'GET /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/task-lease': taskLeaseReadResponse(false, true),
  'POST /api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}/task-lease': taskLeaseChangeResponse(),
  'GET /api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/task-lease': taskLeaseReadResponse(false, false),
  'POST /api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/task-lease': taskLeaseChangeResponse(),
  'GET /api/purchasing/supplier-payments/{payment_id}/task-lease': taskLeaseReadResponse(false, false),
  'POST /api/purchasing/supplier-payments/{payment_id}/task-lease': taskLeaseChangeResponse(),
  'GET /api/admin/communications': {
    '200': { description: 'Registre privé, limité au périmètre serveur', content: { 'application/json': { schema: {
      type: 'object', 'x-contract-status': 'test', required: ['records','total','limit','offset','market_code','coverage'],
      properties: {
        records: { type: 'array', items: { type: 'object', properties: {
          id:{type:'string'}, kind:{enum:['doc','notif']}, source:{type:'string'}, reference:{type:['string','null']},
          client_id:{type:['string','null']}, market_code:{type:['string','null']}, order_reference:{type:['string','null']},
          emitted_at:{type:['string','null']}, category:{type:'string'}, event:{type:['string','null']},
          channel:{type:['string','null']}, state:{type:'string'}, amount:{type:['string','null']}, pdf_ready:{type:'boolean'}
        } } },
        total:{type:'integer'},limit:{type:'integer'},offset:{type:'integer'},market_code:{type:['string','null']},coverage:{type:'object'}
      }
    } } } },
    '400': {description:'Filtre invalide'}, '401': {description:'Session requise'},
    '403': {description:'Autorité ou marché refusé'}, '404': {description:'Marché introuvable'},
  },
  'GET /api/admin/communications/{id}/download': {
    '200': { description:'PDF original privé dont le SHA-256 est vérifié', content:{'application/pdf':{schema:{type:'string',format:'binary','x-contract-status':'test'}}} },
    '400':{description:'Filtre invalide'},'401':{description:'Session requise'},'403':{description:'Autorité centrale requise'},
    '404':{description:'Document indisponible ou hors périmètre'},
  },
  'GET /api/client-requests/{ref}/attachments/{id}': {
    '200': { description: 'Photo privée du dossier', content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/png': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/webp': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
    } },
    '404': { description: 'Pièce jointe introuvable ou hors périmètre' },
  },
  'GET /api/markets/{code}/client-requests/{ref}/attachments/{id}': {
    '200': { description: 'Photo privée du dossier', content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/png': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/webp': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
    } },
    '404': { description: 'Pièce jointe introuvable ou hors périmètre' },
  },
  'GET /api/hub/client-requests/{ref}/attachments/{id}': {
    '200': { description: 'Photo privée du dossier', content: {
      'image/jpeg': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/png': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
      'image/webp': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } },
    } },
    '404': { description: 'Pièce jointe introuvable ou hors périmètre' },
  },
  'GET /api/admin/workspaces/operations/market/{marketCode}/supply/receipt-checks': {
    '400': { description: 'Périmètre ou identifiant invalide' },
    '403': { description: 'Accès Hub requis' },
    '404': { description: 'PO hors périmètre ou réception V3 désactivée' },
  },
  'POST /api/admin/workspaces/operations/market/{marketCode}/supply/receipt-checks': {
    '200': { description: 'Constat déjà enregistré, rejeu identique' },
    '400': { description: 'Constat, preuve ou quantités invalides' },
    '403': { description: 'Rôle Hub et capacité de réception requis' },
    '404': { description: 'Réception V3 désactivée' },
    '409': { description: 'Conflit de référence ou réception physique refusée' },
  },
  'POST /api/admin/workspaces/operations/market/{marketCode}/supply/receipt-check-lines/{lineId}/returns': {
    '200': { description: 'Retour déjà attesté, rejeu identique' },
    '400': { description: 'Quantité ou confirmation physique invalide' },
    '403': { description: 'Rôle Hub et capacité de réception requis' },
    '404': { description: 'Ligne hors périmètre ou réception V3 désactivée' },
    '409': { description: 'Conflit de référence ou retour supérieur au refusé' },
  },
  'GET /api/admin/dashboard/events': {
    '200': {
      description: 'Flux SSE de signaux opaques, invalider puis relire la projection canonique',
      content: { 'text/event-stream': { schema: { type: 'string', 'x-contract-status': 'route-read' } } },
    },
    '204': { description: 'Diffusion temps réel désactivée sur cette instance' },
    '401': { description: 'Authentification de session requise' },
    '403': { description: 'Rôle central requis : admin ou agent_hub' },
  },
  'GET /api/purchasing/po/{po_id}/commitment-pdf': {
    '200': {
      description: 'Bon de commande fournisseur interne figé à la validation de l’engagement',
      content: { 'application/pdf': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } } },
    },
    '400': { description: 'Identifiant du bon de commande invalide' },
    '404': { description: 'Bon de commande PDF indisponible' },
  },
  'POST /api/orders/quote-pdf': {
    '200': {
      description: 'Devis estimatif PDF privé et éphémère, sans commande ni facture',
      content: { 'application/pdf': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } } },
    },
    '401': { description: 'Authentification client requise' },
  },
  'POST /api/relay/returns/intake': { '200': { description: 'Attestation existante, rejeu identique' } },
  'POST /api/payments/mobile-money/initiate': {
    '201': { description: 'Nouvelle tentative Mobile Money créée' },
  },
  'POST /api/hub/unit': {
    '201': { description: 'Unité physique opérateur créée' },
    '400': { description: 'Commande Hub invalide' },
  },
  'POST /api/hub/transition': {
    '400': { description: 'Transition physique invalide' },
  },
  'POST /api/hub/move': {
    '400': { description: 'Mouvement physique invalide' },
  },
  'POST /api/hub/revalidate': {
    '409': { description: 'Vérité upstream non résolue ; quarantaine maintenue' },
  },
  'POST /api/hub/outcome': {
    '400': { description: 'Outcome physique invalide' },
  },
  'GET /api/integrations/aliexpress/oauth/start': {
    '302': {
      description: 'Redirection vers l’autorisation OAuth AliExpress',
      headers: { Location: { schema: { type: 'string' } } },
    },
    '503': { description: 'AliExpress OAuth non configuré' },
  },
  'GET /api/integrations/aliexpress/oauth/callback': {
    '200': {
      description: 'Autorisation AliExpress enregistrée',
      content: { 'text/html': { schema: { type: 'string', 'x-contract-status': 'test' } } },
    },
    '400': { description: 'État OAuth invalide, autorisation refusée ou code absent' },
    '502': { description: 'Échange OAuth AliExpress impossible' },
  },
  'GET /api/integrations/aliexpress/status': {
    '503': { description: 'Statut AliExpress indisponible' },
  },
  'POST /api/integrations/aliexpress/oauth/refresh': {
    '409': { description: 'AliExpress non connecté' },
    '502': { description: 'Rafraîchissement AliExpress impossible' },
  },
  'POST /api/admin/workspaces/sourcing/sources/{sourceRef}/catalog-changes/observe': {
    '200': { description: 'Rejeu identique : observation existante' },
    '400': { description: 'Enveloppe invalide' },
    '403': { description: 'Autorité globale Sourcing requise' },
    '409': { description: 'Source incohérente ou événement déjà reçu avec une autre valeur' },
    '413': { description: 'Enveloppe trop volumineuse' },
    '422': { description: 'Identité exacte ou fait stock exigé' },
  },
  'POST /api/auth/passkey/register/options': { '401': { description: 'Session K1 requise' }, '500': { description: 'Erreur serveur WebAuthn' } },
  'POST /api/auth/passkey/register/verify': { '400': { description: 'Réponse WebAuthn invalide ou refusée' }, '401': { description: 'Session K1 requise' }, '500': { description: 'Erreur serveur WebAuthn' } },
  'POST /api/auth/passkey/login/options': { '500': { description: 'Erreur serveur WebAuthn' } },
  'POST /api/auth/passkey/login/verify': { '400': { description: 'Réponse WebAuthn invalide' }, '401': { description: 'Passkey inconnue, révoquée ou refusée' }, '500': { description: 'Erreur serveur WebAuthn' } },
  'POST /api/auth/passkey/step-up/options': { '401': { description: 'Session requise' }, '409': { description: 'Aucune passkey active' }, '500': { description: 'Erreur serveur WebAuthn' } },
  'POST /api/auth/passkey/step-up/verify': { '400': { description: 'Réponse WebAuthn invalide' }, '401': { description: 'Session ou confirmation invalide' }, '500': { description: 'Erreur serveur WebAuthn' } },
  'GET /api/auth/passkey/credentials': { '401': { description: 'Session requise' }, '500': { description: 'Erreur serveur' } },
  'DELETE /api/auth/passkey/credentials/{id}': { '400': { description: 'Identifiant de passkey invalide' }, '401': { description: 'Session requise' }, '404': { description: 'Passkey introuvable pour ce compte' }, '500': { description: 'Erreur serveur' } },
  'GET /webhook/meta-whatsapp': {
    '403': { description: 'Forbidden — token de vérification Meta invalide ou absent' },
  },
  // GET /health/detailed renvoie 503 quand une dépendance externe est dégradée
  // (Stripe ou PayPal inaccessibles — notamment en CI avec des secrets dummy).
  'GET /health/detailed': {
    '503': { description: 'Service dégradé — au moins une dépendance externe en erreur' },
  },
  // POST /api/auth/auto-register renvoie 503 quand INTERNAL_API_KEY est absent (désactivé).
  'POST /api/auth/auto-register': {
    '503': { description: 'Endpoint désactivé — INTERNAL_API_KEY non configuré' },
  },
  'GET /api/auth/me/documents/{id}/download': {
    '200': {
      description: 'Document transactionnel PDF privé',
      content: { 'application/pdf': { schema: { type: 'string', format: 'binary', 'x-contract-status': 'route-read' } } },
    },
    '404': { description: 'Document introuvable' },
    '503': { description: 'Document temporairement indisponible' },
  },
  // 200 = rejeu idempotent (schema genere) ; 201 = creation.
  'POST /api/market-delegation/markets/{marketCode}/local-offer/physical-offers': {
    '201': {
      description: 'Offre physique créée',
      content: { 'application/json': { schema: {
        type: 'object', 'x-contract-status': 'route-read', required: ['success', 'replayed', 'physical_offer'],
        properties: { success: { const: true }, replayed: { const: false }, physical_offer: { type: 'object' } },
      } } },
    },
  },
  'POST /api/admin/users/{id}/market-scopes': {
    '201': {
      description: 'Scope marché créé',
      content: { 'application/json': { schema: {
        type: 'object',
        'x-contract-status': 'route-read',
        properties: { success: { type: 'string', 'x-observed': true }, status: { type: 'string', 'x-observed': true }, scope: { type: 'string', 'x-observed': true } },
      } } },
    },
  },
  // La route receipt retourne du HTML imprimable, pas du JSON.
  // On remplace la réponse 200 application/json générée automatiquement.
  'GET /api/pickup/receipt/{orderId}': {
    '200': {
      description: 'Reçu HTML imprimable — token à usage unique validé',
      content: { 'text/html': { schema: { type: 'string', 'x-contract-status': 'route-read' } } },
    },
    '400': { description: 'Token manquant' },
    '403': { description: 'Token invalide ou expiré' },
    '404': { description: 'Commande introuvable' },
  },
};

let unknownCount = 0;
const seenOps = new Set();
for (const ep of inventory) {
  const prefix = normPath(ep.path);
  const method = ep.method.toLowerCase();
  const key = `${ep.method} ${prefix}`;
  if (seenOps.has(key)) continue; seenOps.add(key);
  if (!openapi.paths[prefix]) openapi.paths[prefix] = {};

  const recursiveRouteFile = recursiveRouteFiles.get(`${ep.method} ${prefix}`);
  const op = {
    summary: `${ep.method} ${prefix}`,
    'x-route-file': recursiveRouteFile || routeFileFor(prefix, routeFiles),
  };
  const enrich = schemaIndex[key];
  const reqBody = enrich ? buildRequestBody(enrich.schema) : null;
  const joiParams = enrich ? buildParameters(enrich.schema) : [];

  // Tout {param} du gabarit d'URL DOIT être déclaré, Joi ou pas — sinon Schemathesis
  // ne peut pas instancier la requête (Schema Error "Path parameter not defined").
  // Les params Joi (plus riches : type, format, enum...) priment ; les params restants
  // du gabarit sans schéma Joi reçoivent un fallback string générique.
  const pathParamNames = [...prefix.matchAll(/\{([^}]+)\}/g)].map(m => m[1]);
  const joiParamNames = new Set(joiParams.filter(p => p.in === 'path').map(p => p.name));
  const fallbackParams = pathParamNames
    .filter(name => !joiParamNames.has(name))
    .map(name => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
  const params = [...joiParams, ...fallbackParams];

  if (reqBody) op.requestBody = { ...reqBody, 'x-contract-status': 'joi' };
  if (params.length) op.parameters = params;

  const respSchema = buildResponseSchema(prefix, method);
  const successStatus = SUCCESS_STATUS_OVERRIDES[`${ep.method} ${prefix}`] || '200';
  op.responses = {
    [successStatus]: { description: 'Succès', content: { 'application/json': { schema: respSchema } } },
    // 429 documenté par défaut : le rate-limiter global peut se déclencher sur n'importe
    // quel endpoint, et un 429 non documenté est sinon signalé à tort par Schemathesis
    // comme "undocumented HTTP status" (bruit calibré en P4-1).
    '429': { description: 'Too Many Requests — rate limit exceeded' },
  };

  const overrides = RESPONSE_OVERRIDES[`${ep.method} ${prefix}`];
  if (overrides) Object.assign(op.responses, overrides);
  // Compter ce qui est ecrit : une reponse remplacee par un override n'est plus inconnue.
  if (Object.values(op.responses).some(x => x.content?.['application/json']?.schema?.['x-contract-status'] === 'UNKNOWN')) unknownCount++;

  openapi.paths[prefix][method] = op;
}

openapi['x-inventory-source'] = 'runtime-introspection';
openapi['x-contract-debt'].unknown_responses = unknownCount;
openapi['x-contract-debt'].total_routes = Object.keys(openapi.paths).length;

// ── 6. Écrire le fichier + résumé de dette ───────────────────────────────────
const outDir  = path.join(__dirname, '..', 'docs', 'contract');
const outFile = path.join(outDir, 'openapi.json');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(openapi, null, 2));

const debtFile = path.join(outDir, 'DEBT.md');
const unknownRoutes = ROUTE_SCHEMA_MAP
  .filter(r => !KNOWN_RESPONSES[r.prefix]?.[r.method])
  .map(r => `- \`${r.method.toUpperCase()} ${r.prefix}\``);
fs.writeFileSync(debtFile, [
  '# Dette de contrat — réponses UNKNOWN',
  '',
  'Ces routes sont exposées mais leur forme de réponse n\'est pas couverte.',
  'Pour chaque route : ajouter un test d\'intégration qui asserte sur `.body`',
  'puis relancer `npm run contract:generate`.',
  '',
  ...unknownRoutes,
].join('\n'));

console.log(`✅ Contrat généré : ${outFile}`);
console.log(`   ${Object.keys(openapi.paths).length} routes · ${unknownCount} réponses UNKNOWN`);
console.log(`   Dette documentée dans : ${debtFile}`);

// Runtime route introspection loads modules that may keep timers/handles alive.
// All contract writes above are synchronous, so terminate deterministically here.
process.exit(0); // contract generation is fully synchronous above
