'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief Projection de capacités de session (V43 R1 lot B) : refus inter-rôles, inter-marchés, non authentifié ; lecture seule. */
let mockAuthUser = { id: 'u1', role: 'admin' };
jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => { if (!mockAuthUser) return res.status(401).json({ error: 'Token manquant' }); req.user = mockAuthUser; next(); },
}));
const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');
const db = require('../../db');
const { destinationsFor, contextualFor } = require('../../services/session-capabilities-service');
const app = express();
app.use('/api/market-delegation', require('../../routes/market-delegation-session'));

function setDb({ role, relais_id = null, central = [], memberships = [], relay = null, transitScopes = [], sourcingGrant = false, financeGlobal = false, active = [] }) {
  db.query.mockImplementation(async sql => {
    const s = String(sql);
    if (s.includes('FROM sourcing_global_access_grants')) return { rows: sourcingGrant ? [{ allowed: 1 }] : [] };
    if (s.includes('FROM users')) return { rows: [{ role, relais_id }] };
    if (s.includes('FROM operator_market_scopes')) return { rows: transitScopes };
    if (s.includes('FROM relais')) return { rows: relay ? [relay] : [] };
    if (s.includes('FROM assignment_memberships')) return { rows: memberships };
    if (s.includes('FROM dashboard_global_access_grants')) return { rows: financeGlobal ? [{ exists: 1 }] : [] };
    if (s.includes('FROM markets WHERE is_active = TRUE')) return { rows: active.map(market_code => ({ market_code })) };
    return { rows: central.map(market_code => ({ market_code })) };
  });
}
const get = () => request(app).get('/api/market-delegation/session/capabilities');
beforeEach(() => { jest.resetAllMocks(); mockAuthUser = { id: 'u1', role: 'admin' }; });

test('non authentifié : 401, aucune lecture', async () => {
  mockAuthUser = null;
  expect((await get()).status).toBe(401);
  expect(db.query).not.toHaveBeenCalled();
});
test('rôle relu en base : un jeton admin dont la base dit client est refusé', async () => {
  setDb({ role: 'client' });
  const r = await get();
  expect(r.status).toBe(403);
  expect(r.body.code).toBe('NO_BACK_OFFICE_ACCESS');
});
test('transitaire : Expéditions & douane et Documentation (jamais Hub, Relais, Caisse), tous les marchés ACTIFS sans membership, lecture seule', async () => {
  setDb({ role: 'agent_transitaire', central: ['CM', 'KM'], memberships: [{ market_code: 'ZZ', capability: 'operations.read' }] });
  const r = await get();
  expect(r.status).toBe(200);
  expect(r.body.destinations).toEqual(['shipping', 'docs']);
  expect(r.body.markets).toEqual([{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }]);
  expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
});
test('admin : 20 destinations, marchés affectés, en lecture seule', async () => {
  setDb({ role: 'admin', central: ['CM', 'KM'] });
  const r = await get();
  expect(r.status).toBe(200);
  expect(r.body.central).toBe(true);
  expect(r.body.destinations).toHaveLength(20);
  expect(r.body.contextual).toEqual(['purchase']);
  expect(r.body.markets.map(m => m.market_code)).toEqual(['CM', 'KM']);
  expect(r.headers['cache-control']).toBe('private, no-store');
  expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
});
test('agent Hub : Hub, Documentation et Alertes terrain', async () => {
  setDb({ role: 'agent_hub' });
  expect((await get()).body.destinations).toEqual(['hub', 'docs', 'action']);
});
test('Hub central sans délégation : marchés actifs du tableau, aucune capacité synthétique', async () => {
  setDb({ role: 'agent_hub', active: ['CM', 'KM'] });
  const r = await get();
  expect(r.status).toBe(200);
  expect(r.body.central).toBe(false);
  expect(r.body.markets).toEqual([{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }]);
  expect(r.body.destinations).toEqual(['hub', 'docs', 'action']);
  expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
});
test('Hub avec délégation : ne projette pas les autres marchés actifs', async () => {
  setDb({ role: 'agent_hub', active: ['CM', 'KM'], memberships: [{ market_code: 'KM', capability: 'operations.read' }] });
  const r = await get();
  expect(r.body.markets).toEqual([{ market_code: 'KM', capabilities: ['operations.read'] }]);
  expect(r.body.destinations).toEqual(['hub', 'relay', 'docs', 'action']);
  expect(db.query.mock.calls.some(([sql]) => String(sql).includes('FROM markets WHERE is_active = TRUE'))).toBe(false);
});
test('Hub sans marché actif : aucun marché inventé ; autres agents sans délégation inchangés', async () => {
  setDb({ role: 'agent_hub' });
  expect((await get()).body.markets).toEqual([]);
  setDb({ role: 'agent_relais', active: ['KM'] });
  expect((await get()).body.markets).toEqual([]);
});
test('agent relais : Relais et Caisse, affectation relais lue sur le serveur ; relais inactif = pas d\'affectation', async () => {
  setDb({ role: 'agent_relais', relais_id: 'r1', relay: { id: 'r1', name: 'Relais A', is_active: true, market_code: 'CM' } });
  const ok = await get();
  expect(ok.body.destinations).toEqual(['relay', 'cash', 'docs', 'action']);
  expect(ok.body.relay).toEqual({ relais_id: 'r1', name: 'Relais A', market_code: 'CM' });
  setDb({ role: 'agent_relais', relais_id: 'r1', relay: { id: 'r1', name: 'Relais A', is_active: false } });
  expect((await get()).body.relay).toBeNull();
});
test('agent relais : marché du relais lu en base (relais.market_id), null si non rattaché, lecture seule', async () => {
  setDb({ role: 'agent_relais', relais_id: 'r1', relay: { id: 'r1', name: 'R', is_active: true, market_code: null } });
  const r = await get();
  expect(r.body.relay.market_code).toBeNull();
  expect(db.query.mock.calls.every(([sql]) => /^\s*SELECT/i.test(sql))).toBe(true);
});
test('refus inter-marchés : le responsable marché ne voit que les marchés où sa membership porte la capacité', async () => {
  setDb({ role: 'market_operator', memberships: [{ market_code: 'CG', capability: 'catalog.read' }, { market_code: 'CM', capability: 'operations.read' }] });
  const r = await get();
  expect(r.body.markets).toEqual([
    { market_code: 'CG', capabilities: ['catalog.read'] }, { market_code: 'CM', capabilities: ['operations.read'] }]);
  expect(r.body.destinations).toEqual(['ops', 'hub', 'relay', 'catalog', 'stock', 'docs']);
});
test('responsable marché avec catalog.read seul : catalogue uniquement', async () => {
  setDb({ role: 'market_operator', memberships: [{ market_code: 'CG', capability: 'catalog.read' }] });
  expect((await get()).body.destinations).toEqual(['catalog', 'docs']);
});
test('Prix & économie et Finance : ouverts par la capacité déléguée du marché, jamais par le rôle seul ; relais = caisse, pas ECO', () => {
  const m = caps => [{ market_code: 'CM', capabilities: caps }];
  expect(destinationsFor({ role: 'market_operator', markets: m(['pricing.read']) })).toEqual(['eco', 'docs']);
  expect(destinationsFor({ role: 'market_operator', markets: m(['finance.read']) })).toEqual(['cash', 'docs']);
  expect(destinationsFor({ role: 'market_operator', markets: m(['pricing.read', 'finance.read']) })).toEqual(['eco', 'cash', 'docs']);
  expect(destinationsFor({ role: 'agent_relais', markets: [] })).not.toContain('eco');
  expect(destinationsFor({ role: 'agent_hub', markets: [] })).toEqual(['hub', 'docs']);
  expect(destinationsFor({ role: 'admin', markets: [] })).toEqual(expect.arrayContaining(['eco', 'cash']));
});
test('fonction pure : refus inter-rôles', () => {
  expect(destinationsFor({ role: 'agent_hub', markets: [] })).not.toContain('relay');
  expect(destinationsFor({ role: 'agent_relais', markets: [] })).not.toContain('hub'); // même refus que GET /api/hub/board
  expect(destinationsFor({ role: 'finance', markets: [] })).toEqual(['hub', 'docs']);
});
test('les règles Hub/Relais/Caisse restent alignées sur les gardes des lectures réelles', () => {
  const src = f => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
  expect(src('routes/hub.js')).toMatch(/requireRole\(\['admin', 'agent_hub', 'market_operator'\]\)/);
  expect(src('routes/relay-dashboard.js')).toMatch(/const relayRead = \[[\s\S]*?\['admin', 'agent_relais', 'market_operator'\]/);
  expect(src('routes/cash.js')).toMatch(/requireRelaisOrAdmin/);
  expect(src('routes/admin-pricing-workspace.js')).toMatch(/requirePricingReadCapability\('pricing\.read'\), async/);
  expect(src('routes/admin-finance-accounting-workspace.js')).toMatch(/requireMarketDelegatedCapability\('finance\.read'/);
  expect(src('routes/market-delegation-session.js')).not.toMatch(/router\.(post|put|patch|delete)/);
});

test('destination contextuelle « purchase » (Achats administratifs) : admin seul, hors des 20 destinations ; refus agent_hub, responsable marché, relais', () => {
  expect(contextualFor({ role: 'admin' })).toEqual(['purchase']);
  for (const role of ['agent_hub', 'market_operator', 'agent_relais', 'agent_transitaire', 'client', null]) expect(contextualFor({ role })).toEqual([]);
  expect(destinationsFor({ role: 'admin', markets: [] })).not.toContain('purchase');
});

test('B5: Mon marché et Paramètres suivent les capacités READ existantes sans administration centrale', async () => {
 setDb({role:'market_operator',memberships:[{market_code:'KM',capability:'team.read'},{market_code:'CG',capability:'market_config.read'}]});
 const result=await get();
 expect(result.status).toBe(200);
 expect(result.body.central).toBe(false);
 expect(result.body.destinations).toEqual(['markets','users','settings','docs']);
 expect(result.body.markets).toEqual([{market_code:'KM',capabilities:['team.read']},{market_code:'CG',capabilities:['market_config.read']}]);
 for (const role of ['agent_hub','agent_relais','finance','agent_transitaire','client']) {
  expect(destinationsFor({role,markets:[{market_code:'KM',capabilities:['team.read','market_config.read']}]})).not.toContain('markets');
  expect(destinationsFor({role,markets:[{market_code:'KM',capabilities:['team.read','market_config.read']}]})).not.toContain('settings');
 }
 expect(db.query.mock.calls.every(([sql])=>/^\s*SELECT/i.test(sql))).toBe(true);
});

test('B5 communications: métadonnées uniquement par capacité client.read et rôle de marché',()=>{
 expect(destinationsFor({role:'market_operator',markets:[{market_code:'KM',capabilities:['client.read']}]})).toEqual(['clients', 'docs', 'communications']);
 expect(destinationsFor({role:'agent_relais',markets:[{market_code:'KM',capabilities:['client.read']}]})).not.toContain('communications');
});

test('les destinations A1 reflètent les gardes de lecture par capacité', () => {
  const market = capabilities => [{ market_code: 'KM', capabilities }];
  expect(destinationsFor({ role: 'market_operator', markets: market(['dashboard.market.read']) }))
    .toEqual(['pilot', 'commerce', 'action', 'orders', 'docs']);
  expect(destinationsFor({ role: 'market_operator', markets: market(['operations.read']) }))
    .toEqual(['ops', 'hub', 'relay', 'stock', 'docs']);
  expect(destinationsFor({ role: 'agent_hub', markets: market(['dashboard.market.read']) }))
    .toEqual(['hub', 'docs']);
});

test('Support reçoit les lectures Hub et Documentation selon les gardes existantes', () => {
  expect(destinationsFor({ role: 'support', markets: [] })).toEqual(['hub', 'docs']);
  expect(destinationsFor({ role: 'client', markets: [] })).toEqual([]);
});

test('Prestataires est disponible via network.read ou provider.manage', () => {
 for(const capability of ['network.read','provider.manage']){
  expect(destinationsFor({role:'market_operator',markets:[{market_code:'KM',capabilities:[capability]}]}))
    .toEqual(['providers','docs']);
 }
});

test('les Alertes terrain apparaissent selon le périmètre du centre d’actions agent', async () => {
 setDb({role:'agent_hub'});
 expect((await get()).body.destinations).toContain('action');
 setDb({role:'agent_relais'});
 expect((await get()).body.destinations).not.toContain('action');
 setDb({role:'agent_transitaire',transitScopes:[{market_id:'market-1'}]});
 expect((await get()).body.destinations).toContain('action');
});

test('les lectures Hub et Documentation de Sourcing ne donnent pas accès au poste Sourcing', async () => {
 setDb({role:'sourcing'});
 expect((await get()).body).toMatchObject({destinations:['hub','docs'],sourcingWrite:false});
 setDb({role:'sourcing',sourcingGrant:true});
 expect((await get()).body).toMatchObject({destinations:['hub','sourcing','docs'],sourcingWrite:true});
 setDb({role:'admin'});
 expect((await get()).body).toMatchObject({contextual:['purchase'],sourcingWrite:false});
});


test('Finance : grant global explicite, périmètre actif et aucune capacité synthétique ; Hub et aide conservés', async () => {
  setDb({role:'finance',financeGlobal:true,active:['CM','KM'],memberships:[{market_code:'KM',capability:'finance.read'}]});
  const r=await get();
  expect(r.status).toBe(200);
  expect(r.body.financePosting).toBe(true);
  expect(r.body.financeMarkets).toEqual(['CM','KM']);
  expect(r.body.markets).toEqual([{market_code:'CM',capabilities:[]},{market_code:'KM',capabilities:['finance.read']}]);
  expect(r.body.destinations).toEqual(['hub','cash','docs']);
  expect(r.body.sourcingWrite).toBe(false);
  expect(r.body.contextual).toEqual([]);
});
test('Finance : lecture déléguée active sans grant de consignation',async()=>{
  setDb({role:'finance',active:['KM','CM'],memberships:[{market_code:'KM',capability:'finance.read'},{market_code:'CG',capability:'finance.read'}]});
  const r=await get();
  expect(r.body.financePosting).toBe(false);
  expect(r.body.financeMarkets).toEqual(['KM']);
  expect(r.body.destinations).toEqual(['hub','cash','docs']);
});
test('Finance : aucun marché actif autorisé ne donne accès à la caisse',async()=>{
  setDb({role:'finance',active:['CM'],memberships:[{market_code:'KM',capability:'finance.read'}]});
  const r=await get();
  expect(r.body.financePosting).toBe(false);
  expect(r.body.financeMarkets).toEqual([]);
  expect(r.body.destinations).toEqual(['hub','docs']);
});
