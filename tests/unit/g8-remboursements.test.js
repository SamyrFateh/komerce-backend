'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const views = require('../../scripts/v43-front/finance-views');
const desk = require('../../services/refund-desk-service');

test('aucun identifiant ni code technique n’est demandé ou montré', () => {
  const js = read('public/js/refund-desk.js'), html = read('public/g8-remboursements.html');
  for (const source of [js.replace(/randomUUID/g, ''), html]) expect(source).not.toMatch(/UUID|SHA|empreinte|PSP|sandbox|flag|minor|N26|N27|\bF1\b|\bF2\b/);
  expect(html).toContain('/js/refund-desk.js'); expect(read('public/dashboards/v43/finance/index.html')).toContain('/js/refund-desk.js');
  expect(fs.existsSync(path.join(__dirname, '../../public/js/g8-remboursements.js'))).toBe(false);
});
test('poste Finance : direction et relais borné seulement ; finance déléguée exclue', () => {
  const relay = { role: 'agent_relais', caps: { role: 'agent_relais', destinations: ['cash'] }, workspace: { relayScoped: true } };
  expect(views.refundEligible(relay)).toBe(true); expect(views.refundWorkspace(relay)).toContain('id="g8-list"'); expect(views.refundWorkspace(relay)).not.toContain('g6-sav-compensation');
  expect(views.refundEligible({ ...relay, workspace: null })).toBe(false); expect(views.refundEligible({ role: 'finance', caps: { role: 'finance', destinations: ['cash'] } })).toBe(false);
  expect(views.refundWorkspace({ role: 'admin', caps: { role: 'admin', destinations: ['cash'] } })).toContain('data-g6-sav-compensation-entry');
});
test('les interrupteurs restent ceux des écritures : rien ne s’ouvre en production ni par défaut', () => {
  const on = { FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED: '1', FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED: '1', FABLE_LOCAL_MOBILE_REFUND_HANDOFF_ENABLED: '1', E7_ITEM_RESERVATIONS_ENABLED: '1', E7_SANDBOX_REFUND_EXECUTION_ENABLED: '1' };
  expect(desk.rails({ KOMERCE_ENV: 'production', ...on })).toEqual({ cash_relais: false, mobile_money: false, card: false });
  expect(desk.rails({ KOMERCE_ENV: 'staging' })).toEqual({ cash_relais: false, mobile_money: false, card: false });
  expect(desk.rails({ KOMERCE_ENV: 'staging', ...on })).toEqual({ cash_relais: true, mobile_money: true, card: true });
});
test('sans la direction, aucune recherche ni décision', async () => {
  const actor = { id: 'x', role: 'agent_relais' }, db = { query: jest.fn() };
  await expect(desk.lookup({ reference: 'KM-1', actor, db })).rejects.toMatchObject({ status: 403 });
  await expect(desk.start({ actor, db })).rejects.toMatchObject({ status: 403 }); await expect(desk.list({ actor: { id: 'x', role: 'client' }, db })).rejects.toMatchObject({ status: 403 });
  expect(db.query).not.toHaveBeenCalled();
});
