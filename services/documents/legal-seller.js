/**
 * @komerce-arch
 * @role          legal-seller
 * @domain        documents
 * @layer         service
 * @criticality   high
 * @inputs        markets.legal_seller, invoices.seller_snapshot
 * @outputs       seller lines for invoices, missing legal fields
 * @depends       none
 * @used-by       services/invoice-service.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      issued_invoice_is_immutable, never_invent_legal_identity
 * @impact-areas  documents
 * @version       2026-12
 */
'use strict';

const FIELDS = ['name', 'legal_form', 'registration_number', 'tax_number', 'address', 'phone', 'email'];
const REQUIRED = { name: 'nom', registration_number: 'immatriculation', tax_number: 'numéro fiscal', address: 'adresse' };

const parse = value => {
  if (typeof value !== 'string') return value || null;
  try { return JSON.parse(value); } catch (_) { return null; }
};

/** Copie figée sur la facture : seuls les champs connus et renseignés du marché. */
function snapshotSeller(legalSeller, marketName = null) {
  const source = parse(legalSeller) || {};
  const snapshot = {};
  for (const field of FIELDS) {
    const value = String(source[field] ?? '').trim();
    if (value) snapshot[field] = value;
  }
  if (marketName) snapshot.market_name = String(marketName);
  return snapshot;
}

/** Lignes à imprimer, plus les mentions absentes (dites, jamais comblées). */
function describeSeller(snapshot) {
  const seller = parse(snapshot) || {};
  const missing = Object.keys(REQUIRED).filter(field => !seller[field]).map(field => REQUIRED[field]);
  return {
    market_name: seller.market_name || null,
    lines: [
      seller.name ? [seller.name, seller.legal_form].filter(Boolean).join(' — ') : 'Vendeur à préciser',
      seller.address,
      seller.registration_number && `Immatriculation : ${seller.registration_number}`,
      seller.tax_number && `N° fiscal : ${seller.tax_number}`,
      [seller.phone, seller.email].filter(Boolean).join(' — '),
    ].filter(Boolean),
    missing,
    notice: missing.length ? `Mentions légales à compléter : ${missing.join(', ')}` : null,
  };
}

module.exports = { snapshotSeller, describeSeller };
