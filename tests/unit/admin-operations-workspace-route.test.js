'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const fs = require('fs');
const path = require('path');

let mockGlobalAllowed = false;
let mockUserRole = 'admin';
let mockRelayMarketIds = new Set(['market-cm-id']);
let mockGrantedCapabilities = new Set();

const EXECUTION_CAPS = [
  'execution.distribution.run',
  'execution.parcel.ship',
  'execution.inventory.assign',
  'execution.parcel.receive',
  'execution.parcel.collect',
  'execution.cash.confirm',
];

function grant(capability, marketCode = 'CM') {
  mockGrantedCapabilities.add(`${capability}@${marketCode}`);
}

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

const mockResolveAuthorization = jest.fn();
const mockAudit = jest.fn(async () => undefined);
jest.mock('../../services/market-delegation-service', () => ({
  resolveAuthorization: (...args) => mockResolveAuthorization(...args),
  audit: (...args) => mockAudit(...args),
}));

const mockBuildWorkspace = jest.fn();
const mockRunDistribution = jest.fn();
const mockDistributeSingleOrder = jest.fn();
const mockScanParcel = jest.fn();
const mockConfirmCash = jest.fn();
const mockAssignInventory = jest.fn();

jest.mock('../../services/operations-workspace', () => {
  class OperationsWorkspaceError extends Error {
    constructor(code, message, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    OperationsWorkspaceError,
    buildWorkspace: (...args) => mockBuildWorkspace(...args),
    runDistribution: (...args) => mockRunDistribution(...args),
    distributeSingleOrder: (...args) => mockDistributeSingleOrder(...args),
    scanParcel: (...args) => mockScanParcel(...args),
    confirmCash: (...args) => mockConfirmCash(...args),
    assignInventory: (...args) => mockAssignInventory(...args),
  };
});

jest.mock('../../utils/logger', () => ({
  child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() }),
}));

const mockObserveSupplierReceipt=jest.fn();
const mockListSupplierReceiptChecks=jest.fn();
const mockAttestSupplierReturn=jest.fn();
const mockCompleteOrdersForPhysicalUnit=jest.fn();
const mockCreateOperatorUnitCommand=jest.fn();
const mockQualityTransactionClient={query:jest.fn()};
jest.mock('../../services/hub-supplier-receipt-quality',()=>({
  observeSupplierReceipt:(...args)=>mockObserveSupplierReceipt(...args),
  listSupplierReceiptChecks:(...args)=>mockListSupplierReceiptChecks(...args),
  attestSupplierReturn:(...args)=>mockAttestSupplierReturn(...args),
}));
jest.mock('../../services/purchasing-completion-service',()=>({
  ...jest.requireActual('../../services/purchasing-completion-service'),
  completeOrdersForPhysicalUnit:(...args)=>mockCompleteOrdersForPhysicalUnit(...args),
}));
jest.mock('../../services/hub-operations',()=>({
  ...jest.requireActual('../../services/hub-operations'),
  createOperatorUnitCommand:(...args)=>mockCreateOperatorUnitCommand(...args),
}));
jest.mock('../../services/hub-opaque-labels',()=>({
  ...jest.requireActual('../../services/hub-opaque-labels'),
  issueBoxLabel:jest.fn(async()=>({short_alias:'QR-CM-BOX-1'})),
}));

jest.mock('../../db', () => ({
  withTransaction: jest.fn(async work=>work(mockQualityTransactionClient)),
  query: jest.fn(async (sql, params) => {
    const text = String(sql);
    if (text.includes('FROM markets')) {
      const code = params[0];
      const ids = { CM: 'market-cm-id', CG: 'market-cg-id' };
      return {
        rows: ids[code]
          ? [{ id: ids[code], code, name: `Market ${code}`, currency: 'XAF', lifecycle_status: code === 'ZZ' ? 'SUSPENDED' : 'ACTIVE' }]
          : [],
      };
    }
    if (text.includes('FROM users u') && text.includes('JOIN relais r')) {
      const marketId = params[1];
      return {
        rows: mockRelayMarketIds.has(marketId)
          ? [{ user_id: params[0], relais_id: 'relay-cm', market_id: marketId }]
          : [],
      };
    }
    if (text.includes('FROM relais') && text.includes('short_code = $2')) {
      const [marketId, relay] = params;
      return { rows: marketId === 'market-cm-id' && relay === 'AJ01' ? [{ short_code: 'AJ01' }] : [] };
    }
    return { rows: [] };
  }),
}));

const express = require('express');
const request = require('supertest');
const router = require('../../routes/admin-operations-workspace');

const routeSource = fs.readFileSync(
  path.join(__dirname, '..', '..', 'routes', 'admin-operations-workspace.js'),
  'utf8'
);

function app() {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/admin/workspaces/operations', router);
  return instance;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGlobalAllowed = false;
  mockUserRole = 'admin';
  mockRelayMarketIds = new Set(['market-cm-id']);
  mockGrantedCapabilities = new Set(['operations.read@CM']);
  for (const capability of EXECUTION_CAPS) grant(capability, 'CM');

  mockResolveAuthorization.mockImplementation(async (_db, { marketCode, requiredCapability }) => {
    if (mockGrantedCapabilities.has(`${requiredCapability}@${marketCode}`)) {
      const marketId = marketCode === 'CM' ? 'market-cm-id' : marketCode === 'CG' ? 'market-cg-id' : `market-${marketCode}-id`;
      return {
        market_id: marketId,
        market_code: marketCode,
        assignment_id: 'assignment-1',
        membership_id: 'membership-1',
      };
    }
    const error = new Error(`Capability ${requiredCapability} requise.`);
    error.code = 'MARKET_CAPABILITY_REQUIRED';
    error.status = 403;
    throw error;
  });

  mockBuildWorkspace.mockResolvedValue({
    scope: { code: 'CM', name: 'Market CM', currency: 'XAF' },
    summary: {},
    queues: { hub: { to_order: [], to_ship: [] }, relay: { cash_pending: [], to_receive: [], to_collect: [] } },
    distribution: { parcels: [], unassigned: [] },
    inventory: { items: [], open_parcels: [] },
  });
  mockRunDistribution.mockResolvedValue({ market: 'CM', attempted: 0, distributed: 0 });
  mockScanParcel.mockResolvedValue({ reference: 'PCL-CM-001', status: 'shipped' });
  mockConfirmCash.mockResolvedValue({ reference: 'CMD-CM-001', payment_status: 'paid' });
  mockAssignInventory.mockResolvedValue({ item_id: 'item-1', parcel_ref: 'PCL-CM-001', assigned: true });
  mockCreateOperatorUnitCommand.mockResolvedValue({ status: 201, body: {
    physical_unit: { id: '00000000-0000-4000-8000-000000000022', reference: 'KOM-BOX-CM-001' },
    label: { reference: 'KOM-BOX-CM-001', kind: 'KOM-BOX' },
  } });
});

test('KOMBOX vide : validation serveur de l’atelier et rattachement au marché avant création', async () => {
  const invalid = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes')
    .set('Idempotency-Key', 'box-workshop-1').send({ workshop: { relay: 'AJ01', rail: 'UNKNOWN' } });
  expect(invalid.status).toBe(400);
  expect(invalid.body.code).toBe('BOX_WORKSHOP_INVALID');
  expect(mockCreateOperatorUnitCommand).not.toHaveBeenCalled();

  const unknown = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes')
    .set('Idempotency-Key', 'box-workshop-1').send({ workshop: { relay: 'AJ99', rail: 'SEA_STANDARD' } });
  expect(unknown.status).toBe(422);
  expect(unknown.body.code).toBe('BOX_WORKSHOP_RELAY_UNKNOWN');
  expect(mockCreateOperatorUnitCommand).not.toHaveBeenCalled();

  const created = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes')
    .set('Idempotency-Key', 'box-workshop-1').send({ workshop: { relay: 'AJ01', rail: 'SEA_STANDARD' } });
  expect(created.status).toBe(201);
  expect(created.body.qr_alias).toBe('QR-CM-BOX-1');
  expect(mockCreateOperatorUnitCommand).toHaveBeenCalledWith({ unit_type: 'MARKET_PARCEL' }, 'admin-1', {
    idempotencyKey: 'box-workshop-1', idempotencyScope: 'market-cm-id', marketId: 'market-cm-id',
    workshop: { market_id: 'market-cm-id', relay: 'AJ01', rail: 'SEA_STANDARD' },
  });
});

test('KOMBOX sans atelier : seul le marché autorisé serveur est transmis', async () => {
  const result = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes')
    .set('Idempotency-Key', 'box-market-only').send({});
  expect(result.status).toBe(201);
  expect(mockCreateOperatorUnitCommand).toHaveBeenCalledWith(
    { unit_type: 'MARKET_PARCEL' }, 'admin-1',
    { idempotencyKey: 'box-market-only', idempotencyScope: 'market-cm-id', marketId: 'market-cm-id', workshop: null });
  mockCreateOperatorUnitCommand.mockClear();
  const forged = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes')
    .set('Idempotency-Key', 'box-forged-market').send({ market_id: 'forged-market' });
  expect(forged.status).toBe(400);
  expect(forged.body.code).toBe('client_market_id_forbidden');
  expect(mockCreateOperatorUnitCommand).not.toHaveBeenCalled();
});

test('toutes les anciennes mutations de sac client sont refusées 410 après vérification des droits Hub', async () => {
  const routes = [
    '/market/CM/bags',
    '/market/CM/bags/00000000-0000-4000-8000-000000000011/deposit',
    '/market/CM/bags/00000000-0000-4000-8000-000000000011/close',
    '/market/CM/boxes/00000000-0000-4000-8000-000000000012/bags',
  ];
  for (const suffix of routes) {
    const res = await request(app()).post('/api/admin/workspaces/operations' + suffix).send({});
    expect(res.status).toBe(410);
    expect(res.body.code).toBe('HUB_CUSTOMER_BAG_RETIRED');
  }
  mockGrantedCapabilities.delete('execution.parcel.ship@CM');
  const denied = await request(app()).post('/api/admin/workspaces/operations/market/CM/bags').send({});
  expect(denied.status).toBe(403);
});

// Poids absent : c'est closeBox qui tranche selon le transport (hub-piece-custody.test.js, hub-station-postgres.test.js).
test('V35 : fermeture de KOMBOX refusée si le poids fourni n’est pas positif', async () => {
  for (const body of [{ weight_kg: 0 }, { weight_kg: -2 }, { weight_kg: 'abc' }]) {
    const res = await request(app()).post('/api/admin/workspaces/operations/market/CM/boxes/00000000-0000-4000-8000-000000000012/close')
      .send({ box_reference_scan: 'KB-1', ...body });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('HUB_BOX_WEIGHT_REQUIRED');
  }
});

test('D3 retire complètement require-market-scope du Workspace Opérations', () => {
  expect(routeSource).not.toMatch(/require\(['"][^'"]*require-market-scope/);
  expect(routeSource).not.toMatch(/\b(?:attachAuthorizedMarkets|requireMarketScope|operator_market_scopes)\b/);
  expect(routeSource).toContain("requireMarketDelegatedCapability('operations.read'");
  expect(routeSource).toContain('forceCapability: true');
});

test('responsable lit CM uniquement avec operations.read ; admin lit CG sans grant', async () => {
  mockUserRole = 'market_operator';
  const ok = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  expect(ok.status).toBe(200);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    marketCode: 'CM',
    requiredCapability: 'operations.read',
  }));

  mockGrantedCapabilities.delete('operations.read@CM');
  const denied = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  expect(denied.status).toBe(403);
  expect(denied.body.code).toBe('MARKET_CAPABILITY_REQUIRED');

  mockUserRole = 'admin';
  mockGlobalAllowed = false;
  const global = await request(app()).get('/api/admin/workspaces/operations/market/CG');
  expect(global.status).toBe(200);
});

test('Hub central : agent_hub lit tout marché ACTIVE sans membership ni capability marché', async () => {
  mockUserRole = 'agent_hub';
  mockGrantedCapabilities.clear();
  mockResolveAuthorization.mockClear();
  for (const code of ['CM', 'CG']) {
    const res = await request(app()).get(`/api/admin/workspaces/operations/market/${code}`);
    expect(res.status).toBe(200);
  }
  expect(mockResolveAuthorization).not.toHaveBeenCalled();
});

test('Hub central : action Hub autorisée sans membership, tracée central_hub ; rôles non Hub inchangés', async () => {
  mockUserRole = 'agent_hub';
  mockGrantedCapabilities.clear();
  mockAudit.mockClear();
  const hub = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/parcels/PCL-CM-001/ship').send({ reason: 'scanner_unavailable' });
  expect(hub.status).toBe(200);
  expect(mockAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    action: 'EXECUTION_AUTHORIZED', after: expect.objectContaining({ source: 'central_hub', market_code: 'CM' }),
  }));
  for (const role of ['finance', 'sourcing']) {
    mockUserRole = role;
    const denied = await request(app()).get('/api/admin/workspaces/operations/market/CM');
    expect(denied.status).toBe(403);
  }
});

test('agent_relais lit uniquement le marché de son relais serveur', async () => {
  mockUserRole = 'agent_relais';
  mockGrantedCapabilities.clear();

  const own = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  const cross = await request(app()).get('/api/admin/workspaces/operations/market/CG');

  expect(own.status).toBe(200);
  expect(cross.status).toBe(403);
  expect(cross.body.code).toBe('relay_actor_market_mismatch');
  expect(mockResolveAuthorization).not.toHaveBeenCalled();
});

test('un relais ne peut lire les dossiers privés Hub ni les traces achats via le workspace marché', async () => {
  mockUserRole = 'agent_relais';
  mockGrantedCapabilities.clear();
  for (const suffix of ['/supply', '/supply/trace?order_id=00000000-0000-4000-8000-000000000000']) {
    const response = await request(app()).get('/api/admin/workspaces/operations/market/CM' + suffix);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('relay_hub_private_dossier_forbidden');
  }
  // La consultation du vrai poste Relais reste possible à travers sa projection
  // propre, limitée côté service aux données du relais affecté.
  const relay = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  expect(relay.status).toBe(200);
});

test('market_operator CM ne peut pas lire CG', async () => {
  mockUserRole = 'market_operator';
  const res = await request(app()).get('/api/admin/workspaces/operations/market/CG');
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockBuildWorkspace).not.toHaveBeenCalled();
});

test('un membre sans rôle opérationnel lit uniquement avec operations.read', async () => {
  mockUserRole = 'client';

  const allowed = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  expect(allowed.status).toBe(200);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    marketCode: 'CM',
    requiredCapability: 'operations.read',
  }));

  mockGrantedCapabilities.delete('operations.read@CM');
  const denied = await request(app()).get('/api/admin/workspaces/operations/market/CM');
  expect(denied.status).toBe(403);
  expect(denied.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
});

test('market_id navigateur est rejeté avant toute autorité', async () => {
  const read = await request(app()).get('/api/admin/workspaces/operations/market/CM?market_id=market-cg-id');
  const act = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/distribution/run')
    .send({ market_id: 'market-cg-id' });

  expect(read.status).toBe(400);
  expect(act.status).toBe(400);
  expect(read.body.code).toBe('client_market_id_forbidden');
  expect(act.body.code).toBe('client_market_id_forbidden');
});

test('admin ne peut muter sans la capability execution exacte', async () => {
  mockGrantedCapabilities.delete('execution.distribution.run@CM');
  const res = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/distribution/run')
    .send({});

  expect(res.status).toBe(403);
  expect(res.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockRunDistribution).not.toHaveBeenCalled();
});

test('chaque mutation Hub exige sa capability exacte et audite avant mutation', async () => {
  const distribute = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/distribution/run').send({});
  const ship = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/parcels/PCL-CM-001/ship').send({ reason: 'scanner_unavailable' });
  const assign = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/inventory/items/item-1/assign')
    .send({ parcel_ref: 'PCL-CM-001' });

  expect([distribute.status, ship.status, assign.status]).toEqual([200, 200, 200]);
  for (const capability of [
    'execution.distribution.run',
    'execution.parcel.ship',
    'execution.inventory.assign',
  ]) {
    expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      marketCode: 'CM',
      requiredCapability: capability,
    }));
  }
  expect(mockAudit).toHaveBeenCalledTimes(3);
});

test('une execution capability exacte projette le rôle de compatibilité sans modifier users.role', async () => {
  mockUserRole = 'client';
  mockGrantedCapabilities = new Set(['execution.distribution.run@CM']);

  const res = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/distribution/run').send({});

  expect(res.status).toBe(200);
  expect(mockRunDistribution).toHaveBeenCalledTimes(1);
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    requiredCapability: 'execution.distribution.run',
    marketCode: 'CM',
  }));
  expect(mockAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    capability: 'execution.distribution.run',
    action: 'EXECUTION_AUTHORIZED',
  }));
});

test('agent_relais exige capability + rattachement physique au même marché', async () => {
  mockUserRole = 'agent_relais';

  const own = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/orders/CMD-CM-001/confirm-cash').send({});
  expect(own.status).toBe(200);
  expect(mockConfirmCash).toHaveBeenCalledTimes(1);

  mockGrantedCapabilities.add('execution.cash.confirm@CG');
  const cross = await request(app())
    .post('/api/admin/workspaces/operations/market/CG/orders/CMD-CG-001/confirm-cash').send({});
  expect(cross.status).toBe(403);
  expect(cross.body.code).toBe('relay_actor_market_mismatch');
  expect(mockConfirmCash).toHaveBeenCalledTimes(1);
});

test('users.role seul ne bloque ni n accorde une action : seule la capability exacte décide', async () => {
  mockUserRole = 'agent_hub';
  mockGrantedCapabilities = new Set(['execution.cash.confirm@CM']);

  const res = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/orders/CMD-CM-001/confirm-cash').send({});

  expect(res.status).toBe(200);
  expect(mockConfirmCash).toHaveBeenCalledTimes(1);
});

test('market_operator peut consommer une execution capability explicitement déléguée', async () => {
  mockUserRole = 'market_operator';
  const res = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/parcels/PCL-CM-001/ship').send({ reason: 'scanner_unavailable' });

  expect(res.status).toBe(200);
  expect(mockScanParcel).toHaveBeenCalledWith(
    'PCL-CM-001',
    'ship',
    expect.objectContaining({ id: 'market-cm-id', code: 'CM' }),
    expect.objectContaining({ role: 'agent_hub' }),
    expect.objectContaining({ reason: 'scanner_unavailable' })
  );
});

test('autorité dashboard globale ne donne aucun droit de mutation Opérations', async () => {
  mockGlobalAllowed = true;
  mockGrantedCapabilities.clear();

  const read = await request(app()).get('/api/admin/workspaces/operations/market/CG');
  const act = await request(app())
    .post('/api/admin/workspaces/operations/market/CG/distribution/run').send({});

  expect(read.status).toBe(200);
  expect(act.status).toBe(403);
  expect(act.body.code).toBe('MARKET_CAPABILITY_REQUIRED');
  expect(mockRunDistribution).not.toHaveBeenCalled();
});

test('répartir UNE commande : même capability exacte que « Répartir ce marché », audit avant mutation', async () => {
  mockDistributeSingleOrder.mockResolvedValueOnce({ order_ref: 'CMD-CM-001', success: true });
  const ok = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/orders/CMD-CM-001/distribute').send({});
  expect(ok.status).toBe(200);
  expect(ok.body.action).toBe('distribute_order');
  expect(mockDistributeSingleOrder).toHaveBeenCalledWith('CMD-CM-001', expect.objectContaining({ code: 'CM' }));
  expect(mockResolveAuthorization).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    marketCode: 'CM',
    requiredCapability: 'execution.distribution.run',
  }));

  mockDistributeSingleOrder.mockClear();
  mockGrantedCapabilities.delete('execution.distribution.run@CM');
  const denied = await request(app())
    .post('/api/admin/workspaces/operations/market/CM/orders/CMD-CM-001/distribute').send({});
  expect(denied.status).toBe(403);
  expect(mockDistributeSingleOrder).not.toHaveBeenCalled();
});

test('GET supply réutilise la projection canonique du Kanban pour les jalons',()=>{
  const source=require('fs').readFileSync(require('path').join(__dirname,'../../routes/admin-operations-workspace.js'),'utf8');
  expect(source).toContain('summarizeMarket(market, dossier)');
  expect(source).toContain('stage_states: row.stage_states');
  expect(source).toContain('...dossier, hub_journeys');
});

test('le focus physique QR est transmis sans recomputation UI',()=>{
 const source=require('fs').readFileSync(require('path').join(__dirname,'../../routes/admin-operations-workspace.js'),'utf8');
 expect(source).toContain('physical_focus: row.physical_focus');
});

test('qualité réception : capability de réception obligatoire, même avec un rôle admin',async()=>{
  mockGrantedCapabilities.delete('execution.parcel.receive@CM');
  const result=await request(app()).post('/api/admin/workspaces/operations/market/CM/supply/receipts/30000000-0000-4000-8000-000000000001/quality').send({purchase_order_id:'10000000-0000-4000-8000-000000000001',to_state:'IDENTIFIED'});
  expect(result.status).toBe(403);
});
test('qualité réception : une étape non autorisée est refusée avant mutation',async()=>{
  const result=await request(app()).post('/api/admin/workspaces/operations/market/CM/supply/receipts/30000000-0000-4000-8000-000000000001/quality').send({purchase_order_id:'10000000-0000-4000-8000-000000000001',to_state:'PACKED'});
  expect(result.status).toBe(400);
  expect(result.body.code).toBe('HUB_RECEIPT_QUALITY_INVALID');
});
test('qualité réception : verrou et contrôle de toutes les allocations avant transition',()=>{
  const block=routeSource.slice(routeSource.indexOf("'/market/:marketCode/supply/receipts/:unitId/quality'"),routeSource.indexOf('// Identités QR opaques'));
  expect(block).toContain("attachHubExecutionCapability('execution.parcel.receive')");
  expect(block).toContain("unit_type='SUPPLIER_PACKAGE' FOR UPDATE");
  expect(block).toContain('a.market_id=$2 AND a.purchase_order_id=$3');
  expect(block).toContain('Number(scope.total)!==Number(scope.matching)');
  expect(block).toContain('physicalIdentity.transitionPhysicalUnit(client');
});

describe('V3 réception fournisseur : routes protégées et inactives par défaut',()=>{
 const db=require('../../db');
 const receipt='/api/admin/workspaces/operations/market/CM/supply/receipt-checks';
 const returns='/api/admin/workspaces/operations/market/CM/supply/receipt-check-lines/line-1/returns';
 const payload={purchase_order_id:'po-1',reference:'RECEIPT-1',physical_confirmed:true,observations:[]};
 let prior;
 beforeEach(()=>{
  prior=process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;
  process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED='true';
  mockObserveSupplierReceipt.mockResolvedValue({check:{id:'check-1',conforming_unit_id:'unit-1'},replayed:false});
  mockAttestSupplierReturn.mockResolvedValue({attestation:{id:'return-1'},replayed:false});
  mockCompleteOrdersForPhysicalUnit.mockResolvedValue([]);
  // Real guard: advisory locking and an empty active-lease read on this mocked transaction.
  mockQualityTransactionClient.query.mockReset().mockResolvedValue({rows:[]});
 });
 afterEach(()=>{
  if(prior===undefined)delete process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;
  else process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED=prior;
 });
 test('désactivée par défaut, aucune mutation',async()=>{
  delete process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;
  expect((await request(app()).post(receipt).send(payload)).status).toBe(404);
  expect((await request(app()).post(returns).send({})).status).toBe(404);
  expect(db.withTransaction).not.toHaveBeenCalled();
 });
 test('marché en lecture seule même avec capability déléguée',async()=>{
  mockUserRole='market_operator';
  expect((await request(app()).post(receipt).send(payload)).status).toBe(403);
  expect(db.withTransaction).not.toHaveBeenCalled();
 });
 test('capability exacte requise pour admin et marché client interdit',async()=>{
  mockGrantedCapabilities.delete('execution.parcel.receive@CM');
  expect((await request(app()).post(receipt).send(payload)).status).toBe(403);
  expect((await request(app()).post(receipt).send({...payload,market_id:'foreign'})).status).toBe(400);
  expect(db.withTransaction).not.toHaveBeenCalled();
 });
 test('constat transactionnel avec scope et acteur serveur, complétude après commit',async()=>{
  const response=await request(app()).post(receipt).send(payload);
  expect(response.status).toBe(201);
  expect(mockObserveSupplierReceipt).toHaveBeenCalledWith(mockQualityTransactionClient,{purchaseOrderId:'po-1',marketId:'market-cm-id',actorId:'admin-1',reference:'RECEIPT-1',observations:[],physicalConfirmed:true});
  expect(mockCompleteOrdersForPhysicalUnit).toHaveBeenCalledWith('unit-1',{actor:{id:'admin-1'}});
 });
 test('rejeu sans nouveau statut 201 et rattrapage de complétude',async()=>{
  mockObserveSupplierReceipt.mockResolvedValueOnce({check:{id:'check-1',conforming_unit_id:'unit-1'},replayed:true});
  const response=await request(app()).post(receipt).send(payload);
  expect(response.status).toBe(200);
  expect(mockCompleteOrdersForPhysicalUnit).toHaveBeenCalledTimes(1);
 });
 test('réception réservée à une autre session : refus avant toute mutation',async()=>{
  mockQualityTransactionClient.query.mockImplementation(async sql=>({rows:String(sql).includes('FROM hub_task_leases')
    ? [{actor_id:'other-actor',session_token:'00000000-0000-4000-8000-000000000001'}] : []}));
  const response=await request(app()).post(receipt).send(payload);
  expect(response.status).toBe(409);
  expect(response.body.code).toBe('HUB_TASK_LEASE_REQUIRED');
  expect(mockObserveSupplierReceipt).not.toHaveBeenCalled();
  expect(mockCompleteOrdersForPhysicalUnit).not.toHaveBeenCalled();
 });
 test('retour physique sans complétude, ni paiement',async()=>{
  const response=await request(app()).post(returns).send({reference:'RET-1',quantity:1,physical_confirmed:true});
  expect(response.status).toBe(201);
  expect(mockAttestSupplierReturn).toHaveBeenCalledWith(mockQualityTransactionClient,{checkLineId:'line-1',marketId:'market-cm-id',actorId:'admin-1',reference:'RET-1',quantity:1,physicalConfirmed:true});
  expect(mockCompleteOrdersForPhysicalUnit).not.toHaveBeenCalled();
 });
});

test('projection V3 des retours : scope serveur et activation explicite',async()=>{
 const old=process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;
 const url='/api/admin/workspaces/operations/market/CM/supply/receipt-checks?purchase_order_id=po-1';
 try{
  process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED='true';
  mockListSupplierReceiptChecks.mockResolvedValueOnce({eligible:true,checks:[]});
  expect((await request(app()).get(url)).status).toBe(200);
  expect(mockListSupplierReceiptChecks).toHaveBeenCalledWith(require('../../db'),{purchaseOrderId:'po-1',marketId:'market-cm-id'});
  mockUserRole='market_operator';
  expect((await request(app()).get(url)).status).toBe(403);
  mockUserRole='admin';delete process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;
  expect((await request(app()).get(url)).status).toBe(404);
 }finally{if(old===undefined)delete process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED;else process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED=old;}
});
