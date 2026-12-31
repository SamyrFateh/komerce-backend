/**
 * @komerce-arch
 * @role          invoice-service
 * @domain        documents
 * @layer         service
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       immutable invoice snapshot, private PDF
 * @depends       db, services/documents/invoice-payments.js, services/documents/legal-seller.js, services/documents/pdf-renderer.js, utils/documents/logo-base64.js
 * @used-by       routes/invoices.js, routes/documents.js, routes/cash.js, services/documents/document-reconciliation.js, services/order-payment-confirmation.js, services/payment-cash-confirm.js, services/payment-mobile-money.js, services/payment-paypal.js, services/payment-stripe.js
 * @used-by-note  payment confirmation flows
 * @db-read       invoices, markets, mobile_money_transactions, order_items, orders, parcels, products, recipients, relais, wallet_transactions, wallets
 * @db-write      invoices
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change, invoice_displays_actual_payment_currency
 * @impact-areas  orders, checkout, payment
 * @version       2026-09
 */


'use strict';
/**
 * Invoice Service — Komerce v1.2
 * Generates mini-invoices for client payments
 *
 * v1.2: snapshot de la devise réellement encaissée pour Mobile Money
 * v1.1: Suppression ligne "Livraison" — tout inclus dans le prix
 *
 * Supports:
 * - HTML generation (A5 + thermal modes)
 * - Invoice number sequencing
 * - Snapshot immutable (data captured at creation time)
 */

const pool = require('../db');
const log = require('../utils/logger').child({ module: 'invoice-service' });
const { snapshotSeller, describeSeller } = require('./documents/legal-seller');
const { resolvePayments, sumPayments } = require('./documents/invoice-payments');
const { renderPdf } = require('./documents/pdf-renderer');
const { LOGO_KOMERCE_DATA_URI } = require('../utils/documents/logo-base64');

class InvoiceService {

  /**
   * Get or create invoice for an order
   * Returns existing invoice if already generated
   */
  async getOrCreateInvoice(orderId, { dbClient } = {}) {
    const db = dbClient || pool;
    // Check if invoice already exists
    const existing = await db.query(
      `SELECT i.*, o.reference AS order_reference
         FROM invoices i
         JOIN orders o ON o.id = i.order_id
        WHERE i.order_id = $1
        ORDER BY i.created_at DESC LIMIT 1`,
      [orderId]
    );
    if (existing.rows.length > 0) {
      return existing.rows[0];
    }

    // Load order + items + relay + recipient
    const orderRes = await db.query(`
      SELECT
        o.id, o.reference, o.total_kmf, o.total_eur, o.cost_transport_kmf,
        o.payment_mode, o.payment_status,
        o.relais_id, o.recipient_id, o.user_id,
        o.display_total_amount, o.display_currency, o.wallet_applied_kmf,
        m.name AS market_name, m.legal_seller, m.minor_unit AS market_minor_unit,
        r.full_name AS client_name, r.phone AS client_phone,
        rel.name AS relay_name
      FROM orders o
      LEFT JOIN recipients r ON r.id = o.recipient_id
      LEFT JOIN relais rel ON rel.id = o.relais_id
      LEFT JOIN markets m ON m.id = o.market_id
      WHERE o.id = $1
    `, [orderId]);

    if (orderRes.rows.length === 0) {
      throw new Error(`Commande ${orderId} introuvable`);
    }

    const order = orderRes.rows[0];

    if (order.payment_mode === 'sav_replacement') {
      throw new Error(`Commande ${order.reference} : remplacement SAV sans facturation`);
    }

    // Verify payment
    if (order.payment_status !== 'paid') {
      throw new Error(`Commande ${order.reference} non payée (status: ${order.payment_status})`);
    }

    // P5 Mobile Money — la devise réellement encaissée ne se déduit ni de
    // total_kmf ni de total_eur. Elle vient du snapshot transactionnel figé
    // AVANT le cycle de confirmation. Dans payment-mobile-money.js le statut
    // succeeded est posé dans la même transaction DB avant confirmPaymentCycle,
    // donc cette lecture voit la vérité atomique et rollbacke avec elle si le
    // cycle échoue.
    let paymentSnapshot = null;
    if (order.payment_mode === 'mobile_money') {
      const { rows: mmRows } = await db.query(
        `SELECT amount_minor, minor_unit, currency
           FROM mobile_money_transactions
          WHERE order_id = $1
            AND status = 'succeeded'
          ORDER BY completed_at DESC NULLS LAST, created_at DESC
          LIMIT 1`,
        [orderId]
      );
      if (!mmRows.length) {
        throw new Error(`Commande ${order.reference} Mobile Money payée sans snapshot transactionnel réussi`);
      }
      const mm = mmRows[0];
      const minorUnit = Number(mm.minor_unit) || 0;
      paymentSnapshot = {
        amount: Number(mm.amount_minor) / Math.pow(10, minorUnit),
        currency: String(mm.currency || '').toUpperCase(),
        minorUnit,
      };
    }

    // Wallet : montant lu sur l'écriture de débit, dans la monnaie du wallet.
    let wallet = null;
    if (Number(order.wallet_applied_kmf) > 0) {
      const { rows: [debit] } = await db.query(
        `SELECT t.amount_kmf AS amount, w.currency
           FROM wallet_transactions t
           JOIN wallets w ON w.id = t.wallet_id
          WHERE t.reference_id = $1 AND t.type = 'debit' AND t.reason = 'checkout'
          ORDER BY t.created_at DESC LIMIT 1`,
        [orderId]
      );
      if (!debit) throw new Error(`Commande ${order.reference} : débit wallet introuvable`);
      wallet = debit;
    }
    const payments = resolvePayments(order, { wallet, mobileMoney: paymentSnapshot });
    // Un paiement unique en KMF ou en EUR reste lu sur total_kmf / total_eur, comme avant.
    const paid = sumPayments(payments);
    if (paid && (wallet || !['KMF', 'EUR'].includes(paid.currency))) paymentSnapshot = paid;

    // Load items with product names
    const itemsRes = await db.query(`
      SELECT
        oi.quantity, oi.price_kmf, oi.market_unit_price, oi.market_currency,
        p.name AS product_name
      FROM order_items oi
      LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
      ORDER BY oi.created_at
    `, [orderId]);

    const items = itemsRes.rows.map(i => ({
      name: i.product_name || 'Article',
      qty: i.quantity,
      // Pas de Math.round : order_items.price_kmf est numeric(12,2) depuis
      // la migration 219 (chantier currency debt). Arrondir ici falsifiait
      // les lignes d'une FACTURE CLIENT — séquelle de l'époque integer.
      unit_price: Number(i.price_kmf),
      total: Number(i.price_kmf) * i.quantity,
      // Prix accepté dans la monnaie du marché ; absent des commandes antérieures.
      ...(i.market_unit_price != null && i.market_currency ? {
        unit_price_native: Number(i.market_unit_price),
        total_native: Math.round(Number(i.market_unit_price) * i.quantity * 1000) / 1000,
        currency: String(i.market_currency).toUpperCase(),
      } : {}),
    }));

    // Get parcel reference if exists
    const parcelRes = await db.query(
      'SELECT id, reference FROM parcels WHERE order_id = $1 LIMIT 1',
      [orderId]
    );
    const parcel = parcelRes.rows[0] || null;

    // Generate invoice number
    const seqRes = await db.query("SELECT nextval('invoice_seq') AS seq");
    const seq = seqRes.rows[0].seq;
    const year = new Date().getFullYear();
    const invoiceNumber = `KOM-INV-${year}-${String(seq).padStart(6, '0')}`;

    const subtotal = items.reduce((sum, i) => sum + i.total, 0);
    // Livraison incluse dans le prix — pas de frais supplémentaires
    const total = order.total_kmf;

    // Insert invoice (immutable snapshot)
    const insertRes = await db.query(`
      INSERT INTO invoices (
        invoice_number, order_id, parcel_id,
        client_name, client_phone, relay_name,
        items_snapshot, subtotal_kmf, shipping_kmf, total_kmf,
        payment_mode, payment_status, owner_user_id, total_eur,
        payment_total_amount, payment_currency, payment_minor_unit, seller_snapshot, payment_breakdown
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      ON CONFLICT (order_id) DO UPDATE SET order_id = EXCLUDED.order_id
      RETURNING *
    `, [
      invoiceNumber,
      orderId,
      parcel ? parcel.id : null,
      order.client_name || 'Client',
      order.client_phone || '',
      order.relay_name || 'Relais',
      JSON.stringify(items),
      subtotal,
      0,  // shipping_kmf = 0 (livraison incluse dans le prix)
      total,
      order.payment_mode,
      order.payment_status,
      order.user_id,
      order.total_eur != null ? Number(order.total_eur) : null,
      paymentSnapshot?.amount ?? null,
      paymentSnapshot?.currency ?? null,
      paymentSnapshot?.minorUnit ?? null,
      JSON.stringify(snapshotSeller(order.legal_seller, order.market_name)),
      JSON.stringify(payments),
    ]);

    const invoice = insertRes.rows[0];
    invoice._parcel_reference = parcel ? parcel.reference : null;
    invoice._order_reference = order.reference;
    return invoice;
  }

  async ensurePdf(invoice, { dbClient } = {}) {
    if (!invoice) throw new Error('[invoice-service] facture requise');
    if (invoice.pdf_content) return invoice;
    const db = dbClient || pool;
    // Le HTML est la source canonique du contenu et de l'identité visuelle de
    // la facture. Le renderer PDF en extrait le snapshot encodé par le template
    // et le logo embarqué.
    const html = this.generateHTML(invoice);
    const rendered = await renderPdf({ documentType: 'invoice', document: invoice, html });
    const { rows } = await db.query(
      `UPDATE invoices
          SET pdf_content = $2,
              pdf_sha256 = $3,
              pdf_filename = $4,
              pdf_generated_at = NOW(),
              template_version = $5
        WHERE id = $1 AND pdf_content IS NULL
        RETURNING *`,
      [invoice.id, rendered.buffer, rendered.sha256, rendered.filename, rendered.templateVersion]
    );
    if (rows[0]) return { ...invoice, ...rows[0] };
    return (await db.query('SELECT * FROM invoices WHERE id = $1 LIMIT 1', [invoice.id])).rows[0];
  }

  /** Génère et conserve la facture PDF. Aucun message ni lien public n'est émis. */
  async issueInvoice(orderId, { dbClient } = {}) {
    const invoice = await this.getOrCreateInvoice(orderId, { dbClient });
    const ready = await this.ensurePdf(invoice, { dbClient });
    log.info({ order_id: orderId, invoice_number: ready.invoice_number }, '[invoice-service] Private PDF available');
    return ready;
  }

  /**
   * Get existing invoice by ID
   */
  async getInvoice(invoiceId) {
    const res = await pool.query(`
      SELECT i.*, o.reference AS order_reference, p.reference AS parcel_reference
      FROM invoices i
      LEFT JOIN orders o ON o.id = i.order_id
      LEFT JOIN parcels p ON p.id = i.parcel_id
      WHERE i.id = $1
    `, [invoiceId]);
    return res.rows[0] || null;
  }

  /**
   * List invoices (for admin)
   */
  async listInvoices({ limit = 50, offset = 0 } = {}) {
    const res = await pool.query(`
      SELECT i.*, o.reference AS order_reference, p.reference AS parcel_reference
      FROM invoices i
      LEFT JOIN orders o ON o.id = i.order_id
      LEFT JOIN parcels p ON p.id = i.parcel_id
      ORDER BY i.created_at DESC
      LIMIT $1 OFFSET $2
    `, [limit, offset]);
    return res.rows;
  }

  /**
   * Generate printable HTML for an invoice
   * @param {Object} invoice - invoice row from DB
   * @param {Object} opts - { mode: 'a5'|'thermal', orderRef, parcelRef }
   */
  generateHTML(invoice, opts = {}) {
    const mode = opts.mode || 'a5';
    const thermalClass = mode === 'thermal' ? ' thermal' : '';
    const items = typeof invoice.items_snapshot === 'string'
      ? JSON.parse(invoice.items_snapshot)
      : invoice.items_snapshot;

    const orderRef = opts.orderRef || invoice.order_reference || invoice._order_reference || '—';
    const parcelRef = opts.parcelRef || invoice.parcel_reference || invoice._parcel_reference || '—';

    const breakdown = typeof invoice.payment_breakdown === 'string'
      ? JSON.parse(invoice.payment_breakdown) : (invoice.payment_breakdown || []);
    const isMobileMoney = invoice.payment_mode === 'mobile_money';
    // Ce qui a réellement payé : le wallet seul n'est pas un paiement en espèces.
    const methods = breakdown.length ? breakdown.map(p => p.method) : [invoice.payment_mode];
    const payIcon = methods.includes('cash_relais')
      ? '&#x1F4B5;'
      : methods.includes('mobile_money') ? '&#x1F4F1;' : '&#x1F4B3;';
    const payLabel = methods.map(method => METHOD_LABELS[method] || 'Paiement en ligne').join(' + ');
    const statusLabel = invoice.payment_status === 'paid'
      ? 'PAYÉ'
      : String(invoice.payment_status || 'INCONNU').toUpperCase();
    const statusClass = invoice.payment_status === 'paid' ? 'badge badge-paid' : 'badge';

    // Payment Boundary — la facture affiche ce qui a été RÉELLEMENT payé.
    // - cash_relais : orders.total_kmf, ou snapshot payment_* dans la monnaie du marché
    // - stripe_eur / paypal_eur : orders.total_eur
    // - mobile_money : snapshot immuable invoices.payment_* alimenté depuis
    //   mobile_money_transactions. Jamais display_total_amount.
    const isEurPayment = invoice.payment_mode === 'stripe_eur' || invoice.payment_mode === 'paypal_eur';
    const hasNativePayment = isMobileMoney
      || (invoice.payment_total_amount != null && Boolean(invoice.payment_currency));
    const paymentMinorUnit = hasNativePayment
      ? Math.max(0, Number(invoice.payment_minor_unit) || 0)
      : isEurPayment ? 2 : 0;
    const totalAmount = hasNativePayment
      ? Number(invoice.payment_total_amount || 0)
      : isEurPayment ? Number(invoice.total_eur || 0) : Number(invoice.total_kmf || 0);
    const paymentCurrency = hasNativePayment
      ? String(invoice.payment_currency || '').toUpperCase()
      : isEurPayment ? 'EUR' : 'KMF';
    const totalCurrencyLabel = currencyLabel(paymentCurrency);
    const totalFormatted = new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: paymentMinorUnit,
      maximumFractionDigits: paymentMinorUnit,
    }).format(totalAmount);

    const date = new Date(invoice.created_at).toLocaleDateString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric'
    });

    const seller = describeSeller(invoice.seller_snapshot);
    const fmt = (n) => Number(n).toLocaleString('fr-FR');
    // Lignes dans la monnaie du marché si TOUTES l'ont ; sinon grand livre KMF, annoncé comme tel.
    const nativeCurrency = items.length && items.every(i => i.currency && i.currency === items[0].currency)
      ? items[0].currency : null;
    const itemCurrency = nativeCurrency || 'KMF';
    const printedItems = items.map(i => (nativeCurrency
      ? { name: i.name, qty: i.qty, unit_price: i.unit_price_native, total: i.total_native }
      : { name: i.name, qty: i.qty, unit_price: i.unit_price, total: i.total }));
    const itemCurrencySuffix = itemCurrency !== 'KMF' || paymentCurrency !== 'KMF' ? ` (${currencyLabel(itemCurrency)})` : '';

    // Paiements détaillés dès qu'il y en a plusieurs ; deux monnaies ne s'additionnent jamais.
    const printedPayments = breakdown.map(p => ({
      label: METHOD_LABELS[p.method] || 'Paiement en ligne',
      amount: new Intl.NumberFormat('fr-FR', { minimumFractionDigits: p.minor_unit, maximumFractionDigits: p.minor_unit }).format(p.amount)
        + ` ${currencyLabel(p.currency)}`,
    }));
    const mixedCurrencies = new Set(breakdown.map(p => p.currency)).size > 1;
    const totalText = mixedCurrencies ? printedPayments.map(p => p.amount).join(' + ') : `${totalFormatted} ${totalCurrencyLabel}`;
    const gross = printedItems.reduce((sum, i) => sum + Number(i.total), 0);
    const discount = breakdown.length && !mixedCurrencies && itemCurrency === paymentCurrency && Number(gross.toFixed(3)) > totalAmount
      ? `${fmt(Number((gross - totalAmount).toFixed(3)))} ${totalCurrencyLabel}` : null;

    // Snapshot machine-readable contenu DANS le HTML canonique. Le PDFKit
    // renderer le consomme sans navigateur/Chromium et reste ainsi déployable
    // sur Railway avec les dépendances actuelles.
    const pdfPayload = Buffer.from(JSON.stringify({
      invoice_number: invoice.invoice_number,
      order_reference: orderRef,
      parcel_reference: parcelRef,
      client_name: invoice.client_name || '',
      relay_name: invoice.relay_name || '',
      payment_mode: invoice.payment_mode || '',
      payment_status: invoice.payment_status || '',
      total_kmf: Number(invoice.total_kmf || 0),
      total_amount: totalAmount,
      total_currency: paymentCurrency,
      total_currency_label: totalCurrencyLabel,
      created_at: invoice.created_at || null,
      seller,
      items: printedItems,
      item_currency_label: currencyLabel(itemCurrency),
      payment_label: payLabel,
      payments: printedPayments,
      total_text: totalText,
      discount_text: discount,
    }), 'utf8').toString('base64');

    const itemRows = printedItems.map(i => `
      <tr>
        <td>${escapeHtml(i.name)}</td>
        <td>${i.qty}</td>
        <td>${fmt(i.unit_price)}</td>
        <td>${fmt(i.total)}</td>
      </tr>
    `).join('');

    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="komerce-invoice-payload" content="${pdfPayload}">
<title>Facture ${invoice.invoice_number}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Courier New',Courier,monospace;font-size:12px;line-height:1.4;color:#000;background:#fff}
.invoice{width:148mm;max-width:100%;margin:0 auto;padding:8mm}
.invoice.thermal{width:72mm;padding:3mm;font-size:10px}
.header{text-align:center;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px}
.brand-logo{display:block;width:140px;max-width:72%;height:auto;margin:0 auto}
.thermal .brand-logo{width:104px}
.tagline{font-size:9px;letter-spacing:1px;margin-top:2px}
.meta{display:flex;justify-content:space-between;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:8px}
.thermal .meta{flex-direction:column;gap:2px}
.meta-label{font-weight:bold;font-size:10px;text-transform:uppercase}
.meta-value{font-size:11px}
.info-block{border:1px solid #000;padding:5px 7px;margin-bottom:8px}
.info-row{display:flex;justify-content:space-between;gap:8px}
.thermal .info-row{flex-direction:column;gap:1px}
.info-label{font-weight:bold;font-size:10px;min-width:70px}
.items-table{width:100%;border-collapse:collapse;margin-bottom:8px}
.items-table th{border-top:2px solid #000;border-bottom:1px solid #000;padding:4px 3px;text-align:left;font-size:10px;text-transform:uppercase}
.items-table th:nth-child(2),.items-table td:nth-child(2){text-align:center;width:40px}
.items-table th:nth-child(3),.items-table td:nth-child(3),.items-table th:nth-child(4),.items-table td:nth-child(4){text-align:right;width:70px}
.thermal .items-table th:nth-child(3),.thermal .items-table td:nth-child(3),.thermal .items-table th:nth-child(4),.thermal .items-table td:nth-child(4){width:55px}
.items-table td{padding:3px;border-bottom:1px dotted #999;font-size:11px}
.items-table tr:last-child td{border-bottom:1px solid #000}
.totals{margin-bottom:8px}
.total-row{display:flex;justify-content:space-between;padding:2px 3px;font-size:11px}
.total-row.grand{border-top:2px solid #000;border-bottom:2px solid #000;font-size:14px;font-weight:bold;padding:5px 3px;margin-top:2px}
.thermal .total-row.grand{font-size:12px}
.payment-block{border:2px solid #000;padding:6px 8px;text-align:center;margin-bottom:8px}
.payment-method{font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:1px}
.payment-status{font-size:10px;margin-top:2px}
.badge{display:inline-block;border:1px solid #000;padding:1px 6px;font-weight:bold;font-size:10px}
.badge-paid{background:#000;color:#fff}
.refs{font-size:9px;border-top:1px dashed #000;padding-top:4px;margin-bottom:8px}
.refs span{margin-right:12px}
.footer{text-align:center;border-top:1px dashed #000;padding-top:6px;font-size:9px}
.footer .thanks{font-size:12px;font-weight:bold;margin-bottom:3px}
@media print{body{margin:0}.invoice{padding:5mm}@page{size:A5 portrait;margin:0}}
</style>
</head>
<body>
<div class="invoice${thermalClass}">
  <div class="header">
    <img class="brand-logo" src="${LOGO_KOMERCE_DATA_URI}" alt="Komerce">
    <div class="tagline">Votre marketplace${seller.market_name ? ` &middot; ${escapeHtml(seller.market_name)}` : ''}</div>
  </div>
  <div class="meta">
    <div><span class="meta-label">Facture N° </span><span class="meta-value">${escapeHtml(invoice.invoice_number)}</span></div>
    <div><span class="meta-label">Date : </span><span class="meta-value">${date}</span></div>
  </div>
  <div class="info-block">
    <div class="info-row">
      <div><span class="info-label">Client :</span> <span>${escapeHtml(invoice.client_name)}</span></div>
      <div><span class="info-label">Tél :</span> <span>${escapeHtml(invoice.client_phone)}</span></div>
    </div>
    <div class="info-row" style="margin-top:3px">
      <div><span class="info-label">Relais :</span> <span>${escapeHtml(invoice.relay_name)}</span></div>
    </div>
  </div>
  <table class="items-table">
    <thead><tr><th>Article</th><th>Qté</th><th>P.U.${itemCurrencySuffix}</th><th>Total${itemCurrencySuffix}</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
  <div class="totals">
    ${discount ? `<div class="total-row"><span>Remise</span><span>− ${discount}</span></div>` : ''}
    ${printedPayments.length > 1 ? printedPayments.map(p => `<div class="total-row"><span>${p.label}</span><span>${p.amount}</span></div>`).join('') : ''}
    <div class="total-row grand"><span>TOTAL PAYÉ</span><span>${totalText}</span></div>
  </div>
  <div class="totals-note" style="font-size:9px;text-align:center;margin-bottom:8px;color:#555">
    <em>Livraison incluse — pas de frais supplémentaires</em>
  </div>
  <div class="payment-block">
    <div class="payment-method">${payIcon} ${payLabel}</div>
    <div class="payment-status">Statut : <span class="${statusClass}">${statusLabel}</span></div>
  </div>
  <div class="refs">
    <span><strong>Commande :</strong> ${escapeHtml(orderRef)}</span>
    <span><strong>Colis :</strong> ${escapeHtml(parcelRef)}</span>
  </div>
  <div class="footer">
    <div class="thanks">Merci pour votre achat ! &#x1F64F;</div>
    <div><strong>Vendeur</strong></div>
    ${[...seller.lines, seller.notice].filter(Boolean).map(line => `<div>${escapeHtml(line)}</div>`).join('\n    ')}
    <div>www.komerce.co</div>
  </div>
</div>
</body>
</html>`;
  }
}

const METHOD_LABELS = {
  cash_relais: 'Paiement Cash',
  mobile_money: 'Paiement Mobile Money',
  wallet: 'Wallet Komerce',
};

function currencyLabel(currency) {
  return currency === 'EUR' ? '€' : currency;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = new InvoiceService();
