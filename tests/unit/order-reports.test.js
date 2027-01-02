'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const express = require('express');
const request = require('supertest');
const mockQ = { query: jest.fn() };
const mockSignals = { upsertSignal: jest.fn(), autoResolveSignals: jest.fn() };
jest.mock('../../db', () => ({ withTransaction: work => work(mockQ) }));
jest.mock('../../services/signal-service', () => mockSignals);
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { const role = req.headers['x-role']; if (!role) return res.status(401).json({}); req.user = { id: 'u1', role, full_name: 'Ali', relais_id: role === 'agent_relais' ? 'r1' : null }; return next(); },
  requireRole: roles => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({})),
}));
jest.mock('../../middleware/require-market-delegated-role', () => ({ attachMarketDelegatedRoleFor: () => (_req, _res, next) => next() }));
jest.mock('../../middleware/require-market-delegated-capability', () => ({ attachAuthorizedMarketsForCapability: capability => (req, _res, next) => { req.capability = capability; req.authorizedMarkets = new Set(['m1']); next(); } }));
const reports = require('../../services/order-report-service');
const app = express().use(express.json()).use('/r', require('../../routes/order-reports')).use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
const ID = '11111111-1111-4111-8111-111111111111';
const base = { id: ID, order_id: ID, reference: 'KM-1', type: 'retard', priority: 'normal', status: 'open', handler: 'market', order_status: 'preparation', market_id: 'm1', relais_name: 'Port', created_at: new Date(), due_at: null, taken_by: null, contact_count: 0 };
let row, order, client, late;
beforeEach(() => {
  jest.clearAllMocks(); row = { ...base }; late = []; client = { name: 'Ali Said', phone: '+269 321 00 00' };
  order = { id: ID, status: 'available', market_id: 'm1', relais_id: 'r1' };
  mockQ.query.mockImplementation(async sql => ({ rowCount: 2, rows:
    /^INSERT INTO order_incidents/.test(sql) ? [{ ...row }] : /FROM orders WHERE id/.test(sql) ? (order ? [order] : []) : /rc\.full_name/.test(sql) ? (client ? [client] : [])
      : /due_at <= now/.test(sql) ? late : /^SELECT i\.id/.test(sql) ? (row ? [row] : []) : [] }));
});
const sent = part => mockQ.query.mock.calls.find(([sql]) => sql.includes(part));
const post = (path, role, body = {}) => request(app).post('/r/' + path).set('x-role', role).send(body);

test('création : 24 h si urgent, 72 h sinon, aucune échéance pour un client pas encore venu', async () => {
  const values = async input => { mockQ.query.mockClear(); await reports.create(mockQ, { orderId: 'o', actor: { id: 'u1' }, ...input }); return sent('INSERT INTO order_incidents')[1].slice(5); };
  expect(await values({ type: 'retard', priority: 'urgent' })).toEqual(['urgent', 'market', 24]);
  expect(await values({ type: 'autre', priority: 'high', handler: 'hub' })).toEqual(['high', 'hub', 24]);
  expect(await values({ type: 'stock' })).toEqual(['normal', 'market', 72]);
  expect(await values({ type: 'client_absent', handler: 'hub' })).toEqual(['normal', 'relay', null]);
});

test('lecture : chacun son périmètre, le rôle inconnu et le relais sans rattachement sont refusés', async () => {
  const scope = async (role, query = '') => { mockQ.query.mockClear(); const res = await request(app).get('/r' + query).set('x-role', role); return [res.status, mockQ.query.mock.calls[0]?.[1]]; };
  expect(await scope('admin')).toEqual([200, []]);
  expect(await scope('admin', '?market=KM')).toEqual([200, ['KM']]);
  expect(await scope('market_operator', '?market=km')).toEqual([200, [['m1']]]);
  expect(await scope('agent_relais')).toEqual([200, ['r1']]);
  expect((await scope('agent_hub'))[0]).toBe(200);
  expect((await scope('client'))[0]).toBe(403);
  await expect(reports.list(mockQ, { actor: { role: 'agent_relais' } })).rejects.toMatchObject({ code: 'ORDER_REPORT_SCOPE' });
  await request(app).get('/r').expect(401);
  await expect(reports.list(mockQ, { actor: { role: 'market_operator' } })).resolves.toHaveLength(1);
});

test('signaler : champs et périmètre vérifiés par le serveur', async () => {
  const ok = { order_id: ID, type: 'retard', description: 'Carton bloqué' };
  await post('', 'agent_relais', { ...ok, urgent: true }).expect(201);
  expect(sent('INSERT INTO order_incidents')[1][5]).toBe('urgent');
  await post('', 'market_operator', ok).expect(201);
  await post('', 'admin', { order_id: ID, type: 'client_absent' }).expect(201);
  await post('', 'admin', { ...ok, type: 'x' }).expect(400);
  await post('', 'admin', { ...ok, description: ' ' }).expect(400);
  await post('', 'admin', { ...ok, order_id: 'x' }).expect(404);
  order.status = 'preparation'; await post('', 'admin', { order_id: ID, type: 'client_absent' }).expect(409);
  order.market_id = 'm2'; order.relais_id = 'r2';
  for (const role of ['market_operator', 'agent_relais', 'agent_hub']) await post('', role, ok).expect(404);
});

test('gestes : prendre, confier, clore, avec trace ; refus lisible', async () => {
  await post(ID + '/take', 'market_operator').expect(200, { ok: true });
  await post(ID + '/assign', 'admin', { handler: 'relay' }).expect(200);
  await post(ID + '/assign', 'admin', { handler: 'toString' }).expect(400);
  await post(ID + '/resolve', 'admin', { note: 'x' }).expect(400);
  await post(ID + '/resolve', 'admin', { note: 'Livré' }).expect(200);
  expect(mockQ.query.mock.calls.filter(([sql]) => sql.includes('order_comments'))).toHaveLength(3);
  await post(ID + '/resolve', 'agent_relais', { note: 'Livré' }).expect(403);
  row.handler = 'relay'; await post(ID + '/resolve', 'agent_relais', { note: 'Livré' }).expect(200);
  row.handler = 'hub'; await post(ID + '/take', 'agent_hub').expect(200);
  row.taken_by = 'u1'; await post(ID + '/take', 'agent_hub').expect(403);
  await post('x/take', 'admin').expect(404);
  mockQ.query.mockRejectedValueOnce(new Error('panne')); await post(ID + '/take', 'admin').expect(500);
});

test('relance : le numéro n’est donné qu’au geste, et la relance est datée', async () => {
  row = { ...base, type: 'client_absent', handler: 'relay' };
  expect((await post(ID + '/contact', 'agent_relais', { channel: 'call' })).body).toEqual({ url: 'tel:+2693210000' });
  expect(sent('contact_count + 1')).toBeTruthy();
  expect(decodeURIComponent((await post(ID + '/contact', 'agent_relais', { channel: 'whatsapp' })).body.url)).toContain('Bonjour Ali, votre commande Komerce KM-1 vous attend au relais Port.');
  client.name = null; row.relais_name = null;
  expect(decodeURIComponent((await post(ID + '/contact', 'admin', { channel: 'whatsapp' })).body.url)).toContain('Bonjour, votre commande Komerce KM-1 vous attend au relais.');
  await post(ID + '/contact', 'admin', { channel: 'sms' }).expect(400);
  client = null; await post(ID + '/contact', 'admin', { channel: 'call' }).expect(409);
  await post(ID + '/resolve', 'admin', { note: 'Livré' }).expect(403);
});

test('passage régulier : attentes closes, une alerte par retard, les autres levées', async () => {
  late = [{ ...base, priority: 'urgent', taken_by_name: 'Ali' }, { ...base, id: 'b', relais_name: null }];
  await expect(reports.sweep(mockQ)).resolves.toEqual({ closed: 2, late: 2 });
  expect(mockSignals.upsertSignal.mock.calls.map(([s]) => [s.severity, s.summary])).toEqual([
    ['urgent', 'Retard · Port. En charge : Responsable du marché (Ali).'], ['warning', 'Retard. En charge : Responsable du marché.']]);
  expect(mockSignals.autoResolveSignals).toHaveBeenCalledWith('order_report_overdue', [ID, 'b']);
});

test('client pas encore venu : la ligne dit s’il sait que sa commande est prête ; les autres non', async () => {
  const proof = { order_id: ID, wa_status: 'sent', receipt_status: 'failed', wa_at: 't' };
  const base2 = mockQ.query.getMockImplementation();
  mockQ.query.mockImplementation(async (sql, params) => (/unnest/.test(sql) ? { rows: [proof] } : base2(sql, params)));
  expect((await reports.list(mockQ, { actor: { role: 'admin' } }))[0]).not.toHaveProperty('ready_message');
  row = { ...base, type: 'client_absent', handler: 'relay' };
  expect((await reports.list(mockQ, { actor: { role: 'admin' } }))[0].ready_message).toEqual({ state: 'failed', channel: 'whatsapp', at: 't' });
  proof.order_id = 'x';
  expect((await reports.list(mockQ, { actor: { role: 'admin' } }))[0].ready_message).toBeNull();
});
