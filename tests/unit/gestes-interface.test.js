/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const registry = JSON.parse(read('governance/gestes-interface.json'));
const unique = list => [...new Set(list)].sort();
const found = (file, pattern) => unique([...read(file).matchAll(pattern)].map(match => match[1]));

// Un geste retiré d'un écran, ou ajouté sans être déclaré, fait échouer ce test.
test('Finance : chaque rubrique et chaque onglet a son empreinte déclarée', () => {
  const { RUBRICS, supervisionSections } = require('../../scripts/v43-front/finance-views.js');
  const sections = supervisionSections({ role: 'admin', market: 'KM', rights: { central: true, journal: true }, workspace: {}, caps: {} });
  expect(unique([...Object.values(RUBRICS).map(([geste]) => geste), ...sections.map(section => 'finance.onglet.' + section.id), 'finance.politique.enregistrer']))
    .toEqual(unique(registry.finance));
  expect(read('public/dashboards/v43/finance/cash-policy-actions.js')).toContain('data-geste="finance.politique.enregistrer"');
});
test('Fiche universelle et assistant : empreintes du code et du registre identiques', () => {
  expect(found('public/dashboards/v44/bridge/to-validate.js', /'(fiche\.[a-z-]+)'/g)).toEqual(unique(registry.fiche));
  expect(found('public/dashboards/v43/v43-assistant.js', /'(commun\.[a-z.]+)'/g)).toEqual(unique(registry.commun));
});
test('Atelier économique : chaque action du poste est déclarée, clôture comprise', () => {
  const source = read('public/dashboards/canonical/js/pricing-economic-cockpit.js');
  const act = source.slice(source.indexOf('function act(a){'), source.indexOf("host.addEventListener('click',e=>{const b=e.target.closest('[data-action]')"));
  const actions = [...act.matchAll(/case '([a-z]+)'/g)].map(match => 'eco.' + match[1]);
  expect(registry.eco).toEqual(expect.arrayContaining(actions));
  expect(registry.eco.filter(name => !name.startsWith('eco.onglet.') && !['eco.costs', 'eco.activity', 'eco.profit'].includes(name))).toEqual(unique(actions));
  expect(registry.eco).toContain('eco.evidence');
});
test('Stock du responsable : un onglet par registre, déclaré', () => {
  expect(found('public/dashboards/v44/bridge/r0.js', /'(stock\.onglet\.[a-z-]+)'/g)).toEqual(unique(registry.stock));
});
test('Bureau du responsable Hub : chaque geste est déclaré', () => {
  expect(found('public/dashboards/v44/bridge/hub-desk.js', /'(hub\.[a-z-]+)'/g)).toEqual(unique(registry.hub));
});
test('empreintes uniques et bien formées', () => {
  const all = ['commun', 'finance', 'stock', 'fiche', 'eco', 'hub'].flatMap(key => registry[key]);
  expect(new Set(all).size).toBe(all.length);
  for (const name of all) expect(name).toMatch(/^(commun|finance|stock|fiche|eco|hub)(\.[a-z-]+)+$/);
});
