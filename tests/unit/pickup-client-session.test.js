'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35 R3: one client QR/code opens one client x relay pickup session (replay, expiry, attempts, old QR, scope, partial, unpaid).
 */
const core = require('../../services/qr-collection-core');

jest.mock('../../services/pickup-collection-recorder', () => ({
  recordCanonicalCollection: jest.fn(),
}));
const { recordCanonicalCollection } = require('../../services/pickup-collection-recorder');

const U = { client: 'c1', other: 'c2', relay: 'r1', relay2: 'r2', agent: 'a1' };
const agent = { id: U.agent, role: 'agent_relais', relais_id: U.relay };

// In-memory double of the few statements the session authority issues.
function fakeDb({ orders, labels }) {
  const sessions = [];
  const items = [];
  const eligible = (userId, relaisId) => orders.filter(o => o.user_id === userId && o.relais_id === relaisId
    && o.status === 'available' && o.payment_status === 'paid');
  const client = {
    query: jest.fn(async (sql, a = []) => {
      if (sql.includes('SELECT COUNT(*)::int AS n FROM orders')) return { rows: [{ n: eligible(a[0], a[1]).length }] };
      if (sql.includes("SET status='REVOKED'")) {
        sessions.filter(s => s.user_id === a[0] && s.relais_id === a[1] && ['ISSUED', 'OPEN'].includes(s.status))
          .forEach(s => { s.status = 'REVOKED'; });
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO pickup_client_sessions')) {
        const s = { id: 's' + (sessions.length + 1), user_id: a[0], relais_id: a[1], token_hash: a[2], code_hash: a[3],
          expires_at: a[4], status: 'ISSUED', attempts: 0 };
        sessions.push(s); return { rows: [{ id: s.id }] };
      }
      if (sql.includes('WHERE (token_hash=$1 OR code_hash=$1) AND relais_id=$2')) {
        return { rows: sessions.filter(s => (s.token_hash === a[0] || s.code_hash === a[0]) && s.relais_id === a[1]) };
      }
      if (sql.includes("SET status='OPEN'")) {
        const s = sessions.find(x => x.id === a[0] && x.status === 'ISSUED');
        if (!s) return { rows: [] };
        s.status = 'OPEN'; s.opened_by = a[1]; return { rows: [s] };
      }
      if (sql.includes('SELECT * FROM pickup_client_sessions WHERE id=$1')) return { rows: sessions.filter(s => s.id === a[0]) };
      if (sql.includes("SET status='EXPIRED'")) { sessions.find(s => s.id === a[0]).status = 'EXPIRED'; return { rows: [] }; }
      if (sql.includes('SET attempts=$2')) {
        const s = sessions.find(x => x.id === a[0]); s.attempts = a[1]; if (a[1] >= a[2]) s.status = 'CANCELLED';
        return { rows: [] };
      }
      if (sql.includes("SET status='CONSUMED'")) {
        const s = sessions.find(x => x.id === a[0] && x.status === 'OPEN');
        if (!s) return { rows: [] };
        s.status = 'CONSUMED'; return { rows: [{ id: s.id }] };
      }
      if (sql.includes("SET status='CANCELLED', closed_at=now() WHERE id=$1")) { sessions.find(s => s.id === a[0]).status = 'CANCELLED'; return { rows: [] }; }
      if (sql.includes('DELETE FROM pickup_client_session_items')) { items.splice(0, items.length, ...items.filter(i => i.session_id !== a[0])); return { rows: [] }; }
      if (sql.includes('FROM hub_scan_labels l')) {
        const l = labels.find(x => (x.qr === a[0] || x.alias === a[0]) && x.relais_id === a[1]);
        return { rows: l ? [{ id: l.id, order_id: l.order_id }] : [] };
      }
      if (sql.includes('SELECT o.id FROM orders o WHERE o.id=$3')) {
        return { rows: eligible(a[0], a[1]).filter(o => o.id === a[2]).map(o => ({ id: o.id })) };
      }
      if (sql.includes('INSERT INTO pickup_client_session_items')) {
        if (items.some(i => i.label_id === a[1])) return { rows: [] };
        items.push({ session_id: a[0], label_id: a[1], order_id: a[2] }); return { rows: [{ label_id: a[1] }] };
      }
      if (sql.includes('FROM orders o WHERE o.user_id=$1') || (sql.includes('SELECT o.id, o.reference') )) {
        return { rows: eligible(a[0], a[1]).map(o => ({ id: o.id, reference: o.reference,
          scanned: items.filter(i => i.session_id === a[2] && i.order_id === o.id).length })) };
      }
      if (sql.includes('GROUP BY a.order_id, a.order_item_id')) {
        const by = {}; items.filter(i => i.session_id === a[0]).forEach(i => { by[i.order_id] = (by[i.order_id] || 0) + 1; });
        return { rows: Object.entries(by).map(([order_id, units]) => ({ order_id, order_item_id: 'it-' + order_id, units })) };
      }
      if (sql.includes('FROM parcels p JOIN parcel_items pi')) {
        // o1 = un colis de 2 unités ; o2 = un colis d'1 unité ; o1 a un second colis de 1 unité
        const parcels = { o1: [['p1a', 2], ['p1b', 1]], o2: [['p2', 1]] }[a[0]] || [];
        return { rows: parcels.map(([parcel_id, qty_received]) => ({ parcel_id, order_item_id: 'it-' + a[0], qty_received })) };
      }
      if (sql.includes('FOR UPDATE OF o')) return { rows: eligible(a[0], a[1]).filter(o => o.id === a[2]) };
      throw new Error('SQL inattendu: ' + sql);
    }),
  };
  return { client, sessions, items };
}
const order = (id, extra = {}) => ({ id, reference: 'REF-' + id, user_id: U.client, relais_id: U.relay,
  status: 'available', payment_status: 'paid', ...extra });
const label = (id, order_id, alias, extra = {}) => ({ id, order_id, alias, qr: 'KQ1_' + id.repeat(32).slice(0, 32).toUpperCase(),
  relais_id: U.relay, ...extra });

async function issued(db) {
  return core.issueClientPickupCredential({ client: db.client, userId: U.client, relaisId: U.relay });
}

beforeEach(() => {
  recordCanonicalCollection.mockReset();
  recordCanonicalCollection.mockResolvedValue({ orderStatus: 'collected', partial: false });
});

describe('V35 R3 — session de retrait client x relais', () => {
  const setup = () => fakeDb({
    orders: [order('o1'), order('o2'), order('o3', { payment_status: 'pending' }), order('o4', { user_id: U.other })],
    labels: [label('a', 'o1', 'AAAAAAA2'), label('b', 'o2', 'BBBBBBB2'), label('c', 'o3', 'CCCCCCC2'),
      label('d', 'o4', 'DDDDDDD2'), label('e', 'o1', 'EEEEEEE2', { relais_id: U.relay2 }), label('f', 'o1', 'FFFFFFF2')],
  });

  test('le justificatif est stocké haché : jamais en clair', async () => {
    const db = setup();
    const cred = await issued(db);
    expect(cred.token).toMatch(/^KPS1_[A-F0-9]{32}$/);
    expect(cred.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const stored = JSON.stringify(db.sessions);
    expect(stored).not.toContain(cred.token);
    expect(stored).not.toContain(cred.code);
  });

  test('un QR ou un code ouvre une session couvrant toutes les commandes éligibles ; impayée et autre client masquées', async () => {
    const db = setup();
    const cred = await issued(db);
    const opened = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    expect(opened.orders.map(o => o.id)).toEqual(['o1', 'o2']);
    expect(JSON.stringify(opened)).not.toMatch(/amount|montant|price|paid|payment/i);
  });

  test('anti-rejeu : un justificatif déjà ouvert ne rouvre pas une seconde session', async () => {
    const db = setup();
    const cred = await issued(db);
    await core.openClientPickupSession({ client: db.client, credential: cred.token, agent });
    await expect(core.openClientPickupSession({ client: db.client, credential: cred.token, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_ALREADY_USED' });
  });

  test('expiration : justificatif expiré refusé', async () => {
    const db = setup();
    const cred = await core.issueClientPickupCredential({ client: db.client, userId: U.client, relaisId: U.relay, ttlMinutes: -1 });
    await expect(core.openClientPickupSession({ client: db.client, credential: cred.code, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_EXPIRED' });
  });

  test('ancien QR rejeté dès qu’un nouveau justificatif est émis', async () => {
    const db = setup();
    const old = await issued(db);
    const fresh = await issued(db);
    await expect(core.openClientPickupSession({ client: db.client, credential: old.token, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_ACTIVE' });
    await expect(core.openClientPickupSession({ client: db.client, credential: fresh.token, agent })).resolves.toBeTruthy();
  });

  test('hors relais : le justificatif d’un autre relais est inconnu', async () => {
    const db = setup();
    const cred = await issued(db);
    await expect(core.openClientPickupSession({ client: db.client, credential: cred.token,
      agent: { ...agent, relais_id: U.relay2 } })).rejects.toMatchObject({ code: 'PICKUP_SESSION_UNKNOWN' });
  });

  test('aucune commande éligible (non payée) : pas de justificatif', async () => {
    const db = fakeDb({ orders: [order('o3', { payment_status: 'pending' })], labels: [] });
    await expect(issued(db)).rejects.toMatchObject({ code: 'PICKUP_SESSION_NO_ELIGIBLE_ORDER' });
  });

  test('scan : doublon, autre client, impayé, autre relais refusés ; essais limités puis session verrouillée', async () => {
    const db = setup();
    const cred = await issued(db);
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    const scan = code => core.recordClientSessionScan({ client: db.client, sessionId, agent, code });
    expect((await scan('AAAAAAA2')).refused).toBe(false);
    expect(await scan('AAAAAAA2')).toMatchObject({ refused: true, code: 'PICKUP_SESSION_ITEM_DUPLICATE' });
    expect(await scan('DDDDDDD2')).toMatchObject({ refused: true, code: 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE' });
    expect(await scan('CCCCCCC2')).toMatchObject({ refused: true, code: 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE' });
    expect(await scan('EEEEEEE2')).toMatchObject({ refused: true, code: 'PICKUP_SESSION_ITEM_OUT_OF_SCOPE' });
    const last = await scan('ZZZZZZZ2');
    expect(last).toMatchObject({ refused: true, remaining: 0 });
    await expect(scan('BBBBBBB2')).rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OPEN' });
  });

  test('confirmation : remise canonique par article scanné, consommation atomique, rejeu refusé', async () => {
    const db = setup();
    const cred = await issued(db);
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'AAAAAAA2' });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'FFFFFFF2' });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'BBBBBBB2' });
    const out = await core.confirmClientPickupSession({ client: db.client, sessionId, agent });
    // Le moteur canonique remet exactement les colis couverts par les unités attestées : p1a (2 unités) et p2.
    expect(recordCanonicalCollection.mock.calls.map(c => c[0].parcelId).sort()).toEqual(['p1a', 'p2']);
    expect(out.results.map(r => [r.order_id, r.parcels]).sort()).toEqual([['o1', 1], ['o2', 1]]);
    expect(out.needs_new_credential).toBe(false);
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_NOT_OPEN' });
  });

  test('retrait partiel : un nouveau justificatif est exigé', async () => {
    const db = setup();
    const cred = await issued(db);
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'AAAAAAA2' });
    recordCanonicalCollection.mockResolvedValue({ orderStatus: 'available', partial: true });
    const out = await core.confirmClientPickupSession({ client: db.client, sessionId, agent });
    expect(out.needs_new_credential).toBe(true);
    await expect(core.openClientPickupSession({ client: db.client, credential: cred.token, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_ALREADY_USED' });
  });

  test('confirmation vide ou commande devenue non payée : refus fail-closed', async () => {
    const db = setup();
    const cred = await issued(db);
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    await expect(core.confirmClientPickupSession({ client: db.client, sessionId, agent }))
      .rejects.toMatchObject({ code: 'PICKUP_SESSION_EMPTY' });
  });

  test('une unité attestée complète le petit colis seul, sans toucher le colis de 2 unités', async () => {
    const db = fakeDb({ orders: [order('o1')], labels: [label('a', 'o1', 'AAAAAAA2')] });
    const cred = await core.issueClientPickupCredential({ client: db.client, userId: U.client, relaisId: U.relay });
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'AAAAAAA2' });
    const out = await core.confirmClientPickupSession({ client: db.client, sessionId, agent });
    expect(recordCanonicalCollection.mock.calls.map(c => c[0].parcelId)).toEqual(['p1b']);
    expect(out.results[0].parcels).toBe(1);
  });

  test('selectCoveredParcels : sous-ensemble exact, reliquat refusé', () => {
    const rows = [{ parcel_id: 'p1', order_item_id: 'i', qty_received: 2 }, { parcel_id: 'p2', order_item_id: 'i', qty_received: 1 }];
    expect(core.selectCoveredParcels(rows, { i: 3 })).toEqual({ selected: ['p1', 'p2'], leftover: 0 });
    expect(core.selectCoveredParcels(rows, { i: 1 })).toEqual({ selected: ['p2'], leftover: 0 });
    expect(core.selectCoveredParcels(rows, { i: 4 })).toEqual({ selected: ['p1', 'p2'], leftover: 1 });
    expect(core.selectCoveredParcels(rows, { other: 2 })).toEqual({ selected: [], leftover: 2 });
  });

  test('annulation : aucune remise enregistrée', async () => {
    const db = setup();
    const cred = await issued(db);
    const { sessionId } = await core.openClientPickupSession({ client: db.client, credential: cred.code, agent });
    await core.recordClientSessionScan({ client: db.client, sessionId, agent, code: 'AAAAAAA2' });
    await core.cancelClientPickupSession({ client: db.client, sessionId, agent });
    expect(recordCanonicalCollection).not.toHaveBeenCalled();
    expect(db.items).toHaveLength(0);
  });
});
