'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

let mockGlobalAllowed = false;
let mockUserRole = 'admin';

jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    req.user = {
      id: `${mockUserRole}-1`,
      role: mockUserRole,
      full_name: `${mockUserRole} Test`,
      email: `${mockUserRole}@example.test`,
    };
    next();
  },
  requireRole: roles => (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Rôle interdit', code: 'role_forbidden' });
    }
    return next();
  },
}));

jest.mock('../../middleware/require-dashboard-global-authority', () => ({
  hasDashboardGlobalAuthority: jest.fn(async () => mockGlobalAllowed),
}));

// MARKET-DELEGATION LOT B (audit logistics.read, migration 251) : GET
// /market/:marketCode est désormais gated, pour market_operator, par
// resolveAuthorization(..., requiredCapability: 'logistics.read'), plus
// seulement par operator_market_scopes. mockGrantedMarketCodes simule la
// détention réelle de la capability déléguée (distincte du scope legacy
// simulé plus haut).
let mockGrantedMarketCodes = new Set(['CM']);
let mockOperationsReadMarkets = new Set();
let mockTransitMarketCodes = new Set(['CM']);
const mockResolveAuthorization = jest.fn();
jest.mock('../../services/market-delegation-service', () => ({
  resolveAuthorization: (...args) => mockResolveAuthorization(...args),
  audit: jest.fn(async () => undefined),
}));

const mockBuildWorkspace = jest.fn();
const mockConfirmTransit = jest.fn();
const mockCreateCustomsShipment = jest.fn();
const mockUpdateCustomsShipment = jest.fn();
const mockDeclareCustomsShipment = jest.fn();
const mockDeactivateCustomsShipment = jest.fn();
const mockActivateCustomsShipment = jest.fn();
const mockHoldCustomsShipment = jest.fn();
const mockReleaseCustomsShipment = jest.fn();
let mockSuperviseMarketCodes = new Set(['CM']);
let mockClearMarketCodes = new Set();

jest.mock('../../services/shipping-customs-workspace', () => {
  class ShippingCustomsWorkspaceError extends Error {
    constructor(code, message, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    ShippingCustomsWorkspaceError,
    buildWorkspace: (...args) => mockBuildWorkspace(...args),
    confirmTransit: (...args) => mockConfirmTransit(...args),
    createCustomsShipment: (...args) => mockCreateCustomsShipment(...args),
    updateCustomsShipment: (...args) => mockUpdateCustomsShipment(...args),
    declareCustomsShipment: (...args) => mockDeclareCustomsShipment(...args),
    deactivateCustomsShipment: (...args) => mockDeactivateCustomsShipment(...args),
    activateCustomsShipment: (...args) => mockActivateCustomsShipment(...args),
    holdCustomsShipment: (...args) => mockHoldCustomsShipment(...args),
    releaseCustomsShipment: (...args) => mockReleaseCustomsShipment(...args),
  };
});

const mockInternationalN1=jest.fn();
jest.mock('../../services/international-n1-reconciliation',()=>({
  ReconciliationError:class ReconciliationError extends Error{
    constructor(code,message,status=409){super(message);this.code=code;this.status=status;}
  },
  reconcile:(...args)=>mockInternationalN1(...args),
}));
// International transport stages remain separate from customs writes.
const mockJourneyList=jest.fn(),mockJourneyDetail=jest.fn(),mockJourneyDeclareCustoms=jest.fn();
const mockJourneyTransition=jest.fn(),mockJourneyTracking=jest.fn(),mockJourneyPlannedDeparture=jest.fn();
const mockJourneyFreight=jest.fn(),mockJourneyCustoms=jest.fn(),mockJourneyCost=jest.fn();
jest.mock('../../services/international-shipment-journey',()=>({
  JourneyError:class JourneyError extends Error{
    constructor(status,code,message){super(message);this.status=status;this.code=code;}
  },
  list:(...args)=>mockJourneyList(...args),
  detail:(...args)=>mockJourneyDetail(...args),
  declareCustoms:(...args)=>mockJourneyDeclareCustoms(...args),
  transition:(...args)=>mockJourneyTransition(...args),
  updateTracking:(...args)=>mockJourneyTracking(...args),
  setPlannedDeparture:(...args)=>mockJourneyPlannedDeparture(...args),
  recordFreight:(...args)=>mockJourneyFreight(...args),
  linkCustoms:(...args)=>mockJourneyCustoms(...args),
  recordCost:(...args)=>mockJourneyCost(...args),
}));

jest.mock('../../utils/logger', () => ({
  child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../db', () => ({
  query: jest.fn(async (sql, params) => {
    if (String(sql).includes('FROM markets')) {
      const code = params[0];
      const ids = { CM: 'market-cm-id', CG: 'market-cg-id', KM: 'market-km-id', ZZ: 'market-zz-id' };
      const lifecycle = { KM: 'ACTIVE', ZZ: 'SUSPENDED' };
      return {
        rows: ids[code] ? [{ id: ids[code], code, name: `Market ${code}`, currency: 'XAF', lifecycle_status: lifecycle[code] }] : [],
      };
    }
    return { rows: [] };
  }),
}));

const mockConfirmBoxCustodyScan = jest.fn();
jest.mock('../../services/hub-box-custody-scans', () => ({
  CustodyError: class CustodyError extends Error {
    constructor(status,code,message){ super(message); this.status=status; this.code=code; }
  },
  confirmBoxScan: (...args) => mockConfirmBoxCustodyScan(...args),
}));

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-shipping-customs-workspace');

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/admin/workspaces/shipping-customs', router);
  return instance;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGlobalAllowed = false;
  mockUserRole = 'admin';
  mockGrantedMarketCodes = new Set(['CM']);
  mockOperationsReadMarkets = new Set();
  mockTransitMarketCodes = new Set(['CM']);
  mockSuperviseMarketCodes = new Set(['CM']);
  mockClearMarketCodes = new Set();
  mockHoldCustomsShipment.mockResolvedValue({ customs_held: true });
  mockReleaseCustomsShipment.mockResolvedValue({ customs_held: false });
  mockResolveAuthorization.mockImplementation(async (_db, { marketCode, requiredCapability }) => {
    const allowed = requiredCapability === 'logistics.read'
      ? mockGrantedMarketCodes.has(marketCode)
      : requiredCapability === 'operations.read'
        ? mockOperationsReadMarkets.has(marketCode)
      : requiredCapability === 'execution.transit.confirm'
        ? mockTransitMarketCodes.has(marketCode)
        : requiredCapability === 'hub.supervise'
          ? mockSuperviseMarketCodes.has(marketCode)
          : requiredCapability === 'customs.clear'
            ? mockClearMarketCodes.has(marketCode)
            : false;
    if (allowed) {
      const marketId = marketCode === 'CM' ? 'market-cm-id' : marketCode === 'CG' ? 'market-cg-id' : `market-${marketCode}-id`;
      return { market_id: marketId, market_code: marketCode, assignment_id: 'assignment-1', membership_id: 'membership-1' };
    }
    const error = new Error(`Capability ${requiredCapability} requise ou absente du ceiling actif.`);
    error.code = 'MARKET_CAPABILITY_REQUIRED';
    error.status = 403;
    throw error;
  });
  mockBuildWorkspace.mockResolvedValue({
    scope: { code: 'CM', name: 'Market CM', currency: 'XAF' },
    summary: {},
    transit: { ready: [], in_transit: [], history: [] },
    customs: { shipments: [], candidates: [] },
  });
  mockConfirmTransit.mockResolvedValue({ parcel_ref: 'PCL-CM-001', status: 'in_transit' });
  mockInternationalN1.mockResolvedValue({status:'partial',documented_total_kmf:'12000.00',allocation_rows:0});
  mockJourneyList.mockResolvedValue([]);
  mockJourneyDetail.mockResolvedValue({shipment:{reference:'INT-CM-001'},events:[],charges:[],parcels:[]});
  mockJourneyDeclareCustoms.mockResolvedValue({amount_kmf:'0',customs_status:'declared'});
  mockJourneyTransition.mockResolvedValue({stage:'in_transit'});
  mockJourneyTracking.mockResolvedValue({tracking_reference:'BOL-001'});
  mockJourneyFreight.mockResolvedValue({amount_kmf:'12000'});
  mockJourneyCustoms.mockResolvedValue({customs_reference:'CUS-001'});
  mockJourneyCost.mockResolvedValue({cost_id:'cost-1'});
  mockConfirmBoxCustodyScan.mockResolvedValue({event_type:'HUB_HANDOVER',confirmed:true,box_unit_id:'box-1'});

  mockCreateCustomsShipment.mockResolvedValue({ shipment: { reference: 'CUS-CM-001' } });
  mockUpdateCustomsShipment.mockResolvedValue({ shipment: { reference: 'CUS-CM-001' } });
  mockDeclareCustomsShipment.mockResolvedValue({ status: 'declared' });
  mockDeactivateCustomsShipment.mockResolvedValue({ reference: 'CUS-CM-001', is_active: false });
  mockActivateCustomsShipment.mockResolvedValue({ reference: 'CUS-CM-001', is_active: true });
});

test.each(['admin', 'agent_hub', 'agent_transitaire', 'market_operator'])('%s peut lire le Workspace de son marché', async role => {
  mockUserRole = role;
  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM');
  expect(res.status).toBe(200);
  expect(mockBuildWorkspace).toHaveBeenCalledWith({
    market: expect.objectContaining({ id: 'market-cm-id', code: 'CM' }),
  });
});

test('market_operator lit son flux mais ne reçoit aucun geste transit/douane spécialisé', async () => {
  mockUserRole = 'market_operator';
  const transit = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/parcels/PCL-CM-001/confirm-transit')
    .send({});
  const customs = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/customs/shipments')
    .send({ reference: 'CUS-CM-001', shipment_date: '2026-08-26', cif_value_kmf: 100000 });

  expect(transit.status).toBe(403);
  expect(customs.status).toBe(403);
  expect(mockConfirmTransit).not.toHaveBeenCalled();
  expect(mockCreateCustomsShipment).not.toHaveBeenCalled();
});

test('acteur sans logistics.read sur CG ne peut pas ouvrir CG', async () => {
  mockUserRole = 'market_operator';
  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CG');
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
});

test('market_operator avec logistics.read sur CM lit le Workspace (capability exacte)', async () => {
  mockUserRole = 'market_operator';
  mockGrantedMarketCodes = new Set(['CM']);

  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM');

  expect(res.status).toBe(200);
  expect(mockBuildWorkspace).toHaveBeenCalledWith(expect.objectContaining({
    market: expect.objectContaining({ id: 'market-cm-id', code: 'CM' }),
  }));
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    marketCode: 'CM',
    requiredCapability: 'logistics.read',
  }));
});

test('market_operator voit sa logistique en lecture seule avec operations.read', async () => {
  mockUserRole = 'market_operator';
  mockGrantedMarketCodes = new Set();
  mockOperationsReadMarkets = new Set(['CM']);
  const own = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM');
  expect(own.status).toBe(200);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({marketCode:'CM',requiredCapability:'operations.read'}));
  const foreign = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CG');
  expect(foreign.status).toBe(403);
});

test('sans logistics.read ni operations.read le manager ne lit pas le workspace', async () => {
  mockUserRole = 'market_operator';
  mockGrantedMarketCodes = new Set();

  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM');

  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
});

test('autorité centrale explicite court-circuite la capability marché', async () => {
  mockGrantedMarketCodes = new Set();
  mockGlobalAllowed = true;
  mockUserRole = 'agent_hub';

  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM');

  expect(res.status).toBe(200);
  expect(mockBuildWorkspace).toHaveBeenCalled();
  expect(mockResolveAuthorization).not.toHaveBeenCalled();
});

test('A1 : admin lit CG sans grant seulement après sélection explicite', async () => {
  mockUserRole = 'admin';
  mockGlobalAllowed = false;
  const res = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CG');
  expect(res.status).toBe(200);
  expect(mockBuildWorkspace).toHaveBeenCalledWith({
    market: expect.objectContaining({ id: 'market-cg-id', code: 'CG' }),
  });
});

test('market_id client est rejeté avant lecture ou mutation', async () => {
  const read = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CM?market_id=market-cg-id');
  const write = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/parcels/PCL-CM-001/confirm-transit')
    .send({ marketId: 'market-cg-id' });

  expect(read.status).toBe(400);
  expect(write.status).toBe(400);
  expect(read.body.code).toBe('client_market_id_forbidden');
  expect(write.body.code).toBe('client_market_id_forbidden');
  expect(mockConfirmTransit).not.toHaveBeenCalled();
});

test('agent_transitaire confirme le transit seulement avec execution.transit.confirm sur ce marché', async () => {
  mockUserRole = 'agent_transitaire';
  const res = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/parcels/PCL-CM-001/confirm-transit')
    .send({ notes: 'Départ confirmé', reason: 'offline' });

  expect(res.status).toBe(200);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    marketCode: 'CM',
    requiredCapability: 'execution.transit.confirm',
  }));
  expect(mockConfirmTransit).toHaveBeenCalledWith(
    'PCL-CM-001',
    expect.objectContaining({ id: 'market-cm-id', code: 'CM' }),
    expect.objectContaining({ id: 'agent_transitaire-1', role: 'agent_transitaire' }),
    'Départ confirmé',
    expect.objectContaining({ reason: 'offline' })
  );
});

test('agent_transitaire CM est refusé sur CG en lecture et en transit', async () => {
  mockUserRole = 'agent_transitaire';
  mockGrantedMarketCodes = new Set(['CM']);
  mockTransitMarketCodes = new Set(['CM']);

  const read = await request(app()).get('/api/admin/workspaces/shipping-customs/market/CG');
  const transit = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CG/parcels/PCL-CG-001/confirm-transit')
    .send({});

  expect(read.status).toBe(403);
  expect(transit.status).toBe(403);
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
  expect(mockConfirmTransit).not.toHaveBeenCalled();
});

test('agent_hub conserve le transit historique mais ne peut pas écrire la douane', async () => {
  mockUserRole = 'agent_hub';
  const transit = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/parcels/PCL-CM-001/confirm-transit')
    .send({});
  const customs = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/customs/shipments')
    .send({ reference: 'CUS-CM-001', shipment_date: '2026-08-26', cif_value_kmf: 100000 });

  expect(transit.status).toBe(200);
  expect(customs.status).toBe(403);
  expect(mockConfirmTransit).toHaveBeenCalledTimes(1);
  expect(mockCreateCustomsShipment).not.toHaveBeenCalled();
});

test('admin crée la douane avec parcel_refs sans identifiant marché client', async () => {
  const body = {
    reference: 'CUS-CM-001',
    shipment_date: '2026-08-26',
    cif_value_kmf: 100000,
    parcel_refs: ['PCL-CM-001'],
  };
  const res = await request(app())
    .post('/api/admin/workspaces/shipping-customs/market/CM/customs/shipments')
    .send(body);

  expect(res.status).toBe(201);
  expect(mockCreateCustomsShipment).toHaveBeenCalledWith(
    body,
    expect.objectContaining({ id: 'market-cm-id', code: 'CM' }),
    expect.objectContaining({ id: 'admin-1', role: 'admin' })
  );
});

test('douane : montants saisis dans la monnaie du marché, grand livre en KMF, autre monnaie refusée', async () => {
  mockUserRole = 'admin'; mockGlobalAllowed = true;
  const convert = jest.spyOn(require('../../services/fx-authority'), 'convert').mockResolvedValue({ amount_text: '750' });
  const to = '/api/admin/workspaces/shipping-customs/market/CM';
  expect((await request(app()).post(to + '/customs/shipments').send({ shipment_date: '2027-01-01', cif_value: '1000', currency: 'XAF', parcel_refs: [] })).status).toBe(201);
  expect(mockCreateCustomsShipment.mock.calls.at(-1)[0]).toEqual({ shipment_date: '2027-01-01', cif_value_kmf: 750, parcel_refs: [], native: { amount: '1000', currency: 'XAF' } });
  expect((await request(app()).post(to + '/international/INT-1/customs-amount').send({ amount: '1000', currency: 'XAF', proof_ref: 'Q' })).status).toBe(200);
  expect(mockJourneyDeclareCustoms.mock.calls.at(-1)[3]).toEqual({ amount_kmf: '750', proof_ref: 'Q', native: { amount: '1000', currency: 'XAF' } });
  const before = mockJourneyDeclareCustoms.mock.calls.length;
  for (const bad of [{ amount: '1000', currency: 'KMF' }, { amount: '1000' }, { amount: '-1', currency: 'XAF' }]) expect((await request(app()).post(to + '/international/INT-1/customs-amount').send({ ...bad, proof_ref: 'Q' })).status).toBe(400);
  expect(mockJourneyDeclareCustoms.mock.calls).toHaveLength(before); convert.mockRestore();
});

// DOUANE-2A: audit actor must be wired by the authenticated mutation boundary.
describe('DOUANE-2A actor audit wiring: routes/admin-shipping-customs-workspace.js', () => {
  test('keeps authenticated actor propagation explicit', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../../routes/admin-shipping-customs-workspace.js'), 'utf8');
    expect(src).toMatch(/updateCustomsShipment\([\s\S]*?actionActor\(req\)/);
  });
});

describe('Chaîne internationale réelle — autorité marché et gestes séparés',()=>{
  const base='/api/admin/workspaces/shipping-customs/market/CM/international';
  test('responsable pays lit dossiers et preuves mais ne les modifie pas',async()=>{
    mockUserRole='market_operator';
    expect((await request(app()).get(base)).status).toBe(200);
    expect(mockJourneyList).toHaveBeenCalledWith(expect.objectContaining({code:'CM'}));
    expect((await request(app()).get(base+'/INT-CM-001')).status).toBe(200);
    expect((await request(app()).post(base+'/INT-CM-001/customs-amount').send({amount_kmf:5})).status).toBe(403);
    expect((await request(app()).post(base+'/INT-CM-001/freight').send({amount_kmf:2})).status).toBe(403);
    expect(mockJourneyDeclareCustoms).not.toHaveBeenCalled();
  });
  test('agent transitaire peut confirmer un transit avec capability mais jamais saisir un coût',async()=>{
    mockUserRole='agent_transitaire';
    const ok=await request(app()).post(base+'/INT-CM-001/transition').send({
      to_stage:'in_transit',proof_ref:'BL-1',
    });
    expect(ok.status).toBe(200);
    expect(mockJourneyTransition).toHaveBeenCalledWith(
      expect.objectContaining({code:'CM'}),expect.objectContaining({role:'agent_transitaire'}),
      'INT-CM-001',expect.objectContaining({proof_ref:'BL-1'})
    );
    expect((await request(app()).post(base+'/INT-CM-001/costs').send({amount_kmf:5})).status).toBe(403);
    expect((await request(app()).post(base+'/INT-CM-001/freight').send({amount_kmf:5})).status).toBe(403);
  });
  test('transitaire hors marché ou sans capability ne confirme aucun mouvement',async()=>{
    mockUserRole='agent_transitaire';
    mockTransitMarketCodes=new Set();
    expect((await request(app()).post(base+'/INT-CM-001/transition').send({proof_ref:'BL-1'})).status).toBe(403);
    expect(mockJourneyTransition).not.toHaveBeenCalled();
    expect((await request(app()).post(base.replace('/CM/','/CG/')+'/INT-CG-001/transition').send({proof_ref:'BL-2'})).status).toBe(403);
  });
  test('admin enregistre fret, droits et frais uniquement dans le marché résolu',async()=>{
    mockUserRole='admin';mockGlobalAllowed=true;
    expect((await request(app()).post(base+'/INT-CM-001/freight').send({invoice_ref:'FR-001',amount_kmf:12000})).status).toBe(200);
    expect((await request(app()).post(base+'/INT-CM-001/costs').send({fee_type:'handling',amount_kmf:50})).status).toBe(201);
    expect((await request(app()).post(base+'/INT-CM-001/link-customs').send({customs_reference:'CUS-001'})).status).toBe(200);
    expect((await request(app()).post(base+'/INT-CM-001/customs-amount').send({amount_kmf:'0',proof_ref:'DECL-1'})).status).toBe(200);
    expect(mockJourneyDeclareCustoms).toHaveBeenCalled();
    expect((await request(app()).post(base+'/INT-CM-001/customs-amount').send({market_id:'fake'})).status).toBe(400);
  });
});

test('shipment financial reconciliation is Admin-only and market-scoped',async()=>{
  const url='/api/admin/workspaces/shipping-customs/market/CM/international/INT-CM-001/reconcile-costs';
  mockUserRole='market_operator';
  expect((await request(app()).post(url).send({})).status).toBe(403);
  expect(mockInternationalN1).not.toHaveBeenCalled();
  mockUserRole='admin';mockGlobalAllowed=true;
  expect((await request(app()).post(url).send({})).status).toBe(200);
  expect(mockInternationalN1).toHaveBeenCalledWith(
    expect.objectContaining({id:'market-cm-id'}),expect.objectContaining({role:'admin'}),'INT-CM-001',undefined,{});
});

describe('Hub central : transit sans membership sur marché ACTIF (doctrine #3438)', () => {
  const base = '/api/admin/workspaces/shipping-customs/market';
  beforeEach(() => { mockGrantedMarketCodes = new Set(); mockTransitMarketCodes = new Set(); });

  test('agent_hub lit et remet au transitaire sur KM ACTIF sans membership', async () => {
    mockUserRole = 'agent_hub';
    expect((await request(app()).get(`${base}/KM`)).status).toBe(200);
    const r = await request(app()).post(`${base}/KM/international/INT-1/transition`).send({ to_stage: 'handed_over', proof_ref: 'P' });
    expect(r.status).toBe(200);
    expect(mockJourneyTransition).toHaveBeenCalledWith(expect.objectContaining({ code: 'KM' }), expect.objectContaining({ role: 'agent_hub' }), 'INT-1', expect.anything());
  });
  test('agent_transitaire execute ses etapes sur KM ACTIF sans membership', async () => {
    mockUserRole = 'agent_transitaire';
    expect((await request(app()).post(`${base}/KM/international/INT-1/transition`).send({ to_stage: 'forwarder_received', proof_ref: 'P' })).status).toBe(200);
    expect((await request(app()).post(`${base}/KM/international/INT-1/tracking`).send({ proof_ref: 'P', tracking_reference: 'T' })).status).toBe(200);
  });
  test('depart previsionnel : admin ou hub.supervise prouve ; agent_hub sans hub.supervise et transitaire refuses (403)', async () => {
    mockJourneyPlannedDeparture.mockResolvedValue({ reference: 'INT-1', planned_departure_at: null });
    const post = (code) => request(app()).post(`${base}/${code}/international/INT-1/planned-departure`).send({ planned_departure_at: null });
    mockUserRole = 'admin'; mockGrantedMarketCodes = new Set(['CM']);
    expect((await post('CM')).status).toBe(200);
    mockUserRole = 'agent_hub'; mockSuperviseMarketCodes = new Set(['CM']);
    expect((await post('CM')).status).toBe(200);
    expect(mockJourneyPlannedDeparture).toHaveBeenCalledTimes(2);
    expect(mockJourneyPlannedDeparture).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'CM' }), expect.objectContaining({ role: 'agent_hub' }), 'INT-1', { planned_departure_at: null });
    mockJourneyPlannedDeparture.mockClear();
    mockSuperviseMarketCodes = new Set();
    expect((await post('CM')).status).toBe(403);
    mockUserRole = 'agent_transitaire';
    expect((await post('CM')).status).toBe(403);
    expect(mockJourneyPlannedDeparture).not.toHaveBeenCalled();
  });
  test.each(['agent_hub', 'agent_transitaire'])('%s : aucun droit douane/couts/cloture ajoute', async role => {
    mockUserRole = role;
    for (const tail of ['/international/INT-1/costs', '/international/INT-1/freight', '/international/INT-1/link-customs', '/international/INT-1/customs-amount', '/customs/shipments']) {
      expect((await request(app()).post(`${base}/KM${tail}`).send({})).status).toBe(403);
    }
    expect(mockJourneyCost).not.toHaveBeenCalled();
    expect(mockCreateCustomsShipment).not.toHaveBeenCalled();
  });
  test.each(['agent_hub', 'agent_transitaire'])('%s : marche non ACTIF refuse sans capability', async role => {
    mockUserRole = role;
    expect((await request(app()).get(`${base}/ZZ`)).status).toBe(403);
  });
  test('market_operator sans membership reste refuse sur KM', async () => {
    mockUserRole = 'market_operator';
    expect((await request(app()).get(`${base}/KM`)).status).toBe(403);
  });
});

describe('G6-E retenue en douane (N17 / N18)', () => {
  const base = '/api/admin/workspaces/shipping-customs/market';
  beforeEach(() => { mockGlobalAllowed = true; mockGrantedMarketCodes = new Set(['CM']); });
  test('N17 : un acteur hors rôle (agent_relais) ne peut ni retenir ni libérer', async () => {
    mockUserRole = 'agent_relais';
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/hold`).send({ reason: 'x y z' })).status).toBe(403);
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/release`).send({})).status).toBe(403);
    expect(mockHoldCustomsShipment).not.toHaveBeenCalled();
  });
  test('N18 : le transitaire retient mais ne peut pas libérer', async () => {
    mockUserRole = 'agent_transitaire';
    mockGlobalAllowed = false;
    const hold = await request(app()).post(`${base}/KM/customs/shipments/D-1/hold`).send({ reason: 'Inspection' });
    expect(hold.status).toBe(201);
    expect(mockHoldCustomsShipment).toHaveBeenCalledWith('D-1', { reason: 'Inspection' }, expect.objectContaining({ code: 'KM' }), expect.objectContaining({ role: 'agent_transitaire' }));
    expect((await request(app()).post(`${base}/KM/customs/shipments/D-1/release`).send({})).status).toBe(403);
    expect(mockReleaseCustomsShipment).not.toHaveBeenCalled();
  });
  test('N18 : le responsable marché libère son marché, refusé sans hub.supervise ou hors marché', async () => {
    mockUserRole = 'market_operator';
    mockGlobalAllowed = false;
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/release`).send({ note: 'ok' })).status).toBe(200);
    mockSuperviseMarketCodes = new Set();
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/release`).send({})).status).toBe(403);
    mockSuperviseMarketCodes = new Set(['CM']);
    mockGrantedMarketCodes = new Set(['CG']);
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/release`).send({})).status).toBe(403);
  });
  test('admin libère', async () => {
    expect((await request(app()).post(`${base}/CM/customs/shipments/D-1/release`).send({})).status).toBe(200);
  });
});

test('le scan QR international est un geste protégé, sans transition automatique',async()=>{
  const url='/api/admin/workspaces/shipping-customs/market/CM/international/INT-CM-001/box-scan';
  mockUserRole='market_operator';
  const denied=await request(app()).post(url).send({event_type:'HUB_HANDOVER',qr_code:'KQ1_TEST'});
  expect(denied.status).toBe(403);
  expect(mockConfirmBoxCustodyScan).not.toHaveBeenCalled();

  mockUserRole='agent_hub';
  mockTransitMarketCodes=new Set(['CM']);
  const body={event_type:'HUB_HANDOVER',qr_code:'KQ1_TEST',confirmed:true,proof_ref:'SCAN-001'};
  const ok=await request(app()).post(url).send(body);
  expect(ok.status).toBe(201);
  expect(mockConfirmBoxCustodyScan).toHaveBeenCalledWith(
    expect.objectContaining({id:'market-cm-id',code:'CM'}),
    expect.objectContaining({role:'agent_hub'}),
    'INT-CM-001',expect.objectContaining(body)
  );
  expect(mockJourneyTransition).not.toHaveBeenCalled();
});

describe('Douane du responsable de marché (customs.clear)', () => {
  const at = (market, path, body = {}) => request(app()).post('/api/admin/workspaces/shipping-customs/market/' + market + path).send(body);
  const GESTURES = [
    ['/customs/shipments', {}, () => mockCreateCustomsShipment],
    ['/international/INT-1/link-customs', { customs_reference: 'CUS-1', proof_ref: 'P' }, () => mockJourneyCustoms],
    ['/international/INT-1/customs-amount', { amount_kmf: 0, proof_ref: 'P' }, () => mockJourneyDeclareCustoms],
    ['/international/INT-1/transition', { to_stage: 'customs_released', proof_ref: 'P' }, () => mockJourneyTransition],
    ['/international/INT-1/transition', { to_stage: 'local_delivery', proof_ref: 'P' }, () => mockJourneyTransition],
  ];
  beforeEach(() => { mockUserRole = 'market_operator'; mockGrantedMarketCodes = new Set(['CM', 'CG']); mockClearMarketCodes = new Set(['CM']); });

  test.each(GESTURES)('%s %j : accepté sur son marché', async (path, body, writer) => {
    expect((await at('CM', path, body)).status).toBeLessThan(300);
    expect(writer()).toHaveBeenCalledTimes(1);
    expect(writer().mock.calls[0]).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'CM' })]));
  });
  test.each(GESTURES)('%s %j : refusé sans le droit et sur un autre marché', async (path, body, writer) => {
    expect((await at('CG', path, body)).status).toBe(403);
    mockClearMarketCodes = new Set();
    expect((await at('CM', path, body)).status).toBe(403);
    expect(writer()).not.toHaveBeenCalled();
  });
  test('fret, frais, rapprochement et activation du dossier restent centraux', async () => {
    for (const path of ['/international/INT-1/freight', '/international/INT-1/costs', '/international/INT-1/reconcile-costs',
      '/customs/shipments/CUS-1/update', '/customs/shipments/CUS-1/declare', '/customs/shipments/CUS-1/deactivate', '/customs/shipments/CUS-1/activate'])
      expect((await at('CM', path)).status).toBe(403);
  });
  test('transporteur et Hub ne gagnent aucun geste de douane', async () => {
    for (const role of ['agent_hub', 'agent_transitaire']) {
      mockUserRole = role;
      expect((await at('CM', '/customs/shipments')).status).toBe(403);
      expect((await at('CM', '/international/INT-1/customs-amount', { amount_kmf: 0, proof_ref: 'P' })).status).toBe(403);
    }
  });
});
