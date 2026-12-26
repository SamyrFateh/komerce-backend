/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const path = require('path');
const express = require('express');
const request = require('supertest');

const mockMarkets = jest.fn();
const mockPrices = jest.fn();
jest.mock('../../services/public-market-storefront', () => ({ listPublicMarkets: mockMarkets }));
jest.mock('../../services/market-local-price-resolution-service', () => ({ applyActiveMarketPricesToCatalogRows: mockPrices }));
jest.mock('../../utils/logger', () => ({ child: () => ({ error: jest.fn(), warn: jest.fn() }) }));

const { mountStorefrontPages, injectProductMeta, siteOrigin } = require('../../bootstrap/storefront-pages');

const ROOT = path.join(__dirname, '../..');
const ID = 'f2927910-373a-4621-8a73-4429871ebbe0';
const KM = { code: 'KM', name: 'Comores', currency: 'KMF' };
const CM = { code: 'CM', name: 'Cameroun', currency: 'XAF' };
const gourde = { id: ID, product_ref: 'KPR-1', name: 'Gourde', description: 'Acier', image_url: 'https://img.test/g.png', market_price_amount: '15000', market_price_currency: 'XAF', stock: 3 };

describe('pages publiques de la boutique', () => {
  let app, query;
  beforeEach(() => {
    query = jest.fn().mockResolvedValue({ rows: [gourde] });
    mockMarkets.mockReset().mockResolvedValue([KM, CM]);
    mockPrices.mockReset().mockImplementation(async (_db, { products }) => products);
    app = express();
    mountStorefrontPages(app, ROOT, { query });
    app.use((_req, res) => res.status(299).send('suite'));
  });
  afterEach(() => { delete process.env.KOMERCE_ENV; });

  test('la fiche porte son nom, son prix local et son adresse canonique', async () => {
    const res = await request(app).get('/CM/produit/KPR-1');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>Gourde · 15 000 XAF — Komerce</title>');
    expect(res.text).toContain('<link rel="canonical" href="https://komerce.co/CM/produit/KPR-1">');
    expect(res.text).toContain('"availability":"https://schema.org/InStock"');
    expect(query.mock.calls[0][1]).toEqual(['CM', 'KPR-1', 1]);
  });

  test('autre écriture de l’adresse → adresse canonique', async () => {
    const res = await request(app).get('/cm/produit/kpr-1');
    expect([res.status, res.headers.location]).toEqual([301, '/CM/produit/KPR-1']);
  });

  test('pays fermé, produit absent ou non achetable → 404 ; panne → 503', async () => {
    expect((await request(app).get('/FR/produit/KPR-1')).status).toBe(404);
    mockPrices.mockResolvedValueOnce([{ ...gourde, purchasable: false }]);
    expect((await request(app).get('/CM/produit/KPR-1')).status).toBe(404);
    query.mockResolvedValueOnce({ rows: [] });
    expect((await request(app).get('/CM/produit/KPR-2')).status).toBe(404);
    query.mockRejectedValueOnce(new Error('base'));
    expect((await request(app).get('/CM/produit/KPR-1')).status).toBe(503);
  });

  test('les liens déjà envoyés mènent à la fiche, dans le pays demandé d’abord', async () => {
    let res = await request(app).get(`/?p=${ID}&market=cm`);
    expect([res.status, res.headers.location]).toEqual([302, '/CM/produit/KPR-1']);
    expect(query.mock.calls[0][0]).toContain('$2::uuid');
    query.mockResolvedValueOnce({ rows: [] });
    res = await request(app).get(`/boutique/?p=${ID}`);
    expect(res.headers.location).toBe('/CM/produit/KPR-1');
  });

  test('jeton de liste partagée, produit inconnu ou panne → la boutique continue', async () => {
    expect((await request(app).get('/?p=jeton-liste')).status).toBe(299);
    expect((await request(app).get(`/?p=${ID}&tab=group`)).status).toBe(299);
    query.mockResolvedValue({ rows: [] });
    expect((await request(app).get(`/?p=${ID}`)).status).toBe(299);
    mockMarkets.mockRejectedValueOnce(new Error('base'));
    expect((await request(app).get(`/?p=${ID}`)).status).toBe(299);
  });

  test('robots.txt : fermé aux moteurs hors production, aperçus de partage ouverts', async () => {
    let res = await request(app).get('/robots.txt');
    expect(res.text).toContain('User-agent: WhatsApp\nAllow: /');
    expect(res.text).toContain('User-agent: *\nDisallow: /\n');
    process.env.KOMERCE_ENV = 'production';
    res = await request(app).get('/robots.txt');
    expect(res.text).toContain('Disallow: /admin');
    expect(res.text).toContain('Sitemap: https://komerce.co/sitemap.xml');
  });

  test('sitemap.xml : boutiques et produits ; 503 en panne', async () => {
    const res = await request(app).get('/sitemap.xml');
    expect(res.text).toContain('<loc>https://komerce.co/KM</loc>');
    expect(res.text).toContain('<loc>https://komerce.co/CM/produit/KPR-1</loc>');
    mockMarkets.mockRejectedValueOnce(new Error('base'));
    expect((await request(app).get('/sitemap.xml')).status).toBe(503);
  });
});

describe('injectProductMeta', () => {
  const html = '<title>x</title><meta name="description" content=""><meta property="og:image" content=""><meta property="og:url" content="">';
  const run = product => injectProductMeta(html, { product: { ...gourde, ...product }, market: CM, origin: 'https://k.test' });

  test('un nom ou une image hostile reste du texte', () => {
    const out = run({ name: '</script><b>$&"', image_url: '//evil.test/x.png' });
    expect(out).not.toContain('</script><b>');
    expect(out).toContain('&lt;/script&gt;&lt;b&gt;$&amp;&quot;');
    expect(out).toContain('https://k.test/images/komerce-partage.jpg');
  });

  test('prix d’une autre devise jamais affiché ; description et image par défaut', () => {
    const out = run({ market_price_currency: 'KMF', description: null, image_url: null, name: null });
    expect(out).not.toContain('15 000');
    expect(out).not.toContain('offers');
    expect(out).toContain('Komerce Cameroun');
    expect(run({ image_url: '/images/a.png', stock: 0 })).toContain('https://k.test/images/a.png');
    expect(run({ stock: 0 })).toContain('OutOfStock');
    expect(run({ market_price_effective_amount: 9000 })).toContain('9 000 XAF');
  });

  test('origine du site configurable', () => {
    expect(siteOrigin({ PUBLIC_SITE_URL: 'https://a.test/ ' })).toBe('https://a.test');
    expect(siteOrigin({})).toBe('https://komerce.co');
  });
});
