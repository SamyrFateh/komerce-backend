'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Postes Fermeture et Départ : lecture des balances, badge transitaire infalsifiable. Le métier est prouvé sur PostgreSQL réel (hub-station-postgres.test.js).
 */
process.env.QR_SECRET = process.env.QR_SECRET || 'test-qr-secret';
const { WEIGHT, badgeOf, interpret } = require('../../services/hub-dispatch-station');

test.each([['12.45', '12.45', false], ['12,4 KG', '12,4', false], ['ST,GS,+ 7.350KG', '7.350', false], ['SAISIE 12,4', '12,4', true]])('poids lu : %s', (code, value, manual) => {
  const m = WEIGHT.exec(code); expect(m[2]).toBe(value); expect(Boolean(m[1])).toBe(manual);
});
test.each(['TERMINE', 'KOMBOX ABCD2345', '1234567890123', '-4', 'KQ1_00'])('jamais pris pour un poids : %s', (code) => { expect(WEIGHT.test(code)).toBe(false); });
test('badge : lié au compte, une lettre changée le rend inconnu', async () => {
  const id = '11111111-2222-4333-8444-555555555555'; const badge = badgeOf(id);
  expect(badge).toMatch(/^KT1_[0-9A-F]{44}$/); expect(badgeOf(id.replace('1', '2'))).not.toBe(badge);
  const q = { query: jest.fn(async (sql) => ({ rows: /FROM international_shipments s JOIN markets/.test(sql) ? [{ id: 's', reference: 'EXP-1', stage: 'hub_ready', market_id: 'm' }] : /role::text = 'agent_transitaire'/.test(sql) ? [{ id, full_name: 'Transit' }] : [] })) };
  const station = { id: 'p', code: 'POSTE 03', activity: 'SHIP', mode: { shipment: 'EXP-1' }, pending: { kind: 'handover' } };
  const refuse = (m) => { throw new Error(m); };
  await expect(interpret(q, { station, marketIds: ['m'], actorId: 'a' }, badge.slice(0, -1) + (badge.endsWith('0') ? '1' : '0'), refuse)).rejects.toThrow('non reconnu');
  await expect(interpret(q, { station, marketIds: ['m'], actorId: 'a' }, badge, refuse)).resolves.toMatchObject({ pending: { user_id: id, name: 'Transit' } });
});
