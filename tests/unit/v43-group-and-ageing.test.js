'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const ops = require('../../scripts/v43-front/ops-adapter');
const opsReader = require('../../scripts/v43-front/ops-reader');
const finance = require('../../scripts/v43-front/finance-adapter');

const caps = (central = true) => ({ role: 'admin', central, destinations: ['ops', 'cash'], markets: [{ market_code: 'KM' }, { market_code: 'CM' }] });
const chain = (count, oldest) => ({ population: { total: count, shown: count, complete: true },
  population_census: { token: 't', stage_counts: { RELAY: { GREEN: count, ORANGE: 0, RED: 0, UNKNOWN: 0 } }, stage_oldest: oldest ? { RELAY: oldest } : {} }, orders: [] });

test('Groupe : une seule lecture globale du serveur, jamais une somme des marchés', async () => {
  const seen = [];
  const fetchJson = async url => { seen.push(url); return url.includes('capabilities') ? caps() : { kpis: [{ key: 'taux_collecte_relais', value: 62.5 }], control_chain: chain(3), work_queues: { pending_cash_total: 2 } }; };
  const state = await ops.load(fetchJson, { market: 'ALL' });
  expect(seen).toEqual(['/api/market-delegation/session/capabilities', '/api/admin/dashboard/operations']);
  expect(state).toMatchObject({ denied: false, market: 'ALL', collection: 62.5, pendingCash: 2, scopes: ['ALL', 'KM', 'CM'] });
});

test('Groupe refusé sans autorité centrale', async () => {
  const seen = [];
  const state = await ops.load(async url => { seen.push(url); return caps(false); }, { market: 'ALL' });
  expect(state.denied).toBe(true);
  expect(seen).toHaveLength(1);
});

test('ancienneté : dernier mouvement du serveur, tiret sans commande, jamais inventée', () => {
  const at = new Date(Date.now() - 5 * 86400000).toISOString();
  const make = c => { const E = opsReader.make(ops.build({ caps: caps(), market: 'KM', data: { operations: { kpis: [], control_chain: c } } }), { esc: String }, 'Comores'); E.phases = () => [['RELAY', 'Relais', [['RELAY', 'Relais']]], ['HANDOFF', 'Remise', []]]; return E; };
  expect(make(chain(2, at)).ages()).toEqual([['Relais', 2, '5 j']]);
  expect(make(chain(2)).ages()).toEqual([['Relais', 2, 'Non disponible']]);
  expect(make(chain(0)).ages()).toEqual([['Relais', 0, '—']]);
  expect(make(chain(0)).collection()).toBe('Non disponible');
});

test('Finance groupe : lecture globale et une lecture par pays ; journal vide distinct d’un zéro et d’une absence', async () => {
  const seen = [];
  const empty = { customer_cash: { available: false, reason: 'no_documented_customer_cash' } };
  const state = await finance.load(async url => { seen.push(url); return url.includes('capabilities') ? caps() : url.includes('/market/CM') ? null : empty; }, { market: 'ALL' });
  expect(seen.slice(1)).toEqual(['/api/admin/dashboard/finance?period=30', '/api/admin/dashboard/finance/market/KM?period=30', '/api/admin/dashboard/finance/market/CM?period=30']);
  expect(state.workspace).toBeNull();
  expect(state.customerCash).toMatchObject({ empty: true, native: [] });
  expect(state.byMarket.map(m => [m.code, m.cash && m.cash.empty === true])).toEqual([['KM', true], ['CM', null]]);
});
