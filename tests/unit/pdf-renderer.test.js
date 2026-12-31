'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const crypto = require('crypto');
const invoiceService = require('../../services/invoice-service');
const { renderPdf, safeFilename, invoiceFromHtml, logoFromHtml } = require('../../services/documents/pdf-renderer');

test('génère un vrai PDF de facture et son empreinte SHA-256', async () => {
  const result = await renderPdf({ documentType: 'invoice', document: {
    invoice_number: 'KOM-INV-2026-000001', order_reference: 'CMD-001',
    client_name: 'Ali', relay_name: 'Moroni', payment_mode: 'wallet', total_kmf: 12000,
    created_at: '2026-08-14T10:00:00.000Z',
    items_snapshot: [{ name: 'Article', qty: 2, total: 12000 }],
  } });
  expect(result.buffer.subarray(0, 4).toString()).toBe('%PDF');
  expect(result.buffer.length).toBeGreaterThan(500);
  expect(result.sha256).toBe(crypto.createHash('sha256').update(result.buffer).digest('hex'));
  expect(result.filename).toBe('KOM-INV-2026-000001.pdf');
});

test('normalise un nom de fichier sans séparateur dangereux', () => {
  expect(safeFilename('../../Reçu été 01')).not.toContain('/');
  expect(safeFilename('../../Reçu été 01')).toContain('Recu-ete-01');
});

test('génère la facture PDF depuis le HTML canonique et son vrai logo', async () => {
  const invoice = {
    invoice_number: 'KOM-INV-2026-000002', order_reference: 'K7A78R6',
    client_name: 'Ali', client_phone: '+269', relay_name: 'Moroni',
    payment_mode: 'wallet', payment_status: 'paid', total_kmf: 1754000,
    created_at: '2026-08-14T10:00:00.000Z',
    items_snapshot: [{ name: 'Article', qty: 1, unit_price: 1754000, total: 1754000 }],
  };
  const html = invoiceService.generateHTML(invoice);
  expect(invoiceFromHtml(html)).toMatchObject({ order_reference: 'K7A78R6', total_kmf: 1754000 });
  expect(logoFromHtml(html).length).toBeGreaterThan(1000);
  const result = await renderPdf({ documentType: 'invoice', document: invoice, html });
  expect(result.buffer.subarray(0, 4).toString()).toBe('%PDF');
  expect(result.templateVersion).toBe('2026-12-html-seller-v3');
});

// ── P4 (freeze 22-08-2026) — Payment Boundary : la facture affiche ce qui
// a été réellement payé, jamais 'KMF' codé en dur. Ne touche ni P1 ni P3.
describe('P4 — devise de la facture selon payment_mode réel', () => {
  const baseInvoice = {
    invoice_number: 'KOM-INV-2026-000003', order_reference: 'ORD-P4',
    client_name: 'Client Test', relay_name: 'Relais Test', payment_status: 'paid',
    total_kmf: 15000, total_eur: 30.49,
    created_at: '2026-08-22T10:00:00.000Z',
    items_snapshot: JSON.stringify([{ name: 'Article', qty: 1, unit_price: 15000, total: 15000 }]),
  };

  test('cash_relais : total affiché en KMF, jamais EUR', () => {
    const html = invoiceService.generateHTML({ ...baseInvoice, payment_mode: 'cash_relais' });
    expect(html).toContain('15\u202f000 KMF');
    expect(html).not.toContain('30,49 €');
  });

  test('stripe_eur : total affiché en EUR (total_eur), jamais total_kmf littéral', () => {
    const html = invoiceService.generateHTML({ ...baseInvoice, payment_mode: 'stripe_eur' });
    expect(html).toContain('30,49 €');
  });

  test('paypal_eur : même comportement que stripe_eur', () => {
    const html = invoiceService.generateHTML({ ...baseInvoice, payment_mode: 'paypal_eur' });
    expect(html).toContain('30,49 €');
  });

  test('wallet (autre mode non-EUR) : repli KMF, cohérent (wallet toujours KMF)', () => {
    const html = invoiceService.generateHTML({ ...baseInvoice, payment_mode: 'wallet' });
    expect(html).toContain('15\u202f000 KMF');
  });

  test('le payload machine-readable embarqué porte total_amount/total_currency_label', () => {
    const html = invoiceService.generateHTML({ ...baseInvoice, payment_mode: 'stripe_eur' });
    const extracted = invoiceFromHtml(html);
    expect(extracted.total_amount).toBe(30.49);
    expect(extracted.total_currency_label).toBe('€');
    expect(extracted.total_kmf).toBe(15000); // toujours présent, jamais retiré
  });

  test('renderPdf() : document avec total_amount/total_currency_label (facture post-P4) — PDF valide', async () => {
    const result = await renderPdf({
      documentType: 'invoice',
      document: {
        invoice_number: 'X', total_kmf: 15000, total_amount: 30.49, total_currency_label: '€',
        payment_mode: 'stripe_eur', created_at: '2026-08-22T10:00:00.000Z', items_snapshot: '[]',
      },
    });
    expect(result.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });

  test('renderPdf() : document SANS total_amount/total_currency_label (facture pré-P4, legacy) — repli formatAmount(total_kmf), PDF valide, jamais une exception', async () => {
    const result = await renderPdf({
      documentType: 'invoice',
      document: {
        invoice_number: 'Y', total_kmf: 15000, // pas de total_amount/total_currency_label
        payment_mode: 'cash_relais', created_at: '2026-08-22T10:00:00.000Z', items_snapshot: '[]',
      },
    });
    expect(result.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });
});

test('la facture PDF liste les articles du HTML canonique, montants lisibles et paiement en clair', async () => {
  const PDFDocument = require('pdfkit');
  const text = jest.spyOn(PDFDocument.prototype, 'text');
  const invoice = { invoice_number: 'INV-9', client_name: 'Ali', relay_name: 'Yaoundé', payment_mode: 'cash_relais', payment_status: 'paid',
    total_kmf: 14990, payment_total_amount: 19987, payment_currency: 'XAF', payment_minor_unit: 0, created_at: '2026-12-31',
    seller_snapshot: { name: 'Komerce Cameroun', market_name: 'Cameroun' },
    items_snapshot: [{ name: 'Tissu wax', qty: 1, unit_price: 14990, total: 14990 }] };
  await renderPdf({ documentType: 'invoice', document: invoice, html: invoiceService.generateHTML(invoice) });
  const printed = text.mock.calls.map(([value]) => String(value)).join('\n');
  text.mockRestore();
  expect(printed).toContain('1 × Tissu wax');
  expect(printed).toContain('Komerce Cameroun');
  expect(printed).toContain('19\u00a0987 XAF');
  expect(printed).toContain('Espèces au relais');
  expect(printed).not.toMatch(/\u202f|cash_relais/);
});

test('rend le bon de commande interne avec des lignes tarifées et des lignes sans prix', async () => {
  const result = await renderPdf({
    documentType: 'purchase_commitment',
    document: {
      reference: 'PO-01394ccc',
      issued_at: '2026-11-12T18:00:00.000Z',
      supplier_name: 'Fournisseur Hub',
      amount: 30,
      currency: 'AED',
      lines: [
        { quantity: 2, product_name: 'Coque', supplier_sku: 'COQ-01', supplier_unit_price: '10.0000', supplier_currency: 'AED' },
        { quantity: 1, supplier_sku: 'MANUEL-01' },
      ],
    },
  });
  expect(result.buffer.subarray(0, 5).toString()).toBe('%PDF-');
  expect(result.filename).toBe('PO-01394ccc.pdf');
});
