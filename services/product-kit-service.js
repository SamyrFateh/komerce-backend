/**
 * @komerce-arch
 * @role          product-kit-service
 * @domain        catalog
 * @layer         service
 * @criticality   medium
 * @inputs        compte habilité à créer, produits déjà au catalogue, quantités, marchés de vente
 * @outputs       kits composés, mis en vente par marché ; projection publique par marché
 * @depends       db.js, services/catalog-public-view.js, services/market-local-price-resolution-service.js, services/market-supplier-service.js
 * @used-by       routes/product-kits.js
 * @db-read       markets, users, products, product_kits, product_kit_items, product_kit_markets, orders, order_items
 * @db-write      product_kits, product_kit_items, product_kit_markets
 * @db-txn        une transaction par geste
 * @doctrine      kit_is_a_list_not_a_stock_product, item_price_is_the_only_price, server_market_visibility
 * @impact-areas  catalog, market-delegation, boutique
 * @version       2027-01
 */
'use strict';

const { randomBytes } = require('crypto');
const db = require('../db');
const suppliers = require('./market-supplier-service');
const { publicCatalogVisibilitySql, publicProductColumns } = require('./catalog-public-view');
const { applyActiveMarketPricesToCatalogRows } = require('./market-local-price-resolution-service');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ITEMS_MAX = 30, TOGETHER_MIN_ORDERS = 2;
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const notFound = () => fail(404, 'Kit introuvable.', 'kit_not_found');

/** Marchés où ce compte peut déjà créer et vendre. La Direction est reconnue par son rôle relu en base. */
async function accessOf(user, client = db) {
  const { rows: [account] } = await client.query('SELECT role FROM users WHERE id = $1', [user.id]);
  const { rows: markets } = await client.query('SELECT id, code, name, currency FROM markets WHERE is_active = TRUE ORDER BY code');
  const own = [];
  for (const market of markets) {
    try { await suppliers.authorize(client, { actorUserId: user.id, actorRole: user.role, marketCode: market.code }); own.push(market); }
    catch (error) { if (!error?.status) throw error; }
  }
  if (!own.length) throw fail(403, 'Votre compte ne peut pas créer de kit.', 'kit_forbidden');
  return { central: account?.role === 'admin', own };
}
// La Direction voit tous les kits ; un responsable, ceux de son marché.
const VISIBLE = '($1::boolean OR k.owner_market_id = ANY($2::uuid[]))';
const scope = access => [access.central, access.own.map(m => m.id)];

/** Produits réellement achetables dans un marché, au prix local. Même règle que la boutique. */
async function sellable(client, marketCode, { ids = null, q = null, limit = 20 }) {
  const params = [marketCode, ids, q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null, limit];
  const { rows } = await client.query(
    `SELECT ${publicProductColumns('p')} FROM products p
      WHERE ${publicCatalogVisibilitySql('p', { marketCodeParamIndex: 1 })}
        AND ($2::uuid[] IS NULL OR p.id = ANY($2::uuid[]))
        AND ($3::text IS NULL OR p.name ILIKE $3 OR p.product_ref ILIKE $3)
      ORDER BY p.sort_order ASC, p.created_at DESC, p.id ASC LIMIT $4`, params);
  return (await applyActiveMarketPricesToCatalogRows(client, { marketCode, products: rows })).filter(p => p.purchasable !== false);
}

/** Un produit, avec son prix dans chaque marché où il s'achète. */
async function acrossMarkets(client, markets, query) {
  const found = new Map();
  for (const market of markets) for (const p of await sellable(client, market.code, query)) {
    const row = found.get(p.id) || { product_id: p.id, product_ref: p.product_ref, name: p.name, image_url: p.image_url, prices: {} };
    row.prices[market.code] = { amount: Number(p.market_price_effective_amount), currency: p.market_price_currency };
    found.set(p.id, row);
  }
  return found;
}

const marketsOf = access => access.own.map(m => ({ code: m.code, name: m.name, currency: m.currency }));

async function list(user) {
  const access = await accessOf(user);
  const { rows } = await db.query(
    `SELECT k.id, k.kit_ref, k.name, k.updated_at, u.full_name AS author, k.created_by = $3 AS mine,
            (SELECT COUNT(*)::int FROM product_kit_items i WHERE i.kit_id = k.id) AS items,
            (SELECT p.image_url FROM product_kit_items i JOIN products p ON p.id = i.product_id WHERE i.kit_id = k.id ORDER BY i.position LIMIT 1) AS image_url,
            COALESCE((SELECT array_agg(m.code::text ORDER BY m.code) FROM product_kit_markets s JOIN markets m ON m.id = s.market_id WHERE s.kit_id = k.id), '{}') AS markets
       FROM product_kits k JOIN users u ON u.id = k.created_by WHERE ${VISIBLE} ORDER BY k.updated_at DESC LIMIT 200`, [...scope(access), user.id]);
  return { kits: rows, markets: marketsOf(access) };
}

async function load(client, access, id, lock = false) {
  if (!UUID.test(String(id))) throw notFound();
  const { rows: [row] } = await client.query(`SELECT k.* FROM product_kits k WHERE ${VISIBLE} AND k.id = $3${lock ? ' FOR UPDATE' : ''}`, [...scope(access), id]);
  if (!row) throw notFound();
  return row;
}

async function read(user, id) {
  const access = await accessOf(user), kit = await load(db, access, id);
  const { rows: items } = await db.query(`SELECT i.product_id, i.quantity, i.included, p.product_ref, p.name, p.image_url
    FROM product_kit_items i JOIN products p ON p.id = i.product_id WHERE i.kit_id = $1 ORDER BY i.position`, [kit.id]);
  const { rows: live } = await db.query('SELECT m.code FROM product_kit_markets s JOIN markets m ON m.id = s.market_id WHERE s.kit_id = $1 ORDER BY m.code', [kit.id]);
  const now = items.length ? await acrossMarkets(db, access.own, { ids: items.map(i => i.product_id), limit: ITEMS_MAX }) : new Map();
  return { id: kit.id, kit_ref: kit.kit_ref, name: kit.name, description: kit.description, revision: kit.revision,
    items: items.map(i => ({ ...i, prices: now.get(i.product_id)?.prices || {} })), published: live.map(m => m.code), markets: marketsOf(access) };
}

function clean(body = {}) {
  const name = String(body.name ?? '').trim(), description = String(body.description ?? '').trim();
  const items = Array.isArray(body.items) ? body.items : [], published = Array.isArray(body.published) ? [...new Set(body.published.map(String))] : [];
  if (name.length > 120 || description.length > 1000) throw fail(422, 'Nom ou description trop long.', 'kit_invalid');
  if (items.length > ITEMS_MAX) throw fail(422, `${ITEMS_MAX} articles au plus dans un kit.`, 'kit_too_large');
  const rows = items.map(i => ({ product_id: String(i?.product_id || ''), quantity: Number(i?.quantity), included: i?.included !== false }));
  if (rows.some(i => !UUID.test(i.product_id) || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 99)) throw fail(422, 'Quantité entre 1 et 99 pour chaque article.', 'kit_invalid');
  if (new Set(rows.map(i => i.product_id.toLowerCase())).size !== rows.length) throw fail(422, 'Un article figure deux fois : changez plutôt sa quantité.', 'kit_duplicate_item');
  return { name, description, items: rows, published };
}

/**
 * Enregistre tout le kit. Incomplet, il reste un brouillon ; en vente, chaque marché choisi doit pouvoir vendre au moins
 * deux articles cochés d'avance. `revision` 0 crée ; sinon la version lue doit être la dernière.
 */
async function save(user, id, body) {
  if (!UUID.test(String(id))) throw fail(422, 'Kit illisible.', 'kit_invalid');
  const kit = clean(body), revision = Number(body?.revision) || 0, access = await accessOf(user);
  const owner = access.central ? null : access.own[0].id;
  return db.withTransaction(async client => {
    let current = null, fresh = false;
    if (!revision) {
      const { rows } = await client.query(`INSERT INTO product_kits (id, kit_ref, owner_market_id, name, description, created_by, updated_by)
        VALUES ($1, $2, $3, $4, $5, $6, $6) ON CONFLICT (id) DO NOTHING RETURNING *`, [id, `KIT-${randomBytes(4).toString('hex').toUpperCase()}`, owner, kit.name, kit.description, user.id]);
      current = rows[0]; fresh = Boolean(current);
    }
    current ||= await load(client, access, id, true);
    if (!fresh && current.revision !== revision) throw fail(409, 'Ce kit a été modifié ailleurs. Rouvrez-le.', 'kit_conflict');
    const { rows: before } = await client.query('SELECT s.market_id, m.code FROM product_kit_markets s JOIN markets m ON m.id = s.market_id WHERE s.kit_id = $1', [id]);
    // Un marché hors de ce compte n'est ni ajouté ni retiré.
    const foreign = kit.published.find(code => !access.own.some(m => m.code === code) && !before.some(m => m.code === code));
    if (foreign) throw fail(403, 'Ce marché n’est pas ouvert à votre compte.', 'kit_market_forbidden');
    const target = access.own.filter(m => kit.published.includes(m.code));
    if (target.length && kit.name.length < 2) throw fail(422, 'Donnez un nom au kit avant de le mettre en vente.', 'kit_name_required');
    const base = kit.items.filter(i => i.included).map(i => i.product_id);
    for (const market of target) {
      const live = base.length ? await sellable(client, market.code, { ids: base, limit: ITEMS_MAX }) : [];
      if (live.length < 2) throw fail(422, `${market.name} : il faut au moins deux articles cochés et en vente dans ce pays.`, 'kit_market_not_ready');
    }
    await client.query('DELETE FROM product_kit_items WHERE kit_id = $1', [id]);
    if (kit.items.length) {
      const { rowCount } = await client.query(`INSERT INTO product_kit_items (kit_id, product_id, quantity, included, position)
        SELECT $1, p.id, x.quantity, x.included, x.position FROM jsonb_to_recordset($2::jsonb) AS x(product_id uuid, quantity int, included boolean, position int) JOIN products p ON p.id = x.product_id`,
      [id, JSON.stringify(kit.items.map((i, position) => ({ ...i, position })))]);
      if (rowCount !== kit.items.length) throw fail(422, 'Un article du kit n’existe plus.', 'kit_item_missing');
    }
    await client.query('DELETE FROM product_kit_markets WHERE kit_id = $1 AND market_id = ANY($2::uuid[]) AND NOT market_id = ANY($3::uuid[])', [id, access.own.map(m => m.id), target.map(m => m.id)]);
    for (const market of target) await client.query('INSERT INTO product_kit_markets (kit_id, market_id, published_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, market.id, user.id]);
    if (!fresh) {
      const { rows: [next] } = await client.query('UPDATE product_kits SET name = $2, description = $3, revision = revision + 1, updated_by = $4, updated_at = NOW() WHERE id = $1 RETURNING revision', [id, kit.name, kit.description, user.id]);
      current.revision = next.revision;
    }
    return { id, kit_ref: current.kit_ref, revision: current.revision, published: target.map(m => m.code) };
  });
}

async function remove(user, id) {
  const access = await accessOf(user);
  return db.withTransaction(async client => { await load(client, access, id, true); await client.query('DELETE FROM product_kits WHERE id = $1', [id]); return { ok: true }; });
}

async function search(user, q) {
  const text = String(q || '').trim().slice(0, 80), access = await accessOf(user);
  return { products: [...(await acrossMarkets(db, access.own, { q: text || null })).values()].slice(0, 30) };
}

/** Articles déjà commandés avec ceux-ci, dans les marchés de ce compte. Deux commandes au moins : une seule ne prouve rien. */
async function together(user, ids) {
  const base = [...new Set(String(ids || '').split(',').filter(id => UUID.test(id)))].slice(0, ITEMS_MAX), access = await accessOf(user);
  if (!base.length) return { products: [] };
  const { rows } = await db.query(
    `SELECT other.product_id AS id, COUNT(DISTINCT other.order_id)::int AS orders
       FROM order_items mine JOIN orders o ON o.id = mine.order_id AND o.cancelled_at IS NULL AND o.market_id = ANY($2::uuid[])
       JOIN order_items other ON other.order_id = mine.order_id AND NOT other.product_id = ANY($1::uuid[])
      WHERE mine.product_id = ANY($1::uuid[]) GROUP BY other.product_id HAVING COUNT(DISTINCT other.order_id) >= $3
      ORDER BY orders DESC, other.product_id LIMIT 8`, [base, access.own.map(m => m.id), TOGETHER_MIN_ORDERS]);
  if (!rows.length) return { products: [] };
  const found = await acrossMarkets(db, access.own, { ids: rows.map(r => r.id) });
  return { products: rows.filter(r => found.has(r.id)).map(r => ({ ...found.get(r.id), orders: r.orders })) };
}

const ORDERS_TOGETHER_PUBLIC = 3;
const line = (product, quantity, included) => ({ quantity, included, product });

/**
 * Boutique, à partir d'un article : les kits qui le contiennent, sinon ce que les clients commandent avec lui.
 * `source` dit d'où vient l'assemblage, pour ne jamais présenter un kit composé comme une habitude d'achat.
 * Un article sans vente possible disparaît ; sous deux articles, rien n'est proposé.
 */
async function aroundProduct(rawMarket, rawProduct) {
  const code = String(rawMarket || '').toUpperCase(), product = String(rawProduct || '').toLowerCase();
  if (!/^[A-Z]{2}$/.test(code) || !UUID.test(product)) throw fail(400, 'Code marché et article requis.', 'kit_context_required');
  const { rows } = await db.query(
    `SELECT k.id, k.kit_ref, k.name, k.description, i.product_id, i.quantity, i.included
       FROM product_kits k JOIN product_kit_markets s ON s.kit_id = k.id JOIN markets m ON m.id = s.market_id AND m.code = $1 AND m.is_active = TRUE
       JOIN product_kit_items i ON i.kit_id = k.id
      WHERE EXISTS (SELECT 1 FROM product_kit_items own WHERE own.kit_id = k.id AND own.product_id = $2)
      ORDER BY s.published_at DESC, k.id, i.position LIMIT 300`, [code, product]);
  if (rows.length) {
    const ids = [...new Set(rows.map(r => r.product_id))], live = new Map((await sellable(db, code, { ids, limit: ids.length })).map(p => [p.id, p])), kits = new Map();
    for (const r of rows) {
      const kit = kits.get(r.id) || { kit_ref: r.kit_ref, name: r.name, description: r.description, source: 'KIT', items: [] };
      if (live.has(r.product_id)) kit.items.push(line(live.get(r.product_id), r.quantity, r.included || r.product_id === product));
      kits.set(r.id, kit);
    }
    const ready = [...kits.values()].filter(k => k.items.some(i => i.product.id === product) && k.items.filter(i => i.included).length > 1).slice(0, 3);
    if (ready.length) return { kits: ready };
  }
  const { rows: bought } = await db.query(
    `SELECT other.product_id AS id, COUNT(DISTINCT other.order_id)::int AS orders
       FROM order_items mine JOIN orders o ON o.id = mine.order_id AND o.cancelled_at IS NULL
       JOIN markets m ON m.id = o.market_id AND m.code = $1
       JOIN order_items other ON other.order_id = mine.order_id AND other.product_id <> mine.product_id
      WHERE mine.product_id = $2 GROUP BY other.product_id HAVING COUNT(DISTINCT other.order_id) >= $3
      ORDER BY orders DESC, other.product_id LIMIT 6`, [code, product, ORDERS_TOGETHER_PUBLIC]);
  if (!bought.length) return { kits: [] };
  const live = new Map((await sellable(db, code, { ids: [product, ...bought.map(b => b.id)] })).map(p => [p.id, p]));
  const items = [product, ...bought.map(b => b.id)].filter(id => live.has(id)).slice(0, 4).map(id => line(live.get(id), 1, true));
  return { kits: items.length > 1 && live.has(product) ? [{ kit_ref: null, name: '', description: '', source: 'ORDERS', items }] : [] };
}

module.exports = { list, read, save, remove, search, together, aroundProduct };
