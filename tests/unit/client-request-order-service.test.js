/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../services/market-delegation-client-request-service', () => ({ authority: jest.fn(async () => ({})), find: jest.fn() }));
const requests = require('../../services/market-delegation-client-request-service');
const service = require('../../services/client-request-order-service');

const future = () => new Date(Date.now() + 10 * 86400000);
function db({ enabled = true, proposal = {}, order = null, product = null } = {}) {
  const writes = [];
  return { writes, query: jest.fn(async (sql, params) => {
    if (/FROM market_feature_switches/.test(sql)) return { rows: enabled ? [{ enabled: true }] : [] };
    if (/SELECT o.reference/.test(sql)) return { rows: order ? [{ reference: order }] : [] };
    if (/SELECT p\.\*, c.valid_until/.test(sql)) return { rows: proposal ? [{ id: 'p1', version: 1, label: 'Filtre', amount: '1600', currency: 'XAF',
      sent_by: 'agent', economics: { cost: 900, recommended: 1200 }, weight_kg: '1', valid_until: future(), ...proposal }] : [] };
    if (/SELECT id FROM products/.test(sql)) return { rows: product ? [{ id: product }] : [] };
    if (/FROM relais/.test(sql)) return { rows: [{ id: 'r1', name: 'Relais' }] };
    if (/SELECT 1 FROM client_requests/.test(sql)) return { rows: params[1] === 'owner' ? [{}] : [] };
    writes.push(sql);
    return { rows: [{ id: 'prod1' }] };
  }) };
}
const row = { id: 'req1', market_id: 'm1', reference: 'D-1', status: 'open' };
const call = q => service.prepare(q, { actor: { id: 'owner' }, ref: 'D-1', version: 1 });

beforeEach(() => requests.find.mockResolvedValue(row));

describe('commande sur proposition acceptée', () => {
  test('crée la fiche réservée avec son prix et son exposition, au montant accepté', async () => {
    const q = db();
    await expect(call(q)).resolves.toEqual({ product_id: 'prod1', proposal_id: 'p1', amount: 1600 });
    expect(q.writes.join(' ')).toMatch(/reserved_request_id[\s\S]*product_market_price_drafts[\s\S]*product_market_exposure/);
    const again = db({ product: 'prod9' });
    await expect(call(again)).resolves.toMatchObject({ product_id: 'prod9' });
    expect(again.writes[0]).toMatch(/UPDATE products/);
  });
  test.each([
    [{ enabled: false }, 'ORDERING_DISABLED'], [{ proposal: null }, 'PROPOSAL_NOT_ACCEPTED'],
    [{ proposal: { version: 2 } }, 'PROPOSAL_NOT_ACCEPTED'], [{ proposal: { valid_until: new Date(0) } }, 'PROPOSAL_SUPPLIER_EXPIRED'],
    [{ order: 'KM1' }, 'REQUEST_ALREADY_ORDERED'],
  ])('refuse %j', async (over, code) => {
    const q = db(over);
    await expect(call(q)).rejects.toMatchObject({ code });
    expect(q.writes).toHaveLength(0);
  });
  test('ce que voit le client et qui peut commander', async () => {
    await expect(service.state(db(), row)).resolves.toEqual({ relays: [{ id: 'r1', name: 'Relais' }] });
    await expect(service.state(db({ order: 'KM1' }), row)).resolves.toEqual({ order_reference: 'KM1' });
    await expect(service.state(db({ enabled: false }), row)).resolves.toBeNull();
    await expect(service.state(db({ proposal: { valid_until: new Date(0) } }), row)).resolves.toEqual({ expired: true });
    await expect(service.mayOrder(db(), 'req1', 'owner')).resolves.toBe(true);
    await expect(service.mayOrder(db(), 'req1', 'autre')).resolves.toBe(false);
  });
});
