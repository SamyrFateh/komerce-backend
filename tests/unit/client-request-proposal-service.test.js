/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../services/market-delegation-client-request-service', () => ({ authority: jest.fn(), find: jest.fn() }));
jest.mock('../../services/conversation-service', () => ({ append: jest.fn(async (q, m) => m) }));
jest.mock('../../services/pricing-cdr', () => ({ loadGlobalConfig: jest.fn(async () => ({})) }));
jest.mock('../../services/pricing-engine', () => ({ recommend: jest.fn(async () => ({
  variable_cost_complete_kmf: 1000, minimum_safe_price_kmf: 1200, recommended_price_kmf: 1500 })) }));
jest.mock('../../services/fx-authority', () => ({ convert: jest.fn(async ({ amount }) => ({ amount: Number(amount) })) }));
const requests = require('../../services/market-delegation-client-request-service');
const conversations = require('../../services/conversation-service');
const service = require('../../services/client-request-proposal-service');
const switches = require('../../services/market-feature-switch-service');

const future = () => new Date(Date.now() + 30 * 86400000);
function db({ enabled = true, consultation = {}, proposal = null } = {}) {
  const writes = [];
  return { writes, query: jest.fn(async (sql, params) => {
    if (/FROM market_feature_switches/.test(sql)) return { rows: enabled ? [{ enabled: true }] : [] };
    if (/FROM client_request_consultations/.test(sql)) return { rows: consultation ? [{ id: 'c1', outcome: 'confirmed', item_label: 'Filtre',
      cost_amount: '900', cost_currency: 'KMF', weight_kg: '1', delay_days: 10, valid_until: future(), safety_critical: false, ...consultation }] : [] };
    if (/SELECT \* FROM client_request_proposals/.test(sql)) return { rows: proposal ? [proposal] : [] };
    if (/FROM markets/.test(sql)) return { rows: [{ id: 'm1', code: 'RT', currency: 'XAF', minor_unit: 0 }] };
    writes.push({ sql, params });
    return { rows: [/INSERT INTO client_request_proposals/.test(sql) ? { version: params[2] } : {}] };
  }) };
}
const input = (body = {}, files = []) => ({ actor: { id: 'u1', role: 'admin' }, market: 'RT', ref: 'D-1', body, files });
const open = (over = {}) => ({ id: 'p1', version: 1, status: 'sent', amount: '1600', currency: 'XAF', label: 'Filtre', delay_days: 10, expires_at: future(), ...over });

beforeEach(() => {
  jest.clearAllMocks();
  requests.authority.mockResolvedValue({ marketId: 'm1', userId: 'u1' });
  requests.find.mockResolvedValue({ id: 'r1', status: 'open' });
});

test('cinq jours ouvrés sautent le week-end', () => {
  expect(service.addBusinessDays(new Date('2027-01-01T10:00:00Z')).toISOString()).toBe('2027-01-08T10:00:00.000Z');
});

test('refus : fonction éteinte, sans article confirmé, offre expirée, déjà acceptée', async () => {
  await expect(service.preview(db({ enabled: false }), input())).rejects.toMatchObject({ code: 'PROPOSAL_DISABLED' });
  await expect(service.preview(db({ consultation: null }), input())).rejects.toMatchObject({ code: 'PROPOSAL_NOT_READY' });
  await expect(service.preview(db({ consultation: { valid_until: new Date(0) } }), input())).rejects.toMatchObject({ code: 'PROPOSAL_SUPPLIER_EXPIRED' });
  await expect(service.preview(db({ proposal: open({ status: 'accepted' }) }), input())).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_ACCEPTED' });
  requests.find.mockResolvedValueOnce({ id: 'r1', status: 'closed' });
  await expect(service.preview(db(), input())).rejects.toMatchObject({ code: 'CLIENT_REQUEST_CLOSED' });
});

test('envoi : pas de perte, prix bas confirmé, sécurité prouvée, ancienne version retirée', async () => {
  await expect(service.preview(db(), input())).resolves.toMatchObject({ floor: 1000, safe: 1200, recommended: 1500, currency: 'XAF' });
  await expect(service.send(db(), input({ amount: 'x', delay_days: 5 }))).rejects.toMatchObject({ code: 'PROPOSAL_AMOUNT_INVALID' });
  await expect(service.send(db(), input({ amount: 999, delay_days: 5 }))).rejects.toMatchObject({ code: 'PROPOSAL_BELOW_COST' });
  await expect(service.send(db(), input({ amount: 1100, delay_days: 5 }))).rejects.toMatchObject({ code: 'PROPOSAL_RISK_ACK_REQUIRED' });
  await expect(service.send(db(), input({ amount: 1600, delay_days: 0 }))).rejects.toMatchObject({ code: 'PROPOSAL_DELAY_INVALID' });
  await expect(service.send(db({ consultation: { safety_critical: true } }), input({ amount: 1600, delay_days: 5 })))
    .rejects.toMatchObject({ code: 'PROPOSAL_SAFETY_PROOF_REQUIRED' });
  const q = db({ consultation: { safety_critical: true }, proposal: open() });
  const sent = await service.send(q, input({ amount: '1100', delay_days: 5, risk_acknowledged: 'true', safety_professional: 'Garage A' }, [{}]));
  expect(sent.proposal.version).toBe(2);
  expect(q.writes[0].sql).toMatch(/status='withdrawn'/);
  expect(conversations.append.mock.calls.map(c => c[1].visibility)).toEqual(['internal', 'client']);
});

test('retrait et réponse du client : une seule réponse, sur la bonne version', async () => {
  await expect(service.withdraw(db(), input())).rejects.toMatchObject({ code: 'PROPOSAL_NOT_OPEN' });
  await expect(service.withdraw(db({ proposal: open() }), input())).resolves.toMatchObject({ row: { id: 'r1' } });
  const decide = (q, decision, version = 1) => service.decide(q, { actor: {}, ref: 'D-1', version, decision });
  await expect(decide(db({ proposal: open() }), 'peut-être')).rejects.toMatchObject({ code: 'PROPOSAL_DECISION_INVALID' });
  await expect(decide(db({ proposal: open() }), 'accept', 2)).rejects.toMatchObject({ code: 'PROPOSAL_OUTDATED' });
  await expect(decide(db({ proposal: open({ expires_at: new Date(0) }) }), 'accept')).rejects.toMatchObject({ code: 'PROPOSAL_NOT_OPEN' });
  await expect(decide(db({ proposal: open({ status: 'accepted' }) }), 'accept')).resolves.toMatchObject({ changed: false });
  await expect(decide(db({ proposal: open() }), 'accept')).resolves.toMatchObject({ changed: true });
  await expect(decide(db({ proposal: open() }), 'decline')).resolves.toMatchObject({ changed: true });
});

test('lectures : le client ne voit ni coût ni proposition retirée', async () => {
  const seen = await service.forClient(db({ proposal: open({ economics: { cost: 900 } }) }), { actor: {}, ref: 'D-1' });
  expect(seen).toMatchObject({ amount: 1600, status: 'sent' });
  expect(seen).not.toHaveProperty('economics');
  await expect(service.forClient(db({ proposal: open({ status: 'withdrawn' }) }), { actor: {}, ref: 'D-1' })).resolves.toBeNull();
  await expect(service.forMarket(db({ enabled: false }), input())).resolves.toEqual({ enabled: false, ordering_enabled: false, can_switch: true, proposal: null });
});

test('interrupteur : Direction seule, fonction connue, pays actif', async () => {
  const q = { query: jest.fn(async sql => ({ rows: /FROM markets/.test(sql) ? [{ id: 'm1' }] : [] })) };
  const set = over => switches.set(q, { actor: { id: 'u1', role: 'admin' }, market: 'rt', feature: 'client_proposals', enabled: true, ...over });
  await expect(set()).resolves.toEqual({ feature: 'client_proposals', enabled: true });
  await expect(set({ actor: { role: 'agent_hub' } })).rejects.toMatchObject({ code: 'FEATURE_FORBIDDEN' });
  await expect(set({ enabled: 'oui' })).rejects.toMatchObject({ code: 'FEATURE_VALUE_INVALID' });
  await expect(set({ feature: 'autre' })).rejects.toMatchObject({ code: 'FEATURE_UNKNOWN' });
  await expect(switches.set({ query: async () => ({ rows: [] }) }, { actor: { role: 'admin' }, feature: 'client_proposals', enabled: false }))
    .rejects.toMatchObject({ code: 'MARKET_NOT_ACTIVE' });
});
