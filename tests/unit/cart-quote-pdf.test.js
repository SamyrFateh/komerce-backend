/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const path = require('path');
const { renderCartQuotePdf, variantLabel } = require('../../services/documents/cart-quote-pdf');

const canonicalPreview = {
  market_code: 'KM',
  items_total_kmf: 7990,
  transport_price_kmf: 0,
  discount_kmf: 0,
  total_kmf: 7990,
  items: [{
    product_id: 'product-1',
    product_name: 'Tissu de fête',
    quantity: 1,
    unit_price_kmf: 7990,
    line_total_kmf: 7990,
    variant_combo: { cj_color: 'Rouge', cj_size: 'S' },
  }],
};

describe('devis boutique public non transactionnel', () => {
  test('PDF A4 depuis la vérité serveur et variantes humaines', async () => {
    const pdf = await renderCartQuotePdf(canonicalPreview, new Date('2026-11-12T10:00:00Z'));
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    expect(pdf.toString('latin1')).toMatch(/\/Subtype\s*\/Image/); // logo PNG officiel embarqué, comme la facture
    expect(variantLabel({ cj_color: 'Rouge', cj_size: 'S' })).toBe('Couleur : Rouge / Taille : S');
  });
  test('Cameroun : PDF dans la monnaie du marché, au prix exact du serveur ; Comores inchangé', async () => {
    const PDFDocument = require('pdfkit');
    const text = jest.spyOn(PDFDocument.prototype, 'text');
    const printed = async preview => { text.mockClear(); await renderCartQuotePdf(preview); return text.mock.calls.map(([v]) => String(v)).join('|'); };
    const xaf = { ...canonicalPreview, market_code: 'CM', market_currency: 'XAF', total_market_amount: 19987,
      items: [{ ...canonicalPreview.items[0], unit_price_market: 19987, line_total_market: 19987 }] };
    const cm = await printed(xaf);
    expect(cm.match(/19\u00a0987 XAF/g)).toHaveLength(3);
    expect(cm).not.toContain('KMF');
    expect(await printed(canonicalPreview)).toContain('7\u00a0990 KMF');
    text.mockRestore();
    expect(() => renderCartQuotePdf({ ...xaf, total_market_amount: 20000 })).toThrow('monnaie du marché');
  });
  test('refuse les incohérences et tout transport maritime facturé', () => {
    expect(() => renderCartQuotePdf({ ...canonicalPreview, items: [] })).toThrow('Lignes');
    expect(() => renderCartQuotePdf({ ...canonicalPreview, transport_price_kmf: 26 })).toThrow(/incohérent/);
    expect(() => renderCartQuotePdf({ ...canonicalPreview, total_kmf: null })).toThrow();
  });
  test('les API de devis autonomes sont publiques et ne créent jamais une commande', () => {
    const route = fs.readFileSync(path.join(__dirname, '../../routes/orders/create.js'), 'utf8');
    const service = fs.readFileSync(path.join(__dirname, '../../services/public-cart-quote-service.js'), 'utf8');
    expect(route).toMatch(/router\.post\('\/quote-pdf', async/);
    expect(route).toContain('quotePublicCart(req.body)');
    expect(route).toContain("includes('application/json')");
    expect(route).toContain('renderCartQuotePdf(quote)');
    expect(service).toContain("await client.query('ROLLBACK')");
    expect(service).not.toContain("await client.query('COMMIT')");
  });
});
