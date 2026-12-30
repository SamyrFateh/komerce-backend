'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../middleware/auth', () => ({ authenticate: jest.fn() }));
jest.mock('../../services/session-capabilities-service', () => ({ getSessionCapabilities: jest.fn() }));
const db = require('../../db');
const { getSessionCapabilities } = require('../../services/session-capabilities-service');
const router = require('../../routes/market-delegation-session');
const handler = router.stack.find(l => l.route.path === '/session/capabilities').route.stack.at(-1).handle;
beforeEach(() => jest.resetAllMocks());
function response() { const res = { set: jest.fn(), json: jest.fn(), status: jest.fn() }; res.status.mockReturnValue(res); return res; }
test('ignores foreign user id and disables caching even for unknown session', async () => {
  getSessionCapabilities.mockResolvedValue(null); const res = response();
  await handler({ user: { id: 'own' }, query: { userId: 'foreign' } }, res, jest.fn());
  expect(getSessionCapabilities).toHaveBeenCalledWith(db, { userId: 'own' });
  expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store'); expect(res.status).toHaveBeenCalledWith(401);
});
test('projection failure is forwarded without sending a successful response', async () => {
  const error = new Error('unavailable'); getSessionCapabilities.mockRejectedValue(error); const res = response(); const next = jest.fn();
  await handler({ user: { id: 'own' } }, res, next); expect(next).toHaveBeenCalledWith(error); expect(res.json).not.toHaveBeenCalled();
});
test.each([['admin', [], true], ['agent_hub', [], false], ['market_operator', [], false], ['market_operator', [{ '?column?': 1 }], true]])(
  'recette guidée : %s, marqueur de recette %j → %s', async (role, marked, expected) => {
    getSessionCapabilities.mockResolvedValue({ role, central: false, markets: [], destinations: ['orders'] });
    db.query.mockResolvedValue({ rows: marked }); const res = response();
    await handler({ user: { id: 'own' } }, res, jest.fn());
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ role, guidedRecipe: expected, managerRecipe: expected || role === 'market_operator' }));
  });
