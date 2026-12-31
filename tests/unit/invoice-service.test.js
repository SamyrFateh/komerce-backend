'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../../utils/logger', () => ({ child: () => ({ info: jest.fn() }) }));
const mockRenderPdf = jest.fn();
jest.mock('../../services/documents/pdf-renderer', () => ({ renderPdf: (...args) => mockRenderPdf(...args) }));
const invoiceService = require('../../services/invoice-service');

beforeEach(() => {
  jest.clearAllMocks();
  mockRenderPdf.mockResolvedValue({
    buffer: Buffer.from('%PDF-private'), sha256: 'sha256',
    filename: 'KOM-INV-2026-000001.pdf', templateVersion: '2026-08-v1',
  });
});

test('retourne la facture existante de façon idempotente', async () => {
  const existing = { id: 'inv-1', order_id: 'order-1' };
  mockQuery.mockResolvedValueOnce({ rows: [existing] });
  await expect(invoiceService.getOrCreateInvoice('order-1')).resolves.toBe(existing);
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('refuse de facturer une commande non payée', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{
    id: 'order-1', reference: 'CMD-1', payment_status: 'pending',
  }] });
  await expect(invoiceService.getOrCreateInvoice('order-1')).rejects.toThrow('non payée');
});

test('crée un snapshot propriétaire avec totaux de lignes exacts', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'order-1', reference: 'CMD-1', total_kmf: 34000,
      payment_status: 'paid', payment_mode: 'wallet', user_id: 'user-1',
      client_name: 'Ali', client_phone: '+269', relay_name: 'Moroni',
    }] })
    .mockResolvedValueOnce({ rows: [{ quantity: 2, price_kmf: 17000, product_name: 'Article' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ seq: 1 }] })
    .mockResolvedValueOnce({ rows: [{ id: 'inv-1', invoice_number: 'KOM-INV-2026-000001' }] });
  await invoiceService.getOrCreateInvoice('order-1');
  const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO invoices/i.test(sql));
  expect(JSON.parse(insert[1][6])[0].total).toBe(34000);
  expect(insert[1][12]).toBe('user-1');
  expect(insert[0]).toContain('ON CONFLICT (order_id)');
});

test('issueInvoice produit un PDF privé sans notification ni URL publique', async () => {
  const snapshot = { id: 'inv-1', invoice_number: 'KOM-INV-2026-000001', items_snapshot: [], total_kmf: 1000 };
  const ready = { ...snapshot, pdf_content: Buffer.from('%PDF-private'), pdf_sha256: 'sha256' };
  mockQuery.mockResolvedValueOnce({ rows: [snapshot] }).mockResolvedValueOnce({ rows: [ready] });
  await expect(invoiceService.issueInvoice('order-1')).resolves.toEqual(expect.objectContaining({ pdf_sha256: 'sha256' }));
  expect(mockRenderPdf).toHaveBeenCalledWith(expect.objectContaining({
    documentType: 'invoice', document: snapshot, html: expect.stringContaining('class="brand-logo"'),
  }));
  expect(JSON.stringify(mockQuery.mock.calls)).not.toContain('public_token');
});

test('ensurePdf conserve un PDF existant sans le régénérer', async () => {
  const existing = { id: 'inv-1', pdf_content: Buffer.from('%PDF-existing') };
  await expect(invoiceService.ensurePdf(existing)).resolves.toBe(existing);
  expect(mockRenderPdf).not.toHaveBeenCalled();
  expect(mockQuery).not.toHaveBeenCalled();
});

test('le rendu HTML historique échappe les noms de produit', () => {
  const html = invoiceService.generateHTML({
    invoice_number: 'INV-1', client_name: 'Ali', relay_name: 'Moroni',
    items_snapshot: [{ name: '<script>alert(1)</script>', qty: 1, unit_price: 1000, total: 1000 }],
    subtotal_kmf: 1000, total_kmf: 1000, payment_mode: 'wallet', payment_status: 'paid', created_at: '2026-08-14',
  });
  expect(html).not.toContain('<script>');
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('class="brand-logo"');
  expect(html).toContain('data:image/png;base64,');
  expect(html).toContain('name="komerce-invoice-payload"');
});

describe('vendeur et devise par marché', () => {
  async function insertedFor(order) {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'o', reference: 'CMD-9', total_kmf: 14990, payment_status: 'paid', ...order }] })
      .mockResolvedValueOnce({ rows: [{ quantity: 1, price_kmf: 14990, product_name: 'Tissu wax' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ seq: 9 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'inv-9' }] });
    await invoiceService.getOrCreateInvoice('o');
    const values = mockQuery.mock.calls.find(([sql]) => /INSERT INTO invoices/i.test(sql))[1];
    return { amount: values[14], currency: values[15], minor: values[16], seller: JSON.parse(values[17]) };
  }
  const base = { invoice_number: 'INV-9', client_name: 'Ali', relay_name: 'Relais', total_kmf: 14990, payment_mode: 'cash_relais',
    payment_status: 'paid', created_at: '2026-12-31', items_snapshot: [{ name: 'Tissu wax', qty: 1, unit_price: 14990, total: 14990 }] };

  test('espèces au Cameroun : montant réellement remis en XAF et vendeur du pays figés', async () => {
    await expect(insertedFor({ payment_mode: 'cash_relais', display_total_amount: '19987', display_currency: 'XAF', market_minor_unit: 0,
      market_name: 'Cameroun', legal_seller: { name: 'Komerce Cameroun' } })).resolves.toEqual({
      amount: 19987, currency: 'XAF', minor: 0, seller: { name: 'Komerce Cameroun', market_name: 'Cameroun' } });
  });

  test('espèces aux Comores : KMF inchangé ; carte : jamais le montant présenté', async () => {
    expect((await insertedFor({ payment_mode: 'cash_relais', display_total_amount: '14990', display_currency: 'KMF' })).currency).toBeNull();
    mockQuery.mockReset();
    expect((await insertedFor({ payment_mode: 'stripe_eur', display_total_amount: '19987', display_currency: 'XAF' })).currency).toBeNull();
  });

  test('la facture nomme le vendeur du pays et dit ce qui manque, sans Comores par défaut', () => {
    const html = invoiceService.generateHTML({ ...base, payment_total_amount: '19987', payment_currency: 'XAF', payment_minor_unit: 0,
      seller_snapshot: { name: 'Komerce Cameroun', market_name: 'Cameroun' } });
    expect(html).toContain('Komerce Cameroun');
    expect(html).toContain('19\u202f987 XAF');
    expect(html).toContain('Mentions légales à compléter : immatriculation, numéro fiscal, adresse');
    expect(html).not.toMatch(/Comores|Moroni|komerce\.km/);
  });

  test('identité complète : aucune réserve ; facture ancienne : vendeur non inventé', () => {
    const full = { name: 'Komerce Congo', legal_form: 'SARL', registration_number: 'R1', tax_number: 'N1', address: 'Brazzaville' };
    const html = invoiceService.generateHTML({ ...base, seller_snapshot: JSON.stringify(full) });
    expect(html).toContain('Komerce Congo — SARL');
    expect(html).not.toContain('à compléter');
    expect(invoiceService.generateHTML(base)).toContain('Vendeur à préciser');
  });
});

test('ne facture pas une commande interne de remplacement SAV', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{
    id: 'order-1', reference: 'CMD-1', payment_status: 'paid', payment_mode: 'sav_replacement',
  }] });
  await expect(invoiceService.getOrCreateInvoice('order-1')).rejects.toThrow('sans facturation');
  expect(mockQuery).toHaveBeenCalledTimes(2);
});
