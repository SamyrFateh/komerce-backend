'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const { EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL } = require('../../services/signal-simulation-scope');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
afterAll(() => pool.end());

describe('signaux de Pilotage — commandes de simulation exclues (lot 7)', () => {
  test('prédicat réel/RCT1 : seul le signal d’une commande simulée est masqué', async () => {
    const client = await pool.connect();
    const realOrder = crypto.randomUUID();
    const simOrder = crypto.randomUUID();
    try {
      await client.query('BEGIN');
      // Tables TEMP : elles masquent orders/signals le temps de la transaction (aucune écriture durable).
      await client.query('CREATE TEMP TABLE orders (id uuid, simulation_scope text, market_id uuid) ON COMMIT DROP');
      await client.query('CREATE TEMP TABLE signals (ref text, entity_type text, entity_id text, market_id uuid) ON COMMIT DROP');
      await client.query('INSERT INTO orders (id,simulation_scope) VALUES ($1, NULL), ($2, \'RCT1\')', [realOrder, simOrder]);
      await client.query(
        `INSERT INTO signals (ref,entity_type,entity_id) VALUES
           ('order-real', 'order', $1), ('order-sim', 'order', $2),
           ('parcel', 'parcel', $2), ('no-entity', NULL, NULL), ('order-unknown', 'order', $3)`,
        [realOrder, simOrder, crypto.randomUUID()]
      );
      const { rows } = await client.query(
        `SELECT s.ref FROM signals s WHERE ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL} ORDER BY s.ref`
      );
      expect(rows.map(r => r.ref)).toEqual(['no-entity', 'order-real', 'order-unknown', 'parcel']);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  test.each([
    ['services/dashboard-pilotage-market.js'],
    ['services/dashboard-metrics/control-tower.js'],
    ['services/dashboard-operations.js'],
    ['services/action-center-agent-scope.js'],
    ['routes/admin-dashboard.js'],
    ['services/signal-admin-service.js'],
    ['services/radar-queries.js'],
  ])('%s filtre les signaux de commandes simulées', (file) => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
    expect(source).toMatch(/EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL/);
    expect(source).toMatch(/require\('[^']*signal-simulation-scope'\)/);
  });
});

 
describe('signal admin — PostgreSQL: elapsed snooze is read-only until an explicit writer', () => {
  test('real SELECT predicates, global/market isolation, persisted state and guarded transitions', async () => {
    const client = await pool.connect();
    const marketA = crypto.randomUUID();
    const marketB = crypto.randomUUID();
    const refs = ['KSG-900001', 'KSG-900002', 'KSG-900003', 'KSG-900004', 'KSG-900005', 'KSG-900006'];
    const ids = refs.map(() => crypto.randomUUID());
    const executed = [];
    let admin, workspace;
    try {
      await client.query('BEGIN');
      // Technical CI fixture: transaction-local tables only; never durable business data.
      await client.query('CREATE TEMP TABLE orders (id uuid, simulation_scope text, market_id uuid) ON COMMIT DROP');
      await client.query('CREATE TEMP TABLE parcels (id uuid, order_id uuid) ON COMMIT DROP');
      await client.query(`CREATE TEMP TABLE signals (
        id uuid PRIMARY KEY, signal_ref text NOT NULL, market_id uuid,
        status text NOT NULL, snoozed_until timestamptz, severity text NOT NULL,
        signal_type text NOT NULL, owner_role text, entity_type text, entity_id text,
        created_at timestamptz DEFAULT NOW(), updated_at timestamptz DEFAULT NOW()
      ) ON COMMIT DROP`);
      const fixtures = [
        [null, 'snoozed', '-1 hour'],
        [marketA, 'snoozed', '-1 hour'],
        [marketA, 'snoozed', '1 hour'],
        [marketB, 'snoozed', '-1 hour'],
        [marketA, 'open', null],
        [marketA, 'resolved', null],
      ];
      for (let i = 0; i < fixtures.length; i++) {
        const [market, status, interval] = fixtures[i];
        await client.query(`INSERT INTO signals
          (id, signal_ref, market_id, status, snoozed_until, severity, signal_type)
          VALUES ($1,$2,$3,$4,NOW()+$5::interval,'warning','sla_breach')`,
          [ids[i], refs[i], market, status, interval]);
      }
      // Route the actual service SQL through the same PostgreSQL transaction,
      // not a fabricated rows response; generation is outside this read proof.
      jest.isolateModules(() => {
        jest.doMock('../../db', () => ({
          query: (sql, params) => { executed.push(sql); return client.query(sql, params); },
        }));
        jest.doMock('../../services/signal-service', () => ({
          generateSignals: () => { throw new Error('unexpected generation during read proof'); },
        }));
        admin = require('../../services/signal-admin-service');
        workspace = require('../../services/action-center-workspace');
      });
      const snapshot = async () => (await client.query(
        'SELECT id, status, snoozed_until, updated_at FROM signals ORDER BY id'
      )).rows;
      const before = await snapshot();
      const global = await workspace.buildWorkspace();
      expect(global.signals.map(s => s.signal_ref)).toEqual([refs[0]]);
      expect(global.signals[0]).toMatchObject({ status: 'open', actions: expect.arrayContaining(['acknowledge', 'snooze']) });
      expect(global.summary.total_active).toBe(1);
      const scoped = await workspace.buildMarketWorkspace({ id: marketA, code: 'CM' });
      expect(scoped.signals.map(s => s.signal_ref).sort()).toEqual([refs[1], refs[4]].sort());
      expect(scoped.summary.total_active).toBe(2);
      expect(scoped.pagination.total).toBe(2);
      const explicitOpen = await admin.listSignals({ market_id: marketA, status: 'open' });
      expect(explicitOpen.signals.map(s => s.signal_ref).sort()).toEqual([refs[1], refs[4]].sort());
      expect(explicitOpen.total).toBe(2);
      const explicitSnoozed = await admin.listSignals({ market_id: marketA, status: 'snoozed' });
      expect(explicitSnoozed.signals.map(s => s.signal_ref)).toEqual([refs[2]]);
      expect(explicitSnoozed.total).toBe(1);
      const explicitResolved = await admin.listSignals({ market_id: marketA, status: 'resolved' });
      expect(explicitResolved.signals.map(s => s.signal_ref)).toEqual([refs[5]]);
      expect(explicitResolved.total).toBe(1);
      expect(executed.length).toBeGreaterThan(0);
      expect(executed.every(sql => /^SELECT\b/i.test(sql.trim()))).toBe(true);
      expect(await snapshot()).toEqual(before);

      expect(await admin.acknowledgeById(ids[1], marketB, client)).toBeNull();
      expect(await admin.acknowledgeById(ids[2], marketA, client)).toBeNull();
      expect(await admin.snoozeByRef(refs[2], 12, marketA, client)).toBeNull();
      expect(await snapshot()).toEqual(before);
      const ack = await admin.acknowledgeById(ids[1], marketA, client);
      expect(ack.status).toBe('acknowledged');
      const stored = await client.query('SELECT status, snoozed_until FROM signals WHERE id=$1', [ids[1]]);
      expect(stored.rows[0]).toEqual({ status: 'acknowledged', snoozed_until: null });
      const rescheduled = await admin.snoozeByRef(refs[3], 12, marketB, client);
      expect(rescheduled.status).toBe('snoozed');
      const persisted = await client.query('SELECT snoozed_until > NOW() AS future FROM signals WHERE id=$1', [ids[3]]);
      expect(persisted.rows[0].future).toBe(true);
    } finally {
      jest.dontMock('../../db');
      jest.dontMock('../../services/signal-service');
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

test('litiges : seuls les dossiers réels rattachés au marché exact sont visibles',async()=>{
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query('CREATE TEMP TABLE orders (id uuid, simulation_scope text, market_id uuid) ON COMMIT DROP');
  await c.query('CREATE TEMP TABLE parcels (id uuid, order_id uuid) ON COMMIT DROP');
  await c.query('CREATE TEMP TABLE disputes (id uuid, order_id uuid) ON COMMIT DROP');
  await c.query('CREATE TEMP TABLE signals (ref text, entity_type text, entity_id text, market_id uuid) ON COMMIT DROP');
  const [a,b,o1,o2,d1,d2,missing]=Array.from({length:7},()=>crypto.randomUUID());
  await c.query("INSERT INTO orders VALUES ($1,NULL,$3),($2,'RCT1',$3)",[o1,o2,a]);
  await c.query('INSERT INTO disputes VALUES ($1,$3),($2,$4)',[d1,d2,o1,o2]);
  await c.query("INSERT INTO signals VALUES ('real','dispute',$1,$3),('other','dispute',$1,$4),('sim','dispute',$2,$3),('missing','dispute',$5,$3),('global','dispute',$1,NULL)",[d1,d2,a,b,missing]);
  const {rows}=await c.query(`SELECT ref FROM signals s WHERE ${EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL} ORDER BY ref`);
  expect(rows).toEqual([{ref:'real'}]);
 }finally{await c.query('ROLLBACK');c.release();}
});
