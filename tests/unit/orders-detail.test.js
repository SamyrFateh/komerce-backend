'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const request = require('supertest');
const express = require('express');

const mockDbQuery = jest.fn();
jest.mock('../../db', () => ({
  query: (...args) => mockDbQuery(...args),
}));

const mockState = { user: null };
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, res, next) => {
    if (!mockState.user) return res.status(401).json({ error: 'unauthenticated' });
    req.user = mockState.user;
    next();
  },
}));
jest.mock('../../middleware/soft-auth', () => ({
  softAuthenticate: (req, _res, next) => {
    if (mockState.user) req.user = mockState.user;
    next();
  },
}));

const router = require('../../routes/orders/detail');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/orders', router);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  return app;
}

const BASE_ORDER = {
  id: 'order-uuid-1',
  user_id: 'u1',
  relais_id: 'relay-1',
  market_id: 'market-1',
  reference: 'K12345',
  status: 'shipped',
  total_kmf: 10000,
  total_eur: 20,
  payment_mode: 'cash',
  payment_status: 'paid',
  cash_ref_code: 'SECRET-CASH',
  pickup_secret_last4: 'PICK',
  confection_type: null,
  module_type: null,
  module_size: null,
  module_retouche: null,
  purchasing_at: null,
  shipped_at: null,
  in_transit_at: null,
  destination_island: null,
  routing_mode: null,
  transit_hub: null,
  available_at: null,
  collected_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  supplier_name: 'ACME',
  supplier_invoice_url: 'https://supplier.example/inv.pdf',
  relais_name: null,
  relais_address: null,
  relais_phone: null,
  relais_hours: null,
  relais_zone: null,
};

describe('GET /api/orders/:ref', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockState.user = null;
  });

  it('retourne 404 si la commande est introuvable', async () => {
    mockDbQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get('/api/orders/K99999');
    expect(res.status).toBe(404);
  });

  it('public (non authentifie) : ne recoit que reference/status/created_at/parcels, jamais cash_ref_code ou pickup_code', async () => {
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] }) // SELECT order
      .mockResolvedValueOnce({ rows: [] }) // SELECT items (non atteint en fait car retour anticipe pour public)
      .mockResolvedValueOnce({ rows: [] }) // history
      .mockResolvedValueOnce({ rows: [{ reference: 'PCL1', status: 'in_transit' }] }); // parcels

    const res = await request(buildApp()).get('/api/orders/K12345');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      reference: 'K12345',
      status: 'shipped',
      created_at: BASE_ORDER.created_at,
      parcels: [{ reference: 'PCL1', status: 'in_transit' }],
    });
    expect(res.body.cash_ref_code).toBeUndefined();
    expect(res.body.pickup_code).toBeUndefined();
    // HUB-B : le suivi public inclut les colis partagés (appartenance par lignes)
    expect(mockDbQuery.mock.calls[3][0]).toContain('parcel_items');
    expect(res.body.supplier_name).toBeUndefined();
  });

  it("client authentifie (role 'client') : pas de cash_ref_code, pas de pickup_code, pas de champs fournisseur", async () => {
    mockState.user = { id: 'u1', role: 'client' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] })
      .mockResolvedValueOnce({ rows: [] }) // items
      .mockResolvedValueOnce({ rows: [] }); // history

    const res = await request(buildApp()).get('/api/orders/K12345');

    expect(res.status).toBe(200);
    expect(res.body.cash_ref_code).toBeUndefined();
    expect(res.body.pickup_code).toBeUndefined();
    expect(res.body.supplier_name).toBeUndefined();
    expect(res.body.reference).toBe('K12345');
  });

  it('retourne 404 sans détail si un client authentifié cherche la commande d’un autre client', async () => {
    mockState.user = { id: 'intruder', role: 'client' };
    mockDbQuery.mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, user_id: 'owner' }] });
    const res = await request(buildApp()).get('/api/orders/K12345');
    expect(res.status).toBe(404);
    expect(res.body).not.toHaveProperty('reference');
    expect(mockDbQuery).toHaveBeenCalledTimes(1);
  });

  it("agent_hub : voit cash_ref_code (isAdmin) mais PAS pickup_code (reserve a admin/agent_relais)", async () => {
    mockState.user = { id: 'hub1', role: 'agent_hub' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/orders/K12345');

    expect(res.body.cash_ref_code).toBe('SECRET-CASH');
    expect(res.body.pickup_code).toBeUndefined();
  });

  it('agent_relais : voit cash_ref_code et pickup_code mais pas les champs fournisseur (admin seulement)', async () => {
    mockState.user = { id: 'rel1', role: 'agent_relais', relais_id: 'relay-1' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/orders/K12345');

    expect(res.body.cash_ref_code).toBe('SECRET-CASH');
    expect(res.body.pickup_code).toBe('•••-•PI-CK');
    expect(res.body.supplier_name).toBeUndefined();
  });

  it('admin : voit tout, y compris les champs fournisseur', async () => {
    mockState.user = { id: 'adm1', role: 'admin' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/orders/K12345');

    expect(res.body.cash_ref_code).toBe('SECRET-CASH');
    expect(res.body.pickup_code).toBe('•••-•PI-CK');
    expect(res.body.supplier_name).toBe('ACME');
    expect(res.body.supplier_invoice_url).toBe('https://supplier.example/inv.pdf');
  });

  it('utilise la requete par id (UUID) quand le param ressemble a un UUID, par reference sinon', async () => {
    mockDbQuery
      .mockResolvedValueOnce({ rows: [BASE_ORDER] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await request(buildApp()).get('/api/orders/3f1a9b2c-1234-4abc-89ab-1234567890ab');

    const firstCallSql = mockDbQuery.mock.calls[0][0];
    expect(firstCallSql).toContain('WHERE o.id = $1');
  });
});

describe('V2 — recherche et détail contextualisés', () => {
  const parent = {...BASE_ORDER, reference:'KM-MO01-B7Q4X00'};
  const item = {id:'item-1',quantity:2};
  beforeEach(()=>{jest.resetAllMocks();mockState.user={id:'u1',role:'client'};});
  it('résout le numéro court avec marché/relais et prouve l’ordinal après autorisation',async()=>{
    mockDbQuery.mockResolvedValueOnce({rows:[parent]})
      .mockResolvedValueOnce({rows:[{order_item_id:item.id,ordinal:2}]})
      .mockResolvedValueOnce({rows:[item]})
      .mockResolvedValueOnce({rows:[]})
      .mockResolvedValueOnce({rows:[{order_item_id:item.id,ordinal:1},{order_item_id:item.id,ordinal:2}]});
    const res=await request(buildApp()).get('/api/orders/B7Q4X02?market_code=KM&relay_code=MO01');
    expect(res.status).toBe(200);
    expect(mockDbQuery.mock.calls[0][1]).toEqual([parent.reference]);
    expect(mockDbQuery.mock.calls[1][1]).toEqual([parent.id,2]);
    expect(res.body).toMatchObject({reference:parent.reference,short_reference:'B7Q4X00',reference_version:2,
      matched_article:{order_item_id:item.id,article_reference:'KM-MO01-B7Q4X02',article_short_reference:'B7Q4X02'}});
    expect(res.body.items[0].article_references.map(x=>x.article_short_reference)).toEqual(['B7Q4X01','B7Q4X02']);
  });
  it('ne devine pas le relais d’un numéro court',async()=>{
    mockDbQuery.mockResolvedValueOnce({rows:[]});
    const res=await request(buildApp()).get('/api/orders/B7Q4X01');
    expect(res.status).toBe(404);
    expect(mockDbQuery.mock.calls[0][1]).toEqual(['B7Q4X01']);
    expect(mockDbQuery).toHaveBeenCalledTimes(1);
  });
  it('exige les deux éléments du contexte explicite',async()=>{
    const res=await request(buildApp()).get('/api/orders/B7Q4X01?market_code=KM');
    expect(res.status).toBe(400);
    expect(mockDbQuery).not.toHaveBeenCalled();
  });
  it('ne divulgue pas un article à un lecteur anonyme',async()=>{
    mockState.user=null;
    const res=await request(buildApp()).get('/api/orders/KM-MO01-B7Q4X01');
    expect(res.status).toBe(404);
    expect(mockDbQuery).not.toHaveBeenCalled();
  });
  it('refuse la portée étrangère avant la lecture des unités',async()=>{
    mockState.user={id:'other',role:'agent_relais',relais_id:'relay-2'};
    mockDbQuery.mockResolvedValueOnce({rows:[parent]});
    const res=await request(buildApp()).get('/api/orders/KM-MO01-B7Q4X01');
    expect(res.status).toBe(404);
    expect(mockDbQuery).toHaveBeenCalledTimes(1);
  });
  it('refuse une référence d’unité non réservée',async()=>{
    mockDbQuery.mockResolvedValueOnce({rows:[parent]}).mockResolvedValueOnce({rows:[]});
    const res=await request(buildApp()).get('/api/orders/KM-MO01-B7Q4X99');
    expect(res.status).toBe(404);
    expect(mockDbQuery).toHaveBeenCalledTimes(2);
  });
  it('conserve la lecture exacte d’un ancien K+6 même si sa forme ressemble au court V2',async()=>{
    mockDbQuery.mockResolvedValueOnce({rows:[{...BASE_ORDER,reference:'K7Q4X01'}]})
      .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
    const res=await request(buildApp()).get('/api/orders/K7Q4X01');
    expect(res.status).toBe(200);
    expect(res.body.reference).toBe('K7Q4X01');
    expect(res.body.short_reference).toBeUndefined();
  });
});

describe('GET /api/orders/:id/history', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockState.user = null;
  });

  it('401 si non authentifie (authenticate bloque)', async () => {
    const res = await request(buildApp()).get('/api/orders/order-1/history');
    expect(res.status).toBe(401);
  });

  it("403 si l'utilisateur non privilegie ne possede pas la commande", async () => {
    mockState.user = { id: 'u1', role: 'client' };
    mockDbQuery.mockResolvedValueOnce({ rows: [] }); // pas de commande pour cet user
    const res = await request(buildApp()).get('/api/orders/order-1/history');
    expect(res.status).toBe(404);
  });

  it('200 et historique si l\'utilisateur possede la commande', async () => {
    mockState.user = { id: 'u1', role: 'client' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [{ id: 'order-1', user_id: 'u1', relais_id: 'relay-1', market_id: 'market-1' }] })
      .mockResolvedValueOnce({ rows: [{ status: 'shipped', note: null, created_at: 't1', changed_by_name: null }] });

    const res = await request(buildApp()).get('/api/orders/order-1/history');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it('masque l’existence de la commande à un agent d’un autre relais', async () => {
    mockState.user = { id: 'rel2', role: 'agent_relais', relais_id: 'relay-2' };
    mockDbQuery.mockResolvedValueOnce({ rows: [{
      id: 'order-1', user_id: 'u1', relais_id: 'relay-1', market_id: 'market-1',
    }] });

    const res = await request(buildApp()).get('/api/orders/order-1/history');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Commande introuvable');
    expect(mockDbQuery).toHaveBeenCalledTimes(1);
  });

  it('admin/agent_hub/agent_relais sautent la verification de propriete', async () => {
    mockState.user = { id: 'adm1', role: 'admin' };
    mockDbQuery
      .mockResolvedValueOnce({ rows: [{ id: 'order-1', user_id: 'u1', relais_id: 'relay-1', market_id: 'market-1' }] })
      .mockResolvedValueOnce({ rows: [{ status: 'shipped', note: null, created_at: 't1', changed_by_name: 'Hub' }] });

    const res = await request(buildApp()).get('/api/orders/order-1/history');
    expect(res.status).toBe(200);
    expect(mockDbQuery).toHaveBeenCalledTimes(2);
  });
});
