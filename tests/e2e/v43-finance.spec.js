/**
 * @e2e v43-finance.spec.js
 * @feature dashboard
 * @brief Finance & comptabilité V43 (/dashboards/v43/finance/) : lectures seules (workspace accounting, journal, règlements, refacturation, PSP) ; refus par rôle
 * (agent relais : journal/PSP/règlements « Non disponible » ; rôle non habilité : accès refusé ; marché hors délégation sans appel) ; aucune écriture, aucun calcul.
 * Parité pixel contre la page Finance de la référence gelée : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mount, seedWorkspace } = require('./pixel-v43/app-eco-finance');
const { compare, compareRegion } = require('./pixel-v42/diff');

const REF = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = process.env.V43_PIXEL_OUT || path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const FROZEN = '2026-11-30T09:00:00.000Z';
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}#main>.notice:first-child,#main>.footer{display:none!important}'; // bandeau « MAQUETTE INTÉGRÉE » et pied de gouvernance : annotations de la maquette, absentes du front
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
const tab = async (page, label) => {
  if (label === 'Journal & pièces' || label.startsWith('Détail')) {
    await page.locator('#other-actions details > summary').click();
    await page.locator('details button[data-tab="' + label + '"]').click();
  } else await page.locator('.tabs button', { hasText: label }).click();
};

for (const financePosting of [true, false]) {
  test('Finance depuis /admin : ' + (financePosting ? 'file centrale et journal' : 'journal délégué sans règlement'), async ({ page }) => {
    const reads = [], writes = [], assets = [];
    page.on('request',req=>{if(/\/dashboards\/canonical\/js\/finance-(?:journal|accounting)-workspace\.js$/.test(new URL(req.url()).pathname)) assets.push(req.url());});
    await mount(page, 'finance', {
      role: 'finance', entry: '/admin', markets: ['KM', 'CM'], reads, writes,
      caps: { financePosting, financeMarkets: ['KM'] },
    });
    await expect(page).toHaveURL(/\/admin$/);
    const frame = page.frameLocator('iframe[title="Finance & comptabilité"]');
    const queue = frame.getByRole('heading', { name: 'Règlements fournisseurs — Finance centrale' });
    await expect(frame.locator('#main .tabs')).toBeVisible();
    expect(assets).toEqual([]);
    expect(reads.some(url => url.includes('/finance-queue'))).toBe(false);
    const supplier = frame.locator('details[data-v43-finance-legacy="supplier"]');
    if (financePosting) {
      await expect(supplier).not.toHaveAttribute('open','');
      await supplier.locator('summary').click();
      await expect(queue).toBeVisible();
      expect(assets).toHaveLength(1);
      const count = reads.filter(url=>url.includes('/finance-queue')).length;
      await supplier.locator('summary').click();
      await expect(queue).not.toBeVisible();
      await supplier.locator('summary').click();
      await expect(queue).toBeVisible();
      expect(reads.filter(url=>url.includes('/finance-queue'))).toHaveLength(count);
      expect(assets).toHaveLength(1);
    } else await expect(supplier).toHaveCount(0);
    await frame.locator('#other-actions details > summary').click();
    await frame.getByRole('button', { name: 'Journal & pièces', exact: true }).click();
    await expect(frame.getByRole('heading', { name: 'Mouvements', exact: true })).toBeVisible();
    await expect(frame.getByText('REC-1', { exact: true })).toBeVisible();
    expect(reads.some(url => url.includes('/market/KM/journal/movements'))).toBe(true);
    expect(reads.some(url => url.includes('/accounting/market/CM'))).toBe(false);
    expect(reads.some(url => url.includes('/finance-queue'))).toBe(financePosting);
    expect(writes).toEqual([]);
  });
}

test('Finance : les remises historiques ne chargent leur contrôleur et autorité que sur ouverture explicite', async ({ page }) => {
  const reads=[], writes=[], assets=[];
  page.on('request',req=>{if(new URL(req.url()).pathname.endsWith('/finance-accounting-workspace.js')) assets.push(req.url());});
  await mount(page,'finance',{role:'admin',reads,writes});
  await expect(page.locator('#main')).toContainText('Flux financiers');
  await page.locator('#other-actions details > summary').click();
  await page.locator('#other-actions button[data-tab="Gérer les remises"]').click();
  const panel=page.locator('details[data-v43-finance-legacy="custody"]');
  await expect(panel).toBeVisible();
  expect(assets).toEqual([]);
  expect(reads.some(url=>url.includes('/custody/actions'))).toBe(false);
  await panel.locator('summary').click();
  await expect(panel).toContainText('Garde non disponible ou accès refusé.');
  expect(assets).toHaveLength(1);
  expect(reads.some(url=>url.includes('/custody/actions'))).toBe(true);
  expect(writes).toEqual([]);
});

test('admin : synthèse, journal, pièces, garde, règlements, PSP, rapprochements, refacturation ; aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mount(page, 'finance', { role: 'admin', writes, reads });
  await expect(page.locator('#main')).toContainText('Flux financiers');
  await tab(page, 'Journal & pièces'); await expect(page.locator('#main')).toContainText('Encaissement client'); await expect(page.locator('#main')).toContainText('REC-1');
  await tab(page, 'À valider'); await expect(page.locator('#main')).toContainText('PAY-1');
  await tab(page, 'Garde cash'); await expect(page.locator('#main')).toContainText('Mouvements de garde'); await expect(page.locator('#main')).toContainText('DEP-1');
  await tab(page, 'Détail de la garde'); await expect(page.locator('#main')).toContainText('Agent 1'); await expect(page.locator('#main')).toContainText('Signaux de garde'); await expect(page.locator('#main')).toContainText('En retard');
  await tab(page, 'PSP'); await expect(page.locator('#main')).toContainText('K-80'); await expect(page.locator('#main')).not.toContainText('example.test'); await tab(page, 'Détail PSP'); await expect(page.locator('#main')).toContainText('Montant PSP EUR');
  await tab(page, 'Rapprochements'); await expect(page.locator('#main')).toContainText('Concordant'); await tab(page, 'Détail des rapprochements'); await expect(page.locator('#main')).toContainText('Rapprochement du cash');
  await tab(page, 'Factures internes Hub'); await expect(page.locator('#main')).toContainText('Consulter la refacturation'); await tab(page, 'Détail de la refacturation'); await expect(page.locator('#main')).toContainText('19');
  await tab(page, 'Clôtures & exports');
  await expect(page.locator('#main')).toContainText('Aucune clôture comptable autonome attestée');
  await expect(page.locator('#main')).toContainText('Un rapprochement concordant ne vaut pas clôture');
  const journal = page.locator('#main form[action="/api/admin/workspaces/accounting/market/CM/journal/movements"]');
  await expect(journal.locator('input[name="format"]')).toHaveValue('csv');
  await expect(journal.getByRole('button', { name: 'Exporter le journal CSV' })).toBeVisible();
  const group = page.locator('#main form[action="/api/admin/finance/export"]');
  await expect(group.locator('input[name="scope"]')).toHaveValue('global');
  await expect(group.getByRole('button', { name: 'Synthèse commerciale PDF · groupe' })).toBeVisible();
  expect(writes).toEqual([]);
});
test('PSP : ouverture de l\u2019écran = aucune lecture stripe-proofs ; l\u2019onglet PSP en demande une seule page (mois courant), admin seul', async ({ page }) => {
  const reads = [];
  await mount(page, 'finance', { role: 'admin', reads });
  await expect(page.locator('#main')).toContainText('Flux financiers');
  const proofs = () => reads.filter(u => u.startsWith('/api/admin/finance/stripe-proofs'));
  expect(proofs()).toEqual([]);
  await tab(page, 'PSP'); await expect(page.locator('#main')).toContainText('K-80');
  await expect(page.locator('#main')).toContainText('Base comptable historique');
  await expect(page.locator('#main')).toContainText('n’est pas le montant natif du marché');
  await tab(page, 'Rapprochements'); await tab(page, 'PSP');
  expect(proofs().length).toBeGreaterThanOrEqual(1);
  expect(new Set(proofs()).size).toBe(1);
  const params = new URL(proofs()[0], 'https://fixture.invalid').searchParams;
  expect([...params.keys()].sort()).toEqual(['limit','market','month','page','year']);
  expect(params.get('month')).toMatch(/^\d{1,2}$/);
  expect(params.get('year')).toMatch(/^\d{4}$/);
  expect(params.get('page')).toBe('1'); expect(params.get('limit')).toBe('25');
  expect(params.get('market')).toBe('CM');
});
test('PSP : un responsable marché n\u2019émet aucune lecture stripe-proofs', async ({ page }) => {
  const reads = [];
  await mount(page, 'finance', { role: 'market_operator', markets: ['CM'], memberships: [{ market_code: 'CM', capabilities: ['finance.read'] }], reads });
  await expect(page.locator('#main')).toContainText('Flux financiers');
  await tab(page, 'PSP'); await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
  expect(reads.filter(u => u.includes('stripe-proofs'))).toEqual([]);
});
test('agent relais : cash de son marché ; journal, règlements, PSP et refacturation « Non disponible », sans appel', async ({ page }) => {
  const reads = [];
  await mount(page, 'finance', { role: 'agent_relais', reads, relay: { relais_id: 'r1', name: 'Relais AJ01', market_code: 'KM' } });
  await expect(page.locator('#main')).toContainText('Flux financiers');
  for (const t of ['Journal & pièces', 'À valider', 'PSP', 'Détail de la refacturation']) { await tab(page, t); await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible(); }
  expect(reads.filter(u => !u.includes('capabilities'))).toEqual(['/api/admin/workspaces/accounting/market/KM']);
});
test('responsable marché : marché portant finance.read seul ; marché hors délégation absent du sélecteur', async ({ page }) => {
  await mount(page, 'finance', { role: 'market_operator', markets: ['CM', 'KM'], memberships: [{ market_code: 'CM', capabilities: ['finance.read'] }, { market_code: 'KM', capabilities: ['operations.read'] }] });
  await expect(page.locator('#market')).toHaveCount(0); // un seul marché : pastille de contexte de la référence, pas de sélecteur
  await expect(page.locator('#main .heading .pill').first()).toContainText('CM');
});
test('rôle non habilité (agent Hub) : accès refusé', async ({ page }) => {
  const reads = [];
  await mount(page, 'finance', { role: 'agent_hub', reads });
  await expect(page.locator('[data-v43-denied]')).toBeVisible();
  expect(reads.filter(u => !u.includes('capabilities'))).toEqual([]);
});
test('lecture refusée : « Non disponible », jamais de valeur ni de conformité', async ({ page }) => {
  await mount(page, 'finance', { role: 'admin', deny: { prefix: '/api/admin/workspaces/accounting/' } });
  await tab(page, 'Garde cash'); await expect(page.locator('#main section.panel', { hasText: 'Garde cash' }).locator('[data-projection="non-projete"]').first()).toBeVisible();
  await tab(page, 'Synthèse');
  await expect(page.locator('#main .v4-kpi [data-projection="non-projete"]')).toBeVisible();
  await tab(page, 'Rapprochements'); await expect(page.locator('#main')).not.toContainText('Concordant');
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
for (const t of ['Synthèse', 'Garde cash', 'PSP', 'Rapprochements', 'Factures internes Hub']) {
  test('parité pixel finance/' + t, async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
      await pm.evaluate(() => { role = 'admin'; market = 'KM'; page = 'cash'; tab = ''; render(); });
      // Même montant et même devise que la référence ; aucune conversion ni valeur inventée.
      const literal = await pm.locator('[data-kpi="cash"] .value').first().textContent();
      const parts = /^([\d\s\u202f\u00a0]+)\s+(KMF|XAF|EUR)$/.exec(literal.trim());
      if (!parts) throw new Error('KPI Finance littéral non reconnu');
      // Seed de la maquette : nom du marché, état initial de la garde (aucune remise) et références PSP littérales ; aucun montant inventé.
      const marketName = await pm.evaluate(() => markets.KM[0]);
      const pspLiteral = await pm.evaluate(() => { const t = tab; tab = 'PSP'; render(); const rows = [...document.querySelectorAll('#main tbody tr')].map(tr => [...tr.children].map(td => td.textContent)); tab = t; render(); return rows; });
      const proofs = { month: 11, year: 2026, count: pspLiteral.length, page: 1, limit: 25, total_count: pspLiteral.length, total_pages: 1, total_eur: null, total_kmf: null, transactions: pspLiteral.map(r => ({ komerce_reference: r[0], stripe_status: r[2], amount_eur: null, amount_kmf: null, stripe_amount_eur: null, created_at: null })) };
      const financeModels = { KM: { customer_cash: { available: true, native_net: [{ currency: parts[2], total: parts[1].replace(/\s/g, '') }], coverage: 'DOCUMENTED_SUBTOTAL' } } };
      await pa.clock.setFixedTime(new Date(FROZEN)); await mount(pa, 'finance', { role: 'admin', markets: ['KM'], financeModels, workspaces: { KM: seedWorkspace('KM', marketName) }, proofs });
      await pa.locator('.tabs button').first().waitFor();
      await pm.locator('#main .tabs button', { hasText: new RegExp('^' + t.replace(/[&]/g, '.')) }).click(); await pa.locator('.tabs button', { hasText: t }).click();
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
      const r = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, 'finance--' + t.replace(/[^\w]+/g, '-') + '.diff.png'));
      const contenu = t === 'Synthèse' ? await compareRegion(pm, pa, ':nth-match(#main .grid:has([data-kpi="cash"]), 1)', path.join(OUT, 'finance--synthese-indicateurs.diff.png')) : null;
      results.push({ id: 'finance/' + t, statut: 'mesuré', verdict: 'écart à qualifier', ...r, ...(contenu ? { contenu } : {}) });
    } finally { await c1.close(); await c2.close(); }
  });
}
test.afterAll(() => {
  if (!process.env.PIXEL_V43 || !results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'parite.json'); let prev = { resultats: [] };
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* premier relevé */ }
  const ids = new Set(results.map(r => r.id));
  fs.writeFileSync(file, JSON.stringify({ ...prev, resultats: prev.resultats.filter(r => !ids.has(r.id)).concat(results) }, null, 2));
});

test('Finance B4 : disposition compacte des champs réels sans règlement ni perte de saisie', async ({ page }) => {
  const writes = [];
  await mount(page, 'finance', {
    role: 'finance', entry: '/admin', markets: ['KM'], writes,
    caps: { financePosting: true, financeMarkets: ['KM'] },
    supplierPayments: [{
      id: '11111111-1111-4111-8111-111111111111', purchase_order_id: 'po-1',
      supplier_name: 'Fournisseur test', payment_ref: 'PAY-1', currency: 'USD',
      expected_amount: '12.00', recorded_amount: '0', commitment_proof: 'C',
      authorization_proof: 'A', can_record: true,
    }],
  });
  const frame = page.frameLocator('iframe[title="Finance & comptabilité"]');
  await frame.locator('details[data-v43-finance-legacy="supplier"] summary').click();
  const form = frame.locator('[data-finance-supplier-settlement]');
  await expect(form).toBeVisible();
  await expect(form.locator('input, select')).toHaveCount(8);
  await form.locator('[name="proof_ref"]').fill('BANK-LOCAL-TEST');
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(form).toHaveCSS('display', 'grid');
    await expect(form.locator('[name="proof_ref"]')).toHaveValue('BANK-LOCAL-TEST');
    const inside = await form.evaluate(node => {
      const b = node.getBoundingClientRect();
      return [...node.querySelectorAll('input, select, button')].every(control => {
        const a = control.getBoundingClientRect();
        return a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1 && a.height >= 40;
      });
    });
    expect(inside).toBe(true);
  }
  expect(writes).toEqual([]);
});
