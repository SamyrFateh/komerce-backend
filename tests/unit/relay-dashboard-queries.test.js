'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * Tests unitaires — services/relay-dashboard-queries.js (R9)
 * db est mocké (aucune connexion réelle).
 */

jest.mock('../../db', () => ({ query: jest.fn() }));

const mockCountRelayParcels = jest.fn(() => Promise.resolve({ available: 5, in_transit: 3 }));
jest.mock('../../services/operations-relay-projection', () => ({ countRelayParcels: (...a) => mockCountRelayParcels(...a) }));

const db = require('../../db');
const relayQueries = require('../../services/relay-dashboard-queries');

const ADMIN = { id: 1, role: 'admin', relais_id: null };
const RELAY_USER = { id: 2, role: 'agent_relais', relais_id: 7 };
const MARKET_OPERATOR = { id: 3, role: 'market_operator', relais_id: null };
const MARKETS_KM = new Set(['km-uuid']);

beforeEach(() => { jest.clearAllMocks(); db.query.mockResolvedValue({ rows: [] }); });

describe('getDashboardKPIs', () => {
  const KPI_ROW = {
    en_transit: 3, disponibles: 5, cash_a_encaisser: 2,
    collectes_aujourd_hui: 1, collectes_7j: 10,
    en_attente_72h: 1, total_actives: 8, montant_cash_pending: 30000,
  };

  it('scope la requête KPI par relais_id pour un agent_relais', async () => {
    db.query.mockResolvedValueOnce({ rows: [KPI_ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    await relayQueries.getDashboardKPIs(RELAY_USER);
    const [kpiSql, kpiParams] = db.query.mock.calls[0];
    expect(kpiSql).toContain('WHERE simulation_scope IS NULL AND relais_id = $1');
    expect(kpiParams).toEqual([7]);
    const [incSql, incParams] = db.query.mock.calls[1];
    expect(incSql).toContain('o.relais_id = $1');
    expect(incParams).toEqual([7]);
    expect(mockCountRelayParcels).toHaveBeenCalledWith({ marketIds: null, relaisId: 7 });
  });

  it('LIVE-06 : en_transit et disponibles viennent de la projection colis unique', async () => {
    db.query.mockResolvedValueOnce({ rows: [KPI_ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    const res = await relayQueries.getDashboardKPIs(ADMIN);
    expect(mockCountRelayParcels).toHaveBeenCalledWith({ marketIds: null, relaisId: null });
    expect(res.kpi.disponibles).toBe(5);
    expect(res.kpi.en_transit).toBe(3);
  });

  it('GAP-2 : scope KPI et incidents par market_id pour market_operator', async () => {
    db.query.mockResolvedValueOnce({ rows: [KPI_ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    await relayQueries.getDashboardKPIs(MARKET_OPERATOR, { authorizedMarkets: MARKETS_KM });
    expect(db.query.mock.calls[0][0]).toContain('WHERE simulation_scope IS NULL AND market_id = ANY($1::uuid[])');
    expect(db.query.mock.calls[0][1]).toEqual([['km-uuid']]);
    expect(db.query.mock.calls[1][0]).toContain('o.market_id = ANY($1::uuid[])');
    expect(db.query.mock.calls[1][1]).toEqual([['km-uuid']]);
  });

  it('GAP-2 : sans scope actif, tableau vide et aucune fuite', async () => {
    db.query.mockResolvedValueOnce({ rows: [KPI_ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    await relayQueries.getDashboardKPIs(MARKET_OPERATOR, { authorizedMarkets: null });
    expect(db.query.mock.calls[0][1]).toEqual([[]]);
  });

  it('admin reste global', async () => {
    db.query.mockResolvedValueOnce({ rows: [KPI_ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    await relayQueries.getDashboardKPIs(ADMIN);
    expect(db.query.mock.calls[0][0]).not.toContain('WHERE relais_id');
    expect(db.query.mock.calls[0][1]).toEqual([]);
  });
});

describe('getOrders', () => {
  it('scope par relais_id pour agent_relais', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(RELAY_USER, {});
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('o.relais_id = $1');
    expect(params).toEqual([7, 50, 0]);
  });

  it('GAP-2 : scope par market_id pour market_operator', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(MARKET_OPERATOR, {}, { authorizedMarkets: MARKETS_KM });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('o.market_id = ANY($1::uuid[])');
    expect(params).toEqual([['km-uuid'], 50, 0]);
  });

  it('admin sans scoping relais', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(ADMIN, { status: 'available,in_transit', limit: 10, offset: 5 });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).not.toContain('o.relais_id = $');
    expect(params).toEqual([['available', 'in_transit'], 10, 5]);
  });
});

describe('getOrderDetail', () => {
  const BASE_ORDER = {
    id: 100, reference: 'CMD-100', status: 'available', pickup_secret_last4: 'P1CK',
    created_at: '2026-06-01', updated_at: '2026-06-10',
    relais_id: 7, relais_nom: 'Relais Moroni', ile: 'Grande Comore',
    relais_adresse: 'Adresse', relais_phone: '+269000',
    client_nom: 'Fatima', client_phone: '+269111', client_email: 'f@x.com',
    user_name: null, user_phone: null, user_id: null,
    payment_mode: 'cash_relais', payment_status: 'pending',
    total_kmf: 50000, total_eur: null, wallet_applied_kmf: 0,
    heures_attente: 12, age_jours: 3,
  };

  it('retourne null si commande absente', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    expect(await relayQueries.getOrderDetail(RELAY_USER, '999')).toBeNull();
  });

  it('IDOR agent_relais', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, relais_id: 99 }] });
    expect(await relayQueries.getOrderDetail(RELAY_USER, '100')).toEqual({ forbidden: true });
  });

  it('GAP-2 : interdit marché hors scope', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, market_id: 'yt-uuid' }] });
    expect(await relayQueries.getOrderDetail(MARKET_OPERATOR, '100', { authorizedMarkets: MARKETS_KM })).toEqual({ forbidden: true });
  });

  it('GAP-2 : accès au détail dans le marché', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, market_id: 'km-uuid' }] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await relayQueries.getOrderDetail(MARKET_OPERATOR, '100', { authorizedMarkets: MARKETS_KM });
    expect(result.order.reference).toBe('CMD-100');
  });

  it('GAP-2 : client_history reste limité aux marchés autorisés', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, user_id: 5, market_id: 'km-uuid' }] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total_orders: 1, total_spent_kmf: 50000, cancelled: 0, first_order: '2026-06-01' }] });
    await relayQueries.getOrderDetail(MARKET_OPERATOR, '100', { authorizedMarkets: MARKETS_KM });
    const [sql, params] = db.query.mock.calls[6];
    expect(sql).toContain('market_id = ANY($2::uuid[])');
    expect(params).toEqual([5, ['km-uuid']]);
  });

  it('client_history agent_relais conserve le contrat historique', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...BASE_ORDER, user_id: 5 }] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total_orders: 3, total_spent_kmf: 90000, cancelled: 1, first_order: '2026-01-01' }] });
    await relayQueries.getOrderDetail(RELAY_USER, '100');
    expect(db.query.mock.calls[6][1]).toEqual([5]);
  });
});

describe('getOrders — filtres, enum et urgence', () => {
  it('compare le statut en texte : la colonne est un enum, pas un text', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(ADMIN, { status: 'available' });
    expect(db.query.mock.calls[0][0]).toContain('o.status::text = ANY($1::text[])');
  });

  it('market_operator sans scope actif : liste vide côté SQL, aucune fuite', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(MARKET_OPERATOR, {});
    expect(db.query.mock.calls[0][1]).toEqual([[], 50, 0]);
  });

  it('sans statut, limite aux statuts du parcours relais', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(ADMIN, {});
    // « Tous les colis » inclut in_transit, comme la tuile du tableau de bord (LIVE-04).
    expect(db.query.mock.calls[0][0]).toContain("o.status IN ('shipped','in_transit','available','collected')");
  });

  it('recherche : ajoute le paramètre ILIKE avant limite et décalage', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(ADMIN, { search: 'CMD', limit: 500, offset: -4 });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('o.reference ILIKE $1');
    expect(params).toEqual(['%CMD%', 100, 0]);
  });

  it('limite et décalage invalides retombent sur les défauts', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(ADMIN, { limit: 'x', offset: 'y' });
    expect(db.query.mock.calls[0][1]).toEqual([50, 0]);
  });

  it.each([
    [130, 'critique'], [80, 'haute'], [30, 'moyenne'], [5, 'normale'],
  ])('urgence d’un colis disponible depuis %i h = %s', async (heures, urgence) => {
    db.query.mockResolvedValueOnce({ rows: [{
      id: 1, status: 'available', total_kmf: '1000', pickup_secret_last4: 'ABCD',
      payment_mode: 'cash_relais', payment_status: 'pending', heures_attente: heures, age_jours: 2.4,
    }] });
    const { orders, total } = await relayQueries.getOrders(ADMIN, {});
    expect(total).toBe(1);
    expect(orders[0]).toMatchObject({ urgence, heures_attente: heures, age_jours: 2, total_kmf: 1000, cash_pending: true });
  });

  it('un colis non disponible reste en urgence normale, payé = pas de cash à encaisser', async () => {
    db.query.mockResolvedValueOnce({ rows: [{
      id: 2, status: 'in_transit', total_kmf: 10, pickup_secret_last4: null,
      payment_mode: 'cash_relais', payment_status: 'paid', heures_attente: 500, age_jours: 1,
    }] });
    const { orders } = await relayQueries.getOrders(ADMIN, {});
    expect(orders[0]).toMatchObject({ urgence: 'normale', cash_pending: false });
  });

  it('mode de paiement non cash : jamais de cash à encaisser', async () => {
    db.query.mockResolvedValueOnce({ rows: [{
      id: 3, status: 'available', total_kmf: 10, payment_mode: 'card', payment_status: 'pending', heures_attente: null, age_jours: 0,
    }] });
    const { orders } = await relayQueries.getOrders(ADMIN, {});
    expect(orders[0]).toMatchObject({ cash_pending: false, heures_attente: 0 });
  });
});

describe('getDashboardKPIs — alertes et incidents', () => {
  const ROW = {
    en_transit: 0, disponibles: 0, cash_a_encaisser: 0, collectes_aujourd_hui: 0, collectes_7j: 0,
    en_attente_72h: 0, total_actives: 0, montant_cash_pending: 0,
  };

  it('alerte danger quand des incidents sont ouverts (admin : requête globale)', async () => {
    db.query.mockResolvedValueOnce({ rows: [ROW] }).mockResolvedValueOnce({ rows: [{ c: 2 }] });
    const res = await relayQueries.getDashboardKPIs(ADMIN);
    expect(db.query.mock.calls[1][1]).toEqual([]);
    expect(res.kpi.incidents_ouverts).toBe(2);
    expect(res.alertes).toEqual([{ type: 'danger', message: '2 incident(s) non résolu(s)' }]);
  });

  it('alertes warning 72 h et info cash', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ ...ROW, en_attente_72h: 2, cash_a_encaisser: 1, montant_cash_pending: 12500 }] })
      .mockResolvedValueOnce({ rows: [{ c: 0 }] });
    const res = await relayQueries.getDashboardKPIs(ADMIN);
    expect(res.alertes.map(a => a.type)).toEqual(['warning', 'info']);
  });

  it('une table d’incidents indisponible est une erreur, pas un 0 silencieux', async () => {
    db.query.mockResolvedValueOnce({ rows: [ROW] }).mockRejectedValueOnce(new Error('relation absente'));
    await expect(relayQueries.getDashboardKPIs(ADMIN)).rejects.toThrow('relation absente');
  });

  it('publie l’heure serveur de la lecture (generated_at)', async () => {
    db.query.mockResolvedValueOnce({ rows: [ROW] }).mockResolvedValueOnce({ rows: [{ c: 0 }] });
    const res = await relayQueries.getDashboardKPIs(ADMIN);
    expect(new Date(res.generated_at).toString()).not.toBe('Invalid Date');
  });
});

describe('getOrderDetail — éléments complémentaires', () => {
  const ORDER = {
    id: 100, reference: 'CMD-100', status: 'available', pickup_secret_last4: 'P1CK',
    relais_id: 7, user_id: null, client_nom: null, user_name: null, client_phone: null, user_phone: null, client_email: null,
    payment_mode: 'card', payment_status: 'paid', total_kmf: 100, total_eur: '1.5', wallet_applied_kmf: '20',
    heures_attente: null, age_jours: 1,
  };

  it('accepte une référence, applique les valeurs par défaut, mappe les lignes et tolère les tables absentes', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [ORDER] })
      .mockResolvedValueOnce({ rows: [{ produit_nom: 'Tee', image_url: 'u', category: 'c', quantity: '2', price_kmf: '50' }] })
      .mockResolvedValueOnce({ rows: [{ status: 'available' }] })
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('y'))
      .mockRejectedValueOnce(new Error('z'));
    const res = await relayQueries.getOrderDetail(ADMIN, 'CMD-100');
    expect(db.query.mock.calls[0][0]).toContain('o.reference = $1');
    expect(db.query.mock.calls[0][0]).not.toContain('::uuid');
    expect(res.client).toMatchObject({ nom: 'Client', phone: '', email: '' });
    expect(res.items).toEqual([{ produit: 'Tee', image: 'u', category: 'c', quantity: 2, prix_kmf: 50 }]);
    expect(res.paiement).toMatchObject({ is_paid: true, cash_pending: false, total_eur: 1.5, wallet_applied: 20 });
    expect(res.order.heures_attente).toBe(0);
    expect(res.incidents).toEqual([]);
    expect(res.comments).toEqual([]);
    expect(res.notifications_envoyees).toEqual([]);
  });

  it('un UUID est cherché par id ou référence ; nom client depuis le compte utilisateur', async () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    db.query
      .mockResolvedValueOnce({ rows: [{ ...ORDER, user_name: 'Ali', user_phone: '+269', payment_mode: 'cash_relais', payment_status: 'pending', total_eur: null, wallet_applied_kmf: 0 }] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] }).mockResolvedValueOnce({ rows: [{ id: 2 }] }).mockResolvedValueOnce({ rows: [{ event: 'e' }] });
    const res = await relayQueries.getOrderDetail(ADMIN, uuid);
    expect(db.query.mock.calls[0][0]).toContain('o.id = $1::uuid OR o.reference = $1::text');
    expect(db.query.mock.calls[0][1]).toEqual([uuid]);
    expect(db.query.mock.calls[0][0]).not.toContain('o.reference = $1 ');
    expect(res.client).toMatchObject({ nom: 'Ali', phone: '+269' });
    expect(res.paiement).toMatchObject({ cash_pending: true, bloquant_pour_remise: true, total_eur: null, wallet_applied: 0 });
    expect(res.incidents).toEqual([{ id: 1 }]);
    expect(res.comments).toEqual([{ id: 2 }]);
    expect(res.notifications_envoyees).toEqual([{ event: 'e' }]);
    const smsRead = db.query.mock.calls.find(([sql]) => sql.includes('FROM sms_log'));
    expect(smsRead[0]).toContain('type AS event');
    expect(smsRead[0]).toContain('NULL::text AS message_preview');
    expect(smsRead[1]).toEqual([ORDER.id]);
  });

  it('historique client : marché hors scope = tableau vide, client récurrent', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...ORDER, user_id: 5, market_id: 'km-uuid' }] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total_orders: 2, total_spent_kmf: '10.4', cancelled: 0, first_order: 'd' }] });
    const res = await relayQueries.getOrderDetail(MARKET_OPERATOR, '100', { authorizedMarkets: new Set(['km-uuid']) });
    expect(res.client.history).toMatchObject({ total_spent_kmf: 10, is_recurring: true });
    db.query.mockReset();
    db.query.mockResolvedValueOnce({ rows: [{ ...ORDER, user_id: 5, market_id: 'km-uuid' }] });
    expect(await relayQueries.getOrderDetail(MARKET_OPERATOR, '100')).toEqual({ forbidden: true });
  });
});

describe('cash à encaisser par devise du marché', () => {
  const ADM = { id: 1, role: 'admin' };
  it('CM : somme XAF séparée du KMF, aucune addition inter-devises', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ cash_a_encaisser: 3, montant_cash_pending: 99999, en_attente_72h: 0, total_actives: 3, collectes_aujourd_hui: 0, collectes_7j: 0 }] })
      .mockResolvedValueOnce({ rows: [{ c: 0 }] })
      .mockResolvedValueOnce({ rows: [
        { total_kmf: 1000, market_currency: 'KMF' },
        { total_kmf: 2000, display_total_amount: '3000', display_currency: 'XAF', market_currency: 'XAF' },
        { total_kmf: 2000, market_currency: 'XAF' },
      ] });
    const res = await relayQueries.getDashboardKPIs(ADM);
    expect(res.kpi.montant_cash_par_devise).toEqual([{ currency: 'KMF', amount: 1000 }, { currency: 'XAF', amount: 3000 }]);
    expect(res.kpi.cash_sans_montant_local).toBe(1);
    expect(res.alertes[0].message).toMatch(/XAF/);
  });
});

describe('getOrders — visibilité de la recette', () => {
  it('par défaut exclut la recette ; includeSimulation l\'inclut et expose simulation_scope', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await relayQueries.getOrders(ADMIN, {});
    expect(db.query.mock.calls[0][0]).toContain('WHERE o.simulation_scope IS NULL');
    expect(db.query.mock.calls[0][0]).toContain('o.simulation_scope,');
    await relayQueries.getOrders(ADMIN, {}, { includeSimulation: true });
    expect(db.query.mock.calls[1][0]).not.toContain('simulation_scope IS NULL');
  });

  it('les KPI restent réels : getDashboardKPIs filtre toujours simulation_scope IS NULL', async () => {
    db.query.mockResolvedValue({ rows: [{ c: 0 }] });
    await relayQueries.getDashboardKPIs(ADMIN, { includeSimulation: true });
    expect(db.query.mock.calls[0][0]).toContain('WHERE simulation_scope IS NULL');
  });
});


describe('couture incidents : visibilite relais de la chaine operationnelle', () => {
  it('rejette l association d un incident a un article d une autre commande dans toutes les projections', async () => {
    db.query.mockResolvedValue({ rows: [] });
    await relayQueries.getRelayOperationalIncidents(RELAY_USER);
    await relayQueries.getOrders(RELAY_USER, { status: 'available' });
    const [feedSql] = db.query.mock.calls[0];
    const [ordersSql] = db.query.mock.calls[1];

    const guard = /CASE\s+WHEN i\.order_item_id IS NULL THEN i\.order_id\s+WHEN i\.order_id IS NULL THEN \(SELECT oi\.order_id FROM order_items oi WHERE oi\.id = i\.order_item_id\)\s+ELSE \(SELECT oi\.order_id FROM order_items oi\s+WHERE oi\.id = i\.order_item_id AND oi\.order_id = i\.order_id\)\s+END/;
    // Le CASE ne rattache pas une anomalie incoherente a l un ou l autre relais.
    expect(feedSql).toMatch(guard);
    expect(ordersSql).toMatch(guard);
    expect(feedSql).toContain('o.relais_id = $1');
  });

  it('publie la file canonique avant expedition pour le relais uniquement', async () => {
    db.query.mockResolvedValueOnce({ rows: [{
      id: 'incident-1', order_id: 'order-1', order_reference: 'KOM-1',
      product_name: 'Riz', client_impact: 'partial_delivery', status: 'open',
    }] });
    const data = await relayQueries.getRelayOperationalIncidents(RELAY_USER);
    expect(data.incidents[0].product_name).toBe('Riz');
    const [sql, args] = db.query.mock.calls[0];
    expect(sql).toContain("i.client_impact IN ('delayed','partial_delivery','wrong_item','blocked')");
    expect(sql).toContain('o.relais_id = $1');
    expect(sql).not.toContain("o.status IN ('shipped'");
    expect(sql).toContain('o.simulation_scope IS NULL');
    expect(sql).toContain('LIMIT 40');
    expect(args).toEqual([7]);
  });

  it('ne devoile aucune commande sans marche delegue', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getRelayOperationalIncidents(MARKET_OPERATOR);
    const [sql, args] = db.query.mock.calls[0];
    expect(sql).toContain('o.market_id = ANY($1::uuid[])');
    expect(args).toEqual([[]]);
  });

  it('les compteurs incluent les anomalies canoniques sans copier le dossier', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    await relayQueries.getOrders(RELAY_USER, { status: 'available' });
    const [sql] = db.query.mock.calls[0];
    expect(sql).toContain('FROM order_incidents');
    expect(sql).toContain('FROM incidents i');
    expect(sql).toContain('i.client_impact IN');
  });

  it('SAV : la file des incidents unit signalements locaux et canoniques, chaque source scopée',async()=>{
    db.query.mockResolvedValueOnce({rows:[]});
    await relayQueries.getRelayOperationalIncidents(RELAY_USER);
    const [sql,args]=db.query.mock.calls[0];
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain('FROM incidents i');
    expect(sql).toContain('FROM order_incidents li');
    expect(sql.match(/o.relais_id = \$1/g)).toHaveLength(2);
    expect(sql).toContain("'relay_report'::text AS source");
    expect(sql).toContain("li.status IN ('open','in_progress')");
    const afterLocal=sql.split('FROM order_incidents li')[1];
    expect(afterLocal).not.toContain("o.status::text NOT IN ('cancelled','refunded','collected')");
    expect(args).toEqual([7]);
  });

  it('le KPI relais lit les deux sources avec le meme scope', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{
        en_transit: 0, disponibles: 0, cash_a_encaisser: 0,
        collectes_aujourd_hui: 0, collectes_7j: 0, en_attente_72h: 0,
        total_actives: 0, montant_cash_pending: 0,
      }] })
      .mockResolvedValueOnce({ rows: [{ c: 2 }] });
    const data = await relayQueries.getDashboardKPIs(RELAY_USER);
    const [sql, args] = db.query.mock.calls[1];
    expect(sql).toContain('FROM order_incidents li');
    expect(sql).toContain('FROM incidents i');
    expect(sql.match(/o.relais_id = \$1/g)).toHaveLength(2);
    expect(args).toEqual([7]);
    expect(data.kpi.incidents_ouverts).toBe(2);
  });
});

test('V4 : le nombre physique disponible et remis reste distinct du nombre de lignes',async()=>{
  db.query.mockResolvedValueOnce({rows:[{id:1,status:'available',total_kmf:1000,nb_items:2,relay_ready_units:6,relay_handed_units:3}]});
  const {orders}=await relayQueries.getOrders(RELAY_USER,{status:'available'});
  expect(orders[0]).toMatchObject({nb_items:2,relay_ready_units:6,relay_handed_units:3});
  const [sql,params]=db.query.mock.calls[0];
  expect(sql).toContain("pa.status='available'");
  expect(sql).toContain("pa.status='collected'");
  expect(sql).toContain('pi.qty_received');
  expect(sql).toContain('pi.qty_collected');
  expect(sql).toContain('pa.relais_id=o.relais_id');
  expect(sql).toContain('oi.order_id=o.id');
  expect(params[0]).toBe(RELAY_USER.relais_id);
});

test('V4 : marché et référence littérale filtrent avant pagination sans élargir le scope relais',async()=>{
 await relayQueries.getOrders(RELAY_USER,{status:'available',market:'KM',reference:'K_123%',limit:100});
 const [sql,params]=db.query.mock.calls[0];
 expect(sql).toContain('o.relais_id = $1');
 expect(sql).toContain('m.code = $3');
 expect(sql).toContain('strpos(upper(o.reference), upper($4)) > 0');
 expect(params).toEqual([7,['available'],'KM','K_123%',100,0]);
});

test('comptoir agent : tous statuts, périmètre relais maintenu, pagination stable',async()=>{
  await relayQueries.getOrders(RELAY_USER,{limit:100,offset:100},{counter:true});
  const [sql,params]=db.query.mock.calls[0];
  expect(sql).toContain('o.relais_id = $1');
  expect(sql).toContain('WHERE o.simulation_scope IS NULL');
  expect(sql).not.toContain("o.status IN ('shipped','in_transit','available','collected')");
  expect(sql).toContain('o.created_at DESC, o.id DESC');
  expect(params).toEqual([7,100,100]);
});
test('comptoir ne remplace jamais le filtre explicite ou la portée autorisée',async()=>{
  await relayQueries.getOrders(RELAY_USER,{status:'pending',market:'KM'},{counter:true,includeSimulation:true});
  const [sql,params]=db.query.mock.calls[0];
  expect(sql).toContain('o.relais_id = $1');expect(sql).toContain('o.status::text = ANY($2::text[])');
  expect(params).toEqual([7,['pending'],'KM',50,0]);
  await relayQueries.getOrders(MARKET_OPERATOR,{}, {counter:true,authorizedMarkets:MARKETS_KM});
  expect(db.query.mock.calls[1][0]).toContain("o.status IN ('shipped','in_transit','available','collected')");
});

describe('getRelayTracking (#5795)', () => {
  test('commande prête : dit ce qui prouve que le client le sait, sans lire les autres', async () => {
    const order = (id, status) => ({ id, reference: 'KM-MO01-B7Q4X00', status, items: [] });
    db.query.mockReset();
    db.query.mockResolvedValueOnce({ rows: [order('a', 'available'), order('b', 'available'), order('c', 'preparation')] })
      .mockResolvedValueOnce({ rows: [{ order_id: 'a', wa_status: 'sent', receipt_status: 'read', wa_at: 't' }] });
    const { orders } = await relayQueries.getRelayTracking(agent);
    expect(db.query.mock.calls[1][1]).toEqual([['a', 'b']]);
    expect(orders.map(o => o.ready_message)).toEqual([{ state: 'seen', channel: 'whatsapp', at: 't' }, null, undefined]);
  });
  const agent = { role:'agent_relais', relais_id:'11111111-1111-4111-8111-111111111111' };
  const parent = {
    id:'order-1', reference:'KM-MO01-B7Q4X00', status:'shipped', payment_status:'paid',
    created_at:'2026-12-10', incidents_open:1,
    client_nom:'PRIVATE', client_phone:'PRIVATE', pickup_secret_last4:'PRIVATE',
    items:[
      {id:'item-1',product:'Article A',quantity:2,shipped:2,received:1,ready:1,handed:0,ordinals:[1,2],supplier_price:'PRIVATE'},
      {id:'item-2',product:'Article B',quantity:1,shipped:0,received:0,ready:0,handed:0,ordinals:[3]}
    ]
  };
  test('scope exact, commandes dès création, pagination et références réelles ; aucun PII/secret/coût', async () => {
    db.query.mockResolvedValueOnce({rows:[parent,{...parent,id:'order-2'}]});
    const result = await relayQueries.getRelayTracking(agent,{reference:'B7Q4X02',limit:1,offset:10});
    const [sql,args] = db.query.mock.calls[0];
    expect(args).toEqual([agent.relais_id,[],'B7Q4X02',2,10]);
    expect(sql).toContain('o.relais_id=$1');
    expect(sql).toContain('o.simulation_scope IS NULL');
    expect(sql).toContain('pa.relais_id=page.relais_id');
    expect(sql).toContain('u.order_id=page.id AND u.order_item_id=oi.id');
    expect(sql).not.toMatch(/pickup_secret|JOIN users|JOIN recipients|supplier_price|SELECT\s+\*/i);
    expect(result.has_more).toBe(true);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0].short_reference).toBe('B7Q4X00');
    expect(result.orders[0].items[0]).toMatchObject({quantity:2,received:1,ready:1,handed:0,article_references:[{article_reference:'KM-MO01-B7Q4X01'},{article_reference:'KM-MO01-B7Q4X02'}]});
    expect(result.orders[0].items[1]).toMatchObject({quantity:1,ready:0,article_references:[{article_reference:'KM-MO01-B7Q4X03'}]});
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });
  test('anciennes références sans identifiant article inventé', async () => {
    db.query.mockResolvedValueOnce({rows:[{...parent,reference:'LEGACY1'}]});
    const result = await relayQueries.getRelayTracking(agent);
    expect(result.orders[0].items[0].article_references).toEqual([]);
    expect(result.has_more).toBe(false);
  });
  test.each([{role:'admin',relais_id:agent.relais_id},{role:'agent_relais'},{role:'market_operator',relais_id:agent.relais_id}])('scope refusé avant SQL : %j', async user => {
    await expect(relayQueries.getRelayTracking(user)).rejects.toMatchObject({status:403});
    expect(db.query).not.toHaveBeenCalled();
  });
  test.each([{limit:-1},{limit:101},{offset:-1},{reference:['x']},{status:'paid;DROP'}])('filtres invalides avant SQL : %j', async filters => {
    await expect(relayQueries.getRelayTracking(agent,filters)).rejects.toMatchObject({status:400});
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('revealRelayTrackingIdentity (#5795)',()=>{
  const actor={role:'agent_relais',id:'11111111-1111-4111-8111-111111111111',relais_id:'22222222-2222-4222-8222-222222222222'};
  const orderId='33333333-3333-4333-8333-333333333333';
  const marketId='44444444-4444-4444-8444-444444444444';
  const row={id:orderId,market_id:marketId,relais_id:actor.relais_id,name:'Client test',phone:'+2690000000',email:'NEVER'};
  test('lecture bornée, audit sans coordonnées avant réponse minimale',async()=>{
    db.query.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows:[]});
    const result=await relayQueries.revealRelayTrackingIdentity(actor,orderId);
    expect(db.query.mock.calls[0][0]).toContain('o.id=$2 AND o.relais_id=$1');
    expect(db.query.mock.calls[0][0]).toContain('o.simulation_scope IS NULL');
    expect(db.query.mock.calls[0][1]).toEqual([actor.relais_id,orderId]);
    const [sql,args]=db.query.mock.calls[1];
    expect(sql).toContain('INSERT INTO market_delegation_audit');
    expect(args).toContain('RELAY_TRACKING_IDENTITY_REVEALED');
    expect(JSON.stringify(args)).not.toContain(row.name);
    expect(JSON.stringify(args)).not.toContain(row.phone);
    expect(result).toEqual({name:row.name,phone:row.phone});
  });
  test('hors relais ou commande inexistante : aucune révélation ni audit',async()=>{
    db.query.mockResolvedValueOnce({rows:[]});
    await expect(relayQueries.revealRelayTrackingIdentity(actor,orderId)).resolves.toBeNull();
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  test('échec audit : aucune identité retournée',async()=>{
    db.query.mockResolvedValueOnce({rows:[row]}).mockRejectedValueOnce(Error('journal indisponible'));
    await expect(relayQueries.revealRelayTrackingIdentity(actor,orderId)).rejects.toThrow('journal indisponible');
  });
  test('acteur non affecté : refus avant toute lecture',async()=>{
    await expect(relayQueries.revealRelayTrackingIdentity({...actor,relais_id:null},orderId)).rejects.toMatchObject({status:403});
    expect(db.query).not.toHaveBeenCalled();
  });
});
