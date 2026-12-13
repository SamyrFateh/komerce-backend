/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../middleware/require-market-delegated-capability', () => ({
  attachAuthorizedMarketsForCapability: () => (req, res, next) => { req.authorizedMarkets = new Set(['m1']); next(); },
}));
const { marketOperatorObjectScope } = require('../../middleware/market-operator-object-scope');

const run = (mw, user) => new Promise((resolve) => {
  const req = { user };
  const res = { status: (s) => ({ json: (b) => resolve({ s, b, req }) }) };
  mw(req, res, (e) => resolve({ next: true, e, req }));
});

describe('marketOperatorObjectScope', () => {
  test('capability non execution.* : refusée à la construction', () => {
    expect(() => marketOperatorObjectScope('operations.read', async () => ({}))).toThrow(TypeError);
  });
  test('rôles non market_operator : passage sans résolution', async () => {
    const resolve = jest.fn();
    const r = await run(marketOperatorObjectScope('execution.parcel.receive', resolve), { role: 'agent_hub' });
    expect(r.next).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
  });
  test('market_operator : marché de l’objet dans le périmètre → ok, hors périmètre ou inconnu → 403', async () => {
    const mk = (markets) => marketOperatorObjectScope('execution.parcel.collect', async () => ({ markets, relaisId: 'r1' }), { compatRole: 'agent_relais' });
    const ok = await run(mk(['m1']), { role: 'market_operator', id: 'u' });
    expect(ok.req.user).toMatchObject({ role: 'agent_relais', persisted_role: 'market_operator', relais_id: 'r1' });
    expect((await run(mk(['m2']), { role: 'market_operator' })).s).toBe(403);
    expect((await run(mk(['m1', 'm2']), { role: 'market_operator' })).s).toBe(403);
    expect((await run(mk(null), { role: 'market_operator' })).s).toBe(403);
  });
});
