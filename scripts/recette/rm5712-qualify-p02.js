/**
 * @komerce-arch-lite
 * @role rm5712-qualify-p02
 * @domain recette
 * @layer tooling
 * @owner backend-core
 * @purpose Seed LOCAL RM5712 (étape 2, serveur démarré) : qualifie P02 chez un fournisseur WhatsApp PAR LES ROUTES (écran V44 « Qualifier un fournisseur humain »), puis politique et approbation de continuité par les routes existantes.
 * @db-read products
 * @impact-areas recette, sourcing
 *
 * Aucune écriture SQL. Chaîne : accès Sourcing (route admin #5758), fournisseur, import manuel, confirmation catégorie, promotion, approbation Catalogue (BLOQUÉ : aucune route n'accorde l'autorité Catalogue globale, middleware/require-catalog-global-authority.js:20), qualification humaine, continuité. Refus hors base locale.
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

const step = (n, r, ok = [200, 201]) => { if (!ok.includes(r.status)) throw new Error(`${n}_${r.status} ${JSON.stringify(r.json).slice(0, 400)}`); return r; };

async function main() {
  const db = require('../../db');
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: vault.centre.email, password: vault.centre.password }) });
  if (!login.ok) throw new Error('LOGIN_' + login.status);
  const cookie = login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const call = async (method, url, body, extra = {}) => {
    const r = await fetch(BASE + url, { method, headers: { cookie, origin: BASE, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...extra }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { j = null; }
    return { status: r.status, json: j };
  };
  const W = '/api/admin/workspaces';
  // 1. Accès Sourcing global du compte « centre » : route admin (compte admin), jamais de SQL.
  const me = await (await fetch(BASE + '/api/auth/me', { headers: { cookie } })).json();
  const centreId = me.user?.id || me.id;
  const g = await fetch(`${BASE}/api/admin/users/${centreId}/sourcing-access`, { method: 'POST', headers: { cookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Recette RM5712 : seed local du fournisseur humain P02' }) });
  if (g.status >= 400) throw new Error('GRANT_' + g.status + (await g.text()).slice(0, 200));
  const actor = (await call('GET', W + '/sourcing/operation-actor')).json?.actor;
  if (!actor) throw new Error('SOURCING_AUTHORITY_MISSING');
  const sa = { 'X-Sourcing-Actor': actor };

  // 2. Fournisseur WhatsApp (route Achats existante).
  const NAME = 'RM5712 Fournisseur WhatsApp';
  const list = (await call('GET', '/api/purchasing/suppliers')).json || [];
  let supplier = list.find(s => s.name === NAME);
  if (!supplier) { const c = step('SUPPLIER_CREATE', await call('POST', '/api/purchasing/suppliers', { name: NAME, platform: 'whatsapp', lead_time_days: 3 })); supplier = c.json.supplier || c.json; }

  // 3. Chaîne Catalogue : import manuel -> candidat -> promotion -> approbation/publication.
  const PNAME = 'Sac de voyage de démonstration (RM5712-P02)';
  const SKU = 'RM5712-P02-U1';
  const imp0 = null; const imp = step('IMPORT', await call('POST', W + '/sourcing/imports', { source_type: 'manual', supplier_id: supplier.id, items: [{
    supplier_product_id: 'rm5712-p02', product_name: PNAME, supplier_category: 'rm5712-demo', purchase_price: 12.5, currency: 'EUR', stock_available: 100,
    description: 'Produit fictif de démonstration RM5712, aucune donnée réelle.', weight_kg: 0.5,
    image_url: 'https://ik.imagekit.io/rm5712/p02.png',
  }] }, sa));
  const cand = (await (async () => { const r = await db.query(`SELECT candidate_ref, state FROM sourcing_candidates WHERE supplier_name = $1 ORDER BY created_at DESC LIMIT 1`, [NAME]); return r.rows[0]; })());
  const C = `${W}/sourcing/candidates/${cand.candidate_ref}`;
  if (cand.state !== 'imported_to_catalog') step('CONFIRM_CATEGORY', await call('POST', C + '/confirm-boutique-category', { category: 'rm5712-demo', subcategory: 'rm5712-demo-general' }, sa));
  const pr = await call('POST', C + '/promote', {}, sa);
  if (pr.status >= 400 && pr.json?.code !== 'candidate_already_promoted') throw new Error('PROMOTE_' + pr.status + JSON.stringify(pr.json).slice(0, 400));
  const { rows: [p02] } = await db.query(`SELECT id, product_ref FROM products WHERE name = $1`, [PNAME]);
  const ap = await call('POST', `${W}/catalog/approval/${p02.product_ref}/approve`, {}, sa);
  step('CATALOG_APPROVE', ap);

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
main().then(() => require('../../db').pool.end()).catch(e => { console.error(String(e.message || e).slice(0, 500)); process.exit(1); });
