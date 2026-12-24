'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
jest.mock('../../services/order-read-authorization', () => ({ canReadOrder: jest.fn() }));
const { canReadOrder } = require('../../services/order-read-authorization');
const { readGuidedJourney } = require('../../services/guided-journey-facts-service');

const order = { id: 'o1', reference: 'CM-CM01-AAA100', status: 'ordered', payment_status: 'paid', user_id: 'secret-client', relais_id: 'r1', market_id: 'm1', market_code: 'CM' };
const facts = { local_units: 1, import_units: 1, stages: ['in_transit', 'handed_over'] };
const moments = { boutique: '2026-12-23T15:00:00Z', encaisser: null };
const db = (found = order, row = facts) => ({ query: jest.fn().mockResolvedValueOnce({ rows: found ? [found] : [] }).mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [moments] }) });
const read = (executor, role) => readGuidedJourney(executor, { actor: { id: 'u1', role }, reference: 'cm-cm01-aaa100' });
beforeEach(() => canReadOrder.mockReset().mockResolvedValue(true));

test('rend des comptes et une étape, sans identité ni identifiant interne', async () => {
  const result = await read(db(), 'agent_hub');
  expect(result).toEqual({ reference: 'CM-CM01-AAA100', market: { code: 'CM' }, circuit: 'mixte', status: 'ordered', payment_status: 'paid', counter_visible: true, facts: { local_units: 1, import_units: 1, stage: 'handed_over' }, moments: { boutique: '2026-12-23T15:00:00Z' } });
  expect(JSON.stringify(result)).not.toMatch(/secret-client|"id"/);
});

test('refus, commande inconnue et référence invalide donnent la même réponse', async () => {
  const same = { status: 404, code: 'ORDER_NOT_FOUND' };
  canReadOrder.mockResolvedValue(false);
  await expect(read(db(), 'agent_relais')).rejects.toMatchObject(same);
  await expect(read(db(null), 'agent_relais')).rejects.toMatchObject(same);
  await expect(readGuidedJourney(db(), { actor: { id: 'u1', role: 'admin' }, reference: "x' OR 1=1" })).rejects.toMatchObject(same);
  await expect(read(db(), 'client')).rejects.toMatchObject(same);
});

test('le transitaire ne lit qu’une commande qui lui a été remise', async () => {
  await expect(read(db(order, { ...facts, stages: ['hub_ready'] }), 'agent_transitaire')).rejects.toMatchObject({ status: 404 });
  await expect(read(db(order, { ...facts, stages: null }), 'agent_transitaire')).rejects.toMatchObject({ status: 404 });
  await expect(read(db(), 'agent_transitaire')).resolves.toMatchObject({ facts: { stage: 'handed_over' } });
  expect(canReadOrder).not.toHaveBeenCalled();
});

test('une commande simulée est signalée absente du comptoir, sauf pour un compte de recette', async () => {
  const simulated = marked => ({ query: jest.fn(sql => Promise.resolve({ rows: /e2e_test_accounts/.test(sql) ? (marked ? [{ exists: true, ok: 1 }] : [])
    : /FROM orders o/.test(sql) && /simulation_scope/.test(sql) ? [{ ...order, simulation_scope: 'G6-BUYER' }] : /stages/.test(sql) ? [facts] : [moments] })) });
  await expect(read(simulated(false), 'market_operator')).resolves.toMatchObject({ counter_visible: false });
  await expect(read(simulated(true), 'agent_relais')).resolves.toMatchObject({ counter_visible: true });
});
