/**
 * @komerce-arch
 * @role          supplier-order-identity
 * @domain        supplier-connectivity
 * @layer         service
 * @criticality   high
 * @inputs        NormalizedSupplierProduct V2 sellable_unit
 * @outputs       canonical_supplier_unit_resolution
 * @depends       none
 * @used-by       services/catalog-promotion.js, services/catalog-promotion/sku.js, services/catalog-qualified-supplier-offer.js, services/checkout-qualified-supplier-guard.js, services/purchase-line-snapshot.js, services/purchasing-canonical-money.js, services/purchasing-qualified-manual-preflight.js, services/sourcing-canonical-unit-product-sku-resolution.js, services/sourcing-human-supplier-qualification.js, services/sourcing-offer-continuity.js, services/sourcing-qualified-continuity-read.js, services/sourcing-qualified-continuity-write.js, services/suppliers/aliexpress-purchase-preflight.js, services/suppliers/canonical-unit-purchasing-gate.js, services/suppliers/supplier-fulfillment-readiness.js
 * @used-by-note  supplier purchasing adapters, purchasing preflight
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md
 * @impact-areas  catalog, purchasing, supplier-integration
 * @version       2026-09-v1
 */
'use strict';

const ALLOWED_CURRENCIES = new Set(['AED', 'EUR', 'USD', 'KMF', 'PLN', 'XAF']);
const BLOCKED_SUPPLIER_IDENTITY = 'BLOCKED_SUPPLIER_IDENTITY';

function positiveInt(value, name = 'quantity') {
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} doit être un entier >= 1`);
  return n;
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function blockedSupplierIdentity(message, details = {}) {
  const error = new Error(`${BLOCKED_SUPPLIER_IDENTITY}: ${message}`);
  error.code = BLOCKED_SUPPLIER_IDENTITY;
  error.details = clone(details) || {};
  return error;
}

function normalizeIdentity(identity, supplierUnitRef) {
  if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
    throw blockedSupplierIdentity('supplier_order_identity requis pour une unité commandable');
  }
  const provider = String(identity.provider || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(provider)) {
    throw blockedSupplierIdentity(`supplier_order_identity.provider invalide: ${provider || 'absent'}`);
  }
  const version = Number(identity.version);
  if (!Number.isInteger(version) || version < 1) {
    throw blockedSupplierIdentity('supplier_order_identity.version doit être un entier >= 1');
  }
  if (!supplierUnitRef) {
    throw blockedSupplierIdentity('supplier_unit_ref requis quand supplier_order_identity est présent');
  }
  const payload = identity.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length === 0) {
    throw blockedSupplierIdentity('supplier_order_identity.payload doit être un objet non vide');
  }
  return { provider, version, payload: clone(payload) };
}

/**
 * Résolution universelle d'une unité fournisseur.
 *
 * Cette fonction ne connaît aucun fournisseur. Elle garantit seulement que
 * Komerce a exactement une unité V2, un stock/prix explicites et, lorsqu'on
 * s'apprête à commander, une Supplier Order Identity opaque et versionnée.
 * Le connecteur fournisseur reste seul propriétaire de l'interprétation du
 * payload opaque.
 */
function resolveSupplierUnit(contract, supplierSku, quantity = 1, options = {}) {
  const qty = positiveInt(quantity);
  const sku = String(supplierSku || '').trim();
  if (!sku) throw new Error('supplier_sku requis');
  if (!contract || String(contract.schema_version) !== '2') {
    throw new Error('NormalizedSupplierProduct V2 requis');
  }

  const matches = (contract.sellable_units || [])
    .filter((candidate) => String(candidate?.supplier_sku || '').trim() === sku);
  if (matches.length !== 1) {
    throw blockedSupplierIdentity(
      `supplier_sku doit résoudre exactement une unité fournisseur: ${sku} (${matches.length} trouvée(s))`,
      { supplier_sku: sku, matches: matches.length }
    );
  }

  const unit = matches[0];
  if (unit.is_active === false) throw new Error(`supplier_sku inactif: ${sku}`);
  if (unit.stock_available == null) throw new Error(`stock fournisseur inconnu pour ${sku}`);
  if (Number(unit.stock_available) < qty) {
    throw new Error(`stock fournisseur insuffisant pour ${sku}: ${unit.stock_available} < ${qty}`);
  }
  if (!(Number(unit.purchase_price) > 0)) throw new Error(`prix fournisseur invalide pour ${sku}`);

  const currency = String(unit.currency || contract.currency || '').toUpperCase();
  if (!ALLOWED_CURRENCIES.has(currency)) {
    throw new Error(`devise fournisseur invalide: ${currency || 'absente'}`);
  }

  const supplierUnitRef = String(unit.supplier_unit_ref || '').trim() || null;
  const requireOrderIdentity = options.requireOrderIdentity !== false;
  const supplierOrderIdentity = requireOrderIdentity
    ? normalizeIdentity(unit.supplier_order_identity, supplierUnitRef)
    : (unit.supplier_order_identity ? normalizeIdentity(unit.supplier_order_identity, supplierUnitRef) : null);

  return {
    supplier_product_ref: String(contract.supplier_product_id || '').trim() || null,
    supplier_sku: sku,
    supplier_unit_ref: supplierUnitRef,
    supplier_order_identity: supplierOrderIdentity,
    option_values: clone(unit.option_values || {}),
    quantity: qty,
    stock_available: Number(unit.stock_available),
    unit_price: Number(unit.purchase_price),
    currency,
  };
}

/**
 * Égalité structurelle profonde, insensible à l'ordre des clés d'objet.
 * JSON.stringify(a) === JSON.stringify(b) est fragile : deux objets
 * logiquement identiques peuvent produire des chaînes différentes selon
 * l'ordre d'insertion des clés — et Postgres JSONB ne garantit PAS la
 * préservation de cet ordre à la relecture. Les tableaux restent
 * comparés élément par élément, dans l'ordre (l'ordre y est
 * sémantiquement significatif, contrairement aux clés d'objet).
 */
function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
}

/**
 * Autorité unique de comparaison d'identité. Deux Supplier Order Identity
 * sont la MÊME unité commandable si et seulement si provider + version +
 * payload sont strictement identiques. Prédicat pur — le caller décide
 * comment réagir à un mismatch (throw, verdict bloqué, etc.). Consommé par
 * purchasing-canonical-money.js (cross-check historique) et par
 * canonical-unit-purchasing-gate.js (GAP-4A) pour éviter toute
 * réimplémentation divergente de cette comparaison.
 */
function identitiesMatch(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return String(a.provider) === String(b.provider)
    && Number(a.version) === Number(b.version)
    && deepEqual(a.payload, b.payload);
}

module.exports = {
  BLOCKED_SUPPLIER_IDENTITY,
  positiveInt,
  blockedSupplierIdentity,
  normalizeIdentity,
  identitiesMatch,
  resolveSupplierUnit,
};
