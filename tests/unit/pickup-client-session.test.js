'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35 R3: one client QR/code opens one client x relay pickup session by attested, not-yet-handed UNIT
 *        (replay, expiry, old QR, scope, partial, unpaid, local stock, red scan never cancels the session).
 */
const core = require('../../services/qr-collection-core');

jest.mock('../../services/pickup-collection-recorder', () => ({
  recordCanonicalCollection: jest.fn(),
  mapCanonicalCollectionError: jest.fn(() => null),
}));
const { recordCanonicalCollection } = require('../../services/pickup-collection-recorder');

const U = { client: 'c1', relay: 'r1', relay2: 'r2', agent: 'a1' };
const agent = { id: U.agent, role: 'agent_relais', relais_id: U.relay };

// In-memory double of the statements the session authority issues.
function fakeDb({ units, labels, skuCodes = {}, orders, receivedUnits = [], parcelRefs = {} }) {
  const sessions = []; const items = [];
  const client = {
    query: jest.fn(async (sql, a = []) => {
      if (sql.includes('SUM(pi.qty_received - pi.qty_collected)::int AS available')) {
        return { rows: units.filter(u => u.user_id === a[0] && u.relais_id === a[1] && u.paid && u.available > 0) };
      }
      if (sql.includes('SELECT order_item_id, COUNT(*)::int AS n FROM pickup_client_session_items')) {
        const by = {}; items.filter(i => i.session_id === a[0]).forEach(i => { by[i.order_item_id] = (by[i.order_item_id] || 0) + 1; });
        return { rows: Object.entries(by).map(([order_item_id, n]) => ({ order_item_id, n })) };
      }
      if (sql.includes("SET status=CASE WHEN expires_at<=now() THEN 'EXPIRED' ELSE 'REVOKED' END")) {
        sessions.filter(s => s.user_id === a[0] && s.relais_id === a[1] && ['ISSUED', 'OPEN'].includes(s.status)).forEach(s => { s.status = new Date(s.expires_at) <= new Date() ? 'EXPIRED' : 'REVOKED'; s.closed_at = new Date(); });
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO pickup_client_sessions')) {
        const s = { id: 's' + (sessions.length + 1), user_id: a[0], relais_id: a[1], token_hash: a[2], code_hash: a[3], expires_at: a[4], status: 'ISSUED', attempts: 0 };
        sessions.push(s); return { rows: [{ id: s.id }] };
      }
      if (sql.includes('WHERE (token_hash=$1 OR code_hash=$1) AND relais_id=$2')) {
        return { rows: sessions.filter(s => (s.token_hash === a[0] || s.code_hash === a[0]) && s.relais_id === a[1]) };
      }
      if (sql.includes("SET status='OPEN'")) {
        const s = sessions.find(x => x.id === a[0] && x.status === 'ISSUED');
        if (!s) return { rows: [] }; s.status = 'OPEN'; s.opened_by = a[1]; s.opened_at = new Date(); return { rows: [s] };
      }
      if (sql.includes('WHERE id=$1 AND relais_id=$2 AND opened_at IS NOT NULL')) {
        return { rows: sessions.filter(s => s.id === a[0] && s.relais_id === a[1] && s.opened_at) };
      }
      if (sql.includes('SELECT * FROM pickup_client_sessions WHERE id=$1')) return { rows: sessions.filter(s => s.id === a[0]) };
      if (sql.includes("SET status='EXPIRED'")) { sessions.find(s => s.id === a[0]).status = 'EXPIRED'; return { rows: [] }; }
      if (sql.includes('SET attempts=attempts+1')) { sessions.find(s => s.id === a[0]).attempts += 1; return { rows: [] }; }
      if (sql.includes("SET status='CONSUMED'")) {
        const s = sessions.find(x => x.id === a[0] && x.status === 'OPEN');
        if (!s) return { rows: [] }; s.status = 'CONSUMED'; return { rows: [{ id: s.id }] };
      }
      if (sql.includes("SET status='CANCELLED', closed_at=now() WHERE id=$1")) { sessions.find(s => s.id === a[0]).status = 'CANCELLED'; return { rows: [] }; }
      if (sql.includes('DELETE FROM pickup_client_session_items i USING pickup_client_sessions s')) {
        if (!sql.includes('s.user_id=$1 AND s.relais_id=$2') || !sql.includes("s.status IN ('EXPIRED','REVOKED','CANCELLED')")) throw new Error('Unscoped release');
        const abandoned = new Set(sessions.filter(s => s.user_id === a[0] && s.relais_id === a[1] && ['EXPIRED','REVOKED','CANCELLED'].includes(s.status)).map(s=>s.id));
        items.splice(0,items.length,...items.filter(i=>!abandoned.has(i.session_id)));
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM pickup_client_session_items')) { items.splice(0, items.length, ...items.filter(i => i.session_id !== a[0])); return { rows: [] }; }
      if (sql.includes('FROM order_reference_unit_receipts r JOIN orders o')) {
        return { rows: receivedUnits.filter(u=>a[2].includes(u.order_item_id) && !items.some(i=>i.order_id===u.order_id&&i.reference_ordinal===u.ordinal&&i.session_id!==a[3]))
          .map(u=>({...u,selected:items.some(i=>i.order_id===u.order_id&&i.reference_ordinal===u.ordinal&&i.session_id===a[3])})) };
      }
      if (sql.includes('FROM order_reference_unit_receipts r')&&sql.includes('JOIN order_reference_unit_labels')) {
        return {rows:receivedUnits.filter(u=>u.order_id===a[0]&&u.order_item_id===a[1]&&u.label_id===a[2])};
      }
      if(sql.includes('FROM order_reference_unit_receipts')&&sql.includes('local_scan_id IS NOT NULL')) {
        return {rows:receivedUnits.filter(u=>a[0].includes(u.order_item_id)&&u.ordinal===a[1]&&u.local_unit)};
      }
      if (sql.includes('FROM hub_scan_labels l')) {
        const l = labels.find(x => (x.qr === a[0] || x.alias === a[0]) && x.relais_id === a[1]);
        return { rows: l ? [{ id: l.id, order_item_id: l.order_item_id }] : [] };
      }
      if (sql.includes('SELECT p.id AS parcel_id')) {
        expect(sql).toContain('p.relais_id=$3');
        expect(sql).toContain("pe.metadata->>'source'='local_relay_receipt'");
        expect(sql).toContain('pi.qty_received > pi.qty_collected AND pi.qty_shipped=0');
        const withCodes = new Set(Object.values(skuCodes).flat());
        const rows=(parcelRefs[a[1]]||[]).filter(p=>p.relay===a[2]&&p.received===true&&!p.cancelled&&p.available>0
          &&a[0].includes(p.order_item_id)&&!withCodes.has(units.find(u=>u.order_item_id===p.order_item_id)?.sku_id));
        return {rows};
      }
      if (sql.includes('FROM product_sku_physical_codes')) return { rows: (skuCodes[a[0]] || []).map(product_sku_id => ({ product_sku_id })) };
      if (sql.includes('INSERT INTO pickup_client_session_items')) {
        if ((a[3] && items.some(i => i.label_id === a[3])) || (a[5] && items.some(i=>i.order_id===a[1]&&i.reference_ordinal===a[5]))) return { rows: [] };
        const it = { id: 'i' + (items.length + 1), session_id: a[0], order_id: a[1], order_item_id: a[2], label_id: a[3], ...(a[5]?{reference_ordinal:a[5]}:{}) };
        items.push(it); return { rows: [{ id: it.id }] };
      }
      if (sql.includes('GROUP BY order_id, order_item_id')) {
        const by = {}; items.filter(i => i.session_id === a[0]).forEach(i => { const k = i.order_id + '|' + i.order_item_id; by[k] = (by[k] || 0) + 1; });
        return { rows: Object.entries(by).map(([k, units]) => { const [order_id, order_item_id] = k.split('|'); return { order_id, order_item_id, units }; }) };
      }
      if (sql.includes('FOR UPDATE OF o')) {
        return { rows: orders.filter(o => o.id === a[2] && o.user_id === a[0] && o.relais_id === a[1] && o.payment_status === 'paid') };
      }
      throw new Error('SQL inattendu: ' + sql);
    }),
  };
  return { client, sessions, items };
}
const unit = (order, item, available, extra = {}) => ({ user_id: U.client, relais_id: U.relay, paid: true, order_id: order,
  order_item_id: item, reference: 'REF-' + order, sku_id: 'sku-' + item, fulfillment_source: 'IMPORT', available, ...extra });
const ord = (id, extra = {}) => ({ id, reference: 'REF-' + id, user_id: U.client, relais_id: U.relay, payment_status: 'paid', status: 'available', ...extra });
const label = (id, order_item_id, alias, extra = {}) => ({ id, order_item_id, alias, qr: 'KQ1_' + id.repeat(32).slice(0, 32).toUpperCase(), relais_id: U.relay, ...extra });

const setup = () => fakeDb({
  // K5A8D24: 5 unités dont 3 déjà remises plus tard réalimentées => 2 disponibles ; K7C2D91: 1 disponible sur 2 ; local: 2.
  units: [unit('o1', 'it1', 2), unit('o2', 'it2', 1), unit('o3', 'it3', 2, { fulfillment_source: 'LOCAL_STOCK' }),
    unit('o4', 'it4', 1, { paid: false }), unit('o5', 'it5', 1, { user_id: 'other' })],
  orders: [ord('o1', { status: 'in_transit' }), ord('o2', { status: 'shipped' }), ord('o3')],
  labels: [label('a', 'it1', 'AAAAAAA2'), label('f', 'it1', 'FFFFFFF2'), label('b', 'it2', 'BBBBBBB2'),
    label('d', 'it5', 'DDDDDDD2'), label('e', 'it1', 'EEEEEEE2', { relais_id: U.relay2 }), label('g', 'it4', 'GGGGGGG2')],
  skuCodes: { '6000000000001': ['sku-it3'] },
});
const issued = db => core.issueClientPickupCredential({ client: db.client, userId: U.client, relaisId: U.relay });
const open = async (db) => { const c = await issued(db); const o = await core.openClientPickupSession({ client: db.client, credential: c.code, agent }); return { cred: c, ...o }; };
const scan = (db, sessionId, code) => core.recordClientSessionScan({ client: db.client, sessionId, agent, code });

beforeEach(() => {
  recordCanonicalCollection.mockReset();
  recordCanonicalCollection.mockResolvedValue({ orderStatus: 'available', partial: true });
});

describe('V35 R3 — session de retrait client x relais par unité', () => {
  test('justificatif stocké haché, jamais en clair', async () => {
    const db = setup(); const cred = await issued(db);
    expect(cred.token).toMatch(/^KPS1_[A-F0-9]{32}$/);
    expect(cred.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const stored = JSON.stringify(db.sessions);
    expect(stored).not.toContain(cred.token); expect(stored).not.toContain(cred.code);
  });

  test('R-B1 : éligibilité par unité, sans filtre sur le statut commande (in_transit/shipped acceptés) ; impayé et autre client masqués', async () => {
    const db = setup(); const { orders } = await open(db);
    expect(orders.map(o => [o.id, o.available])).toEqual([['o1', 2], ['o2', 1], ['o3', 2]]);
    expect(JSON.stringify(orders)).not.toMatch(/amount|montant|price|paid|payment/i);
    const sql = db.client.query.mock.calls.map(c => String(c[0])).join('\n');
    expect(sql).not.toMatch(/o\.status\s*=\s*'available'/);
  });

  test('anti-rejeu, expiration, ancien QR, hors relais', async () => {
    let db = setup(); let c = await issued(db);
    await core.openClientPickupSession({ client: db.client, credential: c.token, agent });
    await expect(core.openClientPickupSession({ client: db.client, credential: c.token, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_ALREADY_USED' });
    db = setup(); c = await core.issueClientPickupCredential({ client: db.client, userId: U.client, relaisId: U.relay, ttlMinutes: -1 });
    await expect(core.openClientPickupSession({ client: db.client, credential: c.code, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_EXPIRED' });
    db = setup(); const old = await issued(db); const fresh = await issued(db);
    await expect(core.openClientPickupSession({ client: db.client, credential: old.token, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_ACTIVE' });
    await expect(core.openClientPickupSession({ client: db.client, credential: fresh.token, agent })).resolves.toBeTruthy();
    db = setup(); c = await issued(db);
    await expect(core.openClientPickupSession({ client: db.client, credential: c.token, agent: { ...agent, relais_id: U.relay2 } })).rejects.toMatchObject({ code: 'PICKUP_SESSION_UNKNOWN' });
  });

  test.each([false,true])('rotation releases unconsumed labels, expired=%s, preserves consumed and other scopes',async expired=>{
    const db=setup();const old=await open(db);
    expect((await scan(db,old.sessionId,'AAAAAAA2')).refused).toBe(false);
    if(expired)db.sessions[0].expires_at=new Date(Date.now()-1000);
    db.sessions.push({id:'consumed',user_id:U.client,relais_id:U.relay,status:'CONSUMED'},
      {id:'other-user',user_id:'other',relais_id:U.relay,status:'EXPIRED'},
      {id:'other-relay',user_id:U.client,relais_id:U.relay2,status:'REVOKED'});
    db.items.push(...['consumed','other-user','other-relay'].map(id=>({session_id:id,label_id:'preserve-'+id})));
    const fresh=await open(db);
    expect(db.sessions[0].status).toBe(expired?'EXPIRED':'REVOKED');
    expect(db.items.map(i=>i.session_id)).toEqual(['consumed','other-user','other-relay']);
    expect((await scan(db,fresh.sessionId,'AAAAAAA2')).refused).toBe(false);
    expect(recordCanonicalCollection).not.toHaveBeenCalled();
  });

  test('la session reste réservée à l’agent qui l’a ouverte, même au sein du même relais', async () => {
    const db = setup(); const { sessionId } = await open(db);
    const otherAgent = { ...agent, id: 'a2' };
    expect(db.sessions[0].opened_by).toBe(agent.id);
    await expect(core.recordClientSessionScan({ client: db.client, sessionId, agent: otherAgent, code: 'AAAAAAA2' }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OWNER' });
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId, agent: otherAgent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OWNER' });
    await expect(core.cancelClientPickupSession({ client: db.client, sessionId, agent: otherAgent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OWNER' });
    expect(db.items).toHaveLength(0);
    expect(recordCanonicalCollection).not.toHaveBeenCalled();
    expect(db.sessions[0].status).toBe('OPEN');
    expect((await scan(db, sessionId, 'AAAAAAA2')).refused).toBe(false);
  });

  test('aucune unité disponible (impayé) : pas de justificatif', async () => {
    const db = fakeDb({ units: [unit('o4', 'it4', 1, { paid: false })], labels: [], orders: [] });
    await expect(issued(db)).rejects.toMatchObject({ code: 'PICKUP_SESSION_NO_ELIGIBLE_ORDER' });
  });

  test('R-B4 : scans refusés (doublon, autre client, impayé, autre relais, inconnu) = retour rouge, la session reste ouverte', async () => {
    const db = setup(); const { sessionId } = await open(db);
    expect((await scan(db, sessionId, 'AAAAAAA2')).refused).toBe(false);
    for (const [code, expected] of [['AAAAAAA2', 'PICKUP_SESSION_ITEM_DUPLICATE'], ['DDDDDDD2', 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'],
      ['GGGGGGG2', 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'], ['EEEEEEE2', 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'], ['ZZZZZZZ2', 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE']]) {
      expect(await scan(db, sessionId, code)).toMatchObject({ refused: true, code: expected, feedback: 'red' });
    }
    for (let i = 0; i < 10; i++) await scan(db, sessionId, 'ZZZZZZZ2');
    expect(db.sessions[0].status).toBe('OPEN');
    expect((await scan(db, sessionId, 'BBBBBBB2')).refused).toBe(false); // un bon scan reste possible après des rouges
  });

  test('plafond par unité disponible : au-delà, refus rouge', async () => {
    const db = setup(); const { sessionId } = await open(db);
    expect((await scan(db, sessionId, 'BBBBBBB2')).refused).toBe(false);
    expect(await scan(db, sessionId, 'BBBBBBB2')).toMatchObject({ refused: true });
  });

  test('R-B3 : stock local dans la même session, identité = code SKU existant, un scan = une unité', async () => {
    const db = setup(); const { sessionId } = await open(db);
    expect((await scan(db, sessionId, '6000000000001')).refused).toBe(false);
    expect((await scan(db, sessionId, '6000000000001')).refused).toBe(false);
    expect(await scan(db, sessionId, '6000000000001')).toMatchObject({ refused: true }); // 2 unités locales seulement
    expect(db.items.filter(i => i.order_item_id === 'it3' && i.label_id === null)).toHaveLength(2);
  });

  test('R-B2 : confirmation = UNE remise atomique par commande avec la liste exacte des unités ; partiel accepté', async () => {
    const db = setup(); const { sessionId } = await open(db);
    await scan(db, sessionId, 'AAAAAAA2'); await scan(db, sessionId, 'BBBBBBB2'); await scan(db, sessionId, '6000000000001');
    const out = await core.confirmClientPickupSession({ client: db.client, sessionId, agent });
    expect(recordCanonicalCollection).toHaveBeenCalledTimes(3);
    const calls = recordCanonicalCollection.mock.calls.map(c => [c[0].order.id, c[0].units]);
    expect(calls).toEqual(expect.arrayContaining([['o1', [{ order_item_id: 'it1', quantity: 1 }]], ['o2', [{ order_item_id: 'it2', quantity: 1 }]],
      ['o3', [{ order_item_id: 'it3', quantity: 1 }]]]));
    expect(out.needs_new_credential).toBe(true);
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OPEN' });
  });

  test('confirmation vide refusée ; annulation sans remise', async () => {
    let db = setup(); let s = await open(db);
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId: s.sessionId, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_EMPTY' });
    db = setup(); s = await open(db); await scan(db, s.sessionId, 'AAAAAAA2');
    await core.cancelClientPickupSession({ client: db.client, sessionId: s.sessionId, agent });
    expect(recordCanonicalCollection).not.toHaveBeenCalled(); expect(db.items).toHaveLength(0);
  });

  test('commande devenue non payée à la confirmation : refus fail-closed', async () => {
    const db = setup(); const { sessionId } = await open(db); await scan(db, sessionId, 'AAAAAAA2');
    db.client.query.mockImplementationOnce(db.client.query.getMockImplementation());
    const impl = db.client.query.getMockImplementation();
    db.client.query.mockImplementation(async (sql, a) => (String(sql).includes('FOR UPDATE OF o') ? { rows: [] } : impl(sql, a)));
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId, agent })).rejects.toMatchObject({ code: 'PICKUP_SESSION_ORDER_NOT_ELIGIBLE' });
  });
});


describe('lecture de reprise de session, sans effet métier', () => {
  const read = (db, sessionId, actor = agent) => core.readClientPickupSession({ client: db.client, sessionId, agent: actor });
  test('session ouverte : mêmes compteurs, lectures seules, aucun secret ni identité', async () => {
    const db = setup(); const { sessionId } = await open(db);
    await scan(db, sessionId, 'AAAAAAA2'); db.client.query.mockClear();
    const out = await read(db, sessionId);
    expect(out).toMatchObject({ sessionId, status: 'OPEN', orders: expect.arrayContaining([{ id: 'o1', reference: 'REF-o1', available: 2, scanned: 1 }]) });
    expect(Object.keys(out).sort()).toEqual(['expiresAt','orders','sessionId','status']);
    expect(JSON.stringify(out)).not.toMatch(/token|hash|code|user_id|amount|payment/i);
    expect(db.client.query.mock.calls.every(([sql]) => /^\s*SELECT\b/i.test(sql) && !/FOR UPDATE/i.test(sql))).toBe(true);
    expect(db.sessions[0].status).toBe('OPEN');
  });
  test('hors relais ou non ouverte = inconnue, rôle sans portée = refus', async () => {
    const db = setup(); const issuedSession = await issued(db);
    await expect(read(db, issuedSession.sessionId)).rejects.toMatchObject({ status:404 });
    const { sessionId } = await open(db);
    await expect(read(db, sessionId, { ...agent, relais_id: U.relay2 })).rejects.toMatchObject({ status:404 });
    await expect(read(db, sessionId, { ...agent, role:'client' })).rejects.toMatchObject({ status:403 });
    await expect(read(db, sessionId, { id:'admin', role:'admin' })).rejects.toMatchObject({ status:403 });
  });
  test('expiration constatée et état terminal visibles sans écriture', async () => {
    const db = setup(); const { sessionId } = await open(db);
    db.sessions[0].expires_at = new Date(Date.now() - 1000); db.client.query.mockClear();
    await expect(read(db, sessionId)).resolves.toMatchObject({ status:'EXPIRED', orders:[] });
    expect(db.sessions[0].status).toBe('OPEN');
    expect(db.client.query).toHaveBeenCalledTimes(1);
    db.sessions[0].status = 'CONSUMED';
    await expect(read(db, sessionId)).resolves.toMatchObject({ status:'CONSUMED', orders:[] });
  });
});

describe('V2 exact receipt and pickup',()=>{
  const parent='KM-MO01-B7Q4X00';
  const received={order_id:'o1',order_item_id:'it1',ordinal:2,local_unit:false,label_id:'b',reference:parent};
  const local={order_id:'o1',order_item_id:'it2',ordinal:3,local_unit:true,reference:parent};
  const make=()=>fakeDb({units:[unit('o1','it1',1,{reference:parent}),unit('o1','it2',1,{reference:parent,fulfillment_source:'LOCAL_STOCK'})],
    labels:[label('a','it1','AAAAAAA2'),label('b','it1','BBBBBBB2')],orders:[ord('o1',{reference:parent})],
    skuCodes:{'6000000000001':['sku-it2']},receivedUnits:[received,local]});
  test('missing label of a received line cannot be handed over; only ordinal 02 was received',async()=>{
    const db=make(),s=await open(db);
    expect(s.orders[0].article_references.map(u=>u.article_short_reference)).toEqual(['B7Q4X02','B7Q4X03']);
    expect((await scan(db,s.sessionId,'AAAAAAA2')).refused).toBe(true);
    expect((await scan(db,s.sessionId,'BBBBBBB2')).refused).toBe(false);
    expect(db.items[0].reference_ordinal).toBe(2);
    expect((await scan(db,s.sessionId,'BBBBBBB2')).refused).toBe(true);
    await core.confirmClientPickupSession({client:db.client,sessionId:s.sessionId,agent});
    expect(recordCanonicalCollection).toHaveBeenCalledWith(expect.objectContaining({pickupSessionId:s.sessionId,units:[{order_item_id:'it1',quantity:1}]}));
  });
  test('local SKU alone cannot choose V2 ordinal; explicit authorized unit attestation can',async()=>{
    const db=make(),s=await open(db);
    expect((await scan(db,s.sessionId,'6000000000001')).refused).toBe(true);
    expect((await scan(db,s.sessionId,'ARTICLE:KM-MO01-B7Q4X99')).refused).toBe(true);
    expect((await scan(db,s.sessionId,'ARTICLE:KM-MO01-B7Q4X03')).refused).toBe(false);
    expect(db.items[0]).toMatchObject({label_id:null,reference_ordinal:3});
    expect((await scan(db,s.sessionId,'ARTICLE:B7Q4X03')).refused).toBe(true);
  });
});

describe('RM5712 legacy local parcel: strict, unique physical receipt',()=>{
  const local=(o,i,n,extra={})=>unit(o,i,n,{fulfillment_source:'LOCAL_STOCK',...extra});
  const parcel=(i,n,extra={})=>({parcel_id:'p-'+i,order_item_id:i,available:n,relay:U.relay,received:true,...extra});
  test('legacy mono-line without SKU code: exact parcel, unit ceiling, partial handover, credential required',async()=>{
    const db=fakeDb({units:[local('o3','it3',2),local('o6','it6',1),unit('o7','it7',1),local('o8','it8',1,{user_id:'other'})],
      orders:[ord('o3'),ord('o6'),ord('o7')],labels:[],skuCodes:{'6000000000009':['sku-it6']},
      parcelRefs:{'PC-3':[parcel('it3',2)],'PC-6':[parcel('it6',1)],'PC-7':[parcel('it7',1)],'PC-8':[parcel('it8',1)],
        'WRONG-RELAY':[parcel('it3',2,{relay:U.relay2})],'CANCELLED':[parcel('it3',2,{cancelled:true})],'UNATTESTED':[parcel('it3',2,{received:false})]}});
    await expect(core.recordClientSessionScan({client:db.client,sessionId:'unknown',agent,code:'PC-3'})).rejects.toMatchObject({code:'PICKUP_SESSION_UNKNOWN'});
    const {sessionId}=await open(db);
    for(const value of ['PC-6','PC-7','PC-8','WRONG-RELAY','CANCELLED','UNATTESTED'])expect(await scan(db,sessionId,value)).toMatchObject({refused:true,code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'});
    expect((await scan(db,sessionId,' pc-3 ')).refused).toBe(false);
    expect(db.items.map(i=>i.order_item_id)).toEqual(['it3']);
    const out=await core.confirmClientPickupSession({client:db.client,sessionId,agent});
    expect(recordCanonicalCollection).toHaveBeenCalledWith(expect.objectContaining({units:[{order_item_id:'it3',quantity:1}]}));
    expect(out.needs_new_credential).toBe(true);
    await expect(core.confirmClientPickupSession({client:db.client,sessionId,agent})).rejects.toMatchObject({code:'PICKUP_SESSION_NOT_OPEN'});
  });
  test('plafond du colis et du dossier ; code SKU existant conservé',async()=>{
    const db=fakeDb({units:[local('o3','it3',2),local('o6','it6',1)],orders:[ord('o3'),ord('o6')],labels:[],
      skuCodes:{'6000000000009':['sku-it6']},parcelRefs:{'PC-3':[parcel('it3',2)],'PC-6':[parcel('it6',1)]}});
    const {sessionId}=await open(db);
    for(let i=0;i<2;i++)expect((await scan(db,sessionId,'PC-3')).refused).toBe(false);
    expect(await scan(db,sessionId,'PC-3')).toMatchObject({refused:true,code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'});
    expect(await scan(db,sessionId,'PC-6')).toMatchObject({refused:true,code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'});
    expect((await scan(db,sessionId,'6000000000009')).refused).toBe(false);
    expect(db.items.map(i=>i.order_item_id)).toEqual(['it3','it3','it6']);
  });
  test('plusieurs lignes sans code physique : aucun choix implicite, session ouverte, aucune remise',async()=>{
    const db=fakeDb({units:[local('o3','it3',2),local('o3','it4',1)],orders:[ord('o3')],labels:[],
      parcelRefs:{'PC-MIX':[parcel('it3',2,{parcel_id:'p1'}),parcel('it4',1,{parcel_id:'p1'})]}});
    const {sessionId}=await open(db);
    for(let i=0;i<2;i++)expect(await scan(db,sessionId,'PC-MIX')).toMatchObject({refused:true,code:'PICKUP_SESSION_ITEM_AMBIGUOUS',feedback:'red'});
    expect(db.items).toHaveLength(0);expect(db.sessions[0].status).toBe('OPEN');
    expect(recordCanonicalCollection).not.toHaveBeenCalled();
  });
  test('V2 multi-ligne : colis générique interdit, chaque référence article prouvée séparément',async()=>{
    const reference='KM-MO01-B7Q4X00';
    const db=fakeDb({units:[local('o3','it3',1,{reference}),local('o3','it4',1,{reference})],orders:[ord('o3',{reference})],labels:[],
      parcelRefs:{'PC-MIX':[parcel('it3',1),parcel('it4',1)]},
      receivedUnits:[{order_id:'o3',order_item_id:'it3',ordinal:1,local_unit:true,reference},
        {order_id:'o3',order_item_id:'it4',ordinal:2,local_unit:true,reference}]});
    const {sessionId}=await open(db);
    expect(await scan(db,sessionId,'PC-MIX')).toMatchObject({refused:true,code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'});
    expect((await scan(db,sessionId,'ARTICLE:B7Q4X02')).refused).toBe(false);
    expect(db.items[0]).toMatchObject({order_item_id:'it4',reference_ordinal:2});
    expect((await scan(db,sessionId,'ARTICLE:B7Q4X02')).refused).toBe(true);
    await core.confirmClientPickupSession({client:db.client,sessionId,agent});
    expect(recordCanonicalCollection).toHaveBeenCalledWith(expect.objectContaining({pickupSessionId:sessionId,units:[{order_item_id:'it4',quantity:1}]}));
  });
});
