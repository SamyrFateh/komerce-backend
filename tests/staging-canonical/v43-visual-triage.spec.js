/**
 * @komerce-arch-lite
 * @role live-staging-v43-visual-triage
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Capturer chaque destination et onglet V43 servis par staging, par profil, en lecture seule, pour le triage visuel contre la maquette gelée.
 * @impact-areas dashboard, staging-only
 * @test-kind e2e @test-runner playwright @test-requires staging
 */
'use strict';
const fs = require('fs'), path = require('path');
const { test } = require('@playwright/test');
const ORIGIN = process.env.E2E_STAGING_BASE_URL || 'https://komerce-backend-production.up.railway.app';
const ROOT = path.resolve('test-results/staging-chromium/evidence/v43-triage');
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'x';
const pathname = u => { try { const x = new URL(u, ORIGIN); return x.origin === ORIGIN ? x.pathname : null; } catch { return null; } };

test('V43 staging : triage visuel lecture seule par profil', async ({ page }, info) => {
  const role = info.project.name.replace(/-(mobile|desktop)$/, '');
  const dir = path.join(ROOT, role); fs.mkdirSync(dir, { recursive: true });
  const out = { role, version: null, shots: [], blockedWrites: [], jsErrors: [], apiErrors: [], legacyAssets: [] };
  const save = () => fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(out, null, 2));
  // Lecture seule stricte : toute requête non GET vers staging est bloquée, hormis la connexion.
  await page.context().route('**/*', route => {
    const r = route.request(), url = new URL(r.url());
    if (url.origin !== ORIGIN) return route.continue();
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.method()) || (r.method() === 'POST' && url.pathname === '/api/auth/login')) return route.continue();
    out.blockedWrites.push({ method: r.method(), path: url.pathname });
    return route.abort('blockedbyclient');
  });
  page.on('pageerror', e => out.jsErrors.push(String(e.message).slice(0, 160)));
  page.context().on('response', r => {
    const p = pathname(r.url());
    if (!p) return;
    if (p.startsWith('/api/') && r.status() >= 400) out.apiErrors.push({ api: p, status: r.status() });
    if (/^\/dashboards\/(canonical|admin|v42)\//.test(p)) out.legacyAssets.push(p);
  });
  const v = await page.request.get('/health/version').catch(() => null);
  out.version = v && v.ok() ? ((await v.json().catch(() => ({}))).commit || null) : null;
  const prefix = 'E2E_' + role.toUpperCase() + '_';
  const email = process.env[prefix + 'EMAIL'], password = process.env[prefix + 'PASSWORD'];
  if (!email || !password) { save(); throw Error('Identité staging absente : ' + role); }
  await page.goto('/login.html?next=%2Fadmin', { waitUntil: 'domcontentloaded' });
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#btn-submit').click();
  await page.waitForURL(u => u.pathname !== '/login.html', { timeout: 20000 });
  await page.waitForTimeout(4000);
  let n = 0;
  const shoot = async (name) => {
    n += 1;
    const file = String(n).padStart(3, '0') + '-' + slug(name) + '.png';
    const frame = page.locator('iframe:visible').first();
    let h = 900;
    if (await frame.count()) {
      const f = await frame.elementHandle().then(e => e.contentFrame()).catch(() => null);
      if (f) h = await f.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)).catch(() => 900);
      const top = await frame.boundingBox().then(b => (b ? b.y : 0)).catch(() => 0);
      await page.setViewportSize({ width: 1440, height: Math.min(Math.max(900, Math.ceil(top + h + 8)), 5000) });
      await page.waitForTimeout(600);
    }
    await page.screenshot({ path: path.join(dir, file), fullPage: true });
    out.shots.push({ file, name, url: pathname(page.url()), frame: await frame.getAttribute('src').catch(() => null) });
    await page.setViewportSize({ width: 1440, height: 900 });
    save();
  };
  await shoot('entree');
  const domains = page.locator('#km-global-navigation .km-domains button');
  const nd = await domains.count();
  for (let i = 0; i < nd; i++) {
    const d = domains.nth(i), dname = (await d.innerText()).trim();
    await d.click(); await page.waitForTimeout(2500);
    const dests = page.locator('#nav .km-destinations button');
    const nn = Math.max(1, await dests.count());
    for (let j = 0; j < nn; j++) {
      let label = dname;
      if (await dests.count()) { const b = dests.nth(j); label = dname + ' · ' + (await b.innerText()).trim(); await b.click(); }
      await page.waitForTimeout(4000);
      await shoot(label);
      // Onglets internes : navigation d'affichage uniquement (les écritures restent bloquées).
      const f = await page.locator('iframe:visible').first().elementHandle().then(e => e && e.contentFrame()).catch(() => null);
      if (!f) continue;
      const tabs = f.locator('.tabs button:visible, .tabs .tab:visible, [role="tab"]:visible');
      const nt = Math.min(await tabs.count(), 10);
      for (let k = 1; k < nt; k++) {
        const t = tabs.nth(k), tname = (await t.innerText().catch(() => '')).trim().split('\n')[0];
        if (!tname) continue;
        await t.click({ timeout: 5000 }).catch(() => null);
        await page.waitForTimeout(2500);
        await shoot(label + ' · ' + tname);
      }
    }
  }
  save();
});
