/**
 * @komerce-arch
 * @role          storefront-public-pages
 * @domain        catalog
 * @layer         bootstrap
 * @criticality   medium
 * @inputs        public product address, active markets
 * @outputs       product page with share preview, robots.txt, sitemap.xml, not-found page
 * @depends       services/public-market-storefront.js, services/catalog-public-view.js, services/market-local-price-resolution-service.js
 * @used-by       server.js, bootstrap/html-routes.js
 * @db-read       products, markets
 * @db-write      none
 * @db-txn        none
 * @doctrine      une page produit ne montre que ce que le catalogue public montre déjà
 * @impact-areas  catalog, sharing, search-engines
 * @version       2026-12
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { readStorefront } = require('./storefront-bundle');

const PRODUCT_PATH = /^\/([A-Za-z]{2})\/produit\/([A-Za-z0-9-]{3,60})\/?$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SITEMAP_LIMIT = 5000;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const siteOrigin = (env = process.env) => String(env.PUBLIC_SITE_URL || 'https://komerce.co').trim().replace(/\/+$/, '');
const productPath = (market, ref) => `/${market}/produit/${encodeURIComponent(ref)}`;

function absoluteImage(url, origin) {
  if (typeof url !== 'string' || !url) return `${origin}/images/komerce-partage.jpg`;
  if (/^https:\/\//.test(url)) return url;
  return url.startsWith('/') && !url.startsWith('//') ? origin + url : `${origin}/images/komerce-partage.jpg`;
}

function priceOf(product, market) {
  const amount = Number(product.market_price_effective_amount ?? product.market_price_amount);
  const currency = product.market_price_currency;
  return Number.isFinite(amount) && amount > 0 && currency === market.currency ? { amount, currency } : null;
}

/** Remplit l'en-tête de la boutique pour un produit : aperçu de partage et données lues par les moteurs. */
function injectProductMeta(html, { product, market, origin }) {
  const url = origin + productPath(market.code, product.product_ref);
  const price = priceOf(product, market);
  const label = price ? `${new Intl.NumberFormat('fr-FR').format(price.amount).replace(/[\u202f\u00a0]/g, ' ')} ${price.currency}` : null;
  const title = `${product.name}${label ? ' · ' + label : ''}`;
  const description = String(product.description || `Commandez en ligne, retirez près de chez vous. Komerce ${market.name}.`).replace(/\s+/g, ' ').slice(0, 200);
  const image = absoluteImage(product.image_url, origin);
  const data = {
    '@context': 'https://schema.org', '@type': 'Product', name: product.name, sku: product.product_ref, image: [image], description, url,
    ...(price ? { offers: { '@type': 'Offer', url, price: String(price.amount), priceCurrency: price.currency,
      availability: product.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock' } } : {}),
  };
  // `<` échappé : un nom de produit ne peut pas refermer la balise.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const set = (source, pattern, replacement) => source.replace(pattern, () => replacement);
  let out = set(html, /<title[^>]*>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)} — Komerce</title>`);
  out = set(out, /<meta name="description"[^>]*>/, `<meta name="description" content="${escapeHtml(description)}">`);
  out = set(out, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escapeHtml(title)}">`);
  out = set(out, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escapeHtml(description)}">`);
  out = set(out, /<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${escapeHtml(image)}">`);
  out = set(out, /<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${escapeHtml(url)}">\n<link rel="canonical" href="${escapeHtml(url)}">\n<script type="application/ld+json">${json}</script>`);
  return set(out, /<meta property="og:type"[^>]*>/, '<meta property="og:type" content="product">');
}

function createStorefrontPages({ publicDir, executor, listPublicMarkets, log }) {
  const { publicCatalogVisibilitySql, publicProductColumns } = require('../services/catalog-public-view');
  const { applyActiveMarketPricesToCatalogRows } = require('../services/market-local-price-resolution-service');

  function notFound(res) {
    res.status(404).set('Cache-Control', 'no-store');
    return res.sendFile(path.join(publicDir, 'introuvable.html'));
  }

  async function readProducts(market, { ref = null, limit = 1 } = {}) {
    const params = [market.code];
    const where = [publicCatalogVisibilitySql('p', { marketCodeParamIndex: 1 })];
    if (ref) { params.push(ref); where.push(UUID.test(ref) ? 'p.id = $2::uuid' : 'upper(p.product_ref) = upper($2)'); }
    params.push(limit);
    const { rows } = await executor.query(
      `SELECT ${publicProductColumns('p')} FROM products p WHERE ${where.join(' AND ')} ORDER BY p.sort_order ASC, p.created_at DESC LIMIT $${params.length}`, params);
    const priced = await applyActiveMarketPricesToCatalogRows(executor, { marketCode: market.code, products: rows });
    return priced.filter(product => product.purchasable !== false && product.product_ref);
  }

  async function product(req, res) {
    const [, rawCode, ref] = PRODUCT_PATH.exec(req.path) || [];
    try {
      const market = (await listPublicMarkets(executor)).find(m => m.code === String(rawCode).toUpperCase());
      if (!market) return notFound(res);
      const [found] = await readProducts(market, { ref });
      if (!found) return notFound(res);
      const canonical = productPath(market.code, found.product_ref);
      if (req.path !== canonical) return res.redirect(301, canonical);
      res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.send(injectProductMeta(await readStorefront(path.join(publicDir, 'boutique')), { product: found, market, origin: siteOrigin() }));
    } catch (error) {
      log.error({ err: error.message }, 'Page produit indisponible');
      return res.status(503).send('Boutique temporairement indisponible');
    }
  }

  /** Liens déjà envoyés (`/?p=<identifiant produit>`) : le même paramètre sert aux listes partagées, dont le jeton n'est pas un produit. */
  async function legacyShareLink(req, res, next) {
    const ref = req.query.p;
    if (typeof ref !== 'string' || !UUID.test(ref) || req.query.tab) return next();
    try {
      const wanted = String(req.query.market || 'KM').toUpperCase();
      const markets = await listPublicMarkets(executor);
      for (const market of [...markets].sort((a, b) => (b.code === wanted) - (a.code === wanted))) {
        const [found] = await readProducts(market, { ref });
        if (found) return res.redirect(302, productPath(market.code, found.product_ref));
      }
    } catch (error) {
      log.warn({ err: error.message }, 'Ancien lien produit non résolu');
    }
    return next();
  }

  function robots(_req, res) {
    // Le staging porte des produits de recette : les moteurs n'ont rien à y indexer, les aperçus de partage restent possibles.
    const open = process.env.KOMERCE_ENV === 'production';
    const preview = ['facebookexternalhit', 'WhatsApp', 'Twitterbot', 'TelegramBot'].map(agent => `User-agent: ${agent}\nAllow: /`).join('\n\n');
    const rules = open
      ? `User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /hub\nDisallow: /relais\nDisallow: /scan\nDisallow: /dashboards/\nAllow: /\n\nSitemap: ${siteOrigin()}/sitemap.xml`
      : 'User-agent: *\nDisallow: /';
    return res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(`${preview}\n\n${rules}\n`);
  }

  async function sitemap(_req, res) {
    try {
      const origin = siteOrigin(), urls = [];
      for (const market of await listPublicMarkets(executor)) {
        urls.push(`${origin}/${market.code}`);
        for (const item of await readProducts(market, { limit: SITEMAP_LIMIT })) urls.push(origin + productPath(market.code, item.product_ref));
      }
      return res.type('application/xml').set('Cache-Control', 'public, max-age=3600')
        .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(url => `<url><loc>${escapeHtml(url)}</loc></url>`).join('\n')}\n</urlset>\n`);
    } catch (error) {
      log.error({ err: error.message }, 'Plan du site indisponible');
      return res.status(503).type('text/plain').send('Plan du site indisponible');
    }
  }

  return { product, legacyShareLink, robots, sitemap, notFound };
}

/** Avant `express.static` : sinon `/boutique/?p=…` part en fichier statique sans être lu. */
function mountStorefrontPages(app, rootDir, executor) {
  const pages = createStorefrontPages({
    publicDir: path.join(rootDir, 'public'), executor,
    listPublicMarkets: require('../services/public-market-storefront').listPublicMarkets,
    log: require('../utils/logger').child({ module: 'storefront-pages' }),
  });
  app.get('/robots.txt', pages.robots);
  app.get('/sitemap.xml', pages.sitemap);
  app.get(['/', '/boutique', '/boutique/'], pages.legacyShareLink);
  app.get(PRODUCT_PATH, pages.product);
}

/** Pays fermé ou service coupé : une page Komerce, jamais une phrase nue sur fond blanc. */
function sendStorefrontNotice(res, status, title, text) {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'introuvable.html'), 'utf8')
    .replace(/<title>[^<]*/, `<title>${title} — Komerce`).replace(/<h1>[^<]*/, `<h1>${title}`).replace(/<p>[^<]*/, `<p>${text}`);
  return res.status(status).set('Cache-Control', 'no-store').type('html').send(page);
}
const marketUnavailable = res => sendStorefrontNotice(res, 404, 'Marché indisponible', 'Komerce n’est pas ouvert dans ce pays pour le moment.');
const storefrontDown = res => sendStorefrontNotice(res, 503, 'Boutique temporairement indisponible', 'Réessayez dans quelques minutes.');

module.exports = { marketUnavailable, storefrontDown, mountStorefrontPages, PRODUCT_PATH, createStorefrontPages, injectProductMeta, siteOrigin };
