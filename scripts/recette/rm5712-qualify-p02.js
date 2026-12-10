/**
 * @komerce-arch-lite
 * @role rm5712-qualify-p02
 * @domain recette
 * @layer tooling
 * @owner backend-core
 * @purpose Seed LOCAL RM5712 (étape 2, serveur démarré) : qualifie P02 chez un fournisseur WhatsApp PAR LES ROUTES (écran V44 « Qualifier un fournisseur humain »), puis politique et approbation de continuité par les routes existantes.
 * @db-read products
 * @db-write sourcing_global_access_grants
 * @impact-areas recette, sourcing
 *
 * Seule écriture SQL : le grant d'autorité Sourcing globale du compte « centre » (writer canonique manquant, même précédent que staging-e2e-provision.js). Refus hors base locale.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = process.env.RM5712_BASE_URL || 'http://localhost:3912';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE) || !/(localhost|127\.0\.0\.1)/.test(String(process.env.DATABASE_URL || ''))) throw new Error('RM5712_LOCAL_TARGET_ONLY');
const vault = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'lab-artifacts', 'rm5712-accounts.json'), 'utf8'));
// PNG 1x1 : preuve de recette fictive.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const db = require('../../db');
  const { rows: [centre] } = await db.query('SELECT id FROM users WHERE email=$1', [vault.centre.email]);
  await db.query(`INSERT INTO sourcing_global_access_grants (user_id, granted_by, reason) VALUES ($1,$1,'rm5712_local_seed')
    ON CONFLICT (user_id) DO UPDATE SET revoked_at = NULL`, [centre.id]);
  const { rows: [p02] } = await db.query(`SELECT id, product_ref FROM products WHERE name LIKE '%(RM5712-P02)'`);
  await db.pool.end();

  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: vault.centre.email, password: vault.centre.password }) });
  if (!login.ok) throw new Error('LOGIN_' + login.status);
  const cookie = login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const call = async (method, url, body, extra = {}) => {
    const r = await fetch(BASE + url, { method, headers: { cookie, origin: BASE, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...extra }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { j = null; }
    return { status: r.status, json: j };
  };
  const actor = (await call('GET', '/api/admin/workspaces/sourcing/operation-actor')).json?.actor;
  if (!actor) throw new Error('SOURCING_AUTHORITY_MISSING');
  // Unité vendable exacte de P02 (SKU par défaut) : writer SKU canonique existant, par sa route.
  const SKU = 'RM5712-P02-U1';
  const sk = await call('POST', `/api/products/${p02.id}/skus`, { sku: SKU, stock: 50, is_active: true });
  if (sk.status >= 400) throw new Error('SKU_CREATE_' + sk.status + JSON.stringify(sk.json).slice(0, 200));
  const sku = { sku: SKU };
  const NAME = 'RM5712 Fournisseur WhatsApp';
  const list = (await call('GET', '/api/purchasing/suppliers')).json || [];
  let supplier = list.find(s => s.name === NAME);
  if (!supplier) { const c = await call('POST', '/api/purchasing/suppliers', { name: NAME, platform: 'whatsapp', lead_time_days: 3 }); if (c.status >= 400) throw new Error('SUPPLIER_CREATE_' + c.status + JSON.stringify(c.json)); supplier = c.json.supplier || c.json; }
  const map = await call('POST', `/api/purchasing/suppliers/${supplier.id}/map`, { product_id: p02.id, supplier_sku: sku.sku, supplier_price_aed: 42 });
  if (map.status >= 400) throw new Error('MAP_' + map.status + JSON.stringify(map.json).slice(0, 200));

  const form = new FormData();
  Object.entries({ supplier_id: supplier.id, product_ref: p02.product_ref, sku: sku.sku, supplier_price: '12.5', currency: 'EUR', stock_available: '100', note: 'Devis WhatsApp RM5712 (fictif)' }).forEach(([k, v]) => form.append(k, v));
  form.append('proof', new Blob([PNG], { type: 'image/png' }), 'preuve-rm5712.png');
  const q = await call('POST', '/api/admin/workspaces/sourcing/human-supplier-qualifications', form, { 'X-Sourcing-Actor': actor });
  if (q.status >= 400) throw new Error('QUALIFY_' + q.status + JSON.stringify(q.json).slice(0, 300));

  const t = { 'X-Sourcing-Actor': actor };
  const o = `/api/admin/workspaces/sourcing/offer-continuity/${encodeURIComponent(p02.product_ref)}/${encodeURIComponent(sku.sku)}`;
  const pol = await call('POST', o + '/policy', { max_age_ms: 30 * 86400000, renew_before_ms: 86400000 }, t);
  const rev = await call('GET', o, null, t);
  const app = await call('POST', o + '/approve', { review_token: rev.json?.review_token }, t);
  const fin = await call('GET', o, null, t);
  console.log(JSON.stringify({ qualification: q.status, idempotent: q.json?.result?.idempotent, politique: pol.status, approbation: app.status, approbation_code: app.json?.code || app.json?.error, sellable: fin.json?.continuity?.sellable, approved_current: fin.json?.approved_current_observation }));
  if (!fin.json?.continuity?.sellable) throw new Error('P02_NOT_SELLABLE ' + JSON.stringify(fin.json?.continuity));
}
main().catch(e => { console.error(String(e.message || e).slice(0, 500)); process.exit(1); });
