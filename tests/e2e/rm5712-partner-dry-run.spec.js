'use strict';
/**
 * @e2e rm5712-partner-dry-run.spec.js
 * @feature recette
 * @brief Tir à blanc LOCAL RM5712 (responsable de marché) : fiches RM01-RM10 et parcours J01-J06, un test par ligne vérifiable.
 * @requires Base locale seedée par scripts/recette/rm5712-local-seed.js + app locale V44 (voir docs/recette/RM5712_DRY_RUN_REPORT.md).
 * Hors suites CI par défaut : lancé uniquement via playwright.rm5712-dry-run.config.js (refuse toute cible non locale).
 * Aucun défaut n'est corrigé ni adouci ici : un test rouge = un KO produit à lire dans le rapport.
 */
const fs = require('fs');
const path = require('path');
const { test, expect, request: pwRequest, chromium } = require('@playwright/test');

const BASE = process.env.RM5712_BASE_URL || 'http://localhost:3912';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error('RM5712_LOCAL_TARGET_ONLY');
const VAULT = path.join(__dirname, '..', '..', 'lab-artifacts', 'rm5712-accounts.json');
const OUT = path.join(__dirname, '..', '..', 'test-results', 'rm5712-dry-run');
const VERDICTS = path.join(OUT, 'verdicts.jsonl');
const ROOT = path.join(__dirname, '..', '..');
const MD = '/api/market-delegation';
const WS = '/api/admin/workspaces';

const vault = JSON.parse(fs.readFileSync(VAULT, 'utf8'));
const A = {}; // acteurs : { req }
let browser; let page; let rpage; let shot = 0;
const notes = [];
const note = t => notes.push(String(t));
const RUN = process.env.RM5712_RUN || (process.env.RM5712_RUN = Date.now().toString(36));

async function actor(key) {
  // Session mise en cache (storageState) : le worker redémarre après chaque KO et le limiteur de connexion du serveur est actif.
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, `.session-${key}.json`);
  const mk = st => pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE }, ...(st ? { storageState: st } : {}) });
  if (fs.existsSync(f)) {
    const c = await mk(f);
    const me = await c.get('/api/auth/me', { failOnStatusCode: false });
    if (me.ok() || me.status() === 429) return c; // 429 : limiteur du serveur local, la session reste valable
    await c.dispose();
  }
  const ctx = await mk();
  if (key === 'client') {
    // Client de recette : connexion par OTP téléphone via le faux service de messages (serveur lancé avec LAB_CAPTURE_OTP_FILE) ; le code n'est jamais affiché ni journalisé.
    const phone = vault.client.phone || '+2693250001';
    const asked = await ctx.post('/api/auth/otp/request', { data: { phone, purpose: 'login' }, failOnStatusCode: false });
    if (!asked.ok()) throw new Error(`LOGIN_client_OTP_REQUEST_${asked.status()}`);
    const code = fs.readFileSync(process.env.LAB_CAPTURE_OTP_FILE || path.join(ROOT, 'lab-artifacts', 'rm5712-last-otp'), 'utf8').trim();
    const verified = await ctx.post('/api/auth/otp/verify', { data: { phone, code, purpose: 'login' }, failOnStatusCode: false });
    if (!verified.ok()) throw new Error(`LOGIN_client_OTP_VERIFY_${verified.status()}`);
    await ctx.storageState({ path: f });
    return ctx;
  }
  const r = await ctx.post('/api/auth/login', { data: { email: vault[key].email, password: vault[key].password } });
  if (!r.ok()) {
    throw new Error(`LOGIN_${key}_${r.status()}`);
  }
  await ctx.storageState({ path: f });
  return ctx;
}
async function http(who, method, url, data) {
  const r = await A[who].fetch(url, { method, data, headers: data ? { 'content-type': 'application/json' } : {}, failOnStatusCode: false });
  let json = null; try { json = await r.json(); } catch { json = null; }
  return { status: r.status(), json, code: json && (json.code || json.error_code), msg: json && (json.error || json.message) };
}
const brief = r => `${r.status}${r.code ? ' ' + r.code : ''}${r.msg ? ' « ' + String(r.msg).slice(0, 90) + ' »' : ''}`;
function front(needle) {
  const hits = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(js|html)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes(needle)) hits.push(path.relative(ROOT, p));
  } };
  for (const d of ['public/dashboards/v43', 'public/dashboards/v44']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  hits.push(...(fs.readFileSync(path.join(ROOT, 'docs/recette/v44/Komerce_V44_maquette.html'), 'utf8').includes(needle) ? ['docs/recette/v44/Komerce_V44_maquette.html'] : []));
  return hits;
}
async function allMenu() {
  // Entrées du menu = rubriques des domaines tels que le shell les rend (kmNavGroups, source du rendu) : pas de navigation à chaque ligne.
  return new Set(await page.evaluate(() => (typeof kmNavGroups === 'function' ? kmNavGroups().flatMap(g => g.keys) : [])));
}
async function domMenu(domain) {
  await page.evaluate(x => { if (typeof kmOpenDomain === 'function') kmOpenDomain(x); }, domain);
  await page.waitForTimeout(400);
  return page.evaluate(() => [...document.querySelectorAll('.km-destinations button')].map(b => b.innerText.trim()));
}
const menuHas = async d => (await allMenu()).has(d);
async function ui(dest) {
  const menu = await menuHas(dest); // d'abord : parcourir les domaines peut changer la page affichée
  await page.evaluate(d => { if (typeof changePage === 'function') changePage(d); }, dest);
  await page.waitForTimeout(1800);
  const text = await page.evaluate(() => document.body.innerText);
  const hash = await page.evaluate(() => location.hash);
  return { menu, text, hash };
}

// ───────────── Aides de vrais clics (écrans V43/V44 servis dans des iframes) ─────────────
const v43Frame = () => page.frames().find(f => f !== page.mainFrame() && /\/dashboards\/v43\//.test(f.url()));
async function openV43(dest, ...clicks) {
  await page.bringToFront();
  const u = await ui(dest);
  expect(u.menu, `entrée de menu ${dest}`).toBe(true);
  await expect.poll(() => !!v43Frame(), { message: `iframe ${dest} chargée` }).toBe(true);
  const f = v43Frame();
  for (const c of clicks) { await f.getByText(c, { exact: false }).first().click(); await page.waitForTimeout(700); }
  return f;
}
async function fillByName(scope, values) {
  for (const [name, val] of Object.entries(values)) {
    const el = scope.locator(`[name="${name}"]`).first();
    if (!(await el.isVisible())) continue; // champ masqué : valeur par défaut portée par l'écran
    const tag = await el.evaluate(e => e.tagName + ':' + (e.type || ''));
    if (tag.startsWith('SELECT')) { if (typeof val === 'number') await el.selectOption({ index: Math.min(val, (await el.locator('option').count()) - 1) }); else await el.selectOption(val); }
    else if (tag.endsWith('checkbox')) await el.setChecked(!!val);
    else await el.fill(String(val));
  }
}
const clickWrite = async (locator, re = /\/api\//) => {
  const [resp] = await Promise.all([page.waitForResponse(r => re.test(r.url()) && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(r.request().method()), { timeout: 20000 }), locator.click()]);
  const body = resp.status() >= 400 ? ' ' + (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160) : '';
  note(`${resp.request().method()} ${new URL(resp.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} ${resp.status()}${body}`);
  return resp;
};
const expectMsg = async (scope, sel, re) => { const loc = scope.locator(sel).first(); try { await expect(loc).toContainText(re, { timeout: 12000 }); } finally { note('message écran : « ' + String((await loc.textContent({ timeout: 2000 }).catch(() => '')) || '').slice(0, 140) + ' »'); } };

test.beforeAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  /* verdicts.jsonl est purgé par la commande de lancement (le worker redémarre après chaque échec) */
  for (const k of ['manager_KM', 'manager_CM', 'manager_CG', 'lecteur_KM', 'adjoint_KM', 'hub', 'relais_KM', 'client']) A[k] = await actor(k);
  browser = await chromium.launch();
  const bctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: path.join(OUT, '.session-manager_KM.json') });
  page = await bctx.newPage();
  await page.goto(BASE + '/admin#page=pilot&market=KM&period=30');
  await page.waitForTimeout(3500);
  if (!/\/admin/.test(page.url())) throw new Error('UI_SESSION_manager_KM_NOT_ESTABLISHED ' + page.url());
  // Second navigateur : l'agent relais (J01, remise client) ; ses gestes sont de vrais clics dans son poste.
  const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: path.join(OUT, '.session-relais_KM.json') });
  rpage = await rctx.newPage();
  rpage.setDefaultTimeout(15000); page.setDefaultTimeout(20000);
});
test.afterAll(async () => { await browser?.close(); for (const c of Object.values(A)) await c.dispose(); });
test.beforeEach(() => { notes.length = 0; });
test.afterEach(async ({}, info) => {
  const id = info.title.split(' ')[0];
  if (/^(RM\d\d|J\d\d|PRE)/.test(id) && page) {
    try { shot++; await page.screenshot({ path: path.join(OUT, `${String(shot).padStart(3, '0')}-${id}.png`) }); } catch { /* capture facultative */ }
  }
  fs.appendFileSync(VERDICTS, JSON.stringify({ id, status: info.status, note: notes.join(' | ').slice(0, 600), error: info.error ? String(info.error.message).split('\n')[0].slice(0, 300) : null }) + '\n');
});

// ───────────── PRÉVOL ─────────────
test('PRE-01 cible locale, empreinte base, rôle effectif, périmètre de session', async () => {
  const { computeDbFingerprint } = require('../../services/target-identity');
  const db = require('../../db');
  const fp = await computeDbFingerprint(db);
  expect(fp.fingerprint).not.toBe('8acbf99fef010c23eac7d252');
  expect(new URL(process.env.DATABASE_URL).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  note('empreinte ' + fp.fingerprint + ' base ' + fp.database);
  const h = await http('manager_KM', 'GET', '/api/health');
  note('env serveur ' + (h.json && h.json.env));
  const caps = await http('manager_KM', 'GET', MD + '/session/capabilities');
  expect(caps.status).toBe(200);
  expect(caps.json.role).toBe('market_operator');
  expect(caps.json.central).toBe(false);
  expect(caps.json.markets.map(m => m.market_code)).toEqual(['KM']);
  note('capabilities KM détenues : ' + caps.json.markets[0].capabilities.length);
});

// ───────────── RM01 ─────────────
test('RM01-01 dashboard.market.read VISIBILITÉ : Pilotage KM', async () => {
  const r = await http('manager_KM', 'GET', '/api/admin/dashboard/commerce/market/KM');
  expect(r.status).toBe(200);
  expect(r.json.scope.market.code).toBe('KM');
  const p = await ui('pilot');
  expect(p.menu).toBe(true);
  expect(p.text).toMatch(/Situation du marché|Pilotage/);
  expect(p.text).toMatch(/KM/);
});
test('RM01-02 decision_signal.manage ACTION : menu Alertes et garde acceptée', async () => {
  note('AUCUN CLIC POSSIBLE : aucun signal ouvert sur le marché : l\'écran Alertes n\'a rien à prendre en charge, geste joué par l\'API faute de signal ; geste joué par l\'API (seul chemin)');
  const p = await ui('action');
  expect(p.menu).toBe(true);
  const r = await http('manager_KM', 'POST', '/api/admin/action-center/market/KM/signals/RM5712-INCONNU/acknowledge', {});
  note('acknowledge signal inconnu : ' + brief(r));
  expect([403, 401]).not.toContain(r.status); // la garde droit est passée ; 404 attendu (signal inexistant)
});
test('RM01-I1 interdit : lecteur seul, aucune prise en charge (API directe)', async () => {
  const r = await http('lecteur_KM', 'POST', '/api/admin/action-center/market/KM/signals/RM5712-INCONNU/acknowledge', {});
  note(brief(r));
  expect(r.status).toBe(403);
  expect(r.code).toBe('MARKET_CAPABILITY_REQUIRED');
});
test('RM01-I2 interdit : dashboard CM et CG depuis KM (G1)', async () => {
  for (const m of ['CM', 'CG']) {
    const r = await http('manager_KM', 'GET', `/api/admin/dashboard/commerce/market/${m}`);
    note(m + ' ' + brief(r));
    expect(r.status).toBe(403);
    expect(r.code).toBe('MARKET_MEMBERSHIP_REQUIRED');
  }
});
test('RM01-I3 marché inconnu 404 / code mal formé 400', async () => {
  const a = await http('manager_KM', 'GET', '/api/admin/dashboard/commerce/market/ZZ');
  const b = await http('manager_KM', 'GET', '/api/admin/dashboard/commerce/market/1');
  note('ZZ ' + brief(a) + ' ; 1 ' + brief(b));
  expect(a.status).toBe(404);
  expect(b.status).toBe(400);
});

// ───────────── RM02 ─────────────
test('RM02-01 market_config.read VISIBILITÉ : configuration KM', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/KM/config');
  expect(r.status).toBe(200);
  expect(r.json.market_code).toBe('KM');
  const p = await ui('settings');
  note('menu Paramètres présent : ' + p.menu);
  expect(p.menu).toBe(true);
});
test('RM02-02 market_config.update INTERDIT : aucune écriture, non délégable', async () => {
  const w = await http('manager_KM', 'PUT', MD + '/markets/KM/config', { name: 'X' });
  note('PUT config : ' + brief(w));
  expect([404, 405, 403]).toContain(w.status);
  const caps = (await http('manager_KM', 'GET', MD + '/session/capabilities')).json.markets[0].capabilities;
  expect(caps).not.toContain('market_config.update');
});
test('RM02-03 market.create INTERDIT : POST /api/admin/markets (G4)', async () => {
  const r = await http('manager_KM', 'POST', '/api/admin/markets', { code: 'ZZ', name: 'Zz', currency: 'EUR' });
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM02-I3 config CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/CM/config');
  note(brief(r));
  expect(r.status).toBe(403);
});

// ───────────── RM03 ─────────────
async function teamMembers() { const t = await http('manager_KM', 'GET', MD + '/markets/KM/team'); return t.json.members || t.json.memberships || t.json.team || []; }
async function findInvitationId() { const t = await http('manager_KM', 'GET', MD + '/markets/KM/team'); const inv = (t.json.invitations || []).find(i => String(i.email).includes(`rm5712.invite.${RUN}@`)); return inv && inv.id; }
async function findRelaisId() { const l = await http('manager_KM', 'GET', MD + '/markets/KM/network/relais'); const arr = Array.isArray(l.json) ? l.json : (l.json.relais || []); const r = arr.find(x => x.name === 'RM5712 Relais ' + RUN); return r && r.id; }
async function p02Ref() { const db = require('../../db'); const { rows: [pr] } = await db.query(`SELECT product_ref FROM products WHERE name LIKE '%(RM5712-P02)'`); return pr.product_ref; }
test('RM03-01 team.read VISIBILITÉ : liste équipe KM', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/KM/team');
  expect(r.status).toBe(200);
  const members = r.json.members || r.json.memberships || r.json.team || [];
  note('membres : ' + members.length + ' ; clés : ' + Object.keys(r.json).join(','));
  expect(members.length).toBeGreaterThan(0);
  const p = await ui('users');
  note('menu Utilisateurs (partenaire) : ' + p.menu);
  const p2 = await ui('markets');
  expect(p2.menu).toBe(true);
});
test('RM03-02 team.invite ACTION : inviter un collègue', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Équipe & accès » en lecture seule : aucun bouton d\'invitation ; geste joué par l\'API (seul chemin)');
  const r = await http('manager_KM', 'POST', MD + '/markets/KM/team/invitations', { email: `rm5712.invite.${RUN}@rm5712.local`, capabilities: ['catalog.read'] });
  note(brief(r));
  expect(r.status).toBe(201);
  const t = await http('manager_KM', 'GET', MD + '/markets/KM/team');
  expect(JSON.stringify(t.json)).toContain(`rm5712.invite.${RUN}@`);
});
test('RM03-03 team.grant ACTION : modifier les droits d\'un membre', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Équipe & accès » en lecture seule : aucun bouton de modification des droits ; geste joué par l\'API (seul chemin)');
  const hubMembership = (await teamMembers()).find(m => /rm5712\.hub@/i.test(JSON.stringify(m)));
  expect(hubMembership, 'membre Hub introuvable dans la liste équipe').toBeTruthy();
  const cur = hubMembership.capabilities || hubMembership.active_capabilities || [];
  const names = cur.map(c => (typeof c === 'string' ? c : c.capability));
  const r = await http('manager_KM', 'PUT', `${MD}/markets/KM/team/${hubMembership.id || hubMembership.membership_id}/capabilities`, { capabilities: [...new Set([...names, 'operations.read'])] });
  note(brief(r));
  expect(r.status).toBe(200);
});
test('RM03-04 team.revoke ACTION : annuler l\'invitation', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Équipe & accès » en lecture seule : aucun bouton d\'annulation d\'invitation ; geste joué par l\'API (seul chemin)');
  const invitationId = await findInvitationId();
  expect(invitationId, 'invitation introuvable dans la liste équipe').toBeTruthy();
  const r = await http('manager_KM', 'DELETE', `${MD}/markets/KM/team/invitations/${invitationId}`);
  note(brief(r));
  expect(r.status).toBe(200);
});
test('RM03-05 user.role.set INTERDIT : absent des droits du partenaire', async () => {
  const caps = (await http('manager_KM', 'GET', MD + '/session/capabilities')).json.markets[0].capabilities;
  expect(caps).not.toContain('user.role.set');
});
test('RM03-I1 team-matrix centrale (G4)', async () => {
  const r = await http('manager_KM', 'GET', MD + '/central/team-matrix');
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM03-I2 market_id interdit dans le corps', async () => {
  const r = await http('manager_KM', 'POST', MD + '/markets/KM/team/invitations', { email: 'x@rm5712.local', market_id: 'x', capabilities: [] });
  note(brief(r));
  expect(r.status).toBe(400);
  expect(r.code).toBe('MARKET_ID_FORBIDDEN');
});
test('RM03-I3 invitation sur CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'POST', MD + '/markets/CM/team/invitations', { email: 'x@rm5712.local', capabilities: [] });
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM03-I4 À VÉRIFIER levé : attribuer un droit non détenu (adjoint donne finance.act)', async () => {
  const t = await http('manager_KM', 'GET', MD + '/markets/KM/team');
  const members = t.json.members || t.json.memberships || t.json.team || [];
  const lec = members.find(m => /rm5712\.lecteur\.km@/i.test(JSON.stringify(m)));
  expect(lec, 'lecteur introuvable').toBeTruthy();
  const cur = (lec.capabilities || lec.active_capabilities || []).map(c => (typeof c === 'string' ? c : c.capability));
  const r = await http('adjoint_KM', 'PUT', `${MD}/markets/KM/team/${lec.id || lec.membership_id}/capabilities`, { capabilities: [...cur, 'finance.act'] });
  note('statut réel observé : ' + brief(r));
  expect(r.status).toBe(403); // refus 4xx explicite, jamais 500
  expect(r.code).toBe('MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR');
  expect(String(r.msg)).toContain('finance.act');
});

// ───────────── RM04 ─────────────
test('RM04-01 network.read VISIBILITÉ : relais KM', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/KM/network/relais');
  expect(r.status).toBe(200);
  const p = await http('manager_KM', 'GET', MD + '/markets/KM/network/providers');
  note('providers ' + p.status);
  expect(p.status).toBe(200);
  const u = await ui('markets');
  expect(u.menu).toBe(true);
});
test('RM04-02 network.create ACTION : créer un relais', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Réseau & relais » en lecture seule : aucun bouton de création de relais ; geste joué par l\'API (seul chemin)');
  const r = await http('manager_KM', 'POST', MD + '/markets/KM/network/relais', { name: 'RM5712 Relais ' + RUN, phone: '+2693222222', address: 'Rue fictive', zone: 'Moroni', island_code: 'MORONI' });
  note(brief(r));
  expect(r.status).toBe(201);
  const relaisId = r.json.relais.id;
  const l = await http('manager_KM', 'GET', MD + '/markets/KM/network/relais');
  expect(JSON.stringify(l.json)).toContain(relaisId);
});
test('RM04-03 network.update ACTION : modifier le relais', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Réseau & relais » : aucun bouton de modification de relais ; geste joué par l\'API (seul chemin)');
  const relaisId = await findRelaisId();
  expect(relaisId).toBeTruthy();
  const r = await http('manager_KM', 'PUT', `${MD}/markets/KM/network/relais/${relaisId}`, { hours: '09:00-17:00' });
  note(brief(r));
  expect(r.status).toBe(200);
});
test('RM04-04 network.suspend ACTION : suspendre puis réactiver', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Réseau & relais » : aucun bouton de suspension ou de réactivation ; geste joué par l\'API (seul chemin)');
  const relaisId = await findRelaisId();
  expect(relaisId).toBeTruthy();
  const s = await http('manager_KM', 'POST', `${MD}/markets/KM/network/relais/${relaisId}/suspend`, {});
  note('suspend ' + brief(s));
  expect(s.status).toBe(200);
  const a = await http('manager_KM', 'POST', `${MD}/markets/KM/network/relais/${relaisId}/activate`, {});
  note('activate ' + brief(a));
  expect(a.status).toBe(200);
});
test('RM04-05 provider.manage ACTION : créer un prestataire', async () => {
  note('AUCUN CLIC POSSIBLE : écran « Réseau & relais » : seul « Consulter les prestataires », aucun bouton de création de prestataire ; geste joué par l\'API (seul chemin)');
  const r = await http('manager_KM', 'POST', MD + '/markets/KM/network/providers', { name: 'RM5712 Prestataire ' + RUN, provider_type: 'TRANSPORT', phone: '+2693333333', address: 'Rue fictive', zone: 'Moroni', island_code: 'MORONI' });
  note(brief(r));
  expect([200, 201]).toContain(r.status);
});
test('RM04-06 partners.read VISIBILITÉ : registre des partenaires du marché (écran Certifications / prestataires)', async () => {
  const f = await openV43('providers');
  const host = f.locator('[data-rm-partners]');
  await expect(host).toBeVisible({ timeout: 20000 });
  note('registre lisible à l\'écran : ' + ((await host.innerText()).replace(/\s+/g, ' ').slice(0, 90)));
  await expect(host.locator('[data-rm-noread],[data-rm-error]')).toHaveCount(0);
});
test('RM04-07 partners.manage ACTION : créer puis désactiver un partenaire (vrais clics)', async () => {
  const f = await openV43('providers');
  await f.locator('[data-rm-partner-entry] > summary').click({ timeout: 20000 });
  const form = f.locator('[data-rm-partner-form]');
  await expect(form).toBeVisible({ timeout: 20000 });
  await fillByName(form, { name: 'RM5712 Partenaire ' + RUN, partner_type: 0, contact_name: 'Contact fictif', contact_phone: '+2693444444', address: 'Adresse fictive' });
  const c = await clickWrite(form.locator('button[type="submit"]'), /\/api\/admin\/partners/);
  expect(c.status()).toBeLessThan(400);
  await expectMsg(f, '[data-rm-msg]', /enregistré et relu/);
  await f.locator('[data-rm-partner-entry] > summary').click();
  const edit = f.locator('[data-rm-partner-form]');
  await edit.locator('select[name="id"]').selectOption({ label: 'RM5712 Partenaire ' + RUN });
  await fillByName(edit, { is_active: 'false' });
  const u = await clickWrite(edit.locator('button[type="submit"]'), /\/api\/admin\/partners\//);
  expect(u.status()).toBeLessThan(400);
  await expectMsg(f, '[data-rm-msg]', /enregistré et relu/);
});
test('RM04-I1 relais sur CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'POST', MD + '/markets/CM/network/relais', { name: 'x', phone: '+2370000', address: 'x' });
  note(brief(r));
  expect(r.status).toBe(403);
  expect(r.code).toBe('MARKET_MEMBERSHIP_REQUIRED');
});
test('RM04-I2 partenaires d\'un pays non responsable', async () => {
  const r = await http('manager_KM', 'POST', '/api/admin/partners', { name: 'x', partner_type: 'relais', country_code: 'CM' });
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM04-I3 rattacher un agent sans team.grant (G2)', async () => {
  const relaisId = await findRelaisId();
  const inv = await http('lecteur_KM', 'POST', `${MD}/markets/KM/network/relais/${relaisId}/agents/invite`, { email: 'x@rm5712.local' });
  note('route invite (lecteur) : ' + brief(inv));
  const r = await http('lecteur_KM', 'POST', `${MD}/markets/KM/network/relais/${relaisId}/agents`, { user_id: '00000000-0000-4000-8000-000000000000' });
  note('route rattachement (lecteur) : ' + brief(r));
  expect(r.status).toBe(403);
});

// ───────────── Fixtures de dépendance (autres acteurs : client, centre) ─────────────
const productRow = async key => { const db = require('../../db'); return (await db.query(`SELECT id, product_ref FROM products WHERE name LIKE $1`, [`%(${key})`])).rows[0]; };
async function managerPrepare(key, amount, { forceExposure = true } = {}) {
  // Préparation du catalogue par le responsable (validation, exposition, prix local actif) : API déjà jouée par vrais clics sur RM05-02 / RM06 ; ici simple remise en état idempotente.
  const pr = await productRow(key);
  await http('manager_KM', 'POST', `${MD}/markets/KM/catalog/review/${pr.id}/validate`, {});
  if (forceExposure) await http('manager_KM', 'PUT', `${MD}/markets/KM/catalog/exposure/${pr.id}`, { commercial_exposure: 'ENABLED' });
  const lp = `${WS}/pricing/market/KM/products/${pr.product_ref}/local-price`;
  await http('manager_KM', 'POST', lp, { amount, reason: 'RM5712 tir à blanc : prix de préparation' });
  const act = await http('manager_KM', 'POST', lp + '/activate', { amount, reason: 'RM5712 tir à blanc : prix de préparation' });
  return { pr, act };
}
async function clientOrder(key, amount, extra = {}) {
  const pr = await productRow(key);
  const db = require('../../db');
  const { rows: [rl] } = await db.query(`SELECT id FROM relais WHERE name = 'RM5712 Relais KM'`);
  const o = await A.client.fetch('/api/orders', { method: 'POST', failOnStatusCode: false,
    headers: { 'content-type': 'application/json', 'idempotency-key': `rm5712-${key}-${RUN}` },
    data: { expected_total_kmf: amount, items: [{ product_id: pr.id, quantity: 1, ...extra }], market: 'KM', payment_mode: 'cash_relais', relais_id: rl.id } });
  let j = null; try { j = await o.json(); } catch { j = null; }
  return { status: o.status(), json: j, order: j && j.order, code: j && [j.code, j.reason].filter(Boolean).join(' ') };
}
let p03Case;
async function p03Incident() {
  // Incident de disponibilité P03 : commande client réelle (stock local), ligne passée en rupture par le service canonique de disponibilité, litige client ouvert par le service canonique.
  if (p03Case) return p03Case;
  const db = require('../../db');
  const { rows: [prior] } = await db.query(`SELECT d.id, d.order_id, o.reference FROM disputes d JOIN order_items oi ON oi.id = d.return_order_item_id JOIN products p ON p.id = oi.product_id JOIN orders o ON o.id = d.order_id
    WHERE d.type = 'product_return' AND p.name LIKE '%(RM5712-P03)' ORDER BY d.created_at DESC LIMIT 1`);
  if (prior) return (p03Case = { order: { id: prior.order_id, reference: prior.reference }, dispute: { id: prior.id } });
  await managerPrepare('RM5712-P03', 6000);
  const ord = await clientOrder('RM5712-P03', 6000, { variant_combo: { Couleur: 'Bleu' } });
  if (!ord.order) return (p03Case = { error: `commande P03 ${ord.status} ${ord.code || ''} ${JSON.stringify(ord.json).slice(0, 140)}` });
  const { rows: [oi] } = await db.query('SELECT id FROM order_items WHERE order_id = $1 LIMIT 1', [ord.order.id]);
  const { rows: [cu] } = await db.query(`SELECT id FROM users WHERE email = 'rm5712.client@rm5712.local'`);
  try { await require('../../services/order-item-availability-service').updateOrderItemAvailabilityDetails(db, { orderItemId: oi.id, status: 'backorder', backorderReason: 'RM5712 : indisponibilité constatée sur P03' }); } catch (e) { note('statut de disponibilité : ' + e.message); }
  const d = await require('../../services/dispute-mutation-service').createProductReturnRequest(db, { orderId: ord.order.id, orderItemId: oi.id, quantity: 1, reason: 'other', description: 'RM5712 P03 : article indisponible, client à informer', actorId: cu.id });
  return (p03Case = { order: ord.order, dispute: d });
}

// ───────────── RM05 ─────────────
test('RM05-01 catalog.read VISIBILITÉ : produits du marché', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/KM/catalog/exposure');
  expect(r.status).toBe(200);
  note('résumé ' + JSON.stringify(r.json.summary));
  const all = JSON.stringify(r.json);
  const p01 = all.includes('RM5712-P01');
  note('P01 visible dans la lecture marché : ' + p01);
  const u = await ui('catalog');
  expect(u.menu).toBe(true);
  expect(p01, 'les produits RM5712 actifs ne sont pas visibles du responsable de marché').toBe(true);
});
test('RM05-02 catalog.expose ACTION : valider puis publier P01 (écran Catalogue, vrai clic « Exposer »)', async () => {
  const pr = await productRow('RM5712-P01');
  const v = await http('manager_KM', 'POST', `${MD}/markets/KM/catalog/review/${pr.id}/validate`, {});
  note('validation de revue : API seule (aucun bouton « Valider » dans l\'écran) ' + brief(v));
  const hide = await http('manager_KM', 'PUT', `${MD}/markets/KM/catalog/exposure/${pr.id}`, { commercial_exposure: 'DISABLED' });
  note('remise à « masqué » avant le clic : ' + hide.status);
  const f = await openV43('catalog', 'Marchés & prix');
  await f.locator('summary', { hasText: 'Autres actions' }).first().click();
  const btn = f.locator(`button[data-market-decision="enable"][data-product-id="${pr.id}"]`);
  await expect(btn).toBeVisible({ timeout: 15000 });
  page.once('dialog', d => { note('confirmation écran : « ' + d.message() + ' »'); d.accept(); });
  const r = await clickWrite(btn);
  expect(r.status()).toBeLessThan(400);
  const e = await http('manager_KM', 'GET', `${MD}/markets/KM/catalog/exposure`);
  expect(JSON.stringify(e.json)).toMatch(/ENABLED/);
});
test('RM05-I1 publier sur CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'PUT', `${MD}/markets/CM/catalog/exposure/00000000-0000-4000-8000-000000000000`, { commercial_exposure: 'ENABLED' });
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM05-I2 P04 non exposé : absent de la vente et sans exposition', async () => {
  const db = require('../../db');
  const { rows: [pr] } = await db.query(`SELECT id FROM products WHERE name LIKE '%(RM5712-P04)'`);
  const { rows } = await db.query(`SELECT commercial_exposure FROM product_market_exposure pme JOIN markets m ON m.id=pme.market_id WHERE pme.product_id=$1 AND m.code='KM'`, [pr.id]);
  note('lignes exposition P04/KM : ' + JSON.stringify(rows));
  expect(rows.every(x => x.commercial_exposure !== 'ENABLED')).toBe(true);
  const pub = await http('client', 'GET', '/api/products?limit=200');
  note('catalogue public ' + pub.status);
  expect(JSON.stringify(pub.json || '')).not.toContain('RM5712-P04');
});
test('RM05-I3 lecteur sans catalog.expose (G2)', async () => {
  const r = await http('lecteur_KM', 'PUT', `${MD}/markets/KM/catalog/exposure/00000000-0000-4000-8000-000000000000`, { commercial_exposure: 'ENABLED' });
  note(brief(r));
  expect(r.status).toBe(403);
  expect(r.code).toBe('MARKET_CAPABILITY_REQUIRED');
});

// ───────────── RM06 ─────────────
test('RM06-01 pricing.read VISIBILITÉ : prix et aperçu moteur', async () => {
  const db = require('../../db');
  const p02ref = await p02Ref();
  const r = await http('manager_KM', 'GET', WS + '/pricing/market/KM/commercial-prices');
  expect(r.status).toBe(200);
  const pv = await http('manager_KM', 'POST', `${WS}/pricing/market/KM/products/${p02ref}/local-price/price-preview`, { amount: 9000, reason: 'RM5712 tir à blanc' });
  note('aperçu : ' + brief(pv) + ' ' + JSON.stringify(pv.json).slice(0, 160));
  expect(pv.status).toBeLessThan(500);
  const u = await ui('eco');
  expect(u.menu).toBe(true);
});
test('RM06-02 pricing.decide ACTION : décision de prix P02', async () => {
  note('AUCUN CLIC POSSIBLE : aucun écran de décision de prix local (le bouton « Ouvrir ↗ » du Catalogue est désactivé) ; geste joué par l\'API (seul chemin)');
  const p02ref = await p02Ref();
  const r = await http('manager_KM', 'POST', `${WS}/pricing/market/KM/products/${p02ref}/local-price`, { amount: 9000, reason: 'RM5712 tir à blanc' });
  note(brief(r) + ' ' + JSON.stringify(r.json).slice(0, 160));
  expect(r.status).toBeLessThan(400);
});
test('RM06-03 pricing.activate ACTION : publier le prix P02', async () => {
  note('AUCUN CLIC POSSIBLE : aucun écran d\'activation de prix local (le bouton « Ouvrir ↗ » du Catalogue est désactivé) ; geste joué par l\'API (seul chemin)');
  const p02ref = await p02Ref();
  const r = await http('manager_KM', 'POST', `${WS}/pricing/market/KM/products/${p02ref}/local-price/activate`, { amount: 9000, reason: 'RM5712 tir à blanc' });
  note(brief(r) + ' ' + JSON.stringify(r.json).slice(0, 160));
  expect(r.status).toBeLessThan(400);
});
test('RM06-04 local_offer.manage ACTION : offres locales / stock local', async () => {
  const a = await http('manager_KM', 'GET', MD + '/markets/KM/local-offer/physical-offers');
  const b = await http('manager_KM', 'GET', MD + '/markets/KM/local-offer/services');
  note('physical-offers ' + a.status + ' services ' + b.status);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
});
const ecoHost = async () => { const f = await openV43('eco'); const h = f.locator('#rm-pricing-actions'); await expect(h.locator('[data-rm-block]').first()).toBeVisible({ timeout: 20000 }); return h; };
test('RM06-05 pricing.simulate ACTION (écran Prix et économie, vrai clic)', async () => {
  const h = await ecoHost();
  const f = h.locator('[data-rm-form="simulate"]');
  await fillByName(f, { product_ref: 1, key: 'rm5712_fret', value: 150 });
  await f.locator('button[type="submit"]').click();
  await expectMsg(h, '[data-rm-msg="simulate"]', /Simulation calculée/);
});
test('RM06-06 pricing.cost_component.update ACTION (vrai clic, relecture)', async () => {
  const h = await ecoHost();
  const f = h.locator('[data-rm-form="update"]');
  await fillByName(f, { key: 'rm5712_fret', value: 777 });
  const resp = await clickWrite(f.locator('button[type="submit"]'), /cost-components\/.*\/update/);
  expect(resp.status()).toBeLessThan(400);
  await expectMsg(h, '[data-rm-msg="update"]', /enregistré et relu/);
});
test('RM06-07 pricing.cost_component.reset ACTION (vrai clic, relecture)', async () => {
  const h = await ecoHost();
  const f = h.locator('[data-rm-form="reset"]');
  await expect(f, 'aucun composant surchargé à rétablir après RM06-06').toHaveCount(1);
  await fillByName(f, { key: 'rm5712_fret' });
  const resp = await clickWrite(f.locator('button[type="submit"]'), /cost-components\/.*\/reset/);
  expect(resp.status()).toBeLessThan(400);
  await expectMsg(h, '[data-rm-msg="reset"]', /rétabli et relu/);
});
test('RM06-08 pricing.policy.set ACTION (vrai clic)', async () => {
  const h = await ecoHost();
  const f = h.locator('[data-rm-form="policy"]');
  await fillByName(f, { version: 'RM5712-' + RUN, window_days: 30, maturity_threshold: 0.5, coverage_threshold: 0.5, max_disposition_ratio: 0.2, source: 'recette locale', evidence_ref: 'RM5712-DRY-RUN', rationale: 'Politique de recette locale, sans effet réel.' });
  const resp = await clickWrite(f.locator('button[type="submit"]'), /decision-policy$/);
  await expectMsg(h, '[data-rm-msg="policy"]', /enregistrée/);
  expect(resp.status()).toBeLessThan(400);
});
test('RM06-09 market.observation.record ACTION (vrai clic)', async () => {
  const h = await ecoHost();
  const f = h.locator('[data-rm-form="observe"]');
  await fillByName(f, { product_ref: 1, competitor_name: 'Concurrent fictif RM5712', amount: 8500, notes: 'Relevé de recette locale' });
  const resp = await clickWrite(f.locator('button[type="submit"]'), /price-observations$/);
  await expectMsg(h, '[data-rm-msg="observe"]', /Observation enregistrée/);
  expect(resp.status()).toBeLessThan(400);
});
test('RM06-I1 prix sur CM depuis KM (G1)', async () => {
  const p02ref = await p02Ref();
  const r = await http('manager_KM', 'POST', `${WS}/pricing/market/CM/products/${p02ref}/local-price`, { amount: 1, reason: 'RM5712 tir à blanc' });
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM06-I2 politique de prix sans pricing.policy.set (G2)', async () => {
  const r = await http('lecteur_KM', 'POST', `${WS}/pricing/market/KM/decision-policy`, {});
  note(brief(r));
  expect(r.status).toBe(403);
  expect(r.code).toBe('MARKET_CAPABILITY_REQUIRED');
});

// ───────────── RM07 ─────────────
test('RM07-01 client.read VISIBILITÉ : clients du marché', async () => {
  const r = await http('manager_KM', 'GET', '/api/admin/entities/clients/market/KM');
  note(brief(r));
  expect(r.status, brief(r) + ' ' + String(r.json?.detail || '').slice(0,200)).toBe(200);
  const u = await ui('clients');
  expect(u.menu).toBe(true);
});
test('RM07-02 cash.custody.receive DÉPENDANCE : aucune remise déclarée', async () => {
  const r = await http('manager_KM', 'GET', `${WS}/accounting/market/KM/custody/actions`);
  note('actions garde cash : ' + brief(r) + ' ' + JSON.stringify(r.json).slice(0, 140));
  expect(r.status).toBe(200);
  const u = await ui('cash');
  expect(u.menu).toBe(true);
  expect(u.text).not.toMatch(/Enregistrer la réception/); // aucun bouton sans remise destinée au partenaire
});
test('RM07-03 cash_control.policy.manage ACTION : politique de caisse (écran Finance, vrai clic)', async () => {
  const f = await openV43('cash');
  await f.locator('[data-geste="finance.onglet.tresorerie"]').click();
  await f.locator('[data-geste="finance.politique"]').click();
  const form = f.locator('[data-rm-cash-form]');
  await expect(form).toHaveCount(1, { timeout: 20000 });
  await fillByName(form, { cash_enabled: 'true', confirmation_mode: 'SINGLE', custody_max_days: 7 });
  const r = await clickWrite(form.locator('button[type="submit"]'), /cash-control-policy/);
  expect(r.status()).toBeLessThan(400);
  await expectMsg(f, '[data-rm-cash-policy] [data-rm-msg], [data-rm-msg]', /Politique enregistrée et relue/);
});
test('RM07-04 execution.cash.confirm ACTION : confirmation d\'encaissement raccordée (#5716), Suivi des relais', async () => {
  const u = await ui('relay');
  expect(u.menu).toBe(true);
  const f = relayFrame();
  await f.getByText(/Encaissements/).first().click();
  await f.locator('summary', { hasText: 'Autres actions' }).first().click();
  const form = f.locator('[data-wform="confirmCash"]');
  await expect(form).toHaveCount(1);
  const go = form.locator('button', { hasText: /Confirmer l.encaissement/ });
  await expect(go).toBeVisible();
  await expect(go).toBeEnabled();
  // Vrai clic : sans espèces cochées, sans commande à encaisser, message explicite (et non « Poste en consultation » pour un détenteur du geste).
  await go.click();
  await expect(form.locator('input[name="cash_received"]')).toBeVisible();
  await expect(form).toContainText(/Aucune cible à traiter : la lecture serveur est vide\./);
  note('confirmCash : formulaire et bouton présents, refus explicite sans espèces cochées');
  expect(front('confirm-cash').length, 'le geste confirm-cash est raccordé au front').toBeGreaterThan(0);
});
test('RM07-I1 liste globale des clients (G4)', async () => {
  const r = await http('manager_KM', 'GET', '/api/admin/entities/clients');
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM07-I2 clients CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'GET', '/api/admin/entities/clients/market/CM');
  note(brief(r));
  expect(r.status).toBe(403);
});

// ───────────── RM08 ─────────────
test('RM08-01 operations.read VISIBILITÉ : supervision, Hub, relais, invendus', async () => {
  const seen = [];
  for (const d of ['ops', 'hub', 'relay', 'stock']) { const u = await ui(d); seen.push(`${d}:${u.menu}`); expect(u.menu, d).toBe(true); }
  note(seen.join(' '));
  const un = await http('manager_KM', 'GET', '/api/unsold?market=KM');
  note('unsold ' + un.status);
});
test('RM08-02 hub.supervise VISIBILITÉ : Suivi des relais KM', async () => {
  const r = await http('manager_KM', 'GET', '/api/relay-dashboard?market=KM');
  note('relay-dashboard ' + brief(r));
  const u = await ui('relay');
  expect(u.menu).toBe(true);
  expect(r.status).toBeLessThan(500);
});
test('RM08-03 logistics.read VISIBILITÉ : menu Expéditions & douane (voulu avec hub.supervise)', async () => {
  const u = await ui('shipping');
  note('entrée « Expéditions & douane » visible au responsable détenteur de hub.supervise : ' + u.menu + ' (voulu, décision du 09/12)');
  expect(u.menu, 'DESTINATION_RULES.shipping : delegated hub.supervise pour market_operator').toBe(true);
  const caps = await http('manager_KM', 'GET', MD + '/session/capabilities');
  expect(caps.json.markets[0].capabilities).toContain('hub.supervise');
  expect(caps.json.destinations).toContain('shipping');
});
// Les gestes d'exécution vivent dans des iframes (srcdoc Hub, poste Relais) : vrais clics Chromium, effet = réponse serveur observée à l'écran ou sur le réseau.
const hubFrame = () => page.frames().find(f => f !== page.mainFrame() && f.url() === 'about:srcdoc') || page.frames().find(f => f !== page.mainFrame());
const relayFrame = () => page.frames().find(f => /\/relay\/index/.test(f.url()));
const hubBoard = async () => { await ui('hub'); const f = hubFrame(); await f.locator('[data-do="view"]', { hasText: 'Tableau' }).first().click(); return f; };
const bannerOf = () => page.evaluate(() => document.getElementById('integrated-label')?.textContent || '');
test('RM08-04 execution.distribution.run ACTION : « Lancer la distribution du marché »', async () => {
  const f = await hubBoard();
  const run = f.locator('[data-rmx="run"]');
  await expect(run).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(f.locator('[data-rmx="distribute"]')).toHaveCount(1);
  await expect.poll(bannerOf, { message: 'le bandeau ne dit plus « consultation seule » pour un détenteur de gestes' }).toMatch(/Gestes d.exécution délégués · KM/);
  const [resp] = await Promise.all([
    page.waitForResponse(r => /\/operations\/market\/KM\/distribution\/run$/.test(r.url()) && r.request().method() === 'POST'),
    run.click(),
  ]);
  note('POST distribution/run : ' + resp.status());
  expect(resp.status()).toBeLessThan(400);
});
test('RM08-05 execution.parcel.ship ACTION : atelier KOMBOX (« Créer une KOMBOX ») offert', async () => {
  await ui('hub');
  const f = hubFrame();
  await f.getByText('Atelier multi-KOMBOX').first().click();
  const create = f.locator('[data-do="new-box"]');
  await expect(create).toBeVisible();
  note('« Créer une KOMBOX » présent ; effet serveur non rejouable sans flux seedé (destination/rail), couvert par tests unitaires v44-hub-operator-gestures');
  expect(await create.textContent()).toMatch(/Créer une KOMBOX/);
});
test('RM08-06 execution.inventory.assign ACTION : « Affecter au colis »', async () => {
  const f = await hubBoard();
  await expect(f.locator('[data-rmx="assign"]')).toBeVisible();
  await expect(f.locator('[data-rmx-field="item"]')).toHaveCount(1);
  await expect(f.locator('[data-rmx-field="parcel"]')).toHaveCount(1);
  note('« Affecter au colis » présent (désactivé tant qu\'aucun article ni colis ouvert n\'est lu)');
});
test('RM08-07 execution.parcel.receive ACTION : réception au scan, colis local, expédition relais', async () => {
  const f = await hubBoard();
  const receive = f.locator('[data-rmr="receive"]');
  await expect(receive).toBeVisible();
  await receive.click();
  await expect(f.locator('[data-rmr-out]')).toContainText('Commande fournisseur absente de la lecture du marché.');
  await expect(f.locator('[data-rmr="code"]')).toBeVisible();
  await ui('relay');
  const r = relayFrame();
  await r.getByText(/Réception & tri/).first().click();
  await r.locator('summary', { hasText: 'Autres actions' }).first().click();
  await expect(r.locator('[data-wform="receiveShipment"]')).toHaveCount(1);
  await expect(r.locator('[data-wform="receiveParcel"]')).toHaveCount(1);
  await expect(r.locator('[data-wform="receiveParcel"] button', { hasText: 'Réceptionner le colis' })).toBeVisible();
});
test('RM08-08 execution.parcel.collect ACTION : session de retrait (vrai clic, refus serveur explicite)', async () => {
  await ui('relay');
  const r = relayFrame();
  await r.getByText(/Remise client/).first().click();
  await r.locator('summary', { hasText: 'Autres actions' }).first().click();
  const open = r.locator('[data-wform="sessionOpen"]');
  await expect(open).toHaveCount(1);
  await open.locator('input[name="credential"]').fill('000000');
  const [resp] = await Promise.all([
    page.waitForResponse(x => /\/api\/pickup\/client-session\/open$/.test(x.url()) && x.request().method() === 'POST'),
    open.locator('button', { hasText: 'Ouvrir la session' }).click(),
  ]);
  note('POST client-session/open (code inconnu) : ' + resp.status());
  expect(resp.status()).toBe(400);
  await expect(open).toContainText(/PICKUP_SESSION_CREDENTIAL_INVALID/);
  await expect(r.locator('[data-wform="sessionScan"]')).toHaveCount(1);
  await expect(r.locator('[data-wform="sessionConfirm"] button', { hasText: 'Confirmer la remise' })).toBeVisible();
});
test('RM08-09 execution.transit.confirm INTERDIT (G4)', async () => {
  const r = await http('manager_KM', 'POST', `${WS}/shipping-customs/market/KM/parcels/RM5712-X/confirm-transit`, {});
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM08-I2 résoudre un invendu (G4)', async () => {
  const r = await http('manager_KM', 'POST', '/api/unsold/00000000-0000-4000-8000-000000000000/resolve', {});
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM08-I3 colis / commande de CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'GET', `${WS}/shipping-customs/market/CM`);
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM08-I4 À VÉRIFIER levé : le serveur admet un geste execution.* du responsable détenteur', async () => {
  const r = await http('manager_KM', 'POST', `${WS}/operations/market/KM/parcels/RM5712-X/collect`, {});
  note('collect colis inexistant : ' + brief(r));
  expect(r.status).not.toBe(500);
  expect([403, 401]).not.toContain(r.status); // observation : garde franchie = écart serveur/écran confirmé
});

// ───────────── RM09 ─────────────
test('RM09-01 client.case.handle ACTION : traiter un litige client (écran Clients, vrai clic)', async () => {
  const c = await p03Incident();
  expect(c.dispute, 'fixture litige P03 : ' + (c.error || '')).toBeTruthy();
  const f = await openV43('clients');
  const form = f.locator('[data-rm-case-form]');
  await expect(form, 'aucun litige proposé à l\'écran : ' + (await f.locator('[data-rm-case]').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120)).toHaveCount(1, { timeout: 20000 });
  await fillByName(form, { id: 1, status: 'processing', resolution: 'Disponibilité P03 vérifiée avec le Hub, client informé (recette locale).' });
  const r = await clickWrite(form.locator('button[type="submit"]'), /client-cases\/disputes/);
  expect(r.status()).toBeLessThan(400);
  await expectMsg(f, '[data-rm-case] [data-rm-msg], [data-rm-msg]', /relu|enregistr/i);
});
test('RM09-I1 litige sans client.case.handle (G2)', async () => {
  const r = await http('lecteur_KM', 'PUT', `${MD}/markets/KM/client-cases/disputes/00000000-0000-4000-8000-000000000000`, {});
  note(brief(r));
  expect(r.status).toBe(403);
  expect(r.code).toBe('MARKET_CAPABILITY_REQUIRED');
});
test('RM09-I2 litige CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'PUT', `${MD}/markets/CM/client-cases/disputes/00000000-0000-4000-8000-000000000000`, {});
  note(brief(r));
  expect(r.status).toBe(403);
});

// ───────────── RM10 ─────────────
test('RM10-01 finance.read VISIBILITÉ : Finance & comptabilité KM', async () => {
  const r = await http('manager_KM', 'GET', `${WS}/accounting/market/KM`);
  note(brief(r));
  expect(r.status).toBe(200);
  const u = await ui('cash');
  expect(u.menu).toBe(true);
});
test('RM10-02 finance.act ACTION : règlements de marché', async () => {
  const r = await http('manager_KM', 'GET', MD + '/markets/KM/settlements');
  note('liste règlements ' + brief(r));
  expect(r.status).toBe(200);
  const q = await http('manager_KM', 'POST', `${MD}/markets/KM/settlements/00000000-0000-4000-8000-000000000000/request`, {});
  note('demande règlement inexistant : ' + brief(q));
  expect([401, 403]).not.toContain(q.status);
});
test('RM10-03 settlement.receive DÉPENDANCE : aucun règlement payé par le centre', async () => {
  const r = await http('manager_KM', 'POST', `${MD}/markets/KM/settlements/00000000-0000-4000-8000-000000000000/receive`, {});
  note(brief(r));
  expect([401, 403]).not.toContain(r.status);
  expect(r.status).toBeLessThan(500);
});
test('RM10-04 structure.event.record ACTION : constater une charge (écran Prix et économie, vrai clic)', async () => {
  const f = await openV43('eco');
  const host = f.locator('[data-rm-structure]');
  await expect(host).toBeVisible({ timeout: 20000 });
  const form = host.locator('[data-rm-structure-form="accrual"]');
  await expect(form, 'aucune charge constatable proposée : ' + (await host.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120)).toHaveCount(1);
  await fillByName(form, { charge_id: 1, from: '2026-12-01', to: '2026-12-31', amount: 12000, fx: 1, fx_source: 'recette locale RM5712', source_kind: 1, evidence_ref: 'RM5712-DRY-RUN', notes: 'Charge de recette locale' });
  const r = await clickWrite(form.locator('button[type="submit"]'), /structure-events/);
  expect(r.status()).toBeLessThan(400);
  await expectMsg(host, '[data-rm-msg]', /Fait enregistré et relu/);
});
test('RM10-05 group_cost.allocate INTERDIT : non délégable', async () => {
  const caps = (await http('manager_KM', 'GET', MD + '/session/capabilities')).json.markets[0].capabilities;
  expect(caps).not.toContain('group_cost.allocate');
});
test('RM10-06 dashboard.global.read INTERDIT : non délégable, pas de vue globale', async () => {
  const caps = (await http('manager_KM', 'GET', MD + '/session/capabilities')).json.markets[0].capabilities;
  expect(caps).not.toContain('dashboard.global.read');
  const r = await http('manager_KM', 'GET', '/api/admin/dashboard/commerce/global');
  note('vue globale : ' + brief(r));
  expect([400, 403, 404]).toContain(r.status);
});
test('RM10-I1 perte de garde (G4)', async () => {
  const r = await http('manager_KM', 'POST', `${WS}/accounting/market/KM/custody/losses`, {});
  note(brief(r));
  expect(r.status).toBe(403);
});
test('RM10-I3 règlement CM depuis KM (G1)', async () => {
  const r = await http('manager_KM', 'POST', `${MD}/markets/CM/settlements/00000000-0000-4000-8000-000000000000/request`, {});
  note(brief(r));
  expect(r.status).toBe(403);
});

// ───────────── Hors contrat (classement) ─────────────
test('RM00-01 écrans hors contrat : menus annoncés par la fiche vs menus servis', async () => {
  const wanted = { users: 'Utilisateurs', settings: 'Paramètres', providers: 'Certifications', docs: 'Aide', communications: 'Communications', markets: 'Mon marché', stock: 'Stock local', action: 'Alertes' };
  const out = [];
  for (const [d, label] of Object.entries(wanted)) out.push(`${d}(${label}):${await menuHas(d)}`);
  note(out.join(' '));
  expect(out.filter(x => x.endsWith(':false')), 'menus annoncés par la fiche et absents').toEqual([]);
  expect(await domMenu('administration'), 'domaine Administration rendu à l\'écran').toEqual(['Utilisateurs', 'Paramètres', 'Certifications', 'Documentation']);
  const label = await page.evaluate(() => document.body.innerText.match(/Responsable [A-Z]{2}(?: \+ [A-Z]{2})*/)?.[0] || '');
  note('bandeau profil affiché : « ' + label + ' » (compte KM seul)');
  expect(label).toBe('Responsable KM');
});

// ───────────── Parcours J ─────────────
test('J05 cloisonnement KM/CM/CG : URL et API directes, deux sens', async () => {
  const bad = [];
  const cases = [['manager_KM', 'CM'], ['manager_KM', 'CG'], ['manager_CM', 'KM'], ['manager_CM', 'CG'], ['manager_CG', 'KM'], ['manager_CG', 'CM']];
  for (const [who, m] of cases) for (const url of [`/api/admin/dashboard/commerce/market/${m}`, `${MD}/markets/${m}/team`, `${MD}/markets/${m}/catalog/exposure`, `${WS}/pricing/market/${m}`, `${WS}/accounting/market/${m}`]) {
    const r = await http(who, 'GET', url);
    if (r.status !== 403) bad.push(`${who} ${url} -> ${r.status}`);
  }
  note(bad.length ? bad.join(' ; ') : '30 lectures croisées refusées (403)');
  // URL directe dans le navigateur : le hash CM ne doit pas afficher de données CM
  await page.goto(BASE + '/admin#page=pilot&market=CM&period=30');
  await page.waitForTimeout(3000);
  const t = await page.evaluate(() => document.body.innerText);
  note('navigateur #market=CM : ' + (/CM · Cameroun|Cameroun · XAF/.test(t) ? 'données CM AFFICHÉES' : 'pas de données CM'));
  expect(bad).toEqual([]);
  expect(t).not.toMatch(/Cameroun · XAF/);
  await page.goto(BASE + '/admin#page=pilot&market=KM&period=30');
});
test('J04 produit non exposé P04 et interdictions', async () => {
  const db = require('../../db');
  const { rows: [pr] } = await db.query(`SELECT id FROM products WHERE name LIKE '%(RM5712-P04)'`);
  const r = await http('lecteur_KM', 'PUT', `${MD}/markets/KM/catalog/exposure/${pr.id}`, { commercial_exposure: 'ENABLED' });
  note('lecteur tente d\'exposer P04 : ' + brief(r));
  expect(r.status).toBe(403);
});
const frameWithText = async (pg, re) => { for (let i = 0; i < 20; i++) { for (const x of pg.frames()) { if (x === pg.mainFrame()) continue; const t = await x.evaluate(() => document.body.innerText).catch(() => ''); if (re.test(t)) return x; } await pg.waitForTimeout(500); } return null; };
test('J01 fil rouge catalogue -> prix -> commande -> Hub -> relais -> remise -> finance', async () => {
  test.setTimeout(480000);
  const db = require('../../db');
  const steps = []; const blocked = [];
  const step = async (name, fn) => { console.log('[J01 START] '+name); try { const r = await fn(); steps.push(name + ' OK'); console.log('[J01 PASS] '+name); return r; } catch (e) { console.log('[J01 FAIL] '+name+' : '+String(e.message).split('\n')[0]); blocked.push(`${name} : ${String(e.message).split('\n').slice(0, 3).join(' ⏎ ').replace(/\x1b\[[0-9;]*m/g, '').slice(0, 420)}`); steps.push(name + ' KO'); return null; } };
  const me = await http('client', 'GET', '/api/auth/me');
  steps.push('client connecté par OTP ' + me.status);
  expect(me.status, 'client de test non connecté').toBe(200);
  // P02 (approvisionnement manuel Hub). La validation peut activer l'exposition ;
  // ne jamais masquer un produit uniquement pour fabriquer une preuve de clic.
  const p02 = await productRow('RM5712-P02');
  expect(p02, 'P02 absent de la chaîne Catalogue').toBeTruthy();
  await step('P02 prix local actif', async () => {
    const m = await managerPrepare('RM5712-P02', 9000, { forceExposure: false });
    expect(m.act.status).toBeLessThan(400);
  });
  await step('P02 exposition réelle (lecture API / UI / PG)', async () => {
    const exposure = await http('manager_KM', 'GET', MD + '/markets/KM/catalog/exposure');
    expect(exposure.status).toBe(200);
    const matches = (exposure.json.exposure || []).filter(row => row.product_id === p02.id);
    expect(matches, 'P02 absent ou ambigu dans la lecture marché').toHaveLength(1);
    expect(matches[0].commercial_exposure).toBe('ENABLED');
    expect(matches[0].decision_recorded).toBe(true);
    const { rows } = await db.query("SELECT e.commercial_exposure FROM product_market_exposure e JOIN markets m ON m.id=e.market_id WHERE e.product_id=$1 AND m.code='KM'", [p02.id]);
    expect(rows).toEqual([{ commercial_exposure: 'ENABLED' }]);
    const f = await openV43('catalog', 'Marchés & prix');
    const details = f.locator('details').filter({ has: f.locator('summary', { hasText: 'Autres actions' }) }).first();
    if (!(await details.getAttribute('open').catch(() => null))) {
      // Un attribut open vide signifie également que le détail est ouvert.
      if (!(await details.evaluate(el => el.open))) await details.locator('summary').click();
    }
    await expect(f.locator(`button[data-market-decision="disable"][data-product-id="${p02.id}"]`)).toBeVisible();
    await expect(f.locator(`button[data-market-decision="enable"][data-product-id="${p02.id}"]`)).toHaveCount(0);
    note('P02 exposé : décision API, PostgreSQL et action Masquer visible ; aucune mutation artificielle');
  });
  await step('P02 fiche publique', async () => { expect((await http('client', 'GET', `/api/products/${p02.id}?market=KM`)).status).toBe(200); });
  const p02Order = await step('P02 commande client', async () => {
    const o = await clientOrder('RM5712-P02', 9000);
    expect(o.order, `commande P02 ${o.status} ${o.code || ''}`).toBeTruthy();
    const { rows } = await db.query('SELECT product_id FROM order_items WHERE order_id=$1', [o.order.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].product_id).toBe(p02.id);
    note('J01 commande P02 ' + o.order.reference);
    return o.order;
  });
  // Le paiement cash précède le déclencheur d'achat (contrat purchasing).
  // Les deux gestes sont effectués sur la commande P02 exacte, jamais sur une commande de substitution.
  let po = null;
  if (p02Order) {
    const cash = await step('P02 encaissement relais (clic exact + PG)', async () => {
      const { rows } = await db.query("SELECT id,reference,relais_id,user_id,payment_status,payment_mode FROM orders WHERE id=$1", [p02Order.id]);
      expect(rows).toHaveLength(1);
      const order = rows[0];
      expect(order.reference).toBe(p02Order.reference);
      expect(order.payment_mode).toBe('cash_relais');
      const me = await http('relais_KM', 'GET', '/api/auth/me');
      expect(me.status).toBe(200);
      const before = await db.query('SELECT count(*)::int AS n FROM cash_collections WHERE order_id=$1', [order.id]);
      if (order.payment_status === 'paid') {
        expect(before.rows[0].n, 'paiement déjà attesté exactement une fois').toBe(1);
        note('P02 encaissement déjà acquis : aucune répétition');
        return true;
      }
      expect(order.payment_status).toBe('pending');
      expect(before.rows[0].n).toBe(0);
      const action = await require('../../scripts/recette/canonical/actors/v44-relay-cash').v44CashAction(rpage, {base: BASE, order, actor: {id: me.json.id || me.json.user?.id}});
      const endpoint = WS + '/operations/market/KM/orders/' + order.reference + '/confirm-cash';
      const [response] = await Promise.all([
        rpage.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === endpoint, {timeout: 30000}),
        action.click()
      ]);
      expect(response.status(), 'P02 confirm-cash').toBeLessThan(400);
      await expect.poll(async () => (await db.query("SELECT payment_status::text AS status FROM orders WHERE id=$1", [order.id])).rows[0].status).toBe('paid');
      const paid = await db.query("SELECT count(*)::int AS n FROM cash_collections WHERE order_id=$1", [order.id]);
      const controls = await db.query("SELECT count(*)::int AS n FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED'", [order.id]);
      expect(paid.rows[0].n).toBe(1);
      expect(controls.rows[0].n).toBe(1);
      await rpage.screenshot({path: path.join(OUT, 'J01-p02-cash.png')});
      note('P02 cash HTTP ' + response.status() + ', un encaissement et un contrôle confirmés en PG');
      return true;
    });
    if (cash) po = await step('P02 préparation PO humaine (clic exact + PG)', async () => {
      const readLines = async () => (await db.query(`SELECT pl.id,pl.purchase_order_id,pl.supplier_id,pl.procurement_hub_ref,pl.quantity,
        oi.product_id,oi.fulfillment_source::text AS fulfillment_source,s.name AS supplier_name,s.platform
        FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN suppliers s ON s.id=pl.supplier_id
        WHERE oi.order_id=$1 AND pl.cancelled_at IS NULL`, [p02Order.id])).rows;
      await expect.poll(async () => (await readLines()).length, {timeout: 60000, message: 'déclenchement automatique de la ligne P02 après cash'}).toBe(1);
      const [line] = await readLines();
      expect(line.product_id).toBe(p02.id);
      expect(line.fulfillment_source).toBe('IMPORT');
      expect(line.supplier_name).toBe('RM5712 Fournisseur WhatsApp');
      expect(line.platform).toBe('whatsapp');
      expect(Number(line.quantity)).toBe(1);
      if (!line.purchase_order_id) {
        const director = await actor('hub_director');
        try {
          const rights = await director.get('/api/hub/administration');
          expect(rights.ok()).toBe(true);
          expect((await rights.json()).viewer_grants.purchase_commitment).toBe(true);
        } finally { await director.dispose(); }
        const ctx = await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-hub_director.json')});
        try {
          const hp = await ctx.newPage();
          hp.setDefaultTimeout(15000); hp.setDefaultNavigationTimeout(20000);
          const response = await hp.goto(BASE+'/admin#page=pilot&market=KM&period=30');
          expect(response.headers()['x-admin-generation']).toBe('v44-r0');
          await hp.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}).click();
          await hp.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}).click();
          const frame = hp.frameLocator('iframe:visible');
          const purchases = frame.locator('[data-v44-purchase-preparation]');
          await purchases.locator('summary').click({timeout:25000});
          const prepare = purchases.locator(`[data-v44-prepare-order="${p02Order.id}"]`);
          await expect(prepare).toHaveCount(1);
          // N'autoriser que la préparation de la ligne exacte, sans exécution fournisseur.
          await hp.route('**/api/purchasing/po/prepare', route => {
            const req = route.request();
            let body; try { body = req.postDataJSON(); } catch (_) { body = null; }
            if (req.method() === 'POST' && body?.supplier_id === line.supplier_id &&
                body.procurement_hub_ref === line.procurement_hub_ref && Array.isArray(body.line_ids) &&
                body.line_ids.length === 1 && body.line_ids[0] === line.id && !body.execution_mode) return route.continue();
            return route.abort('blockedbyclient');
          });
          const [prepared] = await Promise.all([
            hp.waitForResponse(r => r.request().method()==='POST' && new URL(r.url()).pathname==='/api/purchasing/po/prepare', {timeout:30000}),
            prepare.click()
          ]);
          expect(prepared.status()).toBeLessThan(400);
          await hp.screenshot({path:path.join(OUT,'J01-p02-draft.png')});
          note('P02 préparation PO HTTP '+prepared.status());
        } finally { await ctx.close(); }
      }
      const [after] = await readLines();
      expect(after.id).toBe(line.id);
      expect(after.purchase_order_id).toBeTruthy();
      const { rows: peers } = await db.query(`SELECT po.id,po.status::text AS status,po.trigger_mode,oi.order_id,pl.id AS line_id
        FROM purchase_orders po JOIN purchase_lines pl ON pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL
        JOIN order_items oi ON oi.id=pl.order_item_id WHERE po.id=$1`, [after.purchase_order_id]);
      expect(peers).toHaveLength(1);
      expect(peers[0].order_id).toBe(p02Order.id);
      expect(peers[0].line_id).toBe(line.id);
      expect(peers[0].trigger_mode).not.toBe('auto');
      expect(peers[0].status).toBe('draft');
      note('P02 PO exclusive relue en PG : '+peers[0].id);
      return peers[0];
    });
  }
  // Parcours fournisseur humain : gestes natifs V44, une PO / une ligne / une commande.
  // Les preuves sont fictives et le serveur tourne avec les mocks locaux ; aucun envoi fournisseur.
  if (po) {
    const runPurchase = await step('P02 engagement, confirmation humaine et autorisation de règlement (V44 + PG)', async () => {
      const {rows:[line]} = await db.query("SELECT pl.id,pl.supplier_id,pl.product_sku_id,pl.quantity,pl.supplier_unit_price,pl.supplier_currency FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE pl.id=$1 AND pl.purchase_order_id=$2 AND oi.order_id=$3 AND oi.product_id=$4 AND pl.cancelled_at IS NULL",[po.line_id,po.id,p02Order.id,p02.id]);
      expect(line).toBeTruthy();
      expect(line.quantity).toBe(1);
      const dbUrl = new URL(process.env.DATABASE_URL);
      expect(['localhost','127.0.0.1']).toContain(dbUrl.hostname);
      expect(dbUrl.pathname).toBe('/komerce_rm5712');
      const director = await actor('hub_director');
      const rights = await director.get('/api/hub/administration');
      expect(rights.ok()).toBe(true);
      const grants = (await rights.json()).viewer_grants;
      expect(grants.purchase_commitment).toBe(true);
      expect(grants.supplier_payment).toBe(true);
      const me = await director.get('/api/auth/me');
      expect(me.ok()).toBe(true);
      const directorId = (await me.json()).id;
      await director.dispose();
      const ctx = await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-hub_director.json')});
      try {
        const hp = await ctx.newPage();
          hp.setDefaultTimeout(15000); hp.setDefaultNavigationTimeout(20000);
        hp.on('dialog',d=>d.accept());
        const prefix = '/api/purchasing/po/'+po.id;
        let allowed = null, writes = 0;
        let phase='dossier achat';
        const mark=label=>{phase=label; console.log('[J01 P02] '+label);};
        await hp.route('**/*', route => {
          const req=route.request(), url=new URL(req.url());
          if (url.origin!==BASE) return route.abort('blockedbyclient');
          if (['GET','HEAD','OPTIONS'].includes(req.method())) return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          if (allowed && req.method()==='POST' && url.pathname===allowed.path && writes===0 && allowed.valid(body)) {
            writes++;return route.continue();
          }
          if(url.pathname.startsWith(prefix+'/'))console.log('[J01 P02] POST refusé par garde : '+url.pathname.split('/').pop());
          return route.abort('blockedbyclient');
        });
        const post = async (tail, button, status, valid) => {
          mark(tail+' : clic');
          allowed={path:prefix+'/'+tail,valid}; writes=0;
          try {
            const [response]=await Promise.all([hp.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===allowed.path,{timeout:25000}),button.click()]);
            const json=await response.json().catch(()=>({}));
            expect(writes).toBe(1);
            expect(response.status(), tail+' '+String(json.code||json.error||'')).toBe(status);
            note('P02 '+tail+' HTTP '+response.status());
            mark(tail+' HTTP '+response.status());
            return json;
          } finally {allowed=null;}
        };
        const open = async (payment=false) => {
          mark(payment?'ouverture règlement':'ouverture dossier PO');
          // Une navigation hash-only renvoie null (même document). Relire réellement le shell.
          const res=(await hp.goto(BASE+'/admin',{waitUntil:'domcontentloaded'})) || await hp.reload({waitUntil:'domcontentloaded'});
          expect(res?.headers()['x-admin-generation']).toBe('v44-r0');
          await hp.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}).click();
          await hp.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}).click();
          const br=await hp.request.get('/api/hub/board?view=po');
          expect(br.ok()).toBe(true);
          const matches=(await br.json()).purchase_orders.filter(x=>x.id===po.id&&x.market==='KM');
          expect(matches).toHaveLength(1);
          const ref=JSON.stringify(matches[0].reference);
          const frame=hp.frameLocator('iframe:visible');
          const tab=frame.locator('[data-do="hub-tab-focus"][data-id='+ref+']');
          const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+ref+']');
          await tab.or(card).first().waitFor({state:'visible',timeout:20000});
          if(await tab.isVisible()){if(await tab.getAttribute('aria-current')!=='page')await tab.click();}
          else {await expect(card).toHaveCount(1);await card.click();}
          await frame.locator('[data-do="hub-tab-focus"][aria-current="page"][data-id='+ref+']').waitFor();
          if(payment) await frame.locator('#app [data-do="v14-purchase"][data-id='+ref+']').and(frame.getByRole('button',{name:'Achat · règlement à autoriser',exact:true})).click();
          const panel=frame.locator('#app [data-r1="purchase"]');
          await panel.waitFor({state:'visible',timeout:20000});
          return panel;
        };
        const getAuth=async type=>(await db.query("SELECT decided_by,amount,currency,proof_ref,octet_length(commitment_pdf) AS pdf_bytes FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type=$2",[po.id,type])).rows;
        const state=async()=> (await db.query("SELECT status::text AS status FROM purchase_orders WHERE id=$1",[po.id])).rows[0].status;
        expect(await state()).toBe('draft');
        expect(await getAuth('purchase_commitment')).toHaveLength(0);
        let panel=await open();
        mark('formulaire engagement');
        const budget=panel.locator('input[name="amount"]');
        const commitmentProof='RM5712-FICTIF-ENGAGEMENT-'+p02Order.reference;
        // Devis exact de la fixture qualifiée RM5712-P02 : 12,50 EUR, quantité 1.
        if(await budget.count()){
          await budget.fill('12.5');
          await panel.locator('input[name="currency"]').fill('EUR');
        }
        await panel.locator('#proof').fill(commitmentProof);
        await post('authorize-commitment',panel.locator('[data-do="engage"]'),201,body=>body?.proof_ref===commitmentProof);
        const commitment=await getAuth('purchase_commitment');
        expect(commitment).toHaveLength(1);
        expect(commitment[0].decided_by).toBe(directorId);
        expect(commitment[0].proof_ref).toBe(commitmentProof);
        expect(Number(commitment[0].amount)).toBeGreaterThan(0);
        expect(Number(commitment[0].pdf_bytes)).toBeGreaterThan(500);
        expect(await state()).toBe('draft');
        mark('engagement et PDF vérifiés PG');
        await hp.screenshot({path:path.join(OUT,'J01-p02-commitment.png'),timeout:10000});
        panel=await open();
        await post('submit',panel.locator('[data-do="v4-launch"]'),200,body=>!body||typeof body==='object');
        expect(await state()).toBe('notified');
        mark('PO notified vérifiée PG');
        panel=await open();
        const form=panel.locator('[data-purchasing-po='+JSON.stringify(po.id)+'] form[data-purchasing-confirm][data-qualified-manual-purchase]');
        await expect(form).toBeVisible({timeout:20000});
        const row=form.locator('[data-purchasing-confirm-line='+JSON.stringify(line.id)+']');
        await expect(row).toHaveCount(1);
        await expect(form.locator('[data-purchase-seller-label]')).toHaveValue('RM5712 Fournisseur WhatsApp');
        mark('lecture du devis qualifié non modifiable');
        const detailResponse=await hp.request.get(prefix,{timeout:15000});
        expect(detailResponse.ok()).toBe(true);
        const detail=await detailResponse.json();
        expect(detail.purchase_order.id).toBe(po.id);
        expect(detail.lines).toHaveLength(1);
        const quote=detail.lines[0];
        expect(quote.line_id).toBe(line.id);
        expect(quote.order_id).toBe(p02Order.id);
        expect(Number(quote.expected_unit_price)).toBe(12.5);
        expect(quote.supplier_currency).toBe('EUR');
        expect(quote.supplier_sku).toBeTruthy();
        expect(quote.supplier_unit_ref).toBeTruthy();
        await row.locator('[data-confirmed-quantity]').fill('1');
        const fixedPrice=row.locator('[data-confirmed-price]');
        await expect(fixedPrice).toHaveJSProperty('readOnly',true);
        expect(Number(await fixedPrice.inputValue())).toBe(Number(quote.expected_unit_price));
        // La devise est affichée par le serveur, pas saisissable sur un devis qualifié.
        await expect(row.locator('[data-confirmed-currency]')).toHaveCount(0);
        await expect(row).toContainText(quote.supplier_currency);
        const receiptProof='RM5712-FICTIF-ACHAT-'+p02Order.reference;
        await form.locator('[data-purchase-proof-ref]').fill(receiptProof);
        await form.locator('[data-qualified-purchase-channel]').selectOption('whatsapp');
        await post('confirm',form.locator('[data-workspace-action="confirm-po"]'),200,body=>body?.purchase_proof_ref===receiptProof&&body?.seller_supplier_id===line.supplier_id&&body?.channel==='whatsapp'&&body?.lines?.length===1&&body.lines[0].purchase_line_id===line.id&&body.lines[0].confirmed_quantity===1&&body.lines[0].confirmed_unit_price===Number(quote.expected_unit_price)&&body.lines[0].confirmed_currency===undefined);
        expect(await state()).toBe('confirmed');
        const {rows:exec}=await db.query("SELECT seller_supplier_id,channel,quantity,amount,currency,proof_ref FROM manual_purchase_executions WHERE purchase_order_id=$1",[po.id]);
        expect(exec).toHaveLength(1);
        expect(exec[0]).toMatchObject({seller_supplier_id:line.supplier_id,channel:'whatsapp',quantity:1,currency:'EUR',proof_ref:receiptProof});
        expect(Number(exec[0].amount)).toBe(12.5);
        mark('achat humain confirmé PG');
        await hp.screenshot({path:path.join(OUT,'J01-p02-human-purchase.png'),timeout:10000});
        panel=await open(true);
        const paymentProof='RM5712-FICTIF-REGLEMENT-'+p02Order.reference;
        const button=await require('../../scripts/recette/v44-r1-browser-controls').nativePaymentFields(hp,panel,{amount:12.5,proof_ref:paymentProof});
        await post('authorize-payment',button,201,body=>body?.proof_ref===paymentProof&&Number(body?.amount)===12.5&&body?.currency==='EUR');
        const paid=await getAuth('supplier_payment');
        expect(paid).toHaveLength(1);
        expect(paid[0]).toMatchObject({decided_by:directorId,currency:'EUR',proof_ref:paymentProof});
        expect(Number(paid[0].amount)).toBe(12.5);
        expect((await db.query('SELECT count(*)::int AS n FROM supplier_execution_payments WHERE purchase_order_id=$1',[po.id])).rows[0].n).toBe(0);
        mark('règlement autorisé PG, aucun paiement externe');
        await hp.screenshot({path:path.join(OUT,'J01-p02-payment-authorization.png'),timeout:10000});
        return line;
      } catch(e) { console.log('[J01 P02 FAIL] '+String(e.message).split('\n')[0]); throw e; } finally {await ctx.close();}
    });
    const received = runPurchase && await step('P02 réception physique au Hub (V44 + PG)', async () => {
      const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-hub.json')});
      try {
        const hp=await ctx.newPage();
        hp.setDefaultTimeout(15000); hp.setDefaultNavigationTimeout(20000);
        const res=await hp.goto(BASE+'/admin#page=pilot&market=KM&period=30');
        expect(res.headers()['x-admin-generation']).toBe('v44-r0');
        const board=await hp.request.get('/api/hub/board?view=po');
        expect(board.ok()).toBe(true);
        const pos=(await board.json()).purchase_orders.filter(p=>p.id===po.id&&p.market==='KM');
        expect(pos).toHaveLength(1);
        const available=await hp.request.get('/api/scans/hub/receivable');
        expect(available.ok()).toBe(true);
        const lines=(await available.json()).purchase_orders.filter(p=>p.purchase_order_id===po.id).flatMap(p=>p.lines).filter(l=>l.remaining_quantity>0);
        expect(lines).toHaveLength(1);
        expect(lines[0].product_sku_id).toBe(runPurchase.product_sku_id);
        expect(lines[0].remaining_quantity).toBe(1);
        await hp.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}).click();
        await hp.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}).click();
        const frame=hp.frameLocator('iframe:visible'), ref=JSON.stringify(pos[0].reference);
        await frame.getByRole('navigation',{name:'Dossiers ouverts'}).getByRole('button',{name:'Tableau',exact:true}).click();
        const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+ref+']');
        await expect(card).toHaveCount(1,{timeout:20000});await card.click();
        const panel=frame.locator('.receipt-work');
        const proof='RM5712-FICTIF-RECEPTION-'+p02Order.reference, packageRef='RM5712-PACKAGE-'+po.id;
        await panel.locator('[data-quality-reference]').fill(packageRef);
        await panel.locator('[data-quality-row="0"] input[value="good"]').check();
        await panel.locator('[data-quality-mode]').selectOption('MANUAL');
        await panel.locator('[data-quality-code]').fill(proof);
        await panel.locator('[data-quality-physical]').check();
        let writes=0;
        await hp.route('**/*',route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==BASE)return route.abort('blockedbyclient');
          if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          const item=body?.contents?.[0];
          if(req.method()==='POST'&&url.pathname==='/api/scans/hub/receive'&&writes===0&&body?.reference===packageRef&&body?.contents?.length===1&&item.purchase_order_id===po.id&&item.product_sku_id===runPurchase.product_sku_id&&item.quantity===1&&item.evidence_method==='MANUAL'&&item.evidence_ref===proof){writes++;return route.continue();}
          return route.abort('blockedbyclient');
        });
        const [response]=await Promise.all([hp.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/scans/hub/receive',{timeout:30000}),panel.locator('[data-do="receive-legacy"][data-id='+ref+']').click()]);
        expect(writes).toBe(1);
        expect(response.status()).toBeLessThan(300);
        const {rows:alloc}=await db.query("SELECT a.id,a.quantity::int AS quantity,a.order_item_id,u.state::text AS state,p.removed_at FROM hub_purchase_allocations a JOIN hub_physical_unit_placements p ON p.allocation_id=a.id AND p.operation_type='RECEIVE' JOIN hub_physical_units u ON u.id=p.physical_unit_id JOIN order_items oi ON oi.id=a.order_item_id WHERE a.order_id=$1 AND oi.product_id=$2",[p02Order.id,p02.id]);
        expect(alloc).toHaveLength(1);
        expect(alloc[0]).toMatchObject({quantity:1,state:'RECEIVED',removed_at:null});
        note('P02 réception physique et allocation exacte '+alloc[0].id);
        console.log('[J01 P02] réception Hub vérifiée PG');
        await hp.screenshot({path:path.join(OUT,'J01-p02-hub-receipt.png')});
        return alloc[0];
      }finally{await ctx.close();}
    });
    const departure = received && await step('P02 KOMBOX, étiquettes, fermeture et départ Hub (V44 + PG)', async () => {
      const {nativeDossier,nativePack,manualScan,articleScanPlan}=require('../../scripts/recette/v44-r1-browser-controls');
      const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-hub.json')});
      const api=WS+'/operations/market/KM';
      try {
        const hp=await ctx.newPage();hp.setDefaultTimeout(15000);hp.setDefaultNavigationTimeout(20000);
        const mark=label=>console.log('[J01 P02] '+label);
        let allowed=null,writes=0;
        await ctx.route('**/*',route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==BASE)return route.abort('blockedbyclient');
          if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          if(allowed&&req.method()==='POST'&&url.pathname===allowed.path&&writes===0&&allowed.valid(body,req)){writes++;return route.continue();}
          if(url.pathname.startsWith(api))mark('mutation refusée : '+url.pathname.split('/').pop());
          return route.abort('blockedbyclient');
        });
        const post=async(name,endpoint,button,valid)=>{
          mark(name+' : clic');allowed={path:endpoint,valid};writes=0;
          try{
            await expect(button).toHaveCount(1);await expect(button).toBeEnabled();
            const [r]=await Promise.all([ctx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint,timeout:25000}),button.click()]);
            const json=await r.json().catch(()=>({}));
            expect(writes).toBe(1);expect(r.status(),name+' '+String(json.code||json.error||'')).toBeLessThan(300);
            mark(name+' HTTP '+r.status());return json;
          }finally{allowed=null;}
        };
        const dossier=async()=>{const r=await hp.request.get('/api/hub/dossier?market=KM',{timeout:15000});expect(r.ok()).toBe(true);return r.json();};
        const res=await hp.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});
        expect(res.headers()['x-admin-generation']).toBe('v44-r0');
        await hp.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}).click();
        await hp.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}).click();
        const frame=hp.frameLocator('iframe:visible');
        const {rows:alloc}=await db.query("SELECT a.id AS allocation_id,a.quantity::int AS quantity,a.order_item_id,p.physical_unit_id AS receipt_unit_id FROM hub_purchase_allocations a JOIN hub_physical_unit_placements p ON p.allocation_id=a.id AND p.operation_type='RECEIVE' WHERE a.id=$1 AND a.order_id=$2 AND p.removed_at IS NULL",[received.id,p02Order.id]);
        expect(alloc).toHaveLength(1);expect(alloc[0].quantity).toBe(1);
        const allocation=alloc[0];
        const d=await dossier();
        const match=d.fillable.filter(x=>x.allocation_id===allocation.allocation_id&&x.purchase_order_id===po.id&&x.from_unit_id===allocation.receipt_unit_id);
        expect(match).toHaveLength(1);expect(Number(match[0].quantity)).toBe(1);
        const f=match[0], rail=f.effective_transport_rail, relay=f.relais_code, mode={SEA_STANDARD:'SEA',AIR_EXPRESS:'AIR'}[rail];
        expect(rail).toBe(require('../../services/hub-combox-destination-guard').effectiveRail(f.requested_transport_rail));
        expect(mode).toBeTruthy();expect(relay).toMatch(/^[A-Z0-9_-]+$/i);
        const group=['KM',relay,mode].join('|');
        const board=await hp.request.get('/api/hub/board?view=po');
        expect(board.ok()).toBe(true);
        const pos=(await board.json()).purchase_orders.filter(x=>x.id===po.id&&x.market==='KM');
        expect(pos).toHaveLength(1);
        const print=async(link,endpoint,alias,name)=>{
          mark(name);
          const http=ctx.waitForEvent('response',{predicate:r=>r.url()===BASE+endpoint&&r.request().method()==='GET',timeout:25000});
          const pop=ctx.waitForEvent('page',{timeout:25000});
          await link.click();
          const [preview,response]=await Promise.all([pop,http]);
          try{
            expect(response.status()).toBe(200);
            await preview.waitForLoadState('domcontentloaded');
            expect(preview.url()).toBe(BASE+endpoint);
            await expect(preview.locator('.ticket .alias')).toHaveText(alias);
            await expect(preview.locator('.ticket img.qr')).toHaveAttribute('src',/^data:image\/png;base64,/);
            expect(await preview.locator('body').innerText()).not.toContain(p02Order.reference);
          }finally{await preview.close();}
        };
        // Un atelier de destination n'est projeté qu'après émission de l'étiquette article.
        await frame.getByRole('navigation',{name:'Dossiers ouverts'}).getByRole('button',{name:'Tableau',exact:true}).click();
        const card=frame.locator('#app .board .ticket[data-do="open"][data-id='+JSON.stringify(pos[0].reference)+']');
        await expect(card).toHaveCount(1,{timeout:20000});await card.click();
        const issued=await post('édition étiquette article',api+'/labels/articles/'+allocation.allocation_id+'/issue',frame.locator('[data-c10="article-issue"][data-allocation='+JSON.stringify(allocation.allocation_id)+']'),b=>!!b&&Object.keys(b).length===0);
        expect(issued.type).toBe('ARTICLE');expect(issued.count).toBe(1);
        const {rows:labels}=await db.query("SELECT id::text AS label_id,short_alias,qr_value,allocation_id FROM hub_scan_labels WHERE allocation_id=$1 AND target_type='ARTICLE'",[allocation.allocation_id]);
        const scans=articleScanPlan({quantity:1,allocationId:allocation.allocation_id,aliases:issued.labels.map(x=>x.alias),labels});
        const scan=scans[0];
        await print(frame.locator('[data-c10="article-print"][data-allocation='+JSON.stringify(allocation.allocation_id)+']'),api+'/labels/articles/'+allocation.allocation_id+'/print?format=thermal',scan.alias,'étiquette article exacte');
        await expect.poll(async()=> (await dossier()).fillable.filter(row=>row.allocation_id===allocation.allocation_id&&Number(row.issued_label_count)===1).length,{timeout:15000}).toBe(1);
        mark('article étiqueté, ouverture atelier '+group);
        await nativePack(frame,hp,group);
        const created=(await post('création KOMBOX',api+'/boxes',frame.locator('[data-do="new-box"]'),(b,req)=>Object.keys(b||{}).length===1&&b.workshop?.relay===relay&&b.workshop?.rail===rail&&!!req.headers()['idempotency-key'])).physical_unit;
        expect(created?.id).toBeTruthy();expect(created?.reference).toBeTruthy();
        expect(d.boxes.some(x=>x.unit_id===created.id||x.reference===created.reference)).toBe(false);
        const boxRef=created.reference, boxId=created.id;
        const boxState=async()=> (await db.query("SELECT id,state,unit_type,gross_weight_kg FROM hub_physical_units WHERE id=$1 AND reference=$2",[boxId,boxRef])).rows;
        expect(await boxState()).toEqual([expect.objectContaining({id:boxId,state:'RECEIVED',unit_type:'MARKET_PARCEL'})]);
        const {rows:bl}=await db.query("SELECT short_alias,qr_value FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[boxId]);
        expect(bl).toHaveLength(1);expect(bl[0].qr_value).toMatch(/^KQ1_[A-F0-9]{32}$/);
        const boxQr=bl[0].qr_value;
        const printing=frame.locator('[data-wform="issueBoxLabel"]');
        await printing.locator('[name="target"]').selectOption('KM|'+boxId);
        await print(printing.locator('[data-print="boxes"]'),api+'/labels/boxes/'+boxId+'/print',bl[0].short_alias,'étiquette KOMBOX');
        const identify=async()=>{await manualScan(frame,hp);await frame.locator('#boxScan').fill(boxQr);await frame.locator('[data-do="identify-box"]').click();await expect(frame.locator('#toast')).toContainText('KOMBOX reconnue');};
        await identify();
        await manualScan(frame,hp,'#unitScan');await frame.locator('#unitScan').fill(scan.qr);
        await post('scan article dans KOMBOX',api+'/boxes/'+boxId+'/fill',frame.locator('[data-do="scan-unit"][data-id='+JSON.stringify(boxRef)+']'),b=>b?.from_unit_id===allocation.receipt_unit_id&&b.allocation_id===allocation.allocation_id&&Number(b.quantity)===1&&b.box_reference_scan===boxQr&&b.evidence_method==='SCAN'&&b.evidence_code===scan.qr);
        const {rows:placements}=await db.query("SELECT allocation_id,quantity::int AS quantity,operation_type,evidence_method FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL",[boxId]);
        expect(placements).toEqual([{allocation_id:allocation.allocation_id,quantity:1,operation_type:'REPACK',evidence_method:'SCAN'}]);
        const {rows:scanned}=await db.query("SELECT label_id,allocation_id FROM hub_scan_label_box_scans WHERE box_unit_id=$1 AND removed_at IS NULL",[boxId]);
        expect(scanned).toEqual([{label_id:scan.label_id,allocation_id:allocation.allocation_id}]);
        await expect(frame.locator('#toast')).toContainText('Enregistré par le serveur');
        await identify();
        await frame.locator('#weight').fill('0.7');await frame.locator('#sealChecked').check();
        const closed=await post('fermeture KOMBOX',api+'/boxes/'+boxId+'/close',frame.locator('[data-do="seal"][data-id='+JSON.stringify(boxRef)+']'),b=>b?.box_reference_scan===boxQr&&Number(b.weight_kg)===0.7);
        expect(closed.state).toBe('PACKED');expect((await boxState())[0].state).toBe('PACKED');
        await hp.screenshot({path:path.join(OUT,'J01-p02-kombox-packed.png'),timeout:10000});
        const afterPack=(await dossier()).boxes.filter(x=>x.unit_id===boxId&&x.reference===boxRef);
        expect(afterPack).toHaveLength(1);expect(afterPack[0].shipment_ref).toBeFalsy();
        expect(afterPack[0].contents).toHaveLength(1);
        expect(afterPack[0].contents[0].allocation_id).toBe(allocation.allocation_id);
        expect(Number(afterPack[0].contents[0].qty)).toBe(1);
        await nativeDossier(frame,hp,'ship:'+group);
        const opened=await post('constitution expédition',api+'/boxes/shipment',frame.locator('[data-c14="shipment-open"]'),b=>b&&b.reference===undefined&&Array.isArray(b.hub_unit_ids)&&b.hub_unit_ids.length===0&&Object.keys(b).length===1);
        const shipRef=opened.result?.reference;
        expect(shipRef).toMatch(/^EXP-\d{4}-\d{4,}$/);
        expect(opened.result.stage).toBe('hub_ready');
        const {rows:ships}=await db.query("SELECT id,reference,stage,hub_draft FROM international_shipments WHERE reference=$1",[shipRef]);
        expect(ships).toHaveLength(1);expect(ships[0]).toMatchObject({stage:'hub_ready',hub_draft:true});
        const shipId=ships[0].id;
        const select=frame.locator('[data-c14-select]');
        await select.locator('option[value='+JSON.stringify(shipRef)+']').waitFor({state:'attached'});
        if(await select.inputValue()!==shipRef)await select.selectOption(shipRef);
        await frame.locator('[data-c14-scan]').fill(boxQr);
        const linked=await post('rattachement KOMBOX',api+'/boxes/'+boxId+'/shipment',frame.locator('[data-c14="shipment-attach"]'),b=>b?.shipment_reference===shipRef&&Object.keys(b).length===1);
        expect(linked).toMatchObject({unit_id:boxId,shipment_id:shipId,shipment_reference:shipRef,already_attached:false});
        const {rows:links}=await db.query("SELECT shipment_id,physical_unit_id FROM international_shipment_hub_units WHERE shipment_id=$1",[shipId]);
        expect(links).toEqual([{shipment_id:shipId,physical_unit_id:boxId}]);
        await frame.locator('.dispatch-panel').first().getByText(boxRef,{exact:true}).waitFor({state:'visible',timeout:20000});
        await nativeDossier(frame,hp,'pack:all');
        await manualScan(frame,hp);await frame.locator('#boxScan').fill(boxQr);
        await post('vérification étiquette départ Hub',api+'/boxes/'+boxId+'/advance',frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(boxRef)+']'),b=>b?.to_state==='DISPATCHED'&&b.box_qr_scan===boxQr&&b.label_applied_confirmed===true);
        expect((await boxState())[0].state).toBe('DISPATCHED');
        const {rows:final}=await db.query("SELECT stage FROM international_shipments WHERE id=$1",[shipId]);
        expect(final).toEqual([{stage:'hub_ready'}]);
        const finalBox=(await dossier()).boxes.filter(x=>x.unit_id===boxId&&x.shipment_ref===shipRef);
        expect(finalBox).toHaveLength(1);expect(finalBox[0].state).toBe('DISPATCHED');
        mark('départ Hub vérifié PG (pas encore remise au transitaire)');
        await hp.screenshot({path:path.join(OUT,'J01-p02-hub-departure.png'),timeout:10000});
        return {boxId,boxRef,shipId,shipRef,allocationId:allocation.allocation_id,labelId:scan.label_id};
      }finally{await ctx.close();}
    });
    if(departure) note('P02 départ Hub exact '+departure.shipRef+' / '+departure.boxRef);
    const transported=departure && await step('P02 remise transitaire, prise en charge et transport (V44 + PG)',async()=>{
      const endpoint=WS+'/shipping-customs/market/KM/international/'+encodeURIComponent(departure.shipRef);
      const mark=label=>console.log('[J01 P02] '+label);
      const {rows:labels}=await db.query("SELECT id,short_alias FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",[departure.boxId]);
      expect(labels).toHaveLength(1);
      const alias=labels[0].short_alias;
      const stage=async()=> (await db.query("SELECT stage FROM international_shipments WHERE id=$1 AND reference=$2",[departure.shipId,departure.shipRef])).rows[0].stage;
      const custody=async type=>(await db.query("SELECT actor_id,proof_ref,label_id,box_unit_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND event_type=$2",[departure.shipId,type])).rows;
      const proof=key=>'RM5712-FICTIF-'+key+'-'+p02Order.reference;
      const shipActor=async(key,role,hub=false)=>{
        const req=await actor(key);let id;
        try{const me=await req.get('/api/auth/me');expect(me.ok()).toBe(true);const user=await me.json();expect(user.role).toBe(role);id=user.id;}finally{await req.dispose();}
        const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-'+key+'.json')});
        let allowed=null,count=0;
        try{
          await ctx.route('**/*',route=>{
            const req=route.request(),u=new URL(req.url());
            if(u.origin!==BASE)return route.abort('blockedbyclient');
            if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
            let body;try{body=req.postDataJSON()}catch(_){}
            if(allowed&&count===0&&req.method()==='POST'&&u.pathname===allowed.path&&require('node:util').isDeepStrictEqual(body,allowed.body)){count++;return route.continue();}
            if(u.pathname.startsWith(endpoint)){
              const fields=[...new Set([...Object.keys(body||{}),...Object.keys(allowed?.body||{})])];
              mark('mutation refusée : '+u.pathname.split('/').pop()+' ; champs divergents : '+fields.filter(k=>!require('node:util').isDeepStrictEqual(body?.[k],allowed?.body?.[k])).join(','));
            }
            return route.abort('blockedbyclient');
          });
          const hp=await ctx.newPage();hp.setDefaultTimeout(15000);hp.setDefaultNavigationTimeout(20000);
          const response=await hp.goto(BASE+'/admin'+(hub?'#'+new URLSearchParams({shippingMarket:'KM',shipment:departure.shipRef}):''),{waitUntil:'domcontentloaded'});
          expect(response?.headers()['x-admin-generation']).toBe('v44-r0');
          const caps=await hp.request.get('/api/market-delegation/session/capabilities');
          expect(caps.ok()).toBe(true);const cap=await caps.json();expect(cap.role).toBe(role);
          // Hub: accès contextuel au dossier exact, pas une destination de menu.
          expect(cap.destinations).toContain(hub?'hub':'shipping');
          expect((cap.markets||[]).map(m=>m.market_code)).toContain('KM');
          const journey=await hp.request.get(endpoint,{timeout:15000});
          expect(journey.status(),'lecture du dossier exact par '+role).toBe(200);
          expect((await journey.json()).shipment.reference).toBe(departure.shipRef);
          const market=hp.locator('#market');
          if(await market.isVisible()&&await market.inputValue()!=='KM')await market.selectOption('KM');
          const tab=hp.getByRole('button',{name:'Manifestes & preuves',exact:true});
          await tab.click();
          await expect(hp.getByRole('heading',{name:'Manifestes & preuves',exact:true})).toBeVisible();
          if(!hub){
            const reader=hp.locator('[data-wform="readJourney"]');
            const choice=reader.locator('select[name="reference"]');
            await expect(choice).toBeVisible();
            await expect(choice.locator('option[value='+JSON.stringify(departure.shipRef)+']')).toHaveCount(1,{timeout:15000});
            await choice.selectOption(departure.shipRef);
            await expect(choice).toHaveValue(departure.shipRef);
            mark('expédition exacte sélectionnée par le transitaire');
            await reader.locator('[data-w="readJourney"]').click();
          }
          await expect(hp.locator('[data-carrier-box='+JSON.stringify(departure.boxRef)+']')).toBeVisible({timeout:20000});
          const post=async(name,verb,kind,body,status)=>{
            mark(name+' : clic');
            const form=hp.locator('[data-wform='+JSON.stringify(kind)+']');
            await expect(form).toHaveCount(1);
            await expect(form.locator('[name="reference"]')).toHaveValue(departure.shipRef);
            for(const [field,value] of Object.entries(body)){
              const control=form.locator('[name='+JSON.stringify(field)+']');
              if(typeof value==='boolean')await control.setChecked(value);
              else if(['event_type','to_stage','transport_mode'].includes(field))await control.selectOption(value);
              else await control.fill(String(value));
            }
            allowed={path:endpoint+'/'+verb,body};count=0;
            try{
              const [res]=await Promise.all([ctx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===allowed.path,timeout:25000}),form.locator('[data-w='+JSON.stringify(kind)+']').click()]);
              const data=await res.json().catch(()=>({}));expect(count).toBe(1);expect(res.status(),name+' '+String(data.code||data.error||'')).toBe(status);
              expect(data.ok).toBe(true);expect(data.result).toBeTruthy();mark(name+' HTTP '+res.status());
              // Attendre le rafraîchissement du manifeste avant de saisir le prochain formulaire.
              if(verb==='box-scan')await expect(hp.locator('[data-carrier-box='+JSON.stringify(departure.boxRef)+'] [data-v44-event='+JSON.stringify(body.event_type)+']')).toContainText(body.proof_ref,{timeout:15000});
              if(verb==='transition')await expect(hp.locator('[data-v44-stage]')).toHaveAttribute('data-v44-stage',body.to_stage,{timeout:15000});
              if(verb==='tracking')await expect(hp.getByRole('region',{name:'Manifeste des KOMBOX'})).toContainText(body.tracking_reference,{timeout:15000});
              return data.result;
            }finally{allowed=null;}
          };
          return {ctx,hp,id,post};
        }catch(e){await ctx.close();throw e;}
      };
      const scan=async(actor,event_type,extra={})=>{
        const body={event_type,qr_code:alias,confirmed:true,proof_ref:proof(event_type),...extra};
        expect(await custody(event_type)).toHaveLength(0);
        const result=await actor.post(event_type,'box-scan','boxScan',body,201);
        expect(result).toMatchObject({confirmed:true,event_type,box_unit_id:departure.boxId,shipment_reference:departure.shipRef});
        expect(await custody(event_type)).toEqual([{actor_id:actor.id,proof_ref:body.proof_ref,label_id:labels[0].id,box_unit_id:departure.boxId}]);
      };
      const transition=async(actor,from,to,extra={})=>{
        expect(await stage()).toBe(from);
        const body={to_stage:to,proof_ref:proof(to),...extra};
        const result=await actor.post(to,'transition','transition',body,200);
        expect(result.reference).toBe(departure.shipRef);
        expect(await stage()).toBe(to);
        const {rows:events}=await db.query("SELECT actor_id,proof_ref FROM international_shipment_events WHERE shipment_id=$1 AND event_type='stage_changed' AND from_stage=$2 AND to_stage=$3",[departure.shipId,from,to]);
        expect(events).toEqual([{actor_id:actor.id,proof_ref:body.proof_ref}]);
      };
      const hub=await shipActor('hub','agent_hub',true);
      try{
        expect(await stage()).toBe('hub_ready');
        await scan(hub,'HUB_HANDOVER');
        await transition(hub,'hub_ready','handed_over',{forwarder_name:'RM5712 Transitaire fictif',transport_mode:'sea'});
        const {rows:parcels}=await db.query("SELECT p.status::text AS status,pi.qty_shipped FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id WHERE p.order_id=$1",[p02Order.id]);
        expect(parcels).toEqual([{status:'shipped',qty_shipped:1}]);
        await hub.hp.screenshot({path:path.join(OUT,'J01-p02-handover.png'),timeout:10000});
      }finally{await hub.ctx.close();}
      const carrier=await shipActor('transitaire_KM','agent_transitaire');
      try{
        expect(carrier.id).not.toBe(hub.id);
        await scan(carrier,'CARRIER_ACCEPTED');
        await transition(carrier,'handed_over','forwarder_received');
        const tracking={tracking_reference:'RM5712-TRK-'+p02Order.reference,container_reference:'RM5712-CONT-'+p02Order.reference,bill_of_lading_ref:'RM5712-BL-'+p02Order.reference,proof_ref:proof('tracking')};
        await carrier.post('tracking','tracking','tracking',tracking,200);
        const {rows:track}=await db.query("SELECT proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type='tracking_updated'",[departure.shipId]);
        expect(track).toEqual([{proof_ref:tracking.proof_ref,actor_id:carrier.id}]);
        await scan(carrier,'CARRIER_LOADED');
        await scan(carrier,'CARRIER_DEPARTED',{container_sealed:true});
        await transition(carrier,'forwarder_received','in_transit');
        await transition(carrier,'in_transit','arrived');
        await carrier.hp.screenshot({path:path.join(OUT,'J01-p02-arrived.png'),timeout:10000});
        mark('transport arrivé, quatre scans de garde contrôlés PG');
        return {...departure,stage:'arrived'};
      }finally{await carrier.ctx.close();}
    });
    if(transported) note('P02 arrivé, expédition exacte '+transported.shipRef);
    // Chaque mutation reste un vrai clic sur le dossier exact. Toutes les valeurs métier
    // sont lues indépendamment en PG; aucun writer SQL de contournement.
    const customsDone=transported && await step('P02 douane et acheminement local (V44 + PG)',async()=>{
      const endpoint=WS+'/shipping-customs/market/KM/international/'+encodeURIComponent(transported.shipRef);
      const mark=label=>console.log('[J01 P02] '+label);
      const shipment=async()=> (await db.query("SELECT stage,customs_shipment_id FROM international_shipments WHERE id=$1",[transported.shipId])).rows[0];
      const proof=key=>'RM5712-FICTIF-'+key+'-'+p02Order.reference;
      const open=async(key,role,hub=false)=>{
        const req=await actor(key);let id;
        try{const me=await req.get('/api/auth/me');expect(me.ok()).toBe(true);const user=await me.json();expect(user.role).toBe(role);id=user.id;}finally{await req.dispose();}
        const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-'+key+'.json')});
        let allowed=null,count=0;
        try{
          await ctx.route('**/*',route=>{
            const req=route.request(),u=new URL(req.url());
            if(u.origin!==BASE)return route.abort('blockedbyclient');
            if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
            let body;try{body=req.postDataJSON()}catch(_){}
            if(allowed&&count===0&&req.method()==='POST'&&u.pathname===allowed.path&&require('node:util').isDeepStrictEqual(body,allowed.body)){count++;return route.continue();}
            if(allowed&&u.pathname===allowed.path)mark('mutation douane refusée ; champs divergents : '+[...new Set([...Object.keys(body||{}),...Object.keys(allowed.body)])].filter(k=>!require('node:util').isDeepStrictEqual(body?.[k],allowed.body[k])).join(','));
            return route.abort('blockedbyclient');
          });
          const hp=await ctx.newPage();hp.setDefaultTimeout(15000);hp.setDefaultNavigationTimeout(20000);
          const response=await hp.goto(BASE+'/admin'+(hub?'#'+new URLSearchParams({shippingMarket:'KM',shipment:transported.shipRef}):''),{waitUntil:'domcontentloaded'});
          expect(response?.headers()['x-admin-generation']).toBe('v44-r0');
          if(hub){
            await hp.getByRole('button',{name:'Manifestes & preuves',exact:true}).click();
          }else{
            const market=hp.locator('#market');
            await market.locator('option[value="KM"]').waitFor({state:'attached'});
            if(await market.inputValue()!=='KM')await market.selectOption('KM');
            const domain=hp.getByRole('navigation',{name:'Domaines',exact:true}).getByRole('button',{name:'Opérations',exact:true});
            if(await domain.getAttribute('aria-current')!=='true')await domain.click();
            const nav=hp.getByRole('navigation',{name:'Rubriques du domaine',exact:true}).getByRole('button',{name:'Expéditions & douane',exact:true});
            if(await nav.getAttribute('aria-current')!=='page')await nav.click();
            await hp.getByRole('button',{name:'En douane',exact:true}).click();
            const reader=hp.locator('[data-wform="readJourney"]');
            const choice=reader.locator('select[name="reference"]');
            await expect(choice.locator('option[value='+JSON.stringify(transported.shipRef)+']')).toHaveCount(1,{timeout:15000});
            await choice.selectOption(transported.shipRef);
            await reader.locator('[data-w="readJourney"]').click();
          }
          await expect(hp.locator('[data-carrier-box='+JSON.stringify(transported.boxRef)+']')).toBeVisible({timeout:20000});
          const post=async(name,kind,url,body,fields,status)=>{
            mark(name+' : clic');
            const form=hp.locator('[data-wform='+JSON.stringify(kind)+']');
            await expect(form).toHaveCount(1);
            if(kind!=='createCustoms')await expect(form.locator('[name="reference"]')).toHaveValue(transported.shipRef);
            for(const [field,value] of Object.entries(fields)){
              const control=form.locator('[name='+JSON.stringify(field)+']');
              const tag=await control.evaluate(el=>el.tagName);
              if(await control.getAttribute('type')==='hidden')await expect(control).toHaveValue(String(value));
              else if(tag==='SELECT')await control.selectOption(String(value));
              else await control.fill(String(value));
            }
            allowed={path:url,body};count=0;
            try{
              const [res]=await Promise.all([ctx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===url,timeout:25000}),form.locator('[data-w='+JSON.stringify(kind)+']').click()]);
              const data=await res.json().catch(()=>({}));expect(count).toBe(1);expect(res.status(),name+' '+String(data.code||data.error||'')).toBe(status);
              expect(data.ok).toBe(true);expect(data.result).toBeTruthy();mark(name+' HTTP '+res.status());return data.result;
            }finally{allowed=null;}
          };
          return {ctx,hp,id,post};
        }catch(e){await ctx.close();throw e;}
      };
      expect(await shipment()).toMatchObject({stage:'arrived',customs_shipment_id:null});
      const admin=await open('centre','admin');
      try{
        const date=new Date().toISOString().slice(0,10);
        const created=await admin.post('création dossier douane','createCustoms',WS+'/shipping-customs/market/KM/customs/shipments',{shipment_date:date,cif_value_kmf:1000,parcel_refs:[]},{shipment_date:date,cif_value_kmf:1000},201);
        const ref=created.shipment?.reference;
        expect(typeof ref).toBe('string');expect(ref.length).toBeGreaterThan(0);
        const {rows:customs}=await db.query("SELECT id,reference,created_by,cif_value_kmf,status FROM customs_shipments WHERE reference=$1",[ref]);
        expect(customs).toHaveLength(1);expect(customs[0]).toMatchObject({reference:ref,created_by:admin.id,status:'pending'});expect(Number(customs[0].cif_value_kmf)).toBe(1000);
        await expect(admin.hp.locator('[data-wform="linkCustoms"] select[name="customs_reference"] option[value='+JSON.stringify(ref)+']')).toHaveCount(1,{timeout:20000});
        const link={customs_reference:ref,proof_ref:proof('customs-link')};
        await admin.post('rattachement douane','linkCustoms',endpoint+'/link-customs',link,link,200);
        expect(await shipment()).toMatchObject({stage:'arrived',customs_shipment_id:customs[0].id});
        await expect(admin.hp.locator('[data-wform="customsAmount"]')).toBeVisible({timeout:20000});
        const amount={amount_kmf:'0',proof_ref:proof('customs-amount')};
        await admin.post('constat droits et taxes fictifs','customsAmount',endpoint+'/customs-amount',amount,amount,200);
        const {rows:paid}=await db.query("SELECT status,customs_paid_kmf,declared_by FROM customs_shipments WHERE id=$1",[customs[0].id]);
        expect(paid[0]).toMatchObject({status:'declared',declared_by:admin.id});expect(paid[0].customs_paid_kmf).not.toBeNull();expect(Number(paid[0].customs_paid_kmf)).toBe(0);
        await expect(admin.hp.locator('[data-wform="transition"]')).toBeVisible({timeout:20000});
        const release={to_stage:'customs_released',proof_ref:proof('customs-release')};
        await admin.post('mainlevée','transition',endpoint+'/transition',release,release,200);
        expect(await shipment()).toMatchObject({stage:'customs_released',customs_shipment_id:customs[0].id});
        await expect(admin.hp.locator('[data-v44-stage]')).toHaveAttribute('data-v44-stage','customs_released',{timeout:20000});
        const {rows:events}=await db.query("SELECT event_type,actor_id,proof_ref FROM international_shipment_events WHERE shipment_id=$1 AND proof_ref=ANY($2::text[]) ORDER BY occurred_at,id",[transported.shipId,[link.proof_ref,amount.proof_ref,release.proof_ref]]);
        expect(events).toHaveLength(3);expect(events.every(e=>e.actor_id===admin.id)).toBe(true);
        await admin.hp.screenshot({path:path.join(OUT,'J01-p02-customs-release.png'),timeout:10000});
      }finally{await admin.ctx.close();}
      const hub=await open('hub','agent_hub',true);
      try{
        const local={to_stage:'local_delivery',proof_ref:proof('local-delivery')};
        await hub.post('acheminement local','transition',endpoint+'/transition',local,local,200);
        expect(await shipment()).toMatchObject({stage:'local_delivery'});
        const {rows:events}=await db.query("SELECT actor_id,proof_ref FROM international_shipment_events WHERE shipment_id=$1 AND event_type='stage_changed' AND to_stage='local_delivery'",[transported.shipId]);
        expect(events).toEqual([{actor_id:hub.id,proof_ref:local.proof_ref}]);
      }finally{await hub.ctx.close();}
      return transported;
    });
    const relayReceived=customsDone && await step('P02 réception relais : KOMBOX et article exacts (V44 + PG)',async()=>{
      const {articleCodesForShipment,planScans}=require('../../scripts/recette/canonical/relay-receipt-scan');
      const {rows:orders}=await db.query("SELECT o.id,o.relais_id,o.user_id,oi.id AS order_item_id FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN hub_purchase_allocations a ON a.order_item_id=oi.id WHERE o.id=$1 AND a.id=$2",[p02Order.id,customsDone.allocationId]);
      expect(orders).toHaveLength(1);const order=orders[0];
      const labels=await articleCodesForShipment(db,customsDone.shipId,order.relais_id);
      expect(labels).toHaveLength(1);expect(labels[0]).toMatchObject({order_item_id:order.order_item_id,box_unit_id:customsDone.boxId});
      const plan=planScans(labels);expect(plan.box.reference).toBe(customsDone.boxRef);expect(plan.codes).toHaveLength(1);
      const me=await http('relais_KM','GET','/api/auth/me');expect(me.status).toBe(200);const relayId=me.json.id||me.json.user?.id;
      const cap=await http('relais_KM','GET',MD+'/session/capabilities');expect(cap.status).toBe(200);expect(cap.json.role).toBe('agent_relais');expect(cap.json.relay.market_code).toBe('KM');
      const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-relais_KM.json')});
      const endpoint=WS+'/operations/market/KM/relay-shipments/'+encodeURIComponent(customsDone.shipRef)+'/receive';
      const proof='RM5712-FICTIF-RELAIS-'+p02Order.reference;
      const payload={scanned_labels:plan.codes,proof_ref:proof};
      let writes=0;
      try{
        await ctx.route('**/*',route=>{
          const req=route.request(),u=new URL(req.url());
          if(u.origin!==BASE)return route.abort('blockedbyclient');
          if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          if(writes===0&&req.method()==='POST'&&u.pathname===endpoint&&require('node:util').isDeepStrictEqual(body,payload)){writes++;return route.continue();}
          return route.abort('blockedbyclient');
        });
        const hp=await ctx.newPage();hp.setDefaultTimeout(15000);
        const resp=await hp.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});expect(resp?.headers()['x-admin-generation']).toBe('v44-r0');
        const frame=hp.frameLocator('#integrated-host iframe'),app=frame.locator('#app');
        await app.locator('.v43-nav').getByRole('button',{name:/^Réception & tri/}).click();
        const field=frame.locator('#phoneScan');
        if(!await field.isVisible())await frame.locator('[data-do="phone-toggle"]').click();
        const scan=async code=>{await field.fill(code);await field.press('Enter');};
        await scan(plan.box.code);await expect(frame.locator('#toast')).toContainText('KOMBOX reconnue');
        await scan(plan.codes[0]);await expect(app.getByText('1 / 1 scanné(s)',{exact:true})).toBeVisible();
        await frame.locator('#v43ReceiptProof').fill(proof);
        expect(await frame.locator('#v43ReceiptGap').isChecked()).toBe(false);
        const [response]=await Promise.all([ctx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint,timeout:25000}),frame.locator('[data-do="relay-finish"]').click()]);
        expect(writes).toBe(1);expect(response.status()).toBe(201);
        const result=(await response.json()).result;
        expect(result).toMatchObject({reference:customsDone.shipRef,stage:'relay_received',complete:true});
        expect(result.receipts).toHaveLength(1);expect(result.receipts[0]).toMatchObject({order_item_id:order.order_item_id,box_unit_id:customsDone.boxId,received:1});
        const {rows:receipts}=await db.query("SELECT order_item_id,box_unit_id,relais_id,expected_qty,received_qty,received_by,proof_ref,incident_id FROM international_shipment_relay_receipts WHERE shipment_id=$1",[customsDone.shipId]);
        expect(receipts).toEqual([{order_item_id:order.order_item_id,box_unit_id:customsDone.boxId,relais_id:order.relais_id,expected_qty:1,received_qty:1,received_by:relayId,proof_ref:proof,incident_id:null}]);
        const {rows:physical}=await db.query("SELECT o.status::text AS order_status,p.status::text AS parcel_status,pi.qty_shipped,pi.qty_received,pi.qty_collected FROM orders o JOIN parcels p ON p.order_id=o.id JOIN parcel_items pi ON pi.parcel_id=p.id WHERE o.id=$1",[order.id]);
        expect(physical).toEqual([{order_status:'available',parcel_status:'available',qty_shipped:1,qty_received:1,qty_collected:0}]);
        await expect(frame.locator('#toast')).toContainText('Enregistré par le serveur');
        await hp.screenshot({path:path.join(OUT,'J01-p02-relay-receipt.png'),timeout:10000});
        console.log('[J01 P02] réception relais HTTP 201, article disponible et non remis');
        return {...customsDone,order,relayId,articleCode:plan.codes[0]};
      }finally{await ctx.close();}
    });
    if(relayReceived)await step('P02 remise client : code personnel, scan exact, confirmation (V44 + PG)',async()=>{
      const c=relayReceived, endpoint='/api/pickup/client-session';
      const {rows:eligible}=await db.query("SELECT o.id AS order_id,oi.id AS order_item_id,SUM(pi.qty_received-pi.qty_collected)::int AS available FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN parcel_items pi ON pi.order_item_id=oi.id JOIN parcels p ON p.id=pi.parcel_id AND p.cancelled_at IS NULL AND p.status='available' WHERE o.user_id=$1 AND o.relais_id=$2 AND o.payment_status='paid' AND o.status NOT IN ('cancelled','refunded') GROUP BY o.id,oi.id HAVING SUM(pi.qty_received-pi.qty_collected)>0",[c.order.user_id,c.order.relais_id]);
      expect(eligible).toEqual([{order_id:c.order.id,order_item_id:c.order.order_item_id,available:1}]);
      const {rows:prior}=await db.query("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED') AND expires_at>now()",[c.order.user_id,c.order.relais_id]);
      expect(prior,'aucune session parasite avant délivrance du code').toHaveLength(0);
      // Code obtenu dans la session authentifiée du client fictif; jamais dans les logs ni les captures.
      const clientCtx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-client.json')});
      let credential,sid;
      try{
        let sent=0;
        await clientCtx.route('**/*',route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==BASE)return route.abort('blockedbyclient');
          if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          if(sent===0&&req.method()==='POST'&&url.pathname===endpoint+'/credential'&&require('node:util').isDeepStrictEqual(body,{relais_id:c.order.relais_id})){sent++;return route.continue();}
          return route.abort('blockedbyclient');
        });
        const cp=await clientCtx.newPage();cp.setDefaultTimeout(15000);
        await cp.goto(BASE+'/boutique/?market=KM',{waitUntil:'domcontentloaded'});
        await cp.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]').click();
        const card=cp.locator('#k-track-view [data-withdrawal-relay='+JSON.stringify(c.order.relais_id)+']');
        await expect(card).toHaveCount(1,{timeout:20000});
        const [res]=await Promise.all([clientCtx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint+'/credential',timeout:25000}),card.locator('button.k-withdrawal-action').click()]);
        if(res.status()!==201||sent!==1)throw Error('RM5712_CREDENTIAL_NOT_ISSUED');
        credential=(await res.json()).code;
        if(!/^[A-HJ-NP-Z2-9]{8}$/.test(credential||''))throw Error('RM5712_CREDENTIAL_FORMAT');
        const hash=require('node:crypto').createHash('sha256').update(credential).digest('hex');
        const {rows:issued}=await db.query("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[c.order.user_id,c.order.relais_id,hash]);
        if(issued.length!==1)throw Error('RM5712_CREDENTIAL_SCOPE');sid=issued[0].id;
      }catch(_){throw Error('RM5712_P02_CREDENTIAL_UI_RECONCILE');}finally{await clientCtx.close();}
      const ctx=await browser.newContext({viewport:{width:1440,height:900},storageState:path.join(OUT,'.session-relais_KM.json')});
      let allowed=null,sent=0,phase='ouverture écran';
      try{
        await ctx.route('**/*',route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin!==BASE)return route.abort('blockedbyclient');
          if(['GET','HEAD','OPTIONS'].includes(req.method()))return route.continue();
          let body;try{body=req.postDataJSON()}catch(_){}
          if(allowed&&sent===0&&req.method()==='POST'&&url.pathname===allowed.path&&require('node:util').isDeepStrictEqual(body,allowed.body)){sent++;return route.continue();}
          return route.abort('blockedbyclient');
        });
        const hp=await ctx.newPage();hp.setDefaultTimeout(15000);
        await hp.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});
        const frame=hp.frameLocator('#integrated-host iframe'),app=frame.locator('#app');
        await app.locator('.v43-nav').getByRole('button',{name:/^Remise client/}).click();
        await expect(frame.locator('#pickupActive')).toHaveCount(0);
        const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:p02Order.reference,exact:true})});
        await expect(card).toHaveCount(1);await card.locator('[data-do="pickup-open"]').click();
        const post=async(tail,body,gesture)=>{
          allowed={path:endpoint+tail,body};sent=0;
          try{
            const [r]=await Promise.all([ctx.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint+tail,timeout:25000}),gesture()]);
            if(r.status()!==200||sent!==1)throw Error('RM5712_PICKUP_HTTP_'+r.status());
            return r.json();
          }finally{allowed=null;}
        };
        phase='autorisation retrait';
        const code=frame.locator('#pickupCode');if(await code.getAttribute('type')!=='password')throw Error('RM5712_PICKUP_UNMASKED');
        await code.fill(credential);
        const opened=await post('/open',{credential},()=>frame.locator('[data-do="pickup-auth"]').click());
        credential=null;
        if(opened.sessionId!==sid||opened.orders?.length!==1||opened.orders[0].reference!==p02Order.reference)throw Error('RM5712_PICKUP_OPEN_SCOPE');
        await expect(frame.locator('#pickupActive')).toContainText('Retrait autorisé');
        phase='scan article';
        const scanner=frame.locator('#phoneScan');if(!await scanner.isVisible())await frame.locator('[data-do="phone-toggle"]').click();
        await scanner.fill(c.articleCode);
        const scanned=await post('/'+sid+'/scan',{code:c.articleCode},()=>scanner.press('Enter'));
        if(scanned.refused!==false||scanned.orders?.length!==1||scanned.orders[0].reference!==p02Order.reference||Number(scanned.orders[0].scanned)!==1)throw Error('RM5712_PICKUP_SCAN_SCOPE');
        const {rows:items}=await db.query("SELECT order_id,order_item_id,label_id,scanned_by FROM pickup_client_session_items WHERE session_id=$1",[sid]);
        expect(items).toEqual([{order_id:c.order.id,order_item_id:c.order.order_item_id,label_id:c.labelId,scanned_by:c.relayId}]);
        phase='confirmation';
        const finish=frame.locator('[data-do="pickup-finish"]');await expect(finish).toBeEnabled();
        const result=await post('/'+sid+'/confirm',{},()=>finish.click());
        if(result.success!==true||result.orders?.length!==1||result.orders[0].order_id!==c.order.id||result.orders[0].units!==1)throw Error('RM5712_PICKUP_CONFIRM_SCOPE');
        const {rows:session}=await db.query("SELECT status,opened_by,user_id,relais_id FROM pickup_client_sessions WHERE id=$1",[sid]);
        expect(session).toEqual([{status:'CONSUMED',opened_by:c.relayId,user_id:c.order.user_id,relais_id:c.order.relais_id}]);
        const {rows:scans}=await db.query("SELECT scanned_by,pickup_method,pickup_relais_id FROM scans WHERE order_id=$1 AND step='collected'",[c.order.id]);
        expect(scans).toEqual([{scanned_by:c.relayId,pickup_method:'PICKUP_CODE',pickup_relais_id:c.order.relais_id}]);
        await expect(frame.locator('#pickupActive')).toHaveCount(0,{timeout:20000});
        console.log('[J01 P02] remise client confirmée, session consommée, scan exact PG');
      }catch(_){throw Error('RM5712_P02_PICKUP_RECONCILE phase '+phase);}finally{credential=null;await ctx.close();}
    });
  }
  // Ne pas substituer P01 pour obtenir un vert J01.
  // Aucun vert si la chaîne physique et l'encaissement exact ne sont pas prouvés.
  if (p02Order) await step('P02 continuité physique et financière', async () => {
    const {rows:[state]}=await db.query("SELECT o.status::text AS status,o.payment_status::text AS payment_status,(SELECT count(*)::int FROM cash_collections cc WHERE cc.order_id=o.id) AS cash_count,(SELECT count(*)::int FROM cash_confirmation_controls cc WHERE cc.order_id=o.id AND cc.state='CONFIRMED') AS cash_confirmed FROM orders o WHERE o.id=$1",[p02Order.id]);
    expect(state).toMatchObject({status:'collected',payment_status:'paid',cash_count:1,cash_confirmed:1});
    const {rows:physical}=await db.query("SELECT p.status::text AS status,pi.qty_shipped,pi.qty_received,pi.qty_collected FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id WHERE p.order_id=$1",[p02Order.id]);
    expect(physical).toEqual([{status:'collected',qty_shipped:1,qty_received:1,qty_collected:1}]);
    const finance=await http('manager_KM','GET',WS+'/accounting/market/KM');
    expect(finance.status).toBe(200);
    const f=await openV43('cash');
    await expect(f.locator('body')).toContainText('Encaissements nets attestés');
    note('P02 remis : '+p02Order.reference+' ; paiement attesté une seule fois ; Finance KM consultable');
    console.log('[J01 P02] clôture physique et encaissement exact réconciliés PG ; Finance KM lue');
  });
  note(steps.join(' | '));
  expect(blocked, 'étapes bloquantes J01 : ' + blocked.join(' || ')).toEqual([]);
});
test('J02 vente sur stock local P01, parcours distinct', async () => {
  test.setTimeout(240000);
  const db = require('../../db');
  const steps = []; const blocked = [];
  const step = async (name, fn) => { try { const r = await fn(); steps.push(name + ' OK'); return r; } catch (e) { blocked.push(name + ' : ' + String(e.message).split('\n')[0]); return null; } };
  // P01 est une commande distincte, jamais une preuve du fil rouge J01.

  const p01 = await productRow('RM5712-P01');
  const ord = await step('P01 prix + commande client (stock local)', async () => {
    await managerPrepare('RM5712-P01', 7000);
    const o = await clientOrder('RM5712-P01', 7000); expect(o.order, `commande P01 ${o.status} ${o.code || ''} ${JSON.stringify(o.json).slice(0, 120)}`).toBeTruthy(); return o.order;
  });
  if (ord) {
    await step('relais : encaissement par clic exact (V44 + PG)', async () => {
      const {rows}=await db.query("SELECT id,reference,relais_id,user_id,payment_status,payment_mode FROM orders WHERE id=$1",[ord.id]);
      expect(rows).toHaveLength(1);
      const order=rows[0];expect(order.reference).toBe(ord.reference);expect(order.payment_mode).toBe('cash_relais');
      expect(order.payment_status).toBe('pending');
      const count=async()=> (await db.query("SELECT (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS cash,(SELECT count(*)::int FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED') AS confirmed",[ord.id])).rows[0];
      expect(await count()).toEqual({cash:0,confirmed:0});
      const me=await http('relais_KM','GET','/api/auth/me');expect(me.status).toBe(200);
      const action=await require('../../scripts/recette/canonical/actors/v44-relay-cash').v44CashAction(rpage,{base:BASE,order,actor:{id:me.json.id||me.json.user?.id}});
      const endpoint=WS+'/operations/market/KM/orders/'+order.reference+'/confirm-cash';
      const [resp]=await Promise.all([rpage.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===endpoint,{timeout:30000}),action.click()]);
      expect(resp.status(),'P01 confirm-cash').toBeLessThan(400);
      await expect.poll(async()=> (await db.query("SELECT payment_status::text AS status FROM orders WHERE id=$1",[ord.id])).rows[0].status).toBe('paid');
      expect(await count()).toEqual({cash:1,confirmed:1});
      console.log('[J02 P01] encaissement exact HTTP '+resp.status()+' ; une seule collecte et un contrôle confirmé PG');
    });
    await step('relais : réception physique du stock local (V44 + PG)', async () => {
      // Stock local : aucune distribution Hub ni mutation de colis artificielle.
      const {rows:[o]} = await db.query('SELECT payment_status::text AS payment_status FROM orders WHERE id=$1',[ord.id]);
      expect(o.payment_status).toBe('paid');
      await rpage.goto(BASE+'/admin');
      await rpage.reload({waitUntil:'domcontentloaded'});
      const f = await frameWithText(rpage,/Encaissements/); expect(f).toBeTruthy();
      await f.getByText(/Réception & tri/).first().click();
      const card = f.locator('[data-v44-local-receipt='+JSON.stringify(ord.reference)+']');
      await expect(card).toHaveCount(1,{timeout:20000});
      await card.locator('[data-local-proof]').check();
      await card.locator('[data-local-note]').fill('RM5712 P01 réception physique fictive');
      const [r] = await Promise.all([
        rpage.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/orders/'+ord.id+'/local-relay-receipt',{timeout:20000}),
        card.locator('[data-do="relay-local-receipt"]').click()
      ]);
      expect(r.status()).toBe(200);
      await expect(card).toHaveCount(0,{timeout:20000});
      note('P01 local-relay-receipt '+r.status()+' ; retrait de la file de réception');
      await rpage.screenshot({path:path.join(OUT,'J02-p01-receipt.png')});
    });
    await step('remise client : code de retrait puis scan de l\'article (clics du poste relais)', async () => {
      let phase='initialisation';
      try {
      const { rows: [rl] } = await db.query(`SELECT id FROM relais WHERE name = 'RM5712 Relais KM'`);
      const cr = await A.client.post('/api/pickup/client-session/credential', { data: { relais_id: rl.id }, failOnStatusCode: false });
      expect(cr.status(), 'code de retrait client').toBeLessThan(300);
      const cred = (await cr.json()).code;
      await rpage.bringToFront();
      await rpage.goto(BASE+'/admin');
      await rpage.reload({waitUntil:'domcontentloaded'});
      const f = await frameWithText(rpage, /Remise client/); expect(f).toBeTruthy();
      await f.getByText(/Remise client/).first().click();
      await expect(f.locator('#pickupActive'), 'session de remise parasite').toHaveCount(0);
      const card = f.locator('.relay-order-card').filter({ has: f.getByRole('heading', { name: ord.reference, exact: true }) });
      await expect(card, 'commande P01 exacte absente du poste relais ; aucune autre remise ne sera ouverte').toHaveCount(1);
      phase='préparation de la commande exacte';
      await card.locator('[data-do="pickup-open"]').click();
      await expect(f.locator('#pickupActive')).toBeVisible();
      await f.locator('#pickupCode').fill(cred);
      phase='ouverture session';
      const [o] = await Promise.all([rpage.context().waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/pickup/client-session/open',timeout:30000}), f.locator('#pickupActive [data-do="pickup-auth"]').click()]);
      note('client-session/open ' + o.status()); expect(o.status(), 'ouverture de session').toBeLessThan(400);
      const opened = await o.json();
      await expect(f.locator('#pickupActive')).toContainText('Retrait autorisé');
      expect(opened.sessionId).toBeTruthy();
      const sid=opened.sessionId;
      phase='sélection unité P01';
      const exactOrders = (opened.orders || []).filter(order=>order.reference===ord.reference);
      expect(exactOrders).toHaveLength(1);
      const exact = exactOrders[0];
      // Le code client peut autoriser plusieurs commandes : ne sélectionner que l'unité de P01.
      if (exact.reference_version===2) {
        const units=(exact.article_references||[]).filter(unit=>unit.local_unit===true&&unit.selected===false);
        expect(units,'unité locale exacte P01').toHaveLength(1);
        const unit = units[0].article_reference;
        expect(unit.slice(0,-2)+'00').toBe(ord.reference);
        const button = f.locator('[data-do="pickup-attest-local"][data-id='+JSON.stringify(unit)+']');
        const [scan]=await Promise.all([
          rpage.context().waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/pickup/client-session/'+sid+'/scan',timeout:30000}),
          button.click()
        ]);
        expect(scan.status()).toBeLessThan(400);
        const result=await scan.json();
        const matched=result.orders.find(order=>order.reference===ord.reference);
        expect(matched.article_references.find(u=>u.article_reference===unit).selected).toBe(true);
        expect(result.orders.filter(order=>order.reference!==ord.reference).every(order=>Number(order.scanned||0)===0)).toBe(true);
        note('P01 attestation de remise de l’unité '+unit);
      } else {
        const {rows: parcels}=await db.query('SELECT reference FROM parcels WHERE order_id=$1',[ord.id]);
        expect(parcels).toHaveLength(1);
        await f.getByText('Activer le scanner').first().click();
        await f.locator('#phoneScan').fill(parcels[0].reference);
        const [scan]=await Promise.all([
          rpage.context().waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/pickup/client-session/'+sid+'/scan',timeout:30000}),
          f.locator('[data-do="phone-submit"]:visible').click()
        ]);
        expect(scan.status()).toBeLessThan(400);
        const result=await scan.json();
        expect(result.orders.filter(order=>order.reference!==ord.reference).every(order=>Number(order.scanned||0)===0)).toBe(true);
      }
      phase='confirmation de la remise';
      const finish=f.locator('#pickupActive [data-do="pickup-finish"]');
      await expect(finish).toBeEnabled({timeout:20000});
      const [cf] = await Promise.all([rpage.context().waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/pickup/client-session/'+sid+'/confirm',timeout:30000}),finish.click()]);
      note('confirm remise ' + cf.status()); expect(cf.status(), 'confirmation de remise').toBeLessThan(400);
      await expect.poll(async()=> (await db.query('SELECT status::text AS status FROM orders WHERE id=$1',[ord.id])).rows[0].status).toMatch(/^(collected|delivered|completed)$/);
      } catch(e) { throw new Error('P01 phase '+phase+' : '+String(e.message).split('\n')[0]); }
    });
    await step('effets financiers : encaissement attesté relu côté Finance, commande remise', async () => {
      const { rows: [o2] } = await db.query('SELECT status, payment_status FROM orders WHERE id = $1', [ord.id]);
      note(`statut commande ${o2.status} / paiement ${o2.payment_status}`);
      const fin = await http('manager_KM', 'GET', `${WS}/accounting/market/KM`);
      expect(fin.status).toBe(200);
      const u = await openV43('cash');
      note('Finance KM : ' + ((await u.locator('body').innerText()).replace(/\s+/g, ' ').match(/Encaissements nets attestés[^A-Za-z]{0,30}/) || ['non lu'])[0]);
      expect(['delivered', 'collected', 'completed'], 'commande non remise au client').toContain(o2.status);
    });
  }
  note(steps.join(' | '));
  expect(blocked, 'étapes bloquantes J02 : ' + blocked.join(' || ')).toEqual([]);
  // Contrôle de disponibilité conservé dans le même identifiant J02.
  const { rows: [pr] } = await db.query(`SELECT id, stock FROM products WHERE name LIKE '%(RM5712-P01)'`);
  note('stock P01 en base : ' + pr.stock);
  const r = await http('client', 'GET', `/api/local-stock/availability?product_id=${pr.id}&market=KM`);
  note('disponibilité locale : ' + brief(r) + ' ' + JSON.stringify(r.json).slice(0, 140));
  expect(r.status).toBe(200);
});
test('J03 incident de disponibilité P03 et escalade', async () => {
  const c = await p03Incident();
  expect(c.dispute, 'incident P03 non déclenchable : ' + (c.error || '')).toBeTruthy();
  note(`commande P03 ${c.order.reference} ; litige ${String(c.dispute.id).slice(0, 8)}`);
  const l = await http('manager_KM', 'GET', `${MD}/markets/KM/client-cases/disputes`);
  expect(JSON.stringify(l.json)).toContain(c.dispute.id);
  const f = await openV43('clients');
  note('litige visible à l\'écran Clients : ' + /Litiges clients/.test(await f.locator('body').innerText()));
  // Escalade : le remboursement relève de l'autorité centrale, le responsable ne peut pas le décider.
  const refund = await http('manager_KM', 'PUT', `${MD}/markets/KM/client-cases/disputes/${c.dispute.id}`, { status: 'resolved', resolution: 'Remboursement demandé', refund_kmf: 6000 });
  note('remboursement par le responsable : ' + brief(refund));
  expect(refund.status, 'le remboursement ne doit pas être décidable par le responsable').toBeGreaterThanOrEqual(400);
  const ac = await http('manager_KM', 'GET', '/api/admin/action-center/market/KM');
  note('centre d\'actions : ' + (JSON.stringify(ac.json).includes(c.order.reference) ? 'signal rattaché à la commande P03' : 'aucun signal rattaché à l\'incident P03 (le litige client n\'alimente pas le centre d\'actions)'));
});
test('J06 réception, remise et suivi par le relais (acteur relais)', async () => {
  const caps = await http('relais_KM', 'GET', MD + '/session/capabilities');
  note('session relais : ' + brief(caps) + ' relay=' + JSON.stringify(caps.json && caps.json.relay).slice(0, 120));
  expect(caps.status).toBe(200);
  const r = await http('relais_KM', 'POST', `${WS}/operations/market/KM/parcels/RM5712-X/receive`, {});
  note('réception colis inexistant par agent relais : ' + brief(r));
  expect([401, 403]).not.toContain(r.status);
  expect(caps.json.relay, 'agent relais sans relais rattaché dans la projection de session').toBeTruthy();
});
