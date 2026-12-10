'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

jest.mock('../../db', () => ({ query: jest.fn() }));
const db = require('../../db');
const service = require('../../services/client-index');

const MARKET_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => jest.clearAllMocks());

function row(overrides = {}) {
  return {
    name: 'Amina',
    phone: '+2691234567',
    orders_total: 4,
    orders_valid: 3,
    ltv_kmf: 180000,
    average_basket_kmf: 60000,
    first_order_at: '2026-06-01T10:00:00Z',
    last_order_at: '2026-08-20T10:00:00Z',
    days_since_last_order: 8,
    markets: ['KM'],
    total_count: 1,
    ...overrides,
  };
}

test('normalise recherche, pagination et tri dans des bornes fermées', () => {
  expect(service.normalizeSearch('  Amina  ')).toBe('Amina');
  expect(service.normalizeSearch('x'.repeat(100))).toHaveLength(80);
  expect(service.normalizePage('3')).toBe(3);
  expect(service.normalizePage('0')).toBe(1);
  expect(service.normalizePageSize('500')).toBe(100);
  expect(service.normalizePageSize('bad')).toBe(25);
  expect(service.normalizeSort('ltv')).toBe('ltv');
  expect(service.normalizeSort('DROP TABLE')).toBe('recent');
});

test('scopeFilter reste global avec null et échoue fermé sans marché', () => {
  // L2 : la vue réelle (simulation_scope IS NULL) est le défaut ; le périmètre de recette l'inverse.
  expect(service.scopeFilter(null, 1)).toEqual({ sql: ' AND o.simulation_scope IS NULL', params: [] });
  expect(service.scopeFilter([], 1)).toEqual({ sql: ' AND FALSE', params: [] });
  expect(service.scopeFilter([MARKET_ID], 2)).toEqual({
    sql: ' AND o.market_id = ANY($2::uuid[]) AND o.simulation_scope IS NULL',
    params: [[MARKET_ID]],
  });
  expect(service.scopeFilter([MARKET_ID], 2, 'RCT1')).toEqual({
    sql: ' AND o.market_id = ANY($2::uuid[]) AND o.simulation_scope = $3',
    params: [[MARKET_ID], 'RCT1'],
  });
  expect(service.scopeFilter(null, 1, 'pas valide')).toEqual({ sql: ' AND o.simulation_scope IS NULL', params: [] });
});

test('index marché applique le scope avant agrégation et ne publie aucune UUID', async () => {
  db.query.mockResolvedValue({ rows: [row()] });
  const payload = await service.listClients(
    { search: 'Amina', sort: 'orders', page: 2, page_size: 10 },
    { marketIds: [MARKET_ID], market: { code: 'KM', name: 'Comores', currency: 'KMF' }, now: '2026-08-28T10:00:00Z' }
  );

  const [sql, params] = db.query.mock.calls[0];
  expect(sql).toContain('o.market_id = ANY($1::uuid[])');
  expect(sql).toContain('ORDER BY orders_valid DESC');
  expect(sql).toContain('LOWER(COALESCE(name');
  expect(sql).toContain('LIMIT $3 OFFSET $4');
  expect(params).toEqual([[MARKET_ID], '%amina%', 10, 10]);
  expect(payload.scope).toEqual({ mode: 'market', market: { code: 'KM', name: 'Comores', currency: 'KMF' } });
  expect(payload.pagination).toEqual({ page: 2, page_size: 10, total: 1, total_pages: 1 });
  expect(payload.clients[0]).toMatchObject({ phone: '+2691234567', orders_valid: 3, ltv_kmf: 180000, markets: ['KM'] });
  expect(JSON.stringify(payload)).not.toContain(MARKET_ID);
});

test('index global sans résultat garde total_pages à zéro et paramètres strictement bornés', async () => {
  db.query.mockResolvedValue({ rows: [] });
  const payload = await service.listClients({ sort: 'invalid' }, { marketIds: null, now: 0 });

  const [sql, params] = db.query.mock.calls[0];
  expect(sql).not.toContain('market_id = ANY');
  expect(sql).toContain('ORDER BY last_order_at DESC');
  expect(sql).toContain('LIMIT $1 OFFSET $2');
  expect(params).toEqual([25, 0]);
  expect(payload.scope).toEqual({ mode: 'global', market: null });
  expect(payload.pagination.total_pages).toBe(0);
  expect(payload.clients).toEqual([]);
});


test('index Clients : une page hors limite conserve le total du filtre serveur', async () => {
  db.query.mockResolvedValue({ rows: [row({phone: null, total_count: 26})] });
  const result = await service.listClients({page: 4, page_size: 10, search: 'Amina'}, {marketIds: [MARKET_ID]});
  expect(result.pagination).toEqual({page: 4, page_size: 10, total: 26, total_pages: 3});
  expect(result.clients).toEqual([]);
  const [sql, params] = db.query.mock.calls[0];
  expect(sql).toContain('SELECT COUNT(*)::int AS total_count FROM filtered');
  expect(sql).toContain('FROM census LEFT JOIN paged ON TRUE');
  expect(params).toEqual([[MARKET_ID], '%amina%', 10, 30]);
});


test.each([
  [{}, {}, 2],
  [{page:'2'}, {marketIds:[MARKET_ID]}, 3],
  [{search:'Amina',page:'2'}, {marketIds:[MARKET_ID],simulationScope:'RCT1'}, 5],
])('B3 regression: SQL binds every supplied parameter (%j, %j)', async (query, options, count) => {
  db.query.mockResolvedValue({rows:[row({phone:null,total_count:26})]});
  await service.listClients(query,options);
  const [sql,params]=db.query.mock.calls[0];
  expect(params).toHaveLength(count);
  const placeholders=[...new Set([...sql.matchAll(/\$(\d+)/g)].map(m=>Number(m[1])))].sort((a,b)=>a-b);
  expect(placeholders).toEqual(Array.from({length:count},(_,i)=>i+1));
  expect(sql).toContain('LIMIT $'+(count-1)+' OFFSET $'+count);
});
