'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { EventEmitter } = require('events');
jest.mock('../../middleware/auth', () => ({ authenticate: jest.fn(), requireRole: jest.fn(() => jest.fn()) }));
jest.mock('../../services/dashboard-invalidation-bus', () => ({ subscribe: jest.fn(), start: jest.fn() }));
const bus = require('../../services/dashboard-invalidation-bus');
const router = require('../../routes/admin-dashboard-events');
const handler = router.stack.find(l => l.route.path === '/events').route.stack.at(-1).handle;
const previous = process.env.KOMERCE_DASHBOARD_LIVE_ENABLED;
beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); if (previous === undefined) delete process.env.KOMERCE_DASHBOARD_LIVE_ENABLED; else process.env.KOMERCE_DASHBOARD_LIVE_ENABLED = previous; });
function response() {
  const res = new EventEmitter();
  Object.assign(res, { status: jest.fn(() => res), end: jest.fn(), set: jest.fn(), write: jest.fn(() => true), flushHeaders: jest.fn() });
  return res;
}
test('disabled stream never subscribes', () => {
  process.env.KOMERCE_DASHBOARD_LIVE_ENABLED = 'false';
  const res = response(); handler({}, res);
  expect(res.status).toHaveBeenCalledWith(204); expect(res.end).toHaveBeenCalledTimes(1); expect(bus.subscribe).not.toHaveBeenCalled();
});
test('refresh is opaque and backpressure closes the subscription once', () => {
  process.env.KOMERCE_DASHBOARD_LIVE_ENABLED = 'true';
  const unsubscribe = jest.fn(); bus.subscribe.mockReturnValue(unsubscribe); bus.start.mockResolvedValue();
  const res = response(); handler({}, res);
  const notify = bus.subscribe.mock.calls[0][0];
  res.write.mockReturnValueOnce(false); notify({ orderId: 'private' });
  expect(res.write).toHaveBeenLastCalledWith('event: refresh\ndata: {}\n\n');
  res.emit('close'); notify(); expect(unsubscribe).toHaveBeenCalledTimes(1); expect(res.end).toHaveBeenCalledTimes(1); expect(res.write).toHaveBeenCalledTimes(2);
});
