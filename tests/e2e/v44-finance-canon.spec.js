/**
 * @e2e v44-finance-canon.spec.js
 * @feature dashboard
 * @brief Finance V44 en supervision : trois onglets, tous les gestes en rubriques, compteurs serveur, assistant sans écriture.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { mount, workspace, ORIGIN } = require('./pixel-v43/app-eco-finance');
const geste = (page, name) => page.locator('[data-geste="' + name + '"]:visible');
async function open(page, options) {
  await mount(page, 'finance', options);
  await page.goto(ORIGIN + '/dashboards/v43/finance/index.html?v44_shell=1');
  await expect(geste(page, 'finance.onglet.situation')).toHaveAttribute('aria-current', 'page');
}
const rubrics = page => page.locator('.km-rubrics button').evaluateAll(nodes => nodes.map(node => node.dataset.geste));

test('Direction : trois onglets et tous les gestes, sans menu caché ni écriture', async ({ page }) => {
  const writes = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page, { role: 'admin', writes });
  await expect(page.locator('.tabs button')).toHaveText(['Situation', 'Trésorerie', 'Journal & rapprochement']);
  await expect(page.getByText('Autres actions')).toHaveCount(0);
  await geste(page, 'finance.onglet.tresorerie').click();
  expect(await rubrics(page)).toEqual(['finance.garde', 'finance.valider', 'finance.remises', 'finance.reglements', 'finance.remboursements', 'finance.psp', 'finance.factures-gerer', 'finance.contre-ecritures']);
  for (const name of await rubrics(page)) {
    await expect(async () => { await geste(page, name).click(); await expect(geste(page, name)).toHaveAttribute('aria-current', 'page', { timeout: 500 }); }).toPass();
    await expect(page.locator('[data-v44-finance-content]')).not.toBeEmpty();
  }
  // Un poste qui relit ses preuves refuse le changement d'onglet jusqu'à la fin de la lecture.
  await expect(async () => { await geste(page, 'finance.onglet.journal').click(); await expect(geste(page, 'finance.onglet.journal')).toHaveAttribute('aria-current', 'page', { timeout: 500 }); }).toPass();
  expect(await rubrics(page)).toEqual(['finance.rapprochements', 'finance.journal', 'finance.clotures']);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('Responsable : aucun geste central ; la politique de caisse suit son droit', async ({ page }) => {
  const memberships = extra => [{ market_code: 'KM', capabilities: ['finance.read', ...extra] }];
  await open(page, { role: 'market_operator', memberships: memberships([]) });
  await geste(page, 'finance.onglet.tresorerie').click();
  const plain = await rubrics(page);
  for (const name of ['finance.psp', 'finance.factures-gerer', 'finance.contre-ecritures', 'finance.politique']) expect(plain).not.toContain(name);
  await open(page, { role: 'market_operator', memberships: memberships(['cash_control.policy.manage']) });
  await geste(page, 'finance.onglet.tresorerie').click();
  expect(await rubrics(page)).toContain('finance.politique');
});
test('Situation : les accès reprennent les compteurs du serveur et ouvrent le bon dossier', async ({ page }) => {
  const model = code => { const data = workspace(code); return { ...data, summary: { ...data.summary, transfers_to_act: 2, holders_overdue: 1 } }; };
  await open(page, { role: 'admin', workspaces: { CM: model('CM'), KM: model('KM') } });
  await expect(page.locator('.km-access').first()).toContainText('Transferts à traiter');
  await page.locator('#market').selectOption('KM');
  await expect(page.locator('.km-access').first().locator('strong')).toHaveText('2');
  await geste(page, 'commun.assistant').click();
  await expect(page.locator('.km-assistant')).toContainText('Traiter les transferts (2)');
  await geste(page, 'commun.assistant.suite').click();
  await expect(geste(page, 'finance.valider')).toHaveAttribute('aria-current', 'page');
  await expect(geste(page, 'finance.valider')).toBeFocused();
});
